import { Empty, SideSheet, Tag, Tooltip, Typography } from '@douyinfe/semi-ui'
import { formatDisplay } from '../../../core/csv'
import type { Member, MemberHistoryEntry } from '../../../shared/types'
import { HISTORY_STATUS_LABEL, historySummary } from './member-history'
import { HeroRate } from './ui'

interface Props {
  member: Member | null
  seasonName: string
  entries: MemberHistoryEntry[] | null
  onClose: () => void
}

export default function MemberHistorySheet({ member, seasonName, entries, onClose }: Props): JSX.Element {
  const summary = entries ? historySummary(entries) : { eligible: 0, attended: 0, rate: 0 }
  return (
    <SideSheet title={member ? `${member.name} · 出勤历史` : ''} visible={member !== null} onCancel={onClose} width={560}>
      {member && entries !== null && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          {seasonName !== '' && <div><Tag color="blue">{seasonName}</Tag></div>}
          {entries.length === 0 ? (
            <Empty description="本赛季暂无考勤记录" />
          ) : (
            <>
              {summary.eligible === 0 ? (
                <Typography.Text type="tertiary">本赛季无应参与场次</Typography.Text>
              ) : (
                <HeroRate rate={summary.rate} caption="出勤率" sub={`出勤 ${summary.attended} / 应参与 ${summary.eligible}`} />
              )}
              <div className="history-grid">
                {entries.map(e => (
                  <Tooltip key={e.attendanceId} content={
                    <div>
                      <div>{HISTORY_STATUS_LABEL[e.status]}</div>
                      <div>{formatDisplay(e.startTime)} → {formatDisplay(e.endTime)}</div>
                      {e.mergeCount > 1 && <div>含 {e.mergeCount} 份考勤</div>}
                    </div>
                  }>
                    <span className={`history-cell history-${e.status}`} />
                  </Tooltip>
                ))}
              </div>
              <div className="history-legend">
                <span><i className="history-cell history-attended" />出勤</span>
                <span><i className="history-cell history-absent" />缺勤</span>
                <span><i className="history-cell history-ignored" />不计</span>
              </div>
            </>
          )}
        </div>
      )}
    </SideSheet>
  )
}
