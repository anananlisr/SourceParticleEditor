/** Source sheet coordinates are normalized, measured from the top left of the VTF. */
export type UvRect = [number, number, number, number]
export interface VtfSheetFrame {
  duration: number
  uv: UvRect
  uvs: UvRect[]
}
export interface VtfSheetSequence {
  seqNum: number
  clamp: boolean
  totalTime: number
  frames: VtfSheetFrame[]
  frameEnds: number[]
}
export interface VtfSheetData { version: number; sequences: VtfSheetSequence[] }
export interface DecodedVtf {
  width: number
  height: number
  frames: number
  frameIndex: number
  format: number
  pixels: Uint8ClampedArray
  sheet?: VtfSheetData
}

function parseSheet(file: DataView, offset: number): VtfSheetData {
  if (offset + 4 > file.byteLength) throw Error('Truncated VTF sheet size')
  const length = file.getUint32(offset, true)
  if (length < 8 || offset + 4 + length > file.byteLength) throw Error('Invalid VTF sheet resource length')
  // Each non-legacy VTF resource has a byte count before its payload.
  const data = new DataView(file.buffer, file.byteOffset + offset + 4, length)
  const version = data.getInt32(0, true), count = data.getInt32(4, true)
  if (version !== 0 && version !== 1) throw Error('Unsupported VTF sheet version ' + version)
  if (count < 0 || count > (length-8)/16) throw Error('Invalid VTF sheet sequence count')
  let pos = 8
  const sequences: VtfSheetSequence[] = []
  for (let s = 0; s < count; s++) {
    if (pos + 16 > length) throw Error('Truncated VTF sheet sequence')
    const seqNum = data.getInt32(pos,true), clamp = !!data.getInt32(pos+4,true)
    const n = data.getInt32(pos+8,true), totalTime = data.getFloat32(pos+12,true)
    const layers = version === 0 ? 1 : 4
    pos += 16
    if (n < 1 || n > (length-pos)/(4+16*layers) || !Number.isFinite(totalTime)) throw Error('Invalid VTF sheet frames')
    const frames: VtfSheetFrame[] = [], frameEnds: number[] = []
    let end = 0
    for (let i = 0; i < n; i++) {
      const duration = data.getFloat32(pos,true)
      if (!Number.isFinite(duration) || duration < 0) throw Error('Invalid VTF sheet frame duration')
      pos += 4
      const uvs: UvRect[] = []
      for (let j = 0; j < layers; j++, pos += 16) {
        const rect: UvRect = [data.getFloat32(pos,true),data.getFloat32(pos+4,true),
          data.getFloat32(pos+8,true),data.getFloat32(pos+12,true)]
        if (!rect.every(Number.isFinite)) throw Error('Invalid VTF sheet UV')
        uvs.push(rect)
      }
      frames.push({duration, uv:uvs[0], uvs})
      frameEnds.push(end += duration)
    }
    sequences.push({seqNum,clamp,totalTime,frames,frameEnds})
  }
  return {version,sequences}
}

/** Absolute sequence time or a normalized lifetime. Sequence IDs need not be contiguous. */
export function sampleVtfSheet(sheet: VtfSheetData, sequence: number, time: number, fitLifetime = false) {
  const seq = sheet.sequences.find(s=>s.seqNum === Math.floor(sequence)) ?? sheet.sequences[0]
  const full: UvRect = [0,0,1,1]
  if (!seq) return {uv:full,nextUv:full,blend:0}
  const {frames,frameEnds} = seq
  const end = frameEnds[frames.length-1]
  const span = seq.totalTime > 0 ? seq.totalTime : end
  const phase = fitLifetime ? time : span > 0 ? time/span : 0
  const clamped = fitLifetime || seq.clamp
  const t = (clamped ? Math.max(0,Math.min(1,phase)) : phase - Math.floor(phase))*end
  let lo = 0, hi = frames.length-1
  while (lo < hi) {
    const mid = (lo+hi) >>> 1
    if (t < frameEnds[mid]) hi = mid
    else lo = mid+1
  }
  const frame = frames[lo]
  const next = lo+1 < frames.length ? lo+1 : clamped ? lo : 0
  const blend = next === lo || !frame.duration ? 0 : Math.min(1,(t-(frameEnds[lo-1]??0))/frame.duration)
  return {uv:frame.uv,nextUv:frames[next].uv,blend}
}

// Per-output-channel source byte index. -1 supplies opaque white.
const channels: Record<number, readonly number[]> = {
  0: [0, 1, 2, 3], 1: [3, 2, 1, 0], 2: [0, 1, 2, -1], 3: [2, 1, 0, -1],
  5: [0, 0, 0, -1], 6: [0, 0, 0, 1], 8: [-1, -1, -1, 0],
  11: [1, 2, 3, 0], 12: [2, 1, 0, 3], 16: [2, 1, 0, -1],
}
const strides: Record<number, number> = { 0: 4, 1: 4, 2: 3, 3: 3, 5: 1, 6: 2, 8: 1, 11: 4, 12: 4, 16: 4 }

function imageSize(width: number, height: number, format: number) {
  if (format === 13 || format === 14 || format === 15 || format === 20)
    return Math.ceil(width / 4) * Math.ceil(height / 4) * (format === 14 || format === 15 ? 16 : 8)
  if (!strides[format]) throw Error('Unsupported VTF pixel format ' + format)
  return width * height * strides[format]
}
function rgb565(word: number) {
  const r = word >> 11, g = (word >> 5) & 63, b = word & 31
  return [(r << 3) | (r >> 2), (g << 2) | (g >> 4), (b << 3) | (b >> 2), 255]
}
function mix(a: number[], b: number[], wa: number, wb: number) {
  return a.map((v, i) => Math.floor((wa * v + wb * b[i]) / (wa + wb)))
}
function dxt(view: DataView, offset: number, width: number, height: number, format: number, out: Uint8ClampedArray) {
  const dxt1 = format === 13 || format === 20
  for (let by = 0; by < height; by += 4) for (let bx = 0; bx < width; bx += 4) {
    const colors = offset + (dxt1 ? 0 : 8)
    const c0 = view.getUint16(colors, true), c1 = view.getUint16(colors + 2, true)
    const a = rgb565(c0), b = rgb565(c1)
    const palette = c0 > c1 || !dxt1
      ? [a, b, mix(a, b, 2, 1), mix(a, b, 1, 2)]
      : [a, b, mix(a, b, 1, 1), [0, 0, 0, 0]]
    const indices = view.getUint32(colors + 4, true)
    const alpha: number[] = []
    if (format === 15) {
      const first = view.getUint8(offset), second = view.getUint8(offset + 1)
      alpha.push(first, second)
      const div = first > second ? 7 : 5
      for (let i = 1; i < div; i++) alpha.push(Math.floor(((div - i) * first + i * second) / div))
      if (div === 5) alpha.push(0, 255)
    }
    for (let y = 0; y < Math.min(4, height - by); y++) for (let x = 0; x < Math.min(4, width - bx); x++) {
      const i = y * 4 + x
      const dest = ((by + y) * width + bx + x) * 4
      out.set(palette[(indices >>> (2 * i)) & 3], dest)
      if (format === 14) {
        const packed = view.getUint8(offset + (i >> 1))
        out[dest + 3] = ((packed >> (4 * (i & 1))) & 15) * 17
      } else if (format === 15) {
        const bit = 3 * i
        const packed = view.getUint16(offset + 2 + (bit >> 3), true)
        out[dest + 3] = alpha[(packed >> (bit & 7)) & 7]
      }
    }
    offset += dxt1 ? 8 : 16
  }
}

/** Returns face zero, slice zero of the largest mip in the selected frame. */
export function decodeVtf(input: Uint8Array | ArrayBuffer, frameIndex = 0): DecodedVtf {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length < 63 || v.getUint32(0, true) !== 0x00465456) throw Error('Invalid VTF header')
  const minor = v.getUint32(8, true)
  if (v.getUint32(4, true) !== 7 || minor < 1 || minor > 5) throw Error('Unsupported VTF version')
  const header = v.getUint32(12, true)
  if (header < (minor >= 3 ? 80 : minor === 2 ? 65 : 63) || header > bytes.length) throw Error('Invalid VTF header size')
  const width = v.getUint16(16, true), height = v.getUint16(18, true), frames = v.getUint16(24, true)
  const format = v.getInt32(52, true), mips = bytes[56], depth = minor >= 2 ? v.getUint16(63, true) : 1
  if (!width || !height || !depth || !mips || mips > 1 + Math.floor(Math.log2(Math.max(width, height, depth))))
    throw Error('Invalid VTF dimensions or mip count')
  if (!Number.isInteger(frameIndex) || frameIndex < 0 || frameIndex >= frames) throw Error('Invalid VTF frame index')
  const envMap = (v.getUint32(20, true) & 0x4000) !== 0
  const faces = envMap ? (minor < 5 && v.getUint16(26, true) !== 0xffff ? 7 : 6) : 1
  let offset = header
  let sheet: VtfSheetData | undefined
  if (minor >= 3) {
    const count = v.getUint32(68, true)
    if (80 + count * 8 > header) throw Error('Invalid VTF resource directory')
    let found = false
    for (let i = 0; i < count; i++) {
      const entry = 80 + i * 8
      const tag = v.getUint32(entry, true)
      if ((tag & 0xffffff) === 0x10) {
        const start = v.getUint32(entry+4,true)
        if ((bytes[entry+3]&2) || start < header) throw Error('Invalid VTF sheet offset')
        sheet = parseSheet(v,start)
      }
      if ((tag & 0xffffff) !== 0x30) continue
      offset = v.getUint32(entry + 4, true)
      if ((bytes[entry + 3] & 2) || offset < header) throw Error('Invalid VTF high-resolution resource')
      found = true
    }
    if (!found) throw Error('Missing VTF high-resolution resource')
  } else if (bytes[61] && bytes[62]) {
    offset += imageSize(bytes[61], bytes[62], v.getInt32(57, true))
  }
  for (let level = mips - 1; level > 0; level--) {
    const size = imageSize(Math.max(1, width >> level), Math.max(1, height >> level), format)
    offset += size * frames * faces * Math.max(1, depth >> level)
  }
  const size = imageSize(width, height, format)
  if (offset + size * frames * faces * depth > bytes.length) throw Error('Truncated VTF image data')
  offset += frameIndex * size * faces * depth
  const pixels = new Uint8ClampedArray(width * height * 4)
  const mapping = channels[format]
  if (mapping) {
    const stride = strides[format]
    for (let i = 0, p = offset; i < pixels.length; i += 4, p += stride)
      for (let c = 0; c < 4; c++) pixels[i + c] = mapping[c] < 0 ? 255 : bytes[p + mapping[c]]
  } else dxt(v, offset, width, height, format, pixels)
  return { width, height, frames, frameIndex, format, pixels, ...(sheet && {sheet}) }
}
