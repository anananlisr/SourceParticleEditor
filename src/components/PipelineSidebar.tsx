import {useEffect,useState} from 'react'
import {Boxes,Layers3,Plus,Copy,Trash2,Pencil,ChevronDown,ChevronUp,SlidersHorizontal,Activity,Sprout,Magnet,Box,Network,Waves,Search,ArrowUpRight,CornerUpLeft} from 'lucide-react'
import {pipelineNames,type ParticleChild} from '../types/pcf'
import {PIPELINE_META,getOperatorSpec} from '../data/sourceParticleCatalog'
import {useEditor,system,systemAction,nodeAction,select,ui} from '../state/editorStore'
import LibraryPanel from './LibraryPanel'
const icons=[Waves,Sprout,Activity,Magnet,Box,Layers3,Network]
export default function PipelineSidebar(){
  const s=useEditor(),sys=system(),[closed,setClosed]=useState<string[]>([])
  const [query,setQuery]=useState(''),[parentId,setParentId]=useState<string|null>(null)
  const trimmed=query.trim().toLowerCase()
  const systems=trimmed?s.doc.systems.filter(d=>d.name.toLowerCase().includes(trimmed)):s.doc.systems
  const parentSys=parentId&&parentId!==sys.id?s.doc.systems.find(d=>d.id===parentId):undefined
  useEffect(()=>{if(parentId&&!s.doc.systems.some(d=>d.id===parentId))setParentId(null)},[s.doc,parentId])
  const jumpChild=(childId:string)=>{setParentId(sys.id);setQuery('');select(childId)}
  return <aside className="sidebar"><div className="library-segments" aria-label="侧栏视图">
    <button aria-pressed={!s.libraryView} onClick={()=>ui({libraryView:false})}>当前粒子</button>
    <button aria-pressed={s.libraryView} onClick={()=>ui({libraryView:true})}>粒子库</button>
  </div>{s.libraryView?<LibraryPanel/>:<><section><div className="section-title"><Boxes/><h2>粒子系统</h2><small>{trimmed?`${systems.length} / ${s.doc.systems.length}`:s.doc.systems.length}</small><span className="spacer"/>{([['新增',Plus,'add'],['复制',Copy,'copy'],['重命名',Pencil,'name'],['删除',Trash2,'delete']] as const).map(([label,Icon,action])=><button key={action} className="mini" title={label+'系统'} aria-label={label+'系统'} disabled={action==='delete'&&s.doc.systems.length===1} onClick={()=>systemAction(action)}><Icon/></button>)}</div>
  <label className="search sys-search"><Search/><input type="search" aria-label="搜索粒子系统" placeholder="搜索粒子系统名称..." value={query} onChange={e=>setQuery(e.target.value)}/></label>
  {parentSys&&<button className="back-parent" title={'返回上级系统：'+parentSys.name} onClick={()=>{select(parentSys.id);setParentId(null)}}><CornerUpLeft/><span>返回上级：{parentSys.name}</span></button>}
  <div className="system-list">{systems.map(d=><button key={d.id} className={'system-row '+(s.id===d.id?'selected':'')} onClick={()=>{if(d.id!==s.id)setParentId(null);select(d.id)}}><span className="sys-icon"><Boxes/></span><span><b>{d.name}</b><small>{d.children.length} 个子系统 · 上限 {Number(d.properties.max_particles?.value??1000)}</small></span></button>)}{!systems.length&&<p className="empty">没有匹配的粒子系统。</p>}</div></section>
  <section className="tree"><div className="section-title"><Layers3/><h2>粒子管线</h2></div><button className={'base '+(s.target==='system'?'selected':'')} onClick={()=>select(sys.id)}><SlidersHorizontal/>系统基础属性</button>
  {pipelineNames.map((p,i)=>{const Icon=icons[i],expanded=!closed.includes(p);return <div className={'pipeline p'+i} key={p}><div className="group-head"><button aria-expanded={expanded} onClick={()=>setClosed(expanded?[...closed,p]:closed.filter(x=>x!==p))}><Icon/><strong>{PIPELINE_META[p].label}</strong><small>{sys[p].length}</small><ChevronDown className={expanded?'':'fold'}/></button><button className="mini" title={'添加'+PIPELINE_META[p].label} aria-label={'添加'+PIPELINE_META[p].label} onClick={()=>ui({modal:p})}><Plus/></button></div>
  {expanded&&sys[p].map((n,j)=>{const enabled=n.enabled&&(p!=='children'||!(n as ParticleChild).m_bDisableChild)
    const childTarget=p==='children'?s.doc.systems.find(x=>x.id===(n as ParticleChild).childRef):undefined
    const name=p==='children'?childTarget?.name??'未指定子系统':getOperatorSpec(n.functionName,p).label
    return <div key={n.id+':'+j} className={'node '+(s.target!=='system'&&s.target.nodeId===n.id?'selected':'')}><button className={'dot '+(enabled?'on':'')} title={enabled?'禁用节点':'启用节点'} aria-label={enabled?'禁用节点':'启用节点'} onClick={()=>nodeAction(p,n.id,'toggle')}/><button className="node-name" title={p==='children'?(childTarget?`点击选中属性；右侧按钮可跳转到「${childTarget.name}」`:'未指定子系统'):n.functionName} onClick={()=>select(sys.id,{pipeline:p,nodeId:n.id})}>{name}</button>{childTarget&&<button className="mini jump-child" title={'跳转到子系统：'+childTarget.name} aria-label={'跳转到子系统 '+childTarget.name} onClick={()=>jumpChild(childTarget.id)}><ArrowUpRight/></button>}<div className="node-actions">{([['上移',ChevronUp,'up'],['下移',ChevronDown,'down'],['复制',Copy,'copy'],['删除',Trash2,'delete']] as const).map(([l,I,a])=><button className="mini" key={a} title={l} aria-label={l} disabled={(a==='up'&&j===0)||(a==='down'&&j===sys[p].length-1)} onClick={()=>nodeAction(p,n.id,a)}><I/></button>)}</div></div>})}</div>})}</section></>}</aside>
}
