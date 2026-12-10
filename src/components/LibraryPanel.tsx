import {useEffect,useRef,useState} from 'react'
import {Archive,ChevronRight,FileBox,Folder,FolderInput,FolderPlus,HardDrive,Pencil,RefreshCw,Save,Search,Trash2} from 'lucide-react'
import type {LibraryFile} from '../../server/particleLibrary'
import {current,imported,libraryRequest,LibraryRequestError,refreshLibrary,report,ui,useEditor} from '../state/editorStore'

export default function LibraryPanel(){
  const {libraryTree:tree,libraryFolder:folder}=useEditor()
  const [search,setSearch]=useState(''),[tag,setTag]=useState('')
  const [expansion,setExpansion]=useState<Record<string,boolean>>({}),[openMounts,setOpenMounts]=useState<string[]>([])
  const requestId=useRef(0)
  useEffect(()=>{void refreshLibrary().catch(report);return ()=>{requestId.current++}},[])
  const term=search.trim().toLowerCase()
  const matches=(file:LibraryFile)=>(!tag||file.tags.includes(tag))&&[file.relPath,...file.tags].some(x=>x.toLowerCase().includes(term))
  function toggle(list:string[],key:string){return list.includes(key)?list.filter(x=>x!==key):[...list,key]}
  async function openFile(file:LibraryFile,mountId?:string){
    const ticket=++requestId.current
    const query=new URLSearchParams({path:file.relPath})
    if(mountId)query.set('mountId',mountId)
    try{
      const bytes=await (await libraryRequest('file?'+query)).arrayBuffer()
      if(ticket===requestId.current && !current().modal)imported(bytes,file.name)
    }catch(err){if(ticket===requestId.current)report(err)}
  }
  async function remove(kind:'folder'|'file'|'mount',key:string,name:string){
    const prompt=kind==='mount'?'移除挂载「'+name+'」？磁盘中的原文件会保留。':'删除「'+name+'」？'
    if(!confirm(prompt))return
    const route=kind+'?'+new URLSearchParams({[kind==='mount'?'id':'path']:key})
    try{
      try {await libraryRequest(route,{method:'DELETE'})}
      catch(err){
        if(kind!=='folder'||!(err instanceof LibraryRequestError)||err.status!==409)throw err
        if(!confirm(err.message+'。确定永久删除「'+name+'」？'))return
        await libraryRequest(route+'&force=1',{method:'DELETE'})
      }
      await refreshLibrary()
      ui({message:kind==='mount'?'已移除挂载':'已删除 '+name})
    }catch(err){report(err)}
  }
  function fileRow(file:LibraryFile,mountId?:string){
    return <div className="lib-row" key={file.relPath}>
      <button className="lib-item" title={file.relPath} onClick={()=>void openFile(file,mountId)}><FileBox/><span><b>{file.name}</b><small>{file.folder||'库根目录'}</small>
        {!!file.tags.length&&<small>{file.tags.join(' · ')}</small>}{file.note&&<small>{file.note}</small>}</span></button>
      {!mountId&&<div className="lib-tools"><button className="mini" title="移动、重命名或编辑标签" aria-label={'整理 '+file.name} onClick={()=>ui({modal:'libraryFile',libraryFile:file.relPath})}><Pencil/></button>
      <button className="mini" aria-label={'删除 '+file.name} onClick={()=>void remove('file',file.relPath,file.name)}><Trash2/></button></div>}
    </div>
  }
  const activeFiles=tree?.files.filter(f=>(!folder||f.folder===folder||f.folder.startsWith(folder+'/'))&&matches(f))??[]
  const children=new Map<string,NonNullable<typeof tree>['folders']>()
  const visibleFolders=new Set<string>()
  function includeParents(rel:string){
    while(rel && !visibleFolders.has(rel)){
      visibleFolders.add(rel)
      rel=rel.split('/').slice(0,-1).join('/')
    }
  }
  if(term||tag){
    for(const file of tree?.files??[])if(matches(file))includeParents(file.folder)
    if(!tag)for(const f of tree?.folders??[])if(f.relPath.toLowerCase().includes(term))includeParents(f.relPath)
  }
  for(const f of tree?.folders??[]){
    if((term||tag)&&!visibleFolders.has(f.relPath))continue
    const parent=f.relPath.split('/').slice(0,-1).join('/')
    if(!children.has(parent))children.set(parent,[])
    children.get(parent)!.push(f)
  }
  function branches(parent:string):React.ReactNode{
    return children.get(parent)?.map(f=>{
      const rel=f.relPath, name=rel.split('/').at(-1)!,open=expansion[rel]??(Boolean(term||tag)||folder.startsWith(rel+'/'))
      const nested=children.has(rel)
      return <div className="lib-branch" key={rel}><div className={'lib-row '+(rel===folder?'selected':'')}>
        <button className="mini" aria-label={(open?'折叠 ':'展开 ')+name} aria-expanded={open} disabled={!nested} onClick={()=>setExpansion({...expansion,[rel]:!open})}><ChevronRight className={open?'turned':''}/></button>
        <button className="lib-folder" title={rel} onClick={()=>{ui({libraryFolder:rel});if(nested)setExpansion({...expansion,[rel]:true})}}><Folder/><span>{name}</span><small title={'直属 '+f.directCount+' 项'}>{f.totalCount}</small></button>
        <div className="lib-tools"><button className="mini" title="新建子分类" onClick={()=>ui({modal:'libraryNewFolder',libraryFolder:rel})}><FolderPlus/></button>
        <button className="mini" title="重命名或移动分类" onClick={()=>ui({modal:'libraryFolder',libraryFolder:rel})}><Pencil/></button>
        <button className="mini" title="删除分类" onClick={()=>void remove('folder',rel,rel)}><Trash2/></button></div></div>
        {open&&nested&&<div className="lib-subtree">{branches(rel)}</div>}</div>
    })
  }
  return <section className="lib-panel"><div className="lib-actions">
    <button onClick={()=>ui({modal:'libraryNewFolder'})}><FolderPlus/>新建分类</button>
    <button onClick={()=>ui({modal:'libraryImport'})}><FolderInput/>导入文件夹</button>
    <button onClick={()=>ui({modal:'librarySave'})}><Save/>存当前粒子</button>
    <button onClick={()=>void refreshLibrary().catch(report)}><RefreshCw/>刷新</button></div>
    <label className="search"><Search/><input type="search" aria-label="搜索粒子库" placeholder="搜索文件名、分类或标签" value={search} onChange={e=>setSearch(e.target.value)}/></label>
    {!!tree?.allTags.length&&<div className="lib-tags">{tree.allTags.map(t=><button key={t} aria-pressed={tag===t} onClick={()=>setTag(tag===t?'':t)}>{t}</button>)}</div>}
    {tag&&!tree?.allTags.includes(tag)&&<button onClick={()=>setTag('')}>清除标签筛选 · {tag}</button>}
    <button className={'lib-all '+(!folder?'selected':'')} onClick={()=>ui({libraryFolder:''})}><Archive/>全部粒子<small>{tree?.files.length??0}</small></button>
    {branches('')}
    <div className="section-title"><FileBox/><h2>{folder.split('/').at(-1)||'库内文件'}</h2><small>{activeFiles.length}</small></div>
    {activeFiles.map(f=>fileRow(f))}{!activeFiles.length&&<p className="empty">{tree?'没有符合条件的粒子文件。':'正在读取粒子库…'}</p>}
    <div className="section-title"><HardDrive/><h2>外部挂载</h2><small>只读</small></div>
    {tree?.mounts.map(m=>{
      const files=m.files.filter(f=>matches(f)||(!tag&&m.name.toLowerCase().includes(term)))
      const open=openMounts.includes(m.id)
      return <div key={m.id}><div className="lib-row"><button className="lib-folder" aria-expanded={open} title={m.dir} onClick={()=>setOpenMounts(toggle(openMounts,m.id))}><ChevronRight className={open?'turned':''}/><span>{m.name}</span><small>{m.files.length}</small></button>
        <button className="mini" title="移除挂载" onClick={()=>void remove('mount',m.id,m.name)}><Trash2/></button></div>
        {open&&<div className="lib-subtree">{files.map(f=>fileRow(f,m.id))}{!files.length&&<small>{m.error??'没有符合条件的粒子文件。'}</small>}</div>}</div>
    })}{tree&&!tree.mounts.length&&<p className="empty">从「导入文件夹」添加本机只读目录。</p>}
  </section>
}

