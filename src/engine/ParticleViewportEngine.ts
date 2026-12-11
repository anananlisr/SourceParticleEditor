import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { Attributes, ParticleOperatorNode, ParticleSystemDef, PcfDocument } from '../types/pcf'
import type { ParsedMdl } from '../formats/mdlParser'
import { ParticleSimulator, type Vec3 } from './ParticleSimulator'
import { TextureManager } from './textureManager'
import { sampleVtfSheet, type VtfSheetData } from '../formats/vtfDecoder'

export type BackgroundMode = 'meowtoon' | 'dark' | 'neutral' | 'checker'
export type ScaleReference = 'none' | 'human' | 'cube'
export interface ModelCpBinding {
  id: string
  cp: number
  kind: 'attachment' | 'bone'
  name: string
  offset: Vec3
}
export interface ModelPreviewOptions {
  scale: number
  offset: Vec3
  yawDeg: number
  showBones: boolean
  showAttachments: boolean
  wireframe: boolean
  highlightKind?: 'attachment' | 'bone'
  highlightName?: string
}
export interface ResolvedModelMaterial {
  index: number
  name: string
  matchedPath: string | null
  status: string
}
export interface CameraPose { position: [number,number,number]; target: [number,number,number]; fov: number }
export interface ViewportStats {
  activeParticles: number
  maxParticles: number
  subsystemCount: number
  fps: number
  elapsed: number
  textureStatus: string
  camera: CameraPose
}
export interface ViewportOptions {
  rootId?: string
  onStats?: (stats: ViewportStats) => void
  background?: BackgroundMode
}
type Surface = ReturnType<TextureManager['fallback']>
type Particle = ParticleSimulator['instances'][number]['particles'][number]

const backgrounds = {
  meowtoon: 'radial-gradient(circle at 50% 42%, #3E3E3E 0%, #2D2D2D 100%)',
  dark: '#0B0D11',
  neutral: '#3A3D45',
  checker: 'repeating-conic-gradient(#42464d 0 25%, #30343a 0 50%) 0 0 / 24px 24px',
}
function scalar(attrs: Attributes, key: string, fallback: number) {
  const value = (attrs[key] ?? attrs[key.replaceAll('_',' ')])?.value
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}
function flag(attrs: Attributes, key: string) {
  const v = (attrs[key] ?? attrs[key.replaceAll('_',' ')])?.value
  return v === true || v === 1
}
function sourceVector(target: THREE.Vector3, value: ArrayLike<number>) {
  return target.set(value[0], value[2], -value[1])
}
const fragmentShader = `
  uniform sampler2D map;
  uniform float addSelf;
  uniform float overbright;
  varying vec4 vTint;
  varying vec2 vUv;
  #ifdef SPRITE
    varying vec2 vNextUv;
    varying vec4 vSecondaryUv;
    varying vec2 vBlends;
    uniform float secondRate;
  #endif
  #ifdef RIBBON
    uniform float scroll;
  #endif
  void main() {
    vec2 coords = vUv;
    #ifdef RIBBON
      coords.y = fract(coords.y + scroll);
    #endif
    vec4 texel = texture2D(map, coords);
    #ifdef SPRITE
      texel = mix(texel,texture2D(map,vNextUv),vBlends.x);
      if (secondRate != 0.0) {
        vec4 second = mix(texture2D(map,vSecondaryUv.xy),texture2D(map,vSecondaryUv.zw),vBlends.y);
        texel = mix(texel,second,0.5);
      }
    #endif
    gl_FragColor = texel * vTint;
    gl_FragColor.rgb += gl_FragColor.rgb * addSelf;
    gl_FragColor.rgb *= overbright;
    if (gl_FragColor.a < 0.002) discard;
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`
const spriteShader = `
  attribute vec3 center;
  attribute vec3 velocity;
  attribute vec4 tint;
  attribute vec4 shape; // radius, roll, horizontal mirror flag, trail length
  attribute vec4 aUvRect;
  attribute vec4 aUvRectNext;
  attribute float aFrameBlend;
  attribute vec4 secondaryRect;
  attribute vec4 secondaryNext;
  attribute float secondaryBlend;
  uniform vec2 halfTexel;
  attribute vec3 particleNormal;
  uniform float mode; // camera-facing, upright, ground, normal, trail
  uniform float angleBias;
  varying vec2 vNextUv;
  varying vec4 vSecondaryUv;
  varying vec2 vBlends;
  varying vec2 vUv;
  varying vec4 vTint;
  vec2 atlasUv(vec4 rect) {
    vec2 inset = min(halfTexel,0.5*(rect.zw-rect.xy));
    return mix(rect.xy+inset,rect.zw-inset,vec2(shape.z<0.0 ? 1.0-uv.x : uv.x,uv.y));
  }
  void main() {
    vTint = tint;
    vUv = atlasUv(aUvRect);
    vNextUv = atlasUv(aUvRectNext);
    vSecondaryUv = vec4(atlasUv(secondaryRect),atlasUv(secondaryNext));
    vBlends = vec2(aFrameBlend,secondaryBlend);
    vec4 p = modelViewMatrix * vec4(center, 1.0);
    float roll = shape.y + angleBias;
    vec2 corner = position.xy * shape.x;
    if (mode == 4.0) {
      vec3 v = mat3(modelViewMatrix) * velocity;
      // Differentiate perspective projection, so off-axis depth motion has a direction too.
      vec2 projected = v.xy + p.xy * v.z / max(0.001, -p.z);
      if (dot(projected, projected) > 1e-8) roll = atan(projected.y, projected.x) + 1.57079633;
      float projectedLength = shape.w * min(1.0, length(projected) / max(length(v), 0.001));
      corner.y = (position.y - 1.0) * projectedLength * 0.5;
    }
    float c = cos(roll), s = sin(roll);
    corner = mat2(c, s, -s, c) * corner;
    if (mode == 1.0) {
      vec3 facing = cameraPosition - center;
      vec3 right = vec3(facing.z,0.0,-facing.x);
      right = dot(right,right)>1e-8 ? normalize(right) : vec3(1.0,0.0,0.0);
      p.xyz += mat3(viewMatrix) * (corner.x*right + vec3(0.0,corner.y,0.0));
    } else if (mode == 2.0) p.xyz += mat3(viewMatrix) * vec3(corner.x,0.0,-corner.y);
    else if (mode == 3.0) {
      vec3 n = dot(particleNormal,particleNormal)>1e-8 ? normalize(particleNormal) : vec3(0.,1.,0.);
      vec3 axis = abs(n.y)<0.99 ? vec3(0.,1.,0.) : vec3(0.,0.,1.);
      vec3 right = normalize(cross(axis,n));
      p.xyz += mat3(viewMatrix) * (right*corner.x + cross(n,right)*corner.y);
    } else p.xy += corner;
    gl_Position = projectionMatrix * p;
  }`
const ribbonShader = `
  attribute vec3 tangentDir;
  attribute vec4 tint;
  attribute float side;
  varying vec2 vUv;
  varying vec4 vTint;
  void main() {
    vec4 p = modelViewMatrix * vec4(position, 1.0);
    vec3 tangent = mat3(modelViewMatrix) * tangentDir;
    vec2 projected = tangent.xy + p.xy * tangent.z / max(0.001, -p.z);
    vec2 normal = vec2(-projected.y, projected.x);
    p.xy += normal * side / max(length(normal), 0.00001);
    gl_Position = projectionMatrix * p;
    vUv = uv;
    vTint = tint;
  }`

function dynamic(geometry: THREE.BufferGeometry, key: string, count: number, size: number, instanced = false) {
  const Type = instanced ? THREE.InstancedBufferAttribute : THREE.BufferAttribute
  geometry.setAttribute(key, new Type(new Float32Array(count * size), size).setUsage(THREE.DynamicDrawUsage))
}
type Rect = [number,number,number,number]
const whole: Rect = [0,0,1,1]
const staticSample = {uv:whole,nextUv:whole,blend:0}
// Rectangles enter from VTF in top-left coordinates; Three textures are uploaded flipY.
function writeRect(attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, index: number, rect: Rect) {
  attr.setXYZW(index, rect[0], 1-rect[3], rect[2], 1-rect[1])
}
function gridRect(frame: number, cols: number, rows: number): Rect {
  const k = THREE.MathUtils.euclideanModulo(frame,cols*rows)
  const x = k%cols, y = Math.floor(k/cols)
  return [x/cols,y/rows,(x+1)/cols,(y+1)/rows]
}
function animationSample(sheet: VtfSheetData|undefined, seq: number, age: number, life: number,
  rate: number, fps: boolean, fit: boolean, cols: number, rows: number, offset = 0) {
  if (!sheet && cols===1 && rows===1) return staticSample
  const sequence = sheet?.sequences.find(s=>s.seqNum===Math.floor(seq)) ?? sheet?.sequences[0]
  const fraction = THREE.MathUtils.clamp(age/Math.max(life,1e-8),0,1)
  if (sheet && sequence?.frames.length) {
    let framePosition = age*rate
    if (fit || !fps) {
      const weighted = sampleVtfSheet(sheet,sequence.seqNum,fit ? fraction : age*rate*sequence.totalTime,fit)
      if (offset === 0) return weighted
      framePosition = sequence.frames.findIndex(f=>f.uv===weighted.uv)+weighted.blend
    }
    const count = sequence.frames.length
    const frame = sequence.clamp ? THREE.MathUtils.clamp(framePosition+offset,0,count-1) :
      THREE.MathUtils.euclideanModulo(framePosition+offset,count)
    const i = Math.floor(frame), next = sequence.clamp ? Math.min(i+1,count-1) : (i+1)%count
    return {uv:sequence.frames[i].uv,nextUv:sequence.frames[next].uv,blend:frame-i}
  }
  const frame = offset+(fit ? Math.min(fraction*cols*rows,cols*rows-1) : seq+age*rate)
  const i = Math.floor(frame)
  return {uv:gridRect(i,cols,rows), nextUv:gridRect(i+1,cols,rows), blend:frame-i}
}
const instanceAttributes = {center:3,velocity:3,particleNormal:3,tint:4,shape:4,aUvRect:4,aUvRectNext:4,aFrameBlend:1,
  secondaryRect:4,secondaryNext:4,secondaryBlend:1}
function geometryFor(rope: boolean, capacity: number) {
  if (rope) {
    const g = new THREE.BufferGeometry()
    for (const [name, size] of Object.entries({ position: 3, tangentDir: 3, tint: 4, uv: 2, side: 1 }))
      dynamic(g, name, capacity * 2, size)
    const indices = []
    for (let i = 0; i < capacity - 1; ++i) {
      const a = i * 2
      indices.push(a, a + 1, a + 2, a + 2, a + 1, a + 3)
    }
    g.setIndex(indices)
    return g
  }
  const g = new THREE.InstancedBufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1,-1,0, 1,-1,0, -1,1,0, 1,1,0], 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0,0, 1,0, 0,1, 1,1], 2))
  g.setIndex([0,1,2, 2,1,3])
  for (const [name,size] of Object.entries(instanceAttributes))
    dynamic(g, name, capacity, size, true)
  return g
}
function markWritten(g: THREE.BufferGeometry, keys: string[], count: number) {
  for (const key of keys) {
    const attr = g.getAttribute(key) as THREE.BufferAttribute
    attr.clearUpdateRanges()
    if (count) {
      attr.addUpdateRange(0, count * attr.itemSize)
      attr.needsUpdate = true
    }
  }
}
class RenderBatch {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
  private capacity = 1
  private headings = new Map<number,number>()
  constructor(readonly rope: boolean) {
    const material = new THREE.ShaderMaterial({
      uniforms: { map: { value: null }, halfTexel: {value:new THREE.Vector2()},
        addSelf:{value:0},overbright:{value:1}, mode: { value: 0 },
        angleBias: { value: 0 }, secondRate:{value:0}, scroll: { value: 0 } },
      defines: rope ? { RIBBON: 1 } : { SPRITE: 1 }, side: THREE.DoubleSide,
      vertexShader: rope ? ribbonShader : spriteShader, fragmentShader, transparent: true, depthWrite: false,
    })
    material.forceSinglePass = true
    this.mesh = new THREE.Mesh(geometryFor(rope, this.capacity), material)
    this.mesh.frustumCulled = false
  }
  private reserve(count: number) {
    if (count <= this.capacity) return
    this.capacity = 2 ** Math.ceil(Math.log2(count))
    this.mesh.geometry.dispose()
    this.mesh.geometry = geometryFor(this.rope, this.capacity)
  }
  setSurface(surface: Surface, params: Attributes) {
    const m = this.mesh.material
    const override = (params.blend_mode ?? params['blend mode'])?.value
    const additive = override === 1 || override === 'additive' || flag(params,'additive') || surface.blend === 'additive'
    const opaque = !additive && surface.blend === 'opaque' && override !== 0 && override !== 'normal'
    m.transparent = !opaque
    m.depthWrite = opaque
    if (additive) {
      // Keep additive RGB glow without writing opaque black into the alpha-composited canvas.
      m.blending = THREE.CustomBlending
      m.blendEquation = THREE.AddEquation
      m.blendSrc = THREE.SrcAlphaFactor
      m.blendDst = THREE.OneFactor
      m.blendEquationAlpha = THREE.AddEquation
      m.blendSrcAlpha = THREE.ZeroFactor
      m.blendDstAlpha = THREE.OneFactor
    } else {
      m.blending = THREE.NormalBlending
    }
    m.uniforms.map.value = surface.texture
    const rendererAddSelf = scalar(params,'add_self_amount',0)
    m.uniforms.addSelf.value = rendererAddSelf > 0 ? rendererAddSelf : surface.material?.addSelf ?? 0
    const rendererOverbright = scalar(params,'overbright_factor',1)
    const rawOverbright = (surface.material?.overbrightFactor ?? 1)*(rendererOverbright>0 ? rendererOverbright : 1)
    // Source Sprite/SpriteCard overbright factors (e.g. bendibeam $overbrightfactor 15) are tone-compressed in HDR;
    // cap harsh linear blowout in LDR WebGL while preserving bright glowing cores.
    m.uniforms.overbright.value = rawOverbright > 2.5 ? 2.5 + Math.log2(rawOverbright - 1.5) * 0.55 : rawOverbright
    const image = surface.texture.image as {width: number;height:number}
    // Compiled sheet UVs already point to texel centres. Inset only grid
    // rectangles synthesized by the editor, whose coordinates lie on tile edges.
    m.uniforms.halfTexel.value.set(surface.sheet ? 0 : 0.5/image.width,surface.sheet ? 0 : 0.5/image.height)
  }
  sprites(particles: Particle[], name: string, p: Attributes, camera: THREE.Camera, dt: number, surface: Surface) {
    this.reserve(particles.length)
    const g = this.mesh.geometry as THREE.InstancedBufferGeometry
    const trailing = name === 'render_sprite_trail'
    const aligned = name === 'render_screen_velocity_rotate'
    const uniforms = this.mesh.material.uniforms
    uniforms.mode.value = trailing ? 4 : aligned ? 0 : scalar(p, 'orientation_type', 0)
    uniforms.angleBias.value = THREE.MathUtils.degToRad(scalar(p, 'forward_angle', 0))
    const cols = Math.max(1, Math.floor(scalar(p,'sequence_cols',1)))
    const rows = Math.max(1, Math.floor(scalar(p,'sequence_rows',1)))
    const rate = scalar(p,'animation_rate',surface.sheet ? 1 : 0)
    const asFPS = flag(p,'use_animation_rate_as_fps')
    const fit = flag(p,'animation_fit_lifetime')
    const interpolate = surface.material?.blendFrames ?? true
    const nextHeadings = new Map<number,number>()
    const turnRate = scalar(p,'rotate_rate',1)
    const secondaryRate = scalar(p,'second_sequence_animation_rate',0)
    uniforms.secondRate.value = secondaryRate
    const viewPoint = new THREE.Vector3(), viewVelocity = new THREE.Vector3()
    const rotation = new THREE.Matrix3().setFromMatrix4(camera.matrixWorldInverse)
    const minLength = Math.max(0, scalar(p,'min_length',0))
    const maxLength = Math.max(minLength, scalar(p,'max_length',2000))
    const fade = scalar(p,'length_fade_in_time',0)
    const constrainBool = flag(p,'constrain_radius_to_length')
    const ratio = scalar(p,'constrain_radius_to_length_ratio', constrainBool ? 0.5 : 0)
    for (let i = 0; i < particles.length; i++) {
      const q = particles[i], x = q.position, v = q.velocity
      g.getAttribute('center').setXYZ(i,x[0],x[2],-x[1])
      g.getAttribute('velocity').setXYZ(i,v[0],v[2],-v[1])
      g.getAttribute('particleNormal').setXYZ(i,q.normal[0],q.normal[2],-q.normal[1])
      g.getAttribute('tint').setXYZW(i,q.color[0],q.color[1],q.color[2],q.alpha*q.alpha2)
      let length = 0, radius = Math.max(0, q.radius)
      if (trailing) {
        length = THREE.MathUtils.clamp(Math.hypot(v[0],v[1],v[2]) * q.trailLength,minLength,maxLength)
        if (fade > 0) length *= Math.min(1, q.age / fade)
        if (ratio > 0) radius = Math.min(radius, length * ratio)
      }
      let heading = 0
      if (aligned) {
        sourceVector(viewPoint,x).applyMatrix4(camera.matrixWorldInverse)
        sourceVector(viewVelocity,v).applyMatrix3(rotation)
        const factor = viewVelocity.z/Math.max(0.001,-viewPoint.z)
        const vx = viewVelocity.x + viewPoint.x * factor, vy = viewVelocity.y + viewPoint.y * factor
        const prev = this.headings.get(q.id)
        const target = vx*vx + vy*vy > 1e-8 ? Math.atan2(vy,vx)-Math.PI/2 : prev ?? 0
        const delta = target - (prev ?? target)
        heading = prev === undefined ? target : prev + Math.atan2(Math.sin(delta),Math.cos(delta)) *
          (1 - Math.exp(-Math.max(0,turnRate) * dt))
        nextHeadings.set(q.id,heading)
      }
      const main = animationSample(surface.sheet,q.sequence,q.age,q.lifetime,rate,asFPS,fit,cols,rows,q.sequenceFrame)
      writeRect(g.getAttribute('aUvRect'),i,main.uv)
      writeRect(g.getAttribute('aUvRectNext'),i,main.nextUv)
      g.getAttribute('aFrameBlend').setX(i,interpolate ? main.blend : 0)
      if (secondaryRate !== 0) {
        const second = animationSample(surface.sheet,q.sequence2,q.age,q.lifetime,secondaryRate,asFPS,fit,cols,rows)
        writeRect(g.getAttribute('secondaryRect'),i,second.uv)
        writeRect(g.getAttribute('secondaryNext'),i,second.nextUv)
        g.getAttribute('secondaryBlend').setX(i,interpolate ? second.blend : 0)
      }
      g.getAttribute('shape').setXYZW(i,radius,THREE.MathUtils.degToRad(q.rotation) + heading,
        Math.cos(THREE.MathUtils.degToRad(q.yaw)),length)
    }
    this.headings = nextHeadings
    markWritten(g,Object.keys(instanceAttributes),particles.length)
    g.instanceCount = particles.length
  }
  ribbon(particles: Particle[], params: Attributes, time: number) {
    // Subdivide a centripetal spline so adjacent quads share their two edge vertices.
    const g0 = this.mesh.geometry
    if (particles.length < 2) { g0.setDrawRange(0,0); return }
    const steps = Math.max(1,Math.min(32,Math.floor(scalar(params,'subdivision_count',1))))
    const count = (particles.length - 1) * steps + 1
    this.reserve(count)
    const g = this.mesh.geometry
    const curve = new THREE.CatmullRomCurve3(particles.map(q => sourceVector(new THREE.Vector3(), q.position)))
    const scale = scalar(params,'radius_scale',1)
    const texelSize = scalar(params,'texel_size',1)
    const image = this.mesh.material.uniforms.map.value?.image as { width?: number; height?: number } | undefined
    const texLen = Math.max(16, image?.height || image?.width || 64)
    const uvScale = scalar(params,'texture_scale',1) / (texLen * (texelSize > 0 ? texelSize : 1))
    const point = new THREE.Vector3(), previous = new THREE.Vector3(), dir = new THREE.Vector3()
    let distance = 0
    for (let j = 0; j < count; j++) {
      const segment = Math.min(Math.floor(j / steps),particles.length - 2)
      const f = j / steps - segment, t = j / (count-1)
      const a = particles[segment], b = particles[segment+1]
      curve.getPoint(t,point)
      curve.getTangent(t,dir)
      if (j) distance += previous.distanceTo(point)
      previous.copy(point)
      const lerp = THREE.MathUtils.lerp
      const width = Math.max(0,lerp(a.radius,b.radius,f) * 0.5 * scale)
      for (let s = 0; s < 2; s++) {
        const i = j * 2 + s
        g.getAttribute('position').setXYZ(i,point.x,point.y,point.z)
        g.getAttribute('tangentDir').setXYZ(i,dir.x,dir.y,dir.z)
        // Source render_rope maps cross-section to U (0..1) and length along V.
        g.getAttribute('uv').setXY(i,s,distance * uvScale)
        g.getAttribute('side').setX(i,(s ? 1 : -1) * width)
        g.getAttribute('tint').setXYZW(i,lerp(a.color[0],b.color[0],f),lerp(a.color[1],b.color[1],f),
          lerp(a.color[2],b.color[2],f),lerp(a.alpha*a.alpha2,b.alpha*b.alpha2,f))
      }
    }
    markWritten(g,['position','tangentDir','uv','side','tint'],count*2)
    g.setDrawRange(0,(count-1)*6)
    this.mesh.material.uniforms.scroll.value = time * scalar(params,'texture_scroll_rate',0)
  }
  dispose() {
    this.mesh.removeFromParent()
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}

class ModelBatch {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry,THREE.ShaderMaterial>
  private capacity = 0
  constructor() {
    const g = new THREE.InstancedBufferGeometry()
    const box = new THREE.BoxGeometry(2,2,2)
    g.setIndex(box.index)
    for (const name of ['position','normal']) g.setAttribute(name,box.getAttribute(name))
    this.mesh = new THREE.Mesh(g,new THREE.ShaderMaterial({
      transparent:true, depthWrite:false, vertexShader:`
        attribute vec4 pose;
        attribute vec2 angles;
        attribute vec4 tint;
        varying vec4 shaded;
        void main() {
          float c=cos(angles.x),s=sin(angles.x),v=cos(angles.y),w=sin(angles.y);
          mat3 turn=mat3(c,0.,s,0.,1.,0.,-s,0.,c)*mat3(1.,0.,0.,0.,v,w,0.,-w,v);
          shaded=vec4(tint.rgb*(0.42+0.58*max(0.,dot(turn*normal,normalize(vec3(0.4,1.,0.7))))),tint.a);
          gl_Position=projectionMatrix*modelViewMatrix*vec4(pose.xyz+turn*position*pose.w,1.);
        }`, fragmentShader:`
        varying vec4 shaded;
        void main() {
          gl_FragColor=shaded;
          #include <colorspace_fragment>
        }`,
    }))
    this.mesh.frustumCulled=false
  }
  update(particles: Particle[]) {
    let g=this.mesh.geometry
    if (this.capacity<Math.max(1,particles.length)) {
      this.capacity=2**Math.ceil(Math.log2(Math.max(1,particles.length)))
      // Free the previous GPU buffers before replacing attributes.
      g.dispose()
      dynamic(g,'pose',this.capacity,4,true)
      dynamic(g,'angles',this.capacity,2,true)
      dynamic(g,'tint',this.capacity,4,true)
    }
    particles.forEach((q,i)=>{
      g.getAttribute('pose').setXYZW(i,q.position[0],q.position[2],-q.position[1],Math.max(0,q.radius))
      g.getAttribute('angles').setXY(i,THREE.MathUtils.degToRad(q.yaw),THREE.MathUtils.degToRad(q.rotation))
      g.getAttribute('tint').setXYZW(i,q.color[0],q.color[1],q.color[2],q.alpha*q.alpha2)
    })
    markWritten(g,['pose','angles','tint'],particles.length)
    g.instanceCount=particles.length
  }
  dispose() {this.mesh.removeFromParent();this.mesh.geometry.dispose();this.mesh.material.dispose()}
}

function makeScaleReference(human:boolean) {
  const group = new THREE.Group()
  const height = human ? 72 : 64
  const body = new THREE.Mesh(human ? new THREE.CapsuleGeometry(12,48,8,16) : new THREE.BoxGeometry(64,64,64),
    new THREE.MeshBasicMaterial({color:0xb2d6ec,transparent:true,opacity:0.18,depthWrite:false}))
  body.position.y = height/2
  const points: number[] = []
  const x = human ? 17 : 36
  points.push(x,0,0,x,height,0)
  for(let h=0;h<=height;h+=8) points.push(x,h,0,x+(h%16===0||h===height?5:2),h,0)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(points,3))
  const ruler = new THREE.LineSegments(geometry,new THREE.LineBasicMaterial({color:0xc2dcea}))
  group.add(body,ruler)
  group.position.x = -60
  group.visible=false
  return group
}
function poseVector(v:THREE.Vector3):[number,number,number] { return [v.x,-v.z,v.y] }
function validVector(v:unknown):v is [number,number,number] {
  return Array.isArray(v)&&v.length===3&&v.every(Number.isFinite)
}
const supported = new Set(['render_animated_sprites','render_sprite_trail','render_screen_velocity_rotate','render_rope'])
export class ParticleViewportEngine {
  readonly simulator: ParticleSimulator
  readonly scene = new THREE.Scene()
  readonly camera = new THREE.PerspectiveCamera(44,1,0.1,16000)
  readonly controls: OrbitControls
  readonly renderer: THREE.WebGLRenderer
  onStats?: ViewportOptions['onStats']
  private readonly textures = new TextureManager()
  private readonly surfaces = new Map<string, Surface>()
  private readonly overrides = new Map<string, Surface>()
  private readonly uploadTickets = new Map<string, symbol>()
  private readonly batches = new Map<string, RenderBatch>()
  private readonly modelBatches = new Map<string, ModelBatch>()
  private readonly frameCountSources = new Map<string,Surface>()
  private renderParams = new WeakMap<ParticleOperatorNode,Attributes>()
  private readonly references = {human:makeScaleReference(true),cube:makeScaleReference(false)}
  private readonly grid = new THREE.GridHelper(512,32,0x585858,0x454545)
  private readonly axes = new THREE.AxesHelper(40)
  private readonly markers = new THREE.Group()
  private readonly markerShape = new THREE.SphereGeometry(1.7,12,8)
  private readonly markerPaint = new THREE.MeshBasicMaterial({ color: 0xffc568, wireframe: true })
  private readonly boxes = new THREE.Group()
  private readonly modelRoot = new THREE.Group()
  private readonly modelMeshGroup = new THREE.Group()
  private readonly modelBoneGroup = new THREE.Group()
  private readonly modelAttGroup = new THREE.Group()
  private readonly lights = [
    new THREE.HemisphereLight(0xeef6ff, 0x2a3342, 1.35),
    new THREE.DirectionalLight(0xffffff, 1.15),
    new THREE.DirectionalLight(0x88b4e8, 0.55),
  ] as const
  private loadedMdl: ParsedMdl | null = null
  private modelOptions: ModelPreviewOptions = { scale: 1, offset: [0, 0, 0], yawDeg: 0, showBones: false, showAttachments: true, wireframe: false }
  private modelBindings: ModelCpBinding[] = []
  private modelLoadToken = 0
  private readonly observer: ResizeObserver
  private previousTime?: number
  private sampleTime = 0
  private sampleFrames = 0
  private dead = false
  constructor(container: HTMLDivElement, doc: PcfDocument, options: ViewportOptions = {}) {
    this.simulator = new ParticleSimulator(doc, options.rootId)
    this.onStats = options.onStats
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' })
    this.renderer.setClearColor(0x000000,0)
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1,2))
    const canvas = this.renderer.domElement
    Object.assign(canvas.style, { display:'block',width:'100%',height:'100%' })
    container.appendChild(canvas)
    this.setBackground(options.background ?? 'meowtoon')
    this.controls = new OrbitControls(this.camera,canvas)
    this.controls.enableDamping = true
    this.resetCamera()
    // The red, green and blue helper axes label Source X, Y and Z respectively.
    this.axes.rotation.x = -Math.PI/2
    for (let i = 0; i < 8; i++) this.markers.add(new THREE.Mesh(this.markerShape,this.markerPaint))
    this.boxes.visible = false
    this.lights[1].position.set(140, 220, 160)
    this.lights[2].position.set(-140, 90, -140)
    this.modelRoot.add(this.modelMeshGroup, this.modelBoneGroup, this.modelAttGroup)
    this.scene.add(this.grid,this.axes,this.markers,this.boxes,this.references.human,this.references.cube,this.modelRoot,...this.lights)
    const resize = () => {
      const width = Math.max(1,container.clientWidth), height = Math.max(1,container.clientHeight)
      this.camera.aspect = width / height
      this.camera.updateProjectionMatrix()
      this.renderer.setSize(width,height,false)
    }
    resize()
    this.observer = new ResizeObserver(resize)
    this.observer.observe(container)
    this.renderer.setAnimationLoop(this.frame)
  }
  resetCamera() {
    this.applyCameraPose({position:[160,-175,110],target:[0,0,28],fov:44})
  }
  getCameraPose():CameraPose {
    return {position:poseVector(this.camera.position),target:poseVector(this.controls.target),fov:this.camera.fov}
  }
  applyCameraPose(input:unknown) {
    const p=input as Partial<CameraPose>|null
    if(!p||!validVector(p.position)||!validVector(p.target)||typeof p.fov!=='number'||
      !Number.isFinite(p.fov)||p.fov<=0||p.fov>=180||p.position.every((v,i)=>v===p.target![i]))
      throw Error('请输入有效的相机位置、目标点与 0–180° 之间的视场角。')
    // Consume pending damping before setting the requested pose.
    const damping=this.controls.enableDamping, auto=this.controls.autoRotate
    this.controls.enableDamping=false
    this.controls.autoRotate=false
    this.controls.update()
    sourceVector(this.camera.position,p.position)
    sourceVector(this.controls.target,p.target)
    this.camera.fov=p.fov
    this.camera.updateProjectionMatrix()
    this.controls.update()
    this.controls.enableDamping=damping
    this.controls.autoRotate=auto
  }
  setScaleReference(value:ScaleReference) {
    this.references.human.visible=value==='human'
    this.references.cube.visible=value==='cube'
  }
  setAutoRotate(value: boolean) { this.controls.autoRotate = value }
  setBackground(mode: BackgroundMode) { this.renderer.domElement.style.background = backgrounds[mode] }
  setGridVisible(value: boolean) { this.grid.visible = value }
  setAxesVisible(value: boolean) { this.axes.visible = value }
  setBoundsVisible(value: boolean) { this.boxes.visible = value }
  setControlPointsVisible(value: boolean) { this.markers.visible = value }
  private clearGroup(group: THREE.Group) {
    while (group.children.length) {
      const child = group.children[0]
      group.remove(child)
      const obj = child as THREE.Mesh | THREE.LineSegments | THREE.Points
      obj.geometry?.dispose()
      const mat = obj.material
      if (Array.isArray(mat)) mat.forEach(m => m.dispose())
      else mat?.dispose()
    }
  }
  setModel(mdl: ParsedMdl | null, onMaterials?: (items: ResolvedModelMaterial[]) => void) {
    this.modelLoadToken++
    const token = this.modelLoadToken
    this.loadedMdl = mdl
    this.clearGroup(this.modelMeshGroup)
    this.clearGroup(this.modelBoneGroup)
    this.clearGroup(this.modelAttGroup)
    if (!mdl) { onMaterials?.([]); return }

    const matMap = new Map<number, THREE.MeshStandardMaterial>()
    for (const sub of mdl.meshes) {
      const geo = new THREE.BufferGeometry()
      const nVerts = sub.positions.length / 3
      const pos = new Float32Array(sub.positions.length)
      const norm = new Float32Array(sub.normals.length)
      const uv = new Float32Array(sub.uvs.length)
      for (let i = 0; i < nVerts; i++) {
        pos[i * 3] = sub.positions[i * 3]
        pos[i * 3 + 1] = sub.positions[i * 3 + 2]
        pos[i * 3 + 2] = -sub.positions[i * 3 + 1]
        norm[i * 3] = sub.normals[i * 3]
        norm[i * 3 + 1] = sub.normals[i * 3 + 2]
        norm[i * 3 + 2] = -sub.normals[i * 3 + 1]
        uv[i * 2] = sub.uvs[i * 2]
        uv[i * 2 + 1] = 1 - sub.uvs[i * 2 + 1]
      }
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
      geo.setAttribute('normal', new THREE.BufferAttribute(norm, 3))
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
      geo.setIndex(new THREE.BufferAttribute(sub.indices, 1))
      const mat = new THREE.MeshStandardMaterial({
        color: 0xcbd4e0, roughness: 0.72, metalness: 0.08, side: THREE.DoubleSide, wireframe: this.modelOptions.wireframe,
      })
      matMap.set(sub.materialIndex, mat)
      this.modelMeshGroup.add(new THREE.Mesh(geo, mat))
    }

    if (mdl.bones.length > 0) {
      const segs: number[] = []
      for (const bone of mdl.bones) {
        if (bone.parent >= 0 && bone.parent < mdl.bones.length) {
          const p = mdl.bones[bone.parent].worldPos
          const c = bone.worldPos
          segs.push(p[0], p[2], -p[1], c[0], c[2], -c[1])
        }
      }
      if (segs.length) {
        const g = new THREE.BufferGeometry()
        g.setAttribute('position', new THREE.Float32BufferAttribute(segs, 3))
        const lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x73b8ff, depthTest: false, transparent: true, opacity: 0.75 }))
        lines.renderOrder = 2
        this.modelBoneGroup.add(lines)
      }
    }

    this.rebuildAttachmentMarkers()
    this.applyModelTransform()

    const resolved: ResolvedModelMaterial[] = mdl.materials.map(slot => ({
      index: slot.index, name: slot.name, matchedPath: null, status: '加载中…',
    }))
    onMaterials?.([...resolved])
    void Promise.all(mdl.materials.map(async (slot, idx) => {
      for (const cand of slot.candidates) {
        const surface = await this.textures.load(cand)
        if (this.dead || this.modelLoadToken !== token) return
        if (surface.status.startsWith('VTF') || surface.status.startsWith('本地')) {
          const mat = matMap.get(slot.index)
          if (mat) {
            mat.map = surface.texture
            mat.color.setHex(0xffffff)
            mat.transparent = Boolean(surface.material?.translucent)
            mat.alphaTest = surface.material?.alphaTest ? 0.5 : 0
            mat.needsUpdate = true
          }
          resolved[idx] = { index: slot.index, name: slot.name, matchedPath: cand, status: surface.status }
          onMaterials?.([...resolved])
          return
        }
      }
      resolved[idx] = { index: slot.index, name: slot.name, matchedPath: slot.candidates[0] ?? null, status: '未找到贴图（灰模）' }
      onMaterials?.([...resolved])
    }))
  }
  private rebuildAttachmentMarkers() {
    this.clearGroup(this.modelAttGroup)
    const mdl = this.loadedMdl
    if (!mdl) return
    for (const att of mdl.attachments) {
      const highlighted = this.modelOptions.highlightKind === 'attachment' && this.modelOptions.highlightName === att.name
      const size = highlighted ? 4.5 : 2.5
      const m = att.worldMatrix
      const o = att.worldPos
      const verts = new Float32Array([
        o[0], o[2], -o[1], o[0] + m[0] * size, o[2] + m[8] * size, -(o[1] + m[4] * size),
        o[0], o[2], -o[1], o[0] + m[1] * size, o[2] + m[9] * size, -(o[1] + m[5] * size),
        o[0], o[2], -o[1], o[0] + m[2] * size, o[2] + m[10] * size, -(o[1] + m[6] * size),
      ])
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.BufferAttribute(verts, 3))
      const line = new THREE.LineSegments(g, new THREE.LineBasicMaterial({
        color: highlighted ? 0xffb347 : 0x5eead4, depthTest: false, transparent: true, opacity: highlighted ? 1 : 0.85,
      }))
      line.renderOrder = 3
      this.modelAttGroup.add(line)
      const dot = new THREE.Mesh(
        new THREE.SphereGeometry(highlighted ? 1.1 : 0.6, 8, 6),
        new THREE.MeshBasicMaterial({ color: highlighted ? 0xffb347 : 0x5eead4, depthTest: false }),
      )
      dot.position.set(o[0], o[2], -o[1])
      dot.renderOrder = 3
      this.modelAttGroup.add(dot)
    }
  }
  setModelOptions(patch: Partial<ModelPreviewOptions>) {
    const prevHighlight = `${this.modelOptions.highlightKind}:${this.modelOptions.highlightName}`
    this.modelOptions = { ...this.modelOptions, ...patch }
    this.applyModelTransform()
    if (prevHighlight !== `${this.modelOptions.highlightKind}:${this.modelOptions.highlightName}`) {
      this.rebuildAttachmentMarkers()
    }
  }
  setModelBindings(bindings: ModelCpBinding[]) {
    const prevCps = new Set(this.modelBindings.map(b => b.cp))
    this.modelBindings = bindings
    const nextCps = new Set(bindings.map(b => b.cp))
    for (const cpIdx of prevCps) {
      if (!nextCps.has(cpIdx) && cpIdx >= 0 && cpIdx < this.simulator.controlPoints.length) {
        this.simulator.controlPoints[cpIdx].basis = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
      }
    }
    this.syncModelBindings()
  }
  private applyModelTransform() {
    this.modelRoot.scale.setScalar(this.modelOptions.scale)
    this.modelRoot.rotation.set(0, THREE.MathUtils.degToRad(this.modelOptions.yawDeg), 0)
    sourceVector(this.modelRoot.position, this.modelOptions.offset)
    this.modelBoneGroup.visible = this.modelOptions.showBones
    this.modelAttGroup.visible = this.modelOptions.showAttachments
    for (const child of this.modelMeshGroup.children) {
      const m = (child as THREE.Mesh).material as THREE.MeshStandardMaterial
      if (m) m.wireframe = this.modelOptions.wireframe
    }
  }
  private syncModelBindings() {
    const mdl = this.loadedMdl
    if (!mdl || !this.modelBindings.length) return
    const rad = THREE.MathUtils.degToRad(this.modelOptions.yawDeg)
    const cos = Math.cos(rad), sin = Math.sin(rad)
    const sc = this.modelOptions.scale
    const off = this.modelOptions.offset
    for (const b of this.modelBindings) {
      if (b.cp < 0 || b.cp >= this.simulator.controlPoints.length) continue
      const target = b.kind === 'attachment'
        ? mdl.attachments.find(a => a.name === b.name)
        : mdl.bones.find(bone => bone.name === b.name)
      if (!target) continue
      const m = target.worldMatrix
      const [ox, oy, oz] = b.offset
      const lx = m[0] * ox + m[1] * oy + m[2] * oz + m[3]
      const ly = m[4] * ox + m[5] * oy + m[6] * oz + m[7]
      const lz = m[8] * ox + m[9] * oy + m[10] * oz + m[11]
      const wx = (lx * cos - ly * sin) * sc + off[0]
      const wy = (lx * sin + ly * cos) * sc + off[1]
      const wz = lz * sc + off[2]
      const cp = this.simulator.controlPoints[b.cp]
      cp.origin[0] = wx; cp.origin[1] = wy; cp.origin[2] = wz
      cp.position[0] = wx; cp.position[1] = wy; cp.position[2] = wz
      // Propagate full 3D orientation (attachment/bone rotation + model yaw) to CP basis
      // so local-coordinate particle emitters match HLMV and in-game GMod exactly.
      cp.basis = [
        [m[0] * cos - m[4] * sin, m[0] * sin + m[4] * cos, m[8]],
        [m[1] * cos - m[5] * sin, m[1] * sin + m[5] * cos, m[9]],
        [m[2] * cos - m[6] * sin, m[2] * sin + m[6] * cos, m[10]],
      ]
    }
  }
  syncDocument(doc: PcfDocument) {
    this.simulator.syncDocument(doc)
    this.frameCountSources.clear()
    this.renderParams = new WeakMap()
  }
  async inspectTexture(path:string) { return this.overrides.get(path) ?? this.textures.load(path) }
  async setTextureOverride(materialPath: string, file: File | null) {
    const ticket = Symbol()
    this.uploadTickets.set(materialPath,ticket)
    const surface = file ? await this.textures.upload(file) : undefined
    if (this.dead || this.uploadTickets.get(materialPath) !== ticket) {
      if (surface) this.textures.releaseUpload(surface)
      return
    }
    const previous = this.overrides.get(materialPath)
    if (previous) this.textures.releaseUpload(previous)
    if (surface) this.overrides.set(materialPath,surface)
    else this.overrides.delete(materialPath)
    this.uploadTickets.delete(materialPath)
  }
  private surface(path: string): Surface {
    const existing = this.overrides.get(path) ?? this.surfaces.get(path)
    if (existing) return existing
    const fallback = this.textures.fallback(path)
    this.surfaces.set(path,fallback)
    if (path) void this.textures.load(path).then(surface => {
      if (!this.dead) this.surfaces.set(path,surface)
    }, () => {
      if (!this.dead) this.surfaces.set(path,{ ...fallback, pending:false, status:'材质读取失败 · '+path })
    })
    return fallback
  }
  private updateBox(index: number, system: ParticleSystemDef) {
    let helper = this.boxes.children[index] as THREE.Box3Helper | undefined
    if (!helper) {
      helper = new THREE.Box3Helper(new THREE.Box3(),new THREE.Color(0x79c9d7))
      this.boxes.add(helper)
    }
    const min = system.properties.bounding_box_min, max = system.properties.bounding_box_max
    const a = min?.type === 'vector3' ? min.value : [-10,-10,-10]
    const b = max?.type === 'vector3' ? max.value : [10,10,10]
    const cp = this.simulator.controlPoints[0].position
    helper.box.min.set(a[0]+cp[0],a[2]+cp[2],-b[1]-cp[1])
    helper.box.max.set(b[0]+cp[0],b[2]+cp[2],-a[1]-cp[1])
    helper.visible = true
  }
  private frame = (timestamp: number) => {
    if (this.dead) return
    const realDt = Math.max(0,(timestamp - (this.previousTime ?? timestamp))/1000)
    this.previousTime = timestamp
    const dt = Math.min(realDt,0.1)
    this.controls.update(dt)
    this.camera.updateMatrixWorld()
    this.simulator.viewerPosition = poseVector(this.camera.position)
    let readyToStart=true
    for (const {system} of this.simulator.instances) {
      const surface = this.surface(String(system.properties.material?.value ?? ''))
      if (surface.pending && this.simulator.elapsed===0 && system.renderers.some(n=>n.enabled))
        readyToStart=false
      if (this.frameCountSources.get(system.id)===surface) continue
      const counts:number[]=[]
      for (const seq of surface.sheet?.sequences??[]) counts[seq.seqNum]=seq.frames.length
      this.simulator.setSequenceFrameCounts(system.id,counts)
      this.frameCountSources.set(system.id,surface)
    }
    // A short burst can expire during the first disk lookup. Start its clock
    // when its material and sequence durations are available for the first spawn.
    if (readyToStart) {
      this.syncModelBindings()
      this.simulator.update(dt)
    }
    if (this.markers.visible) this.simulator.controlPoints.forEach((point,i) =>
      sourceVector(this.markers.children[i].position,point.position))
    const systems = this.simulator.instances
    const active = new Set<string>(), statuses = new Set<string>()
    let activeParticles = 0, maxParticles = 0
    systems.forEach(({ system,particles },i) => {
      activeParticles += particles.length
      maxParticles += scalar(system.properties,'max_particles',1000)
      if (this.boxes.visible) this.updateBox(i,system)
      const path = String(system.properties.material?.value ?? '')
      const surface = this.surface(path)
      statuses.add(surface.status)
      let sorted: Particle[] | undefined
      const sort = system.properties['Sort particles'] ?? system.properties['sort particles'] ?? system.properties.sort_particles ?? system.extraAttributes.sort_particles
      for (const node of system.renderers) {
        if (!node.enabled) continue
        const name = node.functionName.toLowerCase().replace(/\s+/g,'_')
        const rope = name === 'render_rope'
        const key = [i,system.id,node.id,name].join('/')
        if (name==='render_models') {
          let model=this.modelBatches.get(key)
          if (!model) {model=new ModelBatch();this.modelBatches.set(key,model);this.scene.add(model.mesh)}
          active.add(key)
          model.update(particles)
          statuses.add('模型粒子 · 立方体占位')
          continue
        }
        if (!supported.has(name)) continue
        let params = this.renderParams.get(node)
        if (!params) {
          params = Object.fromEntries(Object.entries(node.params).map(([k,v])=>[k.trim().toLowerCase().replace(/\s+/g,'_'),v]))
          this.renderParams.set(node,params)
        }
        active.add(key)
        let batch = this.batches.get(key)
        if (!batch) {
          batch = new RenderBatch(rope)
          this.batches.set(key,batch)
          this.scene.add(batch.mesh)
        }
        batch.setSurface(surface,params)
        if (rope) batch.ribbon(particles,params,this.simulator.elapsed)
        else {
          if (!sorted && sort?.value && batch.mesh.material.transparent) {
            const e = this.camera.matrixWorldInverse.elements
            const z = (p: Particle) => e[2]*p.position[0] + e[6]*p.position[2] - e[10]*p.position[1]
            sorted = particles.slice().sort((a,b) => z(a)-z(b))
          }
          batch.sprites(sorted ?? particles,name,params,this.camera,dt,surface)
        }
      }
    })
    for (let i = systems.length; i < this.boxes.children.length; i++) this.boxes.children[i].visible = false
    for (const [key,batch] of this.batches) if (!active.has(key)) {
      batch.dispose()
      this.batches.delete(key)
    }
    for(const [key,model] of this.modelBatches) if(!active.has(key)){model.dispose();this.modelBatches.delete(key)}
    this.renderer.render(this.scene,this.camera)
    this.sampleFrames++
    this.sampleTime += realDt
    if (this.sampleTime >= 0.2) {
      this.onStats?.({activeParticles,maxParticles,subsystemCount:systems.length,fps:Math.round(this.sampleFrames/this.sampleTime),
        elapsed:this.simulator.elapsed,textureStatus:[...statuses].join('、'),camera:this.getCameraPose()})
      this.sampleTime = this.sampleFrames = 0
    }
  }
  dispose() {
    if (this.dead) return
    this.dead = true
    this.renderer.setAnimationLoop(null)
    this.observer.disconnect()
    this.controls.dispose()
    for (const batch of this.batches.values()) batch.dispose()
    this.batches.clear()
    for(const model of this.modelBatches.values()) model.dispose()
    this.modelBatches.clear()
    this.frameCountSources.clear()
    for (const group of Object.values(this.references)) for(const child of group.children) {
      const item = child as THREE.Mesh<THREE.BufferGeometry,THREE.Material>
      item.geometry.dispose()
      item.material.dispose()
    }
    this.grid.dispose()
    this.axes.dispose()
    for (const box of this.boxes.children) (box as THREE.Box3Helper).dispose()
    this.clearGroup(this.modelMeshGroup)
    this.clearGroup(this.modelBoneGroup)
    this.clearGroup(this.modelAttGroup)
    this.markerShape.dispose()
    this.markerPaint.dispose()
    this.textures.dispose()
    this.overrides.clear()
    this.surfaces.clear()
    this.uploadTickets.clear()
    this.scene.clear()
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }
}
