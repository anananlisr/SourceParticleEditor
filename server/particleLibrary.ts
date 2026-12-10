import { randomUUID } from 'node:crypto'
import { constants, promises as fs } from 'node:fs'
import path from 'node:path'

export class LibraryError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}
function fail(status: number, message: string): never { throw new LibraryError(status, message) }
function code(error: unknown, name: string) { return (error as NodeJS.ErrnoException).code === name }
export const defaultFolders = ['火焰与烟雾', '能量与魔法', '爆炸与冲击', '环境与天气', '未分类']
type Fields = Record<string, unknown>
type Annotation = { tags: string[]; note?: string }
type Mount = { id: string; name: string; dir: string; addedAt: string }
type Meta = { files: Record<string, Annotation>; mounts: Mount[] }
export interface LibraryFile extends Annotation { relPath: string; folder: string; name: string; size: number; mtime: string }
export interface LibraryFolder { relPath: string; directCount: number; totalCount: number }
export interface LibraryTree {
  root: string; folders: LibraryFolder[]; files: LibraryFile[]; allTags: string[]
  mounts: (Mount & {files: LibraryFile[]; error?: string})[]
}
const parent = (rel: string) => rel.split('/').slice(0,-1).join('/')
const leaf = (rel: string) => rel.split('/').at(-1)!
const join = (dir: string, name: string) => dir ? dir+'/'+name : name
const internalName=(name:string)=>/^(?:\.library-meta\.json$|\.(?:meta|delete)-[0-9a-f-]{36}$)/i.test(name)
function segment(input: unknown): string {
  if (typeof input !== 'string' || !input || internalName(input) || /[. ]$|[<>:"/\\|?*\x00-\x1f]/.test(input)
    || /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(input)) fail(400,'名称含有非法字符或保留名称')
  return input
}
function relative(input: unknown, rootAllowed = false): string {
  if (rootAllowed && (input === '' || input === undefined)) return ''
  if (typeof input !== 'string') fail(400,'请指定库内相对路径')
  return input.replaceAll('\\','/').split('/').map(segment).join('/')
}
function pcf(name: unknown) {
  const value = segment(name)
  if (!/\.pcf$/i.test(value)) fail(400,'文件扩展名必须为 .pcf')
  return value
}
function contains(base: string, target: string) {
  const rel = path.relative(base,target)
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..'+path.sep)
}
async function stat(file: string) {
  try { return await fs.lstat(file) }
  catch (err) { if (code(err,'ENOENT')) return undefined; throw err }
}
// Check each component before descending, including missing directories created during import.
async function directory(base: string, rel: string, create = false) {
  let dir = base
  for (const name of rel ? rel.split('/') : []) {
    dir = path.join(dir,name)
    let info = await stat(dir)
    if (!info && create) { await fs.mkdir(dir); info = await fs.lstat(dir) }
    if (!info) fail(404,'分类目录不存在')
    if (info.isSymbolicLink() || !info.isDirectory() || !contains(base,await fs.realpath(dir))) fail(403,'目录路径不可用或超出允许范围')
  }
  return dir
}
async function existingFile(base: string, rel: string) {
  const dir = await directory(base,parent(rel))
  const file = path.join(dir,pcf(leaf(rel)))
  const info = await stat(file)
  if (!info) fail(404,'粒子文件不存在')
  if (!info.isFile() || info.isSymbolicLink() || !contains(base,await fs.realpath(file))) fail(403,'粒子文件路径不可用')
  return file
}
function annotations(fields: Fields, old: Annotation = {tags:[]}): Annotation {
  const tags = fields.tags ?? old.tags, note = fields.note ?? old.note
  if (!Array.isArray(tags) || tags.some(t=>typeof t !== 'string') || (note !== undefined && typeof note !== 'string')) fail(400,'标签须为文本列表，备注须为文本')
  return {tags:[...new Set<string>(tags.map(t=>t.trim()).filter(Boolean))],note:note as string|undefined}
}
async function scan(base: string, meta: Meta['files'] = {}) {
  const files: LibraryFile[] = [], folders: LibraryFolder[] = []
  let skipped = 0
  async function walk(rel: string): Promise<number> {
    const dir = await directory(base,rel)
    const entries = await fs.readdir(dir,{withFileTypes:true})
    entries.sort((a,b)=>a.name.localeCompare(b.name,'zh-CN'))
    const folder = {relPath:rel,directCount:0,totalCount:0}
    if (rel) folders.push(folder)
    for (const entry of entries) {
      if (internalName(entry.name) || entry.isSymbolicLink()) {skipped++;continue}
      const child = join(rel,entry.name)
      if (entry.isDirectory()) folder.totalCount += await walk(child)
      else if (entry.isFile() && /\.pcf$/i.test(entry.name)) {
        const info = await fs.stat(await existingFile(base,child))
        files.push({relPath:child,folder:rel,name:entry.name,size:info.size,mtime:info.mtime.toISOString(),tags:meta[child]?.tags??[],note:meta[child]?.note??''})
        folder.directCount++
      } else skipped++
    }
    folder.totalCount += folder.directCount
    return folder.totalCount
  }
  await walk('')
  return {files,folders,skipped}
}
const queues = new Map<string,Promise<void>>()
export class ParticleLibrary {
  readonly root: string
  constructor(root = path.resolve('particle_library')) { this.root = path.resolve(root) }

  // Both middleware modes use the same mutation order for a given library.
  run<T>(task:(meta:Meta)=>Promise<T>):Promise<T> {
    const result = (queues.get(this.root) ?? Promise.resolve()).then(async()=>{
      await fs.mkdir(this.root,{recursive:true})
      if ((await fs.lstat(this.root)).isSymbolicLink() || path.relative(this.root,await fs.realpath(this.root)) !== '') fail(403,'粒子库根目录不能是链接')
      const file = path.join(this.root,'.library-meta.json')
      const info = await stat(file)
      let meta:Meta
      if (info) {
        if (!info.isFile() || info.isSymbolicLink()) fail(403,'元数据文件不能是链接')
        meta = JSON.parse(await fs.readFile(file,'utf8'))
      } else {
        for (const name of defaultFolders) await directory(this.root,name,true)
        meta = {files:{},mounts:[]}
        await this.persist(meta)
      }
      return task(meta)
    })
    queues.set(this.root,result.then(()=>{},()=>{}))
    return result
  }
  private async persist(meta:Meta) {
    const stage = path.join(this.root,'.meta-'+randomUUID())
    try {
      await fs.writeFile(stage,JSON.stringify(meta,null,2),{flag:'wx'})
      await fs.rename(stage,path.join(this.root,'.library-meta.json'))
    } finally { await fs.rm(stage,{force:true}) }
  }
  async tree(meta:Meta):Promise<LibraryTree> {
    const {files,folders} = await scan(this.root,meta.files)
    const mounts = await Promise.all(meta.mounts.map(async mount=>{
      try {
        await this.checkMount(mount)
        return {...mount,files:(await scan(mount.dir)).files}
      } catch { return {...mount,files:[],error:'目录不可访问，请检查路径或移除挂载'} }
    }))
    return {root:this.root,folders,files,mounts,allTags:[...new Set(files.flatMap(f=>f.tags))].sort()}
  }
  private async checkMount(mount:Mount) {
    if (path.relative(mount.dir,await fs.realpath(mount.dir)) !== '') fail(403,'挂载目录指向已变更')
  }
  async read(meta:Meta, raw:unknown, mountId:string|null) {
    let base = this.root
    if (mountId !== null) {
      const mount = meta.mounts.find(m=>m.id===mountId)
      if (!mount) fail(404,'挂载不存在')
      await this.checkMount(mount)
      base = mount.dir
    }
    return fs.readFile(await existingFile(base,relative(raw)))
  }
  async createFolder(parentPath:unknown,name:unknown) {
    const parentRel=relative(parentPath,true), relPath=join(parentRel,segment(name))
    await directory(this.root,parentRel)
    await fs.mkdir(path.join(this.root,relPath))
    return {relPath}
  }
  private async move(meta:Meta,oldPath:string,newPath:string,folder:boolean,annotation?:Annotation) {
    const from=path.join(this.root,oldPath), to=path.join(this.root,newPath)
    if (oldPath!==newPath) {
      const sameEntry=path.relative(from,to)===''
      if (!sameEntry && folder && contains(from,to)) fail(400,'不能把分类移入自身或子目录')
      if (!sameEntry && await stat(to)) fail(409,'目标位置已有同名文件或分类')
      await fs.rename(from,to)
    }
    for (const [key,value] of Object.entries(meta.files)) {
      if (key===oldPath || (folder && key.startsWith(oldPath+'/'))) {
        delete meta.files[key]
        meta.files[newPath+key.slice(oldPath.length)] = value
      }
    }
    if (annotation) meta.files[newPath]=annotation
    try { await this.persist(meta) }
    catch (err) { if (oldPath!==newPath) await fs.rename(to,from); throw err }
    return {relPath:newPath}
  }
  async edit(meta:Meta,fields:Fields,folder:boolean) {
    const requested=relative(fields.path)
    const source=folder?await directory(this.root,requested):await existingFile(this.root,requested)
    const oldPath=path.relative(this.root,await fs.realpath(source)).split(path.sep).join('/')
    const dest=relative((folder?fields.targetParent:fields.targetFolder)??parent(oldPath),true)
    const name=(folder?segment:pcf)(fields.newName??leaf(oldPath))
    const annotation=folder?undefined:annotations(fields,meta.files[oldPath])
    const destDir=await directory(this.root,dest,!folder)
    const target=path.relative(this.root,await fs.realpath(destDir)).split(path.sep).join('/')
    return this.move(meta,oldPath,join(target,name),folder,annotation)
  }
  async remove(meta:Meta,raw:unknown,folder:boolean,force:boolean) {
    const requested=relative(raw)
    const file=folder?await directory(this.root,requested):await existingFile(this.root,requested)
    const rel=path.relative(this.root,await fs.realpath(file)).split(path.sep).join('/')
    if (folder && !force && (await fs.readdir(file)).length) fail(409,'分类非空，确认后将删除其中所有文件及子目录')
    const stage=path.join(this.root,'.delete-'+randomUUID())
    await fs.rename(file,stage)
    for (const key of Object.keys(meta.files)) if (key===rel || (folder&&key.startsWith(rel+'/'))) delete meta.files[key]
    try { await this.persist(meta) } catch(err) { await fs.rename(stage,file);throw err }
    await fs.rm(stage,{recursive:folder})
    return {removed:rel}
  }
  private async place(folder:string,name:string,write:(target:string)=>Promise<unknown>) {
    const dir=await directory(this.root,folder,true)
    const realFolder=path.relative(this.root,await fs.realpath(dir)).split(path.sep).join('/')
    for (let i=0;;i++) {
      const next=i?name.slice(0,-4)+' ('+i+')'+name.slice(-4):name
      try { await write(path.join(dir,next));return join(realFolder,next) }
      catch(err){ if (!code(err,'EEXIST')) throw err }
    }
  }
  async save(meta:Meta,folder:unknown,name:unknown,data:Buffer,fields:Fields) {
    const annotation=annotations(fields)
    const relPath=await this.place(relative(folder,true),pcf(name),async dest=>{
      const file=await fs.open(dest,'wx')
      try {
        try { await file.writeFile(data) } finally { await file.close() }
      } catch(err) { await fs.unlink(dest);throw err }
    })
    meta.files[relPath]=annotation
    try { await this.persist(meta) } catch(err) { await fs.unlink(path.join(this.root,relPath));throw err }
    return {relPath}
  }
  async importFolder(meta:Meta,fields:Fields) {
    if (fields.mode!=='copy' && fields.mode!=='mount') fail(400,'请选择复制或挂载')
    if (typeof fields.sourceDir!=='string'||!path.isAbsolute(fields.sourceDir)||/^[\\/]{2}/.test(fields.sourceDir)) fail(400,'请输入本机绝对目录')
    const dir=await fs.realpath(fields.sourceDir)
    if (!(await fs.stat(dir)).isDirectory()) fail(400,'源路径不是目录')
    if (contains(dir,this.root)||contains(this.root,dir)) fail(400,'源目录与粒子库不能重叠')
    const source=await scan(dir)
    if (fields.mode==='mount') {
      const existing=meta.mounts.find(m=>path.relative(m.dir,dir)==='')
      if (existing) return {mount:existing,count:source.files.length}
      const mount={id:randomUUID(),name:segment(fields.name||path.basename(dir)),dir,addedAt:new Date().toISOString()}
      meta.mounts.push(mount)
      await this.persist(meta)
      return {mount,count:source.files.length}
    }
    const dest=relative(fields.targetFolder,true), files:string[]=[]
    if (fields.preserveSubdirs!==undefined && typeof fields.preserveSubdirs!=='boolean') fail(400,'目录结构选项无效')
    try {
      for (const f of source.files) {
        const sourceFile=await existingFile(dir,f.relPath)
        const folder=fields.preserveSubdirs!==false && f.folder ? join(dest,relative(f.folder)):dest
        files.push(await this.place(folder,pcf(f.name),target=>fs.copyFile(sourceFile,target,constants.COPYFILE_EXCL)))
      }
    } catch(err) {
      for (const file of files) await fs.unlink(path.join(this.root,file))
      throw err
    }
    return {imported:files.length,skipped:source.skipped,files}
  }
  async unmount(meta:Meta,id:string|null) {
    const index=meta.mounts.findIndex(m=>m.id===id)
    if (index<0) fail(404,'挂载不存在')
    meta.mounts.splice(index,1)
    await this.persist(meta)
    return {removed:id}
  }
}

