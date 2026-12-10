import {useState} from 'react'
import {ArrowUpRight,BookOpen,ChevronDown,RotateCcw,Search,SlidersHorizontal} from 'lucide-react'
import {getNativeFunctionName,getNativeParamKey,getOperatorSpec,getParamSpec,PIPELINE_META,SYSTEM_PROPERTY_SPECS,type ParamSpec} from '../data/sourceParticleCatalog'
import {parameter,select,system,useEditor} from '../state/editorStore'
import type {Attributes,DmxValue,ParticleChild} from '../types/pcf'
import ParamControl from './ParamControl'

const childKeys=['child','delay','m_bEndCap','m_bDisableChild']
const systemAliases:Record<string,string>={radius:'constant_radius',color:'constant_color',rotation:'constant_rotation',rotation_speed:'constant_rotation_speed',group_id:'group id',sort_particles:'sort particles',batch_particle_systems:'batch particle systems',view_model_effect:'view model effect',screen_space_effect:'screen space effect'}
const aliases:Record<string,string>={m_bEndCap:'end cap effect',m_bDisableChild:'disable child'}
const normalize=(key:string)=>key.toLowerCase().trim().replace(/[ -]+/g,'_')
type Item={key:string;spec:ParamSpec;value:DmxValue;native:string}
function items(attrs:Attributes,specs:ParamSpec[],fn:string,systemLevel:boolean){
  const used=new Set<string>()
  const result:Item[]=specs.map(spec=>{
    const native=systemLevel?systemAliases[spec.key]??spec.key:aliases[spec.key]??getNativeParamKey(fn,spec.key)
    const key=Object.keys(attrs).find(k=>normalize(k)===normalize(spec.key)||normalize(k)===normalize(native)||getParamSpec(fn,k,attrs[k])===spec)
    if(key)used.add(key)
    return {key:key??(aliases[spec.key]?spec.key:native),spec,value:key?attrs[key]:{type:spec.dmxType,value:spec.defaultValue} as DmxValue,native:key??(aliases[spec.key]?spec.key:native)}
  })
  for(const [key,value] of Object.entries(attrs)){
    if(!used.has(key))result.push({key,native:key,spec:getParamSpec(fn,key,value),value})
  }
  return result
}

export default function InspectorPanel(){
  const s=useEditor(),sys=system(),[query,setQuery]=useState('')
  const target=s.target
  const pipeline=target==='system'?undefined:target.pipeline
  const node=target==='system'?undefined:sys[target.pipeline].find(n=>n.id===target.nodeId)
  const child=pipeline==='children'?node as ParticleChild:undefined
  const childTarget=child?s.doc.systems.find(x=>x.id===child.childRef):undefined
  const fn=node?.functionName??''
  const op=node&&pipeline&&pipeline!=='children'?getOperatorSpec(fn,pipeline):undefined
  const meta=pipeline?PIPELINE_META[pipeline]:undefined
  let attrs:Attributes=node?{...node.params}:{...sys.properties,...sys.extraAttributes}
  if(child){
    const endKey=Object.hasOwn(attrs,'end cap effect')&&!Object.hasOwn(attrs,'m_bEndCap')?'end cap effect':'m_bEndCap'
    const disabledKey=Object.hasOwn(attrs,'disable child')&&!Object.hasOwn(attrs,'m_bDisableChild')?'disable child':'m_bDisableChild'
    attrs={...attrs,child:{type:'element',value:child.childRef},delay:{type:attrs.delay?.type==='time'?'time':'float',value:child.delay},
      [endKey]:{type:'bool',value:child.m_bEndCap},[disabledKey]:{type:'bool',value:child.m_bDisableChild||!child.enabled}}
  }
  if(node&&!child){
    attrs.functionName={type:'string',value:fn}
    if(!attrs.m_bDisableOperator)attrs.m_bDisableOperator={type:'bool',value:!node.enabled}
  }
  const specs=child?childKeys.map(k=>getParamSpec('',k)):op?.params??SYSTEM_PROPERTY_SPECS
  const title=child?'子系统引用':op?.label??'系统基础属性'
  const english=child?'Children':op?getNativeFunctionName(fn):'System Properties'
  const groups=new Map<string,Item[]>()
  for(const item of items(attrs,specs,fn,!node)){
    const {spec,native}=item
    if(![spec.label,native,spec.key,spec.description,spec.effectHint].some(v=>v.toLowerCase().includes(query.trim().toLowerCase())))continue
    const group=spec.group??(child?'引用与触发':op?'模块参数':'扩展属性')
    groups.set(group,[...(groups.get(group)??[]),item])
  }
  return <aside className="inspector"><div className="section-title"><SlidersHorizontal/><h2>参数检视器</h2></div>
    <label className="search"><Search/><input type="search" aria-label="搜索参数" placeholder="搜索中文、英文键名或说明" value={query} onChange={e=>setQuery(e.target.value)}/></label>
    <div className="inspector-body" key={node?.id??'system'}>
      <article className="principle"><div><BookOpen/><span>{meta?.label??'粒子系统'}</span></div><h3>{title}</h3><code>{english}</code>
      <p>{child?'引用当前文档内另一套粒子系统，分别配置延时和触发时机。':op?.summary??'设定粒子容量、默认外观和包围范围，为后续七条管线提供系统级属性。'}</p>
      {meta&&<small>{meta.stageHint}</small>}
      {childTarget&&<button className="primary jump-child-btn" onClick={()=>select(childTarget.id)}><ArrowUpRight/>跳转到子系统：{childTarget.name}</button>}</article>
      {[...groups].map(([name,rows])=><details className="param-group" key={name+':'+Boolean(query.trim())} open>
        <summary><ChevronDown/>{name}<small>{rows.length}</small></summary>
        {rows.map(({key,spec,value,native})=>{
          const standard=spec.label.startsWith('起源扩展参数')===false
          const defaultValue=key==='functionName'?(op?.functionName?getNativeFunctionName(op.functionName):fn):
            value.type==='int'&&typeof spec.defaultValue==='boolean'?Number(spec.defaultValue):spec.defaultValue
          const hint=spec.description+' '+spec.effectHint
          return <div className="parameter" key={key}>
            <div className="param-title"><div title={hint}><strong>{spec.label}</strong><code>{native}</code></div>
            <button className="mini reset-param" title="复原默认值" aria-label={'复原 '+spec.label} disabled={!standard||key==='functionName'||JSON.stringify(value.value)===JSON.stringify(defaultValue)} onClick={()=>parameter(key,{type:value.type,value:structuredClone(defaultValue)} as DmxValue)}><RotateCcw/>复原</button></div>
            <ParamControl label={spec.label} spec={spec} value={value} onChange={v=>parameter(key,v)}/>
            {s.detailed&&<div className="param-hint"><p>{spec.description}</p><p>{spec.effectHint}</p></div>}
          </div>
        })}
      </details>)}
      {!groups.size&&<p className="empty">没有匹配的参数。</p>}
    </div>
  </aside>
}

