export type EncodingVersion = 2 | 3 | 4 | 5
export type ElementRef = string | null | { stub: string }

export const scalarTypes = [
  'element', 'int', 'float', 'bool', 'string', 'binary', 'time', 'color',
  'vector2', 'vector3', 'vector4', 'qangle', 'quaternion', 'vmatrix',
] as const

interface ScalarMap {
  element: ElementRef
  int: number
  float: number
  bool: boolean
  string: string
  binary: Uint8Array
  time: number
  objectid: string
  color: number[]
  vector2: number[]
  vector3: number[]
  vector4: number[]
  qangle: number[]
  quaternion: number[]
  vmatrix: number[]
}
export type ScalarType = keyof ScalarMap
export type DmxValue = {
  [K in ScalarType]: { type: K; value: ScalarMap[K] } |
    { type: `${K}[]`; value: ScalarMap[K][] }
}[ScalarType]
export type Attributes = Record<string, DmxValue>
export interface DmxElement {
  id: string
  name: string
  type: string
  attributes: Attributes
}
export interface DmxDocument {
  encodingVersion: EncodingVersion
  formatVersion: 1 | 2
  elements: DmxElement[]
  /** Retained on import for faithful re-export, including unused strings. */
  stringTable?: string[]
  /** v3 with int32 count or v4 with int32 indices. Default is the Source layout. */
  wideLayout?: boolean
}
export const pipelineNames = [
  'emitters', 'initializers', 'operators', 'forces', 'constraints', 'renderers', 'children',
] as const
export type PipelineName = typeof pipelineNames[number]

export interface ParticleOperatorNode {
  id: string
  name: string
  functionName: string
  enabled: boolean
  params: Attributes
}
export interface ParticleChild extends ParticleOperatorNode {
  childRef: ElementRef
  delay: number
  m_bEndCap: boolean
  m_bDisableChild: boolean
}
export type ParticleSystemDef = {
  id: string
  name: string
  properties: Attributes
  extraAttributes: Attributes
  children: ParticleChild[]
} & Record<Exclude<PipelineName, 'children'>, ParticleOperatorNode[]>

export interface PcfDocument {
  systems: ParticleSystemDef[]
  /** Source graph retains the root, detached elements and opaque references. */
  source: DmxDocument
}
