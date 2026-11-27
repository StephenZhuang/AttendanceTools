import fs from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { openDb } from './db'
import { Repo } from './repo'

const require = createRequire(import.meta.url)
const wasm = new Uint8Array(fs.readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm')))

async function freshRepo(): Promise<Repo> {
  const db = await openDb(wasm)
  return new Repo(db, () => {})
}

describe('同盟/赛季/节点/设置', () => {
  it('创建并列出同盟', async () => {
    const repo = await freshRepo()
    const a = repo.createAlliance('测试同盟')
    expect(repo.listAlliances().map(x => x.name)).toEqual(['测试同盟'])
    expect(a.id).toBeGreaterThan(0)
  })
  it('最新赛季为活跃，旧赛季派生归档', async () => {
    const repo = await freshRepo()
    const a = repo.createAlliance('A')
    const s1 = repo.createSeason(a.id, 'S1', '2026-01-01T00:00:00')
    const s2 = repo.createSeason(a.id, 'S2', '2026-06-01T00:00:00')
    const list = repo.listSeasons(a.id)
    expect(list.find(s => s.id === s1.id)!.isLatest).toBe(false)
    expect(list.find(s => s.id === s2.id)!.isLatest).toBe(true)
    expect(repo.isLatestSeason(s2.id)).toBe(true)
    expect(repo.isLatestSeason(s1.id)).toBe(false)
  })
  it('节点增删改', async () => {
    const repo = await freshRepo()
    const a = repo.createAlliance('A')
    const s = repo.createSeason(a.id, 'S1', '2026-01-01T00:00:00')
    const n = repo.saveNode(s.id, null, '一阶段结束', '2026-02-01T00:00:00')
    expect(repo.listNodes(s.id).length).toBe(1)
    repo.saveNode(s.id, n.id, '一阶段结束（改）', '2026-02-02T00:00:00')
    expect(repo.listNodes(s.id)[0].name).toBe('一阶段结束（改）')
    repo.deleteNode(n.id)
    expect(repo.listNodes(s.id).length).toBe(0)
  })
  it('设置读写', async () => {
    const repo = await freshRepo()
    expect(repo.getSetting('last_alliance_id')).toBeNull()
    repo.setSetting('last_alliance_id', '3')
    expect(repo.getSetting('last_alliance_id')).toBe('3')
  })
})