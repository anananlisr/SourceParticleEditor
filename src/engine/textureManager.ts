import * as THREE from 'three'
import { decodeVtf, type DecodedVtf, type VtfSheetData } from '../formats/vtfDecoder'
import type { ParticleMaterial } from '../formats/vmtParser'

export const proceduralTextureNames = [
  'soft_glow', 'fire_puff', 'smoke_cloud', 'spark_streak',
  'energy_ring', 'star_glint', 'water_drop', 'beam_core',
] as const
export type TextureKind = typeof proceduralTextureNames[number]
export interface MaterialTexture {
  texture: THREE.Texture
  blend: 'normal' | 'additive' | 'opaque'
  status: string
  sheet?: VtfSheetData
  format?: number
  frames?: number
  blackGlow?: boolean
  pending?: boolean
  material?: Partial<ParticleMaterial> | null
}

export function matchTextureKind(path: string): TextureKind {
  const name = path.toLowerCase()
  if (/smok|steam|dust|cloud/.test(name)) return 'smoke_cloud'
  if (/flam|fire|burn/.test(name)) return 'fire_puff'
  if (/ring|shockwave|aura/.test(name)) return 'energy_ring'
  if (/star|glint|magic|sparkles/.test(name)) return 'star_glint'
  if (/spark|streak|ember|debris/.test(name)) return 'spark_streak'
  if (/water|splash|drop|bubble/.test(name)) return 'water_drop'
  if (/beam|rope|bolt|laser/.test(name)) return 'beam_core'
  return 'soft_glow'
}

// Smooth lattice noise keeps the silhouette continuous at every mip level.
function noise(x: number, y: number) {
  const hash = (i: number, j: number) => {
    const v = Math.sin(i * 127.1 + j * 311.7) * 43758.5453
    return v - Math.floor(v)
  }
  const i = Math.floor(x), j = Math.floor(y)
  const smooth = (v: number) => v * v * (3 - 2 * v)
  const u = smooth(x - i), v = smooth(y - j)
  return (hash(i,j) * (1-u) + hash(i+1,j) * u) * (1-v)
    + (hash(i,j+1) * (1-u) + hash(i+1,j+1) * u) * v
}

export function createProceduralTexture(kind: TextureKind): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  const size = canvas.width = canvas.height = 128
  const ctx = canvas.getContext('2d')!
  const data = ctx.createImageData(size, size)
  for (let i = 0; i < size * size; i++) {
    const x = 2 * ((i % size + 0.5) / size) - 1
    const y = 2 * ((Math.floor(i / size) + 0.5) / size) - 1
    const r = Math.hypot(x, y)
    const g = (t: number) => Math.exp(-t)
    let light = 1, alpha: number
    switch (kind) {
      case 'smoke_cloud':
      case 'fire_puff': {
        const n = noise(x*4,y*4)*0.65 + noise(x*9+2,y*9)*0.25 + noise(x*18,y*18)*0.1
        const edge = kind === 'fire_puff' ? Math.hypot(x*(1.25-y*0.42), y) : r
        alpha = Math.min(1, Math.max(0, (0.58 + n*0.42 - edge)*3.6)) * (0.38 + n*0.62)
        light = kind === 'smoke_cloud' ? 0.54 + n*0.46 : 0.72 + n*0.28
        break
      }
      case 'energy_ring': alpha = g(240*(r-0.62)**2) + 0.2*g(35*(r-0.62)**2); break
      case 'spark_streak': alpha = g(20*x*x + 4*y*y) * (1-y*0.35); break
      case 'star_glint': alpha = g(10*r*r) + g(30*Math.abs(x)+3*Math.abs(y)) + g(30*Math.abs(y)+3*Math.abs(x)); break
      case 'water_drop': {
        const rim = g(60*(r-0.65)**2)
        const specular = g(65*((x+0.24)**2+(y+0.28)**2))
        alpha = 0.52*g(3*r*r) + 0.42*rim + specular
        light = 0.7 + 0.3*Math.min(1,specular+rim)
        break
      }
      case 'beam_core': alpha = g(28*y*y); break
      default: alpha = g(4.8*r*r) + 0.27*g(30*r*r)
    }
    const feather = kind === 'beam_core' ? 1 : Math.min(1, Math.max(0,(1-r)*8))
    const offset = i*4
    data.data.fill(Math.round(255*light), offset, offset+3)
    data.data[offset+3] = Math.min(255,255*alpha*feather)
  }
  ctx.putImageData(data,0,0)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.name = kind
  return texture
}

export function classifySpriteBlend(image: Pick<DecodedVtf,'width'|'height'|'pixels'>, material?: Partial<ParticleMaterial> | null) {
  const {width,height,pixels} = image
  let allOpaque = true, lit = false
  for (let i=0;i<pixels.length;i+=4) {
    if (pixels[i+3] !== 255) allOpaque = false
    if (Math.max(pixels[i],pixels[i+1],pixels[i+2]) > 32) lit = true
    if (!allOpaque && lit) break
  }
  const corners = [0,width-1,(height-1)*width,width*height-1]
  const blackGlow = allOpaque && lit && corners.every(i =>
    Math.max(pixels[4*i],pixels[4*i+1],pixels[4*i+2]) <= 16)
  const blend: MaterialTexture['blend'] = material?.additive || blackGlow ? 'additive'
    : !material || !allOpaque || material.translucent || material.vertexAlpha || material.alphaTest ||
      material.shader?.toLowerCase()==='spritecard' ? 'normal' : 'opaque'
  return {blend,blackGlow}
}

function vtfSurface(data: ArrayBuffer | Uint8Array, material?: Partial<ParticleMaterial> | null) {
  const image = decodeVtf(data)
  const {width,height,pixels,sheet,frames,format} = image
  const texture = new THREE.DataTexture(new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength), width, height)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.flipY = true
  texture.magFilter = THREE.LinearFilter
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.needsUpdate = true
  return {texture,sheet,format,frames,material,...classifySpriteBlend(image,material)}
}

export class TextureManager {
  private generated = new Map<TextureKind, MaterialTexture>()
  private requests = new Map<string, Promise<MaterialTexture>>()
  private owned = new Set<THREE.Texture>()
  private controller = new AbortController()
  private pendingTexture?: THREE.DataTexture

  private own(texture: THREE.Texture) {
    if (this.controller.signal.aborted) {
      texture.dispose()
      throw new Error('材质管理器已释放')
    }
    this.owned.add(texture)
    return texture
  }

  fallback(path: string): MaterialTexture {
    const kind = proceduralTextureNames.find(name => path === 'preview/' + name)
    if (!kind && path) {
      if (!this.pendingTexture) {
        this.pendingTexture = new THREE.DataTexture(new Uint8Array(4), 1, 1)
        this.pendingTexture.needsUpdate = true
        this.own(this.pendingTexture)
      }
      return { texture: this.pendingTexture, blend: 'normal', pending:true, status: '正在读取 · ' + path }
    }
    return this.procedural(kind ?? 'soft_glow')
  }

  private procedural(kind: TextureKind): MaterialTexture {
    let result = this.generated.get(kind)
    if (!result) {
      result = {texture: this.own(createProceduralTexture(kind)), blend: ['smoke_cloud','water_drop'].includes(kind) ? 'normal' : 'additive', status: '程序化贴图 · ' + kind}
      this.generated.set(kind,result)
    }
    return result
  }

  load(path: string): Promise<MaterialTexture> {
    if (!path || proceduralTextureNames.some(name => path === 'preview/' + name)) return Promise.resolve(this.fallback(path))
    const cached = this.requests.get(path)
    if (cached) return cached
    const pending = this.read(path)
    this.requests.set(path, pending)
    return pending
  }

  private async read(path: string): Promise<MaterialTexture> {
    try {
      const response = await fetch('/api/source/texture?material=' + encodeURIComponent(path), {signal:this.controller.signal})
      if (!response.ok) throw Error('HTTP ' + response.status)
      const {data, material, source:assetSource} = await response.json()
      const surface = vtfSurface(Uint8Array.from(atob(data), ch => ch.charCodeAt(0)),material)
      this.own(surface.texture)
      const origin = assetSource ?? response.headers.get('X-Source-Origin')
      const source = origin && origin !== 'disk' ? 'VTF · ' + origin : '本机 VTF'
      return { ...surface, status: source + ' · ' + path }
    } catch (error) {
      if (this.controller.signal.aborted) throw error
      return {...this.fallback(path), pending:false, status: '材质读取失败 · ' + path + '（' + String(error) + '）'}
    }
  }

  async upload(file: File): Promise<MaterialTexture> {
    let texture: THREE.Texture
    if (/\.vtf$/i.test(file.name)) {
      const surface = vtfSurface(await file.arrayBuffer())
      this.own(surface.texture)
      return {...surface,status:'本地覆盖 · ' + file.name}
    }
    else {
      const url = URL.createObjectURL(file)
      try {
        texture = await new THREE.TextureLoader().loadAsync(url)
        texture.colorSpace = THREE.SRGBColorSpace
      } finally { URL.revokeObjectURL(url) }
    }
    return {texture:this.own(texture), blend:'normal', status:'本地覆盖 · ' + file.name}
  }

  releaseUpload(surface: MaterialTexture) {
    if (this.owned.delete(surface.texture)) surface.texture.dispose()
  }

  dispose() {
    this.controller.abort()
    for (const texture of this.owned) texture.dispose()
    this.owned.clear()
    this.generated.clear()
    this.requests.clear()
  }
}
