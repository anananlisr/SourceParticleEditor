import { useEffect, useRef, useState } from 'react'
import { Box, FolderOpen, HardDrive, Link2, Plus, RefreshCw, Search, Trash2, Upload, X, ExternalLink, Download, CheckCircle2 } from 'lucide-react'
import { parseMdl, type ParsedMdl } from '../formats/mdlParser'
import type { ModelCpBinding, ModelPreviewOptions, ParticleViewportEngine, ResolvedModelMaterial } from '../engine/ParticleViewportEngine'
import type { Vec3 } from '../engine/ParticleSimulator'

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

interface ModelRow { path: string; size: number; source?: string }

function ModelBrowserDialog({ onPick, onClose }: { onPick: (path: string) => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<ModelRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => { ref.current?.showModal() }, [])
  useEffect(() => {
    let dead = false
    const timer = setTimeout(async () => {
      setLoading(true); setError('')
      try {
        const res = await fetch('/api/source/models?q=' + encodeURIComponent(query.trim()) + '&limit=200')
        const data = await res.json()
        if (!res.ok) throw new Error(data.error || '读取模型列表失败')
        if (!dead) setItems(data.items ?? [])
      } catch (e) {
        if (!dead) setError(e instanceof Error ? e.message : String(e))
      } finally {
        if (!dead) setLoading(false)
      }
    }, 180)
    return () => { dead = true; clearTimeout(timer) }
  }, [query])

  return <dialog ref={ref} className="modal" onCancel={e => { e.preventDefault(); onClose() }}>
    <div className="modal-head"><h2>本机 GMod / VPK / GMA 模型浏览器</h2><button className="icon" aria-label="关闭" onClick={onClose}><X /></button></div>
    <div className="modal-body">
      <label className="search"><Search /><input autoFocus type="search" placeholder="搜索模型路径（如 kleiner / w_irifle / oildrum）…" value={query} onChange={e => setQuery(e.target.value)} /></label>
      {error && <p className="err">{error}</p>}
      <div className="modal-list">
        {loading && <p className="empty">正在扫描本机磁盘、VPK 与 GMA 模型…</p>}
        {!loading && !items.length && <p className="empty">没有匹配的 .mdl 模型。</p>}
        {!loading && items.map(item => <button key={item.path} className="modal-row" onClick={() => { onPick(item.path); onClose() }}>
          <span><b>{item.path}</b><small>{item.source === 'disk' ? '磁盘' : item.source || 'VPK'} · {(item.size / 1024).toFixed(1)} KB</small></span>
        </button>)}
      </div>
    </div>
  </dialog>
}

export interface UpdateInfo {
  currentVersion: string
  latestVersion: string
  hasUpdate: boolean
  releaseName?: string
  notes?: string
  releaseUrl: string
  downloadUrl: string
  publishedAt?: string
  source?: string
  error?: string
}

export function UpdateDialog({ info, loading, onRefresh, onClose }: {
  info: UpdateInfo | null; loading: boolean; onRefresh: () => void; onClose: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current?.showModal() }, [])

  async function openLink(url: string) {
    try {
      const r = await fetch('/api/desktop/open-external', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }),
      })
      if (r.ok) return
    } catch { /* fallback browser open */ }
    window.open(url, '_blank', 'noopener,noreferrer')
  }

  return <dialog ref={ref} className="modal" onCancel={e => { e.preventDefault(); onClose() }}>
    <div className="modal-head"><h2>检查更新</h2><button className="icon" aria-label="关闭" onClick={onClose}><X /></button></div>
    <div className="modal-body">
      {loading && <p className="empty">正在连接 GitHub 查询最新版本…</p>}
      {!loading && info && <>
        <div className="principle">
          <div><CheckCircle2 /><span>{info.hasUpdate ? '发现新版本' : info.error ? '检查失败' : '已是最新版本'}</span></div>
          <h3>当前版本 v{info.currentVersion} {info.latestVersion ? `· 最新 v${info.latestVersion}` : ''}</h3>
          {info.releaseName && <code>{info.releaseName}{info.source ? `（线路：${info.source}）` : ''}</code>}
          {info.error && <p>{info.error}</p>}
        </div>
        {info.notes && <pre className="update-notes">{info.notes}</pre>}
        <div className="modal-actions">
          <button onClick={onRefresh}><RefreshCw />重新检查</button>
          <span className="spacer" />
          <button onClick={() => void openLink(info.releaseUrl)}><ExternalLink />打开发布页</button>
          {info.hasUpdate && <button className="primary" onClick={() => void openLink(info.downloadUrl)}><Download />下载新版便携 EXE</button>}
        </div>
      </>}
    </div>
  </dialog>
}

export default function ModelAttachPanel({ engine }: { engine: ParticleViewportEngine | null }) {
  const [mdl, setMdl] = useState<ParsedMdl | null>(null)
  const [mdlLabel, setMdlLabel] = useState('')
  const [materials, setMaterials] = useState<ResolvedModelMaterial[]>([])
  const [bindings, setBindings] = useState<ModelCpBinding[]>([])
  const [opts, setOpts] = useState<ModelPreviewOptions>({
    scale: 1, offset: [0, 0, 0], yawDeg: 0, showBones: false, showAttachments: true, wireframe: false,
  })
  const [cp, setCp] = useState(0)
  const [kind, setKind] = useState<'attachment' | 'bone'>('attachment')
  const [targetFilter, setTargetFilter] = useState('')
  const [targetName, setTargetName] = useState('')
  const [offset, setOffset] = useState<Vec3>([0, 0, 0])
  const [browserOpen, setBrowserOpen] = useState(false)
  const [status, setStatus] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  const candidates = mdl ? (kind === 'attachment' ? mdl.attachments.map(a => a.name) : mdl.bones.map(b => b.name)) : []
  const filtered = targetFilter.trim()
    ? candidates.filter(n => n.toLowerCase().includes(targetFilter.trim().toLowerCase()))
    : candidates

  useEffect(() => {
    if (filtered.length && !filtered.includes(targetName)) setTargetName(filtered[0])
    else if (!filtered.length) setTargetName('')
  }, [mdl, kind, targetFilter])

  useEffect(() => {
    engine?.setModelOptions({ ...opts, highlightKind: kind, highlightName: targetName })
  }, [engine, opts, kind, targetName])

  useEffect(() => {
    engine?.setModelBindings(bindings)
  }, [engine, bindings])

  function applyLoadedMdl(parsed: ParsedMdl, label: string) {
    setMdl(parsed)
    setMdlLabel(label)
    setBindings([])
    setKind(parsed.attachments.length > 0 ? 'attachment' : 'bone')
    setTargetName(parsed.attachments[0]?.name ?? parsed.bones[0]?.name ?? '')
    engine?.setModel(parsed, setMaterials)
    setStatus(`已载入 ${label}：${parsed.bones.length} 根骨骼、${parsed.attachments.length} 个附着点、${parsed.materials.length} 个材质槽、${parsed.triangleCount} 三角面`)
  }

  async function loadFromSource(mdlPath: string) {
    setStatus('正在加载模型 ' + mdlPath + '…')
    try {
      const res = await fetch('/api/source/model?path=' + encodeURIComponent(mdlPath))
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '读取模型失败')
      const parsed = parseMdl(
        b64ToBytes(data.mdlBase64),
        data.vvdBase64 ? b64ToBytes(data.vvdBase64) : null,
        data.vtxBase64 ? b64ToBytes(data.vtxBase64) : null,
      )
      applyLoadedMdl(parsed, data.path)
    } catch (e) {
      setStatus('加载失败：' + (e instanceof Error ? e.message : String(e)))
    }
  }

  async function loadLocalFiles(files: FileList | null) {
    if (!files?.length) return
    const list = Array.from(files)
    const mdlFile = list.find(f => /\.mdl$/i.test(f.name))
    if (!mdlFile) { setStatus('请选择 .mdl 文件（可同时多选同名的 .vvd 和 .dx90.vtx 以显示网格）。'); return }
    const vvdFile = list.find(f => /\.vvd$/i.test(f.name))
    const vtxFile = list.find(f => /\.dx90\.vtx$/i.test(f.name)) ?? list.find(f => /\.vtx$/i.test(f.name))
    try {
      const parsed = parseMdl(
        new Uint8Array(await mdlFile.arrayBuffer()),
        vvdFile ? new Uint8Array(await vvdFile.arrayBuffer()) : null,
        vtxFile ? new Uint8Array(await vtxFile.arrayBuffer()) : null,
      )
      applyLoadedMdl(parsed, mdlFile.name)
    } catch (e) {
      setStatus('本地 MDL 解析失败：' + (e instanceof Error ? e.message : String(e)))
    }
  }

  function addBinding() {
    if (!targetName) return
    const next: ModelCpBinding = { id: `${cp}-${kind}-${targetName}-${Date.now()}`, cp, kind, name: targetName, offset: [...offset] }
    setBindings(prev => [...prev.filter(b => b.cp !== cp), next])
    setStatus(`已将 CP${cp} 吸附到 ${kind === 'attachment' ? '附着点' : '骨骼'}「${targetName}」`)
  }

  function unloadModel() {
    setMdl(null); setMdlLabel(''); setMaterials([]); setBindings([])
    engine?.setModel(null)
    engine?.setModelBindings([])
    setStatus('已卸载参考模型')
  }

  return <div className="transport model-panel">
    <div className="playbar">
      <strong><Box /> MDL 模型与附着点吸附</strong>
      <button onClick={() => setBrowserOpen(true)}><HardDrive />浏览本机 GMod 模型</button>
      <button onClick={() => fileRef.current?.click()}><Upload />导入本地 MDL</button>
      {mdl && <button onClick={unloadModel}><Trash2 />卸载模型</button>}
      <span className="spacer" />
      {mdl && <>
        <label>旋转 <input type="range" min={-180} max={180} step={1} value={opts.yawDeg} onChange={e => setOpts(o => ({ ...o, yawDeg: +e.target.value }))} /><output>{opts.yawDeg}°</output></label>
        <label>缩放 <input type="number" step={0.1} min={0.1} max={10} style={{ width: 58 }} value={opts.scale} onChange={e => setOpts(o => ({ ...o, scale: Math.max(0.05, Number(e.target.value) || 1) }))} /></label>
        <button aria-pressed={opts.showAttachments} onClick={() => setOpts(o => ({ ...o, showAttachments: !o.showAttachments }))}>附着点</button>
        <button aria-pressed={opts.showBones} onClick={() => setOpts(o => ({ ...o, showBones: !o.showBones }))}>骨骼</button>
        <button aria-pressed={opts.wireframe} onClick={() => setOpts(o => ({ ...o, wireframe: !o.wireframe }))}>线框</button>
      </>}
    </div>

    {mdl && <div className="model-grid">
      <div className="attach-box">
        <div className="attach-row">
          <label>控制点
            <select value={cp} onChange={e => setCp(+e.target.value)}>
              {[0, 1, 2, 3, 4, 5, 6, 7].map(i => <option key={i} value={i}>CP{i}</option>)}
            </select>
          </label>
          <label>吸附类型
            <select value={kind} onChange={e => setKind(e.target.value as 'attachment' | 'bone')}>
              <option value="attachment">Attachment 附着点 ({mdl.attachments.length})</option>
              <option value="bone">Bone 骨骼 ({mdl.bones.length})</option>
            </select>
          </label>
          <input type="search" placeholder="筛选名称…" style={{ width: 110 }} value={targetFilter} onChange={e => setTargetFilter(e.target.value)} />
          <select style={{ minWidth: 150, flex: 1 }} value={targetName} onChange={e => setTargetName(e.target.value)}>
            {!filtered.length && <option value="">无匹配项</option>}
            {filtered.map(n => <option key={n} value={n}>{n}</option>)}
          </select>
          <button className="primary" disabled={!targetName} onClick={addBinding}><Link2 />吸附绑定</button>
        </div>
        <div className="attach-row">
          <span className="muted">局部偏移 (HU)：</span>
          {(['X', 'Y', 'Z'] as const).map((axis, i) => <label key={axis}>{axis}
            <input type="number" step={1} style={{ width: 64 }} value={offset[i]} onChange={e => {
              const v = e.target.valueAsNumber
              if (Number.isFinite(v)) setOffset(prev => prev.map((n, k) => k === i ? v : n) as Vec3)
            }} />
          </label>)}
          <span className="spacer" />
          <small className="muted">提示：吸附后拖动上方「旋转」滑块即可实时观察粒子跟随 Attachment 移动。</small>
        </div>
        {bindings.length > 0 && <div className="binding-list">
          {bindings.map(b => <span className="binding-chip" key={b.id}>
            <Link2 /> CP{b.cp} → {b.kind === 'attachment' ? '附着点' : '骨骼'} <b>{b.name}</b>
            {(b.offset[0] || b.offset[1] || b.offset[2]) ? ` (${b.offset.join(', ')})` : ''}
            <button className="mini" aria-label="解除绑定" onClick={() => setBindings(prev => prev.filter(x => x.id !== b.id))}><X /></button>
          </span>)}
        </div>}
      </div>

      <details className="mdl-mats">
        <summary><FolderOpen /> 模型材质槽 ({materials.length}) · {mdlLabel}</summary>
        <div className="mdl-mat-list">
          {materials.map(m => <div key={m.index} className="mdl-mat-row">
            <b>#{m.index} {m.name}</b>
            <code>{m.matchedPath ?? '—'}</code>
            <small>{m.status}</small>
          </div>)}
        </div>
      </details>
    </div>}

    {status && <output className="model-status" aria-live="polite">{status}</output>}
    <input hidden ref={fileRef} type="file" multiple accept=".mdl,.vvd,.vtx" onChange={e => { void loadLocalFiles(e.target.files); e.target.value = '' }} />
    {browserOpen && <ModelBrowserDialog onPick={p => void loadFromSource(p)} onClose={() => setBrowserOpen(false)} />}
  </div>
}
