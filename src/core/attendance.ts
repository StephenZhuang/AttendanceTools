import type { MemberResult, MemberRow } from '../shared/types'

// spec §4：同名战功总量差 > 0 出勤；仅后表有 = 新人不计；仅前表有 = 退盟剔除；门阀取后表（退盟取前表）
export function computeAttendance(before: MemberRow[], after: MemberRow[]): MemberResult[] {
  const beforeMap = new Map(before.map(r => [r.name, r]))
  const afterNames = new Set(after.map(r => r.name))
  const results: MemberResult[] = []
  for (const a of after) {
    const b = beforeMap.get(a.name)
    if (!b) {
      results.push({ name: a.name, faction: a.faction, meritBefore: null, meritAfter: a.meritTotal, delta: null, status: 'new' })
      continue
    }
    const delta = a.meritTotal - b.meritTotal
    results.push({ name: a.name, faction: a.faction, meritBefore: b.meritTotal, meritAfter: a.meritTotal, delta, status: delta > 0 ? 'attended' : 'absent' })
  }
  for (const b of before) {
    if (!afterNames.has(b.name)) {
      results.push({ name: b.name, faction: b.faction, meritBefore: b.meritTotal, meritAfter: null, delta: null, status: 'left' })
    }
  }
  return results
}