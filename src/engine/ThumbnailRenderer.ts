import * as THREE from 'three'
import type { PcfDocument, ParticleSystemDef } from '../types/pcf'
import { ParticleSimulator } from './ParticleSimulator'
import { TextureManager, type MaterialTexture } from './textureManager'
import { sampleVtfSheet } from '../formats/vtfDecoder'

const THUMB_W = 200
const THUMB_H = 124

function pickSampleTime(sys: ParticleSystemDef): number {
  const instant = sys.emitters.some(e => e.enabled && e.functionName.toLowerCase().includes('instant'))
  if (instant) {
    let minLife = 0.6
    for (const init of sys.initializers) {
      if (!init.enabled) continue
      const fn = init.functionName.toLowerCase()
      if (fn.includes('lifetime')) {
        const lo = Number(init.params.lifetime_min?.value ?? 0.4)
        const hi = Number(init.params.lifetime_max?.value ?? lo)
        const avg = (lo + hi) * 0.5
        if (Number.isFinite(avg) && avg > 0) minLife = Math.min(minLife, avg)
      }
    }
    return Math.max(0.012, Math.min(0.45, minLife * 0.42))
  }
  return 0.55
}

/**
 * Single-context offscreen renderer for particle system thumbnails.
 * Uses a single shared WebGL2 context to avoid hitting browser WebGL context limits.
 */
class ThumbnailRenderer {
  private renderer: THREE.WebGLRenderer | null = null
  private scene: THREE.Scene
  private camera: THREE.PerspectiveCamera
  private textures = new TextureManager()
  private cache = new Map<string, string>()
  private queue: { key: string; doc: PcfDocument; systemId: string; onDone: (url: string) => void }[] = []
  private running = false

  constructor() {
    this.scene = new THREE.Scene()
    this.camera = new THREE.PerspectiveCamera(44, THUMB_W / THUMB_H, 0.5, 4000)
    const grid = new THREE.GridHelper(180, 12, 0x5c7587, 0x39444d)
    const axes = new THREE.AxesHelper(22)
    axes.rotation.x = -Math.PI / 2
    this.scene.add(grid, axes)
  }

  private ensureRenderer(): THREE.WebGLRenderer | null {
    if (this.renderer) return this.renderer
    try {
      const canvas = document.createElement('canvas')
      canvas.width = THUMB_W
      canvas.height = THUMB_H
      this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true })
      this.renderer.setSize(THUMB_W, THUMB_H, false)
      this.renderer.setClearColor(0x1f2832, 1)
      return this.renderer
    } catch {
      return null
    }
  }

  getCached(key: string): string | undefined {
    return this.cache.get(key)
  }

  invalidate(prefix?: string) {
    if (!prefix) { this.cache.clear(); return }
    for (const k of [...this.cache.keys()]) if (k.startsWith(prefix)) this.cache.delete(k)
  }

  request(key: string, doc: PcfDocument, systemId: string, onDone: (url: string) => void) {
    const hit = this.cache.get(key)
    if (hit) { onDone(hit); return }
    if (this.queue.some(q => q.key === key)) return
    this.queue.push({ key, doc, systemId, onDone })
    if (!this.running) void this.drain()
  }

  private async drain() {
    this.running = true
    while (this.queue.length) {
      const job = this.queue.shift()!
      if (this.cache.has(job.key)) {
        job.onDone(this.cache.get(job.key)!)
        continue
      }
      const url = await this.renderOne(job.doc, job.systemId)
      if (url) {
        if (this.cache.size > 300) {
          const oldest = this.cache.keys().next().value
          if (oldest) this.cache.delete(oldest)
        }
        this.cache.set(job.key, url)
        job.onDone(url)
      }
      await new Promise(r => setTimeout(r, 8))
    }
    this.running = false
  }

  private async renderOne(doc: PcfDocument, systemId: string): Promise<string | null> {
    const renderer = this.ensureRenderer()
    const rootSys = doc.systems.find(s => s.id === systemId)
    if (!renderer || !rootSys) return null

    const sim = new ParticleSimulator(doc, systemId)
    const targetTime = pickSampleTime(rootSys)
    const steps = targetTime < 0.08 ? 4 : 18
    const dt = targetTime / steps
    for (let i = 0; i < steps; i++) sim.step(dt)

    // Preload textures for active subsystems
    const surfaceMap = new Map<string, MaterialTexture>()
    const matPaths = new Set<string>()
    for (const inst of sim.instances) {
      const p = String(inst.system.properties.material?.value ?? '')
      if (p) matPaths.add(p)
    }
    await Promise.all([...matPaths].map(async p => {
      try { surfaceMap.set(p, await this.textures.load(p)) }
      catch { surfaceMap.set(p, this.textures.fallback(p)) }
    }))

    // Compute bounds to auto-frame the thumbnail camera nicely
    const min = new THREE.Vector3(Infinity, Infinity, Infinity)
    const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity)
    let count = 0
    for (const inst of sim.instances) {
      for (const p of inst.particles) {
        const r = Math.max(1, p.radius)
        const x = p.position[0], y = p.position[2], z = -p.position[1]
        min.set(Math.min(min.x, x - r), Math.min(min.y, y - r), Math.min(min.z, z - r))
        max.set(Math.max(max.x, x + r), Math.max(max.y, y + r), Math.max(max.z, z + r))
        count++
      }
    }
    const center = count > 0 ? min.clone().add(max).multiplyScalar(0.5) : new THREE.Vector3(0, 12, 0)
    const span = count > 0 ? Math.max(18, min.distanceTo(max)) : 56
    const dist = Math.min(480, Math.max(36, span * 1.45))
    this.camera.position.set(center.x + dist * 0.72, center.y + dist * 0.42, center.z + dist * 0.68)
    this.camera.lookAt(center)

    const tempGroup = new THREE.Group()
    const disposables: { dispose(): void }[] = []

    for (const inst of sim.instances) {
      if (!inst.particles.length) continue
      const matPath = String(inst.system.properties.material?.value ?? '')
      const surface = surfaceMap.get(matPath) ?? this.textures.fallback(matPath)
      const additive = surface.blend === 'additive' || inst.system.renderers.some(r =>
        r.enabled && (r.params.blend_mode?.value === 1 || r.params.blend_mode?.value === 'additive'))

      const spriteMat = new THREE.SpriteMaterial({
        map: surface.texture,
        transparent: true,
        depthWrite: false,
        blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      })
      disposables.push(spriteMat)

      const limit = Math.min(inst.particles.length, 48)
      const stride = Math.max(1, Math.floor(inst.particles.length / limit))
      for (let i = 0; i < inst.particles.length; i += stride) {
        const p = inst.particles[i]
        const a = Math.max(0, Math.min(1, p.alpha * p.alpha2))
        if (a < 0.01) continue
        const m = spriteMat.clone()
        disposables.push(m)
        m.color.setRGB(p.color[0], p.color[1], p.color[2])
        m.opacity = a
        if (surface.sheet) {
          const sample = sampleVtfSheet(surface.sheet, p.sequence, p.age / Math.max(0.001, p.lifetime), true)
          if (sample) {
            const [u0, v0, u1, v1] = sample.uv
            const tex = surface.texture.clone()
            tex.needsUpdate = true
            tex.repeat.set(u1 - u0, v1 - v0)
            tex.offset.set(u0, v0)
            m.map = tex
            disposables.push(tex)
          }
        }
        const sp = new THREE.Sprite(m)
        sp.position.set(p.position[0], p.position[2], -p.position[1])
        const d = Math.max(1.5, p.radius * 2)
        sp.scale.set(d, d, 1)
        tempGroup.add(sp)
      }
    }

    this.scene.add(tempGroup)
    renderer.render(this.scene, this.camera)
    const url = renderer.domElement.toDataURL('image/png')
    this.scene.remove(tempGroup)
    for (const d of disposables) d.dispose()
    return url
  }
}

export const thumbnailRenderer = new ThumbnailRenderer()
