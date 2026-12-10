import {useLayoutEffect,useRef,useState,type CSSProperties} from 'react'
import {Axis3D,Box,Focus,Grid2X2,Orbit,Pause,Play,Repeat,RotateCcw,Scan,SkipForward,Crosshair} from 'lucide-react'
import {ParticleViewportEngine,type BackgroundMode,type ViewportStats,type ScaleReference} from '../engine/ParticleViewportEngine'
import type {ControlPointMode,Vec3} from '../engine/ParticleSimulator'
import {attach,current,useEditor} from '../state/editorStore'
import ModelAttachPanel from './ModelAttachPanel'

const motion:Record<ControlPointMode,string>={static:'静止',orbit:'圆周轨道',figure8:'8 字形',bounce:'往复'}
const backgrounds:Record<BackgroundMode,string>={meowtoon:'Blender 炭灰',dark:'纯黑',neutral:'中性灰',checker:'棋盘格'}
const guides=[['网格',Grid2X2,'setGridVisible',true],['坐标轴',Axis3D,'setAxesVisible',true],
  ['包围盒',Box,'setBoundsVisible',false],['控制点标记',Crosshair,'setControlPointsVisible',false],
  ['自动旋转',Orbit,'setAutoRotate',false]] as const
export const textureNames:Record<string,string>={soft_glow:'柔光',fire_puff:'火焰',smoke_cloud:'烟雾',spark_streak:'火星',energy_ring:'能量环',star_glint:'星芒',water_drop:'水滴',beam_core:'光束'}

export default function ParticleViewport(){
  const {id,assetRevision}=useEditor()
  const host=useRef<HTMLDivElement>(null), engine=useRef<ParticleViewportEngine|null>(null)
  const [stats,setStats]=useState<ViewportStats>(),[error,setError]=useState('')
  const [playing,setPlaying]=useState(true),[loop,setLoop]=useState(true),[speed,setSpeed]=useState(1)
  const [background,setBackground]=useState<BackgroundMode>('meowtoon')
  const [active,setActive]=useState<boolean[]>(guides.map(g=>g[3]))
  const [mode,setMode]=useState<ControlPointMode>('static'),[showCoordinates,setShowCoordinates]=useState(false)
  const [coords,setCoords]=useState<[Vec3,Vec3]>([[0,0,0],[0,0,0]])
  const [reference,setReference]=useState<ScaleReference>('none')
  const [showCamera,setShowCamera]=useState(false),[poseText,setPoseText]=useState(''),[cameraMessage,setCameraMessage]=useState('')
  const [showModel,setShowModel]=useState(false)
  useLayoutEffect(()=>{
    const s=current()
    setError('')
    let instance:ParticleViewportEngine
    try{
      instance=new ParticleViewportEngine(host.current!,s.doc,{rootId:s.id,onStats:sample=>{
        const activeChildren=instance.simulator.instances.slice(1).filter(child=>child.initialized&&(child.doneAt===undefined||child.particles.length>0))
        setStats({...sample,subsystemCount:activeChildren.length})
      }})
    }catch{
      setError('无法启动 3D 预览，请确认浏览器支持 WebGL 2 并启用硬件加速。')
      return
    }
    engine.current=instance
    attach(instance)
    return ()=>{attach(null);engine.current=null;instance.dispose()}
  },[assetRevision])
  useLayoutEffect(()=>{
    const sim=engine.current?.simulator
    if(sim){setMode(sim.controlPoints[0].mode);setCoords([[...sim.controlPoints[0].origin],[...sim.controlPoints[1].origin]])}
  },[id,assetRevision])
  useLayoutEffect(()=>{
    const instance=engine.current
    if(!instance)return
    instance.simulator.playing=playing
    instance.simulator.loop=loop
    instance.simulator.timeScale=speed
    instance.setBackground(background)
    instance.setScaleReference(reference)
    guides.forEach(([, ,method],i)=>instance[method](active[i]))
  },[assetRevision,playing,loop,speed,background,active,reference])
  useLayoutEffect(()=>{
    function keys(e:KeyboardEvent){
      if(current().modal||e.ctrlKey||e.metaKey||e.altKey||(e.target as HTMLElement).closest('input,select,textarea,[contenteditable=true]'))return
      if(e.code==='Space'&&!(e.target as HTMLElement).closest('button')){e.preventDefault();setPlaying(v=>!v)}
      if(e.code==='KeyR')engine.current?.simulator.restart()
    }
    window.addEventListener('keydown',keys)
    return ()=>window.removeEventListener('keydown',keys)
  },[])
  function coordinate(point:0|1,axis:number,value:number){
    const cp=engine.current?.simulator.controlPoints[point]
    if(cp){cp.position[axis]+=value-cp.origin[axis];cp.origin[axis]=value}
    setCoords(old=>old.map((xyz,index)=>index===point?xyz.map((n,k)=>k===axis?value:n):xyz) as [Vec3,Vec3])
  }
  async function copyCamera(){
    const pose=engine.current?.getCameraPose()
    if(!pose)return
    const text=JSON.stringify(pose)
    setPoseText(text)
    try {await navigator.clipboard.writeText(text);setCameraMessage('已复制相机参数')}
    catch {setCameraMessage('可在下方文本框选择并复制相机参数')}
  }
  function applyCamera(){
    if(!engine.current)return
    try {engine.current.applyCameraPose(JSON.parse(poseText));setCameraMessage('已应用相机参数')}
    catch(e){setCameraMessage(e instanceof SyntaxError?'相机参数需要有效的 JSON。':String(e instanceof Error?e.message:e))}
  }
  const texture=stats?.textureStatus.split('、').map(label=>{
    const fallback=label.match(/^程序化替代 · (.*?)（/)
    if(fallback)return fallback[1].startsWith('preview/')?'内置程序化贴图 · '+textureNames[fallback[1].slice(8)]:'程序化替代 · '+fallback[1]
    return label.replace(/程序化贴图 · (\w+)/,(_,kind)=>'程序化贴图 · '+(textureNames[kind]??kind))
  }).join('、') || '等待贴图'
  return <section className="preview">
    <div className="section-title preview-title"><Scan/><h2>实时预览</h2><span className="spacer"/><span className="viewport-live" data-paused={!playing||!!error}><i/>{error?'预览不可用':playing?'实时仿真':'已暂停'}</span></div>
    <div className="viewport"><div ref={host} className="canvas-host"/>{error&&<div role="alert" className="viewport-error">{error}</div>}
      <div className="hud"><div>粒子 <b>{stats?.activeParticles??0} / {stats?.maxParticles??0}</b></div><div><b>{stats?.fps??0}</b> FPS</div><div><b>{(stats?.elapsed??0).toFixed(2)}</b> 秒</div><div>子系统 <b>{stats?.subsystemCount??0}</b></div></div>
      <div className="view-options">{guides.map(([label,Icon],i)=><button className="icon" key={label} aria-label={label} title={label} aria-pressed={active[i]} onClick={()=>setActive(a=>a.map((v,j)=>i===j?!v:v))}><Icon/></button>)}<select aria-label="预览背景" value={background} onChange={e=>setBackground(e.target.value as BackgroundMode)}>{Object.entries(backgrounds).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select><button className="icon" aria-label="重置视角" title="重置视角" onClick={()=>engine.current?.resetCamera()}><Focus/></button></div>
      <div className="viewport-foot"><span title={texture}>{texture}</span><span>拖动旋转 · 滚轮缩放</span></div>
    </div>
    <div className="transport"><div className="playbar">
      <button className="icon play" title="播放 / 暂停（空格）" aria-label={playing?'暂停':'播放'} onClick={()=>setPlaying(!playing)}>{playing?<Pause/>:<Play/>}</button>
      <button className="icon" title="重新发射（R）" aria-label="重新发射" onClick={()=>engine.current?.simulator.restart()}><RotateCcw/></button>
      <button className="icon" title="单步前进" aria-label="单步前进" onClick={()=>{const sim=engine.current?.simulator;if(sim){sim.pause();sim.step(1/60);setPlaying(false)}}}><SkipForward/></button>
      <button className="icon" title="循环播放" aria-label="循环播放" aria-pressed={loop} onClick={()=>setLoop(!loop)}><Repeat/></button>
      <span className="divider"/><label className="speed">速度 <input aria-label="时间倍率" type="range" min={0.1} max={2} step={0.1} value={speed} style={{'--fill':((speed-.1)/1.9*100)+'%'} as CSSProperties} onChange={e=>setSpeed(+e.target.value)}/><output>{speed.toFixed(1)}×</output></label>
      <span className="spacer"/><label className="motion">CP0 <select aria-label="CP0 运动模式" value={mode} onChange={e=>{
        const m=e.target.value as ControlPointMode,sim=engine.current?.simulator
        if(sim){sim.setControlPointMode(0,m);if(m==='static')sim.controlPoints[0].position=[...sim.controlPoints[0].origin]}
        setMode(m)
      }}>{Object.entries(motion).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
      <button aria-expanded={showCoordinates} onClick={()=>setShowCoordinates(!showCoordinates)}>控制点坐标</button>
      <label>参考比例 <select aria-label="参考比例" value={reference} onChange={e=>setReference(e.target.value as ScaleReference)}>
        <option value="none">无</option><option value="human">人物比例 (72 HU)</option><option value="cube">标准方块 (64 HU)</option>
      </select></label>
      <button aria-expanded={showModel} aria-pressed={showModel} onClick={()=>setShowModel(!showModel)}>MDL 模型与吸附</button>
      <button aria-expanded={showCamera} onClick={()=>setShowCamera(!showCamera)}>相机微调</button>
    </div>{showCoordinates&&<div className="coordinates">{coords.map((xyz,p)=><fieldset key={p}><legend>CP{p}</legend>{['X 前','Y 左','Z 上'].map((axis,i)=><label key={axis}>{axis}<input type="number" value={xyz[i]} onChange={e=>{const n=e.target.valueAsNumber;if(Number.isFinite(n))coordinate(p as 0|1,i,n)}}/></label>)}</fieldset>)}</div>}</div>
    {showModel&&<ModelAttachPanel engine={engine.current}/>}
    {showCamera&&<div className="transport">
      <div className="playbar"><span>相机 XYZ（HU） {stats?.camera.position.map(n=>n.toFixed(1)).join(' / ')??'—'} · FOV {stats?.camera.fov.toFixed(1)??'—'}°</span>
        <button onClick={copyCamera}>复制相机</button><button disabled={!poseText.trim()} onClick={applyCamera}>应用相机</button>
        <button onClick={()=>{engine.current?.resetCamera();setCameraMessage('已复位相机')}}>复位</button>
      </div>
      <textarea aria-label="相机参数 JSON" placeholder="在此粘贴或编辑包含 position、target、fov 的相机参数" rows={2}
        style={{width:'100%'}} value={poseText} onChange={e=>{setPoseText(e.target.value);setCameraMessage('')}}/>
      <output aria-live="polite">{cameraMessage}</output>
    </div>}
  </section>
}

