import fs from 'node:fs'
import { createRequire } from 'node:module'
import initSqlJs from 'sql.js'
import { describe, expect, it } from 'vitest'
import { openDb } from './db'
import { Repo } from './repo'

const require = createRequire(import.meta.url)
const wasm = new Uint8Array(fs.readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm')))

describe('既有库启动迁移', () => {
  it('旧版 attendance 表自动补 deleted 与 merge_group_id 列，既有行可正常查询', async () => {
    const SQL = await initSqlJs({ wasmBinary: wasm as unknown as ArrayBuffer })
    const old = new SQL.Database()
    // 旧 schema：attendance 无 deleted / merge_group_id 列
    old.run(`
CREATE TABLE alliance (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL);
CREATE TABLE season (id INTEGER PRIMARY KEY AUTOINCREMENT, alliance_id INTEGER NOT NULL REFERENCES alliance(id), name TEXT NOT NULL, start_time TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE attendance (id INTEGER PRIMARY KEY AUTOINCREMENT, season_id INTEGER NOT NULL REFERENCES season(id), start_time TEXT NOT NULL, end_time TEXT NOT NULL, ignored TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL);
INSERT INTO alliance (name, created_at) VALUES ('A', '2026-01-01 00:00');
INSERT INTO season (alliance_id, name, start_time, created_at) VALUES (1, 'S1', '2026-01-01T00:00:00', '2026-01-01 00:00');
INSERT INTO attendance (season_id, start_time, end_time, ignored, created_at) VALUES (1, '2026-01-10T08:00:00', '2026-01-10T09:00:00', '[]', '2026-01-10 09:00');
`)
    const bytes = old.export()
    old.close()

    const db = await openDb(wasm, bytes)
    const cols = db.exec('PRAGMA table_info(attendance)')[0].values
    const deletedCol = cols.find(r => r[1] === 'deleted')
    expect(deletedCol).toBeDefined()
    expect(String(deletedCol![4])).toBe('0')
    expect(cols.find(r => r[1] === 'merge_group_id')).toBeDefined()
    expect(db.exec('SELECT deleted, merge_group_id FROM attendance')[0].values[0]).toEqual([0, null])

    const repo = new Repo(db, () => {})
    expect(repo.listAttendances(1).length).toBe(1)
    expect(repo.listAttendances(1)[0].mergeGroupId).toBeNull()
    expect(repo.listAttendances(1)[0].mergeCount).toBe(1)
    expect(repo.getLastIgnored(1)).toEqual([])
  })
})