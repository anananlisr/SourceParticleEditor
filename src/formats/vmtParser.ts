export interface KeyValue {
  key: string
  value: string | KeyValue[]
}
export interface ParticleMaterial {
  shader: string
  baseTexture?: string
  basetexture?: string
  additive: boolean
  addSelf: number
  blendFrames: boolean
  minSize: number
  maxSize: number
  noCull: boolean
  translucent: boolean
  alphaTest: boolean
  vertexColor: boolean
  vertexAlpha: boolean
  depthBlend: boolean
  overbrightFactor: number
  entries: KeyValue[]
}

// Tokenize in order so comment delimiters inside quoted paths remain literal.
function tokens(text: string) {
  const pattern = /\s+|\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|[{}]|[^\s{}"]+/gy
  const out: { text: string; brace: boolean }[] = []
  while (pattern.lastIndex < text.length) {
    const match = pattern.exec(text)
    if (!match) throw Error('Invalid VMT token')
    const token = match[0]
    if (/^\s|^\/\/|^\/\*/.test(token)) continue
    const quoted = token.startsWith('"')
    out.push({ text: quoted ? token.slice(1, -1).replace(/\\(["\\])/g, '$1') : token,
      brace: !quoted && (token === '{' || token === '}') })
  }
  return out
}

export function parseVmt(text: string): ParticleMaterial {
  const stream = tokens(text)
  let pos = 0
  const shader = stream[pos++]
  function block(): KeyValue[] {
    const open = stream[pos++]
    if (!open?.brace || open.text !== '{') throw Error('Expected VMT opening brace')
    const entries: KeyValue[] = []
    while (pos < stream.length) {
      const key = stream[pos++]
      if (key.brace && key.text === '}') return entries
      const token = stream[pos]
      if (key.brace || !token || token.brace && token.text === '}') throw Error('Missing VMT parameter value')
      const value = token.brace ? block() : stream[pos++].text
      entries.push({ key: key.text, value })
      // Retain the static material parameters; platform predicates are not evaluated.
      if (/^\[.*\]$/.test(stream[pos]?.text ?? '')) pos++
    }
    throw Error('Unterminated VMT block')
  }
  if (!shader || shader.brace) throw Error('Missing VMT shader')
  const entries = block()
  if (pos !== stream.length) throw Error('Unexpected trailing VMT tokens')
  const values = new Map<string, string>()
  for (const { key, value } of entries) if (typeof value === 'string') values.set(key.toLowerCase(), value)
  const flag = (key: string) => {
    const v = values.get(key)?.trim()
    return v?.toLowerCase() === 'true' || (Number.isFinite(Number(v)) && Number(v) !== 0)
  }
  const number = (key: string, fallback: number) => {
    const n = Number(values.get(key))
    return Number.isFinite(n) ? n : fallback
  }
  const baseTexture = values.get('$basetexture')?.replaceAll('\\', '/')
  return {
    shader: shader.text, entries, baseTexture, basetexture:baseTexture,
    additive: flag('$additive'), translucent: flag('$translucent'), alphaTest: flag('$alphatest'),
    vertexColor: flag('$vertexcolor'), vertexAlpha: flag('$vertexalpha'), depthBlend: flag('$depthblend'),
    overbrightFactor:number('$overbrightfactor',1), addSelf:number('$addself',0),
    blendFrames:!values.has('$blendframes') || flag('$blendframes'), noCull:flag('$nocull'),
    minSize:number('$minsize',0), maxSize:number('$maxsize',1),
  }
}
