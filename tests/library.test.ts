import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import LibraryPanel from '../src/components/LibraryPanel'
import Modals from '../src/components/Modals'
import {current,ui,imported,parameter} from '../src/state/editorStore'
import {ParticleSimulator} from '../src/engine/ParticleSimulator'
import {afterAll,beforeAll,describe,it,expect,vi} from 'vitest'
import {promises as fs} from 'node:fs'
import path from 'node:path'
import type {AddressInfo} from 'node:net'
import {createServer,preview,type PreviewServer,type ViteDevServer} from 'vite'
import {sourceAssetPlugin} from '../server/sourceAssetPlugin'
import {defaultFolders,type LibraryTree} from '../server/particleLibrary'
import {createPreset} from '../src/data/presets'
import {encodeDmxBinary,decodeDmxBinary} from '../src/formats/dmxBinary'
import {pcfDocumentToDmx,dmxToPcfDocument} from '../src/formats/pcfAdapter'

describe('本地粒子库 HTTP 接口',()=>{
  let fixture:string, root:string, source:string, base:string, productionBase:string
  let dev:ViteDevServer, production:PreviewServer
  const bytes=new Uint8Array(encodeDmxBinary(pcfDocumentToDmx(createPreset('campfire_blaze'))))
  const api=(url:string,opts?:RequestInit)=>fetch(base+url,opts)
  const json=(url:string,method:string,body:object)=>api(url,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
  const save=(folder:string,name:string,tags='')=>api('file?'+new URLSearchParams({folder,name,tags}),{
    method:'POST',headers:{'Content-Type':'application/octet-stream'},body:bytes})
  const tree=async():Promise<LibraryTree>=>(await api('tree')).json()
  const remove=(kind:string,rel:string,force=false)=>api(kind+'?'+new URLSearchParams({path:rel,force:force?'1':'0'}),{method:'DELETE'})
  beforeAll(async()=>{
    const cache=path.resolve('node_modules/.cache')
    await fs.mkdir(cache,{recursive:true})
    fixture=await fs.mkdtemp(path.join(cache,'library-test-'))
    root=path.join(fixture,'library')
    source=path.join(fixture,'outside')
    await fs.mkdir(path.join(source,'inner'),{recursive:true})
    await fs.writeFile(path.join(source,'flame.pcf'),bytes)
    await fs.writeFile(path.join(source,'inner/flame.pcf'),Buffer.from('second'))
    await fs.writeFile(path.join(source,'notes.txt'),'skip')
    const options={root:fixture,configFile:false as const,logLevel:'error' as const}
    dev=await createServer({...options,plugins:[sourceAssetPlugin({},root)],server:{host:'127.0.0.1',port:0,hmr:false}})
    await dev.listen()
    base='http://127.0.0.1:'+(dev.httpServer!.address() as AddressInfo).port+'/api/library/'
    production=await preview({...options,plugins:[sourceAssetPlugin({},root)],preview:{host:'127.0.0.1',port:0}})
    productionBase='http://127.0.0.1:'+(production.httpServer.address() as AddressInfo).port+'/api/library/'
  })
  afterAll(async()=>{
    await Promise.all([dev?.close(),production?.close()])
    if(fixture && path.dirname(fixture)===path.resolve('node_modules/.cache') && path.basename(fixture).startsWith('library-test-'))
      await fs.rm(fixture,{recursive:true,force:true})
  })
  it('初始化五个默认分类，dev 与 preview 共用同一元数据',async()=>{
    const data=await tree()
    expect(data.root).toBe(root)
    expect(data.folders.map(f=>f.relPath).sort()).toEqual([...defaultFolders].sort())
    expect(await (await fetch(productionBase+'tree')).json()).toEqual(data)
    expect(JSON.parse(await fs.readFile(path.join(root,'.library-meta.json'),'utf8'))).toEqual({files:{},mounts:[]})
  })
  it('分类重命名、移动时迁移全部后代标签，并保护非空分类',async()=>{
    expect((await json('folder','POST',{name:'场景'})).status).toBe(200)
    expect((await json('folder','POST',{parentPath:'场景',name:'细节'})).status).toBe(200)
    expect((await save('场景/细节','night.pcf','夜晚')).status).toBe(200)
    expect((await json('folder','PATCH',{path:'场景',newName:'关卡',targetParent:'未分类'})).status).toBe(200)
    const data=await tree()
    expect(data.folders).toContainEqual({relPath:'未分类/关卡',directCount:0,totalCount:1})
    expect(data.folders).toContainEqual({relPath:'未分类/关卡/细节',directCount:1,totalCount:1})
    expect(data.files).toContainEqual(expect.objectContaining({relPath:'未分类/关卡/细节/night.pcf',tags:['夜晚']}))
    expect((await json('folder','PATCH',{path:'未分类/关卡',targetParent:'未分类/关卡/细节'})).status).toBe(400)
    expect((await remove('folder','未分类/关卡')).status).toBe(409)
    expect((await remove('folder','未分类/关卡',true)).status).toBe(200)
    expect((await tree()).allTags).not.toContain('夜晚')
    await json('folder','POST',{name:'空目录'})
    expect((await remove('folder','空目录')).status).toBe(200)
  })
  it('自动建目录、二进制往返、跨分类移动和重命名、持久化标签备注及删除',async()=>{
    const original='测试/子类/first.pcf', dest='能量与魔法/蓝光.pcf'
    expect(await (await save('测试/子类','first.pcf','初始')).json()).toEqual({relPath:original})
    expect((await json('file','PATCH',{path:original,newName:'蓝光.pcf',targetFolder:'能量与魔法',tags:['蓝色','蓝色','光束'],note:'适合夜景'})).status).toBe(200)
    const meta=JSON.parse(await fs.readFile(path.join(root,'.library-meta.json'),'utf8'))
    expect(meta.files[dest]).toEqual({tags:['蓝色','光束'],note:'适合夜景'})
    expect(meta.files[original]).toBeUndefined()
    const data=await fetch(productionBase+'file?'+new URLSearchParams({path:dest}))
    expect(data.headers.get('Content-Type')).toBe('application/octet-stream')
    const body=new Uint8Array(await data.arrayBuffer())
    expect(body).toEqual(bytes)
    expect(dmxToPcfDocument(decodeDmxBinary(body)).systems[0].name).toBe('campfire_blaze')
    expect((await tree()).allTags).toContain('光束')
    expect((await remove('file',dest)).status).toBe(200)
    expect(JSON.parse(await fs.readFile(path.join(root,'.library-meta.json'),'utf8')).files[dest]).toBeUndefined()
  })
  it('复制导入可保留层级或平铺，碰撞追加序号，原文件保持可读',async()=>{
    async function copy(targetFolder:string,preserveSubdirs:boolean){
      return (await json('import-folder','POST',{mode:'copy',sourceDir:source,targetFolder,preserveSubdirs})).json()
    }
    const nested=await copy('复制',true)
    expect(nested).toMatchObject({imported:2,skipped:1})
    expect(nested.files.sort()).toEqual(['复制/flame.pcf','复制/inner/flame.pcf'])
    await save('平铺','flame.pcf')
    const flat=await copy('平铺',false)
    expect(flat.files.sort()).toEqual(['平铺/flame (1).pcf','平铺/flame (2).pcf'])
    expect(await fs.readFile(path.join(root,'平铺/flame.pcf'))).toEqual(Buffer.from(bytes))
    expect(await fs.readFile(path.join(source,'inner/flame.pcf'),'utf8')).toBe('second')
  })
  it('复制包含点号前缀的普通分类和粒子文件',async()=>{
    const hidden=path.join(fixture,'dot-source')
    await fs.mkdir(path.join(hidden,'.effects'),{recursive:true})
    await fs.writeFile(path.join(hidden,'.effects/.beam.pcf'),bytes)
    const result=await (await json('import-folder','POST',{mode:'copy',sourceDir:hidden,targetFolder:'隐藏资源'})).json()
    expect(result.files).toEqual(['隐藏资源/.effects/.beam.pcf'])
    expect((await tree()).files.some(f=>f.relPath===result.files[0])).toBe(true)
  })
  it('浏览器逐文件上传与并发同名保存均不会覆盖',async()=>{
    const results=await Promise.all([save('上传/sub','abc.pcf','蓝'),save('上传/sub','abc.pcf','红')])
    const paths=await Promise.all(results.map(async r=>(await r.json()).relPath))
    expect(paths.sort()).toEqual(['上传/sub/abc (1).pcf','上传/sub/abc.pcf'])
    expect((await tree()).files.filter(f=>paths.includes(f.relPath)).flatMap(f=>f.tags).sort()).toEqual(['红','蓝'])
    expect((await json('file','PATCH',{path:paths[0],newName:'abc.pcf'})).status).toBe(409)
  })
  it('挂载可递归浏览与预览，禁止写入和删除，卸载只移除索引',async()=>{
    const result=await (await json('import-folder','POST',{mode:'mount',sourceDir:source,name:'外部特效'})).json()
    expect(result.count).toBe(2)
    const mountId=result.mount.id
    expect((await tree()).mounts[0].files.map(f=>f.relPath).sort()).toEqual(['flame.pcf','inner/flame.pcf'])
    const route='file?'+new URLSearchParams({path:'inner/flame.pcf',mountId})
    expect(await (await api(route)).text()).toBe('second')
    expect((await api(route,{method:'DELETE'})).status).toBe(403)
    expect((await json(route,'PATCH',{newName:'x.pcf'})).status).toBe(403)
    expect((await api('mount?id='+mountId,{method:'DELETE'})).status).toBe(200)
    expect((await tree()).mounts).toEqual([])
    expect((await api(route)).status).toBe(404)
    expect(await fs.readFile(path.join(source,'inner/flame.pcf'),'utf8')).toBe('second')
  })
  it('使用库内 PCF 打开编辑器，保留未保存确认，已载入的系统可推进仿真',async()=>{
    const rel=(await (await save('预览','烟火.pcf')).json()).relPath
    const buffer=await (await api('file?'+new URLSearchParams({path:rel}))).arrayBuffer()
    parameter('max_particles',{type:'int',value:16})
    const previous=current().doc
    try {
      const confirm=vi.fn(()=>false)
      vi.stubGlobal('confirm',confirm)
      imported(buffer,'烟火.pcf')
      expect(confirm).toHaveBeenCalledOnce()
      expect(current().doc).toBe(previous)
      expect(current().dirty).toBe(true)
      confirm.mockReturnValue(true)
      imported(buffer,'烟火.pcf')
      expect(current().dirty).toBe(false)
      expect(current().filename).toBe('烟火.pcf')
      const sim=new ParticleSimulator(current().doc,current().id)
      sim.step(.5)
      expect(sim.activeParticles).toBeGreaterThan(0)
    } finally {vi.unstubAllGlobals()}
    ui({libraryTree:await tree(),libraryView:true,libraryFolder:'预览'})
    expect(renderToStaticMarkup(createElement(LibraryPanel))).toContain('烟火.pcf')
    ui({modal:'libraryImport'})
    expect(renderToStaticMarkup(createElement(Modals))).toContain('本机路径导入 / 挂载')
    ui({modal:'librarySave'})
    expect(renderToStaticMarkup(createElement(Modals))).toContain('分类标签')
    ui({modal:null})
  })
  it('拒绝路径穿越、绝对路径、根目录删除和跨源写入',async()=>{
    for(const raw of ['../outside.pcf','..\\outside.pcf','/absolute.pcf','C:\\Windows\\evil.pcf']){
      expect((await api('file?path='+encodeURIComponent(raw))).status).toBe(400)
      expect((await remove('file',raw)).status).toBe(400)
    }
    expect((await remove('folder','',true)).status).toBe(400)
    expect((await save('../outside','bad.pcf')).status).toBe(400)
    expect((await save('','../bad.pcf')).status).toBe(400)
    expect((await api('folder',{method:'POST',headers:{origin:'https://example.invalid','content-type':'application/json'},body:'{"name":"bad"}'})).status).toBe(403)
    expect((await json('import-folder','POST',{mode:'copy',sourceDir:fixture})).status).toBe(400)
  })
  it('目录链接不能用于读取、导入写入或递归删除外部文件',async()=>{
    const link=path.join(root,'链接')
    await fs.symlink(source,link,'junction')
    expect((await api('file?path='+encodeURIComponent('链接/flame.pcf'))).status).toBe(403)
    expect((await save('链接/新分类','bad.pcf')).status).toBe(403)
    expect((await remove('folder','链接',true)).status).toBe(403)
    expect((await tree()).files.some(f=>f.relPath.startsWith('链接/'))).toBe(false)
    expect(await fs.readFile(path.join(source,'flame.pcf'))).toEqual(Buffer.from(bytes))
    await fs.unlink(link)
  })
})

