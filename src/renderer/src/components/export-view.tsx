import type { CSSProperties } from 'react'
import type { AttendanceStats, RangeStats } from '../../../shared/types'

export type ExportModel =
  | { kind: 'attendance'; title: string; subtitle: string; stats: AttendanceStats }
  | { kind: 'range'; title: string; subtitle: string; stats: RangeStats }

const pct = (r: number): string => `${(r * 100).toFixed(1)}%`
const th: CSSProperties = { padding: '8px 10px', borderBottom: '2px solid #e5e5e5', textAlign: 'left', fontSize: 13, color: '#666' }
const td: CSSProperties = { padding: '8px 10px', borderBottom: '1px solid #f0f0f0', fontSize: 13 }

export default function ExportView({ model }: { model: ExportModel }): JSX.Element {
  return (
    <div style={{ width: 750, padding: 24, background: '#fff', fontFamily: 'sans-serif', color: '#222', boxSizing: 'border-box' }}>
      <h2 style={{ margin: '0 0 4px' }}>{model.title}</h2>
      <div style={{ color: '#888', fontSize: 13, marginBottom: 16 }}>{model.subtitle}</div>
      <div style={{ fontSize: 28, fontWeight: 700, marginBottom: 16 }}>全盟出勤率 {pct(model.kind === 'attendance' ? model.stats.rate : model.stats.allianceRate)}</div>
      {model.kind === 'attendance' ? (
        <>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={th}>门阀</th><th style={th}>应考勤</th><th style={th}>出勤</th><th style={th}>出勤率</th><th style={th}>平均增加战功</th></tr></thead>
            <tbody>
              {model.stats.factions.map(f => (
                <tr key={f.faction}>
                  <td style={td}>{f.faction}</td><td style={td}>{f.eligible}</td><td style={td}>{f.attended}</td>
                  <td style={td}>{pct(f.rate)}</td><td style={td}>{Math.round(f.avgDelta)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h3 style={{ margin: '20px 0 8px' }}>缺勤名单</h3>
          {model.stats.factions.filter(f => f.absentees.length > 0).map(f => (
            <div key={f.faction} style={{ marginBottom: 8, fontSize: 13 }}><strong>{f.faction}</strong>：{f.absentees.join('、')}</div>
          ))}
          {model.stats.newcomers.length > 0 && <div style={{ fontSize: 13, color: '#888', marginTop: 12 }}>新增（不计本次）：{model.stats.newcomers.join('、')}</div>}
          {model.stats.leavers.length > 0 && <div style={{ fontSize: 13, color: '#888' }}>退盟（剔除）：{model.stats.leavers.join('、')}</div>}
        </>
      ) : (
        <>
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
        </>
      )}
    </div>
  )
}