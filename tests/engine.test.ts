import { describe, expect, it, vi } from 'vitest'
import { createPreset, PRESETS } from '../src/data/presets'
import { createOperatorNode, getOperatorSpec, getParamSpec, OPERATOR_SPECS,
  PIPELINE_META, SYSTEM_PROPERTY_SPECS } from '../src/data/sourceParticleCatalog'
import { decodeDmxBinary, encodeDmxBinary } from '../src/formats/dmxBinary'
import { dmxToPcfDocument, pcfDocumentToDmx } from '../src/formats/pcfAdapter'
import { ParticleSimulator } from '../src/engine/ParticleSimulator'
import { TextureManager, matchTextureKind, proceduralTextureNames } from '../src/engine/textureManager'
import { pipelineNames, type ParticleSystemDef, type PcfDocument } from '../src/types/pcf'

const han = /[\u3400-\u9fff]/
describe('参数百科与预设', () => {
  it('covers each stage, all system properties, and all 38 supported functions', () => {
    expect(Object.keys(PIPELINE_META).sort()).toEqual([...pipelineNames].sort())
    expect(SYSTEM_PROPERTY_SPECS.length).toBeGreaterThanOrEqual(18)
    expect(new Set(OPERATOR_SPECS.map(s=>s.functionName)).size).toBe(38)
    for (const spec of [...SYSTEM_PROPERTY_SPECS,...OPERATOR_SPECS.flatMap(s=>s.params)]) {
      for (const text of [spec.label,spec.description,spec.effectHint]) expect(text).toMatch(han)
    }
    const extra = getParamSpec('foreign','x',{type:'vector3',value:[1,2,3]})
    expect(extra.control).toBe('vector3')
    expect(extra.defaultValue).toEqual([1,2,3])
  })
  it.each(PRESETS)('$id uses registered functions, documented parameters and resolvable children', entry => {
    const doc = entry.create()
    expect(doc.systems[0].name).toBe(entry.id)
    const ids = new Set(doc.systems.map(s=>s.id))
    for (const system of doc.systems) {
      for (const [key,value] of Object.entries(system.properties)) {
        expect(SYSTEM_PROPERTY_SPECS).toContain(getParamSpec('',key,value))
      }
      for (const child of system.children) expect(ids.has(String(child.childRef))).toBe(true)
      for (const stage of pipelineNames) {
        if (stage === 'children') continue
        for (const node of system[stage]) {
          const operator = getOperatorSpec(node.functionName)
          expect(OPERATOR_SPECS).toContain(operator)
          expect(operator.pipeline).toBe(stage)
          expect(operator.summary).toMatch(han)
          for (const [key,value] of Object.entries(node.params)) {
            const spec = getParamSpec(node.functionName,key,value)
            if (key !== 'functionName') expect(operator.params, node.functionName + '.' + key).toContain(spec)
            expect(spec.label).toMatch(han)
            expect(spec.dmxType).toBe(value.type)
          }
        }
      }
    }
  })
  it.each(PRESETS)('$id retains attributes, IDs, child references and exact re-export bytes', entry => {
    const first = pcfDocumentToDmx(entry.create())
    const bytes = encodeDmxBinary(first)
    const restored = dmxToPcfDocument(decodeDmxBinary(bytes))
    const second = pcfDocumentToDmx(restored)
    expect(second.elements).toEqual(first.elements)
    expect(encodeDmxBinary(second)).toEqual(bytes)
    const sim = new ParticleSimulator(restored)
    const visible = new Set<string>()
    for (let frame=0;frame<30;frame++) {
      sim.step(1/60)
      for (const inst of sim.instances) {
        if (inst.particles.length) visible.add(inst.system.id)
        const valid = inst.particles.every(p=>[...p.position,...p.velocity,p.alpha,p.radius].every(Number.isFinite))
        expect(valid).toBe(true)
      }
    }
    expect(visible).toEqual(new Set(restored.systems.map(s=>s.id)))
  })
})

function fixture(configure: (s: ParticleSystemDef)=>void = ()=>{}): PcfDocument {
  const doc = createPreset('healing_aura')
  const system = doc.systems[0]
  for (const stage of pipelineNames) system[stage].length = 0
  system.properties.radius = {type:'float',value:1}
  system.properties.constant_lifespan = {type:'float',value:4}
  configure(system)
  return doc
}
function burst(s: ParticleSystemDef, count=1) {
  const emitter = createOperatorNode('emit_instantaneously')
  emitter.params.num_to_emit.value = count
  emitter.params.num_to_emit_minimum.value = count
  s.emitters.push(emitter)
}
function moving(s: ParticleSystemDef) {
  burst(s)
  const movement = createOperatorNode('Movement Basic')
  movement.params.gravity.value = [0,0,-100]
  movement.params.drag.value = 0
  s.operators.push(movement,createOperatorNode('Lifespan Decay'))
}

describe('起源坐标仿真', () => {
  it('emits the same one-second total across frame sizes and honours the capacity', () => {
    const doc = fixture(s=>{
      const e = createOperatorNode('emit_continuously')
      e.params.emission_rate.value = 36
      s.emitters.push(e)
    })
    for (const frames of [1,30,144]) {
      const sim = new ParticleSimulator(doc)
      for (let i=0;i<frames;i++) sim.step(1/frames)
      expect(sim.activeParticles).toBe(36)
    }
    doc.systems[0].properties.max_particles.value = 7
    const sim = new ParticleSimulator(doc)
    sim.step(1)
    expect(sim.activeParticles).toBe(7)
  })
  it('applies gravity on Z and reverses downward velocity on ground contact', () => {
    const doc = fixture(moving)
    const collision = createOperatorNode('Prevent passing through static world')
    collision.params.bounce_amount.value = 0.8
    collision.params.radius_scale.value = 0
    doc.systems[0].constraints.push(collision)
    const sim = new ParticleSimulator(doc)
    sim.controlPoints[0].position[2] = 10
    sim.step(0.25)
    const p = sim.instances[0].particles[0]
    expect(p.position.slice(0,2)).toEqual([0,0])
    expect(p.position[2]).toBeLessThan(10)
    expect(p.velocity[2]).toBeLessThan(0)
    for(let i=0;i<30 && p.velocity[2]<0;i++) sim.step(1/60)
    expect(p.position[2]).toBeGreaterThanOrEqual(0)
    expect(p.velocity[2]).toBeGreaterThan(0)
  })
  it.each(['Alpha Fade and Decay','Lifespan Decay'])('%s retires expired particles', name => {
    const doc = fixture(s=>{
      burst(s)
      s.properties.constant_lifespan.value = 1
      const node = createOperatorNode(name)
      if (name === 'Alpha Fade and Decay') {
        node.params.end_fade_in_time.value = 0.1
        node.params.start_fade_out_time.value = 0.5
        node.params.end_fade_out_time.value = 1
        node.params.end_alpha.value = 0
      }
      s.operators.push(node)
    })
    const sim = new ParticleSimulator(doc)
    sim.loop = false
    sim.step(0.75)
    const p = sim.instances[0].particles[0]
    if (name === 'Alpha Fade and Decay') expect(p.alpha).toBeCloseTo(0.5,1)
    sim.step(0.27)
    expect(sim.activeParticles).toBe(0)
  })
  it('respects child delay, disabled branches and cyclic links', () => {
    const doc = createPreset('campfire_blaze')
    const [root,ember] = doc.systems
    root.children[0].delay = 0.5
    root.children[1].m_bDisableChild = true
    ember.children.push({...root.children[0],id:crypto.randomUUID(),childRef:root.id,delay:0})
    const sim = new ParticleSimulator(doc)
    sim.step(0.45)
    expect(sim.instances.length).toBe(2)
    expect(sim.instances[1].particles).toHaveLength(0)
    sim.step(0.25)
    expect(sim.instances[1].particles.length).toBeGreaterThan(0)
  })
  it('moves CP0 in the XY plane and freezes time during pause', () => {
    const sim = new ParticleSimulator(createPreset('magic_trail'))
    expect(sim.controlPoints).toHaveLength(8)
    expect(sim.controlPoints[0].mode).toBe('orbit')
    const pos = [...sim.controlPoints[0].position]
    sim.pause()
    sim.update(0.2)
    expect(sim.elapsed).toBe(0)
    sim.play()
    sim.timeScale=0.5
    sim.update(0.5)
    expect(sim.elapsed).toBeCloseTo(0.25)
    expect(sim.controlPoints[0].position[2]).toBe(pos[2])
    expect(sim.controlPoints[0].position).not.toEqual(pos)
  })
  it('hot-reloads gravity without restarting or reinitializing live particles', () => {
    const doc = fixture(moving)
    const sim = new ParticleSimulator(doc)
    sim.step(0.25)
    const p = sim.instances[0].particles[0]
    const changed = dmxToPcfDocument(pcfDocumentToDmx(doc))
    changed.systems[0].operators[0].params.gravity.value = [100,0,0]
    changed.systems[0].properties.radius.value = 99
    sim.syncDocument(changed)
    sim.step(0.1)
    expect(sim.instances[0].particles[0]).toBe(p)
    expect(p.radius).toBe(1)
    expect(p.velocity[0]).toBeGreaterThan(0)
    expect(p.velocity[2]).toBeCloseTo(-25,0)
  })
})

describe('材质预览', () => {
  it('matches all eight fallback textures including explicit names', () => {
    for (const name of proceduralTextureNames) expect(matchTextureKind(name)).toBe(name)
  })
  it('deduplicates pending VTF reads and applies VMT additive blending', async () => {
    const raw = Buffer.alloc(84)
    raw.write('VTF\0'); raw.writeUInt32LE(7,4); raw.writeUInt32LE(2,8)
    raw.writeUInt32LE(80,12); raw.writeUInt16LE(1,16); raw.writeUInt16LE(1,18)
    raw.writeUInt16LE(1,24); raw[56]=1; raw.writeInt32LE(-1,57); raw.writeUInt16LE(1,63)
    raw.set([30,50,80,255],80)
    const fetcher = vi.fn(async () => Response.json({material:{additive:true},data:raw.toString('base64')}))
    vi.stubGlobal('fetch',fetcher)
    const manager = new TextureManager()
    try {
      const [a,b] = await Promise.all([manager.load('sprites/a'),manager.load('sprites/a')])
      expect(fetcher).toHaveBeenCalledTimes(1)
      expect(a).toBe(b)
      expect(a.blend).toBe('additive')
      expect(Array.from(a.texture.image.data as Uint8Array)).toEqual([30,50,80,255])
    } finally { manager.dispose(); vi.unstubAllGlobals() }
  })
})
