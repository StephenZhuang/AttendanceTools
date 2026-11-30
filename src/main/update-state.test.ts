import { describe, expect, it } from 'vitest'
import type { UpdateStatus } from '../shared/types'
import { applyUpdateEvent, initialUpdateStatus } from './update-state'

describe('update-state', () => {
  it('初始状态为 idle 并携带当前版本', () => {
    expect(initialUpdateStatus('1.2.3')).toEqual({ state: 'idle', currentVersion: '1.2.3' })
  })

  it('checking 与 not-available 迁移', () => {
    const s1 = applyUpdateEvent(initialUpdateStatus('1.2.3'), { type: 'checking' })
    expect(s1).toEqual({ state: 'checking', currentVersion: '1.2.3' })
    const s2 = applyUpdateEvent(s1, { type: 'not-available' })
    expect(s2).toEqual({ state: 'up-to-date', currentVersion: '1.2.3' })
  })

  it('available 进入下载态，progress 取整并夹在 0-100', () => {
    const s1 = applyUpdateEvent(initialUpdateStatus('1.2.3'), { type: 'available', newVersion: '1.3.0' })
    expect(s1).toEqual({ state: 'downloading', currentVersion: '1.2.3', newVersion: '1.3.0', percent: 0 })
    const s2 = applyUpdateEvent(s1, { type: 'progress', percent: 45.6 })
    expect(s2).toEqual({ state: 'downloading', currentVersion: '1.2.3', newVersion: '1.3.0', percent: 46 })
    expect(applyUpdateEvent(s2, { type: 'progress', percent: 123.4 })).toMatchObject({ percent: 100 })
    expect(applyUpdateEvent(s2, { type: 'progress', percent: -1 })).toMatchObject({ percent: 0 })
  })

  it('非下载态收到 progress 时保持原状态', () => {
    const s = applyUpdateEvent(initialUpdateStatus('1.2.3'), { type: 'not-available' })
    expect(applyUpdateEvent(s, { type: 'progress', percent: 50 })).toBe(s)
  })

  it('downloaded 进入 ready，保留当前版本并记录新版本', () => {
    let s: UpdateStatus = initialUpdateStatus('1.2.3')
    s = applyUpdateEvent(s, { type: 'available', newVersion: '1.3.0' })
    s = applyUpdateEvent(s, { type: 'downloaded', newVersion: '1.3.0' })
    expect(s).toEqual({ state: 'ready', currentVersion: '1.2.3', newVersion: '1.3.0' })
  })

  it('error 可进入且之后可重新检查', () => {
    const e = applyUpdateEvent(initialUpdateStatus('1.2.3'), { type: 'error' })
    expect(e).toEqual({ state: 'error', currentVersion: '1.2.3' })
    expect(applyUpdateEvent(e, { type: 'checking' })).toEqual({ state: 'checking', currentVersion: '1.2.3' })
  })

  it('progress 非有限数值按 0 处理', () => {
    let s: UpdateStatus = initialUpdateStatus('1.2.3')
    s = applyUpdateEvent(s, { type: 'available', newVersion: '1.3.0' })
    expect(applyUpdateEvent(s, { type: 'progress', percent: Number.NaN })).toEqual({ state: 'downloading', currentVersion: '1.2.3', newVersion: '1.3.0', percent: 0 })
  })

  it('progress 取整后与当前百分比相同则返回原状态', () => {
    let s: UpdateStatus = initialUpdateStatus('1.2.3')
    s = applyUpdateEvent(s, { type: 'available', newVersion: '1.3.0' })
    const atTen = applyUpdateEvent(s, { type: 'progress', percent: 10 })
    expect(applyUpdateEvent(atTen, { type: 'progress', percent: 10.4 })).toBe(atTen)
  })

  it('ready 后收到 error 保持就绪状态', () => {
    let s: UpdateStatus = initialUpdateStatus('1.2.3')
    s = applyUpdateEvent(s, { type: 'available', newVersion: '1.3.0' })
    s = applyUpdateEvent(s, { type: 'downloaded', newVersion: '1.3.0' })
    expect(applyUpdateEvent(s, { type: 'error' })).toBe(s)
  })

  it('连续 error 返回原状态', () => {
    const e = applyUpdateEvent(initialUpdateStatus('1.2.3'), { type: 'error' })
    expect(applyUpdateEvent(e, { type: 'error' })).toBe(e)
  })

  it('重复 downloaded 返回原状态', () => {
    let s: UpdateStatus = initialUpdateStatus('1.2.3')
    s = applyUpdateEvent(s, { type: 'available', newVersion: '1.3.0' })
    s = applyUpdateEvent(s, { type: 'downloaded', newVersion: '1.3.0' })
    expect(applyUpdateEvent(s, { type: 'downloaded', newVersion: '1.3.0' })).toBe(s)
  })
})
