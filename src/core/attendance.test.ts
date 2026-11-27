import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { MemberRow } from '../shared/types'
import { computeAttendance } from './attendance'
import { decodeCsv, parseMembers } from './csv'

const samplesDir = fileURLToPath(new URL('../../samples', import.meta.url))
const files = fs.readdirSync(samplesDir).filter(f => f.endsWith('.csv')).sort()
const before = parseMembers(decodeCsv(new Uint8Array(fs.readFileSync(path.join(samplesDir, files[0])))))
const after = parseMembers(decodeCsv(new Uint8Array(fs.readFileSync(path.join(samplesDir, files[1])))))

function makeRow(name: string, meritTotal: number, faction: string): MemberRow {
  return { name, allianceRank: 0, serverRank: 0, contributionWeek: 0, meritWeek: 0, assistWeek: 0, donationWeek: 0, contributionTotal: 0, meritTotal, assistTotal: 0, donationTotal: 0, power: 0, region: '', faction }
}

describe('computeAttendance 真实样例', () => {
  const results = computeAttendance(before, after)
  it('256 人全部参与判定，无新人无退盟', () => {
    expect(results.length).toBe(256)
    expect(results.filter(r => r.status === 'new').length).toBe(0)
    expect(results.filter(r => r.status === 'left').length).toBe(0)
  })
  it('spec 口径：战功总量相减 > 0 出勤，共 121 人出勤、135 人缺勤', () => {
    expect(results.filter(r => r.status === 'attended').length).toBe(121)
    expect(results.filter(r => r.status === 'absent').length).toBe(135)
  })
  it('门阀取后表（考勤当时）归属', () => {
    const r = results.find(x => x.name === '无极可达鸭')!
    expect(r.faction).toBe('天柚无极')
    expect(r.delta).toBe(6898910 - 6888017)
  })
})

describe('computeAttendance 边界（补充夹具，真实样例无此场景）', () => {
  it('新人不计：仅后表有的成员 status=new，无增量', () => {
    const results = computeAttendance([makeRow('甲', 100, 'A')], [makeRow('甲', 150, 'A'), makeRow('乙', 999, 'B')])
    const newcomer = results.find(r => r.name === '乙')!
    expect(newcomer.status).toBe('new')
    expect(newcomer.delta).toBeNull()
    expect(newcomer.meritBefore).toBeNull()
  })
  it('退盟剔除：仅前表有的成员 status=left，门阀取前表', () => {
    const results = computeAttendance([makeRow('甲', 100, 'A'), makeRow('丙', 50, 'C')], [makeRow('甲', 150, 'A')])
    const leaver = results.find(r => r.name === '丙')!
    expect(leaver.status).toBe('left')
    expect(leaver.faction).toBe('C')
  })
  it('换门阀：门阀取后表，增量照常判定', () => {
    const results = computeAttendance([makeRow('甲', 100, 'A')], [makeRow('甲', 150, 'B')])
    expect(results[0].faction).toBe('B')
    expect(results[0].status).toBe('attended')
  })
  it('增量为 0 或负数均缺勤', () => {
    const results = computeAttendance([makeRow('甲', 100, 'A'), makeRow('乙', 100, 'A')], [makeRow('甲', 100, 'A'), makeRow('乙', 90, 'A')])
    expect(results.every(r => r.status === 'absent')).toBe(true)
  })
})