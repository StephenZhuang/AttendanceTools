import type { FactionStats } from '../../../shared/types'

export type RateTone = 'ok' | 'mid' | 'low'

export interface RankRow {
  label: string
  ratio: number
  valueText: string
  countText?: string
  tone: RateTone
}

export const pct = (r: number): string => `${(r * 100).toFixed(1)}%`

export function rateTone(rate: number): RateTone {
  return rate >= 0.9 ? 'ok' : rate >= 0.6 ? 'mid' : 'low'
}

// spec §4：出勤率排名降序，同值按应勤人数降序，再按门阀名稳定排序
export function buildRateRows(factions: FactionStats[]): RankRow[] {
  return [...factions]
    .sort((a, b) => b.rate - a.rate || b.eligible - a.eligible || a.faction.localeCompare(b.faction))
    .map(f => ({
      label: f.faction,
      ratio: f.rate,
      valueText: pct(f.rate),
      countText: `${f.attended}/${f.eligible}`,
      tone: rateTone(f.rate)
    }))
}

// spec §4/§6：新增战功排名按平均增加战功（出勤成员增量均值）降序；档位按占最高门阀的百分比分档
export function buildMeritRows(factions: FactionStats[]): RankRow[] {
  const max = Math.max(0, ...factions.map(f => f.avgDelta)) || 1
  return [...factions]
    .sort((a, b) => b.avgDelta - a.avgDelta || a.faction.localeCompare(b.faction))
    .map(f => {
      const ratio = f.avgDelta / max
      return {
        label: f.faction,
        ratio,
        valueText: Math.round(f.avgDelta).toLocaleString('zh-CN'),
        tone: rateTone(ratio)
      }
    })
}

// spec §4：缺勤名单按门阀分组，缺勤人数多者在前，同值按出勤率升序
export function sortedAbsenteeFactions(factions: FactionStats[]): FactionStats[] {
  return factions
    .filter(f => f.absentees.length > 0)
    .sort((a, b) => b.absentees.length - a.absentees.length || a.rate - b.rate || a.faction.localeCompare(b.faction))
}
