import { promises as fs, existsSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { crc32 } from 'node:zlib'
import { createServer, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { SourceVpkMount } from '../server/vpkReader'
import { defaultGameRoot, sourceAssetPlugin } from '../server/sourceAssetPlugin'
import { decodeVtf } from '../src/formats/vtfDecoder'
import { TextureManager } from '../src/engine/textureManager'

const cache = path.resolve('node_modules/.cache')
let scratch: string
beforeAll(async () => {
  await fs.mkdir(cache, { recursive: true })
  scratch = await fs.mkdtemp(path.join(cache, 'vpk-test-'))
})
afterAll(async () => {
  if (scratch && path.dirname(scratch) === cache) await fs.rm(scratch, { recursive: true, force: true })
})

interface RecordData {
  folder: string; name: string; ext: string
  preload: Buffer; body: Buffer; volume: number
}
// Assemble wire fixtures independently. Padding makes both sorts of entryOffset nonzero.
async function pack(dir: string, stem: string, version: 1 | 2, records: RecordData[]) {
  await fs.mkdir(dir, { recursive: true })
  const inline = [Buffer.from([0xf1, 0xf2])], external = [Buffer.from([0xa1, 0xa2, 0xa3])]
  const tree: Buffer[] = []
  const str = (s: string) => tree.push(Buffer.from(s + '\0'))
  for (const ext of new Set(records.map(r => r.ext))) {
    str(ext)
    const group = records.filter(r => r.ext === ext)
    for (const folder of new Set(group.map(r => r.folder))) {
      str(folder)
      for (const r of group.filter(r => r.folder === folder)) {
        str(r.name)
        const volume = r.volume === 0x7fff ? inline : external
        const fields = Buffer.alloc(18)
        fields.writeUInt32LE(crc32(Buffer.concat([r.preload, r.body])), 0)
        fields.writeUInt16LE(r.preload.length, 4)
        fields.writeUInt16LE(r.volume, 6)
        fields.writeUInt32LE(volume.reduce((sum, b) => sum + b.length, 0), 8)
        fields.writeUInt32LE(r.body.length, 12)
        fields.writeUInt16LE(0xffff, 16)
        tree.push(fields, r.preload)
        volume.push(r.body)
      }
      str('')
    }
    str('')
  }
  str('')
  const directory = Buffer.concat(tree)
  const data = Buffer.concat(inline)
  const header = Buffer.alloc(version === 1 ? 12 : 28)
  header.writeUInt32LE(0x55aa1234)
  header.writeUInt32LE(version, 4)
  header.writeUInt32LE(directory.length, 8)
  const trailer = version === 2 ? Buffer.alloc(48, 0xdb) : Buffer.alloc(0)
  if (version === 2) {
    header.writeUInt32LE(data.length, 12)
    header.writeUInt32LE(trailer.length, 20)
  }
  const filename = path.join(dir, stem + '_dir.vpk')
  await fs.writeFile(filename, Buffer.concat([header, directory, data, trailer]))
  await fs.writeFile(path.join(dir, stem + '_000.vpk'), Buffer.concat(external))
  return filename
}
const record = (folder: string, name: string, ext: string, data: Buffer, volume = 0x7fff): RecordData =>
  ({ folder, name, ext, volume, preload: data.subarray(0, 2), body: data.subarray(2) })

describe('VPK wire format', () => {
  it.each([1, 2] as const)('reads precise inline, preload-only and split volume ranges in v%i', async version => {
    const root = path.join(scratch, 'wire' + version, 'game')
    const allBytes = Buffer.from([0, 128, 255, 13, 10, 8, 42])
    const preloadOnly = { ...record(' ', 'ROOT', 'pcf', Buffer.from([255, 0])), volume: 999 }
    await pack(root, 'demo', version, [
      preloadOnly, record('PARTICLES/Nested', 'Burst', 'pcf', allBytes, 0),
      record('', 'root_material', 'vmt', allBytes), record('materials/test', 'atlas', 'vtf', allBytes),
      record('scripts', 'ignore', 'txt', allBytes),
    ])
    const mount = await SourceVpkMount.open(root)
    expect(mount.fileCount).toBe(4)
    expect(mount.getMountedVpks()).toEqual(['demo_dir.vpk'])
    expect((await mount.readFile('ROOT.pcf'))?.buffer).toEqual(preloadOnly.preload)
    for (const key of ['Particles\\NESTED\\BURST.PCF', 'root_material.vmt', 'materials/test/atlas.vtf'])
      expect(await mount.readFile(key)).toEqual({ buffer: allBytes, origin: 'demo_dir.vpk' })
    expect(mount.listFiles('.PCF', 'PARTICLES\\')).toEqual([{ path: 'particles/nested/burst.pcf', size: 7, source: 'demo_dir.vpk' }])
    const textOnly = await SourceVpkMount.open(root, ['.TXT'])
    expect(textOnly.fileCount).toBe(1)
    expect(await textOnly.readFile('scripts/ignore.txt')).toMatchObject({ buffer: allBytes })
    expect(await textOnly.readFile('root.pcf')).toBeUndefined()
    await fs.truncate(path.join(root, 'demo_000.vpk'), 4)
    await expect(mount.readFile('particles/nested/burst.pcf')).rejects.toThrow(/range/)
  })

  it('rejects bad terminators and inline ranges extending into v2 checksum sections', async () => {
    const root = path.join(scratch, 'broken', 'game')
    const file = await pack(root, 'bad', 2, [record(' ', 'item', 'pcf', Buffer.from('abcdef'))])
    const raw = await fs.readFile(file)
    const fields = raw.indexOf(Buffer.from('item\0')) + 5
    raw.writeUInt16LE(0, fields + 16)
    await fs.writeFile(file, raw)
    await expect(SourceVpkMount.open(root)).rejects.toThrow(/entry/)
    raw.writeUInt16LE(0xffff, fields + 16)
    raw.writeUInt32LE(20, fields + 8)
    await fs.writeFile(file, raw)
    await expect(SourceVpkMount.open(root)).rejects.toThrow(/bounds/)
  })
})

const tinyVtf = Buffer.alloc(84)
tinyVtf.write('VTF\0')
tinyVtf.writeUInt32LE(7, 4); tinyVtf.writeUInt32LE(2, 8); tinyVtf.writeUInt32LE(80, 12)
for (const off of [16, 18, 24, 63]) tinyVtf.writeUInt16LE(1, off)
tinyVtf[56] = 1; tinyVtf.set([32, 64, 128, 255], 80)
const shader = Buffer.from('UnlitGeneric { "$basetexture" "\\Materials\\Other\\Atlas.VTF" "$additive" "1" }')

async function serve(root: string, fixture: string) {
  const server = await createServer({ configFile: false, root: fixture, logLevel: 'error',
    plugins: [sourceAssetPlugin({ gameRoot: root })], server: { host: '127.0.0.1', port: 0, hmr: false } })
  await server.listen()
  const url = 'http://127.0.0.1:' + (server.httpServer!.address() as AddressInfo).port + '/api/source/'
  return { server, url }
}

describe('mounted Source bridge', () => {
  let root: string, url: string, server: ViteDevServer
  const fetchApi = (route: string, init?: RequestInit) => fetch(url + route, init)
  beforeAll(async () => {
    const area = path.join(scratch, 'bridge')
    root = path.join(area, 'game')
    const pcf = record('particles', 'duplicate', 'pcf', Buffer.from('game'))
    await pack(root, 'game', 1, [pcf, record('materials/effects', 'glow', 'vmt', shader)])
    await pack(path.join(area, 'sourceengine'), 'textures', 2, [
      { ...pcf, body: Buffer.from('lower') }, record('materials/other', 'atlas', 'vtf', tinyVtf, 0),
      record('particles', 'packed', 'pcf', Buffer.from('vpk-particle'), 0),
    ])
    await pack(path.join(area, 'hl2'), 'misc', 2, [pcf])
    await pack(path.join(area, 'hl2'), 'hl2_sound_misc', 1, [pcf])
    const instance = await serve(root, area)
    server = instance.server; url = instance.url
  })
  afterAll(async () => { await server?.close() })

  it('mounts game before adjacent directories and excludes audio packs', async () => {
    const config = await (await fetchApi('config')).json()
    expect(config.mountedVpks).toEqual(['game_dir.vpk', 'textures_dir.vpk', 'misc_dir.vpk'])
    expect(config.vpkFileCount).toBe(4)
    const read = await fetchApi('pcf?path=duplicate.pcf')
    expect(read.headers.get('X-Source-Origin')).toBe('game_dir.vpk')
    expect(await read.text()).toBe('game')
  })
  it('deduplicates PCFs, gives disk priority, and only exports to disk', async () => {
    const particles = path.join(root, 'particles')
    await fs.mkdir(particles)
    await fs.writeFile(path.join(particles, 'duplicate.pcf'), 'disk')
    const list = await (await fetchApi('pcfs')).json()
    expect(list).toHaveLength(2)
    expect(list).toContainEqual({ path: 'particles/duplicate.pcf', size: 4, source: 'disk' })
    expect(list).toContainEqual({ path: 'particles/packed.pcf', size: 12, source: 'textures_dir.vpk' })
    const response = await fetchApi('pcf?path=duplicate.pcf')
    expect(response.headers.get('X-Source-Origin')).toBe('disk')
    expect(await response.text()).toBe('disk')
    expect((await fetchApi('pcf?path=packed.pcf', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: 'override' })).status).toBe(200)
    expect(await fs.readFile(path.join(particles, 'packed.pcf'), 'utf8')).toBe('override')
    expect((await (await SourceVpkMount.open(root)).readFile('particles/packed.pcf'))?.buffer.toString()).toBe('vpk-particle')
  })
  it('normalizes mixed slashes and suffixes, resolves cross-pack textures and searches all materials', async () => {
    const get = () => fetchApi('texture?material=' + encodeURIComponent('/MATERIALS\\EFFECTS\\GLOW.vmt.VMT'))
    const vmt = await fetchApi('material?path=materials/effects/glow.vmt')
    expect(vmt.headers.get('X-Source-Origin')).toBe('game_dir.vpk')
    expect(await vmt.text()).toBe(shader.toString())
    const packed = await get()
    expect(packed.headers.get('X-Source-Origin')).toBe('textures_dir.vpk')
    const data = await packed.json()
    expect(data.material.additive).toBe(true)
    expect(data.path).toBe('other/atlas.vtf')
    expect(Buffer.from(data.data, 'base64')).toEqual(tinyVtf)
    expect(await (await fetchApi('materials')).json()).toHaveLength(1)
    expect(await (await fetchApi('materials?q=ATLAS')).json()).toEqual([{ path: 'materials/other/atlas.vtf', size: 84, source: 'textures_dir.vpk' }])
    await fs.mkdir(path.join(root, 'materials/other'), { recursive: true })
    await fs.writeFile(path.join(root, 'materials/other/atlas.vtf'), tinyVtf)
    expect((await get()).headers.get('X-Source-Origin')).toBe('disk')
    expect(await (await fetchApi('materials?q=atlas')).json()).toEqual([{ path: 'materials/other/atlas.vtf', size: 84, source: 'disk' }])
  })
  it('switches the active index when the game root changes and reports genuine misses', async () => {
    const next = path.join(scratch, 'next', 'game')
    await pack(next, 'new', 1, [record('particles', 'fresh', 'pcf', Buffer.from('new asset'))])
    const response = await fetchApi('config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ gameRoot: next }) })
    expect(await response.json()).toMatchObject({ mountedVpks: ['new_dir.vpk'], vpkFileCount: 1 })
    expect((await fetchApi('pcf?path=packed.pcf')).status).toBe(404)
    expect((await fetchApi('texture?material=effects/glow')).status).toBe(404)
    expect(await (await fetchApi('pcf?path=fresh.pcf')).text()).toBe('new asset')
  })
})

describe.skipIf(!existsSync(defaultGameRoot))('installed GMod archives through HTTP', () => {
  let server: ViteDevServer, url: string
  beforeAll(async () => {
    const instance = await serve(defaultGameRoot, scratch)
    server = instance.server; url = instance.url
  })
  afterAll(async () => { await server?.close() })
  it('mounts both native and adjacent texture packs', async () => {
    const config = await (await fetch(url + 'config')).json()
    expect(config.mountedVpks).toEqual(expect.arrayContaining(['garrysmod_dir.vpk', 'hl2_textures_dir.vpk']))
    expect(config.vpkFileCount).toBeGreaterThan(0)
  })
  it.each(['effects/ar2_altfire1.vmt', 'sprites/flamelet1', 'effects/spark', 'particle/particle_smokegrenade'])(
    'resolves %s and decodes official RGBA pixels', async name => {
      const response = await fetch(url + 'texture?material=' + encodeURIComponent(name))
      expect(response.status).toBe(200)
      expect(response.headers.get('X-Source-Origin')).toBe('hl2_textures_dir.vpk')
      const body = await response.json()
      expect(body.material.shader).toBeTruthy()
      const image = decodeVtf(Buffer.from(body.data, 'base64'))
      expect(image.width * image.height).toBeGreaterThan(0)
      expect(image.pixels).toHaveLength(image.width * image.height * 4)
      expect(image.pixels.some(n => n !== 0)).toBe(true)
    })
})

it('displays actual texture origins and leaves genuinely missing assets transparent', async () => {
  const manager = new TextureManager()
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  try {
    for (const origin of ['disk', 'textures_dir.vpk']) {
      fetcher.mockResolvedValueOnce(Response.json({ data: tinyVtf.toString('base64') }, { headers: { 'X-Source-Origin': origin } }))
      const surface = await manager.load('effects/' + origin)
      expect(surface.status).toBe((origin === 'disk' ? '本机 VTF' : 'VTF · textures_dir.vpk') + ' · effects/' + origin)
    }
    fetcher.mockResolvedValueOnce(new Response(null, { status: 404 }))
    const missing = await manager.load('absent')
    expect(missing.status).toContain('404')
    expect(Array.from(missing.texture.image.data as Uint8Array)).toEqual([0, 0, 0, 0])
  } finally { manager.dispose(); vi.unstubAllGlobals() }
})
