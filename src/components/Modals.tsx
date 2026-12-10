import {useEffect,useMemo,useRef,useState,type FormEvent,type ReactNode} from 'react'
import {createPortal} from 'react-dom'
import {Download,File,FolderOpen,HardDrive,Image,Search,X} from 'lucide-react'
import {getNativeFunctionName,ALL_OPERATOR_SPECS,PIPELINE_META} from '../data/sourceParticleCatalog'
import {pcfDocumentToDmx} from '../formats/pcfAdapter'
import type {DmxElement,ElementRef,PcfDocument} from '../types/pcf'
import {TextureManager,type MaterialTexture} from '../engine/textureManager'
import {viewport} from '../state/editorStore'
import {libraryRequest,libraryJson,refreshLibrary,type LibraryModal} from '../state/editorStore'
import {addNode,binary,pickExportFolder,exportPcf,current,download,imported,markSaved,parameter,request,ui,useEditor} from '../state/editorStore'

type Asset={path:string;size:number;source?:string}
type Config={gameRoot:string;exportDir:string|null;mountedVpks:string[];vpkFileCount:number;mountedGmas?:string[];gmaFileCount?:number}
const titles={pcfs:'本机 GMod PCF',materials:'本机材质与贴图',config:'游戏目录配置',export:'导出 PCF',json:'导入 / 导出 JSON'}
const errorText=(e:unknown)=>e instanceof Error?e.message:String(e)
const close=()=>ui({modal:null})

export default function Modals(){
  const {modal}=useEditor()
  return modal?.startsWith('library')?<LibraryDialog kind={modal as LibraryModal}/>:<SourceDialog/>
}
function SourceDialog(){
  const s=useEditor(), modal=s.modal!
  const ref=useRef<HTMLDialogElement>(null),input=useRef<HTMLInputElement>(null)
  const [query,setQuery]=useState(''),[assets,setAssets]=useState<Asset[]>([])
  const [config,setConfig]=useState<Config>({gameRoot:'',exportDir:null,mountedVpks:[],vpkFileCount:0})
  const [target,setTarget]=useState('particles')
  const [path,setPath]=useState(s.filename.replace(/\.(pcf|json)$/i,'')+'.pcf')
  const [loading,setLoading]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const [ready,setReady]=useState(false)
  const filter=query.trim().toLowerCase()
  const assetBrowser=modal==='pcfs'||modal==='materials'
  const pipeline=modal in PIPELINE_META?modal as keyof typeof PIPELINE_META:null
  const entries=pipeline==='children'?[{functionName:'child',label:'引用子系统',summary:'从当前文档选择另一套粒子系统，配置延时和结束阶段触发。'}]:
    ALL_OPERATOR_SPECS.filter(op=>op.pipeline===pipeline)
  const visible=assets.filter(a=>a.path.toLowerCase().includes(filter))
  useEffect(()=>{ref.current?.showModal()},[])
  const search=modal==='materials'?filter:''
  useEffect(()=>{
    if(!assetBrowser&&modal!=='config'&&modal!=='export')return
    const abort=new AbortController()
    setLoading(true);setError('');setAssets([])
    const timer=setTimeout(async ()=>{
      try{
        const route=assetBrowser?modal+(modal==='materials'?'?q='+encodeURIComponent(search):''):'config'
        const data=await (await request(route,{signal:abort.signal})).json()
        if(abort.signal.aborted)return
        if(assetBrowser)setAssets(data as Asset[])
        else{setConfig(data as Config);setReady(true)}
      }catch(e){if(!abort.signal.aborted)setError(errorText(e))}
      finally{if(!abort.signal.aborted)setLoading(false)}
    },modal==='materials'?180:0)
    return ()=>{clearTimeout(timer);abort.abort()}
  },[modal,assetBrowser,search])
  async function perform(task:()=>void|Promise<void>){
    setBusy(true);setError('')
    try{await task()}catch(e){setError(errorText(e))}
    finally{setBusy(false)}
  }
  function choose(a:Asset){
    void perform(async ()=>{
      if(modal==='pcfs'){
        const response=await request('pcf?path='+encodeURIComponent(a.path))
        imported(await response.arrayBuffer(),a.path.split('/').at(-1)!)
      }else{
        parameter('material',{type:'string',value:a.path.replace(/^materials\//,'').replace(/\.vmt$/i,'')})
        ui({modal:null,message:'已应用 '+a.path})
      }
    })
  }
  function browseExportDir(){
    void perform(async()=>{
      const folder=await pickExportFolder()
      if(!folder)return
      if(modal==='export'){
        await request('config',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({exportDir:folder})})
        setTarget('export')
      }
      setConfig(c=>({...c,exportDir:folder}))
    })
  }
  function submit(e:FormEvent){
    e.preventDefault()
    void perform(async ()=>{
      if(modal==='config'){
        const response=await request('config',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({gameRoot:config.gameRoot.trim(),exportDir:config.exportDir?.trim()||null})})
        await response.json()
        ui({modal:null,assetRevision:current().assetRevision+1,message:'游戏目录已更新'})
        return
      }
      const name=path.trim().replaceAll('\\','/').replace(/\.pcf$/i,'')+'.pcf'
      if(!confirm('写入「'+name+'」？已有同名文件将被覆盖。'))return
      const doc=current().doc
      await request('pcf?target='+target+'&path='+encodeURIComponent(name),{method:'POST',
        headers:{'Content-Type':'application/octet-stream'},body:binary()})
      markSaved(doc,name.split('/').at(-1)!)
      close()
    })
  }
  return <dialog ref={ref} className="modal" aria-labelledby="modal-title" onCancel={e=>{e.preventDefault();if(!busy)close()}}>
    <div className="modal-head"><h2 id="modal-title">{pipeline?'添加起源粒子模块':titles[modal as keyof typeof titles]}</h2><button className="icon" title="关闭" aria-label="关闭" disabled={busy} onClick={close}><X/></button></div>
    <div className="modal-body">
      {(pipeline||assetBrowser)&&<label className="search"><Search/><input autoFocus type="search" aria-label={pipeline?'搜索模块':'搜索资源'} placeholder={pipeline?'搜索中文、英文或用途':'筛选资源路径'} value={query} onChange={e=>setQuery(e.target.value)}/></label>}
      {pipeline&&<><p className="modal-intro">{PIPELINE_META[pipeline].label} · {PIPELINE_META[pipeline].stageHint}</p>
        <div className="asset-list">{entries.filter(op=>[op.label,op.functionName,op.summary].some(v=>v.toLowerCase().includes(filter))).map(op=>
          <button key={op.functionName} className="asset" onClick={()=>addNode(pipeline,op.functionName)}><div><b>{op.label}</b><code>{getNativeFunctionName(op.functionName)}</code><small>{op.summary}</small></div></button>)}
          {!entries.some(op=>[op.label,op.functionName,op.summary].some(v=>v.toLowerCase().includes(filter)))&&<p className="empty">没有匹配的模块。</p>}</div></>}
      {assetBrowser&&<><div className="modal-intro asset-head"><span>{loading?'正在扫描本机目录…':visible.length+' 个条目'}</span><button disabled={busy} onClick={()=>ui({modal:'config'})}><HardDrive/>游戏目录</button></div>
        <div className="asset-list">{visible.map(a=><button key={a.path} className="asset" disabled={busy} onClick={()=>choose(a)}>{modal==='pcfs'?<File/>:<Image/>}<div><b>{a.path.split('/').at(-1)}</b><code>{a.path}</code><small>{a.source && a.source!=='disk'?a.source:'磁盘'}</small></div><small>{(a.size/1024).toFixed(1)} KB</small></button>)}
          {!loading&&!visible.length&&!error&&<p className="empty">没有找到匹配的资源。</p>}</div>
        {modal==='materials'&&assets.length===500&&<p className="modal-intro">最多显示 500 项，可继续缩小搜索范围。</p>}</>}
      {modal==='json'&&<><p className="modal-intro">JSON 保留粒子系统、起源键名和其他 DMX 元素，可再次导入编辑。</p>
        <div className="modal-actions"><button disabled={busy} onClick={()=>input.current?.click()}><FolderOpen/>导入 JSON</button><button className="primary" onClick={()=>void perform(()=>{download(true);close()})}><Download/>下载 JSON</button></div>
        <input hidden ref={input} type="file" accept=".json" onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void perform(async()=>imported(await file.arrayBuffer(),file.name))}}/></>}
      {(modal==='config'||modal==='export')&&loading&&<p className="modal-intro">正在读取本机配置…</p>}
      {(modal==='config'||modal==='export')&&ready&&<form onSubmit={submit}>
        {modal==='config'?<>
          <label>Source 游戏目录<input required value={config.gameRoot} onChange={e=>setConfig({...config,gameRoot:e.target.value})}/></label>
          <label>自定义导出目录（可选）<input value={config.exportDir??''} onChange={e=>setConfig({...config,exportDir:e.target.value})} placeholder="输入已存在的本机绝对路径"/></label>
          <details><summary>当前已挂载 {config.mountedVpks.length} 个 VPK · {config.vpkFileCount.toLocaleString()} 个资源</summary>
            <ol>{config.mountedVpks.map((name,i)=><li key={i}><code>{name}</code></li>)}</ol>
          </details>
          <details><summary>已索引 {config.mountedGmas?.length??0} 个 GMA · {(config.gmaFileCount??0).toLocaleString()} 个资源</summary>
            <ol>{config.mountedGmas?.map((name,i)=><li key={i}>{name}</li>)}</ol>
          </details>
          <small>配置在本地服务运行期间生效。</small>
        </>:<>
          <label>保存位置<select value={target} onChange={e=>setTarget(e.target.value)}><option value="particles">游戏 particles 目录</option><option value="export" disabled={!config.exportDir}>自定义导出目录</option></select></label>
          <code>{target==='export'?config.exportDir:config.gameRoot+'\\particles'}</code>
          <label>文件名或相对路径<input required value={path} onChange={e=>setPath(e.target.value)}/></label>
        </>}
        {s.desktop&&<button type="button" disabled={busy} onClick={browseExportDir}><FolderOpen/>选择导出文件夹…</button>}
        <div className="modal-actions">{modal==='export'&&<button type="button" disabled={busy} onClick={()=>ui({modal:'config'})}>游戏目录</button>}
          <button className="primary" disabled={busy}>{busy?'正在保存…':modal==='config'?'应用目录':'写入本机'}</button></div>
      </form>}
      {modal==='export'&&<div className="modal-actions"><button disabled={busy||s.desktop===null||s.exporting} onClick={()=>void perform(async()=>{if(await exportPcf())close()})}><Download/>导出 PCF</button></div>}
      {error&&<p className="modal-error" role="alert">{error}</p>}
    </div>
  </dialog>
}


const splitTags=(value:string)=>[...new Set(value.split(/[,，\n]/).map(t=>t.trim()).filter(Boolean))]
const folderOf=(rel:string)=>rel.split('/').slice(0,-1).join('/')
const inFolder=(folder:string,name:string)=>[folder,name].filter(Boolean).join('/')
const libraryTitles:Record<LibraryModal,string>={librarySave:'保存到粒子库',libraryFile:'整理粒子文件',libraryImport:'导入粒子文件夹',libraryNewFolder:'新建分类',libraryFolder:'整理分类'}
function LibraryDialog({kind}:{kind:LibraryModal}){
  const {libraryFolder,libraryFile,libraryTree:tree,filename}=useEditor()
  const editing=tree?.files.find(f=>f.relPath===libraryFile)
  const folderEdit=kind==='libraryFolder',folderCreate=kind==='libraryNewFolder',fileEdit=kind==='libraryFile',isImport=kind==='libraryImport'
  const ref=useRef<HTMLDialogElement>(null)
  const [dest,setDest]=useState(fileEdit?folderOf(libraryFile):folderEdit?folderOf(libraryFolder):libraryFolder)
  const [name,setName]=useState(folderEdit?libraryFolder.split('/').at(-1)!:folderCreate?'':fileEdit?editing?.name??'':filename.replace(/\.(pcf|json)$/i,'')+'.pcf')
  const [tags,setTags]=useState(fileEdit?editing?.tags.join('，')??'':''),[note,setNote]=useState(fileEdit?editing?.note??'':'')
  const [tab,setTab]=useState<'browser'|'local'>('browser'),[mode,setMode]=useState<'copy'|'mount'>('copy')
  const [source,setSource]=useState(''),[mountName,setMountName]=useState(''),[preserve,setPreserve]=useState(true)
  const [files,setFiles]=useState<File[]>([]),[total,setTotal]=useState(0),[done,setDone]=useState(0)
  const [error,setError]=useState(''),[busy,setBusy]=useState(false)
  const mount=isImport&&tab==='local'&&mode==='mount'
  useEffect(()=>{
    ref.current?.showModal()
    void refreshLibrary().catch(e=>setError(errorText(e)))
  },[])
  const subdir=(file:File)=>file.webkitRelativePath.split('/').slice(1,-1).join('/')
  const subdirs=[...new Set(files.map(subdir).filter(Boolean))]
  const recommend=[...new Set([...(tree?.allTags??[]),'火焰','烟雾','能量','爆炸','天气'])].slice(0,18)
  async function submit(e:FormEvent){
    e.preventDefault()
    if(busy)return
    setBusy(true);setError('')
    let selected=dest.trim().replaceAll('\\','/'),message=''
    try{
      if(folderEdit||folderCreate){
        const result=folderEdit?await libraryJson('folder','PATCH',{path:libraryFolder,newName:name.trim(),targetParent:selected}):
          await libraryJson('folder','POST',{parentPath:selected,name:name.trim()})
        selected=(await result.json()).relPath
        message='已保存分类 '+selected
      }else if(fileEdit){
        if(!editing)throw Error('文件已移动或删除，请刷新粒子库')
        const response=await libraryJson('file','PATCH',{path:libraryFile,targetFolder:selected,newName:name.trim(),tags:splitTags(tags),note})
        message='已整理 '+(await response.json()).relPath
      }else if(!isImport){
        const doc=current().doc
        const query=new URLSearchParams({folder:selected,name:name.trim(),tags:splitTags(tags).join(','),note})
        const response=await libraryRequest('file?'+query,{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:binary()})
        const rel=(await response.json()).relPath
        markSaved(doc,rel.split('/').at(-1))
        message='已存入粒子库 · '+rel
      }else if(tab==='local'){
        const response=await libraryJson('import-folder','POST',{mode,sourceDir:source.trim(),name:mountName.trim(),targetFolder:selected,preserveSubdirs:preserve})
        const result=await response.json()
        message=mount?'已挂载 '+result.mount.name+' · '+result.count+' 个粒子':'已导入 '+result.imported+' 个粒子，跳过 '+result.skipped+' 项'
        if(mount)selected=''
      }else{
        if(!files.length)throw Error('所选文件夹没有 .pcf 文件')
        for(let i=done;i<files.length;i++){
          const f=files[i],folder=preserve?inFolder(selected,subdir(f)):selected
          const query=new URLSearchParams({folder,name:f.name})
          await libraryRequest('file?'+query,{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:f})
          setDone(i+1)
        }
        message='已导入 '+files.length+' 个粒子，跳过 '+(total-files.length)+' 个其他文件'
      }
      ui({libraryView:true,libraryFolder:selected,modal:null,message})
      await refreshLibrary().catch(e=>ui({message:message+'；列表刷新失败 · '+errorText(e)}))
    }catch(e){setError(errorText(e))}
    finally{setBusy(false)}
  }
  const locked=busy||(isImport&&tab==='browser'&&done>0)
  return <dialog ref={ref} className="modal library-dialog" aria-labelledby="library-dialog-title" onCancel={e=>{e.preventDefault();if(!busy)close()}}>
    <div className="modal-head"><h2 id="library-dialog-title">{libraryTitles[kind]}</h2><button className="icon" disabled={busy} aria-label="关闭" onClick={close}><X/></button></div>
    <div className="modal-body"><form onSubmit={submit}>
      {isImport&&<><div className="library-segments"><button type="button" disabled={locked} aria-pressed={tab==='browser'} onClick={()=>setTab('browser')}>浏览器选择文件夹</button>
        <button type="button" disabled={locked} aria-pressed={tab==='local'} onClick={()=>setTab('local')}>本机路径导入 / 挂载</button></div>
        {tab==='browser'?<>
          <label key="browser-pick">选择文件夹（推荐）<input key="browser-file-input" type="file" multiple ref={el=>{el?.setAttribute('webkitdirectory','')}} disabled={busy}
            onChange={e=>{const chosen=Array.from(e.target.files??[]);setTotal(chosen.length);setFiles(chosen.filter(f=>/\.pcf$/i.test(f.name)));setDone(0);setError('')}}/></label>
          <div className="lib-summary"><b>{files.length} 个粒子文件</b> · {subdirs.length} 个子目录
            {subdirs.length>0&&<details><summary>查看目录结构</summary>{subdirs.map(dir=><code key={dir}>{dir}</code>)}</details>}
            {total>0&&<small>选中 {total} 个文件，将跳过 {total-files.length} 个其他文件。</small>}</div>
        </>:<>
          <label key="local-path">本机文件夹路径<input key="local-path-input" required disabled={busy} value={source} onChange={e=>setSource(e.target.value)} placeholder="输入完整的本机目录路径"/></label>
          <label>导入方式<select disabled={busy} value={mode} onChange={e=>setMode(e.target.value as typeof mode)}><option value="copy">复制到粒子库整理</option><option value="mount">仅挂载引用（只读）</option></select></label>
          {mount&&<label>挂载名称<input disabled={busy} value={mountName} onChange={e=>setMountName(e.target.value)} placeholder="默认使用原文件夹名称"/></label>}
        </>}
      </>}
      {!mount&&<label>{folderCreate||folderEdit?'上级分类':'目标分类'}
        {folderCreate||folderEdit?<select value={dest} disabled={busy} onChange={e=>setDest(e.target.value)}><option value="">粒子库根目录</option>
          {tree?.folders.filter(f=>!folderEdit||(f.relPath!==libraryFolder&&!f.relPath.startsWith(libraryFolder+'/'))).map(f=><option key={f.relPath}>{f.relPath}</option>)}</select>:
          <><input list="library-folders" disabled={locked} value={dest} onChange={e=>setDest(e.target.value)} placeholder="根目录 · 选择已有分类或输入新分类"/>
          <datalist id="library-folders">{tree?.folders.map(f=><option key={f.relPath} value={f.relPath}/>)}</datalist></>}
      </label>}
      {isImport&&!mount&&<label className="lib-check"><input type="checkbox" checked={preserve} disabled={locked} onChange={e=>setPreserve(e.target.checked)}/>保留原目录结构</label>}
      {!isImport&&<label>{folderCreate||folderEdit?'分类名称':'PCF 文件名'}<input required disabled={busy} value={name} onChange={e=>setName(e.target.value)}/></label>}
      {(kind==='librarySave'||fileEdit)&&<>
        <label>分类标签<textarea value={tags} disabled={busy} onChange={e=>setTags(e.target.value)} placeholder="用逗号或回车分隔"/></label>
        <div className="lib-tags">{recommend.map(t=><button type="button" key={t} disabled={busy} aria-pressed={splitTags(tags).includes(t)}
          onClick={()=>{const selected=splitTags(tags);setTags((selected.includes(t)?selected.filter(x=>x!==t):[...selected,t]).join('，'))}}>{t}</button>)}</div>
        <label>备注<textarea disabled={busy} value={note} onChange={e=>setNote(e.target.value)} placeholder="记录用途、来源或调参说明"/></label></>}
      {isImport&&tab==='browser'&&done>0&&<small role="status">已写入 {done} / {files.length} 个粒子文件</small>}
      {error&&<p className="modal-error" role="alert">{error}</p>}
      <div className="modal-actions"><button type="button" disabled={busy} onClick={close}>关闭</button>
        <button className="primary" disabled={busy||(isImport&&tab==='browser'&&!files.length)}>{busy?'正在处理…':isImport?(mount?'挂载目录':done?'继续导入':'开始导入'):'保存'}</button></div>
    </form></div>
  </dialog>
}


function InspectionDialog({title,onClose,children}:{title:string;onClose:()=>void;children:ReactNode}) {
  const dialog=useRef<HTMLDialogElement>(null)
  useEffect(()=>{dialog.current?.showModal()},[])
  return createPortal(<dialog ref={dialog} className="modal inspection-dialog" aria-label={title}
    onKeyDown={e=>e.stopPropagation()} onCancel={e=>{e.preventDefault();onClose()}}>
    <div className="modal-head"><h2>{title}</h2><button className="icon" onClick={onClose} aria-label="关闭"><X/></button></div>
    <div className="modal-body">{children}</div>
  </dialog>,document.body)
}

function ElementBranch({element,index,parents}:{element:DmxElement;index:Map<string,DmxElement>;parents:string[]}) {
  const [opened,setOpened]=useState(false)
  const path=[...parents,element.id]
  function reference(ref:ElementRef,i:number) {
    if (typeof ref!=='string') return <code key={i}>{ref===null?'空引用':'外部引用 · '+ref.stub}</code>
    const target=index.get(ref)
    if (!target || path.includes(ref)) return <code key={i}>{target?'循环引用':'未解析引用'} · {ref}</code>
    return <ElementBranch key={i} element={target} index={index} parents={path}/>
  }
  return <details className="dmx-element" onToggle={e=>setOpened(e.currentTarget.open)}>
    <summary><strong>{element.name||'未命名'}</strong> <code>{element.type}</code> <small>{element.id}</small></summary>
    {opened&&<dl>{Object.entries(element.attributes).map(([key,attr])=><div key={key}>
      <dt>{key} <small>{attr.type}</small></dt>
      <dd>{attr.type==='element'?reference(attr.value,0):attr.type==='element[]'?
        (attr.value.length?attr.value.map(reference):'[]'):
        <code>{JSON.stringify(attr.value,(_,v)=>v instanceof Uint8Array?Array.from(v):v)}</code>}</dd>
    </div>)}</dl>}
  </details>
}

export function DmxTreeDialog({doc,onClose}:{doc:PcfDocument;onClose:()=>void}) {
  const elements=useMemo(()=>pcfDocumentToDmx(doc).elements,[doc])
  const index=useMemo(()=>new Map(elements.map(e=>[e.id,e])),[elements])
  const [query,setQuery]=useState('')
  const filter=query.trim().toLowerCase()
  return <InspectionDialog title="DMX 元素树" onClose={onClose}>
    <label className="search"><Search/><input type="search" placeholder="按元素名、类型或 UUID 搜索" aria-label="筛选 DMX 元素" value={query} onChange={e=>setQuery(e.target.value)}/></label>
    <p className="modal-intro">{elements.length} 个元素 · 展开属性可沿引用查看子元素</p>
    {elements.filter(e=>[e.name,e.type,e.id].some(v=>v.toLowerCase().includes(filter))).map(e=>
      <ElementBranch key={e.id} element={e} index={index} parents={[]}/>)}
  </InspectionDialog>
}

function TextureInspector({surface}:{surface:MaterialTexture}) {
  const image=surface.texture.image
  const source=useMemo(()=>{
    const canvas=document.createElement('canvas')
    canvas.width=image.width; canvas.height=image.height
    const ctx=canvas.getContext('2d')!
    if (image.data) {
      const pixels=ctx.createImageData(image.width,image.height)
      pixels.data.set(image.data)
      ctx.putImageData(pixels,0,0)
    } else ctx.drawImage(image,0,0)
    return canvas
  },[image])
  const atlas=useRef<HTMLCanvasElement>(null),crop=useRef<HTMLCanvasElement>(null)
  const [sequence,setSequence]=useState(0),[frame,setFrame]=useState(0)
  const seq=surface.sheet?.sequences[sequence]
  const selected=seq?.frames[frame]
  useEffect(()=>{
    const canvas=atlas.current!, ctx=canvas.getContext('2d')!
    ctx.clearRect(0,0,source.width,source.height)
    ctx.drawImage(source,0,0)
    function rect(uv:number[]) {
      return [uv[0]*source.width,uv[1]*source.height,(uv[2]-uv[0])*source.width,(uv[3]-uv[1])*source.height] as const
    }
    ctx.lineWidth=Math.max(1,source.width/700)
    ctx.strokeStyle='#63ccd8'
    for (const f of seq?.frames??[]) ctx.strokeRect(...rect(f.uv))
    if (!selected || !crop.current) return
    ctx.strokeStyle='#ffbd60';ctx.lineWidth*=2;ctx.strokeRect(...rect(selected.uv))
    const [x,y,w,h]=rect(selected.uv)
    crop.current.width=Math.max(1,Math.round(w));crop.current.height=Math.max(1,Math.round(h))
    crop.current.getContext('2d')!.drawImage(source,x,y,w,h,0,0,crop.current.width,crop.current.height)
  },[source,seq,selected])
  const formats:Record<number,string>={0:'RGBA8888',1:'ABGR8888',2:'RGB888',3:'BGR888',5:'I8',6:'IA88',8:'A8',11:'ARGB8888',12:'BGRA8888',13:'DXT1',14:'DXT3',15:'DXT5',16:'BGRX8888',20:'DXT1_ONEBITALPHA'}
  return <>
    <p>{source.width} × {source.height} · {surface.format===undefined?'图像':formats[surface.format]??surface.format} · {surface.material?.shader??'无 VMT'} · {{normal:'透明混合',additive:'加法混合',opaque:'不透明'}[surface.blend]}</p>
    <p className="modal-intro">{surface.status}{surface.material&&' · 自发光 '+(surface.material.addSelf??0)+' · 亮度倍率 '+(surface.material.overbrightFactor??1)+' · 帧间混合'+(surface.material.blendFrames===false?'关闭':'开启')}</p>
    {seq&&<div className="sheet-controls">
      <label>序列 <select value={sequence} onChange={e=>{setSequence(+e.target.value);setFrame(0)}}>
        {surface.sheet!.sequences.map((s,i)=><option key={i} value={i}>{s.seqNum} · {s.frames.length} 帧</option>)}</select></label>
      <button disabled={frame===0} onClick={()=>setFrame(frame-1)}>上一帧</button>
      <label>帧 <input type="range" aria-label="精灵帧" min={0} max={seq.frames.length-1} value={frame} onChange={e=>setFrame(+e.target.value)}/></label>
      <span>{frame+1} / {seq.frames.length}</span>
      <button disabled={frame+1===seq.frames.length} onClick={()=>setFrame(frame+1)}>下一帧</button>
    </div>}
    <div className="sheet-images"><figure><figcaption>完整贴图</figcaption><canvas ref={atlas} width={source.width} height={source.height}/></figure>
    {selected&&<figure><figcaption>序列 {seq!.seqNum} · 第 {frame+1} 帧</figcaption><canvas ref={crop}/></figure>}</div>
  </>
}

export function TextureSheetDialog({path,onClose}:{path:string;onClose:()=>void}) {
  const [surface,setSurface]=useState<MaterialTexture>(),[error,setError]=useState('')
  useEffect(()=>{
    let active=true
    const manager=viewport?null:new TextureManager()
    const pending=viewport?viewport.inspectTexture(path):manager!.load(path)
    pending.then(result=>{
      if (!active) return
      if (result.status.startsWith('材质读取失败')) setError(result.status)
      else setSurface(result)
    },err=>{if(active)setError(errorText(err))})
    return ()=>{active=false;manager?.dispose()}
  },[path])
  return <InspectionDialog title="贴图与精灵帧" onClose={onClose}>
    <code>{path}</code>
    {error?<p role="alert">{error}</p>:surface?<TextureInspector surface={surface}/>:<p>正在解码贴图…</p>}
  </InspectionDialog>
}
