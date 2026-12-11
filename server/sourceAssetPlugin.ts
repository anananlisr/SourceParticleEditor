import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import path from 'node:path'
import type { Plugin, PreviewServer, ViteDevServer } from 'vite'
import { parseVmt } from '../src/formats/vmtParser'
import { LibraryError, ParticleLibrary } from './particleLibrary'
import { SourceVpkMount } from './vpkReader'
import { SourceGmaMount } from './gmaReader'

export const APP_VERSION = '1.2.5'
const UPDATE_REPO = 'anananlisr/SourceParticleEditor'
const UPDATE_SOURCES = [
  { name: 'GitHub', url: `https://api.github.com/repos/${UPDATE_REPO}/releases/latest`, prefix: '' },
  { name: 'gh-proxy', url: `https://gh-proxy.com/https://api.github.com/repos/${UPDATE_REPO}/releases/latest`, prefix: 'https://gh-proxy.com/' },
  { name: 'hk.gh-proxy', url: `https://hk.gh-proxy.com/https://api.github.com/repos/${UPDATE_REPO}/releases/latest`, prefix: 'https://hk.gh-proxy.com/' },
]

export function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map(n => Number.parseInt(n, 10) || 0)
  const pb = b.replace(/^v/i, '').split('.').map(n => Number.parseInt(n, 10) || 0)
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (diff !== 0) return diff > 0 ? 1 : -1
  }
  return 0
}

async function checkForUpdates() {
  const releaseFallback = `https://github.com/${UPDATE_REPO}/releases`
  for (const src of UPDATE_SOURCES) {
    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 6000)
      const res = await fetch(src.url, {
        signal: controller.signal,
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'SourceParticleEditor' },
      })
      clearTimeout(timer)
      if (!res.ok) continue
      const data = (await res.json()) as {
        tag_name?: string; name?: string; body?: string; html_url?: string; published_at?: string;
        draft?: boolean; prerelease?: boolean; assets?: { name: string; browser_download_url: string }[]
      }
      if (!data.tag_name || data.draft || data.prerelease) continue
      const latestVersion = data.tag_name.replace(/^v/i, '')
      const exeAsset = (data.assets ?? []).find(a => /\.exe$/i.test(a.name))
      const rawDl = exeAsset?.browser_download_url ?? data.html_url ?? releaseFallback
      const downloadUrl = src.prefix && rawDl.startsWith('https://github.com/') ? src.prefix + rawDl : rawDl
      return {
        currentVersion: APP_VERSION,
        latestVersion,
        hasUpdate: compareSemver(latestVersion, APP_VERSION) > 0,
        releaseName: data.name || data.tag_name,
        notes: data.body || '',
        releaseUrl: data.html_url || releaseFallback,
        downloadUrl,
        publishedAt: data.published_at || '',
        source: src.name,
      }
    } catch { /* try next mirror */ }
  }
  return {
    currentVersion: APP_VERSION,
    latestVersion: APP_VERSION,
    hasUpdate: false,
    releaseUrl: releaseFallback,
    downloadUrl: releaseFallback,
    error: '无法连接 GitHub 检查更新，请检查网络后重试或直接打开发布页。',
  }
}

async function listModels(root: string, mounts: Mounts, q = '', limit = 200) {
  const rows = new Map<string, AssetRow>()
  const disk = await scan(root, 'models', /\.mdl$/i, q, limit)
  for (const item of disk) rows.set(item.path, { ...item, source: 'disk' })
  for (const file of mounts.vpk.listFiles('mdl', 'models/')) {
    if (rows.size >= limit) break
    if ((!q || file.path.includes(q)) && !rows.has(file.path)) rows.set(file.path, file)
  }
  for (const file of mounts.gma.files('mdl', 'models/', q)) {
    if (rows.size >= limit) break
    if (!rows.has(file.path)) rows.set(file.path, file)
  }
  return { items: [...rows.values()], total: rows.size }
}

export const defaultGameRoot = 'F:\\SteamLibrary\\steamapps\\common\\GarrysMod\\garrysmod'
interface Config { gameRoot: string; exportDir: string | null }
class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}
function invalid(message: string): never { throw new HttpError(400, message) }
function denied(): never { throw new HttpError(403, 'Path or origin outside permitted scope') }
function within(base: string, target: string) {
  const rel = path.relative(base, target)
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel)
}
function assetName(raw: string | null, prefix: string) {
  if (!raw) return invalid('Missing asset path')
  const parts = raw.replaceAll('\\', '/').split('/')
  if (parts[0].toLowerCase() === prefix) parts.shift()
  if (!parts.length || parts.some(p => !p || p === '.' || p === '..' || /[<>:"|?*\x00-\x1f]/.test(p)
    || /[. ]$/.test(p) || /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(\.|$)/i.test(p))) denied()
  return parts.join('/')
}
async function confined(base: string, name: string) {
  const target = await fs.realpath(path.join(base, name))
  if (!within(base, target)) denied()
  return target
}
async function readAsset(base: string, name: string) {
  const target = await confined(base, name)
  if (path.extname(target).toLowerCase() !== path.extname(name).toLowerCase()) denied()
  return fs.readFile(target)
}
function hasCode(err: unknown, code: string) { return (err as NodeJS.ErrnoException)?.code === code }

async function localDir(value: unknown) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || /^[\\/]{2}/.test(value)) return invalid('Expected absolute local directory')
  const dir = await fs.realpath(value)
  if (!(await fs.stat(dir)).isDirectory()) return invalid('Expected directory')
  return dir
}
async function readBody(req: IncomingMessage, limit: number) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw new HttpError(413, 'Request body too large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}
function json(res: ServerResponse, data: unknown) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(data))
}
async function scan(root: string, prefix: string, extensions: RegExp, query: string, limit: number, exclude: readonly string[] = []) {
  const entries: { path: string; size: number }[] = []
  let base: string
  try { base = await confined(root, prefix) }
  catch (err) { if (hasCode(err, 'ENOENT')) return entries; throw err }
  async function walk(dir: string, rel: string) {
    const files = await fs.readdir(dir, { withFileTypes: true })
    files.sort((a, b) => a.name.localeCompare(b.name))
    for (const file of files) {
      if (entries.length >= limit) return
      const name = path.join(dir, file.name)
      const relative = rel + '/' + file.name
      if (rel === prefix && exclude.includes(file.name.toLowerCase())) continue
      if (file.isDirectory()) await walk(await confined(base, path.relative(base, name)), relative)
      else if (file.isFile() && extensions.test(file.name) && relative.toLowerCase().includes(query))
        entries.push({ path: relative.toLowerCase(), size: (await fs.stat(name)).size })
    }
  }
  await walk(base, prefix)
  return entries
}

type AssetRow = { path: string; size: number; source?: string }
const preferred = ['particle', 'effects', 'sprites']
interface Mounts { vpk: SourceVpkMount; gma: SourceGmaMount }
async function listAssets(root: string, mounts: Mounts, pcfs: boolean, q = '') {
  const rows = new Map<string, AssetRow>()
  const limit = pcfs ? Infinity : 500
  const groups = pcfs ? ['particles'] : preferred.map(s => 'materials/' + s)
  if (!pcfs && q) groups.push('materials')
  const diskPcfOnly = pcfs && !mounts.vpk.getMountedVpks().length && !mounts.gma.getMountedGmas().length
  function* packed(group: string) {
    const extensions = pcfs ? ['pcf'] : ['vmt','vtf']
    for (const ext of extensions)
      for (const file of mounts.vpk.listFiles(ext,group + '/')) if (file.path.includes(q)) yield file
    for (const ext of extensions) yield* mounts.gma.files(ext,group + '/',q)
  }
  for (const group of groups) {
    const disk = await scan(root, group, pcfs ? /\.pcf$/i : /\.(vmt|vtf)$/i, q, limit - rows.size,
      group === 'materials' ? preferred : [])
    for (const item of disk) {
      // Older disk-only PCF clients expect exactly {path, size}; absent source means disk.
      rows.set(item.path, diskPcfOnly ? item : { ...item, source: 'disk' })
    }
    for (const item of packed(group)) {
      if (rows.size >= limit) break
      if (!rows.has(item.path)) rows.set(item.path, item)
    }
    if (rows.size >= limit) break
  }
  return [...rows.values()]
}

async function lookup(root: string, mounts: Mounts, folder: string, name: string) {
  try {
    const base = await confined(root, folder)
    return { buffer: await readAsset(base, name), origin: 'disk' }
  } catch (err) { if (!hasCode(err, 'ENOENT')) throw err }
  const key = folder + '/' + name
  return await mounts.vpk.readFile(key) ?? mounts.gma.readFile(key)
}
function setOrigin(res: ServerResponse, origin: string) {
  // HTTP/1 header values have no Unicode encoding. Keep existing short ASCII
  // origins readable and percent-encode addon titles outside the header range.
  const value = /[^\x20-\x7e]/.test(origin) ? encodeURIComponent(origin) : origin
  res.setHeader('X-Source-Origin', value)
}
function missing(name: string): never { throw new HttpError(404, 'Asset not found: ' + name) }
function materialName(raw: string | null) {
  const name = assetName(raw?.replaceAll('\\', '/').replace(/^\/+/, '') ?? null, 'materials').toLowerCase()
  const stem = name.replace(/(?:\.(?:vmt|vtf))+$/i, '')
  if (!stem || stem.endsWith('/')) return invalid('Missing material name')
  return { stem, direct: name.endsWith('.vtf') }
}
async function writePcf(base: string, name: string, payload: Buffer) {
  const parts = name.split('/')
  const filename = parts.pop()!
  let dir = base
  for (const part of parts) {
    const next = path.join(dir, part)
    try { await fs.mkdir(next) } catch (err) { if (!hasCode(err, 'EEXIST')) throw err }
    dir = await confined(base, path.relative(base, next))
    if (!(await fs.stat(dir)).isDirectory()) invalid('Invalid parent directory')
  }
  const temp = path.join(dir, '.pcf-' + randomUUID() + '.tmp')
  const target = path.join(dir, filename)
  // Replace the directory entry atomically. Never follow a final symlink or modify a hardlink in place.
  try {
    await fs.writeFile(temp, payload, { flag: 'wx' })
    await fs.rename(temp, target)
  } finally {
    await fs.rm(temp, { force: true })
  }
}
function loopback(req: IncomingMessage) {
  const host = req.headers.host ?? ''
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)) denied()
  if (req.headers['sec-fetch-site'] === 'cross-site') denied()
  if (req.headers.origin && !['http://' + host, 'https://' + host].includes(req.headers.origin)) denied()
}
function extension(name: string, ext: string) {
  if (path.extname(name).toLowerCase() !== ext) invalid('Expected ' + ext + ' asset')
  return name
}

export function createSourceAssetHandler({libraryRoot, ...initial}: Partial<Config> & {libraryRoot?: string} = {}) {
  const library = new ParticleLibrary(libraryRoot)
  async function handleLibrary(req:IncomingMessage,res:ServerResponse,url:URL) {
    const route=url.pathname.slice('/api/library/'.length)
    const q=url.searchParams, method=req.method
    const mountId=q.get('mountId')
    if (mountId!==null && !(method==='GET' && route==='file')) throw new LibraryError(403,'外部挂载为只读')
    const binary=method==='POST' && route==='file'
    let fields:Record<string,unknown>={}
    let payload=Buffer.alloc(0) as Buffer
    if (method==='POST'||method==='PATCH') {
      const mime=binary?'application/octet-stream':'application/json'
      if (req.headers['content-type']?.split(';')[0]!==mime) throw new LibraryError(415,'请求内容类型不正确')
      payload=await readBody(req,binary?128*1024*1024:128*1024)
      if (!binary) {
        try { fields=JSON.parse(payload.toString('utf8')) } catch {throw new LibraryError(400,'JSON 格式无效')}
        if (!fields||typeof fields!=='object'||Array.isArray(fields)) throw new LibraryError(400,'请求参数必须为对象')
      }
    }
    const result=await library.run<unknown>(async meta=>{
      switch (method+' '+route) {
        case 'GET tree': return library.tree(meta)
        case 'GET file': return library.read(meta,q.get('path'),mountId)
        case 'POST file': return library.save(meta,q.get('folder')??'',q.get('name'),payload,{
          tags:(q.get('tags')??'').split(/[,，]/),note:q.get('note')??undefined})
        case 'POST folder': return library.createFolder(fields.parentPath,fields.name)
        case 'PATCH file': return library.edit(meta,fields,false)
        case 'PATCH folder': return library.edit(meta,fields,true)
        case 'DELETE file': return library.remove(meta,q.get('path'),false,false)
        case 'DELETE folder': return library.remove(meta,q.get('path'),true,q.get('force')==='1')
        case 'POST import-folder': return library.importFolder(meta,fields)
        case 'DELETE mount': return library.unmount(meta,q.get('id'))
        default: throw new LibraryError(404,'粒子库接口不存在')
      }
    })
    if (Buffer.isBuffer(result)) {
      res.setHeader('Content-Type','application/octet-stream')
      res.end(result)
    } else json(res,result)
  }
  type State = { config: Config; index?: Promise<Mounts> }
  let active: State = { config: { gameRoot: defaultGameRoot, exportDir: null, ...initial } }
  function mounted(state: State) {
    return state.index ??= Promise.all([SourceVpkMount.open(state.config.gameRoot),SourceGmaMount.open(state.config.gameRoot)])
    .then(([vpk,gma]) => ({vpk,gma})).catch(error => {
      state.index = undefined
      throw error
    })
  }
  async function handle(req: IncomingMessage, res: ServerResponse) {
    loopback(req)
    const url = new URL(req.url!, 'http://localhost')
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    if (url.pathname === '/api/app/update-check') {
      if (req.method !== 'GET') throw new HttpError(405, 'Unsupported method')
      return json(res, await checkForUpdates())
    }
    if (url.pathname.startsWith('/api/library/')) return handleLibrary(req,res,url)
    const route = url.pathname.slice('/api/source/'.length)
    const get = req.method === 'GET'
    const post = req.method === 'POST'
    if (!get && !post) throw new HttpError(405, 'Unsupported method')
    let state = active
    const config = state.config
    if (route === 'config') {
      if (post) {
        if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new HttpError(415, 'Expected JSON')
        const body = (await readBody(req, 16384)).toString('utf8')
        let update
        try { update = JSON.parse(body) } catch { return invalid('Invalid JSON') }
        if (!update || typeof update !== 'object' || Array.isArray(update)) return invalid('Expected configuration object')
        const gameRoot = await localDir(update.gameRoot ?? config.gameRoot)
        const exportDir = update.exportDir === undefined ? config.exportDir
          : update.exportDir === null ? null : await localDir(update.exportDir)
        state = { config: { gameRoot, exportDir }, index: update.gameRoot === undefined ? state.index : undefined }
        await mounted(state)
        active = state
      }
      const mount = await mounted(state)
      return json(res, { ...state.config, mountedVpks: mount.vpk.getMountedVpks(), vpkFileCount: mount.vpk.fileCount,
        mountedGmas: mount.gma.getMountedGmas(), gmaFileCount: mount.gma.fileCount, skippedGmas: mount.gma.skipped })
    }

    const root = await fs.realpath(config.gameRoot)
    if (route === 'pcfs' && get) {
      return json(res, await listAssets(root, await mounted(state), true))
    }
    if (route === 'pcf') {
      const destination = url.searchParams.get('target') ?? 'particles'
      if (destination !== 'particles' && !(post && destination === 'export')) return invalid('Invalid PCF destination')
      const useExport = destination === 'export'
      const name = extension(assetName(url.searchParams.get('path'), useExport ? 'export' : 'particles'), '.pcf')
      if (post) {
        const base = useExport ? config.exportDir : await confined(root, 'particles')
        if (!base) return invalid('Configure an export directory first')
        if (req.headers['content-type']?.split(';')[0] !== 'application/octet-stream') throw new HttpError(415, 'Expected PCF binary')
        const bytes = await readBody(req, 128 * 1024 * 1024)
        await writePcf(base, name, bytes)
        return json(res, { path: name, size: bytes.length })
      }
      const asset = await lookup(root, await mounted(state), 'particles', name) ?? missing(name)
      setOrigin(res, asset.origin)
      res.setHeader('Content-Type', 'application/octet-stream')
      return res.end(asset.buffer)
    }
    if (!get) throw new HttpError(405, 'Read-only endpoint')
    const mount = await mounted(state)
    if (route === 'models') {
      const q = (url.searchParams.get('q') ?? '').toLowerCase()
      const limit = Math.min(500, Math.max(10, Number(url.searchParams.get('limit')) || 200))
      return json(res, await listModels(root, mount, q, limit))
    }
    if (route === 'model') {
      const name = extension(assetName(url.searchParams.get('path'), 'models'), '.mdl')
      const mdl = await lookup(root, mount, 'models', name) ?? missing(name)
      const stem = name.slice(0, -4)
      const vvd = await lookup(root, mount, 'models', stem + '.vvd')
      let vtx: { buffer: Buffer; origin: string } | undefined
      let vtxName = ''
      for (const suffix of ['.dx90.vtx', '.dx80.vtx', '.sw.vtx']) {
        vtx = await lookup(root, mount, 'models', stem + suffix)
        if (vtx) { vtxName = stem + suffix; break }
      }
      setOrigin(res, mdl.origin)
      return json(res, {
        path: 'models/' + name,
        source: mdl.origin,
        mdlBase64: mdl.buffer.toString('base64'),
        vvdBase64: vvd?.buffer.toString('base64') ?? null,
        vtxBase64: vtx?.buffer.toString('base64') ?? null,
        vtxName: vtxName || null,
      })
    }
    if (route === 'materials') {
      const q = (url.searchParams.get('q') ?? '').toLowerCase()
      return json(res, await listAssets(root, mount, false, q))
    }
    if (route === 'material') {
      const name = extension(assetName(url.searchParams.get('path'), 'materials'), '.vmt')
      const asset = await lookup(root, mount, 'materials', name) ?? missing(name)
      setOrigin(res, asset.origin)
      res.setHeader('Content-Type', 'text/plain; charset=utf-8')
      return res.end(asset.buffer)
    }
    if (route === 'texture') {
      const { stem, direct } = materialName(url.searchParams.get('material'))
      let texture = stem + '.vtf'
      let metadata = null
      const vmt = await lookup(root, mount, 'materials', stem + '.vmt')
      if (vmt) {
        const { entries, ...parsed } = parseVmt(vmt.buffer.toString('utf8'))
        metadata = parsed
        if (!direct && parsed.baseTexture) texture = materialName(parsed.baseTexture).stem + '.vtf'
      }
      const asset = await lookup(root, mount, 'materials', texture) ?? missing(texture)
      setOrigin(res, asset.origin)
      return json(res, { path: texture, material: metadata, source:asset.origin, encoding: 'base64', data: asset.buffer.toString('base64') })
    }
    throw new HttpError(404, 'Unknown Source asset endpoint')
  }
  return (req: IncomingMessage, res: ServerResponse): boolean => {
    if (!req.url?.startsWith('/api/source/') && !req.url?.startsWith('/api/library/') && !req.url?.startsWith('/api/app/')) return false
    void handle(req, res).catch((err: unknown) => {
      if (req.url?.startsWith('/api/library/') && !(err instanceof LibraryError || err instanceof HttpError)) {
        const missing=hasCode(err,'ENOENT'), conflict=hasCode(err,'EEXIST')
        res.statusCode=missing?404:conflict?409:500
        return json(res,{error:missing?'文件或目录不存在':conflict?'目标名称已存在':'粒子库读写失败，请检查目录权限及元数据'})
      }
      res.statusCode = err instanceof HttpError || err instanceof LibraryError ? err.status : hasCode(err, 'ENOENT') ? 404 : 500
      json(res, { error: err instanceof Error ? err.message : 'Asset request failed' })
    })
    return true
  }
}

export function sourceAssetPlugin(initial: Partial<Config> = {}, libraryRoot?: string): Plugin {
  const handle = createSourceAssetHandler({ ...initial, libraryRoot })
  function install(server: ViteDevServer | PreviewServer) {
    server.middlewares.use((req, res, next) => { if (!handle(req, res)) next() })
  }
  return { name: 'source-local-assets', configureServer: install, configurePreviewServer: install }
}
