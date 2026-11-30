import { describe, expect, it } from 'vitest'
import type { MemberHistoryEntry } from '../../../shared/types'
import { HISTORY_STATUS_LABEL, historySummary } from './member-history'

const entry = (status: MemberHistoryEntry['status']): MemberHistoryEntry => ({ attendanceId: 0, startTime: '', endTime: '', status, mergeCount: 1 })

describe('historySummary', () => {
  it('仅出勤/缺勤计入应参与', () => {
    const s = historySummary([entry('attended'), entry('absent'), entry('attended'), entry('new'), entry('left'), entry('ignored'), entry('none')])
    expect(s).toEqual({ eligible: 3, attended: 2, rate: 2 / 3 })
  })
  it('无应参与场次时出勤率为 0', () => {
    expect(historySummary([])).toEqual({ eligible: 0, attended: 0, rate: 0 })
    expect(historySummary([entry('none')])).toEqual({ eligible: 0, attended: 0, rate: 0 })
  })
})

describe('HISTORY_STATUS_LABEL', () => {
  it('覆盖全部状态', () => {
    expect(Object.keys(HISTORY_STATUS_LABEL).sort()).toEqual(['absent', 'attended', 'ignored', 'left', 'new', 'none'])
  })
})
