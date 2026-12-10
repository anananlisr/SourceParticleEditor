import {useRef,useState,type CSSProperties} from 'react'
import {FolderSearch,Upload} from 'lucide-react'
import type {ParamSpec} from '../data/sourceParticleCatalog'
import {proceduralTextureNames} from '../engine/textureManager'
import {current,system,viewport,ui,report,beginGesture,endGesture,useEditor} from '../state/editorStore'
import type {DmxValue} from '../types/pcf'
import {textureNames} from './ParticleViewport'
import {TextureSheetDialog} from './Modals'

interface Props { spec:ParamSpec; value:DmxValue; label:string; onChange:(value:DmxValue)=>void }

function NumberInput({value,label,min,max,step,onChange}:{value:number;label:string;min?:number;max?:number;step?:number;onChange:(n:number)=>void}){
  const [draft,setDraft]=useState<string|null>(null)
  return <input type="number" aria-label={label} min={min} max={max} step={step??'any'}
    value={draft??String(Number.isInteger(value)?value:Number(value.toPrecision(6)))} onFocus={()=>beginGesture()}
    onBlur={()=>{setDraft(null);endGesture()}} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur()}}
    onChange={e=>{
      const n=e.target.valueAsNumber
      setDraft(e.target.value)
      if(Number.isFinite(n))onChange(Math.min(max??Infinity,Math.max(min??-Infinity,step===1?Math.round(n):n)))
    }}/>
}

export default function ParamControl({spec,value,label,onChange}:Props){
  const {doc,id}=useEditor()
  const upload=useRef<HTMLInputElement>(null)
  const [inspect,setInspect]=useState(false)
  const set=(v:DmxValue['value'])=>onChange({type:value.type,value:v} as DmxValue)
  if(spec.control==='bool'&&(value.type==='bool'||value.type==='int')){
    return <button className="toggle" role="switch" type="button" aria-label={label} aria-checked={!!value.value} onClick={()=>set(value.type==='int'?Number(!value.value):!value.value)}><i/></button>
  }
  if(spec.control==='enum' && spec.options && (value.type==='int'||value.type==='float'||value.type==='string')){
    return <select aria-label={label} value={String(value.value)} onChange={e=>set(value.type==='string'?e.target.value:+e.target.value)}>
      {!spec.options.some(o=>o.value===value.value)&&<option value={String(value.value)}>当前值 · {value.value}</option>}
      {spec.options.map(o=><option key={o.value} value={o.value}>{o.label}{o.hint?' · '+o.hint:''}</option>)}
    </select>
  }
  if((spec.control==='int'||spec.control==='float')&&(value.type==='int'||value.type==='float'||value.type==='time')){
    const n=value.value, defaultNumber=Number(spec.defaultValue)||0
    const min=spec.min??Math.min(-100,defaultNumber*2),max=spec.max??Math.max(100,defaultNumber*2)
    const step=spec.step??(value.type==='int'?1:0.01)
    const percent=Math.min(100,Math.max(0,(n-min)/(max-min)*100))
    return <div className="numeric"><input type="range" min={min} max={max} step={step}
      aria-label={label+'滑块'} value={n} style={{'--fill':percent+'%'} as CSSProperties}
      onPointerDown={e=>{beginGesture();e.currentTarget.setPointerCapture(e.pointerId)}} onPointerUp={endGesture} onPointerCancel={endGesture} onLostPointerCapture={endGesture}
      onChange={e=>set(e.target.valueAsNumber)}/>
      <NumberInput value={n} label={label} min={spec.min??(value.type==='int'?-2147483648:undefined)} max={spec.max??(value.type==='int'?2147483647:undefined)} step={value.type==='int'?1:undefined} onChange={set}/>
      {spec.unit&&<small>{spec.unit}</small>}</div>
  }
  if((spec.control==='vector3'||spec.control==='color')&&(value.type==='vector3'||value.type==='qangle'||value.type==='color')){
    const isColor=value.type==='color', channels=isColor?['R','G','B','A']:['X','Y','Z']
    const values=channels.map((_,i)=>value.value[i]??(isColor?255:0))
    const hex='#'+values.slice(0,3).map(n=>Math.trunc(n).toString(16).padStart(2,'0')).join('')
    return <><div className="vector">{isColor&&<input type="color" aria-label={label+'拾色器'} value={hex} onChange={e=>{
      const rgb=e.target.value.slice(1).match(/../g)!.map(h=>parseInt(h,16));set([...rgb,values[3]])
    }}/>}
      {channels.map((c,i)=><label key={c}>{c}<NumberInput value={values[i]} label={label+' '+c} min={isColor?0:undefined} max={isColor?255:undefined} step={isColor?1:undefined} onChange={n=>set(values.map((v,j)=>j===i?n:v))}/></label>)}</div>
      {!isColor&&<small className="axis-hint">起源坐标系 · X 前 / Y 左 / Z 上</small>}</>
  }
  if(spec.control==='childRef'&&value.type==='element'){
    const ref=value.value
    const unknown=ref!==null&&(typeof ref==='object'||!doc.systems.some(s=>s.id===ref&&s.id!==id))
    return <select aria-label={label} value={unknown?'external':ref??''} onChange={e=>{if(e.target.value!=='external')set(e.target.value||null)}}>
      <option value="">未指定</option>{unknown&&<option value="external">原始引用 · {typeof ref==='object'?ref?.stub:ref}</option>}
      {doc.systems.filter(s=>s.id!==id).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
    </select>
  }
  if(spec.control==='material'&&value.type==='string'){
    const path=value.value
    return <div className="material-fields">
      {inspect&&<TextureSheetDialog key={path} path={path} onClose={()=>setInspect(false)}/>}
      <input aria-label={label} placeholder="particle/particle_glow_04" value={path} onFocus={beginGesture} onBlur={endGesture} onChange={e=>set(e.target.value)}/>
      <div className="material-actions"><button onClick={()=>ui({modal:'materials'})}><FolderSearch/>浏览本机贴图</button>
      <button onClick={()=>setInspect(true)}>预览贴图 / 精灵帧</button>
      <button onClick={()=>upload.current?.click()}><Upload/>上传 PNG/VTF</button></div>
      <select aria-label="程序化贴图" value={path.startsWith('preview/')?path.slice(8):''} onChange={e=>set('preview/'+e.target.value)}>
        <option value="" disabled>切换程序化贴图</option>{proceduralTextureNames.map(name=><option key={name} value={name}>{textureNames[name]}</option>)}
      </select>
      <input ref={upload} hidden type="file" accept=".png,.vtf" onChange={async e=>{
        const file=e.target.files?.[0];e.target.value=''
        if(!file)return
        const engine=viewport
        if(!engine){report(Error('3D 视口尚未启动'));return}
        const uploadPath=current().target==='system'?String(system().properties.material?.value??''):path
        try{
          await engine.setTextureOverride(uploadPath,file)
          if(viewport===engine)ui({message:'已应用会话贴图 · '+file.name})
        }catch(err){report(err)}
      }}/>
    </div>
  }
  if(value.type==='string'){
    return <input aria-label={label} value={value.value} onFocus={beginGesture} onBlur={endGesture} onChange={e=>set(e.target.value)}/>
  }
  return <output className="raw-value" title="导出时保留原始 DMX 值">{value.type} · {JSON.stringify(value.value)}</output>
}

