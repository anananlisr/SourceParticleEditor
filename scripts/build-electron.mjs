import { createHash } from 'node:crypto'
import { createReadStream, promises as fs } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('../', import.meta.url))
const require = createRequire(import.meta.url)
const pkg = require('../package.json')
const product = 'MeowParticle'
const scratch = path.join(root, 'node_modules/.cache/spe-desktop')

async function runtimeZip() {
  const name = 'electron-v' + pkg.devDependencies.electron + '-win32-x64.zip'
  let zip = process.env.SPE_ELECTRON_ZIP
  if (!zip) {
    const cache = process.env.electron_config_cache || path.join(process.env.LOCALAPPDATA, 'electron/Cache')
    for (const entry of await fs.readdir(cache, {withFileTypes:true})) {
      const candidate = entry.isDirectory() ? path.join(cache, entry.name, name) : path.join(cache, entry.name)
      if (path.basename(candidate) === name && (await fs.stat(candidate, { throwIfNoEntry:false }))?.isFile()) {
        zip = candidate
        break
      }
    }
  }
  if (!zip) throw Error('找不到 ' + name + '。请将 SPE_ELECTRON_ZIP 设置为已有 ZIP 的路径。')
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(zip)) hash.update(chunk)
  if (hash.digest('hex') !== require('electron/checksums.json')[name]) throw Error('Electron ZIP 的 SHA-256 校验失败')
  console.log('Verified cached Electron:', zip)
  return path.resolve(zip)
}

async function packageWindows() {
  if (process.platform !== 'win32') throw Error('请在 Windows 上运行 pack:exe')
  const zip = await runtimeZip()
  const tmp = path.join(scratch, 'tmp')
  await fs.mkdir(tmp, { recursive:true })
  process.env.TEMP = process.env.TMP = tmp
  process.env.ELECTRON_BUILDER_CACHE = path.join(scratch, 'tools')
  process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false'

  // The staging manifest has no runtime dependencies: both bundles are self-contained.
  const appDir = path.join(scratch, 'app')
  for (const rel of ['dist', 'dist-electron', 'build']) await fs.mkdir(path.join(appDir, rel), { recursive:true })
  const stagedDist = path.join(appDir, 'dist')
  for (const file of await fs.readdir(path.join(stagedDist, 'assets')).catch(e => {
    if (e.code === 'ENOENT') return []
    throw e
  })) await fs.unlink(path.join(stagedDist, 'assets', file))
  await fs.cp(path.join(root, 'dist'), stagedDist, { recursive:true })
  for (const rel of ['dist-electron/main.cjs', 'build/icon.ico']) await fs.copyFile(path.join(root, rel), path.join(appDir, rel))
  await fs.writeFile(path.join(appDir, 'package.json'), JSON.stringify({
    name:pkg.name, version:pkg.version, description:pkg.description, main:pkg.main, productName:product,
  }))
  const { build:pack, Platform, Arch } = await import('electron-builder')
  const output = path.join(scratch, 'output')
  await pack({ projectDir:appDir, targets:Platform.WINDOWS.createTarget(['portable'], Arch.x64),
    config:{ appId:'studio.sourceparticle.editor', productName:product, electronVersion:pkg.devDependencies.electron,
      electronDist:zip, npmRebuild:false, directories:{output, buildResources:path.join(root, 'build')},
      files:['package.json','dist/**/*','dist-electron/main.cjs','build/icon.ico'],
      win:{ icon:path.join(root, 'build/icon.ico') }, portable:{artifactName:product + '-便携版.exe'},
    } })
  const release = path.join(root, 'release')
  await fs.mkdir(release, { recursive:true })
  // Publish only packaged files. A user's sibling particle_library is never part of the build output.
  const packaged = path.join(output, 'win-unpacked')
  const published = path.join(release, 'win-unpacked')
  if (await fs.stat(published, { throwIfNoEntry:false })) {
    await fs.cp(packaged, published, { recursive:true })
    if (await fs.realpath(packaged) === packaged) await fs.rm(packaged, { recursive:true })
  } else {
    await fs.rename(packaged, published)
  }
  const portable = product + '-便携版.exe'
  await fs.rename(path.join(output, portable), path.join(release, portable))
  console.log('Windows packages:', path.join(release, 'win-unpacked', product + '.exe'), path.join(release, portable))
}

if (process.argv.includes('--pack')) await packageWindows()
else await build({ absWorkingDir:root, entryPoints:['electron/main.ts'], outfile:'dist-electron/main.cjs',
  platform:'node', format:'cjs', target:'node22', bundle:true, external:['electron'], logLevel:'info' })
