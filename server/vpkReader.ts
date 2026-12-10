import { promises as fs, type Dirent } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'
import path from 'node:path'

const inlineArchive = 0x7fff
const siblings = ['sourceengine', 'hl2', 'ep2', 'episodic', 'cstrike', 'tf', 'platform']
const normalize = (s: string) => s.replaceAll('\\', '/').toLowerCase()
export interface VpkFile { path: string; size: number; source: string }
interface Entry {
  dirFile: string
  origin: string
  crc: number
  archive: number
  offset: number
  length: number
  preload: Buffer
}

async function readRange(file: FileHandle, offset: number, length: number, fileSize: number) {
  if (offset + length > fileSize) throw Error('VPK range exceeds file size')
  const bytes = Buffer.allocUnsafe(length)
  for (let read = 0; read < length;) {
    const { bytesRead } = await file.read(bytes, read, length - read, offset + read)
    if (!bytesRead) throw Error('Unexpected end of VPK')
    read += bytesRead
  }
  return bytes
}

async function indexDirectory(dirFile: string, extensions: Set<string>, index: Map<string, Entry>) {
  const file = await fs.open(dirFile, 'r')
  try {
    const size = (await file.stat()).size
    const header = await readRange(file, 0, 12, size)
    const version = header.readUInt32LE(4)
    if (header.readUInt32LE() !== 0x55aa1234 || (version !== 1 && version !== 2))
      throw Error('Invalid VPK header: ' + dirFile)
    const headerSize = version === 2 ? 28 : 12
    const treeSize = header.readUInt32LE(8)
    const dataStart = headerSize + treeSize
    let dataSize = size - dataStart
    if (version === 2) {
      const sections = await readRange(file, 12, 16, size)
      dataSize = sections.readUInt32LE()
      if (dataStart + dataSize + sections.readUInt32LE(4) + sections.readUInt32LE(8) + sections.readUInt32LE(12) > size)
        throw Error('Truncated VPK sections: ' + dirFile)
    }
    const tree = await readRange(file, headerSize, treeSize, size)
    const origin = path.basename(dirFile)
    let pos = 0
    function token() {
      const end = tree.indexOf(0, pos)
      if (end < 0) throw Error('Unterminated VPK tree string: ' + origin)
      const text = tree.toString('utf8', pos, end)
      pos = end + 1
      return text
    }
    // A space denotes the root in Valve archives. Accept an empty root path when
    // the following filename is immediately followed by an actual entry record.
    function emptyRootHasEntry() {
      const end = tree.indexOf(0, pos)
      return end > pos && end + 19 <= tree.length && tree.readUInt16LE(end + 17) === 0xffff
    }
    for (let ext = token(); ext; ext = token()) {
      const keep = extensions.has(ext.toLowerCase())
      for (;;) {
        const folder = token()
        if (!folder && !emptyRootHasEntry()) break
        const prefix = !folder || folder === ' ' ? '' : folder + '/'
        for (let name = token(); name; name = token()) {
          if (pos + 18 > tree.length || tree.readUInt16LE(pos + 16) !== 0xffff)
            throw Error('Invalid VPK entry: ' + origin)
          const crc = tree.readUInt32LE(pos)
          const preloadSize = tree.readUInt16LE(pos + 4), archive = tree.readUInt16LE(pos + 6)
          const offset = tree.readUInt32LE(pos + 8), length = tree.readUInt32LE(pos + 12)
          pos += 18
          if (pos + preloadSize > tree.length || (length && archive === inlineArchive && offset + length > dataSize))
            throw Error('Invalid VPK entry bounds: ' + origin)
          if (keep) {
            const key = normalize(prefix + name + (ext === ' ' ? '' : '.' + ext))
            if (!index.has(key)) index.set(key, {
              dirFile, origin, crc, archive, offset: archive === inlineArchive ? dataStart + offset : offset,
              length, preload: Buffer.from(tree.subarray(pos, pos + preloadSize)),
            })
          }
          pos += preloadSize
        }
      }
    }
    if (pos !== tree.length) throw Error('Unexpected VPK tree tail: ' + origin)
  } finally { await file.close() }
}

export class SourceVpkMount {
  private readonly index = new Map<string, Entry>()
  private readonly packages: string[] = []

  static async open(gameRoot: string, extensions: readonly string[] = ['pcf', 'vmt', 'vtf', 'mdl', 'vvd', 'vtx']) {
    const mount = new SourceVpkMount()
    const allowed = new Set(extensions.map(s => s.toLowerCase().replace(/^\./, '')))
    const root = path.resolve(gameRoot)
    const parent = path.dirname(root)
    const directories = new Set([root, ...siblings.map(s => path.join(parent, s))])
    for (const dir of directories) {
      let files: Dirent[]
      try { files = await fs.readdir(dir, { withFileTypes: true }) }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        if (dir === root) return mount
        continue
      }
      const names = files.filter(f => f.isFile() && /_dir\.vpk$/i.test(f.name) && !/_sound_.*_dir\.vpk$/i.test(f.name))
        .map(f => f.name).sort()
      const primary = path.basename(dir).toLowerCase() + '_dir.vpk'
      names.sort((a, b) => Number(b.toLowerCase() === primary) - Number(a.toLowerCase() === primary))
      for (const name of names) {
        await indexDirectory(path.join(dir, name), allowed, mount.index)
        mount.packages.push(name)
      }
    }
    return mount
  }

  getMountedVpks() { return [...this.packages] }
  get fileCount() { return this.index.size }
  listFiles(ext: string, prefix = ''): VpkFile[] {
    const suffix = '.' + ext.toLowerCase().replace(/^\./, '')
    const start = normalize(prefix)
    const files: VpkFile[] = []
    for (const [key, entry] of this.index) {
      if (key.startsWith(start) && key.endsWith(suffix))
        files.push({ path: key, size: entry.length + entry.preload.length, source: entry.origin })
    }
    return files
  }

  async readFile(relPath: string): Promise<{ buffer: Buffer; origin: string } | undefined> {
    const e = this.index.get(normalize(relPath))
    if (!e) return undefined
    if (!e.length) return { buffer: Buffer.from(e.preload), origin: e.origin }
    const archivePath = e.archive === inlineArchive ? e.dirFile :
      e.dirFile.replace(/_dir\.vpk$/i, '_' + String(e.archive).padStart(3, '0') + '.vpk')
    const resolved = await fs.realpath(archivePath)
    if (path.dirname(resolved) !== await fs.realpath(path.dirname(e.dirFile)) || !/\.vpk$/i.test(resolved))
      throw Error('VPK archive outside mounted directory')
    const file = await fs.open(resolved, 'r')
    try {
      const bytes = await readRange(file, e.offset, e.length, (await file.stat()).size)
      return { buffer: e.preload.length ? Buffer.concat([e.preload, bytes]) : bytes, origin: e.origin }
    } finally { await file.close() }
  }
}
