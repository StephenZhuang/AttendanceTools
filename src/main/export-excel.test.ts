import { describe, expect, it } from 'vitest'
import { aggregateAttendance } from '../core/stats'
import type { AttendanceMeta, AttendanceStats, MemberResult, RangeStats } from '../shared/types'
import { buildAttendanceWorkbook, buildRangeWorkbook } from './export-excel'

// 取某 sheet 第 n 行（1 基）的单元格值数组
function rowValues(wb: ReturnType<typeof buildAttendanceWorkbook>, sheet: string, n: number): unknown[] {
  const row = wb.getWorksheet(sheet)!.getRow(n)
  const values: unknown[] = []
  row.eachCell({ includeEmpty: true }, cell => values.push(cell.value))
  return values
}

describe('buildAttendanceWorkbook', () => {
  const meta: AttendanceMeta = {
    id: 1, seasonId: 1,
    startTime: '2026-11-20 20:00', endTime: '2026-11-21 20:00',
    ignored: ['门阀X'], createdAt: '2026-11-21 21:00',
    mergeGroupId: null, mergeCount: 1
  }
  const stats: AttendanceStats = {
    eligible: 2, attended: 1, rate: 0.5,
    factions: [{ faction: 'A', eligible: 2, attended: 1, rate: 0.5, avgDelta: 10.4, absentees: ['乙'] }],
    newcomers: ['丙'], leavers: ['丁']
  }
  const results: MemberResult[] = [
    { name: '甲', faction: 'A', meritBefore: 100, meritAfter: 110, delta: 10, status: 'attended' },
    { name: '乙', faction: 'A', meritBefore: 50, meritAfter: 50, delta: 0, status: 'absent' },
    { name: '丙', faction: 'A', meritBefore: null, meritAfter: 30, delta: null, status: 'new' }
  ]

  it('生成四个 sheet，汇总/门阀/缺勤/明细内容正确', () => {
    const wb = buildAttendanceWorkbook(meta, stats, results)
    expect(wb.worksheets.map(s => s.name)).toEqual(['汇总', '门阀统计', '缺勤名单', '成员明细'])
    expect(wb.getWorksheet('汇总')!.getCell('B2').value).toBe('50.0%')
    expect(rowValues(wb, '门阀统计', 2)).toEqual(['A', 2, 1, '50.0%', 10])
    expect(rowValues(wb, '缺勤名单', 2)).toEqual(['A', '乙'])
    expect(wb.getWorksheet('成员明细')!.rowCount).toBe(results.length + 1)
  })

  it('成员明细排除被忽略门阀，汇总忽略门阀展示名单', () => {
    const withIgnored: MemberResult[] = [
      ...results,
      { name: '戊', faction: 'X', meritBefore: 10, meritAfter: 20, delta: 10, status: 'attended' }
    ]
    const m: AttendanceMeta = { ...meta, ignored: ['X'] }
    const wb = buildAttendanceWorkbook(m, aggregateAttendance(withIgnored, ['X']), withIgnored)
    const det = wb.getWorksheet('成员明细')!
    const factions: unknown[] = []
    det.eachRow((row, n) => { if (n > 1) factions.push(row.getCell(2).value) })
    expect(factions).not.toContain('X')
    expect(det.rowCount).toBe(results.length + 1)
    expect(wb.getWorksheet('汇总')!.getCell('B5').value).toBe('X')
  })
})

describe('buildRangeWorkbook', () => {
  const stats: RangeStats = {
    attendanceCount: 4, allianceRate: 0.75,
    factions: [{ faction: 'A', rate: 0.75, attendances: 4 }],
    members: [{ memberId: 1, name: '甲', faction: 'A', eligible: 4, attended: 3, rate: 0.75 }]
  }

  it('生成三个 sheet，汇总出勤率与成员出勤率格式正确', () => {
    const wb = buildRangeWorkbook('赛季全区间', stats)
    expect(wb.worksheets.map(s => s.name)).toEqual(['汇总', '门阀统计', '成员明细'])
    expect(wb.getWorksheet('汇总')!.getCell('B3').value).toBe('75.0%')
    expect(rowValues(wb, '成员明细', 2)).toEqual(['甲', 'A', 4, 3, '75.0%'])
  })
})