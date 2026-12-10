import {afterAll,beforeAll,describe,expect,it} from 'vitest'
import {existsSync,promises as fs} from 'node:fs'
import {createServer} from 'node:http'
import type {AddressInfo} from 'node:net'
import path from 'node:path'
import {SourceGmaMount} from '../server/gmaReader'
import {SourceVpkMount} from '../server/vpkReader'
import {createSourceAssetHandler,defaultGameRoot} from '../server/sourceAssetPlugin'
import {decodeVtf,sampleVtfSheet} from '../src/formats/vtfDecoder'
import {parseVmt} from '../src/formats/vmtParser'
import {classifySpriteBlend} from '../src/engine/textureManager'
import {decodeDmxBinary} from '../src/formats/dmxBinary'
import {dmxToPcfDocument} from '../src/formats/pcfAdapter'
import {ALL_OPERATOR_SPECS,createOperatorNode,getOperatorSpec} from '../src/data/sourceParticleCatalog'
import {createPreset} from '../src/data/presets'
import {pipelineNames,type Attributes} from '../src/types/pcf'
import {ParticleSimulator} from '../src/engine/ParticleSimulator'

function sheetVtf(version:number,clamp:boolean) {
  const layers=version===0?1:4, bytes=24+2*(4+layers*16)
  // Put image before sheet in the resource directory and in the data section.
  const b=Buffer.alloc(104+bytes)
  b.write('VTF\0');b.writeUInt32LE(7,4);b.writeUInt32LE(3,8);b.writeUInt32LE(96,12)
  b.writeUInt16LE(1,16);b.writeUInt16LE(1,18);b.writeUInt16LE(1,24);b[56]=1
  b.writeUInt16LE(1,63);b.writeUInt32LE(2,68);b[80]=0x30;b.writeUInt32LE(96,84)
  b[88]=0x10;b.writeUInt32LE(100,92);b.fill(255,96,100);b.writeUInt32LE(bytes,100)
  b.writeInt32LE(version,104);b.writeInt32LE(1,108);b.writeInt32LE(7,112)
  b.writeInt32LE(Number(clamp),116);b.writeInt32LE(2,120);b.writeFloatLE(4,124)
  let offset=128
  for (const [duration,left] of [[1,0],[3,0.5]]) {
    b.writeFloatLE(duration,offset);offset+=4
    for(let j=0;j<layers;j++) for (const uv of [left,j/8,left+0.5,1]) {
      b.writeFloatLE(uv,offset);offset+=4
    }
  }
  return b
}

describe('VTF sheet resource',()=>{
  it.each([0,1])('reads version %i, including all UV channels and weighted timing',version=>{
    const sheet=decodeVtf(sheetVtf(version,false)).sheet!
    const seq=sheet.sequences[0]
    expect(seq.seqNum).toBe(7)
    expect(seq.frames[1].uvs).toHaveLength(version===0?1:4)
    if(version===1) expect(seq.frames[1].uvs[3]).toEqual([0.5,0.375,1,1])
    expect(sampleVtfSheet(sheet,7,0.5)).toEqual({uv:[0,0,0.5,1],nextUv:[0.5,0,1,1],blend:0.5})
    expect(sampleVtfSheet(sheet,7,2.5).blend).toBe(0.5)
    expect(sampleVtfSheet(sheet,7,4.5)).toEqual(sampleVtfSheet(sheet,7,0.5))
    expect(sampleVtfSheet(sheet,7,1,true).nextUv).toEqual(seq.frames[1].uv)
    const held=sampleVtfSheet(decodeVtf(sheetVtf(version,true)).sheet!,7,16)
    expect(held.uv).toEqual(held.nextUv)
  })
  it('rejects a frame count extending beyond the declared sheet chunk',()=>{
    const b=sheetVtf(1,false)
    b.writeInt32LE(5,120)
    expect(()=>decodeVtf(b)).toThrow(/sheet frames/)
  })
})

describe('SpriteCard material and pixel classification',()=>{
  const image={width:3,height:3,pixels:new Uint8ClampedArray(36)}
  for(let i=3;i<36;i+=4) image.pixels[i]=255
  image.pixels.set([240,132,65,255],16)
  it('recognizes black backing without a path heuristic and retains opaque white cards',()=>{
    expect(classifySpriteBlend(image)).toEqual({blend:'additive',blackGlow:true})
    const white={...image,pixels:new Uint8ClampedArray(36).fill(255)}
    expect(classifySpriteBlend(white,parseVmt('UnlitGeneric {}')).blend).toBe('opaque')
    expect(classifySpriteBlend(white,parseVmt('UnlitGeneric { $ADDITIVE 1 }')).blend).toBe('additive')
    const sprite=parseVmt('SpriteCard { $ADDSELF .75 $OVERBRIGHTFACTOR 1.75 $BLENDFRAMES 0 $minsize .1 $maxsize .8 $NoCull 1 }')
    expect(sprite).toMatchObject({addSelf:0.75,overbrightFactor:1.75,blendFrames:false,minSize:0.1,maxSize:0.8,noCull:true})
    expect(classifySpriteBlend(white,sprite).blend).toBe('normal')
    expect(parseVmt('SpriteCard {}')).toMatchObject({blendFrames:true,overbrightFactor:1,addSelf:0})
  })
})

describe('GMA read-only mount',()=>{
  let scratch:string
  beforeAll(async()=>{
    const cache=path.resolve('node_modules/.cache')
    await fs.mkdir(cache,{recursive:true});scratch=await fs.mkdtemp(path.join(cache,'fidelity-gma-'))
  })
  afterAll(async()=>{if(scratch)await fs.rm(scratch,{recursive:true,force:true})})
  it('skips intervening Lua payloads and reads PCF, VMT and VTF by indexed offsets',async()=>{
    const dir=path.join(scratch,'steamapps/common/Game/garrysmod'), addons=path.join(dir,'addons')
    await fs.mkdir(addons,{recursive:true})
    const entries=[['lua/a.lua','ignore me'],['particles/a.pcf','PCF!'],['materials/fx/test.vmt','SpriteCard { $basetexture fx/atlas $addself .5 }'],['materials/fx/atlas.vtf','VTF!']]
    const header=Buffer.alloc(21);header.write('GMAD');header[4]=3
    const parts=[header,Buffer.from('\0测试包\0{}\0author\0'),Buffer.alloc(4)]
    for (const [i,[name,data]] of entries.entries()) {
      const num=Buffer.alloc(4);num.writeUInt32LE(i+1)
      const size=Buffer.alloc(12);size.writeBigUInt64LE(BigInt(data.length))
      parts.push(num,Buffer.from(name+'\0'),size)
    }
    const bytes=Buffer.concat([...parts,Buffer.alloc(4),...entries.map(([,s])=>Buffer.from(s))])
    const file=path.join(addons,'demo.gma')
    await fs.writeFile(file,bytes)
    const mount=await SourceGmaMount.open(dir)
    expect(mount.fileCount).toBe(3);expect(mount.getMountedGmas()).toContain('测试包')
    for(const [name,data] of entries.slice(1)) {
      const hit=await mount.readFile(name.toUpperCase())
      expect(hit?.buffer.toString()).toBe(data);expect(hit?.origin).toBe('GMA · 测试包')
    }
    const handler=createSourceAssetHandler({gameRoot:dir,libraryRoot:path.join(scratch,'library')})
    const server=createServer((req,res)=>{handler(req,res)})
    await new Promise<void>(resolve=>{server.listen(0,'127.0.0.1',resolve)})
    const api='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/api/source/'
    try {
      expect(await (await fetch(api+'config')).json()).toMatchObject({mountedGmas:['测试包'],gmaFileCount:3})
      expect(await (await fetch(api+'pcfs')).json()).toContainEqual({path:'particles/a.pcf',source:'GMA · 测试包',size:4})
      expect(await (await fetch(api+'pcf?path=a.pcf')).text()).toBe('PCF!')
      expect(await (await fetch(api+'materials?q=fx')).json()).toHaveLength(2)
      expect(await (await fetch(api+'texture?material=fx/test')).json()).toMatchObject({
        path:'fx/atlas.vtf',source:'GMA · 测试包',data:Buffer.from('VTF!').toString('base64'),material:{addSelf:0.5},
      })
    } finally {
      await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()))
    }
    expect(await fs.readFile(file)).toEqual(bytes)
  })
})

describe('native simulation semantics',()=>{
  function oneParticle(){
    const doc=createPreset('healing_aura'),s=doc.systems[0]
    for(const stage of pipelineNames)s[stage].length=0
    s.properties.initial_particles={type:'int',value:1}
    s.properties.constant_lifespan={type:'float',value:1}
    s.properties.radius={type:'float',value:10}
    return {doc,s}
  }
  function node(name:string,params:Attributes={}) {
    const n=createOperatorNode(name)
    n.params={...n.params,...params}
    return n
  }
  it('uses the selected sprite sequence and its FPS to initialize lifetime',()=>{
    const {doc,s}=oneParticle()
    s.initializers.push(node('Sequence Random',{sequence_min:{type:'int',value:1},sequence_max:{type:'int',value:1}}),
      node('lifetime from sequence',{'Frames Per Second':{type:'float',value:12}}))
    const sim=new ParticleSimulator(doc)
    sim.setSequenceFrameCounts(s.id,[4,18]);sim.step(1/60)
    expect(sim.instances[0].particles[0].lifetime).toBe(1.5)
  })
  it('interpolates an initial scalar and applies end-cap interpolation only after stop',()=>{
    const {doc,s}=oneParticle()
    s.operators.push(node('Lerp Initial Scalar',{'output field':{type:'int',value:3},'value to lerp to':{type:'float',value:20}}),
      node('Lerp EndCap Scalar',{'output field':{type:'int',value:7},'value to lerp to':{type:'float',value:0},'lerp time':{type:'float',value:1}}))
    const sim=new ParticleSimulator(doc);sim.step(0.5)
    const p=sim.instances[0].particles[0]
    expect(p.radius).toBeCloseTo(15);expect(p.alpha).toBe(1)
    sim.stopEmission();sim.step(0.25);expect(p.alpha).toBeCloseTo(0.75)
  })
  it('uses the viewer control point as a per-instance spawn origin',()=>{
    const {doc,s}=oneParticle()
    s.operators.push(node('Set Control Point To Player',{'Control Point Number':{type:'int',value:3},'Control Point Offset':{type:'vector3',value:[0,0,8]}}))
    s.initializers.push(node('Create Within Box',{control_point_number:{type:'int',value:3},min:{type:'vector3',value:[0,0,0]},max:{type:'vector3',value:[0,0,0]}}))
    const sim=new ParticleSimulator(doc);sim.viewerPosition=[15,-3,20];sim.step(1/60)
    expect(sim.instances[0].particles[0].position).toEqual([15,-3,28])
    expect(sim.controlPoints[3].position).toEqual([0,0,0])
  })
  it.each([['Alpha','minimum alpha',2],['Radius','minimum radius',11],['Velocity','minimum velocity',0.01]] as const)(
    'culls particles below minimum %s', (kind,key,value)=>{
      const {doc,s}=oneParticle()
      s.operators.push(node('Lifespan Minimum '+kind+' Decay',{[key]:{type:'float',value}}))
      const sim=new ParticleSimulator(doc);sim.step(0.01)
      expect(sim.activeParticles).toBe(0)
    })
})

const game=defaultGameRoot
const installed=existsSync(path.resolve(game,'../sourceengine/hl2_textures_dir.vpk'))
describe.skipIf(!installed)('installed Source assets',()=>{
  let vpk:SourceVpkMount
  beforeAll(async()=>{vpk=await SourceVpkMount.open(game)})
  it.each(['particle/fire_particle_8/fire_particle_8','particle/vistasmokev1/vistasmokev1'])('decodes animated rectangles in %s',async name=>{
    const result=await vpk.readFile('materials/'+name+'.vtf')
    expect(result).toBeDefined()
    const image=decodeVtf(result!.buffer)
    const seq=image.sheet!.sequences.find(s=>s.frames.length>1)!
    expect(seq.frames[0].uv).not.toEqual(seq.frames[1].uv)
    for(const f of seq.frames) {
      expect(f.uv[2]).toBeGreaterThan(f.uv[0])
      expect(f.uv[3]).toBeGreaterThan(f.uv[1])
    }
    expect(sampleVtfSheet(image.sheet!,seq.seqNum,0).uv).toEqual(seq.frames[0].uv)
  })
  it('keeps the installed standalone smokegrenade VTF intact',async()=>{
    const res=await vpk.readFile('materials/particle/particle_smokegrenade.vtf')
    const image=decodeVtf(res!.buffer)
    expect([image.width,image.height,image.sheet]).toEqual([64,64,undefined])
  })
  it.each([
    ['burning_fx','burning_character'],['weapon_fx','Weapon_Combine_Ion_Cannon'],
    ['combineball','combineball'],['antlion_blood','AntlionGib'],
  ])('simulates visible moving particles from %s',async(file,name)=>{
    const loose=path.join(game,'particles',file+'.pcf')
    const bytes=existsSync(loose)?await fs.readFile(loose):(await vpk.readFile('particles/'+file+'.pcf'))!.buffer
    const doc=dmxToPcfDocument(decodeDmxBinary(bytes))
    const root=doc.systems.find(s=>s.name===name)!
    const sim=new ParticleSimulator(doc,root.id)
    sim.loop=false
    // Native ion beams use two endpoints; combineball follows a moving CP0.
    sim.controlPoints[1].position=[100,0,40]
    sim.setControlPointMode(0,'orbit')
    const seen=new Map<number,number[]>()
    let visible=false,moved=false
    for(let i=0;i<120;i++) {
      sim.step(1/60)
      for(const inst of sim.instances) for(const p of inst.particles) {
        expect(Number.isFinite(p.radius+p.alpha+p.position[2])).toBe(true)
        if(p.radius<=0 || p.alpha<=0) continue
        visible=true
        const old=seen.get(p.id)
        if(old && p.position.some((v,k)=>Math.abs(v-old[k])>0.001)) moved=true
        if(!old)seen.set(p.id,[...p.position])
      }
      if(visible&&moved)break
    }
    expect(visible).toBe(true);expect(moved).toBe(true)
    for(const s of doc.systems) for(const stage of pipelineNames) {
      if(stage==='children')continue
      for(const n of s[stage]) expect(ALL_OPERATOR_SPECS,n.functionName).toContain(getOperatorSpec(n.functionName,stage))
    }
  })
  it.skipIf(!existsSync(path.resolve(game,'../../../workshop/content/4000/3356142674/gmpublisher.gma')))('reads XDBase VTF from the installed GMAD',async()=>{
    const mount=await SourceGmaMount.open(game)
    const hit=await mount.readFile('materials/xd100/bluenoise_rgba512.vtf')
    expect(hit?.origin).toMatch(/GMA · .*XDBase/i)
    const image=decodeVtf(hit!.buffer)
    expect([image.width,image.height]).toEqual([512,512])
  })
})
