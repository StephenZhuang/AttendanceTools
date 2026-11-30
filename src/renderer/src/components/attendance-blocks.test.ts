import { describe, expect, it } from 'vitest'
import type { FactionStats } from '../../../shared/types'
import { buildMeritRows, rateTone } from './attendance-blocks'

const faction = (name: string, avgDelta: number): FactionStats => ({
  faction: name,
  eligible: 10,
  attended: 10,
  rate: 1,
  avgDelta,
  absentees: []
})

describe('rateTone 分档阈值', () => {
  it('出勤率 ≥90% 为 ok，≥60% 为 mid，其余 low', () => {
    expect(rateTone(0.9)).toBe('ok')
    expect(rateTone(0.8999)).toBe('mid')
    expect(rateTone(0.6)).toBe('mid')
    expect(rateTone(0.5999)).toBe('low')
  })
})

describe('buildMeritRows', () => {
  it('档位按占最高门阀平均新增战功的百分比分档：≥90% ok、≥60% mid、其余 low', () => {
    const rows = buildMeritRows([
      faction('甲', 10000),
      faction('乙', 9000),
      faction('丙', 8999),
      faction('丁', 6000),
      faction('戊', 5999)
    ])
    expect(rows.map(r => [r.label, r.tone])).toEqual([
      ['甲', 'ok'],
      ['乙', 'ok'],
      ['丙', 'mid'],
      ['丁', 'mid'],
      ['戊', 'low']
    ])
  })

  it('按平均新增战功降序，条形长度 = 该门阀均值占最高值的比例', () => {
    const rows = buildMeritRows([faction('低', 2500), faction('高', 10000)])
    expect(rows.map(r => r.label)).toEqual(['高', '低'])
    expect(rows[0].ratio).toBe(1)
    expect(rows[1].ratio).toBe(0.25)
  })
})
