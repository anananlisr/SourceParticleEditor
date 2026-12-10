import type { Attributes, DmxValue, ParticleOperatorNode, ParticleSystemDef, PcfDocument } from '../types/pcf'
import { getOperatorSpec, getParamSpec } from '../data/sourceParticleCatalog'

export type Vec3 = [number, number, number]
export type ControlPointMode = 'static' | 'orbit' | 'figure8' | 'bounce'
export interface ControlPointState {
  mode: ControlPointMode
  position: Vec3
  origin: Vec3
  radius: number
  /** Radians per simulated second. */
  speed: number
  phase: number
  basis: [Vec3, Vec3, Vec3]
  tint: Vec3
}
export interface Particle {
  id: number
  position: Vec3
  velocity: Vec3
  color: Vec3
  radius: number
  rotation: number
  rotationSpeed: number
  alpha: number
  sequence: number
  sequence2: number
  sequenceFrame: number
  pendingSequenceFps?: number
  normal: Vec3
  creationTime: number
  initial?: Partial<Record<ScalarKey,number>>
  endCapValues?: Partial<Record<ScalarKey,number>>
  trailLength: number
  age: number
  lifetime: number
  yaw: number
  alpha2: number
  baseRadius: number
  baseColor: Vec3
  baseAlpha: number
  baseSequence: number
  boneAnchor?: { node:string; local:Vec3; previous:Vec3 }
}
interface EmitterState { remainder: number; burst?: number; lastBurstFrame?: number }
export interface ParticleInstance {
  key: string
  system: ParticleSystemDef
  particles: Particle[]
  startsAt: number
  initialized: boolean
  doneAt?: number
  parent?: ParticleInstance
  endCap: boolean
  delay: number
  emitters: Map<string, EmitterState>
  born: number
  repulsion?: {point:number; group:number; strength:number}
  controlPoints: ControlPointState[]
  pointDelta: Vec3[]
  previousBases?: ControlPointState['basis'][]
  stages: Record<SimulationStage, ParticleOperatorNode[]>
}

const simulationStages = ['emitters','initializers','operators','forces','constraints'] as const
type SimulationStage = typeof simulationStages[number]

// Resolve editor defaults and native DMX spellings once per edit. Leave the original
// graph on the instance for the renderer and lossless export.
function compileStages(system: ParticleSystemDef) {
  const stages = {} as ParticleInstance['stages']
  for (const stage of simulationStages) {
    stages[stage] = system[stage].filter(node=>node.enabled).map(node=>{
      const spec = getOperatorSpec(node.functionName,stage)
      const params: Attributes = Object.create(null)
      for (const item of spec.params) params[normalizedKey(item.key)] = {type:item.dmxType,value:item.defaultValue} as DmxValue
      for (const [key,value] of Object.entries(node.params)) {
        const item = getParamSpec(node.functionName,key,value)
        params[normalizedKey(item.key)] = value
      }
      if (spec.functionName==='Position on Model Random' && !attribute(node.params,'model_hitbox_scale') && params.hitbox_scale)
        params.model_hitbox_scale=params.hitbox_scale
      if (spec.functionName==='Cull relative to Ray Trace Environment' && !attribute(node.params,'test_direction'))
        params.test_direction=params.cull_normal
      if (spec.functionName==='Movement Lock to Control Point' && !Object.hasOwn(node.params,'start_fadeout_min')) {
        params.start_fadeout_min=params.start_fadeout_max=params.lock_fraction_start
        params.end_fadeout_min=params.end_fadeout_max=params.lock_fraction_end
      }
      const compiled={...node,functionName:spec.functionName,params}
      const activeEnvelope=Object.entries(params).some(([k,v])=>k.startsWith('operator_') && typeof v.value==='number' &&
        v.value!==(k==='operator_end_cap_state'?-1:k.includes('scale')&&!k.endsWith('seed')?1:0))
      if (activeEnvelope) timedNodes.add(compiled)
      return compiled
    })
  }
  // Native PCFs can list the sequence-dependent lifetime initializer before
  // the initializer that supplies its input. Resolve only that dependency.
  const inits=stages.initializers
  const life=inits.findIndex(n=>n.functionName==='Lifetime From Sequence')
  if (life>=0) {
    const sequence=inits.findIndex((n,j)=>j>life && n.functionName==='Sequence Random')
    if (sequence>life) inits.splice(life,0,...inits.splice(sequence,1))
  }
  return stages
}
const normalizedKey = (key:string) => key.toLowerCase().replaceAll(' ','_')
const axes = [0, 1, 2] as const
const zero = (): Vec3 => [0, 0, 0]
const one: Vec3 = [1, 1, 1]
const white = [255, 255, 255, 255]
const clamp = (x: number, low = 0, high = 1) => Math.max(low, Math.min(high, x))
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const ramp = (a: number, b: number, x: number) => a === b ? Number(x >= b) : clamp((x-a)/(b-a))
const smooth = (x: number) => x*x*(3-2*x)
const tau = 2*Math.PI
const random = (a: number, b: number, exp = 1) => mix(a, b, Math.random() ** Math.max(0.001, exp))
function attribute(p: Attributes, key: string) {
  return p[key] ?? p[key.replaceAll('_', ' ')]
}
function num(p: Attributes, key: string, base = 0) {
  const value = attribute(p,key)?.value
  return typeof value === 'number' ? value : base
}
function flag(p: Attributes, key: string, base = false) {
  const value = attribute(p,key)?.value
  return value === undefined ? base : value === true || value === 1
}
function vec(p: Attributes, key: string, base: number[]) {
  const value = attribute(p,key)
  return value?.type === 'vector3' || value?.type === 'color' || value?.type === 'qangle' ? value.value : base
}
function vector(fn: (i: number) => number): Vec3 { return [fn(0), fn(1), fn(2)] }
function local(v: number[], cp: ControlPointState) {
  return vector(i => v[0]*cp.basis[0][i] + v[1]*cp.basis[1][i] + v[2]*cp.basis[2][i])
}
function unit(v: number[]): Vec3 {
  const n = Math.hypot(...v)
  return n ? vector(i => v[i]/n) : [0,0,1]
}
function direction(): Vec3 {
  const z = random(-1,1), a = random(0,tau), s = Math.sqrt(1-z*z)
  return [s*Math.cos(a), s*Math.sin(a), z]
}
// Stable per-particle samples keep random fade durations and oscillators continuous.
function hash(n: number) {
  let i = Math.imul(n ^ (n >>> 16), 0x45d9f3b)
  i = Math.imul(i ^ (i >>> 16), 0x45d9f3b)
  return ((i ^ (i >>> 16)) >>> 0)/4294967296
}
function noise(x: number, seed = 0) {
  const a = Math.floor(x)
  return mix(hash(a+seed),hash(a+1+seed),smooth(x-a))
}
type ScalarKey = 'lifetime'|'radius'|'rotation'|'rotationSpeed'|'alpha'|'creationTime'|'sequence'|'sequence2'|'trailLength'|'id'|'yaw'|'alpha2'
const scalarIndices: Partial<Record<number,ScalarKey>> = {1:'lifetime',3:'radius',4:'rotation',5:'rotationSpeed',7:'alpha',8:'creationTime',
  9:'sequence',10:'trailLength',11:'id',12:'yaw',13:'sequence2',16:'alpha2'}
const scalarKey = (index:number) => scalarIndices[index]
const timedNodes=new WeakSet<ParticleOperatorNode>()
function strength(node:ParticleOperatorNode,t:number,ending:boolean) {
  if (!timedNodes.has(node)) return 1
  const a=node.params, state=num(a,'operator_end_cap_state',-1)
  if (state>=0 && Boolean(state)!==ending) return 0
  const seed=parseInt(node.id.slice(0,8),16)||0
  const sample=(min:string,max:string,seedKey:string,base:number)=>mix(num(a,min,base),num(a,max,base),hash(seed+num(a,seedKey)))
  let time=t*sample('operator_time_scale_min','operator_time_scale_max','operator_time_scale_seed',1)+
    sample('operator_time_offset_min','operator_time_offset_max','operator_time_offset_seed',0)
  const period=Math.abs(num(a,'operator_fade_oscillate'))
  if (period) time=((time%period)+period)%period
  const on=ramp(num(a,'operator_start_fadein'),num(a,'operator_end_fadein'),time)
  const off=num(a,'operator_end_fadeout')
  return on*(off?1-ramp(num(a,'operator_start_fadeout'),off,time):1)*
    sample('operator_strength_random_scale_min','operator_strength_random_scale_max','operator_strength_scale_seed',1)
}
function vectorField(p: Particle,index:number) {
  return index===0 ? p.position : index===6 ? p.color : index===21 ? p.normal : undefined
}
function mapped(p:Particle,a:Attributes,input:number,weight=1) {
  const key=scalarKey(num(a,'output_field',3))
  if (!key || key==='id') return
  const lo=num(a,'input_minimum',num(a,'input_minimum_(-1_to_1)',-1))
  const hi=num(a,'input_maximum',num(a,'input_maximum_(-1_to_1)',1))
  if (flag(a,'only_active_within_specified_input_range') && (input<Math.min(lo,hi) || input>Math.max(lo,hi))) return
  let value=mix(num(a,'output_minimum'),num(a,'output_maximum',1),ramp(lo,hi,input))
  if (flag(a,'output_is_scalar_of_initial_random_range')) value*=p.initial?.[key] ?? p[key]
  if (flag(a,'output_is_scalar_of_current_value')) value*=p[key]
  p[key]=mix(p[key],value,weight)
}
function noiseSample(p:Particle,a:Attributes,t:number) {
  const offset=vec(a,'spatial_coordinate_offset',[0,0,0])
  const x=(p.position[0]+offset[0]+1.73*(p.position[1]+offset[1])+2.37*(p.position[2]+offset[2]))*num(a,'spatial_noise_coordinate_scale',1)
  let v=noise(x+(t+num(a,'time_coordinate_offset'))*num(a,'time_noise_coordinate_scale',1),379)
  if (flag(a,'absolute_value')) v=Math.abs(v*2-1)
  if (flag(a,'invert_absolute_value')) v=1-v
  return v
}
function rotate(v:Vec3,axis:Vec3,radians:number):Vec3 {
  const [x,y,z]=axis,[a,b,c]=v,cos=Math.cos(radians),sin=Math.sin(radians),along=(1-cos)*(a*x+b*y+c*z)
  return [a*cos+(y*c-z*b)*sin+x*along,b*cos+(z*a-x*c)*sin+y*along,c*cos+(x*b-y*a)*sin+z*along]
}
function initialScalars(p:Particle) {
  return Object.fromEntries(Object.values(scalarIndices).map(key=>[key!,p[key!]]))
}

function dot(a:number[],b:number[]) { return a[0]*b[0]+a[1]*b[1]+a[2]*b[2] }
function groundDistance(origin:Vec3, ray:number[], maximum=Infinity) {
  if (Math.abs(ray[2])<1e-12) return undefined
  const distance=-origin[2]*Math.hypot(...ray)/ray[2]
  return distance>=0 && distance<=maximum ? distance : undefined
}
const impactSamples=new WeakMap<ParticleOperatorNode,{time:number; position:Vec3}>()
function updateImpactPoint(node:ParticleOperatorNode, points:ControlPointState[], time:number) {
  const a=node.params
  const from=points[num(a,'control_point_to_trace_from')], target=points[num(a,'control_point_to_set',1)]
  if (!from || !target) return
  let sample=impactSamples.get(node)
  if (!sample || time-sample.time>=num(a,'trace_update_rate')) {
    const override=vec(a,'trace_direction_override',[0,0,0])
    const ray=unit(Math.hypot(...override) ? override : from.basis[0])
    const range=Math.max(0,num(a,'max_trace_length',512))
    const dist=groundDistance(from.position,ray,range)
    const position=vector(i=>from.position[i]+ray[i]*(dist??range))
    if (dist!==undefined) position[2]+=num(a,'offset_end_point_amount')
    sample={time,position}
    impactSamples.set(node,sample)
  }
  for (const k of axes) target.position[k]=sample.position[k]
}


/** World coordinates and velocities are always Source X-forward, Y-left, Z-up. */
export class ParticleSimulator {
  viewerPosition: Vec3 = [0,0,0]
  elapsed = 0
  playing = true
  loop = true
  private scale = 1
  get timeScale() { return this.scale }
  set timeScale(value: number) { if (Number.isFinite(value)) this.scale = clamp(value, 0.1, 2) }
  readonly controlPoints: ControlPointState[] = Array.from({length:8}, () => ({
    mode:'static', position:zero(), origin:zero(), radius:32, speed:1.5, phase:0,
    basis:[[1,0,0],[0,1,0],[0,0,1]], tint:[1,1,1],
  }))
  private previousCp = this.controlPoints.map(cp => [...cp.position] as Vec3)
  private cpDelta = this.controlPoints.map(() => zero())
  private activePoints = this.controlPoints
  private activeDelta = this.cpDelta
  private serial = 0
  private frame = 0
  private deltaTime = 1/60
  private stopTime?: number
  private sequenceCounts = new Map<string,readonly number[]>()
  setSequenceFrameCounts(systemId:string,counts:readonly number[]) {
    this.sequenceCounts.set(systemId,counts)
    for (const inst of this.instances) {
      if (inst.system.id!==systemId) continue
      for (const p of inst.particles) {
        const frames=counts[Math.floor(p.baseSequence)]
        if (p.pendingSequenceFps && frames>0) {
          p.lifetime=frames/p.pendingSequenceFps
          if (p.initial) p.initial.lifetime=p.lifetime
          p.pendingSequenceFps=undefined
        }
      }
    }
  }
  private stopped = false
  private idle = 0
  instances: ParticleInstance[] = []

  constructor(private doc: PcfDocument, public rootId = doc.systems[0]?.id ?? '') {
    this.syncDocument(doc)
    this.selectMotion()
  }
  get activeParticles() { return this.instances.reduce((n,s) => n+s.particles.length,0) }
  play() { this.playing = true }
  pause() { this.playing = false }
  stopEmission() { this.stopped = true; this.stopTime ??= this.elapsed }
  setRootSystem(id: string) { this.rootId = id; this.restart(); this.selectMotion() }
  private selectMotion() {
    this.controlPoints[0].mode = this.instances[0]?.system.name === 'magic_trail' ? 'orbit' : 'static'
    this.controlPoints[0].position = [...this.controlPoints[0].origin]
    this.advanceControlPoints(this.elapsed)
  }
  setControlPointMode(index: number, mode: ControlPointMode) {
    const cp = this.controlPoints[index]
    if (cp) cp.mode = mode
  }
  restart() {
    this.elapsed = this.serial = this.idle = 0
    this.stopped = false
    this.stopTime=undefined
    this.instances = []
    this.advanceControlPoints(0)
    this.syncDocument(this.doc)
  }
  syncDocument(doc: PcfDocument) {
    this.doc = doc
    const byId = new Map(doc.systems.map(sys => [sys.id,sys]))
    const root = byId.get(this.rootId) ?? doc.systems[0]
    const replacingRoot = !!this.instances.length && this.instances[0].system.id !== root?.id
    const old = new Map(this.instances.map(inst => [inst.key, inst]))
    this.instances = []
    if (!root) return
    this.rootId = root.id
    if (replacingRoot) {
      this.elapsed = this.idle = this.serial = 0
      this.stopTime = undefined
      this.sequenceCounts.clear()
      this.stopped = false
    }
    const visit = (system: ParticleSystemDef, key: string, path: Set<string>, startsAt: number,
      delay: number, endCap: boolean, parent?: ParticleInstance) => {
      if (path.has(system.id)) return
      const prev = old.get(key)
      const stages = compileStages(system)
      const inst: ParticleInstance = prev?.system.id === system.id ? prev : {
        key, system, startsAt, delay, endCap, parent, particles:[], initialized:false, emitters:new Map(), born:0,
        stages, controlPoints:this.controlPoints.map(cp=>({...cp,position:[...cp.position]})),
        pointDelta:this.controlPoints.map(()=>zero()),
      }
      Object.assign(inst, {system, parent, delay, endCap, stages})
      if (!inst.initialized) inst.startsAt = startsAt
      for (const id of inst.emitters.keys())
        if (!system.emitters.some(node=>node.id === id)) inst.emitters.delete(id)
      this.instances.push(inst)
      path.add(system.id)
      for (const link of system.children) {
        const child = typeof link.childRef === 'string' && byId.get(link.childRef)
        if (child && link.enabled && !link.m_bDisableChild)
          visit(child,key+'/'+link.id,path,link.m_bEndCap ? Infinity : inst.startsAt+link.delay,
            link.delay,link.m_bEndCap,inst)
      }
      path.delete(system.id)
    }
    visit(root,root.id,new Set(),0,0,false)
    if (replacingRoot) this.selectMotion()
  }
  update(dt: number) { if (this.playing) this.step(dt) }
  step(dt: number) {
    if (!Number.isFinite(dt) || dt <= 0) return
    const duration = dt*this.scale
    const steps = Math.max(1, Math.ceil(duration*60-1e-10))
    const h = duration/steps
    this.frame++
    for (let i=0; i<steps; i++) this.tick(h)
  }
  private advanceControlPoints(t: number) {
    this.controlPoints.forEach((cp,i) => {
      const a = t*cp.speed+cp.phase, r = cp.radius
      let offset: Vec3|undefined
      if (cp.mode === 'orbit') offset = [r*Math.cos(a), r*Math.sin(a), 0]
      if (cp.mode === 'figure8') offset = [r*Math.sin(a),r*0.5*Math.sin(2*a),0]
      if (cp.mode === 'bounce') offset = [r*Math.sin(a),0,r*Math.abs(Math.cos(a))]
      if (offset) for (const k of axes) cp.position[k] = cp.origin[k]+offset[k]
      for (const k of axes) {
        this.cpDelta[i][k] = cp.position[k]-this.previousCp[i][k]
        this.previousCp[i][k] = cp.position[k]
      }
    })
  }
  private cpIndex(params: Attributes) {
    return clamp(Math.trunc(num(params,'control_point_number')),0,7)
  }
  private preparePoints(inst:ParticleInstance,t:number) {
    this.activePoints=inst.controlPoints
    this.activeDelta=inst.pointDelta
    const inherited=inst.parent?.controlPoints ?? this.controlPoints
    for (const [i,cp] of this.activePoints.entries()) {
      for (const k of axes) {
        this.activeDelta[i][k]=cp.position[k]
        cp.position[k]=inherited[i].position[k]
      }
      cp.basis=inherited[i].basis
      cp.tint=inherited[i].tint
    }
    if (inst.parent) for (const node of inst.parent.stages.operators) {
      if (node.functionName!=='Set child control points from particle positions') continue
      const a=node.params
      if (num(a,'group_id_to_affect')!==num(inst.system.properties,'group_id',num(inst.system.extraAttributes,'group_id'))) continue
      const first=num(a,'first_control_point_to_set'),count=num(a,'#_of_control_points_to_set',1)
      for (let i=0;i<count && first+i<this.activePoints.length;i++) {
        const src=inst.parent.particles[num(a,'first_particle_to_copy')+i],cp=this.activePoints[first+i]
        if (src && cp) for (const k of axes) cp.position[k]=src.position[k]
      }
    }
    for (const node of inst.stages.operators) {
      const a=node.params
      if (node.functionName==='Set Control Point Positions') {
        const reference=this.activePoints[num(a,'control_point_to_offset_positions_from')] ?? this.activePoints[0]
        for (const word of ['first','second','third','fourth']) {
          const cp=this.activePoints[num(a,word+'_control_point_number')]
          if (!cp) continue
          const parent=this.activePoints[num(a,word+'_control_point_parent')]
          if (parent) cp.basis=parent.basis
          const loc=vec(a,word+'_control_point_location',[0,0,0])
          const world=flag(a,'set_positions_in_world_space')
          const offset=world?loc:local(loc,reference)
          for (const k of axes) cp.position[k]=offset[k]+(world?0:reference.position[k])
        }
      } else if (node.functionName==='Set Control Point to Impact Point') {
        updateImpactPoint(node,this.activePoints,t)
      } else if (node.functionName==='Set Control Point To Player') {
        const cp=this.activePoints[this.cpIndex(a)],offset=vec(a,'control_point_offset',[0,0,0])
        for (const k of axes) cp.position[k]=this.viewerPosition[k]+offset[k]
      }
    }
    for (const [i,cp] of this.activePoints.entries()) {
      for (const k of axes) this.activeDelta[i][k]=cp.position[k]-this.activeDelta[i][k]
    }
  }
  private tick(dt: number) {
    this.deltaTime = dt
    const before = this.elapsed
    this.elapsed += dt
    this.advanceControlPoints(this.elapsed)
    let pending = false
    for (const inst of this.instances) {
      if (!inst.initialized && inst.parent) {
        const start = inst.endCap ? inst.parent.doneAt : inst.parent.startsAt
        inst.startsAt = start === undefined ? Infinity : start+inst.delay
      }
      const t = this.elapsed-inst.startsAt
      if (t < -1e-10) { pending ||= Number.isFinite(inst.startsAt); continue }
      this.preparePoints(inst,t)
      const h = Math.min(dt,Math.max(0,t))
      const capacity = Math.max(0,Math.floor(num(inst.system.properties,'max_particles',1000)))
      if (!inst.initialized) {
        this.spawn(inst,num(inst.system.properties,'initial_particles'),capacity)
        inst.initialized = true
      }
      let emitting = false
      if (!this.stopped || inst.endCap || this.hasEndCapAncestor(inst)) {
        for (const node of inst.stages.emitters) {
          if (this.emit(inst,node,before-inst.startsAt,t,capacity)) emitting = true
        }
      }
      let n = 0
      for (const particle of inst.particles) {
        if (this.evolve(inst,particle,h)) inst.particles[n++] = particle
      }
      inst.particles.length = n
      if (inst.stages.operators.some(op=>op.functionName==='Movement Lock to Control Point' && flag(op.params,'lock_rotation'))) {
        inst.previousBases??=inst.controlPoints.map(()=>[zero(),zero(),zero()])
        for (const [i,cp] of inst.controlPoints.entries()) for (const row of axes) for (const k of axes)
          inst.previousBases[i][row][k]=cp.basis[row][k]
      }
      if (emitting) inst.doneAt = undefined
      else if (inst.doneAt === undefined) inst.doneAt = this.elapsed
      pending ||= emitting || n>0
    }
    this.idle = pending ? 0 : this.idle+dt
    if (this.loop && !this.stopped && this.instances.length && this.idle >= 0.5) this.restart()
  }
  private hasEndCapAncestor(inst: ParticleInstance): boolean {
    for (let p = inst.parent; p; p = p.parent) if (p.endCap) return true
    return false
  }
  private emit(inst: ParticleInstance, node: ParticleOperatorNode, prev: number, t: number, capacity: number) {
    const p = node.params, start = num(p,'emission_start_time')
    const weight=strength(node,t,inst.endCap || this.stopped)
    if (t+1e-10 < start) return true
    let state = inst.emitters.get(node.id)
    if (!state) { state = {remainder:0}; inst.emitters.set(node.id,state) }
    if (node.functionName === 'emit_instantaneously') {
      if (state.burst === undefined) {
        const scaleCp=this.activePoints[num(p,'emission_count_scale_control_point',-1)]
        const scale=scaleCp?Math.max(0,scaleCp.position[clamp(num(p,'emission_count_scale_control_point_field'),0,2)]):1
        const max = Math.max(0,Math.floor(num(p,'num_to_emit',1)*scale*weight))
        const min = num(p,'num_to_emit_minimum',-1)*scale
        state.burst = min < 0 ? max : Math.floor(random(Math.min(min,max),max+1))
      }
      const limit = num(p,'maximum_emission_per_frame',-1)
      if (state.lastBurstFrame === this.frame) return state.burst>0
      const count = Math.min(state.burst,limit > 0 ? Math.max(1,Math.floor(limit)) : Infinity)
      this.spawn(inst,count,capacity)
      state.burst -= count
      state.lastBurstFrame = this.frame
      return state.burst > 0
    }
    if (node.functionName !== 'emit_continuously' && node.functionName !== 'emit_noise') return false
    const duration = num(p,'emission_duration'), end = duration > 0 ? start+duration : Infinity
    const active = Math.max(0,Math.min(t,end)-Math.max(prev,start))
    let rate = num(p,'emission_rate',100)*weight
    const cp = this.activePoints[num(p,'scale_control_point',-1)]
    if (cp) rate *= Math.max(0,cp.position[clamp(num(p,'emission_count_scale_control_point_field'),0,2)])
    if (flag(p,'use_parent_particles_for_emission_scaling') && inst.parent) rate*=inst.parent.particles.length
    if (num(p,'scale_emission_to_used_control_points')>0) rate*=this.usedControlPoints()
    if (node.functionName === 'emit_noise') rate *= 2*noise(t*num(p,'noise_scale',1)*num(p,'world_time_scale',1),197)
    state.remainder += active*Math.max(0,rate)
    const count = Math.floor(state.remainder+1e-9)
    this.spawn(inst,count,capacity)
    state.remainder -= count
    return t < end-1e-10
  }
  private usedControlPoints() {
    let last=0
    for (let i=1;i<this.activePoints.length;i++)
      if (this.activePoints[i].position.some(n=>n!==0) || this.activePoints[i].mode!=='static') last=i
    return last+1
  }
  private spawn(inst: ParticleInstance, count: number, capacity: number) {
    const available = Math.min(Math.floor(count),capacity-inst.particles.length)
    const sys = inst.system, props = sys.properties
    for (let i=0; i<available; i++) {
      const c = vec(props,'color',vec(props,'constant_color',white))
      const p: Particle = {
        id:this.serial++, position:[...this.activePoints[0].position], velocity:zero(),
        color:vector(k=>c[k]/255), alpha:(c[3]??255)/255, radius:num(props,'radius',num(props,'constant_radius',5)),
        rotation:num(props,'rotation',num(props,'constant_rotation')), rotationSpeed:num(props,'rotation_speed',num(props,'constant_rotation_speed')),
        age:0, lifetime:num(props,'constant_lifespan',1), sequence:num(props,'sequence_number'), trailLength:0.1,
        sequence2:num(props,'sequence_number 1',num(props,'constant_sequence_number 1')), sequenceFrame:0,
        normal:vector(k=>vec(props,'normal',[0,0,1])[k]), creationTime:this.elapsed-inst.startsAt,
        yaw:0, alpha2:1, baseRadius:0, baseColor:zero(), baseAlpha:0, baseSequence:0,
      }
      if (inst.stages.initializers.some(node=>{
        const weight=strength(node,p.creationTime,inst.endCap || this.stopped)
        if (weight<=0 || (weight<1 && Math.random()>weight)) return false
        const was=p.lifetime
        const culled=this.initialize(p,node,inst,i,available)===false
        if (was!==p.lifetime && node.functionName!=='Lifetime From Sequence') p.pendingSequenceFps=undefined
        return culled
      })) {
        inst.born++
        continue
      }
      if (inst.stages.operators.some(op=>op.functionName.startsWith('Lerp') || op.functionName.startsWith('Remap'))) p.initial=initialScalars(p)
      p.baseColor = [...p.color]; p.baseRadius = p.radius; p.baseAlpha = p.alpha; p.baseSequence = p.sequence
      inst.particles.push(p); inst.born++
    }
  }
  private initialize(p: Particle, node: ParticleOperatorNode, inst:ParticleInstance, index: number, batch: number) {
    const serial=inst.born
    const a = node.params, cp = this.activePoints[this.cpIndex(a)]
    const range = (lo: string,hi: string,l: number,h: number,exp = 1) => random(num(a,lo,l),num(a,hi,h),exp)
    const between = (lo: string,hi: string) => {
      const min = vec(a,lo,[0,0,0]), max = vec(a,hi,[0,0,0])
      return vector(i=>random(min[i],max[i]))
    }
    switch (node.functionName) {
      case 'Cull relative to Ray Trace Environment': {
        const speed = Math.hypot(...p.velocity)
        const ray = flag(a,'use_velocity_for_test_direction') ? p.velocity : vec(a,'test_direction',[0,0,-1])
        const dist = groundDistance(p.position,ray)
        if ((dist === undefined) === flag(a,'cull_on_miss')) return false
        if (dist !== undefined && speed > 0 && flag(a,'velocity_test_adjust_lifespan')) p.lifetime=dist/speed
        break
      }
      case 'Lifetime from Time to Impact': {
        const speed=Math.hypot(...p.velocity)
        if (!speed) break
        const ray=unit(p.velocity), offset=num(a,'trace_offset')
        const start=vector(i=>p.position[i]+offset*ray[i])
        const dist=groundDistance(start,ray,num(a,'maximum_trace_length',2048))
        if (dist !== undefined) {
          const bias=vec(a,'bias_distance',one)
          p.lifetime=Math.max(0,dist+offset)*Math.hypot(...vector(i=>ray[i]*bias[i]))/speed
        }
        break
      }
      case 'Velocity Repulse from World': {
        const perParticle=flag(a,'per_particle_world_collision_tests')
        const z=perParticle ? p.position[2] : cp.position[2]
        const length=perParticle && flag(a,'use_radius_for_per_particle_trace_length') ? p.radius : num(a,'trace_length',32)
        let strength=length>0 ? 1-clamp(Math.abs(z)/length) : 0
        if (flag(a,'inherit_from_parent')) {
          const sample=inst.parent?.repulsion
          const group=num(inst.system.properties,'group_id',num(inst.system.extraAttributes,'group_id'))
          if (sample?.point===num(a,'control_point_number') && sample.group===group) strength=sample.strength
        }
        const broadcast=num(a,'control_points_to_broadcast_to_children_(n_+_1)',-1)
        if (broadcast>=0) inst.repulsion={point:broadcast,group:num(a,'child_group_id_to_affect'),strength}
        const push=random(vec(a,'minimum_velocity',zero())[2],vec(a,'maximum_velocity',one)[2])*strength
        if (flag(a,'offset_instead_of_accelerate')) p.position[2]+=push*(flag(a,'offset_proportional_to_radius_0/1') ? p.radius : 1)
        else p.velocity[2]+=push
        break
      }
      case 'Position on Model Random': {
        const bias=vec(a,'direction_bias',zero())
        const seed=direction()
        const normal=unit(vector(i=>seed[i]+bias[i]))
        const depth=num(a,'force_to_be_inside_model')>0 ? Math.cbrt(Math.random()) : 1
        const scale=num(a,'model_hitbox_scale',1), hitbox=num(a,'desired_hitbox',-1)
        const halfHeight=hitbox<0 ? 36 : 12, center=hitbox<0 ? 36 : 12+24*(Math.max(0,Math.floor(hitbox))%3)
        const modelPoint:Vec3=[normal[0]*16*scale*depth,normal[1]*16*scale*depth,center+normal[2]*halfHeight*scale*depth]
        const world=local(modelPoint,cp)
        p.position=vector(i=>cp.position[i]+world[i])
        break
      }
      case 'Position Modify Warp Random': {
        const min=vec(a,'warp_min',one),max=vec(a,'warp_max',one)
        const time=num(a,'warp_transition_time_(treats_min/max_as_start/end_sizes)')
        const clock=flag(a,'use_particle_count_instead_of_time') ? serial : p.creationTime
        let fraction=time>0 ? clamp((clock-num(a,'warp_transition_start_time'))/time) : 0
        if (flag(a,'reverse_warp_(0/1)')) fraction=1-fraction
        const scale=vector(i=>time>0 ? mix(min[i],max[i],fraction) : random(min[i],max[i]))
        const warp=(v:Vec3)=>local(vector(i=>dot(v,cp.basis[i])*scale[i]),cp)
        const moved=warp(vector(i=>p.position[i]-cp.position[i]))
        p.position=vector(i=>cp.position[i]+moved[i])
        p.velocity=warp(p.velocity)
        break
      }
      case 'Position Modify Offset Random': {
        const offset=between('offset_min','offset_max')
        const d=flag(a,'offset_in_local_space_0/1') ? local(offset,cp) : offset
        const size=flag(a,'offset_proportional_to_radius_0/1') ? p.radius : 1
        for (const i of axes) p.position[i]+=size*d[i]
        break
      }
      case 'Velocity Inherit from Control Point': {
        const d=this.activeDelta[this.cpIndex(a)], scale=num(a,'velocity_scale',1)/this.deltaTime
        for (const i of axes) p.velocity[i]+=d[i]*scale
        break
      }
      case 'Rotation Yaw Flip Random': if (Math.random()<num(a,'flip_percentage',0.5)) p.yaw+=180; break
      case 'Rotation Yaw Random': p.yaw=num(a,'yaw_initial')+range('yaw_offset_min','yaw_offset_max',0,360,num(a,'yaw_random_exponent',1)); break
      case 'Lifetime From Sequence': {
        const count=this.sequenceCounts.get(inst.system.id)?.[Math.floor(p.sequence)], fps=num(a,'frames_per_second',30)
        if (fps>0) {
          if (count) p.lifetime=count/fps
          else p.pendingSequenceFps=fps
        }
        break
      }

      case 'Lifetime Pre-Age Noise':
      case 'Remap Noise to Scalar': {
        const value=noiseSample(p,a,p.creationTime+this.elapsed*num(a,'world_time_noise_coordinate_scale'))
        if (node.functionName==='Lifetime Pre-Age Noise') {
          p.age=clamp(mix(num(a,'start_age_minimum'),num(a,'start_age_maximum',1),value))*p.lifetime
        } else {
          const key=scalarKey(num(a,'output_field',3))
          if (key && key!=='id') p[key]=mix(num(a,'output_minimum'),num(a,'output_maximum',1),value)
        }
        break
      }
      case 'Remap Initial Scalar':
      case 'Remap Scalar':
      case 'Remap Scalar to Vector':
      case 'Remap Control Point to Scalar': {
        const min=num(a,'emitter_lifetime_start_time_(seconds)',-1),max=num(a,'emitter_lifetime_end_time_(seconds)',-1)
        if ((min>=0 && p.creationTime<min) || (max>=0 && p.creationTime>max)) break
        const key=scalarKey(num(a,'input_field',8))
        const input=node.functionName==='Remap Control Point to Scalar' ? this.controlInput(a) : key ? p[key] : undefined
        if (input===undefined) break
        if (node.functionName==='Remap Scalar to Vector') {
          const target=vectorField(p,num(a,'output_field',6))
          if (!target) break
          const t=ramp(num(a,'input_minimum'),num(a,'input_maximum',1),input)
          const lo=vec(a,'output_minimum',[0,0,0]),hi=vec(a,'output_maximum',one)
          const value=vector(i=>mix(lo[i],hi[i],t))
          const world=flag(a,'use_local_system') && target!==p.color ? local(value,cp) : value
          for (const i of axes) target[i]=world[i]*(flag(a,'output_is_scalar_of_initial_random_range')?target[i]:1)
        } else mapped(p,a,input)
        break
      }
      case 'Position In CP Hierarchy': {
        const start=clamp(Math.trunc(num(a,'start_control_point_number')),0,7)
        let end=clamp(Math.trunc(num(a,'end_control_point_number',1)),start,7)
        if(flag(a,'use_highest_supplied_end_point')) {
          for(let i=end+1;i<8;i++) if(this.activePoints[i].position.some(n=>n!==0)) end=i
        }
        const grow=num(a,'growth_time')
        const progress=Math.random()*(grow>0?clamp((this.elapsed-inst.startsAt)/grow):1)
        const along=start+(end-start)*progress
        const from=this.activePoints[Math.floor(along)],to=this.activePoints[Math.min(end,Math.floor(along)+1)]
        const t=along-Math.floor(along),mode=num(a,'bulge_control_0=random_1=orientation_of_start_pnt_2=orientation_of_end_point')
        const bend=mode===1?from.basis[2]:mode===2?to.basis[2]:direction()
        const d=direction(),r=random(0,num(a,'maximum_distance'),1/3)
        const bias=vec(a,'distance_bias',one),absolute=vec(a,'distance_bias_absolute_value',zero())
        p.position=vector(i=>{
          const mid=mix(from.position[i],to.position[i],num(a,'mid_point_position',0.5))+bend[i]*num(a,'bulge')
          return mix(mix(from.position[i],mid,t),mix(mid,to.position[i],t),t)+(absolute[i]?Math.abs(d[i]):d[i])*r*bias[i]
        })
        break
      }
      case 'Position from Parent Cache': {
        const pool=inst.parent?.particles
        const parent=pool?.[Math.floor(Math.random()*pool.length)]
        const offset=local(between('local_offset_min','local_offset_max'),cp)
        p.position=vector(i=>(parent?.position??cp.position)[i]+offset[i])
        if(parent && flag(a,'set_normal'))p.normal=[...parent.normal]
        break
      }
      case 'Color Lit Per Particle': {
        const lo=vec(a,'color1',white),hi=vec(a,'color2',white),t=Math.random()
        const lower=vec(a,'tint_clamp_min',zero()),upper=vec(a,'tint_clamp_max',white)
        const mode=num(a,'tint_blend_mode'),gain=num(a,'light_amplification_amount',1)
        p.color=vector(i=>{
          const base=mix(lo[i],hi[i],t)/255,light=clamp(cp.tint[i]*gain,lower[i]/255,upper[i]/255)
          const lit=mode===1?light:mode===2?base+light:base*light
          return clamp(mix(base,lit,num(a,'light_bias',1)))
        })
        break
      }
      case 'Position Along Path Sequential':
      case 'Position Along Path Random': {
        const start=this.activePoints[clamp(num(a,'start_control_point_number'),0,7)]
        const end=this.activePoints[clamp(num(a,'end_control_point_number',1),0,7)]
        const segments=Math.max(1,Math.floor(num(a,'particles_to_map_from_start_to_end',10))-1)
        let t = Math.random()
        if (node.functionName==='Position Along Path Sequential') t=flag(a,'restart_behavior_(0_=_bounce,_1_=_loop_)')
          ? (serial%(segments+1))/segments : 1-Math.abs(1-(serial%(2*segments))/segments)
        const mode=num(a,'bulge_control_0=random_1=orientation_of_start_pnt_2=orientation_of_end_point')
        const dir=mode===1 ? start.basis[2] : mode===2 ? end.basis[2] : direction()
        const spread=direction(),r=Math.cbrt(Math.random())*num(a,'maximum_distance')
        p.position=vector(i=>{
          const mid=mix(start.position[i],end.position[i],num(a,'mid_point_position',0.5))+dir[i]*num(a,'bulge')
          return mix(mix(start.position[i],mid,t),mix(mid,end.position[i],t),t)+spread[i]*r
        })
        break
      }
      case 'Position Within Sphere Random': {
        const d = direction(), bias = vec(a,'distance_bias',one)
        let center=cp
        if (flag(a,'randomly_distribute_to_highest_supplied_control_point')) {
          const grow=num(a,'randomly_distribution_growth_time'),first=this.cpIndex(a)
          const high=first+Math.floor(Math.max(0,this.usedControlPoints()-1-first)*(grow>0?clamp(p.creationTime/grow):1))
          center=this.activePoints[Math.floor(random(first,high+1))]
        }
        const scale=this.activePoints[num(a,'scale_cp_(distance/speed/local_speed)',-1)]?.position??one
        const lo = num(a,'distance_min'), hi = num(a,'distance_max',16)
        const abs=vec(a,'distance_bias_absolute_value',[0,0,0])
        const biased=vector(i=>(abs[i]?Math.abs(d[i]):d[i])*bias[i])
        const offset=flag(a,'bias_in_local_system') ? local(biased,center) : biased
        const radius = Math.cbrt(random(lo**3,hi**3)), speed = range('speed_min','speed_max',0,0,num(a,'speed_random_exponent',1))
        const v = local(between('speed_in_local_coordinate_system_min','speed_in_local_coordinate_system_max'),center)
        const radial=unit(offset)
        for (const i of axes) { p.position[i]=center.position[i]+offset[i]*radius*scale[0]; p.velocity[i]+=radial[i]*speed*scale[1]+v[i]*scale[2] }
        break
      }
      case 'Position Within Box Random': {
        const sample=between('min','max'), offset=flag(a,'use_local_space') ? local(sample,cp) : sample
        p.position = vector(i=>cp.position[i]+offset[i]); break
      }
      case 'Position Along Ring': {
        const angle = !flag(a,'even_distribution') ? random(0,tau) : batch>1 ? tau*index/batch : serial*2.39996323
        const r = num(a,'initial_radius',32)+random(-0.5,0.5)*num(a,'thickness')
        const offset = local([r*Math.cos(angle),r*Math.sin(angle),0],cp)
        p.position = vector(i=>cp.position[i]+offset[i]); break
      }
      case 'Lifetime Random': p.lifetime=range('lifetime_min','lifetime_max',1,1,num(a,'lifetime_random_exponent',1)); break
      case 'Radius Random': p.radius=range('radius_min','radius_max',1,1,num(a,'radius_random_exponent',1)); break
      case 'Color Random': {
        const lo = vec(a,'color1',white), hi = vec(a,'color2',white), t = Math.random(), tint = num(a,'tint_perc')
        p.color=vector(i=>mix(lo[i],hi[i],t)/255*mix(1,cp.tint[i],tint)); break
      }
      case 'Alpha Random': p.alpha=range('alpha_min','alpha_max',255,255,num(a,'alpha_random_exponent',1))/255; break
      case 'Rotation Random':
        p.rotation=num(a,'rotation_initial')+range('rotation_offset_min','rotation_offset_max',0,360,num(a,'rotation_random_exponent',1))*
          (flag(a,'randomly_flip_direction') && Math.random()<0.5?-1:1)
        break
      case 'Rotation Speed Random':
        p.rotationSpeed=(num(a,'rotation_speed_constant')+range('rotation_speed_random_min','rotation_speed_random_max',0,0))
          *(flag(a,'rotation_random_flip') && Math.random()<0.5 ? -1 : 1); break
      case 'Velocity Random': {
        const v = local(between('velocity_min','velocity_max'),cp)
        for (const i of axes) p.velocity[i]+=v[i]
        break
      }
      case 'Velocity Noise': {
        const lo=vec(a,'output_min',[0,0,0]), hi=vec(a,'output_max',one)
        const off=vec(a,'spatial_coordinate_offset',[0,0,0])
        const x=(p.position[0]+off[0]+(p.position[1]+off[1])*1.73+(p.position[2]+off[2])*2.37)*num(a,'noise_coordinate_scale',0.1)+(this.elapsed+num(a,'time_coordinate_offset'))*num(a,'noise_scale',1)
        const abs=vec(a,'absolute_value',[0,0,0]),invert=vec(a,'invert_abs_value',[0,0,0])
        const sample=vector(i=>{
          let v=noise(x,i*839)
          if (abs[i]) v=Math.abs(2*v-1)
          return mix(lo[i],hi[i],invert[i]?1-v:v)
        })
        const v=flag(a,'apply_velocity_in_local_space_(0/1)')?local(sample,cp):sample
        for (const i of axes) p.velocity[i]+=v[i]
        break
      }
      case 'Sequence Random':
      case 'Sequence Two Random': {
        const min=Math.trunc(num(a,'sequence_min')),count=Math.max(1,Math.trunc(num(a,'sequence_max'))-min+1)
        let offset=Math.floor(Math.random()*count)
        if (flag(a,'linear')) offset=serial%count
        if (flag(a,'shuffle')) {
          // A shuffled rotation in each cycle visits every sequence once.
          offset=(serial%count+Math.floor(hash(Math.floor(serial/count)+413)*count))%count
        }
        if (node.functionName==='Sequence Two Random') p.sequence2=min+offset
        else p.sequence=min+offset
        break
      }
      case 'Trail Length Random': p.trailLength=range('length_min','length_max',0.1,0.1,num(a,'length_random_exponent',1)); break
    }
  }
  private controlInput(a:Attributes) {
    const cp=this.activePoints[clamp(num(a,'input_control_point_number'),0,7)]
    return cp.position[clamp(num(a,'input_field_0-2_x/y/z'),0,2)]
  }
  private evolve(inst: ParticleInstance, p: Particle, dt: number) {
    p.age += dt
    const life = clamp(p.age/Math.max(1e-8,p.lifetime))
    const t = this.elapsed-inst.startsAt
    for (const op of inst.stages.operators) {
      const a = op.params
      const weight = strength(op,t,inst.endCap || this.stopped)
      if (!weight) continue
      const h = dt*weight
      switch (op.functionName) {
        case 'Cull when crossing plane': {
          const cp=this.activePoints[num(a,'control_point_for_point_on_plane')] ?? this.activePoints[0]
          const n=vec(a,'plane_normal',[0,0,1])
          if (Math.hypot(...n) && dot(vector(i=>p.position[i]-cp.position[i]),unit(n)) < num(a,'cull_plane_offset')) return false
          break
        }
        case 'Cull when crossing sphere': {
          const cp=this.activePoints[num(a,'control_point')] ?? this.activePoints[0]
          const off=vec(a,'control_point_offset',zero())
          const dist=Math.hypot(...vector(i=>p.position[i]-cp.position[i]-off[i]))
          const radius=Math.max(0,num(a,'cull_distance',64))
          if (flag(a,'cull_inside_instead_of_outside') ? dist<radius : dist>radius) return false
          break
        }
        case 'Movement Lock to Bone': {
          const cp=this.activePoints[this.cpIndex(a)]
          if (p.boneAnchor?.node!==op.id) {
            const rel=vector(i=>p.position[i]-cp.position[i])
            p.boneAnchor={node:op.id,local:vector(i=>dot(rel,cp.basis[i])),previous:[...p.position]}
          }
          const anchor=p.boneAnchor, offset=local(anchor.local,cp), cur=vector(i=>cp.position[i]+offset[i])
          const follow=weight*(1-ramp(num(a,'lifetime_fade_start',0.5),num(a,'lifetime_fade_end',1),life))
          for (const i of axes) p.position[i]+=(cur[i]-anchor.previous[i])*follow
          anchor.previous=cur
          break
        }
        case 'Movement Basic':
          if (!this.move(inst,p,a,h)) return false
          break
        case 'Remap Distance to Control Point to Scalar': {
          const cp=this.activePoints[clamp(num(a,'control_point'),0,7)]
          let distance=Math.hypot(...vector(i=>p.position[i]-cp.position[i]))
          const min=num(a,'distance_minimum'),max=num(a,'distance_maximum',64)
          if (flag(a,'only_active_within_specified_distance') && (distance<min || distance>max)) break
          const length=num(a,'maximum_trace_length',-1)
          if (flag(a,'ensure_line_of_sight') && (length<0 || distance<=length) && p.position[2]*cp.position[2]<0)
            distance*=num(a,'los_failure_scalar')
          mapped(p,a,ramp(min,max,distance),weight)
          break
        }
        case 'Noise Vector': {
          const target=vectorField(p,num(a,'output_field',6))
          if (!target) break
          const freq=num(a,'noise_coordinate_scale',0.1)
          const x=(p.position[0]+1.73*p.position[1]+2.37*p.position[2])*freq
          const lo=vec(a,'output_minimum',zero()),hi=vec(a,'output_maximum',one)
          for(const i of axes) target[i]=mix(target[i],mix(lo[i],hi[i],noise(x,i*379)),weight)
          break
        }
        case 'Cull Random': {
          const chance=num(a,'cull_percentage',0.5),lo=num(a,'cull_start_time'),hi=num(a,'cull_end_time',1)
          const at=mix(lo,hi,hash(p.id+971)**Math.max(0.001,num(a,'cull_time_exponent',1)))
          if(hash(p.id+179)<chance && life>=at) return false
          break
        }
        case 'Remap Dot Product to Scalar': {
          const from=this.activePoints[clamp(num(a,'first_input_control_point'),0,7)]
          const to=this.activePoints[clamp(num(a,'second_input_control_point',1),0,7)].basis[0]
          const first=flag(a,'use_particle_velocity_for_first_input')?unit(p.velocity):from.basis[0]
          mapped(p,a,first[0]*to[0]+first[1]*to[1]+first[2]*to[2],weight)
          break
        }
        case 'Remap Speed to Scalar': mapped(p,a,Math.hypot(...p.velocity),weight); break
        case 'Remap Control Point to Scalar': mapped(p,a,this.controlInput(a),weight); break
        case 'Remap Scalar': {
          const input=scalarKey(num(a,'input_field',8))
          if (input) mapped(p,a,p[input],weight)
          break
        }
        case 'Clamp Scalar':
        case 'Lerp Initial Scalar':
        case 'Lerp EndCap Scalar': {
          const key=scalarKey(num(a,'output_field',3))
          if (!key || key==='id') break
          let target:number
          if (op.functionName==='Clamp Scalar') target=clamp(p[key],num(a,'output_minimum'),num(a,'output_maximum',1))
          else if (op.functionName==='Lerp Initial Scalar') {
            const f=ramp(num(a,'start_time'),num(a,'end_time',1),life)
            target=mix(p.initial?.[key]??p[key],num(a,'value_to_lerp_to',1),f)
          } else {
            const since=inst.endCap ? inst.startsAt : this.stopTime
            if (since===undefined) break
            p.endCapValues??={}
            const initial=p.endCapValues[key]??=p[key]
            target=mix(initial,num(a,'value_to_lerp_to',1),ramp(0,num(a,'lerp_time',1),this.elapsed-since))
          }
          p[key]=mix(p[key],target,weight)
          break
        }
        case 'Movement Rotate Particle Around Axis': {
          const cp=this.activePoints[clamp(num(a,'local_space_control_point'),0,7)]
          const axis=vec(a,'rotation_axis',[0,0,1])
          const dir=unit(flag(a,'use_local_space')?local(axis,cp):axis),angle=num(a,'rotation_rate')*h*Math.PI/180
          const v=rotate(vector(i=>p.position[i]-cp.position[i]),dir,angle)
          p.position=vector(i=>cp.position[i]+v[i])
          p.velocity=rotate(p.velocity,dir,angle)
          break
        }
        case 'Movement Dampen Relative to Control Point': {
          const cpIndex=this.cpIndex(a), cp=this.activePoints[cpIndex]
          const distance=Math.hypot(...vector(i=>p.position[i]-cp.position[i]))
          const proximity=1-ramp(0,num(a,'falloff_range',100),distance)
          const f=1-Math.exp(-Math.max(0,num(a,'dampen_scale',1))*proximity*h*60)
          for (const i of axes) p.velocity[i]=mix(p.velocity[i],this.activeDelta[cpIndex][i]/this.deltaTime,f)
          break
        }
        case 'Alpha Fade In Simple':
        case 'Alpha Fade Out Simple': {
          const inward=op.functionName==='Alpha Fade In Simple'
          const window=num(a,inward?'proportional_fade_in_time':'proportional_fade_out_time',0.25)
          if (inward ? p.age-dt<=window*p.lifetime : life>=1-window) {
            const amount=window>0?clamp((inward?life:1-life)/window):Number(inward)
            p.alpha=mix(p.alpha,p.baseAlpha*amount,weight)
          }
          break
        }
        case 'Lifespan Minimum Alpha Decay': if (p.alpha<num(a,'minimum_alpha')) return false; break
        case 'Lifespan Minimum Radius Decay': if (p.radius<num(a,'minimum_radius')) return false; break
        case 'Lifespan Minimum Velocity Decay': if (Math.hypot(...p.velocity)<num(a,'minimum_velocity')) return false; break
        case 'Color Light from Control Point': {
          const lighting=zero()
          for (let light=1; light<=4; light++) {
            const k='light_'+light+'_'
            const color=vec(a,k+'color',[0,0,0,255])
            if (!(color[0] || color[1] || color[2])) continue
            const source=this.activePoints[clamp(num(a,k+'control_point'),0,7)]
            const off=vec(a,k+'control_point_offset',[0,0,0]), delta=vector(i=>p.position[i]-source.position[i]-off[i])
            const distance=Math.hypot(...delta), half=num(a,k+'50%_distance',64), end=num(a,k+'0%_distance',128)
            let strength=distance<half ? 1-0.5*ramp(0,half,distance) : 0.5*(1-ramp(half,end,distance))
            if (num(a,k+'type_0=point_1=spot') && distance>0) {
              const dir=unit(vec(a,k+'direction',[0,0,-1]))
              const cosine=clamp((dir[0]*delta[0]+dir[1]*delta[1]+dir[2]*delta[2])/distance,-1,1)
              strength*=1-ramp(num(a,k+'spot_inner_cone',30),num(a,k+'spot_outer_cone',45),Math.acos(cosine)*180/Math.PI)
            }
            for (const i of axes) lighting[i]+=color[i]/255*strength*(flag(a,k+'dynamic_light')?source.tint[i]:1)
          }
          for (const i of axes) {
            const low=flag(a,'clamp_minimum_light_value_to_initial_color')?p.baseColor[i]:0
            const high=flag(a,'clamp_maximum_light_value_to_initial_color')?p.baseColor[i]:1
            p.color[i]=mix(p.color[i],clamp(p.baseColor[i]*lighting[i],low,high),weight)
          }
          break
        }
        case 'Oscillate Vector': {
          const target=vectorField(p,num(a,'oscillation_field',6))
          if (!target) break
          const phase=flag(a,'proportional_0/1',true)?life:p.age
          const time=flag(a,'start/end_proportional',true)?life:p.age
          const begin=mix(num(a,'start_time_min'),num(a,'start_time_max'),hash(p.id+51))
          const end=mix(num(a,'end_time_min',1),num(a,'end_time_max',1),hash(p.id+59))
          if (time<begin || time>end) break
          const amp0=vec(a,'oscillation_rate_min',one), amp1=vec(a,'oscillation_rate_max',one)
          const freq0=vec(a,'oscillation_frequency_min',one),freq1=vec(a,'oscillation_frequency_max',one)
          for (const i of axes) {
            const freq=mix(freq0[i],freq1[i],hash(p.id+i+601)), amp=mix(amp0[i],amp1[i],hash(p.id+i+811))
            target[i]+=amp*h*Math.sin(Math.PI*(phase*freq*num(a,'oscillation_multiplier',2)+num(a,'oscillation_start_phase',0.5)))
            if (target===p.color) target[i]=clamp(target[i])
          }
          break
        }
        case 'Alpha Fade and Decay for Tracers':
        case 'Alpha Fade and Decay': {
          if (p.age >= p.lifetime-1e-10) return false
          const fadeIn = ramp(num(a,'start_fade_in_time'),num(a,'end_fade_in_time',0.2),life)
          const fadeOut = ramp(num(a,'start_fade_out_time',0.5),num(a,'end_fade_out_time',1),life)
          const opacity = mix(mix(num(a,'start_alpha'),1,fadeIn),num(a,'end_alpha'),fadeOut)
          p.alpha=mix(p.alpha,p.baseAlpha*opacity,weight)
          break
        }
        case 'Alpha Fade In Random':
        case 'Alpha Fade Out Random': {
          const inward = op.functionName === 'Alpha Fade In Random'
          const prefix = inward ? 'fade_in_time_' : 'fade_out_time_'
          const frac = mix(num(a,prefix+'min',0.2),num(a,prefix+'max',0.2),
            hash(p.id + (inward?71:123)) ** Math.max(0.001,num(a,prefix+'exponent',1)))
          const duration=frac*(flag(a,'proportional_0/1',true)?p.lifetime:1)
          if (inward ? p.age-dt<=duration : p.age>=p.lifetime-duration) {
            let fade = duration>0 ? clamp((inward?p.age:p.lifetime-p.age)/duration) : Number(inward)
            if (!inward) {
              if (flag(a,'ease_in_and_out')) fade=smooth(fade)
              fade **= Math.log(clamp(num(a,'fade_bias',0.5),0.001,0.999))/Math.log(0.5)
            }
            p.alpha=mix(p.alpha,p.baseAlpha*fade,weight)
          }
          break
        }
        case 'Lifespan Decay': if (p.age >= p.lifetime-1e-10) return false; break
        case 'Radius Scale': {
          let f = ramp(num(a,'start_time'),num(a,'end_time',1),life)
          if (flag(a,'ease_in_and_out')) f=smooth(f)
          const bias = clamp(num(a,'scale_bias',0.5),0.001,0.999)
          p.radius=mix(p.radius,p.baseRadius*mix(num(a,'radius_start_scale',1),num(a,'radius_end_scale',1),
            f**(Math.log(bias)/Math.log(0.5))),weight)
          break
        }
        case 'Color Fade': {
          const color = vec(a,'color_fade',white)
          let f = ramp(num(a,'fade_start_time'),num(a,'fade_end_time',1),life)
          if (flag(a,'ease_in_and_out')) f = smooth(f)
          for (const i of axes) p.color[i]=mix(p.color[i],mix(p.baseColor[i],color[i]/255,f),weight)
          break
        }
        case 'Rotation Basic': p.rotation+=p.rotationSpeed*h; break
        case 'Rotation Spin Roll': {
          const speed = num(a,'spin_rate_degrees',90), min = Math.abs(num(a,'spin_rate_min'))
          const stop=num(a,'spin_stop_time')
          p.rotation+=Math.sign(speed)*Math.max(min,Math.abs(speed)*(stop>0?1-ramp(0,stop,life):1))*h
          break
        }
        case 'Oscillate Scalar': {
          const key=scalarKey(num(a,'oscillation_field',3))
          if (!key) break
          const rate=mix(num(a,'oscillation_rate_min',1),num(a,'oscillation_rate_max',1),hash(p.id+19))
          const freq=mix(num(a,'oscillation_frequency_min',1),num(a,'oscillation_frequency_max',1),hash(p.id+431))
          const phase=flag(a,'proportional_op',true) ? life : p.age
          const clock=flag(a,'start/end_proportional',true)?life:p.age
          const begin=mix(num(a,'start_time_min'),num(a,'start_time_max'),hash(p.id+51))
          const finish=mix(num(a,'end_time_min',1),num(a,'end_time_max',1),hash(p.id+59))
          if (clock>=begin && clock<=finish)
            p[key]+=Math.sin(Math.PI*(phase*freq*num(a,'oscillation_multiplier',2)+num(a,'oscillation_start_phase',0.5)))*rate*h
          break
        }
        case 'Noise': {
          const key=scalarKey(num(a,'output_field',3))
          if (!key) break
          const v=mix(num(a,'output_minimum'),num(a,'output_maximum',1),noise(t*num(a,'noise_scale',1),p.id*71))
          p[key]=flag(a,'additive') ? p[key]+v*h : mix(p[key],v,weight)
          break
        }
        case 'Movement Lock to Control Point': {
          const d=this.activeDelta[this.cpIndex(a)]
          const begin=mix(num(a,'start_fadeout_min'),num(a,'start_fadeout_max'),hash(p.id+37)**num(a,'start_fadeout_exponent',1))
          const end=mix(num(a,'end_fadeout_min',1),num(a,'end_fadeout_max',1),hash(p.id+39)**num(a,'end_fadeout_exponent',1))
          const range=num(a,'distance_fade_range'),cp=this.activePoints[this.cpIndex(a)]
          const spatial=range>0?1-clamp(Math.hypot(...vector(i=>p.position[i]-cp.position[i]))/range):1
          const factor=(1-ramp(begin,end,life))*weight*spatial
          if (p.age<=dt) break
          const prev=inst.previousBases?.[this.cpIndex(a)]
          if (flag(a,'lock_rotation') && prev) {
            const delta=vector(i=>p.position[i]-cp.position[i]+d[i])
            const rel=vector(i=>delta[0]*prev[i][0]+delta[1]*prev[i][1]+delta[2]*prev[i][2])
            const rotated=local(rel,cp)
            for (const i of axes) p.position[i]+=factor*(rotated[i]-delta[i]+d[i])
          } else for (const i of axes) p.position[i]+=factor*d[i]
          break
        }
        case 'Sequence': p.sequenceFrame=p.age*num(a,'sequence_rate',1); break
      }
    }
    p.alpha=clamp(p.alpha)
    return true
  }
  private move(inst: ParticleInstance, p: Particle, a: Attributes, dt: number) {
    const g = vec(a,'gravity',[0,0,0]), acc: Vec3=[g[0],g[1],g[2]]
    for (const force of inst.stages.forces) {
      const f=force.params, weight=strength(force,this.elapsed-inst.startsAt,inst.endCap || this.stopped)
      if (weight<=0) continue
      switch (force.functionName) {
        case 'Random Force': {
          const lo=vec(f,'min_force',[0,0,0]), hi=vec(f,'max_force',[0,0,0])
          for (const i of axes) acc[i]+=random(lo[i],hi[i])*weight
          break
        }
        case 'Pull Towards Control Point': {
          const cp=this.activePoints[this.cpIndex(f)]
          const d=vector(i=>cp.position[i]-p.position[i]), length=Math.hypot(...d)
          if (!length) break
          const strength=weight*num(f,'amount_of_force',10)/Math.max(1,length)**num(f,'falloff_power')
          for (const i of axes) acc[i]+=strength*d[i]/length
          break
        }
        case 'Twist Around Axis': {
          const cp=this.activePoints[this.cpIndex(f)]
          const axis=vec(f,'twist_axis',[0,0,1])
          const [x,y,z]=unit(flag(f,'object_local_space')?local(axis,cp):axis)
          const [dx,dy,dz]=vector(i=>p.position[i]-cp.position[i])
          const tangent=[y*dz-z*dy,z*dx-x*dz,x*dy-y*dx], length=Math.hypot(...tangent)
          if (length) for (const i of axes) acc[i]+=weight*num(f,'amount_of_force',10)*tangent[i]/length
          break
        }
      }
    }
    const damp=Math.exp(-Math.max(0,num(a,'drag'))*dt)
    for (const i of axes) {
      p.velocity[i]=(p.velocity[i]+acc[i]*dt)*damp
      p.position[i]+=p.velocity[i]*dt
    }
    // Revisit interacting constraints only when a previous pass actually projected a point.
    const passes=Math.max(0,Math.trunc(num(a,'max_constraint_passes',2)))
    for (let pass=0; pass<passes; pass++) {
      let changed=false
      for (const c of inst.stages.constraints) {
        if (strength(c,this.elapsed-inst.startsAt,inst.endCap || this.stopped)<=0) continue
        const f=c.params
        if (c.functionName === 'Prevent passing through a plane') {
          const cp=this.activePoints[this.cpIndex(f)]
          const axis=vec(f,'plane_normal',[0,0,1])
          if (!Math.hypot(...axis)) continue
          const n=unit(flag(f,'global_normal') ? axis : local(axis,cp))
          const point=vec(f,'plane_point',zero()),off=flag(f,'global_origin') ? point : local(point,cp)
          const signed=dot(vector(i=>p.position[i]-off[i]-(flag(f,'global_origin') ? 0 : cp.position[i])),n)
          if (signed>=0) continue
          const speed=Math.min(0,dot(p.velocity,n))
          for (const i of axes) { p.position[i]-=signed*n[i]; p.velocity[i]-=speed*n[i] }
          changed=true
        } else if (c.functionName === 'Prevent passing through static world') {
          const floor=num(f,'plane_z')+p.radius*num(f,'radius_scale',1)
          if (p.position[2]>=floor) continue
          if (flag(f,'kill_particle')) return false
          p.position[2]=floor
          if (p.velocity[2]<0) {
            p.velocity[2]*=-Math.max(0,num(f,'bounce_amount',0.5))
            const slide=clamp(num(f,'slide_amount',1))
            p.velocity[0]*=slide; p.velocity[1]*=slide
          }
          changed=true
        } else if (c.functionName==='Constrain distance to path between two control points') {
          const start=this.activePoints[clamp(num(f,'start_control_point_number'),0,7)]
          const end=this.activePoints[clamp(num(f,'end_control_point_number',1),0,7)]
          const progress=ramp(0,num(f,'travel_time',1),p.age)
          const mode=num(f,'bulge_control_0=random_1=orientation_of_start_pnt_2=orientation_of_end_point')
          const dir=mode===1?start.basis[2]:mode===2?end.basis[2]:unit(vector(i=>2*hash(p.id*3+i+31)-1))
          const center=vector(i=>{
            const mid=mix(start.position[i],end.position[i],num(f,'mid_point_position',0.5))+dir[i]*num(f,'random_bulge')
            return mix(mix(start.position[i],mid,progress),mix(mid,end.position[i],progress),progress)
          })
          const from=num(f,'maximum_distance'),middle=num(f,'maximum_distance_middle',-1),to=num(f,'maximum_distance_end',-1)
          const max=progress<0.5 ? mix(from,middle<0?from:middle,2*progress)
            : mix(middle<0?from:middle,to<0?from:to,progress*2-1)
          const d=vector(i=>p.position[i]-center[i]),distance=Math.hypot(...d)
          const min=num(f,'minimum_distance'),limit=clamp(distance,min,Math.max(min,max))
          if (Math.abs(limit-distance)>1e-7) {
            const n=unit(d)
            p.position=vector(i=>center[i]+n[i]*limit)
            changed=true
          }
        } else if (c.functionName === 'Constrain distance to control point') {
          const cp=this.activePoints[this.cpIndex(f)]
          const offset=vec(f,'offset_of_center',[0,0,0])
          const center=flag(f,'global_center_point')?offset:vector(i=>cp.position[i]+offset[i])
          const d=vector(i=>p.position[i]-center[i]), distance=Math.hypot(...d)
          const lo=Math.max(0,num(f,'minimum_distance')), hi=Math.max(lo,num(f,'maximum_distance',100))
          const boundary=clamp(distance,lo,hi)
          if (Math.abs(boundary-distance)<1e-7) continue
          const n=unit(d), radial=p.velocity[0]*n[0]+p.velocity[1]*n[1]+p.velocity[2]*n[2]
          for (const i of axes) {
            p.position[i]=center[i]+n[i]*boundary
            if ((distance-boundary)*radial>0) p.velocity[i]-=radial*n[i]
          }
          changed=true
        }
      }
      if (!changed) break
    }
    return true
  }
}
