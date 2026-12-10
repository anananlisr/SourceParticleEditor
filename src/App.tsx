import {useEffect} from 'react'
import {CircleCheck,Layers3} from 'lucide-react'
import TopToolbar from './components/TopToolbar'
import PipelineSidebar from './components/PipelineSidebar'
import ParticleViewport from './components/ParticleViewport'
import InspectorPanel from './components/InspectorPanel'
import Modals from './components/Modals'
import {current,history,useEditor,probeDesktop,report} from './state/editorStore'
export default function App(){
  const s=useEditor()
  useEffect(()=>{ document.title=(s.dirty?'● ':'')+s.filename+' - MeowParticle' },[s.filename,s.dirty])
  useEffect(()=>{ void probeDesktop().catch(report) },[])
  useEffect(()=>{
    function keys(e:KeyboardEvent){
      if(current().modal || (e.target as HTMLElement).closest('input:not([type=range]),textarea,[contenteditable=true]'))return
      if((e.ctrlKey||e.metaKey)&&['z','y'].includes(e.key.toLowerCase())){e.preventDefault();history(e.key.toLowerCase()==='z'&&!e.shiftKey)}
    }
    function unload(e:BeforeUnloadEvent){if(current().dirty){e.preventDefault();e.returnValue=true}}
    window.addEventListener('keydown',keys);window.addEventListener('beforeunload',unload)
    return ()=>{window.removeEventListener('keydown',keys);window.removeEventListener('beforeunload',unload)}
  },[])
  return <div className="window"><TopToolbar/><main><PipelineSidebar/><ParticleViewport/><InspectorPanel/></main><footer data-error={s.message.startsWith('操作失败')}><CircleCheck/><span role="status">{s.message}</span><span className="spacer"/><Layers3/>{s.doc.systems.length} 个粒子系统</footer>{s.modal&&<Modals key={s.modal}/>}</div>
}
