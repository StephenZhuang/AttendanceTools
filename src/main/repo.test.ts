import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { decodeCsv, parseMembers } from '../core/csv'
import type { AttendanceMeta, MemberRow, Season, UploadInput } from '../shared/types'
import { openDb } from './db'
import { Repo } from './repo'

const require = createRequire(import.meta.url)
const wasm = new Uint8Array(fs.readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm')))

const samplesDir = fileURLToPath(new URL('../../samples', import.meta.url))
const sampleFiles = fs.readdirSync(samplesDir).filter(f => f.endsWith('.csv')).sort()
function sampleUpload(idx: number): UploadInput {
  const rawCsv = decodeCsv(new Uint8Array(fs.readFileSync(path.join(samplesDir, sampleFiles[idx]))))
  const fileTime = idx === 0 ? '2026-11-27T08:52:05' : '2026-11-27T09:07:58'
  return { filename: sampleFiles[idx], fileTime, rawCsv, rows: parseMembers(rawCsv) }
}
function makeRow(name: string, meritTotal: number, faction: string): MemberRow {
  return { name, allianceRank: 0, serverRank: 0, contributionWeek: 0, meritWeek: 0, assistWeek: 0, donationWeek: 0, contributionTotal: 0, meritTotal, assistTotal: 0, donationTotal: 0, power: 0, region: '', faction }
}
function syntheticUpload(fileTime: string, rows: MemberRow[]): UploadInput {
  return { filename: `synthetic-${fileTime}.csv`, fileTime, rawCsv: '', rows }
}

async function freshRepo(): Promise<Repo> {
  const db = await openDb(wasm)
  return new Repo(db, () => {})
}

describe('同盟/赛季/节点/设置', () => {
  it('创建并列出同盟', async () => {
    const repo = await freshRepo()
    const a = repo.createAlliance('测试同盟')
    expect(repo.listAlliances().map(x => x.name)).toEqual(['测试同盟'])
    expect(a.id).toBeGreaterThan(0)
  })
  it('最新赛季为活跃，旧赛季派生归档', async () => {
    const repo = await freshRepo()
    const a = repo.createAlliance('A')
    const s1 = repo.createSeason(a.id, 'S1', '2026-01-01T00:00:00')
    const s2 = repo.createSeason(a.id, 'S2', '2026-06-01T00:00:00')
    const list = repo.listSeasons(a.id)
    expect(list.find(s => s.id === s1.id)!.isLatest).toBe(false)
    expect(list.find(s => s.id === s2.id)!.isLatest).toBe(true)
    expect(repo.isLatestSeason(s2.id)).toBe(true)
    expect(repo.isLatestSeason(s1.id)).toBe(false)
  })
  it('节点增删改', async () => {
    const repo = await freshRepo()
    const a = repo.createAlliance('A')
    const s = repo.createSeason(a.id, 'S1', '2026-01-01T00:00:00')
    const n = repo.saveNode(s.id, null, '一阶段结束', '2026-02-01T00:00:00')
    expect(repo.listNodes(s.id).length).toBe(1)
    repo.saveNode(s.id, n.id, '一阶段结束（改）', '2026-02-02T00:00:00')
    expect(repo.listNodes(s.id)[0].name).toBe('一阶段结束（改）')
    repo.deleteNode(s.id, n.id)
    expect(repo.listNodes(s.id).length).toBe(0)
  })
  it('设置读写', async () => {
    const repo = await freshRepo()
    expect(repo.getSetting('last_alliance_id')).toBeNull()
    repo.setSetting('last_alliance_id', '3')
    expect(repo.getSetting('last_alliance_id')).toBe('3')
  })
})

describe('外键约束', () => {
  it('非法外键写入被拒绝', async () => {
    const repo = await freshRepo()
    expect(() => repo.createSeason(999, 'S1', '2026-01-01T00:00:00')).toThrow()
  })
})

describe('考勤存取与成员建档', () => {
  it('真实样例入库：256 人建档，判定 121 出勤，快照全字段留档', async () => {
    const repo = await freshRepo()
    const a = repo.createAlliance('A')
    const s = repo.createSeason(a.id, 'S1', '2026-11-01T00:00:00')
    const meta = repo.createAttendance(s.id, '2026-11-27T08:52:05', '2026-11-27T09:07:58', [], sampleUpload(0), sampleUpload(1))
    expect(repo.listMembers(a.id).length).toBe(256)
    const detail = repo.getAttendanceDetail(meta.id)
    expect(detail.results.filter(r => r.status === 'attended').length).toBe(121)
    expect(Object.keys(detail.memberIds).length).toBe(256)
    const first = repo.listMembers(a.id).find(m => m.name === '无极可达鸭')!
    const snaps = repo.getMemberSnapshots(first.id)
    expect(snaps.length).toBe(2)
    expect(snaps[0].meritTotal).toBe(6888017)
    expect(snaps[1].meritTotal).toBe(6898910)
  })
  it('新人自动建档不计本次；退盟标记 left；回归恢复 active', async () => {
    const repo = await freshRepo()
    const a = repo.createAlliance('A')
    const s = repo.createSeason(a.id, 'S1', '2026-11-01T00:00:00')
    const m1 = repo.createAttendance(s.id, '2026-11-27T08:00:00', '2026-11-27T09:00:00', [],
      syntheticUpload('2026-11-27T08:00:00', [makeRow('甲', 100, 'A'), makeRow('丙', 50, 'C')]),
      syntheticUpload('2026-11-27T09:00:00', [makeRow('甲', 150, 'A'), makeRow('乙', 999, 'B')]))
    const d1 = repo.getAttendanceDetail(m1.id)
    expect(d1.results.find(r => r.name === '乙')!.status).toBe('new')
    expect(repo.listMembers(a.id).find(m => m.name === '丙')!.status).toBe('left')
    expect(repo.listMembers(a.id).find(m => m.name === '乙')!.status).toBe('active')
    repo.createAttendance(s.id, '2026-11-28T08:00:00', '2026-11-28T09:00:00', [],
      syntheticUpload('2026-11-28T08:00:00', [makeRow('甲', 150, 'A'), makeRow('丙', 50, 'C')]),
      syntheticUpload('2026-11-28T09:00:00', [makeRow('甲', 200, 'A'), makeRow('丙', 60, 'C')]))
    expect(repo.listMembers(a.id).find(m => m.name === '丙')!.status).toBe('active')
  })
  it('删除考勤为软删除：列表与统计排除，快照与原始留档保留，忽略名单回退', async () => {
    const db = await openDb(wasm)
    const repo = new Repo(db, () => {})
    const a = repo.createAlliance('A')
    const s = repo.createSeason(a.id, 'S1', '2026-11-01T00:00:00')
    const m1 = repo.createAttendance(s.id, '2026-11-27T08:00:00', '2026-11-27T09:00:00', ['桃'],
      syntheticUpload('2026-11-27T08:00:00', [makeRow('甲', 100, 'A')]),
      syntheticUpload('2026-11-27T09:00:00', [makeRow('甲', 150, 'A')]))
    const m2 = repo.createAttendance(s.id, '2026-11-28T08:00:00', '2026-11-28T09:00:00', ['无门阀'],
      syntheticUpload('2026-11-28T08:00:00', [makeRow('甲', 150, 'A')]),
      syntheticUpload('2026-11-28T09:00:00', [makeRow('甲', 200, 'A')]))
    repo.deleteAttendance(s.id, m2.id)
    expect(repo.listAttendances(s.id).map(x => x.id)).toEqual([m1.id])
    // 快照与原始 CSV 留档保留，仅打 deleted 标记
    const member = repo.listMembers(a.id).find(m => m.name === '甲')!
    expect(repo.getMemberSnapshots(member.id).length).toBe(4)
    expect(db.exec('SELECT COUNT(*) FROM upload')[0].values[0][0]).toBe(4)
    expect(db.exec(`SELECT deleted FROM attendance WHERE id = ${m2.id}`)[0].values[0][0]).toBe(1)
    const stats = repo.getRangeStats(s.id, { start: '2026-11-01T00:00:00', end: '2026-11-30T23:59:59' })
    expect(stats.attendanceCount).toBe(1)
    expect(repo.getLastIgnored(a.id)).toEqual(['桃'])
    expect(repo.listMembers(a.id).length).toBe(1)
  })
  it('忽略名单更新与默认继承（取同盟最近一次考勤）', async () => {
    const repo = await freshRepo()
    const a = repo.createAlliance('A')
    const s = repo.createSeason(a.id, 'S1', '2026-11-01T00:00:00')
    expect(repo.getLastIgnored(a.id)).toEqual([])
    const meta = repo.createAttendance(s.id, '2026-11-27T08:52:05', '2026-11-27T09:07:58', ['无门阀'], sampleUpload(0), sampleUpload(1))
    expect(repo.getLastIgnored(a.id)).toEqual(['无门阀'])
    repo.updateIgnored(s.id, meta.id, ['桃'])
    expect(repo.getAttendanceDetail(meta.id).meta.ignored).toEqual(['桃'])
    expect(repo.getLastIgnored(a.id)).toEqual(['桃'])
  })
})

describe('改名合并', () => {
  it('合并后快照改挂目标，旧名解析到目标，历史跟人走', async () => {
    const repo = await freshRepo()
    const a = repo.createAlliance('A')
    const s = repo.createSeason(a.id, 'S1', '2026-11-01T00:00:00')
    repo.createAttendance(s.id, '2026-11-27T08:00:00', '2026-11-27T09:00:00', [],
      syntheticUpload('2026-11-27T08:00:00', [makeRow('旧名', 100, 'A')]),
      syntheticUpload('2026-11-27T09:00:00', [makeRow('旧名', 150, 'A')]))
    repo.createAttendance(s.id, '2026-11-28T08:00:00', '2026-11-28T09:00:00', [],
      syntheticUpload('2026-11-28T08:00:00', [makeRow('新名', 150, 'A')]),
      syntheticUpload('2026-11-28T09:00:00', [makeRow('新名', 200, 'A')]))
    const old = repo.listMembers(a.id).find(m => m.name === '旧名')!
    const target = repo.listMembers(a.id).find(m => m.name === '新名')!
    repo.mergeMembers(old.id, target.id)
    expect(repo.listMembers(a.id).find(m => m.id === old.id)!.status).toBe('merged')
    expect(repo.getMemberSnapshots(target.id).length).toBe(4)
    expect(repo.ensureMember(a.id, '旧名').id).toBe(target.id)
    const stats = repo.getRangeStats(s.id, { start: '2026-11-01T00:00:00', end: '2026-11-30T23:59:59' })
    const row = stats.members.find(m => m.memberId === target.id)!
    expect(row.name).toBe('新名')
    expect(row.eligible).toBe(2)
    expect(row.attended).toBe(2)
  })
})

describe('批量写入事务', () => {
  it('createAttendance/deleteAttendance 各只触发一次 persist', async () => {
    let calls = 0
    const db = await openDb(wasm)
    const repo = new Repo(db, () => { calls += 1 })
    const a = repo.createAlliance('A')
    const s = repo.createSeason(a.id, 'S1', '2026-11-01T00:00:00')
    calls = 0
    const meta = repo.createAttendance(s.id, '2026-11-27T08:52:05', '2026-11-27T09:07:58', [], sampleUpload(0), sampleUpload(1))
    expect(calls).toBe(1)
    calls = 0
    repo.deleteAttendance(s.id, meta.id)
    expect(calls).toBe(1)
  })
})

describe('getRangeStats 赛季/阶段汇总', () => {
  it('整区间落入筛选；全盟与门阀出勤率为各次简单平均；成员跟人累计', async () => {
    const repo = await freshRepo()
    const a = repo.createAlliance('A')
    const s = repo.createSeason(a.id, 'S1', '2026-11-01T00:00:00')
    // 第一次：甲出勤、乙缺勤（A 门阀 1/2）
    repo.createAttendance(s.id, '2026-11-27T08:00:00', '2026-11-27T09:00:00', [],
      syntheticUpload('2026-11-27T08:00:00', [makeRow('甲', 100, 'A'), makeRow('乙', 100, 'A')]),
      syntheticUpload('2026-11-27T09:00:00', [makeRow('甲', 150, 'A'), makeRow('乙', 100, 'A')]))
    // 第二次：甲缺勤、乙出勤（A 门阀 1/2）
    repo.createAttendance(s.id, '2026-11-28T08:00:00', '2026-11-28T09:00:00', [],
      syntheticUpload('2026-11-28T08:00:00', [makeRow('甲', 150, 'A'), makeRow('乙', 100, 'A')]),
      syntheticUpload('2026-11-28T09:00:00', [makeRow('甲', 150, 'A'), makeRow('乙', 120, 'A')]))
    // 范围外一次（整区间未落入）
    repo.createAttendance(s.id, '2026-12-01T08:00:00', '2026-12-01T09:00:00', [],
      syntheticUpload('2026-12-01T08:00:00', [makeRow('甲', 150, 'A')]),
      syntheticUpload('2026-12-01T09:00:00', [makeRow('甲', 999, 'A')]))
    const stats = repo.getRangeStats(s.id, { start: '2026-11-01T00:00:00', end: '2026-11-30T23:59:59' })
    expect(stats.attendanceCount).toBe(2)
    expect(stats.allianceRate).toBeCloseTo(0.5, 10)
    expect(stats.factions.find(f => f.faction === 'A')!.rate).toBeCloseTo(0.5, 10)
    expect(stats.factions.find(f => f.faction === 'A')!.attendances).toBe(2)
    expect(stats.members.find(m => m.name === '甲')!.rate).toBeCloseTo(0.5, 10)
    expect(stats.members.find(m => m.name === '乙')!.rate).toBeCloseTo(0.5, 10)
  })
  it('门阀出勤率按从高到低排列', async () => {
    const repo = await freshRepo()
    const a = repo.createAlliance('A')
    const s = repo.createSeason(a.id, 'S1', '2026-11-01T00:00:00')
    // B 门阀先出现且全缺勤，A 门阀后出现且全勤；输出应为 A、B
    repo.createAttendance(s.id, '2026-11-27T08:00:00', '2026-11-27T09:00:00', [],
      syntheticUpload('2026-11-27T08:00:00', [makeRow('甲', 100, 'B'), makeRow('乙', 100, 'A')]),
      syntheticUpload('2026-11-27T09:00:00', [makeRow('甲', 100, 'B'), makeRow('乙', 150, 'A')]))
    const stats = repo.getRangeStats(s.id, { start: '2026-11-01T00:00:00', end: '2026-11-30T23:59:59' })
    expect(stats.factions.map(f => f.faction)).toEqual(['A', 'B'])
  })
  it('各次考勤按各自忽略名单计算', async () => {
    const repo = await freshRepo()
    const a = repo.createAlliance('A')
    const s = repo.createSeason(a.id, 'S1', '2026-11-01T00:00:00')
    repo.createAttendance(s.id, '2026-11-27T08:00:00', '2026-11-27T09:00:00', ['B'],
      syntheticUpload('2026-11-27T08:00:00', [makeRow('甲', 100, 'A'), makeRow('乙', 100, 'B')]),
      syntheticUpload('2026-11-27T09:00:00', [makeRow('甲', 150, 'A'), makeRow('乙', 100, 'B')]))
    const stats = repo.getRangeStats(s.id, { start: '2026-11-01T00:00:00', end: '2026-11-30T23:59:59' })
    expect(stats.allianceRate).toBe(1)
    expect(stats.members.some(m => m.name === '乙')).toBe(false)
    expect(stats.factions.some(f => f.faction === 'B')).toBe(false)
  })
})

describe('数据完整性守卫', () => {
  it('已合并成员不能再作为合并源', async () => {
    const repo = await freshRepo()
    const a = repo.createAlliance('A')
    const s = repo.createSeason(a.id, 'S1', '2026-11-01T00:00:00')
    repo.createAttendance(s.id, '2026-11-27T08:00:00', '2026-11-27T09:00:00', [],
      syntheticUpload('2026-11-27T08:00:00', [makeRow('旧名', 100, 'A')]),
      syntheticUpload('2026-11-27T09:00:00', [makeRow('旧名', 150, 'A')]))
    repo.createAttendance(s.id, '2026-11-28T08:00:00', '2026-11-28T09:00:00', [],
      syntheticUpload('2026-11-28T08:00:00', [makeRow('新名', 150, 'A')]),
      syntheticUpload('2026-11-28T09:00:00', [makeRow('新名', 200, 'A')]))
    repo.createAttendance(s.id, '2026-11-29T08:00:00', '2026-11-29T09:00:00', [],
      syntheticUpload('2026-11-29T08:00:00', [makeRow('第三', 200, 'A')]),
      syntheticUpload('2026-11-29T09:00:00', [makeRow('第三', 250, 'A')]))
    const old = repo.listMembers(a.id).find(m => m.name === '旧名')!
    const target = repo.listMembers(a.id).find(m => m.name === '新名')!
    const third = repo.listMembers(a.id).find(m => m.name === '第三')!
    repo.mergeMembers(old.id, target.id)
    expect(() => repo.mergeMembers(old.id, third.id)).toThrow(/已被合并/)
  })
  it('前后表按入库顺序判定，文件时间倒置不交换语义', async () => {
    const repo = await freshRepo()
    const a = repo.createAlliance('A')
    const s = repo.createSeason(a.id, 'S1', '2026-11-01T00:00:00')
    const meta = repo.createAttendance(s.id, '2026-11-27T08:00:00', '2026-11-27T09:00:00', [],
      syntheticUpload('2026-11-27T10:00:00', [makeRow('甲', 100, 'A')]),
      syntheticUpload('2026-11-27T09:00:00', [makeRow('甲', 150, 'A')]))
    const detail = repo.getAttendanceDetail(meta.id)
    expect(detail.results.find(r => r.name === '甲')!.status).toBe('attended')
  })
  it('批量中途失败回滚且零落盘', async () => {
    let calls = 0
    const db = await openDb(wasm)
    const repo = new Repo(db, () => { calls += 1 })
    const a = repo.createAlliance('A')
    const s = repo.createSeason(a.id, 'S1', '2026-11-01T00:00:00')
    calls = 0
    const bad = { ...makeRow('乙', 100, 'B'), faction: undefined as unknown as string }
    expect(() => repo.createAttendance(s.id, '2026-11-27T08:00:00', '2026-11-27T09:00:00', [],
      syntheticUpload('2026-11-27T08:00:00', [makeRow('甲', 100, 'A')]),
      syntheticUpload('2026-11-27T09:00:00', [bad]))).toThrow()
    expect(calls).toBe(0)
    expect(repo.listAttendances(s.id).length).toBe(0)
    expect(repo.listMembers(a.id).length).toBe(0)
  })
})

describe('归档数据跨赛季写入守卫', () => {
  it('用最新赛季 id 操作归档赛季的节点/考勤被拒绝', async () => {
    const repo = await freshRepo()
    const a = repo.createAlliance('A')
    const s1 = repo.createSeason(a.id, 'S1', '2026-01-01T00:00:00')
    const n = repo.saveNode(s1.id, null, '节点', '2026-02-01T00:00:00')
    const meta = repo.createAttendance(s1.id, '2026-01-10T08:00:00', '2026-01-10T09:00:00', [],
      syntheticUpload('2026-01-10T08:00:00', [makeRow('甲', 100, 'A')]),
      syntheticUpload('2026-01-10T09:00:00', [makeRow('甲', 150, 'A')]))
    const s2 = repo.createSeason(a.id, 'S2', '2026-06-01T00:00:00')
    expect(() => repo.deleteNode(s2.id, n.id)).toThrow(/不属于当前赛季/)
    expect(() => repo.saveNode(s2.id, n.id, '改', '2026-02-02T00:00:00')).toThrow(/不属于当前赛季/)
    expect(() => repo.updateIgnored(s2.id, meta.id, ['A'])).toThrow(/不属于当前赛季/)
    expect(() => repo.deleteAttendance(s2.id, meta.id)).toThrow(/不属于当前赛季/)
    expect(repo.listNodes(s1.id).length).toBe(1)
    expect(repo.listAttendances(s1.id).length).toBe(1)
    expect(repo.getAttendanceDetail(meta.id).meta.ignored).toEqual([])
  })
})

describe('成员出勤历史', () => {
  async function setup(): Promise<{ repo: Repo; allianceId: number; seasonId: number }> {
    const repo = await freshRepo()
    const a = repo.createAlliance('历史同盟')
    const s = repo.createSeason(a.id, 'S1', '2026-11-01T00:00:00')
    return { repo, allianceId: a.id, seasonId: s.id }
  }
  const up = (t: string, rows: MemberRow[]): UploadInput => syntheticUpload(t, rows)

  it('按场次标注出勤/缺勤/新增/未参与', async () => {
    const { repo, allianceId, seasonId } = await setup()
    repo.createAttendance(seasonId, '2026-11-02T08:00:00', '2026-11-02T20:00:00', [],
      up('2026-11-02T08:00:00', [makeRow('甲', 10, 'F1'), makeRow('乙', 10, 'F1')]),
      up('2026-11-02T20:00:00', [makeRow('甲', 20, 'F1'), makeRow('乙', 10, 'F1')]))
    repo.createAttendance(seasonId, '2026-11-03T08:00:00', '2026-11-03T20:00:00', [],
      up('2026-11-03T08:00:00', [makeRow('甲', 20, 'F1')]),
      up('2026-11-03T20:00:00', [makeRow('甲', 30, 'F1'), makeRow('丙', 5, 'F2')]))
    const h = repo.getSeasonMemberHistories(seasonId)
    const id = (name: string): number => repo.listMembers(allianceId).find(m => m.name === name)!.id
    expect(h[id('甲')].map(e => e.status)).toEqual(['attended', 'attended'])
    expect(h[id('乙')].map(e => e.status)).toEqual(['absent', 'none'])
    expect(h[id('丙')].map(e => e.status)).toEqual(['none', 'new'])
    expect(h[id('甲')][0]).toMatchObject({ startTime: '2026-11-02T08:00:00', endTime: '2026-11-02T20:00:00' })
  })

  it('门阀被忽略的场次记为不计', async () => {
    const { repo, allianceId, seasonId } = await setup()
    repo.createAttendance(seasonId, '2026-11-02T08:00:00', '2026-11-02T20:00:00', ['F1'],
      up('2026-11-02T08:00:00', [makeRow('甲', 10, 'F1'), makeRow('乙', 10, 'F2')]),
      up('2026-11-02T20:00:00', [makeRow('甲', 20, 'F1'), makeRow('乙', 20, 'F2')]))
    const h = repo.getSeasonMemberHistories(seasonId)
    const all = repo.listMembers(allianceId)
    expect(h[all.find(m => m.name === '甲')!.id].map(e => e.status)).toEqual(['ignored'])
    expect(h[all.find(m => m.name === '乙')!.id].map(e => e.status)).toEqual(['attended'])
  })

  it('改名合并后历史跟随目标成员', async () => {
    const { repo, allianceId, seasonId } = await setup()
    repo.createAttendance(seasonId, '2026-11-02T08:00:00', '2026-11-02T20:00:00', [],
      up('2026-11-02T08:00:00', [makeRow('旧名', 10, 'F1'), makeRow('目标', 10, 'F1')]),
      up('2026-11-02T20:00:00', [makeRow('旧名', 30, 'F1'), makeRow('目标', 10, 'F1')]))
    const ms = repo.listMembers(allianceId)
    const oldM = ms.find(m => m.name === '旧名')!
    const target = ms.find(m => m.name === '目标')!
    repo.mergeMembers(oldM.id, target.id)
    const h = repo.getSeasonMemberHistories(seasonId)
    expect(h[oldM.id]).toBeUndefined()
    expect(h[target.id].map(e => e.status)).toEqual(['attended'])
  })
})

describe('管理操作：改名与删除', () => {
  async function seeded(): Promise<{ repo: Repo; allianceId: number; s1: Season; s2: Season }> {
    const repo = await freshRepo()
    const a = repo.createAlliance('manage-a')
    const s1 = repo.createSeason(a.id, 'S1', '2026-01-01T00:00:00')
    const s2 = repo.createSeason(a.id, 'S2', '2026-06-01T00:00:00')
    return { repo, allianceId: a.id, s1, s2 }
  }

  it('同盟改名；重名报错', async () => {
    const repo = await freshRepo()
    const a = repo.createAlliance('A')
    repo.createAlliance('B')
    repo.renameAlliance(a.id, 'A2')
    expect(repo.listAlliances().map(x => x.name)).toEqual(['A2', 'B'])
    expect(() => repo.renameAlliance(a.id, 'B')).toThrow('同盟名已存在')
  })

  it('赛季改名即时生效', async () => {
    const { repo, allianceId, s1 } = await seeded()
    repo.renameSeason(s1.id, 'S1-改')
    expect(repo.listSeasons(allianceId).find(s => s.id === s1.id)!.name).toBe('S1-改')
  })

  it('列表携带赛季数/成员数/考勤次数，软删考勤不计入', async () => {
    const { repo, allianceId, s1, s2 } = await seeded()
    const att = repo.createAttendance(s1.id, '2026-01-02T08:00:00', '2026-01-02T20:00:00', [],
      syntheticUpload('2026-01-02T08:00:00', [makeRow('甲', 10, 'F1')]),
      syntheticUpload('2026-01-02T20:00:00', [makeRow('甲', 20, 'F1')]))
    repo.createAttendance(s1.id, '2026-01-03T08:00:00', '2026-01-03T20:00:00', [],
      syntheticUpload('2026-01-03T08:00:00', [makeRow('甲', 20, 'F1')]),
      syntheticUpload('2026-01-03T20:00:00', [makeRow('甲', 30, 'F1')]))
    repo.deleteAttendance(s1.id, att.id)
    const all = repo.listAlliances().find(x => x.id === allianceId)!
    expect(all.seasonCount).toBe(2)
    expect(all.memberCount).toBe(1)
    expect(all.attendanceCount).toBe(1)
    const list = repo.listSeasons(allianceId)
    expect(list.find(s => s.id === s1.id)!.attendanceCount).toBe(1)
    expect(list.find(s => s.id === s2.id)!.attendanceCount).toBe(0)
  })

  it('删除赛季级联清理考勤/快照/节点，成员档案保留，最新回退', async () => {
    const db = await openDb(wasm)
    const repo = new Repo(db, () => {})
    const a = repo.createAlliance('manage-a')
    const allianceId = a.id
    const s1 = repo.createSeason(a.id, 'S1', '2026-01-01T00:00:00')
    const s2 = repo.createSeason(a.id, 'S2', '2026-06-01T00:00:00')
    repo.saveNode(s1.id, null, '中期结算', '2026-03-01T00:00:00')
    repo.createAttendance(s1.id, '2026-01-02T08:00:00', '2026-01-02T20:00:00', [],
      syntheticUpload('2026-01-02T08:00:00', [makeRow('甲', 10, 'F1')]),
      syntheticUpload('2026-01-02T20:00:00', [makeRow('甲', 20, 'F1')]))
    const gone = repo.createAttendance(s1.id, '2026-01-04T08:00:00', '2026-01-04T20:00:00', [],
      syntheticUpload('2026-01-04T08:00:00', [makeRow('甲', 30, 'F1')]),
      syntheticUpload('2026-01-04T20:00:00', [makeRow('甲', 40, 'F1')]))
    repo.deleteAttendance(s1.id, gone.id)
    const m = repo.listMembers(allianceId).find(x => x.name === '甲')!
    expect(repo.getMemberSnapshots(m.id).length).toBe(4)
    repo.deleteSeason(s2.id)
    expect(repo.listSeasons(allianceId).map(s => s.id)).toEqual([s1.id])
    expect(repo.isLatestSeason(s1.id)).toBe(true)
    repo.deleteSeason(s1.id)
    expect(repo.listAttendances(s1.id)).toEqual([])
    expect(repo.listNodes(s1.id)).toEqual([])
    expect(repo.getMemberSnapshots(m.id)).toEqual([])
    expect(repo.listMembers(allianceId).map(x => x.name)).toEqual(['甲'])
    expect(db.exec('SELECT COUNT(*) FROM upload')[0].values[0][0]).toBe(0)
    expect(db.exec('SELECT COUNT(*) FROM member_snapshot')[0].values[0][0]).toBe(0)
  })

  it('删除同盟级联清空全部数据（含合并链）', async () => {
    const repo = await freshRepo()
    const a = repo.createAlliance('甲盟')
    const b = repo.createAlliance('乙盟')
    const s = repo.createSeason(a.id, 'S1', '2026-01-01T00:00:00')
    repo.createSeason(b.id, 'T1', '2026-01-01T00:00:00')
    repo.createAttendance(s.id, '2026-01-02T08:00:00', '2026-01-02T20:00:00', [],
      syntheticUpload('2026-01-02T08:00:00', [makeRow('旧名', 10, 'F1'), makeRow('目标', 10, 'F1')]),
      syntheticUpload('2026-01-02T20:00:00', [makeRow('旧名', 20, 'F1'), makeRow('目标', 20, 'F1')]))
    const ms = repo.listMembers(a.id)
    repo.mergeMembers(ms.find(m => m.name === '旧名')!.id, ms.find(m => m.name === '目标')!.id)
    repo.deleteAlliance(a.id)
    expect(repo.listAlliances().map(x => x.name)).toEqual(['乙盟'])
    expect(repo.listSeasons(a.id)).toEqual([])
    expect(repo.listMembers(a.id)).toEqual([])
    expect(repo.listSeasons(b.id).length).toBe(1)
  })
})

describe('考勤合并：写操作', () => {
  async function threeUnmerged(): Promise<{ repo: Repo; allianceId: number; seasonId: number; metas: AttendanceMeta[] }> {
    const repo = await freshRepo()
    const a = repo.createAlliance('M')
    const s = repo.createSeason(a.id, 'S1', '2026-11-01T00:00:00')
    const metas = [0, 1, 2].map(i => repo.createAttendance(s.id,
      `2026-11-02T${String(8 + i * 2).padStart(2, '0')}:00:00`, `2026-11-02T${String(9 + i * 2).padStart(2, '0')}:00:00`, [],
      syntheticUpload(`2026-11-02T${String(8 + i * 2).padStart(2, '0')}:00:00`, [makeRow('甲', 10 + i * 10, 'F1')]),
      syntheticUpload(`2026-11-02T${String(9 + i * 2).padStart(2, '0')}:00:00`, [makeRow('甲', 20 + i * 10, 'F1')])))
    return { repo, allianceId: a.id, seasonId: s.id, metas }
  }

  it('合并设置组标识为组内最小 id，列表携带组字段', async () => {
    const { repo, seasonId, metas } = await threeUnmerged()
    repo.mergeAttendances(seasonId, [metas[0].id, metas[1].id])
    const list = repo.listAttendances(seasonId)
    expect(list.map(x => x.mergeGroupId)).toEqual([metas[0].id, metas[0].id, null])
    expect(list.map(x => x.mergeCount)).toEqual([2, 2, 1])
  })

  it('连续性校验：最少两份且必须相邻', async () => {
    const { repo, seasonId, metas } = await threeUnmerged()
    expect(() => repo.mergeAttendances(seasonId, [metas[0].id])).toThrow(/至少选择两份/)
    expect(() => repo.mergeAttendances(seasonId, [metas[0].id, metas[2].id])).toThrow(/连续/)
  })

  it('组扩展：合并组作为整体可再与相邻考勤合并，组标识取新最小值', async () => {
    const { repo, seasonId, metas } = await threeUnmerged()
    repo.mergeAttendances(seasonId, [metas[1].id, metas[2].id])
    repo.mergeAttendances(seasonId, [metas[2].id, metas[0].id])
    const list = repo.listAttendances(seasonId)
    expect(list.map(x => x.mergeGroupId)).toEqual([metas[0].id, metas[0].id, metas[0].id])
    expect(list.map(x => x.mergeCount)).toEqual([3, 3, 3])
  })

  it('考勤次数按合并单元计 1 次', async () => {
    const { repo, allianceId, seasonId, metas } = await threeUnmerged()
    repo.mergeAttendances(seasonId, [metas[0].id, metas[1].id, metas[2].id])
    expect(repo.listSeasons(allianceId)[0].attendanceCount).toBe(1)
    expect(repo.listAlliances()[0].attendanceCount).toBe(1)
  })

  it('删除以合并单元为单位：整组软删除，快照留档', async () => {
    const { repo, allianceId, seasonId, metas } = await threeUnmerged()
    repo.mergeAttendances(seasonId, [metas[0].id, metas[1].id])
    repo.deleteAttendance(seasonId, metas[0].id)
    expect(repo.listAttendances(seasonId).map(x => x.id)).toEqual([metas[2].id])
    const m = repo.listMembers(allianceId).find(x => x.name === '甲')!
    expect(repo.getMemberSnapshots(m.id).length).toBe(6)
  })

  it('解除合并清空组标识，各份恢复独立', async () => {
    const { repo, seasonId, metas } = await threeUnmerged()
    repo.mergeAttendances(seasonId, [metas[0].id, metas[1].id])
    repo.unmergeAttendance(seasonId, metas[1].id)
    expect(repo.listAttendances(seasonId).map(x => x.mergeGroupId)).toEqual([null, null, null])
    expect(() => repo.unmergeAttendance(seasonId, metas[2].id)).toThrow(/未合并/)
  })

  it('合并单元忽略名单写到组内最后一份', async () => {
    const repo = await freshRepo()
    const a = repo.createAlliance('M')
    const s = repo.createSeason(a.id, 'S1', '2026-11-01T00:00:00')
    const m1 = repo.createAttendance(s.id, '2026-11-02T08:00:00', '2026-11-02T09:00:00', ['桃'],
      syntheticUpload('2026-11-02T08:00:00', [makeRow('甲', 10, 'F1')]),
      syntheticUpload('2026-11-02T09:00:00', [makeRow('甲', 20, 'F1')]))
    const m2 = repo.createAttendance(s.id, '2026-11-02T10:00:00', '2026-11-02T11:00:00', ['蜀'],
      syntheticUpload('2026-11-02T10:00:00', [makeRow('甲', 20, 'F1')]),
      syntheticUpload('2026-11-02T11:00:00', [makeRow('甲', 30, 'F1')]))
    repo.mergeAttendances(s.id, [m1.id, m2.id])
    repo.updateIgnored(s.id, m1.id, ['无门阀'])
    const rows = repo.listAttendances(s.id)
    expect(rows[0].ignored).toEqual(['桃'])
    expect(rows[1].ignored).toEqual(['无门阀'])
  })
})

describe('考勤合并：查询折叠', () => {
  // a: 甲 10→20；b: 甲 20→35；c: 甲 35→40；乙全程 100 未动；a 忽略「桃」、c 忽略「蜀」
  async function merged(): Promise<{ repo: Repo; allianceId: number; seasonId: number; a: AttendanceMeta; b: AttendanceMeta; c: AttendanceMeta }> {
    const repo = await freshRepo()
    const al = repo.createAlliance('M')
    const s = repo.createSeason(al.id, 'S1', '2026-11-01T00:00:00')
    const a = repo.createAttendance(s.id, '2026-11-02T08:00:00', '2026-11-02T09:00:00', ['桃'],
      syntheticUpload('2026-11-02T08:00:00', [makeRow('甲', 10, 'F1'), makeRow('乙', 100, 'F1')]),
      syntheticUpload('2026-11-02T09:00:00', [makeRow('甲', 20, 'F1'), makeRow('乙', 100, 'F1')]))
    const b = repo.createAttendance(s.id, '2026-11-02T10:00:00', '2026-11-02T11:00:00', [],
      syntheticUpload('2026-11-02T10:00:00', [makeRow('甲', 20, 'F1'), makeRow('乙', 100, 'F1')]),
      syntheticUpload('2026-11-02T11:00:00', [makeRow('甲', 35, 'F1'), makeRow('乙', 100, 'F1')]))
    const c = repo.createAttendance(s.id, '2026-11-02T12:00:00', '2026-11-02T13:00:00', ['蜀'],
      syntheticUpload('2026-11-02T12:00:00', [makeRow('甲', 35, 'F1'), makeRow('乙', 100, 'F1')]),
      syntheticUpload('2026-11-02T13:00:00', [makeRow('甲', 40, 'F1'), makeRow('乙', 100, 'F1')]))
    repo.mergeAttendances(s.id, [a.id, b.id, c.id])
    return { repo, allianceId: al.id, seasonId: s.id, a, b, c }
  }
  const full = { start: '2026-11-01T00:00:00', end: '2026-11-30T23:59:59' }

  it('合并单元取首末快照比对：甲 10→40 出勤，乙全程未动缺勤', async () => {
    const { repo, a } = await merged()
    const d = repo.getAttendanceDetail(a.id)
    expect(d.meta.mergeGroupId).toBe(a.id)
    expect(d.meta.mergeCount).toBe(3)
    expect(d.meta.startTime).toBe('2026-11-02T08:00:00')
    expect(d.meta.endTime).toBe('2026-11-02T13:00:00')
    const jia = d.results.find(r => r.name === '甲')!
    expect(jia.status).toBe('attended')
    expect(jia.meritBefore).toBe(10)
    expect(jia.meritAfter).toBe(40)
    expect(d.results.find(r => r.name === '乙')!.status).toBe('absent')
  })

  it('有效忽略名单取组内末份', async () => {
    const { repo, a } = await merged()
    expect(repo.getAttendanceDetail(a.id).meta.ignored).toEqual(['蜀'])
  })

  it('raw 读取单份自身结果，不折叠', async () => {
    const { repo, b } = await merged()
    const d = repo.getAttendanceDetail(b.id, true)
    expect(d.meta.mergeCount).toBe(1)
    expect(d.meta.startTime).toBe('2026-11-02T10:00:00')
    expect(d.meta.endTime).toBe('2026-11-02T11:00:00')
    expect(d.meta.ignored).toEqual([])
    expect(d.results.find(r => r.name === '甲')!.delta).toBe(15)
  })

  it('范围统计按合并单元计 1 次，整体区间落入才计入', async () => {
    const { repo, seasonId } = await merged()
    const stats = repo.getRangeStats(seasonId, full)
    expect(stats.attendanceCount).toBe(1)
    const narrowed = repo.getRangeStats(seasonId, { start: '2026-11-02T09:30:00', end: '2026-11-02T12:30:00' })
    expect(narrowed.attendanceCount).toBe(0)
  })

  it('成员历史中合并单元占 1 格，按首末判定并携带份数', async () => {
    const { repo, allianceId, seasonId, a } = await merged()
    const h = repo.getSeasonMemberHistories(seasonId)
    const ms = repo.listMembers(allianceId)
    const jia = ms.find(m => m.name === '甲')!
    const yi = ms.find(m => m.name === '乙')!
    expect(h[jia.id]).toEqual([{ attendanceId: a.id, startTime: '2026-11-02T08:00:00', endTime: '2026-11-02T13:00:00', status: 'attended', mergeCount: 3 }])
    expect(h[yi.id][0].status).toBe('absent')
  })

  it('组扩展后取整体首末', async () => {
    const { repo, seasonId, a, c } = await merged()
    const d = repo.createAttendance(seasonId, '2026-11-02T14:00:00', '2026-11-02T15:00:00', [],
      syntheticUpload('2026-11-02T14:00:00', [makeRow('甲', 40, 'F1')]),
      syntheticUpload('2026-11-02T15:00:00', [makeRow('甲', 50, 'F1')]))
    repo.mergeAttendances(seasonId, [c.id, d.id])
    const det = repo.getAttendanceDetail(a.id)
    expect(det.meta.mergeCount).toBe(4)
    expect(det.results.find(r => r.name === '甲')!.delta).toBe(40)
  })

  it('解除合并后各份恢复独立统计', async () => {
    const { repo, seasonId, a } = await merged()
    expect(repo.getRangeStats(seasonId, full).attendanceCount).toBe(1)
    repo.unmergeAttendance(seasonId, a.id)
    expect(repo.getRangeStats(seasonId, full).attendanceCount).toBe(3)
  })
})

describe('考勤合并：组标识与时间顺序不一致', () => {
  it('组标识取最小行 id 而非时间首行，单元区间按时间首末', async () => {
    const repo = await freshRepo()
    const a = repo.createAlliance('M')
    const s = repo.createSeason(a.id, 'S1', '2026-11-01T00:00:00')
    // 创建顺序与时间顺序故意不一致：先创建 10:00（id 最小），再创建 08:00、09:00
    const late = repo.createAttendance(s.id, '2026-11-02T10:00:00', '2026-11-02T11:00:00', [],
      syntheticUpload('2026-11-02T10:00:00', [makeRow('甲', 30, 'F1')]),
      syntheticUpload('2026-11-02T11:00:00', [makeRow('甲', 40, 'F1')]))
    const early = repo.createAttendance(s.id, '2026-11-02T08:00:00', '2026-11-02T09:00:00', ['桃'],
      syntheticUpload('2026-11-02T08:00:00', [makeRow('甲', 10, 'F1')]),
      syntheticUpload('2026-11-02T09:00:00', [makeRow('甲', 20, 'F1')]))
    const mid = repo.createAttendance(s.id, '2026-11-02T09:00:00', '2026-11-02T09:30:00', [],
      syntheticUpload('2026-11-02T09:00:00', [makeRow('甲', 20, 'F1')]),
      syntheticUpload('2026-11-02T09:30:00', [makeRow('甲', 30, 'F1')]))
    repo.mergeAttendances(s.id, [early.id, mid.id])
    repo.mergeAttendances(s.id, [early.id, late.id])
    const list = repo.listAttendances(s.id)
    expect(list.map(x => x.mergeGroupId)).toEqual([late.id, late.id, late.id])
    const d = repo.getAttendanceDetail(early.id)
    expect(d.meta.id).toBe(late.id)
    expect(d.meta.startTime).toBe('2026-11-02T08:00:00')
    expect(d.meta.endTime).toBe('2026-11-02T11:00:00')
    expect(d.meta.mergeCount).toBe(3)
    const jia = d.results.find(r => r.name === '甲')!
    expect(jia.meritBefore).toBe(10)
    expect(jia.meritAfter).toBe(40)
  })

  it('按非组标识行 id 查看也折叠为整个单元', async () => {
    const repo = await freshRepo()
    const a = repo.createAlliance('M')
    const s = repo.createSeason(a.id, 'S1', '2026-11-01T00:00:00')
    const m1 = repo.createAttendance(s.id, '2026-11-02T08:00:00', '2026-11-02T09:00:00', [],
      syntheticUpload('2026-11-02T08:00:00', [makeRow('甲', 10, 'F1')]),
      syntheticUpload('2026-11-02T09:00:00', [makeRow('甲', 20, 'F1')]))
    const m2 = repo.createAttendance(s.id, '2026-11-02T10:00:00', '2026-11-02T11:00:00', [],
      syntheticUpload('2026-11-02T10:00:00', [makeRow('甲', 20, 'F1')]),
      syntheticUpload('2026-11-02T11:00:00', [makeRow('甲', 35, 'F1')]))
    repo.mergeAttendances(s.id, [m1.id, m2.id])
    const d = repo.getAttendanceDetail(m2.id)
    expect(d.meta.id).toBe(m1.id)
    expect(d.meta.mergeCount).toBe(2)
    expect(d.results.find(r => r.name === '甲')!.delta).toBe(25)
  })
})