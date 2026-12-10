import { useSyncExternalStore } from 'react'
import { PRESETS, createPreset, type PresetId } from '../data/presets'
import { createOperatorNode, getNativeFunctionName, getNativeParamKey } from '../data/sourceParticleCatalog'
import { decodeDmxBinary, encodeDmxBinary } from '../formats/dmxBinary'
import { dmxToPcfDocument, pcfDocumentToDmx } from '../formats/pcfAdapter'
import { pipelineNames, type DmxValue, type ParticleChild, type ParticleOperatorNode, type ParticleSystemDef, type PcfDocument, type PipelineName } from '../types/pcf'
import type { ParticleViewportEngine } from '../engine/ParticleViewportEngine'

type Target = 'system' | {pipeline: PipelineName; nodeId: string}
type Snapshot = {doc: PcfDocument; id: string; target: Target}
export type LibraryModal = 'libraryImport'|'librarySave'|'libraryFile'|'libraryFolder'|'libraryNewFolder'
export type Modal = LibraryModal| 'pcfs'|'materials'|'config'|'export'|'json'|PipelineName|null
const doc = createPreset(PRESETS[0].id)
let state = {doc, id:doc.systems[0].id, target:'system' as Target, filename:'campfire_blaze.pcf', preset:PRESETS[0].id as string,
  libraryView:false, libraryFolder:'', libraryFile:'', libraryTree:null as import('../../server/particleLibrary').LibraryTree|null,
  desktop:null as boolean|null, exporting:false, assetRevision:0, dirty:false, detailed:true, message:'编辑器已就绪', modal:null as Modal, undo:false, redo:false}
let documentGeneration = 0
let saved = doc
const past: Snapshot[] = [], future: Snapshot[] = []
let gesture: PcfDocument | null = null
export function beginGesture(){gesture=state.doc}
export function endGesture(){gesture=null}
const listeners = new Set<()=>void>()
const subscribe = (fn:()=>void) => { listeners.add(fn); return ()=>{ listeners.delete(fn) } }
export const current = ()=>state
export const useEditor = ()=>useSyncExternalStore(subscribe,current,current)
export let viewport: ParticleViewportEngine|null = null
export function attach(engine:typeof viewport) { viewport=engine }
export function ui(change:Partial<typeof state>) {
  const old=state
  state={...state,...change}
  if(old.doc!==state.doc) viewport?.syncDocument(state.doc)
  if(old.id!==state.id) viewport?.simulator.setRootSystem(state.id)
  listeners.forEach(f=>f())
}
export function system(){return state.doc.systems.find(s=>s.id===state.id)!}
const snapshot=():Snapshot=>({doc:state.doc,id:state.id,target:state.target})
function restore(s:Snapshot) {ui({...s,dirty:s.doc!==saved,undo:!!past.length,redo:!!future.length})}
function commit(systems:ParticleSystemDef[],id=state.id,target=state.target){
  if(!gesture || gesture===state.doc){
    past.push(snapshot())
    if(past.length>160) past.shift()
  }
  future.length=0
  restore({doc:{...state.doc,systems},id,target})
}
export function history(back:boolean){
  endGesture()
  const from=back?past:future, to=back?future:past
  const next=from.pop()
  if(next){to.push(snapshot());restore(next)}
}
export function select(id:string,target:Target='system'){endGesture();ui({id,target})}
function replace(doc:PcfDocument,filename:string,preset=''){
  if(!doc.systems.length) throw Error('文件中没有可编辑的粒子系统')
  if(state.dirty && !confirm('当前文档有未保存的修改，仍要打开另一份文档吗？')) return
  endGesture()
  past.length=future.length=0
  documentGeneration++
  saved=doc
  ui({doc,id:doc.systems[0].id,target:'system',filename,preset,undo:false,redo:false,dirty:false,modal:null,message:'已打开 '+filename})
}
export function preset(id:PresetId){replace(createPreset(id),id+'.pcf',id)}
export function imported(bytes:ArrayBuffer,name:string){
  let graph
  if(/\.json$/i.test(name)){
    graph=JSON.parse(new TextDecoder().decode(bytes),(_,v)=>v?.$bytes ? Uint8Array.from(v.$bytes) : v)
    graph=decodeDmxBinary(encodeDmxBinary(graph))
  } else graph=decodeDmxBinary(bytes)
  replace(dmxToPcfDocument(graph),name)
}
export const binary=()=>new Uint8Array(encodeDmxBinary(pcfDocumentToDmx(state.doc)))
export function markSaved(document:PcfDocument,name:string){
  saved=document;ui({dirty:state.doc!==saved,filename:name,message:'已导出 '+name})
}
export function download(json=false){
  const name=state.filename.replace(/\.(pcf|json)$/i,'')+(json?'.json':'.pcf')
  const data=json?JSON.stringify(pcfDocumentToDmx(state.doc),(_,v)=>v instanceof Uint8Array?{$bytes:[...v]}:v,2):binary()
  const url=URL.createObjectURL(new Blob([data],{type:json?'application/json':'application/octet-stream'}))
  const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
  markSaved(state.doc,name)
}
export async function probeDesktop() {
  const response=await fetch('/api/desktop/capabilities',{headers:{Accept:'application/json'}})
  // Vite may serve an HTML fallback for unknown routes.
  if(response.status===404 || (response.ok && !response.headers.get('content-type')?.includes('application/json'))){
    ui({desktop:false})
    return
  }
  if(!response.ok)throw Error('无法读取桌面导出设置')
  ui({desktop:(await response.json()).desktop===true})
}
async function desktopDialog(route:string,options:RequestInit={}):Promise<{canceled:boolean;path:string|null;warning?:string}>{
  const response=await fetch('/api/desktop/'+route,{...options,method:'POST'})
  const result=await response.json()
  if(!response.ok)throw Error(result.error??'桌面对话框操作失败')
  return result
}
export async function pickExportFolder(){
  const result=await desktopDialog('pick-folder')
  return result.canceled?null:result.path
}
type PickerWindow=Window & {
  showSaveFilePicker?:(opts:object)=>Promise<FileSystemFileHandle>
  showDirectoryPicker?:(opts:object)=>Promise<FileSystemDirectoryHandle>
}
export async function exportPcf(mode:'save'|'folder'='save'){
  if(state.exporting || state.desktop===null)return false
  const name=state.filename.replace(/\.(pcf|json)$/i,'')+'.pcf'
  const snapshot=state.doc,generation=documentGeneration
  ui({exporting:true})
  try{
    let target=name, warning=''
    if(state.desktop){
      const result=await desktopDialog('export-pcf?'+new URLSearchParams({name,mode}),{
        headers:{'Content-Type':'application/octet-stream'},body:binary(),
      })
      if(result.canceled || !result.path)return false
      target=result.path
      warning=result.warning??''
    }else{
      const browser=window as PickerWindow
      let handle:FileSystemFileHandle
      if(mode==='save' && browser.showSaveFilePicker){
        handle=await browser.showSaveFilePicker({id:'pcf-export',suggestedName:name,
          types:[{description:'Source 粒子文件',accept:{'application/octet-stream':['.pcf']}}]})
      }else if(mode==='folder' && browser.showDirectoryPicker){
        const dir=await browser.showDirectoryPicker({id:'pcf-export',mode:'readwrite'})
        try {
          await dir.getFileHandle(name)
          if(!confirm('替换「'+dir.name+'/'+name+'」？'))return false
        }catch(error){if(!(error instanceof DOMException && error.name==='NotFoundError'))throw error}
        handle=await dir.getFileHandle(name,{create:true})
      }else{
        download()
        return true
      }
      const data=new Uint8Array(encodeDmxBinary(pcfDocumentToDmx(snapshot)))
      const writer=await handle.createWritable()
      await writer.write(data)
      await writer.close()
      target=handle.name
    }
    if(generation===documentGeneration) markSaved(snapshot,target.split(/[\\/]/).at(-1)!)
    ui({message:'已导出 '+target+(warning?' · '+warning:'')})
    return true
  }catch(error){
    if(error instanceof DOMException && error.name==='AbortError')return false
    throw error
  }finally{ui({exporting:false})}
}
export function systemAction(action:'add'|'copy'|'name'|'delete'){
  const sys=system(), systems=state.doc.systems
  endGesture()
  if(action==='delete'){
    if(systems.length===1 || !confirm('删除系统「'+sys.name+'」？')) return
    const next=systems.filter(s=>s!==sys).map(s=>({...s,children:s.children.filter(c=>c.childRef!==sys.id)}))
    commit(next,next[0].id,'system');return
  }
  const name=prompt('粒子系统名称',action==='name'?sys.name:action==='copy'?sys.name+'_copy':'particle_system')?.trim()
  if(!name)return
  if(action==='name'){commit(systems.map(s=>s===sys?{...s,name}:s));return}
  const copy:ParticleSystemDef=action==='add'?{
    id:crypto.randomUUID(),name,properties:{max_particles:{type:'int',value:1000}},extraAttributes:{},
    emitters:[],initializers:[],operators:[],forces:[],constraints:[],renderers:[],children:[],
  }:{...structuredClone(sys),id:crypto.randomUUID(),name}
  if(action==='copy'){
    const newIds=new Map<string,string>()
    function copyNodes<T extends ParticleOperatorNode>(nodes:T[]):T[]{
      return nodes.map(node=>{
        const id=newIds.get(node.id)??crypto.randomUUID()
        newIds.set(node.id,id)
        return {...node,id}
      })
    }
    for(const p of pipelineNames)Object.assign(copy,{[p]:copyNodes<ParticleOperatorNode>(copy[p])})
  }
  commit([...systems,copy],copy.id,'system')
}
function changePipeline(p:PipelineName,nodes:ParticleOperatorNode[],target=state.target){
  commit(state.doc.systems.map(s=>s.id===state.id?{...s,[p]:nodes}:s),state.id,target)
}
export function addNode(p:PipelineName,name:string){
  endGesture()
  const node=createOperatorNode(name)
  if(p==='children'){
    const other=state.doc.systems.find(s=>s.id!==state.id)
    Object.assign(node,{name:'子系统',childRef:other?.id??null,delay:0,m_bEndCap:false,m_bDisableChild:false,params:{}})
  }else{
    const native=getNativeFunctionName(name)
    node.params=Object.fromEntries(Object.entries(node.params).map(([k,v])=>[getNativeParamKey(name,k),v]))
    node.name=node.functionName=native
  }
  changePipeline(p,[...system()[p],node],{pipeline:p,nodeId:node.id});ui({modal:null})
}
export function nodeAction(p:PipelineName,id:string,action:'up'|'down'|'copy'|'delete'|'toggle'){
  endGesture()
  const nodes:ParticleOperatorNode[]=[...system()[p]],i=nodes.findIndex(n=>n.id===id),n=nodes[i]
  if(!n)return
  let target=state.target
  if(action==='up'||action==='down'){const j=i+(action==='up'?-1:1);if(!nodes[j])return;[nodes[i],nodes[j]]=[nodes[j],n]}
  endGesture()
  if(action==='delete'){nodes.splice(i,1);if(target!=='system'&&target.nodeId===id)target='system'}
  if(action==='copy'){const copy={...structuredClone(n),id:crypto.randomUUID()};nodes.splice(i+1,0,copy);target={pipeline:p,nodeId:copy.id}}
  if(action==='toggle'){
    const child=n as ParticleChild
    const enabled=p==='children'?!(n.enabled&&!child.m_bDisableChild):!n.enabled
    const flag=p==='children'?(Object.hasOwn(n.params,'disable child')&&!Object.hasOwn(n.params,'m_bDisableChild')?'disable child':'m_bDisableChild'):'m_bDisableOperator'
    const values={...n.params,[flag]:n.params[flag]?.type==='int'?{type:'int' as const,value:Number(!enabled)}:{type:'bool' as const,value:!enabled}}
    if(p==='children'&&enabled&&values.m_bDisableOperator)values.m_bDisableOperator={type:'bool',value:false}
    commit(state.doc.systems.map(sys=>{
      const linked=sys[p].map(node=>node.id===id?{...node,params:values,enabled,...(p==='children'?{m_bDisableChild:!enabled}:{})}:node)
      return {...sys,[p]:linked}
    }),state.id,target)
    return
  }
  changePipeline(p,nodes,target)
}
export function parameter(key:string,value:DmxValue){
  const target=state.target,sys=system()
  if(target==='system'){
    const field=Object.hasOwn(sys.extraAttributes,key)?'extraAttributes':'properties'
    commit(state.doc.systems.map(s=>s===sys?{...s,[field]:{...s[field],[key]:value}}:s));return
  }
  // A DMX operator may be referenced by several systems. Update every occurrence of its ID.
  const mapped=state.doc.systems.map(s=>{
    let result=s
    for(const p of pipelineNames){
      if(!s[p].some(n=>n.id===target.nodeId))continue
      result={...result,[p]:s[p].map(n=>{
        if(n.id!==target.nodeId)return n
        const next={...n,params:{...n.params,[key]:value}}
        if(key==='functionName')next.functionName=String(value.value)
        if(key==='m_bDisableOperator')next.enabled=!value.value
        if(p==='children'){
          const child=next as ParticleChild
          if(key==='child'&&value.type==='element')child.childRef=value.value
          if(key==='delay')child.delay=Number(value.value)
          if(['m_bEndCap','end cap effect'].includes(key))child.m_bEndCap=!!value.value
          if(['m_bDisableChild','disable child'].includes(key)){
            child.m_bDisableChild=!!value.value
            if(!value.value && !child.enabled){
              child.enabled=true
              child.params.m_bDisableOperator={type:'bool',value:false}
            }
          }
        }
        return next
      })}
    }
    return result
  })
  commit(mapped)
}
export async function request(route:string,options?:RequestInit){
  const res=await fetch('/api/source/'+route,options)
  if(!res.ok)throw Error(res.status===404?'未找到资源，请检查游戏目录和资源路径':res.status===403?'目录或资源路径超出允许范围':'请求失败，请检查路径与文件格式（'+res.status+'）')
  return res
}
export function report(error:unknown){ui({message:'操作失败 · '+(error instanceof Error?error.message:String(error))})}

export class LibraryRequestError extends Error {
  constructor(readonly status:number,message:string){super(message)}
}
export async function libraryRequest(route:string,options?:RequestInit){
  const response=await fetch('/api/library/'+route,options)
  if(!response.ok){
    const result=await response.json()
    throw new LibraryRequestError(response.status,result.error)
  }
  return response
}
export function libraryJson(route:string,method:string,body:object){
  return libraryRequest(route,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
}
let treeTicket=0
export async function refreshLibrary(){
  const ticket=++treeTicket
  const tree:import('../../server/particleLibrary').LibraryTree=await (await libraryRequest('tree')).json()
  if(ticket===treeTicket){
    const folder=state.libraryFolder
    ui({libraryTree:tree,libraryFolder:tree.folders.some(f=>f.relPath===folder)?folder:''})
  }
}

