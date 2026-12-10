export type Vec3 = [number, number, number]
export type Quat = [number, number, number, number] // x, y, z, w
/** 3x4 row-major transform matrix: [r00,r01,r02,tx, r10,r11,r12,ty, r20,r21,r22,tz] */
export type Mat3x4 = [
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
]

export interface MdlBone {
  index: number
  name: string
  parent: number
  localPos: Vec3
  localQuat: Quat
  worldMatrix: Mat3x4
  worldPos: Vec3
  worldQuat: Quat
  worldAngles: Vec3 // pitch, yaw, roll (degrees, Source convention)
}

export interface MdlAttachment {
  index: number
  name: string
  flags: number
  boneIndex: number
  boneName: string
  localMatrix: Mat3x4
  worldMatrix: Mat3x4
  worldPos: Vec3
  worldQuat: Quat
  worldAngles: Vec3
}

export interface MdlMaterialSlot {
  index: number
  name: string
  candidates: string[]
}

export interface MdlSubMesh {
  materialIndex: number
  positions: Float32Array
  normals: Float32Array
  uvs: Float32Array
  indices: Uint32Array
}

export interface ParsedMdl {
  name: string
  version: number
  bones: MdlBone[]
  attachments: MdlAttachment[]
  materials: MdlMaterialSlot[]
  cdtextures: string[]
  meshes: MdlSubMesh[]
  bounds: { min: Vec3; max: Vec3 }
  vertexCount: number
  triangleCount: number
}

const textDecoder = new TextDecoder('utf-8')

function readCString(bytes: Uint8Array, offset: number, maxLen = 256): string {
  if (offset < 0 || offset >= bytes.length) return ''
  let end = offset
  const limit = Math.min(bytes.length, offset + maxLen)
  while (end < limit && bytes[end] !== 0) end++
  return textDecoder.decode(bytes.subarray(offset, end))
}

export function quatToMat3x4(q: Quat, pos: Vec3): Mat3x4 {
  const [x, y, z, w] = q
  const xx = x * x, yy = y * y, zz = z * z
  const xy = x * y, xz = x * z, yz = y * z
  const wx = w * x, wy = w * y, wz = w * z
  return [
    1 - 2 * (yy + zz), 2 * (xy - wz), 2 * (xz + wy), pos[0],
    2 * (xy + wz), 1 - 2 * (xx + zz), 2 * (yz - wx), pos[1],
    2 * (xz - wy), 2 * (yz + wx), 1 - 2 * (xx + yy), pos[2],
  ]
}

export function multiplyMat3x4(a: Mat3x4, b: Mat3x4): Mat3x4 {
  return [
    a[0] * b[0] + a[1] * b[4] + a[2] * b[8],
    a[0] * b[1] + a[1] * b[5] + a[2] * b[9],
    a[0] * b[2] + a[1] * b[6] + a[2] * b[10],
    a[0] * b[3] + a[1] * b[7] + a[2] * b[11] + a[3],

    a[4] * b[0] + a[5] * b[4] + a[6] * b[8],
    a[4] * b[1] + a[5] * b[5] + a[6] * b[9],
    a[4] * b[2] + a[5] * b[6] + a[6] * b[10],
    a[4] * b[3] + a[5] * b[7] + a[6] * b[11] + a[7],

    a[8] * b[0] + a[9] * b[4] + a[10] * b[8],
    a[8] * b[1] + a[9] * b[5] + a[10] * b[9],
    a[8] * b[2] + a[9] * b[6] + a[10] * b[10],
    a[8] * b[3] + a[9] * b[7] + a[10] * b[11] + a[11],
  ]
}

export function mat3x4ToQuat(m: Mat3x4): Quat {
  const m00 = m[0], m01 = m[1], m02 = m[2]
  const m10 = m[4], m11 = m[5], m12 = m[6]
  const m20 = m[8], m21 = m[9], m22 = m[10]
  const trace = m00 + m11 + m22
  let x = 0, y = 0, z = 0, w = 1
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2
    w = 0.25 * s
    x = (m21 - m12) / s
    y = (m02 - m20) / s
    z = (m10 - m01) / s
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2
    w = (m21 - m12) / s
    x = 0.25 * s
    y = (m01 + m10) / s
    z = (m02 + m20) / s
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2
    w = (m02 - m20) / s
    x = (m01 + m10) / s
    y = 0.25 * s
    z = (m12 + m21) / s
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2
    w = (m10 - m01) / s
    x = (m02 + m20) / s
    y = (m12 + m21) / s
    z = 0.25 * s
  }
  const len = Math.hypot(x, y, z, w) || 1
  return [x / len, y / len, z / len, w / len]
}

/** Convert Source 3x4 rotation matrix to Source QAngle [pitch, yaw, roll] in degrees. */
export function mat3x4ToAngles(m: Mat3x4): Vec3 {
  const rad = 180 / Math.PI
  const xyDist = Math.hypot(m[0], m[4])
  if (xyDist > 0.001) {
    const yaw = Math.atan2(m[4], m[0]) * rad
    const pitch = Math.atan2(-m[8], xyDist) * rad
    const roll = Math.atan2(m[9], m[10]) * rad
    return [pitch, yaw, roll]
  }
  const yaw = Math.atan2(-m[1], m[5]) * rad
  const pitch = Math.atan2(-m[8], xyDist) * rad
  return [pitch, yaw, 0]
}

interface VvdData {
  positions: Float32Array
  normals: Float32Array
  uvs: Float32Array
  count: number
}

function parseVvd(bytes: Uint8Array): VvdData {
  if (bytes.byteLength < 64) throw new Error('VVD 文件过小')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const id = view.getInt32(0, true)
  if (id !== 0x56534449) throw new Error('无效的 VVD 文件头（非 IDSV）')
  const numLODVertexes0 = view.getInt32(16, true)
  const numFixups = view.getInt32(48, true)
  const fixupTableStart = view.getInt32(52, true)
  const vertexDataStart = view.getInt32(56, true)

  const readVert = (srcIndex: number, dstIndex: number, pos: Float32Array, norm: Float32Array, uv: Float32Array) => {
    const base = vertexDataStart + srcIndex * 48
    if (base + 48 > bytes.byteLength) return
    // m_BoneWeights (16B) -> m_vecPosition (12B) -> m_vecNormal (12B) -> m_vecTexCoord (8B)
    pos[dstIndex * 3] = view.getFloat32(base + 16, true)
    pos[dstIndex * 3 + 1] = view.getFloat32(base + 20, true)
    pos[dstIndex * 3 + 2] = view.getFloat32(base + 24, true)
    norm[dstIndex * 3] = view.getFloat32(base + 28, true)
    norm[dstIndex * 3 + 1] = view.getFloat32(base + 32, true)
    norm[dstIndex * 3 + 2] = view.getFloat32(base + 36, true)
    uv[dstIndex * 2] = view.getFloat32(base + 40, true)
    uv[dstIndex * 2 + 1] = view.getFloat32(base + 44, true)
  }

  if (numFixups > 0 && fixupTableStart > 0 && fixupTableStart + numFixups * 12 <= bytes.byteLength) {
    let total = 0
    const chunks: { src: number; count: number }[] = []
    for (let i = 0; i < numFixups; i++) {
      const off = fixupTableStart + i * 12
      const lod = view.getInt32(off, true)
      const src = view.getInt32(off + 4, true)
      const count = view.getInt32(off + 8, true)
      if (lod >= 0 && count > 0) {
        chunks.push({ src, count })
        total += count
      }
    }
    const positions = new Float32Array(total * 3)
    const normals = new Float32Array(total * 3)
    const uvs = new Float32Array(total * 2)
    let dst = 0
    for (const chunk of chunks) {
      for (let i = 0; i < chunk.count; i++, dst++) readVert(chunk.src + i, dst, positions, normals, uvs)
    }
    return { positions, normals, uvs, count: total }
  }

  const maxVerts = Math.max(0, Math.floor((bytes.byteLength - vertexDataStart) / 48))
  const count = Math.min(Math.max(0, numLODVertexes0), maxVerts)
  const positions = new Float32Array(count * 3)
  const normals = new Float32Array(count * 3)
  const uvs = new Float32Array(count * 2)
  for (let i = 0; i < count; i++) readVert(i, i, positions, normals, uvs)
  return { positions, normals, uvs, count }
}

interface MdlMeshMeta {
  material: number
  vertexoffset: number
  numvertices: number
}
interface MdlModelMeta {
  vertexStart: number
  meshes: MdlMeshMeta[]
}
interface MdlBodyPartMeta {
  models: MdlModelMeta[]
}

function parseMdlBodyParts(view: DataView, byteLength: number, numBodyParts: number, bodyPartIndex: number): MdlBodyPartMeta[] {
  const parts: MdlBodyPartMeta[] = []
  if (numBodyParts <= 0 || bodyPartIndex <= 0) return parts
  for (let bp = 0; bp < numBodyParts; bp++) {
    const bpOff = bodyPartIndex + bp * 16
    if (bpOff + 16 > byteLength) break
    const numModels = view.getInt32(bpOff + 4, true)
    const modelIndex = view.getInt32(bpOff + 12, true)
    const models: MdlModelMeta[] = []
    for (let m = 0; m < numModels; m++) {
      const mOff = bpOff + modelIndex + m * 148
      if (mOff + 148 > byteLength) break
      const numMeshes = view.getInt32(mOff + 72, true)
      const meshIndex = view.getInt32(mOff + 76, true)
      const vertexIndexBytes = view.getInt32(mOff + 84, true)
      const vertexStart = Math.max(0, Math.floor(vertexIndexBytes / 48))
      const meshes: MdlMeshMeta[] = []
      for (let k = 0; k < numMeshes; k++) {
        const meshOff = mOff + meshIndex + k * 116
        if (meshOff + 116 > byteLength) break
        const material = view.getInt32(meshOff, true)
        const numvertices = view.getInt32(meshOff + 8, true)
        const vertexoffset = view.getInt32(meshOff + 12, true)
        meshes.push({ material, vertexoffset, numvertices })
      }
      models.push({ vertexStart, meshes })
    }
    parts.push({ models })
  }
  return parts
}

function parseVtxMeshes(vtxBytes: Uint8Array, vvd: VvdData, bodyParts: MdlBodyPartMeta[]): MdlSubMesh[] {
  if (vtxBytes.byteLength < 36) return []
  const view = new DataView(vtxBytes.buffer, vtxBytes.byteOffset, vtxBytes.byteLength)
  const version = view.getInt32(0, true)
  if (version !== 7) return []
  const numBodyParts = view.getInt32(28, true)
  const bodyPartOffset = view.getInt32(32, true)
  if (numBodyParts <= 0 || bodyPartOffset <= 0) return []

  const buckets = new Map<number, { pos: number[]; norm: number[]; uv: number[]; idx: number[]; vertMap: Map<number, number> }>()
  const getBucket = (matIndex: number) => {
    let b = buckets.get(matIndex)
    if (!b) {
      b = { pos: [], norm: [], uv: [], idx: [], vertMap: new Map() }
      buckets.set(matIndex, b)
    }
    return b
  }

  const bpCount = Math.min(numBodyParts, bodyParts.length)
  for (let bp = 0; bp < bpCount; bp++) {
    const bpOff = bodyPartOffset + bp * 8
    if (bpOff + 8 > vtxBytes.byteLength) break
    const vtxNumModels = view.getInt32(bpOff, true)
    const vtxModelOff = view.getInt32(bpOff + 4, true)
    const mdlPart = bodyParts[bp]
    if (!mdlPart.models.length || vtxNumModels <= 0) continue

    // Render active default submodel (index 0, or first non-empty model)
    const modelIdx = mdlPart.models[0]?.meshes.length ? 0 : mdlPart.models.findIndex(m => m.meshes.length > 0)
    if (modelIdx < 0 || modelIdx >= vtxNumModels) continue
    const mdlModel = mdlPart.models[modelIdx]

    const mOff = bpOff + vtxModelOff + modelIdx * 8
    if (mOff + 8 > vtxBytes.byteLength) continue
    const numLODs = view.getInt32(mOff, true)
    const lodOff = view.getInt32(mOff + 4, true)
    if (numLODs <= 0) continue

    // Use LOD 0
    const lod0Off = mOff + lodOff
    if (lod0Off + 12 > vtxBytes.byteLength) continue
    const numMeshes = view.getInt32(lod0Off, true)
    const meshOffset = view.getInt32(lod0Off + 4, true)
    const meshCount = Math.min(numMeshes, mdlModel.meshes.length)

    for (let mi = 0; mi < meshCount; mi++) {
      const meshOff = lod0Off + meshOffset + mi * 9
      if (meshOff + 9 > vtxBytes.byteLength) break
      const numStripGroups = view.getInt32(meshOff, true)
      const stripGroupOffset = view.getInt32(meshOff + 4, true)
      const mdlMesh = mdlModel.meshes[mi]
      const bucket = getBucket(Math.max(0, mdlMesh.material))

      // Detect StripGroupHeader_t stride: standard 25 bytes (v7)
      const sgStride = 25
      for (let sg = 0; sg < numStripGroups; sg++) {
        const sgOff = meshOff + stripGroupOffset + sg * sgStride
        if (sgOff + 25 > vtxBytes.byteLength) break
        const numVerts = view.getInt32(sgOff, true)
        const vertOffset = view.getInt32(sgOff + 4, true)
        const numIndices = view.getInt32(sgOff + 8, true)
        const indexOffset = view.getInt32(sgOff + 12, true)
        if (numVerts <= 0 || numIndices < 3) continue
        const vertBase = sgOff + vertOffset
        const idxBase = sgOff + indexOffset
        if (vertBase < 0 || vertBase + numVerts * 9 > vtxBytes.byteLength) continue
        if (idxBase < 0 || idxBase + numIndices * 2 > vtxBytes.byteLength) continue

        for (let k = 0; k + 2 < numIndices; k += 3) {
          const tri: number[] = []
          let valid = true
          for (let corner = 0; corner < 3; corner++) {
            const sgVertIdx = view.getUint16(idxBase + (k + corner) * 2, true)
            if (sgVertIdx >= numVerts) { valid = false; break }
            const origMeshVertId = view.getUint16(vertBase + sgVertIdx * 9 + 4, true)
            const vvdIdx = mdlModel.vertexStart + mdlMesh.vertexoffset + origMeshVertId
            if (vvdIdx < 0 || vvdIdx >= vvd.count) { valid = false; break }
            let localIdx = bucket.vertMap.get(vvdIdx)
            if (localIdx === undefined) {
              localIdx = bucket.pos.length / 3
              bucket.vertMap.set(vvdIdx, localIdx)
              bucket.pos.push(vvd.positions[vvdIdx * 3], vvd.positions[vvdIdx * 3 + 1], vvd.positions[vvdIdx * 3 + 2])
              bucket.norm.push(vvd.normals[vvdIdx * 3], vvd.normals[vvdIdx * 3 + 1], vvd.normals[vvdIdx * 3 + 2])
              bucket.uv.push(vvd.uvs[vvdIdx * 2], vvd.uvs[vvdIdx * 2 + 1])
            }
            tri.push(localIdx)
          }
          if (valid) bucket.idx.push(tri[0], tri[1], tri[2])
        }
      }
    }
  }

  const result: MdlSubMesh[] = []
  for (const [materialIndex, b] of buckets) {
    if (!b.idx.length) continue
    result.push({
      materialIndex,
      positions: new Float32Array(b.pos),
      normals: new Float32Array(b.norm),
      uvs: new Float32Array(b.uv),
      indices: new Uint32Array(b.idx),
    })
  }
  return result
}

export function parseMdl(mdlBytes: Uint8Array, vvdBytes?: Uint8Array | null, vtxBytes?: Uint8Array | null): ParsedMdl {
  if (mdlBytes.byteLength < 256) throw new Error('MDL 文件过小或已截断')
  const view = new DataView(mdlBytes.buffer, mdlBytes.byteOffset, mdlBytes.byteLength)
  const id = view.getInt32(0, true)
  if (id !== 0x54534449) throw new Error('无效的 MDL 文件头（非 IDST）')
  const version = view.getInt32(4, true)
  if (version < 44 || version > 53) throw new Error(`不支持的 MDL 版本: ${version}`)

  const name = readCString(mdlBytes, 12, 64).replaceAll('\\', '/')
  const hullMin: Vec3 = [view.getFloat32(104, true), view.getFloat32(108, true), view.getFloat32(112, true)]
  const hullMax: Vec3 = [view.getFloat32(116, true), view.getFloat32(120, true), view.getFloat32(124, true)]

  const numBones = view.getInt32(156, true)
  const boneIndex = view.getInt32(160, true)
  const numTextures = view.getInt32(204, true)
  const textureIndex = view.getInt32(208, true)
  const numCdTextures = view.getInt32(212, true)
  const cdTextureIndex = view.getInt32(216, true)
  const numBodyParts = view.getInt32(232, true)
  const bodyPartIndex = view.getInt32(236, true)
  const numAttachments = view.getInt32(240, true)
  const attachmentIndex = view.getInt32(244, true)

  // 1. Parse bones & compute world bind-pose transforms
  const bones: MdlBone[] = []
  const boneStride = 216
  for (let i = 0; i < numBones; i++) {
    const off = boneIndex + i * boneStride
    if (off + boneStride > mdlBytes.byteLength) break
    const sznameindex = view.getInt32(off, true)
    const parent = view.getInt32(off + 4, true)
    const boneName = readCString(mdlBytes, off + sznameindex) || `bone_${i}`
    const localPos: Vec3 = [
      view.getFloat32(off + 32, true),
      view.getFloat32(off + 36, true),
      view.getFloat32(off + 40, true),
    ]
    const localQuat: Quat = [
      view.getFloat32(off + 44, true),
      view.getFloat32(off + 48, true),
      view.getFloat32(off + 52, true),
      view.getFloat32(off + 56, true),
    ]
    const qLen = Math.hypot(...localQuat)
    const normQuat: Quat = qLen > 1e-6
      ? [localQuat[0] / qLen, localQuat[1] / qLen, localQuat[2] / qLen, localQuat[3] / qLen]
      : [0, 0, 0, 1]
    const localMat = quatToMat3x4(normQuat, localPos)
    const worldMatrix = parent >= 0 && parent < bones.length
      ? multiplyMat3x4(bones[parent].worldMatrix, localMat)
      : localMat
    bones.push({
      index: i,
      name: boneName,
      parent,
      localPos,
      localQuat: normQuat,
      worldMatrix,
      worldPos: [worldMatrix[3], worldMatrix[7], worldMatrix[11]],
      worldQuat: mat3x4ToQuat(worldMatrix),
      worldAngles: mat3x4ToAngles(worldMatrix),
    })
  }

  // 2. Parse attachments & compute world transforms
  const attachments: MdlAttachment[] = []
  const attachmentStride = 92
  for (let i = 0; i < numAttachments; i++) {
    const off = attachmentIndex + i * attachmentStride
    if (off + attachmentStride > mdlBytes.byteLength) break
    const sznameindex = view.getInt32(off, true)
    const flags = view.getInt32(off + 4, true)
    const localbone = view.getInt32(off + 8, true)
    const attName = readCString(mdlBytes, off + sznameindex) || `attachment_${i}`
    const localMatrix: Mat3x4 = [
      view.getFloat32(off + 12, true), view.getFloat32(off + 16, true), view.getFloat32(off + 20, true), view.getFloat32(off + 24, true),
      view.getFloat32(off + 28, true), view.getFloat32(off + 32, true), view.getFloat32(off + 36, true), view.getFloat32(off + 40, true),
      view.getFloat32(off + 44, true), view.getFloat32(off + 48, true), view.getFloat32(off + 52, true), view.getFloat32(off + 56, true),
    ]
    const parentBone = localbone >= 0 && localbone < bones.length ? bones[localbone] : undefined
    const worldMatrix = parentBone ? multiplyMat3x4(parentBone.worldMatrix, localMatrix) : localMatrix
    attachments.push({
      index: i,
      name: attName,
      flags,
      boneIndex: localbone,
      boneName: parentBone?.name ?? '',
      localMatrix,
      worldMatrix,
      worldPos: [worldMatrix[3], worldMatrix[7], worldMatrix[11]],
      worldQuat: mat3x4ToQuat(worldMatrix),
      worldAngles: mat3x4ToAngles(worldMatrix),
    })
  }

  // 3. Parse cdtextures & material slots
  const cdtextures: string[] = []
  for (let i = 0; i < numCdTextures; i++) {
    const off = cdTextureIndex + i * 4
    if (off + 4 > mdlBytes.byteLength) break
    const strOff = view.getInt32(off, true)
    const dir = readCString(mdlBytes, strOff).replaceAll('\\', '/').replace(/^\/+|\/+$/g, '')
    cdtextures.push(dir)
  }
  const materials: MdlMaterialSlot[] = []
  const texStride = 64
  for (let i = 0; i < numTextures; i++) {
    const off = textureIndex + i * texStride
    if (off + texStride > mdlBytes.byteLength) break
    const sznameindex = view.getInt32(off, true)
    const matName = readCString(mdlBytes, off + sznameindex).replaceAll('\\', '/').replace(/^\/+/, '')
    const candidates: string[] = []
    for (const dir of cdtextures) {
      const full = dir ? `${dir}/${matName}` : matName
      if (full && !candidates.includes(full)) candidates.push(full)
    }
    if (matName && !candidates.includes(matName)) candidates.push(matName)
    materials.push({ index: i, name: matName || `material_${i}`, candidates })
  }

  // 4. Parse VVD + VTX geometry if supplied
  let meshes: MdlSubMesh[] = []
  let vertexCount = 0
  let triangleCount = 0
  if (vvdBytes && vtxBytes) {
    const vvd = parseVvd(vvdBytes)
    const bodyParts = parseMdlBodyParts(view, mdlBytes.byteLength, numBodyParts, bodyPartIndex)
    meshes = parseVtxMeshes(vtxBytes, vvd, bodyParts)
    for (const m of meshes) {
      vertexCount += m.positions.length / 3
      triangleCount += m.indices.length / 3
    }
  }

  // Compute tight mesh bounds (fallback to hull_min/max)
  let min: Vec3 = [Infinity, Infinity, Infinity]
  let max: Vec3 = [-Infinity, -Infinity, -Infinity]
  for (const m of meshes) {
    for (let i = 0; i < m.positions.length; i += 3) {
      const x = m.positions[i], y = m.positions[i + 1], z = m.positions[i + 2]
      if (x < min[0]) min[0] = x
      if (y < min[1]) min[1] = y
      if (z < min[2]) min[2] = z
      if (x > max[0]) max[0] = x
      if (y > max[1]) max[1] = y
      if (z > max[2]) max[2] = z
    }
  }
  if (!Number.isFinite(min[0])) {
    min = hullMin
    max = hullMax
  }

  return { name, version, bones, attachments, materials, cdtextures, meshes, bounds: { min, max }, vertexCount, triangleCount }
}
