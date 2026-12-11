import { useState } from 'react'
import { Layers3, Plus, Copy, Trash2, ChevronDown, ChevronUp, SlidersHorizontal, Activity, Sprout, Magnet, Box, Network, Waves, ArrowUpRight } from 'lucide-react'
import { pipelineNames, type ParticleChild } from '../types/pcf'
import { PIPELINE_META, getOperatorSpec } from '../data/sourceParticleCatalog'
import { useEditor, system, nodeAction, select, ui } from '../state/editorStore'

const icons = [Waves, Sprout, Activity, Magnet, Box, Layers3, Network]

export default function PipelineSidebar({ onJumpChild }: { onJumpChild?: (parentId: string, childId: string) => void }) {
  const s = useEditor(), sys = system(), [closed, setClosed] = useState<string[]>([])
  const parents = s.doc.systems.filter(d => d.id !== sys.id && d.children.some(c => c.childRef === sys.id))
  const jumpChild = (childId: string) => {
    onJumpChild?.(sys.id, childId)
    select(childId)
  }
  return <aside className="sidebar pet-pipeline">
    <section className="tree">
      <div className="section-title"><Layers3 /><h2>粒子管线</h2></div>
      {parents.length > 0 && <div className="parent-refs">
        <small>被以下父系统引用（点击跳转）：</small>
        <div className="parent-ref-list">
          {parents.map(p => <button key={p.id} className="back-parent" title={'跳转到父系统：' + p.name} onClick={() => select(p.id)}>
            <ArrowUpRight /><span>{p.name}</span>
          </button>)}
        </div>
      </div>}
      <button className={'base ' + (s.target === 'system' ? 'selected' : '')} onClick={() => select(sys.id)}><SlidersHorizontal />系统基础属性</button>
      {pipelineNames.map((p, i) => {
        const Icon = icons[i], expanded = !closed.includes(p)
        return <div className={'pipeline p' + i} key={p}>
          <div className="group-head">
            <button aria-expanded={expanded} onClick={() => setClosed(expanded ? [...closed, p] : closed.filter(x => x !== p))}>
              <Icon /><strong>{PIPELINE_META[p].label}</strong><small>{sys[p].length}</small><ChevronDown className={expanded ? '' : 'fold'} />
            </button>
            <button className="mini" title={'添加' + PIPELINE_META[p].label} aria-label={'添加' + PIPELINE_META[p].label} onClick={() => ui({ modal: p })}><Plus /></button>
          </div>
          {expanded && sys[p].map((n, j) => {
            const enabled = n.enabled && (p !== 'children' || !(n as ParticleChild).m_bDisableChild)
            const childTarget = p === 'children' ? s.doc.systems.find(x => x.id === (n as ParticleChild).childRef) : undefined
            const name = p === 'children' ? childTarget?.name ?? '未指定子系统' : getOperatorSpec(n.functionName, p).label
            return <div key={n.id + ':' + j} className={'node ' + (s.target !== 'system' && s.target.nodeId === n.id ? 'selected' : '')}>
              <button className={'dot ' + (enabled ? 'on' : '')} title={enabled ? '禁用节点' : '启用节点'} aria-label={enabled ? '禁用节点' : '启用节点'} onClick={() => nodeAction(p, n.id, 'toggle')} />
              <button className="node-name" title={p === 'children' ? (childTarget ? `点击选中属性；右侧按钮可跳转到「${childTarget.name}」` : '未指定子系统') : n.functionName} onClick={() => select(sys.id, { pipeline: p, nodeId: n.id })}>{name}</button>
              {childTarget && <button className="mini jump-child" title={'跳转到子系统：' + childTarget.name} aria-label={'跳转到子系统 ' + childTarget.name} onClick={() => jumpChild(childTarget.id)}><ArrowUpRight /></button>}
              <div className="node-actions">
                {([['上移', ChevronUp, 'up'], ['下移', ChevronDown, 'down'], ['复制', Copy, 'copy'], ['删除', Trash2, 'delete']] as const).map(([l, I, a]) =>
                  <button className="mini" key={a} title={l} aria-label={l} disabled={(a === 'up' && j === 0) || (a === 'down' && j === sys[p].length - 1)} onClick={() => nodeAction(p, n.id, a)}><I /></button>,
                )}
              </div>
            </div>
          })}
        </div>
      })}
    </section>
  </aside>
}
