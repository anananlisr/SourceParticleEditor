import { scalarTypes, type DmxDocument, type DmxElement, type DmxValue,
  type EncodingVersion, type ElementRef, type ScalarType } from '../types/pcf'

const utf8 = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const guidOrder = [3, 2, 1, 0, 5, 4, 7, 6, 8, 9, 10, 11, 12, 13, 14, 15]
const guidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const dimensions: Partial<Record<ScalarType, number>> = {
  color: 4, vector2: 2, vector3: 3, vector4: 4, qangle: 3, quaternion: 4, vmatrix: 16,
}

class Reader {
  pos = 0
  readonly view: DataView
  constructor(readonly data: Uint8Array) {
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  }
  take(n: number) {
    if (n < 0 || n > this.data.length - this.pos) throw Error('Truncated DMX at ' + this.pos)
    const start = this.pos
    this.pos += n
    return start
  }
  u8() { return this.view.getUint8(this.take(1)) }
  int(wide = true) {
    return wide ? this.view.getInt32(this.take(4), true) : this.view.getInt16(this.take(2), true)
  }
  float() { return this.view.getFloat32(this.take(4), true) }
  count(wide = true, minBytes = 1) {
    const n = this.int(wide)
    if (n < 0 || n > (this.data.length - this.pos) / minBytes) throw Error('Invalid DMX count ' + n)
    return n
  }
  bytes(n: number) {
    const start = this.take(n)
    return this.data.subarray(start, this.pos)
  }
  str() {
    const end = this.data.indexOf(0, this.pos)
    if (end < 0) throw Error('Unterminated DMX string')
    const bytes = this.bytes(end - this.pos)
    this.pos++
    try { return decoder.decode(bytes) } catch {
      // Older assets may contain local code-page bytes. Escape those bytes reversibly.
      return Array.from(bytes, b => String.fromCharCode(b < 128 ? b : 0xdc00 + b)).join('')
    }
  }
  guid() {
    const bytes = this.bytes(16)
    const hex = guidOrder.map(i => bytes[i].toString(16).padStart(2, '0')).join('')
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
  }
}

class Writer {
  data = new Uint8Array(4096)
  view = new DataView(this.data.buffer)
  pos = 0
  reserve(n: number) {
    const start = this.pos
    this.pos += n
    if (this.pos > this.data.length) {
      const next = new Uint8Array(Math.max(this.pos, this.data.length * 2))
      next.set(this.data)
      this.data = next
      this.view = new DataView(next.buffer)
    }
    return start
  }
  bytes(bytes: Uint8Array) {
    const at = this.reserve(bytes.length)
    this.data.set(bytes, at)
  }
  int(n: number, wide = true) {
    const limit = wide ? 2147483648 : 32768
    if (!Number.isInteger(n) || n < -limit || n >= limit) throw Error('DMX integer out of range: ' + n)
    const at = this.reserve(wide ? 4 : 2)
    if (wide) this.view.setInt32(at, n, true)
    else this.view.setInt16(at, n, true)
  }
  u8(n: number) {
    if (!Number.isInteger(n) || n < 0 || n > 255) throw Error('Invalid byte')
    const at = this.reserve(1)
    this.data[at] = n
  }
  float(n: number) {
    const at = this.reserve(4)
    this.view.setFloat32(at, n, true)
  }
  str(s: string) {
    if (s.includes('\0')) throw Error('NUL in DMX string')
    for (const part of s.split(/([\uDC80-\uDCFF])/u)) {
      if (part.length === 1 && part.charCodeAt(0) >= 0xdc80 && part.charCodeAt(0) <= 0xdcff)
        this.u8(part.charCodeAt(0) - 0xdc00)
      else this.bytes(utf8.encode(part))
    }
    this.u8(0)
  }
  guid(id: string) {
    if (!guidPattern.test(id)) throw Error('Invalid element GUID: ' + id)
    const hex = id.replaceAll('-', '')
    for (const i of guidOrder) this.u8(parseInt(hex.slice(i * 2, i * 2 + 2), 16))
  }
}

function widths(version: EncodingVersion, wide: boolean) {
  return { count: version >= 4 || (version === 3 && wide), index: version === 5 || (version === 4 && wide) }
}

function readBody(r: Reader, version: EncodingVersion, formatVersion: 1 | 2, wide: boolean, legacyId: boolean): DmxDocument {
  const width = widths(version, wide)
  const strings: string[] = []
  const nstrings = r.count(width.count)
  for (let i = 0; i < nstrings; i++) strings.push(r.str())
  function indexed(allowEmpty = false) {
    const index = r.int(width.index)
    if (allowEmpty && index === -1) return ''
    if (index < 0 || index >= strings.length) throw Error('Invalid DMX string index ' + index)
    return strings[index]
  }
  const elements: DmxElement[] = []
  const ids = new Set<string>()
  const size = r.count(true, 23)
  for (let i = 0; i < size; i++) {
    const type = indexed()
    const name = version >= 4 ? indexed(true) : r.str()
    const id = r.guid()
    if (ids.has(id)) throw Error('Duplicate DMX element GUID ' + id)
    ids.add(id)
    elements.push({ type, name, id, attributes: Object.create(null) })
  }

  function scalar(type: ScalarType, array: boolean) {
    switch (type) {
      case 'element': {
        const index = r.int()
        if (index === -1) return null
        if (index === -2) return { stub: r.str() }
        if (index < 0 || index >= size) throw Error('Invalid DMX element index ' + index)
        return elements[index].id
      }
      case 'int': return r.int()
      case 'float': return r.float()
      case 'bool': return r.u8() !== 0
      case 'string': return version >= 4 && !array ? indexed(true) : r.str()
      case 'binary': return Uint8Array.from(r.bytes(r.count()))
      case 'time': return r.int() / 10000
      case 'objectid': return r.guid()
      default: return Array.from({ length: dimensions[type]! }, () => type === 'color' ? r.u8() : r.float())
    }
  }
  for (const el of elements) {
    const count = r.count(true, 3)
    for (let i = 0; i < count; i++) {
      const name = indexed()
      const code = r.u8()
      if (code < 1 || code > 28) throw Error('Invalid DMX attribute type ' + code)
      const array = code > 14
      const base = scalarTypes[(code - 1) % 14]
      const type = base === 'time' && legacyId ? 'objectid' : base
      if (Object.hasOwn(el.attributes, name)) throw Error('Duplicate DMX attribute ' + name)
      el.attributes[name] = (array
        ? { type: type + '[]', value: Array.from({ length: r.count() }, () => scalar(type, true)) }
        : { type, value: scalar(type, false) }) as DmxValue
    }
  }
  if (r.pos !== r.data.length) throw Error('Unexpected trailing DMX bytes at ' + r.pos)
  return { encodingVersion: version, formatVersion, elements, stringTable: strings, ...(wide && { wideLayout: true }) }
}

export function decodeDmxBinary(input: Uint8Array | ArrayBuffer, options: { v2Type7?: 'time' | 'objectid' } = {}): DmxDocument {
  const r = new Reader(input instanceof Uint8Array ? input : new Uint8Array(input))
  const header = /^<!-- dmx encoding binary ([2-5]) format pcf ([12]) -->\n$/.exec(r.str())
  if (!header) throw Error('Unsupported DMX/PCF header')
  const version = Number(header[1]) as EncodingVersion
  const start = r.pos
  const layouts = version === 3 || version === 4 ? [false, true] : [false]
  const legacyIds = version !== 2 ? [false] : options.v2Type7 ? [options.v2Type7 === 'objectid'] : [true, false]
  const errors: string[] = []
  for (const wide of layouts) for (const legacy of legacyIds) {
    r.pos = start
    try { return readBody(r, version, Number(header[2]) as 1 | 2, wide, legacy) }
    catch (err) { errors.push((err as Error).message) }
  }
  throw Error('Invalid DMX: ' + [...new Set(errors)].join(' / '))
}

export function encodeDmxBinary(doc: DmxDocument, version: EncodingVersion = doc.encodingVersion ?? 2): Uint8Array {
  const width = widths(version, !!doc.wideLayout && version === doc.encodingVersion)
  const w = new Writer()
  const strings = [...(doc.stringTable ?? [])]
  const stringIndices = new Map(strings.map((s, i) => [s, i]))
  const indices = new Map(doc.elements.map((el, i) => [el.id, i]))
  if (indices.size !== doc.elements.length) throw Error('Duplicate element GUID')
  function intern(s: string) {
    if (stringIndices.has(s)) return
    stringIndices.set(s, strings.length)
    strings.push(s)
  }
  for (const el of doc.elements) {
    intern(el.type)
    if (version >= 4) intern(el.name)
    for (const [key, attr] of Object.entries(el.attributes)) {
      intern(key)
      if (attr.type === 'string' && version >= 4) intern(attr.value)
    }
  }
  const index = (s: string) => w.int(stringIndices.get(s)!, width.index)
  w.str(`<!-- dmx encoding binary ${version} format pcf ${doc.formatVersion} -->\n`)
  w.int(strings.length, width.count)
  for (const s of strings) w.str(s)
  w.int(doc.elements.length)
  for (const el of doc.elements) {
    index(el.type)
    if (version >= 4) index(el.name)
    else w.str(el.name)
    w.guid(el.id)
  }

  function scalar(type: ScalarType, value: unknown, array: boolean) {
    switch (type) {
      case 'element': {
        const ref = value as ElementRef
        if (ref === null) w.int(-1)
        else if (typeof ref === 'object') { w.int(-2); w.str(ref.stub) }
        else {
          const target = indices.get(ref)
          if (target === undefined) throw Error('Unknown DMX element ' + ref)
          w.int(target)
        }
        break
      }
      case 'int': w.int(value as number); break
      case 'float': w.float(value as number); break
      case 'bool': w.u8(value ? 1 : 0); break
      case 'string': version >= 4 && !array ? index(value as string) : w.str(value as string); break
      case 'binary': {
        const bytes = value as Uint8Array
        w.int(bytes.length)
        w.bytes(bytes)
        break
      }
      case 'time': w.int(Math.round((value as number) * 10000)); break
      case 'objectid': w.guid(value as string); break
      default: {
        const components = value as number[]
        if (components.length !== dimensions[type]) throw Error('Wrong component count for ' + type)
        for (const n of components) type === 'color' ? w.u8(n) : w.float(n)
      }
    }
  }
  let type7: ScalarType | undefined
  for (const el of doc.elements) {
    const attrs = Object.entries(el.attributes)
    w.int(attrs.length)
    for (const [key, attr] of attrs) {
      index(key)
      const array = attr.type.endsWith('[]')
      const type = (array ? attr.type.slice(0, -2) : attr.type) as ScalarType
      if (type === 'objectid' || type === 'time') {
        if (type === 'objectid' && version !== 2 || type7 && type7 !== type)
          throw Error('Incompatible DMX type 7 encoding')
        type7 = type
      }
      const code = scalarTypes.indexOf(type === 'objectid' ? 'time' : type) + 1
      if (!code) throw Error('Unknown DMX type ' + type)
      w.u8(code + (array ? 14 : 0))
      if (array) {
        const values = attr.value as unknown[]
        w.int(values.length)
        for (const v of values) scalar(type, v, true)
      } else scalar(type, attr.value, false)
    }
  }
  return w.data.slice(0, w.pos)
}
