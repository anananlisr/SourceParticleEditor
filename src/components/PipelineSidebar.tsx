import {useState} from 'react'
import {Boxes,Layers3,Plus,Copy,Trash2,Pencil,ChevronDown,ChevronUp,SlidersHorizontal,Activity,Sprout,Magnet,Box,Network,Waves} from 'lucide-react'
import {pipelineNames,type ParticleChild} from '../types/pcf'
import {PIPELINE_META,getOperatorSpec} from '../data/sourceParticleCatalog'
import {useEditor,system,systemAction,nodeAction,select,ui} from '../state/editorStore'
import LibraryPanel from './LibraryPanel'
const icons=[Waves,Sprout,Activity,Magnet,Box,Layers3,Network]
export default function PipelineSidebar(){
  const s=useEditor(),sys=system(),[closed,setClosed]=useState<string[]>([])
  return <aside className="sidebar"><div className="library-segments" aria-label="侧栏视图">
    <button aria-pressed={!s.libraryView} onClick={()=>ui({libraryView:false})}>当前粒子</button>
    <button aria-pressed={s.libraryView} onClick={()=>ui({libraryView:true})}>粒子库</button>
  </div>{s.libraryView?<LibraryPanel/>:<><section><div className="section-title"><Boxes/><h2>粒子系统</h2><small>{s.doc.systems.length}</small><span className="spacer"/>{([['新增',Plus,'add'],['复制',Copy,'copy'],['重命名',Pencil,'name'],['删除',Trash2,'delete']] as const).map(([label,Icon,action])=><button key={action} className="mini" title={label+'系统'} aria-label={label+'系统'} disabled={action==='delete'&&s.doc.systems.length===1} onClick={()=>systemAction(action)}><Icon/></button>)}</div>
  <div className="system-list">{s.doc.systems.map(d=><button key={d.id} className={'system-row '+(s.id===d.id?'selected':'')} onClick={()=>select(d.id)}><span className="sys-icon"><Boxes/></span><span><b>{d.name}</b><small>{d.children.length} 个子系统 · 上限 {Number(d.properties.max_particles?.value??1000)}</small></span></button>)}</div></section>
  <section className="tree"><div className="section-title"><Layers3/><h2>粒子管线</h2></div><button className={'base '+(s.target==='system'?'selected':'')} onClick={()=>select(sys.id)}><SlidersHorizontal/>系统基础属性</button>
  {pipelineNames.map((p,i)=>{const Icon=icons[i],expanded=!closed.includes(p);return <div className={'pipeline p'+i} key={p}><div className="group-head"><button aria-expanded={expanded} onClick={()=>setClosed(expanded?[...closed,p]:closed.filter(x=>x!==p))}><Icon/><strong>{PIPELINE_META[p].label}</strong><small>{sys[p].length}</small><ChevronDown className={expanded?'':'fold'}/></button><button className="mini" title={'添加'+PIPELINE_META[p].label} aria-label={'添加'+PIPELINE_META[p].label} onClick={()=>ui({modal:p})}><Plus/></button></div>
  {expanded&&sys[p].map((n,j)=>{const enabled=n.enabled&&(p!=='children'||!(n as ParticleChild).m_bDisableChild)
    const name=p==='children'?s.doc.systems.find(x=>x.id===(n as ParticleChild).childRef)?.name??'未指定子系统':getOperatorSpec(n.functionName,p).label
    return <div key={n.id+':'+j} className={'node '+(s.target!=='system'&&s.target.nodeId===n.id?'selected':'')}><button className={'dot '+(enabled?'on':'')} title={enabled?'禁用节点':'启用节点'} aria-label={enabled?'禁用节点':'启用节点'} onClick={()=>nodeAction(p,n.id,'toggle')}/><button className="node-name" title={n.functionName} onClick={()=>select(sys.id,{pipeline:p,nodeId:n.id})}>{name}</button><div className="node-actions">{([['上移',ChevronUp,'up'],['下移',ChevronDown,'down'],['复制',Copy,'copy'],['删除',Trash2,'delete']] as const).map(([l,I,a])=><button className="mini" key={a} title={l} aria-label={l} disabled={(a==='up'&&j===0)||(a==='down'&&j===sys[p].length-1)} onClick={()=>nodeAction(p,n.id,a)}><I/></button>)}</div></div>})}</div>})}</section></>}</aside>
}
