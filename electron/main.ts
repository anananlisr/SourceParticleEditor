import { app, BrowserWindow, dialog, Menu, shell } from 'electron'
import { promises as fs } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { createSourceAssetHandler } from '../server/sourceAssetPlugin'

const title = '起源粒子编辑器 · Source Particle Studio'
const smoke = process.argv.includes('--smoke-test')
// The packaged smoke test checks the native window and HTTP service without rendering a scene.
if (smoke) {
  for (const flag of ['disable-gpu', 'in-process-gpu', 'disable-software-rasterizer']) {
    app.commandLine.appendSwitch(flag)
  }
}
const diag = smoke ? process.env.SPE_DIAG_FILE : undefined
let win: BrowserWindow | null = null
let server: Server | undefined

async function chooseLibrary() {
  const parent = app.isPackaged ? process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(process.execPath) : app.getAppPath()
  const root = path.join(parent, 'particle_library')
  try {
    await fs.mkdir(root, { recursive: true })
    // Windows directory access flags alone do not prove a new file can be written.
    const probe = path.join(root, '.write-' + randomUUID())
    await fs.writeFile(probe, '', { flag: 'wx' })
    await fs.unlink(probe)
    return root
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (!['EACCES', 'EPERM', 'EROFS', 'ENOTDIR', 'EEXIST', 'ENOSPC'].includes(code ?? '')) throw error
    const fallback = path.join(app.getPath('userData'), 'particle_library')
    await fs.mkdir(fallback, { recursive: true })
    return fallback
  }
}

const mime: Record<string, string> = {
  '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8',
  '.svg':'image/svg+xml', '.png':'image/png', '.ico':'image/x-icon', '.json':'application/json; charset=utf-8',
}
async function serveStatic(dist: string, req: IncomingMessage, res: ServerResponse) {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }).end(); return }
  let pathname: string
  try { pathname = decodeURIComponent((req.url ?? '/').split('?')[0]) }
  catch { res.writeHead(400).end(); return }
  const parts = (pathname === '/' ? 'index.html' : pathname.slice(1)).split('/')
  if (!pathname.startsWith('/') || parts.some(p => !p || p === '.' || p === '..' || /[\\:\x00-\x1f]/.test(p) || /[. ]$/.test(p))) {
    res.writeHead(403).end(); return
  }
  const file = path.join(dist, ...parts)
  try {
    const bytes = await fs.readFile(file)
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] ?? 'application/octet-stream',
      'Content-Length': bytes.length, 'X-Content-Type-Options': 'nosniff' })
    res.end(req.method === 'HEAD' ? undefined : bytes)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    res.writeHead(code === 'ENOENT' || code === 'EISDIR' || code === 'ENOTDIR' ? 404 : 500).end()
  }
}

let lastExportDir = ''
const preferencePath = () => path.join(app.getPath('userData'), 'last-export-dir.txt')

async function atomicWrite(target: string, data: Buffer | string) {
  const temp = path.join(path.dirname(target), '.spe-' + randomUUID() + '.tmp')
  try {
    await fs.writeFile(temp, data, { flag: 'wx' })
    await fs.rename(temp, target)
  } finally { await fs.rm(temp, { force: true }) }
}

async function chooseExportDir(owner: BrowserWindow) {
  const result = await dialog.showOpenDialog(owner, {
    title: '选择导出文件夹', defaultPath: lastExportDir, properties: ['openDirectory', 'createDirectory'],
  })
  return result.canceled ? undefined : result.filePaths[0]
}

async function desktopRequest(req: IncomingMessage, res: ServerResponse) {
  const reply = (status: number, value: object) => {
    res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}).end(JSON.stringify(value))
  }
  const host = '127.0.0.1:' + req.socket.localPort
  if (req.socket.remoteAddress !== '127.0.0.1' || req.headers.host !== host ||
      (req.headers.origin !== undefined && req.headers.origin !== 'http://' + host) ||
      (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')) {
    return reply(403,{error:'仅允许本机编辑器访问'})
  }
  const url = new URL(req.url!, 'http://' + host)
  if (req.method === 'GET' && url.pathname === '/api/desktop/capabilities')
    return reply(200,{desktop:true,lastExportDir})
  if (req.method !== 'POST') return reply(405,{error:'请求方式不正确'})
  const owner = win
  if (!owner || owner.isDestroyed()) return reply(409,{error:'编辑器窗口已关闭'})
  if (url.pathname === '/api/desktop/pick-folder') {
    const folder = await chooseExportDir(owner)
    return reply(200,{canceled:!folder,path:folder ?? null})
  }
  if (url.pathname === '/api/desktop/open-external') {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c)
    let target = ''
    try { target = String(JSON.parse(Buffer.concat(chunks).toString('utf8')).url ?? '') } catch {}
    if (!/^https:\/\/(?:(?:hk\.)?gh-proxy\.com\/https:\/\/)?(?:github\.com\/anananlisr\/SourceParticleEditor|objects\.githubusercontent\.com)\b/i.test(target))
      return reply(400,{error:'不支持的外部链接'})
    await shell.openExternal(target)
    return reply(200,{ok:true})
  }
  if (url.pathname !== '/api/desktop/export-pcf') return reply(404,{error:'接口不存在'})
  const name = url.searchParams.get('name') ?? '', mode = url.searchParams.get('mode') ?? 'save'
  if (!/\.pcf$/i.test(name) || name.length<5 || /[<>:"/\\|?*\x00-\x1f]/.test(name) ||
      /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])\s*\./i.test(name) || !['save','folder'].includes(mode))
    return reply(400,{error:'粒子文件名或导出方式无效'})
  if (req.headers['content-type'] !== 'application/octet-stream') return reply(415,{error:'请选择 PCF 二进制格式'})
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 128*1024*1024) return reply(413,{error:'文件超过 128 MiB'})
    chunks.push(chunk)
  }
  let target: string | undefined
  if (mode === 'folder') {
    const dir = await chooseExportDir(owner)
    if (dir) {
      target = path.join(dir,name)
      const exists = await fs.lstat(target).catch((error:NodeJS.ErrnoException)=>{
        if (error.code !== 'ENOENT') throw error
      })
      if (exists && dialog.showMessageBoxSync(owner,{
        type:'question',buttons:['替换','取消'],defaultId:1,cancelId:1,message:'替换已存在的文件？',detail:target
      }) !== 0) target = undefined
    }
  } else {
    const chosen = await dialog.showSaveDialog(owner,{
      title:'导出 PCF 粒子文件',defaultPath:path.join(lastExportDir,name),
      filters:[{name:'Source 粒子文件 (*.pcf)',extensions:['pcf']}],
    })
    if (!chosen.canceled) target = chosen.filePath
  }
  if (!target) return reply(200,{canceled:true,path:null})
  if (!/\.pcf$/i.test(target)) return reply(400,{error:'保存文件名须以 .pcf 结尾'})
  await atomicWrite(target,Buffer.concat(chunks,size))
  lastExportDir = path.dirname(target)
  let warning: string | undefined
  try { await atomicWrite(preferencePath(),lastExportDir) }
  catch { warning = '上次目录仅在本次运行中保留' }
  reply(200,{canceled:false,path:target,warning})
}

async function openEditor() {
  try { lastExportDir = await fs.readFile(preferencePath(),'utf8') }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    lastExportDir = app.getPath('documents')
  }
  const libraryRoot = await chooseLibrary()
  const api = createSourceAssetHandler({ libraryRoot })
  const dist = path.join(app.getAppPath(), 'dist')
  server = createServer((req,res)=>{
    if (req.url?.startsWith('/api/desktop/')) {
      void desktopRequest(req,res).catch(error=>{
        res.writeHead(500,{'Content-Type':'application/json; charset=utf-8'}).end(JSON.stringify({error:'桌面操作失败 · '+error.message}))
      })
    } else if (!api(req,res)) void serveStatic(dist,req,res)
  })
  const http = server
  await new Promise<void>((resolve, reject) => {
    http.once('error', reject)
    http.listen(0, '127.0.0.1', () => { http.off('error', reject); resolve() })
  })
  const address = http.address()
  if (!address || typeof address === 'string') throw Error('本地 HTTP 服务未分配端口')
  const origin = 'http://127.0.0.1:' + address.port
  if (diag) await fs.writeFile(diag, JSON.stringify({ stage:'listening', origin, libraryRoot, pid:process.pid }))
  Menu.setApplicationMenu(null)
  const window = win = new BrowserWindow({
    width:1440, height:880, minWidth:1100, minHeight:680, title, show:false, backgroundColor:'#1D1D21',
    icon:path.join(app.getAppPath(), 'build', 'icon.ico'),
    webPreferences:{ nodeIntegration:false, contextIsolation:true, sandbox:true },
  })
  window.once('ready-to-show', () => window.show())
  window.on('closed', () => { win = null })
  window.webContents.on('will-prevent-unload', event=>{
    const choice=dialog.showMessageBoxSync(window,{
      type:'question',buttons:['直接关闭','取消'],defaultId:0,cancelId:1,title:'关闭起源粒子编辑器',
      message:'当前粒子文档有未保存的修改',detail:'确定要放弃未保存修改并关闭编辑器吗？',
    })
    if (choice===0) event.preventDefault()
  })
  window.webContents.setWindowOpenHandler(() => ({ action:'deny' }))
  window.webContents.on('will-navigate', (event, url) => { if (new URL(url).origin !== origin) event.preventDefault() })
  window.webContents.on('before-input-event', (event, key) => {
    if (key.type === 'keyDown' && !key.isAutoRepeat && (key.key === 'F12' || (key.control && key.shift && key.code === 'KeyI'))) {
      event.preventDefault()
      window.webContents.toggleDevTools()
    }
  })
  if (smoke) {
    // Port smoke runs on noninteractive Windows sessions as well. It does not exercise GPU rendering.
    const [page, configResponse, treeResponse] = await Promise.all(
      ['/', '/api/source/config', '/api/library/tree'].map(route => fetch(origin + route)))
    if (!page.ok || !configResponse.ok || !treeResponse.ok) throw Error('桌面 HTTP 冒烟检查失败')
    const config = await configResponse.json(), tree = await treeResponse.json()
    const html = await page.text()
    const script = html.match(/<script[^>]+src="([^"]+)"/)?.[1]
    if (!script) throw Error('生产页面缺少 JavaScript 入口')
    const js = await fetch(new URL(script, origin), {method:'HEAD'})
    const capabilities = await (await fetch(origin+'/api/desktop/capabilities')).json()
    if (!capabilities.desktop || js.status!==200) throw Error('桌面导出接口或脚本入口不可用')
    const result = JSON.stringify({ stage:'complete', desktop:capabilities.desktop, pid:process.pid, origin, packaged:app.isPackaged,
      electron:process.versions.electron, httpStatus:page.status, jsStatus:js.status, jsType:js.headers.get('content-type'),
      nativeWindow:window.getNativeWindowHandle().some(byte => byte !== 0), libraryRoot:tree.root,
      folders:tree.folders.map((f:{relPath:string}) => f.relPath), mountedVpks:config.mountedVpks }, null, 2)
    if (diag) await fs.writeFile(diag,result)
    else console.log(result)
    window.close()
    return
  }
  await window.loadURL(origin)
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus() } })
  app.on('window-all-closed', () => app.quit())
  app.on('before-quit', event => {
    if (win && !win.isDestroyed()) {
      event.preventDefault()
      win.close()
      return
    }
    if (!server?.listening) return
    event.preventDefault()
    const http = server
    server = undefined
    const deadline = setTimeout(()=>app.exit(0),800).unref()
    http.close(()=>{
      clearTimeout(deadline)
      app.quit()
    })
    http.closeAllConnections()
  })
  app.whenReady().then(openEditor).catch(async (error: Error) => {
    if (diag) await fs.writeFile(diag, JSON.stringify({ stage:'failed', error:error.message }))
    else if (smoke) console.error(error.message)
    else dialog.showErrorBox(title, error.message)
    if (smoke) { app.exit(1);return }
    app.quit()
  })
}
