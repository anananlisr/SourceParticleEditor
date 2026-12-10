import {
  pipelineNames, type Attributes, type DmxDocument, type DmxElement, type DmxValue,
  type ElementRef, type ParticleChild, type ParticleOperatorNode, type ParticleSystemDef,
  type PcfDocument, type PipelineName,
} from '../types/pcf'

const systemType = 'DmeParticleSystemDefinition'
const baseProperties = new Set([
  'material', 'max_particles', 'initial_particles', 'bounding_box_min', 'bounding_box_max',
  'cull_radius', 'cull_cost', 'cull_control_point', 'cull_replacement_definition',
  'constant_radius', 'constant_color', 'constant_rotation', 'constant_rotation_speed',
  'constant_lifespan', 'constant_sequence_number', 'constant_sequence_number 1',
  'group id', 'maximum time step', 'maximum sim tick rate', 'minimum sim tick rate',
  'minimum rendered frames', 'sort particles', 'batch particle systems',
  'preventnamebasedlookup', 'radius', 'color', 'rotation', 'rotation_speed', 'normal',
  'sequence_number', 'sequence_number 1', 'control point to disable rendering if it is the camera',
  'maximum draw distance', 'time to sleep when not drawn', 'view model effect', 'screen space effect',
])
function refs(el: DmxElement, key: string): ElementRef[] {
  const attr = el.attributes[key]
  return attr?.type === 'element[]' ? attr.value : []
}
function flag(attr: DmxValue | undefined) {
  return (attr?.type === 'bool' || attr?.type === 'int') && Boolean(attr.value)
}
function childFlagKey(p: Attributes, key: 'm_bEndCap' | 'm_bDisableChild') {
  const alias = key === 'm_bEndCap' ? 'end cap effect' : 'disable child'
  return Object.hasOwn(p, key) || !Object.hasOwn(p, alias) ? key : alias
}
function sameRef(a: ElementRef, b: ElementRef) {
  if (a === b) return true
  return a !== null && b !== null && typeof a === 'object' && typeof b === 'object' && a.stub === b.stub
}
function readNode(el: DmxElement): ParticleOperatorNode {
  return {
    id: el.id, name: el.name, params: structuredClone(el.attributes),
    get functionName() {
      const attr = this.params.functionName
      return attr?.type === 'string' ? attr.value : this.name
    },
    set functionName(value: string) { this.params.functionName = { type: 'string', value } },
    get enabled() { return !flag(this.params.m_bDisableOperator) },
    set enabled(value: boolean) { writeFlag(this.params, 'm_bDisableOperator', !value) },
  }
}
function readChild(el: DmxElement): ParticleChild {
  const node = readNode(el)
  // Keep both the convenience fields and the typed parameter inspector backed by one value.
  return Object.defineProperties(node, Object.getOwnPropertyDescriptors({
    get childRef() { return node.params.child?.type === 'element' ? node.params.child.value : null },
    set childRef(value: ElementRef) { node.params.child = { type: 'element', value } },
    get delay() {
      const attr = node.params.delay
      return attr?.type === 'float' || attr?.type === 'time' ? attr.value : 0
    },
    set delay(value: number) {
      node.params.delay = { type: node.params.delay?.type === 'time' ? 'time' : 'float', value }
    },
    get m_bEndCap() { return flag(node.params[childFlagKey(node.params, 'm_bEndCap')]) },
    set m_bEndCap(value: boolean) { writeFlag(node.params, childFlagKey(node.params, 'm_bEndCap'), value) },
    get m_bDisableChild() { return flag(node.params[childFlagKey(node.params, 'm_bDisableChild')]) },
    set m_bDisableChild(value: boolean) { writeFlag(node.params, childFlagKey(node.params, 'm_bDisableChild'), value) },
  })) as ParticleChild
}

export function dmxToPcfDocument(dmx: DmxDocument): PcfDocument {
  const elements = new Map(dmx.elements.map(el => [el.id, el]))
  const nodeCache = new Map<string, ParticleOperatorNode>()
  const childCache = new Map<string, ParticleChild>()
  function resolveNodes<T>(el: DmxElement, key: PipelineName, cache: Map<string, T>, read: (e: DmxElement) => T) {
    const nodes: T[] = []
    for (const id of refs(el, key)) {
      if (typeof id !== 'string') continue
      const target = elements.get(id)
      if (!target) throw Error('Unknown PCF reference ' + id)
      if (!cache.has(id)) cache.set(id, read(target))
      nodes.push(cache.get(id)!)
    }
    return nodes
  }
  const definitions = dmx.elements.filter(el => el.type === systemType)
  const root = dmx.elements[0]
  const listed = root ? refs(root, 'particleSystemDefinitions').filter((id): id is string =>
    typeof id === 'string' && elements.get(id)?.type === systemType) : []
  const ordered = new Set([...listed, ...definitions.map(el => el.id)])
  const systems = Array.from(ordered, id => {
    const el = elements.get(id)!
    const properties: Attributes = Object.create(null)
    const extraAttributes: Attributes = Object.create(null)
    for (const [key, attr] of Object.entries(el.attributes)) {
      if (pipelineNames.includes(key as PipelineName) && attr.type === 'element[]') continue
      const dest = baseProperties.has(key.toLowerCase()) ? properties : extraAttributes
      dest[key] = structuredClone(attr)
    }
    const nodes = (key: PipelineName) => resolveNodes(el, key, nodeCache, readNode)
    return { name: el.name, id: el.id, properties, extraAttributes,
      emitters: nodes('emitters'), initializers: nodes('initializers'), operators: nodes('operators'),
      forces: nodes('forces'), constraints: nodes('constraints'), renderers: nodes('renderers'),
      children: resolveNodes(el, 'children', childCache, readChild) }
  })
  return { systems, source: dmx }
}

// Opaque slots (null and external stubs) survive reordering of editable local references.
function replaceRefs(old: ElementRef[], ids: string[], editable: (id: string) => boolean): ElementRef[] {
  const result: ElementRef[] = []
  let i = 0
  for (const ref of old) {
    if (typeof ref !== 'string' || !editable(ref)) result.push(ref)
    else if (i < ids.length) result.push(ids[i++])
  }
  while (i < ids.length) result.push(ids[i++])
  return result
}
function writeFlag(p: Attributes, key: string, value: boolean) {
  if (flag(p[key]) === value) return
  p[key] = p[key]?.type === 'int' ? { type: 'int', value: Number(value) } : { type: 'bool', value }
}

export function pcfDocumentToDmx(doc: PcfDocument): DmxDocument {
  const out = structuredClone(doc.source)
  if (!out.elements.length) out.elements.push({
    type: 'DmeElement', name: 'untitled', id: crypto.randomUUID(),
    attributes: { particleSystemDefinitions: { type: 'element[]', value: [] } },
  })
  const original = new Map(doc.source.elements.map(el => [el.id, el]))
  const elements = new Map(out.elements.map(el => [el.id, el]))
  function upsert(id: string, type: string, name: string) {
    let el = elements.get(id)
    if (!el) {
      el = { id, type, name, attributes: Object.create(null) }
      elements.set(id, el)
      out.elements.push(el)
    }
    el.name = name
    return el
  }

  function writeNode(node: ParticleOperatorNode, child: boolean) {
    const el = upsert(node.id, child ? 'DmeParticleChild' : 'DmeParticleOperator', node.name)
    const p = el.attributes = structuredClone(node.params)
    const storedName = p.functionName?.type === 'string' ? p.functionName.value : el.name
    if (node.functionName !== storedName || (!child && !original.has(el.id) && !p.functionName))
      p.functionName = { type: 'string', value: node.functionName }
    writeFlag(p, 'm_bDisableOperator', !node.enabled)
    if (child) {
      const c = node as ParticleChild
      if (!sameRef(c.childRef, p.child?.type === 'element' ? p.child.value : null))
        p.child = { type: 'element', value: c.childRef }
      if (c.delay !== (p.delay?.type === 'time' || p.delay?.type === 'float' ? p.delay.value : 0))
        p.delay = { type: p.delay?.type === 'time' ? 'time' : 'float', value: c.delay }
      writeFlag(p, childFlagKey(p, 'm_bEndCap'), c.m_bEndCap)
      writeFlag(p, childFlagKey(p, 'm_bDisableChild'), c.m_bDisableChild)
    }
  }

  const seenNodes = new Set<string>()
  const systemIds = new Set(doc.systems.map(s => s.id))
  if (systemIds.size !== doc.systems.length) throw Error('Duplicate PCF system ID')
  out.elements = out.elements.filter(el => el.type !== systemType || systemIds.has(el.id))
  for (const sys of doc.systems) {
    const el = upsert(sys.id, systemType, sys.name)
    const values: Attributes = Object.assign(Object.create(null), sys.properties, sys.extraAttributes)
    for (const key of pipelineNames) {
      const nodes = sys[key]
      for (const node of nodes) {
        if (seenNodes.has(node.id)) continue
        writeNode(node, key === 'children')
        seenNodes.add(node.id)
      }
      if (el.attributes[key]?.type === 'element[]' || nodes.length)
        values[key] = { type: 'element[]', value: replaceRefs(refs(el, key), nodes.map(n => n.id), () => true) }
    }
    for (const key of Object.keys(el.attributes)) if (!Object.hasOwn(values, key)) delete el.attributes[key]
    Object.assign(el.attributes, structuredClone(values))
  }
  const root = out.elements[0]
  const rootKey = 'particleSystemDefinitions'
  if (root && root.type !== systemType) {
    const old = refs(root, rootKey)
    const listed = new Set(old)
    const topLevel = (s: ParticleSystemDef) => listed.has(s.id) || !original.has(s.id)
    const ids = doc.systems.filter(topLevel).map(s => s.id)
    const known = old.filter((id): id is string => typeof id === 'string' && original.get(id)?.type === systemType)
    if (ids.join() !== [...new Set(known)].join()) {
      const multiplicity = new Map<string, number>()
      for (const id of known) multiplicity.set(id, (multiplicity.get(id) ?? 0) + 1)
      const expanded = ids.flatMap(id => Array<string>(multiplicity.get(id) ?? 1).fill(id))
      root.attributes[rootKey] = { type: 'element[]', value: replaceRefs(old, expanded, id => original.get(id)?.type === systemType) }
    }
  }
  // Keep detached elements and opaque array slots valid when their target system is deleted.
  const removed = new Set(doc.source.elements.filter(el => el.type === systemType && !systemIds.has(el.id)).map(el => el.id))
  if (removed.size) {
    const clear = (ref: ElementRef) => typeof ref === 'string' && removed.has(ref) ? null : ref
    for (const el of out.elements) for (const attr of Object.values(el.attributes)) {
      if (attr.type === 'element') attr.value = clear(attr.value)
      if (attr.type === 'element[]') attr.value = attr.value.map(clear)
    }
  }
  return out
}
