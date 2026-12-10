import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { defaultGameRoot, compareSemver } from '../server/sourceAssetPlugin'
import { SourceVpkMount } from '../server/vpkReader'
import { mat3x4ToAngles, multiplyMat3x4, parseMdl, quatToMat3x4 } from '../src/formats/mdlParser'
import { ParticleSimulator } from '../src/engine/ParticleSimulator'
import { createPreset } from '../src/data/presets'

const hasGmod = fs.existsSync(defaultGameRoot)

describe('检查更新版本号比较', () => {
  it('正确比较 semver 大小', () => {
    expect(compareSemver('1.1.0', '1.0.1')).toBe(1)
    expect(compareSemver('v1.2.0', '1.1.9')).toBe(1)
    expect(compareSemver('1.1.0', 'v1.1.0')).toBe(0)
    expect(compareSemver('1.0.1', '1.1.0')).toBe(-1)
  })
})

describe('Source MDL/VVD/VTX 二进制解析器', () => {
  it('正确计算骨骼父子矩阵与 Attachment 世界坐标', () => {
    const parent = quatToMat3x4([0, 0, Math.SQRT1_2, Math.SQRT1_2], [10, 20, 30]) // +90 deg around Z
    const local = quatToMat3x4([0, 0, 0, 1], [5, 0, 2])
    const world = multiplyMat3x4(parent, local)
    expect(world[3]).toBeCloseTo(10, 4)
    expect(world[7]).toBeCloseTo(25, 4)
    expect(world[11]).toBeCloseTo(32, 4)
    const angles = mat3x4ToAngles(world)
    expect(angles[1]).toBeCloseTo(90, 2)
  })

  it.skipIf(!hasGmod)('实测解析本机 GMod 官方角色与武器 MDL（骨骼、Attachment、材质与网格）', async () => {
    const vpk = await SourceVpkMount.open(defaultGameRoot)
    const candidates = [
      'models/weapons/w_irifle.mdl',
      'models/kleiner.mdl',
      'models/props_c17/oildrum001.mdl',
    ]
    let parsedCount = 0
    let foundAttachment = false
    for (const mdlPath of candidates) {
      const mdl = await vpk.readFile(mdlPath)
      if (!mdl) continue
      const stem = mdlPath.slice(0, -4)
      const vvd = await vpk.readFile(stem + '.vvd')
      const vtx = await vpk.readFile(stem + '.dx90.vtx') ?? await vpk.readFile(stem + '.dx80.vtx')
      const parsed = parseMdl(new Uint8Array(mdl.buffer), vvd ? new Uint8Array(vvd.buffer) : null, vtx ? new Uint8Array(vtx.buffer) : null)
      expect(parsed.version).toBeGreaterThanOrEqual(44)
      expect(parsed.bones.length).toBeGreaterThan(0)
      expect(parsed.materials.length).toBeGreaterThan(0)
      expect(parsed.meshes.length).toBeGreaterThan(0)
      expect(parsed.triangleCount).toBeGreaterThan(10)
      for (const m of parsed.meshes) {
        const verts = m.positions.length / 3
        for (let i = 0; i < Math.min(m.indices.length, 200); i++) {
          expect(m.indices[i]).toBeLessThan(verts)
        }
      }
      if (parsed.attachments.length > 0) {
        foundAttachment = true
        for (const att of parsed.attachments) {
          expect(att.name.length).toBeGreaterThan(0)
          expect(att.worldPos.every(Number.isFinite)).toBe(true)
        }
        if (mdlPath.endsWith('kleiner.mdl')) {
          const eyes = parsed.attachments.find(a => a.name === 'eyes')
          expect(eyes).toBeDefined()
          expect(eyes!.worldPos[2]).toBeGreaterThan(55)
          expect(eyes!.worldPos[2]).toBeLessThan(75)
        }
      }
      parsedCount++
    }
    expect(parsedCount).toBeGreaterThanOrEqual(2)
    expect(foundAttachment).toBe(true)
  })

  it.skipIf(!hasGmod)('四端校准模型 att_calib.mdl 的 4 个 Attachment 坐标、三轴角度与局部喷射方向与 studiomdl 编译结果完全一致', () => {
    const dir = path.join(defaultGameRoot, 'models', 'meowparticle_calib')
    const mdlFile = path.join(dir, 'att_calib.mdl')
    if (!fs.existsSync(mdlFile)) return
    const parsed = parseMdl(
      new Uint8Array(fs.readFileSync(mdlFile)),
      new Uint8Array(fs.readFileSync(path.join(dir, 'att_calib.vvd'))),
      new Uint8Array(fs.readFileSync(path.join(dir, 'att_calib.dx90.vtx'))),
    )
    const byName = new Map(parsed.attachments.map(a => [a.name, a]))
    expect(byName.size).toBe(4)

    const top = byName.get('att_top')!
    expect(top.worldPos[0]).toBeCloseTo(0, 3)
    expect(top.worldPos[1]).toBeCloseTo(0, 3)
    expect(top.worldPos[2]).toBeCloseTo(72, 3)

    const front = byName.get('att_front')!
    expect(front.worldPos[0]).toBeCloseTo(20, 3)
    expect(front.worldPos[1]).toBeCloseTo(0, 3)
    expect(front.worldPos[2]).toBeCloseTo(48, 3)

    const left = byName.get('att_left')!
    expect(left.worldPos[0]).toBeCloseTo(0, 3)
    expect(left.worldPos[1]).toBeCloseTo(24, 3)
    expect(left.worldPos[2]).toBeCloseTo(36, 3)
    expect(left.worldAngles[1]).toBeCloseTo(90, 1)

    const angled = byName.get('att_right_angled')!
    expect(angled.worldPos[0]).toBeCloseTo(10, 3)
    expect(angled.worldPos[1]).toBeCloseTo(-20, 3)
    expect(angled.worldPos[2]).toBeCloseTo(18, 3)
    expect(angled.worldAngles[0]).toBeCloseTo(-30, 1)
    expect(angled.worldAngles[1]).toBeCloseTo(-45, 1)
    expect(angled.worldAngles[2]).toBeCloseTo(15, 1)

    // Verify CP0 local basis orientation matches attachment rotation when emitting along local +X
    const doc = createPreset('campfire_blaze')
    const sim = new ParticleSimulator(doc)
    const m = left.worldMatrix
    sim.controlPoints[0].origin = [...left.worldPos]
    sim.controlPoints[0].position = [...left.worldPos]
    sim.controlPoints[0].basis = [
      [m[0], m[4], m[8]],
      [m[1], m[5], m[9]],
      [m[2], m[6], m[10]],
    ]
    // Local +X of att_left (rotate 0 90 0) must point along world +Y
    expect(sim.controlPoints[0].basis[0][0]).toBeCloseTo(0, 3)
    expect(sim.controlPoints[0].basis[0][1]).toBeCloseTo(1, 3)
    expect(sim.controlPoints[0].basis[0][2]).toBeCloseTo(0, 3)
  })
})
