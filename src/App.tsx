import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, Layers3 } from 'lucide-react'
import TopToolbar from './components/TopToolbar'
import SystemBrowserPanel from './components/SystemBrowserPanel'
import PipelineSidebar from './components/PipelineSidebar'
import ParticleViewport from './components/ParticleViewport'
import InspectorPanel from './components/InspectorPanel'
import Modals from './components/Modals'
import { current, history, probeDesktop, useEditor } from './state/editorStore'

interface LayoutSizes {
  leftPct: number       // Left column width % (default 48)
  topPct: number        // Left-top browser height % (default 42)
  pipelinePx: number    // Left-bottom pipeline tree width px (default 220)
}
const DEFAULT_LAYOUT: LayoutSizes = { leftPct: 48, topPct: 42, pipelinePx: 220 }
const STORAGE_KEY = 'meowparticle.layout.v1'

function loadLayout(): LayoutSizes {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_LAYOUT
    const parsed = JSON.parse(raw) as Partial<LayoutSizes>
    return {
      leftPct: Math.min(72, Math.max(28, Number(parsed.leftPct) || DEFAULT_LAYOUT.leftPct)),
      topPct: Math.min(72, Math.max(18, Number(parsed.topPct) || DEFAULT_LAYOUT.topPct)),
      pipelinePx: Math.min(400, Math.max(150, Number(parsed.pipelinePx) || DEFAULT_LAYOUT.pipelinePx)),
    }
  } catch {
    return DEFAULT_LAYOUT
  }
}

export default function App() {
  const s = useEditor()
  const [layout, setLayout] = useState<LayoutSizes>(loadLayout)
  const [parentId, setParentId] = useState<string | null>(null)
  const mainRef = useRef<HTMLElement>(null)
  const leftRef = useRef<HTMLDivElement>(null)
  const bottomRef = useRef<HTMLDivElement>(null)

  useEffect(() => { void probeDesktop() }, [])
  useEffect(() => { document.title = (s.dirty ? '● ' : '') + s.filename + ' - MeowParticle' }, [s.filename, s.dirty])
  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(layout)) } catch { /* ignore */ }
  }, [layout])
  useEffect(() => {
    if (parentId && !s.doc.systems.some(d => d.id === parentId)) setParentId(null)
  }, [s.doc, parentId])

  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (current().modal || (e.target as HTMLElement).closest('input:not([type=range]),textarea,select,[contenteditable=true]')) return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); history(!e.shiftKey) }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); history(false) }
    }
    function unload(e: BeforeUnloadEvent) { if (current().dirty) e.preventDefault() }
    window.addEventListener('keydown', keys); window.addEventListener('beforeunload', unload)
    return () => { window.removeEventListener('keydown', keys); window.removeEventListener('beforeunload', unload) }
  }, [])

  function startDrag(kind: 'main' | 'leftY' | 'bottomX', e: React.PointerEvent<HTMLDivElement>) {
    e.preventDefault()
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    document.body.classList.add('resizing', kind === 'leftY' ? 'resizing-row' : 'resizing-col')
    const onMove = (ev: PointerEvent) => {
      if (kind === 'main' && mainRef.current) {
        const rect = mainRef.current.getBoundingClientRect()
        const pct = ((ev.clientX - rect.left) / Math.max(1, rect.width)) * 100
        setLayout(prev => ({ ...prev, leftPct: Math.min(72, Math.max(28, pct)) }))
      } else if (kind === 'leftY' && leftRef.current) {
        const rect = leftRef.current.getBoundingClientRect()
        const pct = ((ev.clientY - rect.top) / Math.max(1, rect.height)) * 100
        setLayout(prev => ({ ...prev, topPct: Math.min(72, Math.max(18, pct)) }))
      } else if (kind === 'bottomX' && bottomRef.current) {
        const rect = bottomRef.current.getBoundingClientRect()
        const px = ev.clientX - rect.left
        const maxPx = Math.min(400, Math.max(160, rect.width - 240))
        setLayout(prev => ({ ...prev, pipelinePx: Math.min(maxPx, Math.max(150, px)) }))
      }
    }
    const onUp = () => {
      document.body.classList.remove('resizing', 'resizing-row', 'resizing-col')
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  return <div className="window">
    <TopToolbar />
    <main ref={mainRef} className="pet-workspace" style={{ gridTemplateColumns: `${layout.leftPct}% 6px minmax(0, 1fr)` }}>
      <div ref={leftRef} className="pet-left" style={{ gridTemplateRows: `${layout.topPct}% 6px minmax(0, 1fr)` }}>
        <SystemBrowserPanel parentId={parentId} onClearParent={() => setParentId(null)} />
        <div
          className="splitter splitter-row"
          role="separator"
          aria-orientation="horizontal"
          title="拖动调整上下高度（双击复位）"
          onPointerDown={e => startDrag('leftY', e)}
          onDoubleClick={() => setLayout(prev => ({ ...prev, topPct: DEFAULT_LAYOUT.topPct }))}
        />
        <div ref={bottomRef} className="pet-bottom" style={{ gridTemplateColumns: `${layout.pipelinePx}px 6px minmax(0, 1fr)` }}>
          <PipelineSidebar onJumpChild={pId => setParentId(pId)} />
          <div
            className="splitter splitter-col"
            role="separator"
            aria-orientation="vertical"
            title="拖动调整管线与检视器宽度（双击复位）"
            onPointerDown={e => startDrag('bottomX', e)}
            onDoubleClick={() => setLayout(prev => ({ ...prev, pipelinePx: DEFAULT_LAYOUT.pipelinePx }))}
          />
          <InspectorPanel />
        </div>
      </div>

      <div
        className="splitter splitter-col"
        role="separator"
        aria-orientation="vertical"
        title="拖动调整编辑区与 3D 视口宽度（双击复位）"
        onPointerDown={e => startDrag('main', e)}
        onDoubleClick={() => setLayout(prev => ({ ...prev, leftPct: DEFAULT_LAYOUT.leftPct }))}
      />

      <ParticleViewport />
    </main>
    <footer data-error={s.message.startsWith('操作失败')}>
      <CheckCircle2 /><span role="status">{s.message}</span>
      <span className="spacer" /><Layers3 />{s.doc.systems.length} 个粒子系统
    </footer>
    {s.modal && <Modals key={s.modal} />}
  </div>
}
