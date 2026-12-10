import {useEffect,useRef,useState} from 'react'
import {DmxTreeDialog} from './Modals'
import {UpdateDialog,type UpdateInfo} from './ModelAttachPanel'
import {FolderOpen,HardDrive,Download,Braces,Undo2,Redo2,Settings2,BookOpen,FolderInput,LibraryBig,ListTree,RefreshCw} from 'lucide-react'
import {PRESETS,type PresetId} from '../data/presets'
import {useEditor,ui,preset,imported,history,report,exportPcf} from '../state/editorStore'

export default function TopToolbar(){
  const s=useEditor(),file=useRef<HTMLInputElement>(null),menu=useRef<HTMLDivElement>(null)
  const [tree,setTree]=useState(false)
  const [updateOpen,setUpdateOpen]=useState(false),[updateLoading,setUpdateLoading]=useState(false),[updateInfo,setUpdateInfo]=useState<UpdateInfo|null>(null)
  async function checkUpdate(openModal=false){
    if(openModal)setUpdateOpen(true)
    setUpdateLoading(true)
    try{
      const r=await fetch('/api/app/update-check')
      const data=await r.json() as UpdateInfo
      setUpdateInfo(data)
    }catch(e){
      setUpdateInfo({currentVersion:'1.1.0',latestVersion:'1.1.0',hasUpdate:false,releaseUrl:'https://github.com/anananlisr/SourceParticleEditor/releases',downloadUrl:'https://github.com/anananlisr/SourceParticleEditor/releases',error:'检查更新失败：'+(e instanceof Error?e.message:String(e))})
    }finally{setUpdateLoading(false)}
  }
  useEffect(()=>{void checkUpdate(false)},[])
  const unavailable=s.desktop===null||s.exporting
  return <header><nav className="editor-toolbar" aria-label="编辑工具栏">
    <img className="app-logo" src="/app-icon.png" alt="MeowParticle" title="MeowParticle" draggable={false}/>
    <span className="filename" title={s.filename}>{s.dirty&&<i className="dirty" aria-label="尚未保存"/>}<span>{s.filename}</span></span>
    <label className="preset"><select aria-label="内置预设" value={s.preset} onChange={e=>preset(e.target.value as PresetId)}>
      <option value="" disabled>自定义文档</option>{PRESETS.map(p=><option key={p.id} value={p.id}>{p.label}</option>)}</select></label>
    <button title="打开 PCF" onClick={()=>file.current?.click()}><FolderOpen/><span>打开 PCF</span></button>
    <button title="本机 GMod PCF" onClick={()=>ui({modal:'pcfs'})}><HardDrive/><span>本机 GMod PCF</span></button>
    <button title="导入文件夹" onClick={()=>ui({modal:'libraryImport'})}><FolderInput/><span>导入文件夹</span></button>
    <span className="spacer"/>
    <button className="icon" title="撤销（Ctrl+Z）" disabled={!s.undo} onClick={()=>history(true)}><Undo2/></button>
    <button className="icon" title="重做（Ctrl+Y）" disabled={!s.redo} onClick={()=>history(false)}><Redo2/></button>
    <button title="DMX 元素树" onClick={()=>setTree(true)}><ListTree/><span>DMX 元素树</span></button>
    <button title="导入 / 导出 JSON" onClick={()=>ui({modal:'json'})}><Braces/><span>JSON</span></button>
    <button title="存入粒子库" onClick={()=>ui({modal:'librarySave'})}><LibraryBig/><span>存入粒子库</span></button>
    <div className="split"><button className="primary" disabled={unavailable} onClick={()=>void exportPcf().catch(report)}><Download/>导出 PCF</button>
      <button className="primary" popoverTarget="export-options" title="更多导出方式" aria-label="更多导出方式" onClick={e=>{
        const bounds=e.currentTarget.getBoundingClientRect()
        if(menu.current){menu.current.style.top=bounds.bottom+4+'px';menu.current.style.left=Math.max(4,bounds.right-180)+'px'}
      }}>▾</button></div>
    <button className="icon" title={s.detailed?'详细中文说明（已开启）':'详细中文说明（已关闭）'} aria-pressed={s.detailed} onClick={()=>ui({detailed:!s.detailed})}><BookOpen/></button>
    <button className="icon" title="游戏目录" onClick={()=>ui({modal:'config'})}><Settings2/></button>
    <button className="icon update-btn" title={updateInfo?.hasUpdate?`发现新版本 v${updateInfo.latestVersion}（点击查看）`:'检查更新'} onClick={()=>void checkUpdate(true)}><RefreshCw/>{updateInfo?.hasUpdate&&<i className="update-dot" aria-label="有新版本"/>}</button>
  </nav>
  <div ref={menu} id="export-options" popover="auto" className="export-options">
    <button disabled={unavailable} onClick={()=>{menu.current?.hidePopover();void exportPcf('folder').catch(report)}}>选择文件夹导出…</button>
    <button onClick={()=>{menu.current?.hidePopover();ui({modal:'config'})}}>配置导出目录</button>
    <button onClick={()=>{menu.current?.hidePopover();ui({modal:'export'})}}>写入游戏或已配置目录…</button>
  </div>
  {tree&&<DmxTreeDialog doc={s.doc} onClose={()=>setTree(false)}/>}
  {updateOpen&&<UpdateDialog info={updateInfo} loading={updateLoading} onRefresh={()=>void checkUpdate(true)} onClose={()=>setUpdateOpen(false)}/>}
  <input hidden type="file" accept=".pcf" ref={file} onChange={async e=>{const f=e.target.files?.[0];e.target.value='';if(f)try{imported(await f.arrayBuffer(),f.name)}catch(err){report(err)}}}/></header>
}
