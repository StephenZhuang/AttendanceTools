import ExcelJS from 'exceljs'
import { formatDisplay } from '../core/csv'
import type { AttendanceMeta, AttendanceStats, MemberResult, RangeStats } from '../shared/types'

const pct = (r: number): string => `${(r * 100).toFixed(1)}%`
const STATUS_LABEL = { attended: '出勤', absent: '缺勤', new: '新人不计', left: '退盟剔除' } as const

export function buildAttendanceWorkbook(meta: AttendanceMeta, stats: AttendanceStats, results: MemberResult[]): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook()
  wb.addWorksheet('汇总').addRows([
    ['考勤区间', `${formatDisplay(meta.startTime)} ~ ${formatDisplay(meta.endTime)}`],
    ['全盟出勤率', pct(stats.rate)],
    ['应考勤人数', stats.eligible],
    ['出勤人数', stats.attended],
    ['忽略门阀', meta.ignored.join('、') || '无'],
    ['新增成员（不计本次）', stats.newcomers.join('、') || '无'],
    ['退盟成员（剔除）', stats.leavers.join('、') || '无']
  ])
  const f = wb.addWorksheet('门阀统计')
  f.addRow(['门阀', '应考勤', '出勤', '出勤率', '平均增加战功（仅出勤者）'])
  for (const x of stats.factions) f.addRow([x.faction, x.eligible, x.attended, pct(x.rate), Math.round(x.avgDelta)])
  const abs = wb.addWorksheet('缺勤名单')
  abs.addRow(['门阀', '成员'])
  for (const x of stats.factions) for (const n of x.absentees) abs.addRow([x.faction, n])
  const det = wb.addWorksheet('成员明细')
  det.addRow(['成员', '门阀', '战功（前）', '战功（后）', '增量', '判定'])
  for (const r of results) {
    if (meta.ignored.includes(r.faction)) continue
    det.addRow([r.name, r.faction, r.meritBefore ?? '', r.meritAfter ?? '', r.delta ?? '', STATUS_LABEL[r.status]])
  }
  return wb
}

export function buildRangeWorkbook(label: string, stats: RangeStats): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook()
  wb.addWorksheet('汇总').addRows([
    ['统计范围', label],
    ['考勤次数', stats.attendanceCount],
    ['全盟出勤率（各次简单平均）', pct(stats.allianceRate)]
  ])
  const f = wb.addWorksheet('门阀统计')
  f.addRow(['门阀', '出勤率（简单平均）', '参与考勤次数'])
  for (const x of stats.factions) f.addRow([x.faction, pct(x.rate), x.attendances])
  const m = wb.addWorksheet('成员明细')
  m.addRow(['成员', '门阀', '应参与', '出勤', '出勤率'])
  for (const x of stats.members) m.addRow([x.name, x.faction, x.eligible, x.attended, pct(x.rate)])
  return wb
}