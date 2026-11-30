import type { MemberAttendanceStatus, MemberHistoryEntry } from '../../../shared/types'

export const HISTORY_STATUS_LABEL: Record<MemberAttendanceStatus, string> = {
  attended: '出勤',
  absent: '缺勤',
  new: '新增成员，不计',
  left: '退盟剔除，不计',
  ignored: '门阀忽略，不计',
  none: '未参与该次考勤'
}

// spec §9/§6：出勤率 = 出勤 ÷ 应参与，仅出勤/缺勤计入，不计场次不计
export function historySummary(entries: MemberHistoryEntry[]): { eligible: number; attended: number; rate: number } {
  const eligible = entries.filter(e => e.status === 'attended' || e.status === 'absent').length
  const attended = entries.filter(e => e.status === 'attended').length
  return { eligible, attended, rate: eligible ? attended / eligible : 0 }
}
