import type { FactionStats } from '../../../shared/types'
import { pct } from './attendance-blocks'

export default function AbsenteeCard({ faction }: { faction: FactionStats }): JSX.Element {
  return (
    <div className="absentee-card">
      <div className="absentee-head">
        <span>{faction.faction}</span>
        <span className="absentee-count">缺勤 {faction.absentees.length} 人</span>
        <span className="absentee-rate">出勤率 {pct(faction.rate)}</span>
      </div>
      <div className="name-chips">
        {faction.absentees.map(name => <span key={name}>{name}</span>)}
      </div>
    </div>
  )
}
