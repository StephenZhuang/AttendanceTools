import type {
  AttendanceStats,
  FactionStats,
  MemberAttendanceStatus,
  MemberResult,
  TimeRange
} from '../shared/types'

// spec §5/§6：忽略门阀的成员不计出勤/缺勤/应参与；新人退盟名单同样过滤
export function aggregateAttendance(results: MemberResult[], ignored: string[]): AttendanceStats {
  const ign = new Set(ignored)
  const counted = results.filter(r => (r.status === 'attended' || r.status === 'absent') && !ign.has(r.faction))
  const factionNames = [...new Set(counted.map(r => r.faction))]
  const factions: FactionStats[] = factionNames.map(f => {
    const rows = counted.filter(r => r.faction === f)
    const attendedRows = rows.filter(r => r.status === 'attended')
    return {
      faction: f,
      eligible: rows.length,
      attended: attendedRows.length,
      rate: rows.length ? attendedRows.length / rows.length : 0,
      avgDelta: attendedRows.length ? attendedRows.reduce((s, r) => s + (r.delta ?? 0), 0) / attendedRows.length : 0,
      absentees: rows.filter(r => r.status === 'absent').map(r => r.name)
    }
  })
  const attended = counted.filter(r => r.status === 'attended').length
  return {
    eligible: counted.length,
    attended,
    rate: counted.length ? attended / counted.length : 0,
    factions,
    newcomers: results.filter(r => r.status === 'new' && !ign.has(r.faction)).map(r => r.name),
    leavers: results.filter(r => r.status === 'left' && !ign.has(r.faction)).map(r => r.name)
  }
}

// spec §7：考勤整个区间落入筛选范围才计入（含边界）
export function inRange(att: { startTime: string; endTime: string }, range: TimeRange): boolean {
  return att.startTime >= range.start && att.endTime <= range.end
}

// spec §6：赛季/阶段出勤率 = 各次简单平均
export function averageRate(rates: number[]): number {
  return rates.length ? rates.reduce((s, r) => s + r, 0) / rates.length : 0
}

export function memberRate(statuses: MemberAttendanceStatus[]): { eligible: number; attended: number; rate: number } {
  const counted = statuses.filter(s => s === 'attended' || s === 'absent')
  const attended = counted.filter(s => s === 'attended').length
  return { eligible: counted.length, attended, rate: counted.length ? attended / counted.length : 0 }
}