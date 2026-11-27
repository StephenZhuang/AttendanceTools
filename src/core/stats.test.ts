import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { MemberResult } from '../shared/types'
import { computeAttendance } from './attendance'
import { decodeCsv, parseMembers } from './csv'
import { aggregateAttendance, averageRate, inRange, memberRate } from './stats'

const samplesDir = fileURLToPath(new URL('../../samples', import.meta.url))
const files = fs.readdirSync(samplesDir).filter(f => f.endsWith('.csv')).sort()
const before = parseMembers(decodeCsv(new Uint8Array(fs.readFileSync(path.join(samplesDir, files[0])))))
const after = parseMembers(decodeCsv(new Uint8Array(fs.readFileSync(path.join(samplesDir, files[1])))))
const results = computeAttendance(before, after)

describe('aggregateAttendance 真实样例', () => {
  it('全盟：应考勤 256、出勤 121', () => {
    const stats = aggregateAttendance(results, [])
    expect(stats.eligible).toBe(256)
    expect(stats.attended).toBe(121)
    expect(stats.rate).toBeCloseTo(121 / 256, 10)
  })
  it('7 个门阀分组，含「无门阀」', () => {
    const stats = aggregateAttendance(results, [])
    expect(stats.factions.length).toBe(7)
    expect(stats.factions.map(f => f.faction).sort()).toEqual(['天柚无极', '无双', '无门阀', '未来可期', '桃', '無璃', '虎团'].sort())
  })
  it('门阀平均增加战功 = 仅出勤者增量平均（spec 口径，从原始表独立推导）', () => {
    const stats = aggregateAttendance(results, [])
    const faction = '天柚无极'
    const attendedDeltas = after
      .filter(a => a.faction === faction)
      .map(a => a.meritTotal - before.find(b => b.name === a.name)!.meritTotal)
      .filter(d => d > 0)
    const expected = attendedDeltas.reduce((s, d) => s + d, 0) / attendedDeltas.length
    expect(stats.factions.find(f => f.faction === faction)!.avgDelta).toBeCloseTo(expected, 6)
  })
  it('忽略门阀：该门阀成员不计出勤/缺勤/应参与，全盟分母同步缩小', () => {
    const ignored = '无门阀'
    const ignoredCount = results.filter(r => r.faction === ignored).length
    const stats = aggregateAttendance(results, [ignored])
    expect(stats.eligible).toBe(256 - ignoredCount)
    expect(stats.factions.some(f => f.faction === ignored)).toBe(false)
  })
})

describe('aggregateAttendance 忽略名单对新人/退盟名单同样过滤', () => {
  const synthetic: MemberResult[] = [
    { name: '甲', faction: 'A', meritBefore: 1, meritAfter: 2, delta: 1, status: 'attended' },
    { name: '乙', faction: 'B', meritBefore: null, meritAfter: 9, delta: null, status: 'new' },
    { name: '丙', faction: 'B', meritBefore: 9, meritAfter: null, delta: null, status: 'left' }
  ]
  it('忽略 B 后新人/退盟名单不含 B 门阀成员', () => {
    const stats = aggregateAttendance(synthetic, ['B'])
    expect(stats.newcomers).toEqual([])
    expect(stats.leavers).toEqual([])
    expect(stats.eligible).toBe(1)
  })
})

describe('inRange 整区间落入', () => {
  const att = { startTime: '2026-11-27T08:52:05', endTime: '2026-11-27T09:07:58' }
  it('完全包含（含边界相等）计入', () => {
    expect(inRange(att, { start: '2026-11-27T08:52:05', end: '2026-11-27T09:07:58' })).toBe(true)
    expect(inRange(att, { start: '2026-11-01T00:00:00', end: '2026-11-30T23:59:59' })).toBe(true)
  })
  it('部分重叠不计入', () => {
    expect(inRange(att, { start: '2026-11-27T09:00:00', end: '2026-11-27T10:00:00' })).toBe(false)
    expect(inRange(att, { start: '2026-11-27T08:00:00', end: '2026-11-27T09:00:00' })).toBe(false)
  })
})

describe('averageRate 简单平均', () => {
  it('各次权重相同', () => {
    expect(averageRate([0.5, 1])).toBeCloseTo(0.75, 10)
  })
  it('空集合为 0', () => {
    expect(averageRate([])).toBe(0)
  })
})

describe('memberRate 跟人走', () => {
  it('只计 attended/absent，new/left 不计应参与', () => {
    const r = memberRate(['attended', 'absent', 'new', 'left'])
    expect(r.eligible).toBe(2)
    expect(r.attended).toBe(1)
    expect(r.rate).toBe(0.5)
  })
})