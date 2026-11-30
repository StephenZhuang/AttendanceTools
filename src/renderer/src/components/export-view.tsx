import type { CSSProperties } from 'react'
import type { AttendanceStats, RangeStats } from '../../../shared/types'
import AbsenteeCard from './absentee-card'
import { buildMeritRows, buildRateRows, sortedAbsenteeFactions } from './attendance-blocks'
import RankRows from './rank-rows'
import { HeroRate } from './ui'

export type ExportModel =
  | { kind: 'attendance'; title: string; subtitle: string; ignored: string[]; stats: AttendanceStats }
  | { kind: 'range'; title: string; subtitle: string; stats: RangeStats }

const pct = (r: number): string => `${(r * 100).toFixed(1)}%`
const th: CSSProperties = { padding: '8px 10px', borderBottom: '2px solid #e5e5e5', textAlign: 'left', fontSize: 13, color: '#666' }
const td: CSSProperties = { padding: '8px 10px', borderBottom: '1px solid #f0f0f0', fontSize: 13 }

export default function ExportView({ model }: { model: ExportModel }): JSX.Element {
  if (model.kind === 'range') {
    return (
      <div style={{ width: 750, padding: 24, background: '#fff', fontFamily: 'sans-serif', color: '#222', boxSizing: 'border-box' }}>
        <h2 style={{ margin: '0 0 4px' }}>{model.title}</h2>
        <div style={{ color: '#888', fontSize: 13, marginBottom: 16 }}>{model.subtitle}</div>
        <div style={{ fontSize: 28, fontWeight: 700, marginBottom: 16 }}>全盟出勤率 {pct(model.stats.allianceRate)}</div>
        <div style={{ fontSize: 13, color: '#888', marginBottom: 8 }}>考勤次数 {model.stats.attendanceCount}，出勤率为各次简单平均</div>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr><th style={th}>门阀</th><th style={th}>出勤率</th><th style={th}>参与考勤次数</th></tr></thead>
          <tbody>
            {model.stats.factions.map(f => (
              <tr key={f.faction}><td style={td}>{f.faction}</td><td style={td}>{pct(f.rate)}</td><td style={td}>{f.attendances}</td></tr>
            ))}
          </tbody>
        </table>
        <h3 style={{ margin: '20px 0 8px' }}>成员出勤</h3>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr><th style={th}>成员</th><th style={th}>门阀</th><th style={th}>应参与</th><th style={th}>出勤</th><th style={th}>出勤率</th></tr></thead>
          <tbody>
            {model.stats.members.map(m => (
              <tr key={m.memberId}><td style={td}>{m.name}</td><td style={td}>{m.faction}</td><td style={td}>{m.eligible}</td><td style={td}>{m.attended}</td><td style={td}>{pct(m.rate)}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    )
  }
  const { stats } = model
  const groups = sortedAbsenteeFactions(stats.factions)
  return (
    <div className="export-sheet">
      <div className="export-title">{model.title}</div>
      <div className="export-sub">
        {model.subtitle}
        {model.ignored.length > 0 ? ` · 忽略：${model.ignored.join('、')}` : ''}
      </div>
      <HeroRate
        rate={stats.rate}
        caption="全盟出勤率"
        side={[
          { label: '应勤人数', value: stats.eligible },
          { label: '出勤', value: stats.attended },
          { label: '缺勤', value: stats.eligible - stats.attended }
        ]}
      />
      <div className="export-charts">
        <div className="export-panel">
          <div className="export-panel-title">门阀出勤率</div>
          <RankRows rows={buildRateRows(stats.factions)} />
        </div>
        <div className="export-panel">
          <div className="export-panel-title">门阀新增战功</div>
          <RankRows rows={buildMeritRows(stats.factions)} />
        </div>
      </div>
      <div className="export-absentees">
        {groups.map(f => <AbsenteeCard key={f.faction} faction={f} copyable={false} />)}
      </div>
      {(stats.newcomers.length > 0 || stats.leavers.length > 0) && (
        <div className="export-footnote">
          {stats.newcomers.length > 0 && <div>新增：{stats.newcomers.join('、')}</div>}
          {stats.leavers.length > 0 && <div>退盟：{stats.leavers.join('、')}</div>}
        </div>
      )}
      <div className="export-foot">由 三战考勤工具 生成</div>
    </div>
  )
}
