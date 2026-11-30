import type { RankRow } from './attendance-blocks'

export default function RankRows({ rows }: { rows: RankRow[] }): JSX.Element {
  return (
    <>
      {rows.map(r => (
        <div className="rank-row" key={r.label}>
          <span className="rank-name">{r.label}</span>
          <span className={`rank-track ${r.tone}`}>
            <i style={{ width: `${Math.max(r.ratio * 100, 2)}%` }} />
          </span>
          <span className={`rank-val ${r.tone}`}>{r.valueText}</span>
          <span className="rank-count">{r.countText ?? ''}</span>
        </div>
      ))}
    </>
  )
}
