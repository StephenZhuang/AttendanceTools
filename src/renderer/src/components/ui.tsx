import type { CSSProperties, ReactNode } from 'react'

export function Panel({ children, delay = 0 }: { children: ReactNode; delay?: number }): JSX.Element {
  const style: CSSProperties | undefined = delay ? { animationDelay: `${delay}ms` } : undefined
  return <section className="panel" style={style}>{children}</section>
}

type Tint = 'blue' | 'cyan' | 'green' | 'amber' | 'violet'

export function PanelTitle({ icon, tint = 'blue', extra, children }: {
  icon: ReactNode
  tint?: Tint
  extra?: ReactNode
  children: ReactNode
}): JSX.Element {
  return (
    <div className="panel-title">
      <span className={`chip chip-${tint}`}>{icon}</span>
      <span>{children}</span>
      {extra && <span className="panel-title-extra">{extra}</span>}
    </div>
  )
}

export function HeroRate({ rate, caption, sub }: { rate: number; caption: string; sub?: ReactNode }): JSX.Element {
  return (
    <div className="hero-stat">
      <div className="hero-label">{caption}</div>
      <div className="hero-num">{(rate * 100).toFixed(1)}<span className="hero-unit">%</span></div>
      {sub && <div className="hero-sub">{sub}</div>}
    </div>
  )
}

export function RateBar({ rate }: { rate: number }): JSX.Element {
  const cls = rate >= 0.9 ? 'ok' : rate >= 0.6 ? 'mid' : 'low'
  return (
    <span className="rate-cell">
      <span className={`rate-bar ${cls}`}><i style={{ width: `${Math.max(rate * 100, 2)}%` }} /></span>
      <span className={`rate-num ${cls}`}>{(rate * 100).toFixed(1)}%</span>
    </span>
  )
}