import { createOperatorNode, getNativeFunctionName, getNativeParamKey, getOperatorSpec } from './sourceParticleCatalog'
import { dmxToPcfDocument, pcfDocumentToDmx } from '../formats/pcfAdapter'
import type { ParticleOperatorNode, ParticleSystemDef, PcfDocument } from '../types/pcf'

type Setting = number | number[] | boolean | string
function op(name: string, settings: Record<string, Setting> = {}) {
  const node = createOperatorNode(name)
  for (const [key, value] of Object.entries(settings)) {
    if (!node.params[key]) throw Error('预设引用未登记的参数 ' + name + '.' + key)
    node.params[key].value = value
  }
  // DMX stores these fields as IEEE single precision, including untouched defaults.
  for (const attr of Object.values(node.params)) {
    if (attr.type === 'float') attr.value = Math.fround(attr.value)
    if (attr.type === 'vector3') attr.value = attr.value.map(Math.fround)
  }
  for (const [key, attr] of Object.entries(node.params)) {
    const native = getNativeParamKey(name, key)
    if (native !== key) {
      node.params[native] = attr
      delete node.params[key]
    }
  }
  node.name = node.functionName = getNativeFunctionName(name)
  return node
}

function system(name: string, material: string, capacity: number, nodes: ParticleOperatorNode[]): ParticleSystemDef {
  const def: ParticleSystemDef = {
    id: crypto.randomUUID(), name, properties: {
      material: {type:'string',value:material}, max_particles: {type:'int',value:capacity},
      bounding_box_min: {type:'vector3',value:[-128,-128,-16]},
      bounding_box_max: {type:'vector3',value:[128,128,192]},
    }, extraAttributes:{}, emitters:[], initializers:[], operators:[], forces:[], constraints:[], renderers:[], children:[],
  }
  for (const node of nodes) def[getOperatorSpec(node.functionName).pipeline].push(node)
  return def
}

function preset(root: ParticleSystemDef, ...children: [ParticleSystemDef, number][]): PcfDocument {
  for (const [child, delay] of children) root.children.push({
    name:child.name, id:crypto.randomUUID(), functionName:child.name, enabled:true, params:{},
    childRef:child.id, delay:Math.fround(delay), m_bDisableChild:false, m_bEndCap:false,
  })
  return dmxToPcfDocument(pcfDocumentToDmx({systems:[root,...children.map(([s])=>s)],
    source:{encodingVersion:2,formatVersion:1,elements:[]}}))
}

const stream = (rate: number) => op('emit_continuously',{emission_rate:rate})
const burst = (count: number) => op('emit_instantaneously',{num_to_emit:count,num_to_emit_minimum:count})
const life = (min: number,max: number) => op('Lifetime Random',{lifetime_min:min,lifetime_max:max})
const size = (min: number,max: number) => op('Radius Random',{radius_min:min,radius_max:max})
const tint = (a:number[], b:number[]) => op('Color Random',{color1:[...a,255],color2:[...b,255]})
const sphere = (radius:number, speedMin=0, speedMax=0) => op('Position Within Sphere Random',{
  distance_max:radius,speed_min:speedMin,speed_max:speedMax,
})
const ring = (radius:number, thickness:number) => op('Position Along Ring',{initial_radius:radius,thickness})
const velocity = (min:number[],max:number[]) => op('Velocity Random',{velocity_min:min,velocity_max:max})
const move = (z:number,drag=0) => op('Movement Basic',{gravity:[0,0,z],drag,max_constraint_passes:2})
const fade = (fadeIn:number,fadeOut:number) => op('Alpha Fade and Decay',{
  start_fade_in_time:0,end_fade_in_time:fadeIn,start_fade_out_time:fadeOut,end_fade_out_time:1,start_alpha:0,end_alpha:0,
})
const grow = (start:number,end:number) => op('Radius Scale',{start_time:0,end_time:1,radius_start_scale:start,radius_end_scale:end})
const cool = (rgb:number[]) => op('Color Fade',{color_fade:[...rgb,255],fade_start_time:0.25,fade_end_time:1,ease_in_and_out:true})
const spin = () => [op('Rotation Random',{rotation_offset_max:360}),op('Rotation Speed Random',{
  rotation_speed_random_min:20,rotation_speed_random_max:70,rotation_random_flip:true}),op('Rotation Basic')]
const sprite = (additive:boolean) => op('render_animated_sprites',{blend_mode:Number(additive)})
const rebound = (bounce:number,slide:number) => op('Prevent passing through static world',{
  plane_z:0,bounce_amount:bounce,slide_amount:slide,radius_scale:0.4,
})

function campfire() {
  const flame = system('campfire_blaze','sprites/flamelet1',180,[
    stream(78),sphere(9),velocity([-5,-5,25],[5,5,45]),life(0.5,1.3),size(4,9),
    tint([255,164,52],[255,228,122]),...spin(),move(18),grow(1.1,0.18),cool([220,43,8]),fade(0.09,0.55),sprite(true),
  ])
  const ember = system('campfire_embers','effects/spark',80,[
    stream(16),sphere(7),velocity([-13,-13,38],[13,13,78]),size(0.4,1.4),life(0.8,2.2),
    tint([255,103,17],[255,238,131]),move(-18),fade(0.025,0.45),sprite(true),
  ])
  const smoke = system('campfire_smoke','particle/particle_smokegrenade',96,[
    stream(19),sphere(5),velocity([-3,-3,21],[7,6,34]),life(1.6,3),size(4,8),
    tint([78,70,67],[124,109,98]),...spin(),move(6),grow(0.65,2.8),fade(0.23,0.38),sprite(false),
  ])
  return preset(flame,[ember,0.125],[smoke,0.25])
}
function combine() {
  const core = system('combine_energy_core','sprites/light_glow02_add',70,[
    stream(31),sphere(3),size(6,10),life(0.35,0.85),tint([85,178,255],[205,246,255]),
    grow(0.6,1.35),fade(0.12,0.45),sprite(true),
  ])
  const arcs = system('combine_vortex','effects/blueflare1',160,[
    stream(66),ring(20,3),life(0.65,1.7),size(0.65,2),tint([60,98,255],[141,249,255]),
    op('Twist Around Axis',{amount_of_force:160,twist_axis:[0,0,1]}),
    op('Pull Towards Control Point',{amount_of_force:110,falloff_power:0}),
    op('Trail Length Random',{length_min:0.08,length_max:0.18}),move(4),fade(0.08,0.6),
    op('render_sprite_trail',{min_length:2,max_length:16}),
  ])
  return preset(core,[arcs,0])
}
function explosion() {
  const shards = system('explosion_burst','effects/spark',160,[
    burst(110),sphere(5,40,135),velocity([-10,-10,28],[10,10,92]),life(0.55,2.3),size(0.8,2.3),
    tint([255,110,33],[255,244,175]),move(-185),rebound(0.52,0.78),fade(0.015,0.5),sprite(true),
  ])
  const shock = system('explosion_shockwave','sprites/physring1',4,[
    burst(1),life(0.42,0.42),size(9,9),tint([255,197,100],[255,197,100]),grow(0.5,8),fade(0.04,0.2),sprite(true),
  ])
  const dust = system('explosion_dust','particle/particle_smokegrenade',48,[
    burst(34),sphere(8,5,35),velocity([-2,-2,16],[2,2,30]),size(5,13),life(1.1,2.5),
    tint([105,82,66],[166,143,111]),...spin(),move(5,0.35),grow(0.6,2),fade(0.14,0.45),sprite(false),
  ])
  return preset(shards,[shock,0],[dust,0.0625])
}
function healing() {
  return preset(system('healing_aura','sprites/light_glow02_add',180,[
    stream(58),ring(26,3),velocity([-1,-1,10],[1,1,22]),life(1.1,2.3),size(1,3),
    tint([65,235,146],[183,255,221]),move(1.5),grow(0.8,1.25),fade(0.25,0.62),sprite(true),
  ]))
}
function fountain() {
  return preset(system('fountain_spray','effects/splash1',320,[
    stream(110),sphere(2),velocity([-25,-25,82],[25,25,111]),life(1.5,2.7),size(0.75,1.9),
    tint([78,169,226],[206,245,255]),move(-108),rebound(0.45,0.83),fade(0.025,0.8),sprite(false),
  ]))
}
function magic() {
  return preset(system('magic_trail','particle/sparkles',180,[
    stream(90),sphere(2,2,7),velocity([-4,-4,2],[4,4,14]),life(0.5,1.5),size(1,2.5),
    tint([143,96,255],[255,208,250]),op('Trail Length Random',{length_min:0.1,length_max:0.35}),
    move(8),grow(1,0.12),fade(0.05,0.45),op('render_sprite_trail',{min_length:3,max_length:14}),
  ]))
}

export const PRESETS = [
  {id:'campfire_blaze',label:'篝火火焰与火星',create:campfire},
  {id:'combine_energy_core',label:'组合球能量核心',create:combine},
  {id:'explosion_burst',label:'爆炸冲击波与碎屑',create:explosion},
  {id:'healing_aura',label:'治愈能量光环',create:healing},
  {id:'fountain_spray',label:'喷泉水花',create:fountain},
  {id:'magic_trail',label:'星尘拖尾',create:magic},
] as const
export type PresetId = typeof PRESETS[number]['id']
export function createPreset(id: PresetId): PcfDocument {
  const entry = PRESETS.find(p => p.id === id)
  if (!entry) throw Error('未知粒子预设 ' + id)
  return entry.create()
}
