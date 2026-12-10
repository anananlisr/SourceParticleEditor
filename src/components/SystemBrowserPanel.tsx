import { useEffect, useRef, useState } from 'react'
import { Boxes, ClipboardCopy, Copy, CornerUpLeft, Image as ImageIcon, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import type { ParticleSystemDef, PcfDocument } from '../types/pcf'
import { thumbnailRenderer } from '../engine/ThumbnailRenderer'
import { report, select, systemAction, ui, useEditor } from '../state/editorStore'
import LibraryPanel from './LibraryPanel'

function ThumbCard({
  doc, sys, selected, revision, showPreview, onSelect,
}: {
  doc: PcfDocument; sys: ParticleSystemDef; selected: boolean; revision: number; showPreview: boolean; onSelect: () => void
}) {
  const cardRef = useRef<HTMLButtonElement>(null)
  const key = `${sys.id}:${revision}`
  const [url, setUrl] = useState<string | undefined>(() => thumbnailRenderer.getCached(key))

  useEffect(() => {
    if (!showPreview) return
    const cached = thumbnailRenderer.getCached(key)
    if (cached) { setUrl(cached); return }
    const el = cardRef.current
    if (!el) return
    let cancelled = false
    const trigger = () => {
      thumbnailRenderer.request(key, doc, sys.id, img => { if (!cancelled) setUrl(img) })
    }
    if (typeof IntersectionObserver === 'undefined') { trigger(); return () => { cancelled = true } }
    const obs = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) {
        obs.disconnect()
        trigger()
      }
    }, { rootMargin: '80px' })
    obs.observe(el)
    return () => { cancelled = true; obs.disconnect() }
  }, [key, doc, sys.id, showPreview])

  if (!showPreview) {
    return <button ref={cardRef} className={'system-row ' + (selected ? 'selected' : '')} onClick={onSelect}>
      <span className="sys-icon"><Boxes /></span>
      <span><b>{sys.name}</b><small>{sys.children.length} 个子系统 · 上限 {Number(sys.properties.max_particles?.value ?? 1000)}</small></span>
    </button>
  }

  return <button ref={cardRef} className={'thumb-card ' + (selected ? 'selected' : '')} title={sys.name} onClick={onSelect}>
    <div className="thumb-stage">
      {url ? <img src={url} alt={sys.name} draggable={false} /> : <div className="thumb-placeholder"><Boxes /></div>}
      <span className="thumb-badge">{sys.children.length > 0 ? `${sys.children.length} 子` : `上限 ${Number(sys.properties.max_particles?.value ?? 1000)}`}</span>
    </div>
    <div className="thumb-label"><b>{sys.name}</b></div>
  </button>
}

export default function SystemBrowserPanel({
  parentId, onClearParent,
}: {
  parentId: string | null; onClearParent: () => void
}) {
  const s = useEditor()
  const [query, setQuery] = useState('')
  const [showPreviews, setShowPreviews] = useState(true)
  const [thumbRev, setThumbRev] = useState(0)

  // Refresh active system thumbnail smoothly when document changes
  useEffect(() => {
    const timer = setTimeout(() => {
      thumbnailRenderer.invalidate(s.id + ':')
      setThumbRev(v => v + 1)
    }, 320)
    return () => clearTimeout(timer)
  }, [s.doc, s.assetRevision])

  const trimmed = query.trim().toLowerCase()
  const systems = trimmed ? s.doc.systems.filter(d => d.name.toLowerCase().includes(trimmed)) : s.doc.systems
  const currentSys = s.doc.systems.find(d => d.id === s.id) ?? s.doc.systems[0]
  const parentSys = parentId && parentId !== currentSys?.id ? s.doc.systems.find(d => d.id === parentId) : undefined

  async function copyName() {
    if (!currentSys) return
    try {
      await navigator.clipboard.writeText(currentSys.name)
      report('已复制系统名：' + currentSys.name)
    } catch {
      report('系统名：' + currentSys.name)
    }
  }

  return <section className="pet-browser">
    <div className="pet-browser-head">
      <div className="library-segments compact" aria-label="浏览视图">
        <button aria-pressed={!s.libraryView} onClick={() => ui({ libraryView: false })}>粒子系统 <small>{trimmed ? `${systems.length}/${s.doc.systems.length}` : s.doc.systems.length}</small></button>
        <button aria-pressed={s.libraryView} onClick={() => ui({ libraryView: true })}>粒子库</button>
      </div>
      {!s.libraryView && <>
        <label className="thumb-toggle"><input type="checkbox" checked={showPreviews} onChange={e => setShowPreviews(e.target.checked)} /><ImageIcon /><span>微缩图</span></label>
        <label className="search inline-search"><Search /><input type="search" aria-label="搜索粒子系统" placeholder="搜索粒子系统…" value={query} onChange={e => setQuery(e.target.value)} /></label>
        <div className="browser-actions">
          <button className="mini" title="新增系统" aria-label="新增系统" onClick={() => systemAction('add')}><Plus /></button>
          <button className="mini" title="复制系统" aria-label="复制系统" onClick={() => systemAction('copy')}><Copy /></button>
          <button className="mini" title="重命名系统" aria-label="重命名系统" onClick={() => systemAction('name')}><Pencil /></button>
          <button className="mini" title="复制系统名称" aria-label="复制系统名称" onClick={() => void copyName()}><ClipboardCopy /></button>
          <button className="mini" title="删除系统" aria-label="删除系统" disabled={s.doc.systems.length === 1} onClick={() => systemAction('delete')}><Trash2 /></button>
        </div>
      </>}
    </div>

    {s.libraryView ? <div className="pet-browser-body"><LibraryPanel /></div> : <div className="pet-browser-body">
      {parentSys && <button className="back-parent" title={'返回上级系统：' + parentSys.name} onClick={() => { select(parentSys.id); onClearParent() }}><CornerUpLeft /><span>返回上级：{parentSys.name}</span></button>}
      <div className={showPreviews ? 'thumb-grid' : 'system-list-flat'}>
        {systems.map(d => <ThumbCard
          key={d.id}
          doc={s.doc}
          sys={d}
          selected={s.id === d.id}
          revision={d.id === s.id ? thumbRev : s.assetRevision}
          showPreview={showPreviews}
          onSelect={() => { if (d.id !== s.id) onClearParent(); select(d.id) }}
        />)}
        {!systems.length && <p className="empty">没有匹配的粒子系统。</p>}
      </div>
    </div>}
  </section>
}
