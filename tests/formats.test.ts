import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { existsSync, promises as fs } from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createServer, preview, type PreviewServer, type ViteDevServer } from 'vite'
import { decodeDmxBinary, encodeDmxBinary } from '../src/formats/dmxBinary'
import { dmxToPcfDocument, pcfDocumentToDmx } from '../src/formats/pcfAdapter'
import { decodeVtf } from '../src/formats/vtfDecoder'
import { parseVmt } from '../src/formats/vmtParser'
import { defaultGameRoot, sourceAssetPlugin } from '../server/sourceAssetPlugin'
import { scalarTypes, pipelineNames, type Attributes, type DmxDocument, type DmxValue,
  type EncodingVersion } from '../src/types/pcf'

const ids = Array.from({ length: 8 }, (_, i) => '12345678-abcd-4321-8654-00000000000' + i)
function synthetic(version: EncodingVersion): DmxDocument {
  const p: Attributes = {
    material: { type: 'string', value: 'particle/火' },
    emitters: { type: 'element[]', value: [ids[2], null, { stub: ids[7] }] },
    children: { type: 'element[]', value: [ids[3]] },
  }
  const values = [ids[1], -99, 0.625, true, 'raw 😀', Uint8Array.of(0, 170, 255),
    -12.3456, [0, 128, 200, 255], [1, 2], [1, 2, 3], [1, 2, 3, 4], [-90, 45, 0],
    [0, 0, 0, 1], Array.from({ length: 16 }, (_, i) => i / 4)]
  scalarTypes.forEach((type, i) => {
    p['single-' + type] = { type, value: values[i] } as DmxValue
    p['array-' + type] = { type: type + '[]', value: [values[i], values[i]] } as DmxValue
  })
  return { encodingVersion: version, formatVersion: 2, elements: [
    { id: ids[0], type: 'DmeElement', name: '', attributes: { particleSystemDefinitions: { type: 'element[]', value: [ids[1]] } } },
    { id: ids[1], type: 'DmeParticleSystemDefinition', name: 'parent', attributes: p },
    { id: ids[2], type: 'DmeParticleOperator', name: 'emit', attributes: {
      functionName: { type: 'string', value: 'emit_continuously' }, rate: { type: 'int', value: 10 },
    } },
    { id: ids[3], type: 'DmeParticleChild', name: 'child', attributes: {
      child: { type: 'element', value: ids[1] }, delay: { type: 'float', value: 0.25 },
      'end cap effect': { type: 'bool', value: true }, m_bDisableChild: { type: 'int', value: 0 },
    } },
    { id: ids[4], type: 'CustomElement', name: 'detached', attributes: {} },
  ] }
}

// Hand-authored wire data, independent of the serializer: one element with string and time fields.
function wire(version: EncodingVersion, wide: boolean) {
  const h = (n: number) => { const b = Buffer.alloc(2); b.writeInt16LE(n); return b }
  const i = (n: number) => { const b = Buffer.alloc(4); b.writeInt32LE(n); return b }
  const str = (s: string) => Buffer.from(s + '\0')
  const count = version >= 4 || (version === 3 && wide) ? i : h
  const index = version === 5 || (version === 4 && wide) ? i : h
  const guid = Buffer.from('78563412cdab21438654000000000000', 'hex')
  return Buffer.concat([
    str('<!-- dmx encoding binary ' + version + ' format pcf 1 -->\n'),
    count(5), ...['T', 'el', 'label', 'text', 't'].map(str), i(1),
    index(0), version >= 4 ? index(1) : str('el'), guid, i(2),
    index(2), Buffer.from([5]), version >= 4 ? index(3) : str('text'),
    index(4), Buffer.from([7]), version === 2 ? guid : i(-12500),
  ])
}
describe('DMX binary', () => {
  it.each([2, 3, 4, 5] as const)('round-trips all 28 attribute IDs in v%i', version => {
    const d = synthetic(version)
    const decoded = decodeDmxBinary(encodeDmxBinary(d))
    expect(decoded.elements).toEqual(d.elements)
    expect(decoded.formatVersion).toBe(2)
    expect(decodeDmxBinary(encodeDmxBinary(decoded))).toEqual(decoded)
  })
  it.each([[2, false], [3, false], [3, true], [4, false], [4, true], [5, false]] as const)(
    'matches independently packed v%i wide=%s', (version, wide) => {
      const raw = wire(version, wide)
      const d = decodeDmxBinary(raw)
      expect(d.wideLayout ?? false).toBe(wide)
      expect(d.elements[0]).toEqual({ id: ids[0], type: 'T', name: 'el', attributes: {
        label: { type: 'string', value: 'text' },
        t: version === 2 ? { type: 'objectid', value: ids[0] } : { type: 'time', value: -1.25 },
      } })
      expect(Buffer.from(encodeDmxBinary(d))).toEqual(raw)
    })
  it('preserves legacy ObjectID arrays and non-UTF8 local code-page strings', () => {
    const raw = wire(2, false)
    raw[raw.indexOf(Buffer.from('text\0'), raw.indexOf(Buffer.from('78563412', 'hex')))] = 0xff
    const d = decodeDmxBinary(raw)
    expect(Buffer.from(encodeDmxBinary(d))).toEqual(raw)
    d.elements[0].attributes.ids = { type: 'objectid[]', value: [ids[3], ids[4]] }
    expect(decodeDmxBinary(encodeDmxBinary(d)).elements).toEqual(d.elements)
  })
  it('rejects invalid counts, truncated input, unknown references and bad vector sizes', () => {
    const raw = wire(5, false)
    expect(() => decodeDmxBinary(raw.subarray(0, -1))).toThrow()
    const bad = Buffer.from(raw)
    bad.writeInt32LE(0x7fffffff, bad.indexOf(0) + 1)
    expect(() => decodeDmxBinary(bad)).toThrow(/count/)
    const d = synthetic(2)
    d.elements[0].attributes.r = { type: 'element', value: ids[7] }
    expect(() => encodeDmxBinary(d)).toThrow(/Unknown DMX element/)
    d.elements[0].attributes.r = { type: 'vector3', value: [1] }
    expect(() => encodeDmxBinary(d)).toThrow(/component/)
  })
})

describe('editable PCF graph', () => {
  it('writes pipeline, child, typed property and opaque parameter edits without mutating the input', () => {
    const d = synthetic(4)
    const original = structuredClone(d)
    const doc = dmxToPcfDocument(d)
    const [sys] = doc.systems
    sys.name = 'renamed'
    sys.properties.material = { type: 'string', value: 'sprites/new' }
    delete sys.extraAttributes['array-color']
    sys.extraAttributes.custom = { type: 'int[]', value: [8] }
    const [node] = sys.emitters
    node.enabled = false
    node.functionName = 'changed'
    node.params.rate = { type: 'int', value: 22 }
    sys.emitters.unshift({ ...node, id: ids[5], name: 'first' })
    sys.operators.push(node)
    const [child] = sys.children
    expect(child.m_bEndCap).toBe(true)
    Object.assign(child, { childRef: { stub: ids[7] }, delay: 1.5, m_bEndCap: false, m_bDisableChild: true })
    const out = decodeDmxBinary(encodeDmxBinary(pcfDocumentToDmx(doc)))
    const parsed = dmxToPcfDocument(out).systems[0]
    expect(parsed).toEqual(sys)
    expect(parsed.operators[0]).toBe(parsed.emitters[1])
    expect(out.elements[1].attributes.emitters.value).toEqual([ids[5], null, { stub: ids[7] }, ids[2]])
    expect(out.elements[3].attributes['end cap effect'].value).toBe(false)
    expect(out.elements[3].attributes.m_bDisableChild).toEqual({ type: 'int', value: 1 })
    expect(out.elements[4]).toEqual(d.elements[4])
    expect(d).toEqual(original)
  })
  it('creates a PCF root for a fresh document and preserves root membership after edits', () => {
    const doc = dmxToPcfDocument(synthetic(2))
    const sys = doc.systems[0]
    const blank = { ...sys, id: ids[6], properties: {}, extraAttributes: {},
      children: [], emitters: [], initializers: [], operators: [], forces: [], constraints: [], renderers: [] }
    const fresh = pcfDocumentToDmx({ source: { encodingVersion: 2, formatVersion: 1, elements: [] }, systems: [blank] })
    expect(fresh.elements[0].attributes.particleSystemDefinitions.value).toEqual([blank.id])
    doc.systems.push(blank)
    expect(dmxToPcfDocument(decodeDmxBinary(encodeDmxBinary(pcfDocumentToDmx(doc)))).systems).toHaveLength(2)
  })
  it('edits root order, preserving external slots and clearing references to deleted systems', () => {
    const d = synthetic(5)
    d.elements.push({ id: ids[6], name: 'other', type: 'DmeParticleSystemDefinition', attributes: {} })
    d.elements[0].attributes.particleSystemDefinitions.value = [ids[6], null, ids[1]]
    const doc = dmxToPcfDocument(d)
    expect(doc.systems.map(s => s.id)).toEqual([ids[6], ids[1]])
    doc.systems.reverse()
    expect(pcfDocumentToDmx(doc).elements[0].attributes.particleSystemDefinitions.value).toEqual([ids[1], null, ids[6]])
    doc.systems.shift()
    const saved = decodeDmxBinary(encodeDmxBinary(pcfDocumentToDmx(doc)))
    expect(dmxToPcfDocument(saved).systems.map(s => s.id)).toEqual([ids[6]])
    expect(saved.elements.find(el => el.id === ids[3])?.attributes.child.value).toBeNull()
  })
})

const samples = [
  ['burning_fx.pcf', [5, 5, 57, 33, 5]], ['combineball.pcf', [1, 1, 2, 2, 1]],
  ['antlion_blood.pcf', [2, 2, 12, 7, 2]], ['error.pcf', [1, 0, 2, 2, 1]],
] as const
describe('installed GMod samples (read only)', () => {
  for (const [file, counts] of samples) {
    const location = path.join(defaultGameRoot, 'particles', file)
    it.skipIf(!existsSync(location))(file, async () => {
      const raw = await fs.readFile(location)
      const dmx = decodeDmxBinary(raw)
      const doc = dmxToPcfDocument(dmx)
      expect([doc.systems.length, ...(['emitters', 'initializers', 'operators', 'renderers'] as const)
        .map(key => doc.systems.reduce((n, s) => n + s[key].length, 0))]).toEqual(counts)
      for (const sys of doc.systems) {
        expect(sys.name).not.toBe('')
        for (const key of pipelineNames) expect(Array.isArray(sys[key])).toBe(true)
      }
      const encoded = encodeDmxBinary(pcfDocumentToDmx(doc))
      expect(Buffer.compare(encoded, raw)).toBe(0)
      expect(dmxToPcfDocument(decodeDmxBinary(encoded)).systems).toEqual(doc.systems)
    })
  }
  const converter = path.resolve(defaultGameRoot, '../bin/dmxconvert.exe')
  const combineball = path.join(defaultGameRoot, 'particles/combineball.pcf')
  it.skipIf(!existsSync(converter) || !existsSync(combineball))('GMod dmxconvert reads edited binary as KeyValues2', async () => {
    const cache = path.resolve('node_modules/.cache')
    await fs.mkdir(cache, { recursive: true })
    const dir = await fs.mkdtemp(path.join(cache, 'pcf-native-'))
    try {
      const doc = dmxToPcfDocument(decodeDmxBinary(await fs.readFile(combineball)))
      doc.systems[0].name = 'source_editor_verify_742'
      doc.systems[0].properties.max_particles = { type: 'int', value: 742 }
      const input = path.join(dir, 'edited.pcf'), output = path.join(dir, 'decoded.txt')
      await fs.writeFile(input, encodeDmxBinary(pcfDocumentToDmx(doc)))
      execFileSync(converter, ['-nop4', '-game', defaultGameRoot, '-i', input, '-o', output, '-oe', 'keyvalues2', '-of', 'pcf'],
        { cwd: dir, windowsHide: true, timeout: 10000 })
      const converted = await fs.readFile(output, 'utf8')
      expect(converted).toContain('source_editor_verify_742')
      expect(converted).toMatch(/"max_particles"\s+"int"\s+"742"/)
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })
})

interface TextureOptions { minor?: number; width?: number; height?: number; frames?: number; depth?: number;
  mips?: number; thumb?: boolean; faces?: boolean }
function texture(format: number, data: number[], options: TextureOptions = {}) {
  const { minor = 2, width = 1, height = 1, frames = 1, mips = 1, depth = 1, thumb = false, faces = false } = options
  const header = minor >= 3 ? 88 : minor === 1 ? 64 : 80
  const offset = header + (minor >= 3 ? 19 : thumb ? 8 : 0)
  const bytes = Buffer.alloc(offset + data.length, 0)
  bytes.write('VTF\0')
  bytes.writeUInt32LE(7, 4); bytes.writeUInt32LE(minor, 8); bytes.writeUInt32LE(header, 12)
  bytes.writeUInt16LE(width, 16); bytes.writeUInt16LE(height, 18); bytes.writeUInt16LE(frames, 24)
  if (faces) bytes.writeUInt32LE(0x4000, 20)
  bytes.writeUInt32LE(format, 52); bytes[56] = mips
  if (minor >= 2) bytes.writeUInt16LE(depth, 63)
  if (thumb) { bytes.writeUInt32LE(13, 57); bytes[61] = bytes[62] = 4 }
  if (minor >= 3) { bytes.writeUInt32LE(1, 68); bytes[80] = 0x30; bytes.writeUInt32LE(offset, 84) }
  bytes.set(data, offset)
  return bytes
}
const rgba = (bytes: Uint8Array, frame = 0) => Array.from(decodeVtf(bytes, frame).pixels)
describe('VTF texture pixels', () => {
  it.each([
    [0, [1, 2, 3, 4], [1, 2, 3, 4]], [1, [1, 2, 3, 4], [4, 3, 2, 1]],
    [2, [1, 2, 3], [1, 2, 3, 255]], [3, [1, 2, 3], [3, 2, 1, 255]],
    [5, [8], [8, 8, 8, 255]], [6, [8, 9], [8, 8, 8, 9]], [8, [9], [255, 255, 255, 9]],
    [11, [1, 2, 3, 4], [2, 3, 4, 1]], [12, [1, 2, 3, 4], [3, 2, 1, 4]],
    [16, [1, 2, 3, 4], [3, 2, 1, 255]],
  ] as const)('pixel format %i', (format, input, expected) => {
    expect(rgba(texture(format, [...input]))).toEqual(expected)
  })
  it.each([1, 2, 3, 4, 5])('locates the animated largest mip for 7.%i', minor => {
    const raw = texture(0, [99, 99, 99, 99, 77, 77, 77, 77, ...new Array(8).fill(1),
      1, 2, 3, 4, 5, 6, 7, 8], { minor, frames: 2, mips: 2, width: 2, thumb: true })
    expect(rgba(raw, 1)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect(() => decodeVtf(raw, 2)).toThrow(/frame/)
    expect(() => decodeVtf(raw.subarray(0, -1))).toThrow(/Truncated/)
  })
  it('skips all cubemap faces and volume slices of preceding frames', () => {
    const data = Array.from({ length: 84 }, (_, i) => i)
    const raw = texture(5, data, { width: 2, frames: 2, depth: 3, faces: true, minor: 4 })
    expect(rgba(raw, 1)).toEqual([42, 42, 42, 255, 43, 43, 43, 255])
  })
  it('decodes DXT1 four-color indices and clips a partial block', () => {
    const block = [0, 248, 31, 0, 228, 0, 0, 0]
    expect(rgba(texture(13, [...block, ...block], { width: 5 }))).toEqual([
      255, 0, 0, 255, 0, 0, 255, 255, 170, 0, 85, 255, 85, 0, 170, 255, 255, 0, 0, 255,
    ])
    expect(rgba(texture(20, [0, 0, 255, 255, 3, 0, 0, 0]))).toEqual([0, 0, 0, 0])
  })
  it('decodes DXT3 explicit alpha, including the low nibble first', () => {
    expect(rgba(texture(14, [0xf1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255, 255, 15, 0, 0, 0], { width: 2 })))
      .toEqual([170, 170, 170, 17, 170, 170, 170, 255])
  })
  it.each([[255, 10, [255, 10, 220, 185, 150, 115, 80, 45]], [0, 100, [0, 100, 20, 40, 60, 80, 0, 255]]] as const)(
    'decodes DXT5 alpha indices with endpoints %i,%i', (first, second, expected) => {
      const raw = texture(15, [first, second, 0x88, 0xc6, 0xfa, 0x88, 0xc6, 0xfa, 0, 248, 0, 0, 0, 0, 0, 0],
        { width: 4, height: 4 })
      const pix = rgba(raw)
      expect(pix.filter((_, i) => i % 4 === 3)).toEqual([...expected, ...expected])
      expect(pix.slice(0, 3)).toEqual([255, 0, 0])
    })
  it('rejects inline high-resolution resources and invalid resource offsets', () => {
    const raw = texture(0, [1, 2, 3, 4], { minor: 5 })
    raw[83] = 2
    expect(() => decodeVtf(raw)).toThrow(/resource/)
    raw[83] = 0
    raw.writeUInt32LE(40, 84)
    expect(() => decodeVtf(raw)).toThrow(/resource/)
  })
})

const vmt = '// particle\n"UnlitGeneric" { "$BaseTexture" "sprites\\atlas" $additive 1\n' +
  '$translucent "1" $alphatest "0" $vertexcolor 1 $vertexalpha 1 $depthblend true $overbrightfactor "2.5"\n' +
  'Proxies { AnimatedTexture { "$basetexture" "ignored//proxy" } } }'
describe('VMT KeyValues', () => {
  it('reads top-level flags, shader and texture, preserving nested and quoted values', () => {
    expect(parseVmt(vmt)).toMatchObject({ shader: 'UnlitGeneric', baseTexture: 'sprites/atlas',
      additive: true, translucent: true, alphaTest: false, vertexAlpha: true, vertexColor: true,
      depthBlend: true, overbrightFactor: 2.5 })
    expect(parseVmt('S { a "}" a "two words" }').entries).toEqual([{ key: 'a', value: '}' }, { key: 'a', value: 'two words' }])
    expect(() => parseVmt('S { a { b c }')).toThrow()
  })
})

describe('Vite local asset bridge', () => {
  let fixture: string, game: string, exportsDir: string
  let dev: ViteDevServer, production: PreviewServer
  let base: string, previewBase: string
  const pcf = Buffer.from(encodeDmxBinary(synthetic(2)))
  const image = texture(0, [1, 2, 3, 4])
  const api = (url: string, init?: RequestInit) => fetch(base + url, init)
  const config = (body: unknown) => api('config', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const upload = (url: string) => api(url, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: new Uint8Array(pcf) })
  beforeAll(async () => {
    const cache = path.resolve('node_modules/.cache')
    await fs.mkdir(cache, { recursive: true })
    fixture = await fs.mkdtemp(path.join(cache, 'source-assets-test-'))
    game = path.join(fixture, 'game')
    exportsDir = path.join(fixture, 'export')
    for (const dir of [exportsDir, path.join(game, 'particles/nested'), path.join(game, 'materials/sprites')])
      await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(path.join(game, 'particles/nested/sample.pcf'), pcf)
    await fs.writeFile(path.join(game, 'materials/sprites/smoke.vmt'), vmt)
    await fs.writeFile(path.join(game, 'materials/sprites/atlas.vtf'), image)
    const options = { root: fixture, configFile: false as const, logLevel: 'error' as const }
    dev = await createServer({ ...options, plugins: [sourceAssetPlugin()], server: { host: '127.0.0.1', port: 0, hmr: false } })
    await dev.listen()
    base = 'http://127.0.0.1:' + (dev.httpServer!.address() as AddressInfo).port + '/api/source/'
    production = await preview({ ...options, plugins: [sourceAssetPlugin({ gameRoot: game })],
      preview: { host: '127.0.0.1', port: 0 } })
    previewBase = 'http://127.0.0.1:' + (production.httpServer.address() as AddressInfo).port + '/api/source/'
    expect((await (await api('config')).json()).gameRoot).toBe(defaultGameRoot)
    expect((await config({ gameRoot: game, exportDir: exportsDir })).status).toBe(200)
  })
  afterAll(async () => {
    await dev?.close()
    await production?.close()
    if (fixture) await fs.rm(fixture, { recursive: true, force: true })
  })
  it('lists recursive PCFs and reads their exact bytes in dev and preview', async () => {
    for (const server of [base, previewBase]) {
      const files = await (await fetch(server + 'pcfs')).json()
      expect(files).toContainEqual({ path: 'particles/nested/sample.pcf', size: pcf.length })
      const read = await fetch(server + 'pcf?path=' + encodeURIComponent(files[0].path))
      expect(Buffer.from(await read.arrayBuffer())).toEqual(pcf)
    }
  })
  it('filters materials, reads raw VMT and resolves VMT or direct VTF', async () => {
    const list = await (await api('materials?q=SMOKE')).json()
    expect(list.map((f: { path: string }) => f.path)).toEqual(['materials/sprites/smoke.vmt'])
    expect(await (await api('material?path=' + list[0].path)).text()).toBe(vmt)
    for (const material of ['sprites/smoke', 'materials/sprites/smoke.vmt', 'sprites/atlas.vtf', 'sprites/atlas']) {
      const result = await (await api('texture?material=' + material)).json()
      expect(result.path).toBe('sprites/atlas.vtf')
      expect(Buffer.from(result.data, 'base64')).toEqual(image)
      if (material.includes('smoke')) expect(result.material).toMatchObject({ additive: true, depthBlend: true })
    }
  })
  it('writes nested PCFs to either destination and replaces an existing output', async () => {
    for (const [query, dest] of [['', path.join(game, 'particles')], ['&target=export', exportsDir]]) {
      const url = 'pcf?path=sub/new.pcf' + query
      expect((await upload(url)).status).toBe(200)
      expect((await upload(url)).status).toBe(200)
      expect(await fs.readFile(path.join(dest, 'sub/new.pcf'))).toEqual(pcf)
    }
  })
  it('rejects invalid paths, extensions and origins and keeps the accepted configuration', async () => {
    for (const name of ['../outside.pcf', 'C:\\outside.pcf', 'bad.pcf:stream', 'sub/../x.pcf', '.. /outside.pcf']) {
      expect((await upload('pcf?path=' + encodeURIComponent(name))).status).toBe(403)
    }
    expect((await upload('pcf?path=not-a-particle.txt')).status).toBe(400)
    expect((await api('pcf?path=missing.pcf')).status).toBe(404)
    expect((await api('config', { headers: { origin: 'https://other.invalid' } })).status).toBe(403)
    expect((await config({ gameRoot: 'relative' })).status).toBe(400)
    expect((await (await api('config')).json()).gameRoot).toBe(await fs.realpath(game))
  })
  it('confines reads and writes when a directory junction points outside particles', async () => {
    await fs.symlink(exportsDir, path.join(game, 'particles/link'), 'junction')
    expect((await upload('pcf?path=link/nested/out.pcf')).status).toBe(403)
    expect((await api('pcf?path=link/sub/new.pcf')).status).toBe(403)
    expect(existsSync(path.join(exportsDir, 'nested'))).toBe(false)
  })
})

