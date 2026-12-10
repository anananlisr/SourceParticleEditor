import { promises as fs } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'
import path from 'node:path'

const normalize = (name: string) => name.replaceAll('\\', '/').toLowerCase()
const blockSize = 32 * 1024
interface Entry { path: string; offset: number; size: number }
interface Archive { file: string; size: number; mtimeMs: number; name: string }

// GMAD stores a variable-length directory, without a size prefix. Keep one
// window in memory and stop at the zero file number instead of reading payloads.
class DirectoryReader {
  private window = Buffer.alloc(blockSize)
  private start = 0
  private end = 0
  position = 0
  constructor(private handle: FileHandle, private fileSize: number) {}

  private async fill() {
    this.start = this.position
    const {bytesRead} = await this.handle.read(this.window,0,blockSize,this.position)
    if (!bytesRead) throw Error('GMA 目录意外结束')
    this.end = this.start + bytesRead
  }
  async take(length: number) {
    if (this.position + length > this.fileSize) throw Error('GMA 记录超出文件边界')
    if (this.position + length > this.end) await this.fill()
    if (this.position + length > this.end) throw Error('GMA 记录截断')
    const index = this.position - this.start
    this.position += length
    return this.window.subarray(index, index + length)
  }
  async string() {
    const parts: Buffer[] = []
    const initial = this.position
    for (;;) {
      if (this.position >= this.end) await this.fill()
      const start = this.position - this.start
      const available = this.window.subarray(start,this.end - this.start)
      const end = available.indexOf(0)
      if (end >= 0) {
        this.position += end + 1
        const last = available.subarray(0,end)
        return parts.length ? Buffer.concat([...parts,last]).toString('utf8') : last.toString('utf8')
      }
      if (this.end - initial > 4 * 1024 * 1024) throw Error('GMA 文本字段过长')
      parts.push(Buffer.from(available))
      this.position = this.end
    }
  }
}

async function readDirectory(file: string) {
  const handle = await fs.open(file,'r')
  try {
    const {size,mtimeMs} = await handle.stat()
    const reader = new DirectoryReader(handle,size)
    const header = await reader.take(21)
    const version = header[4]
    if (header.toString('ascii',0,4) !== 'GMAD' || version < 1 || version > 3) throw Error('不支持的 GMAD 头或版本')
    if (version > 1) while (await reader.string()) { /* required content */ }
    const name = (await reader.string()).trim() || path.basename(file)
    await reader.string() // description
    await reader.string() // author
    await reader.take(4) // addon revision
    const entries: Entry[] = []
    let bodySize = 0
    while ((await reader.take(4)).readUInt32LE()) {
      const key = normalize(await reader.string())
      const length = Number((await reader.take(12)).readBigUInt64LE()) // uint64 length + CRC32
      if (length > size - bodySize) throw Error('GMA 数据长度超出文件边界')
      if (/^(particles\/.+\.pcf|materials\/.+\.(vmt|vtf)|models\/.+\.(mdl|vvd|vtx))$/.test(key)
        && !key.split('/').some(part => !part || part === '.' || part === '..'))
        entries.push({path:key, offset:bodySize, size:length})
      bodySize += length
    }
    if (reader.position + bodySize > size) throw Error('GMA 数据区截断')
    for (const entry of entries) entry.offset += reader.position
    return {archive:{file,size,mtimeMs,name}, entries}
  } finally { await handle.close() }
}

async function discover(root: string, workshop: boolean) {
  const found: string[] = []
  async function walk(dir: string) {
    const items = await fs.readdir(dir,{withFileTypes:true})
    for (const item of items) {
      const file = path.join(dir,item.name)
      if (item.isFile() && /\.gma$/i.test(item.name)) found.push(file)
      else if (workshop && dir === root && item.isDirectory()) await walk(file)
    }
  }
  try {
    if ((await fs.lstat(root)).isDirectory()) await walk(root)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  return found.sort()
}

export class SourceGmaMount {
  private readonly index = new Map<string,{entry:Entry;archive:Archive}>()
  private readonly names: string[] = []
  readonly skipped: {file:string;reason:string}[] = []

  static async open(gameRoot: string) {
    const mount = new SourceGmaMount()
    const [addons,workshop] = await Promise.all([
      discover(path.resolve(gameRoot,'addons'),false),
      discover(path.resolve(gameRoot,'../../..','workshop/content/4000'),true),
    ])
    // Local addons first, then subscribed items, with stable path ordering.
    // Read directories in small parallel batches but commit in priority order.
    const files = [...addons,...workshop]
    for (let i=0; i<files.length; i+=8) {
      const batch = files.slice(i,i+8)
      const results = await Promise.allSettled(batch.map(readDirectory))
      for (const [j,result] of results.entries()) {
        if (result.status === 'rejected') {
          mount.skipped.push({file:batch[j],reason:String(result.reason)})
          continue
        }
        const {archive,entries} = result.value
        mount.names.push(archive.name)
        for (const entry of entries) if (!mount.index.has(entry.path)) mount.index.set(entry.path,{entry,archive})
      }
    }
    return mount
  }
  get fileCount() { return this.index.size }
  getMountedGmas() { return [...this.names] }
  *files(ext: string, prefix = '', query = '') {
    const suffix = '.' + ext.toLowerCase().replace(/^\./,'')
    const start = normalize(prefix)
    for (const [key,{entry,archive}] of this.index)
      if (key.startsWith(start) && key.endsWith(suffix) && key.includes(query))
        yield {path:key,size:entry.size,source:'GMA · ' + archive.name}
  }
  listFiles(ext: string, prefix = '') {
    return [...this.files(ext,prefix)]
  }
  async readFile(relPath: string) {
    const hit = this.index.get(normalize(relPath))
    if (!hit) return undefined
    const {archive,entry} = hit
    if (path.relative(archive.file,await fs.realpath(archive.file))) throw Error('GMA 挂载路径已变更')
    const handle = await fs.open(archive.file,'r')
    try {
      const stat = await handle.stat()
      if (stat.size !== archive.size || stat.mtimeMs !== archive.mtimeMs) throw Error('GMA 已更新，请重新挂载')
      const buffer = Buffer.allocUnsafe(entry.size)
      for (let pos = 0; pos < buffer.length;) {
        const {bytesRead} = await handle.read(buffer,pos,buffer.length-pos,entry.offset+pos)
        if (!bytesRead) throw Error('GMA 资源数据截断')
        pos += bytesRead
      }
      return {buffer,origin:'GMA · ' + archive.name}
    } finally { await handle.close() }
  }
}
