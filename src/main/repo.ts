import type { Database, SqlValue } from 'sql.js'
import { formatLocal } from '../core/csv'
import type { Alliance, NodeMarker, Season } from '../shared/types'

type Row = Record<string, SqlValue>

export class Repo {
  constructor(private db: Database, private persist: () => void) {}

  private all(sql: string, params: SqlValue[] = []): Row[] {
    const stmt = this.db.prepare(sql)
    stmt.bind(params)
    const rows: Row[] = []
    while (stmt.step()) rows.push(stmt.getAsObject())
    stmt.free()
    return rows
  }

  private run(sql: string, params: SqlValue[] = []): void {
    this.db.run(sql, params)
    this.persist()
  }

  private lastId(): number {
    return this.all('SELECT last_insert_rowid() AS id')[0].id as number
  }

  private now(): string {
    return formatLocal(new Date())
  }

  createAlliance(name: string): Alliance {
    this.run('INSERT INTO alliance (name, created_at) VALUES (?, ?)', [name, this.now()])
    return { id: this.lastId(), name }
  }

  listAlliances(): Alliance[] {
    return this.all('SELECT id, name FROM alliance ORDER BY id').map(r => ({ id: r.id as number, name: r.name as string }))
  }

  createSeason(allianceId: number, name: string, startTime: string): Season {
    this.run('INSERT INTO season (alliance_id, name, start_time, created_at) VALUES (?, ?, ?, ?)', [allianceId, name, startTime, this.now()])
    return { id: this.lastId(), allianceId, name, startTime, isLatest: true }
  }

  listSeasons(allianceId: number): Season[] {
    const rows = this.all('SELECT id, alliance_id, name, start_time FROM season WHERE alliance_id = ? ORDER BY id', [allianceId])
    const maxId = rows.length ? Math.max(...rows.map(r => r.id as number)) : -1
    return rows.map(r => ({ id: r.id as number, allianceId: r.alliance_id as number, name: r.name as string, startTime: r.start_time as string, isLatest: r.id === maxId }))
  }

  isLatestSeason(seasonId: number): boolean {
    const row = this.all('SELECT alliance_id FROM season WHERE id = ?', [seasonId])[0]
    if (!row) return false
    const max = this.all('SELECT MAX(id) AS m FROM season WHERE alliance_id = ?', [row.alliance_id])[0].m
    return max === seasonId
  }

  listNodes(seasonId: number): NodeMarker[] {
    return this.all('SELECT id, season_id, name, time FROM node WHERE season_id = ? ORDER BY time', [seasonId])
      .map(r => ({ id: r.id as number, seasonId: r.season_id as number, name: r.name as string, time: r.time as string }))
  }

  saveNode(seasonId: number, id: number | null, name: string, time: string): NodeMarker {
    if (id === null) {
      this.run('INSERT INTO node (season_id, name, time) VALUES (?, ?, ?)', [seasonId, name, time])
      return { id: this.lastId(), seasonId, name, time }
    }
    this.run('UPDATE node SET name = ?, time = ? WHERE id = ?', [name, time, id])
    return { id, seasonId, name, time }
  }

  deleteNode(id: number): void {
    this.run('DELETE FROM node WHERE id = ?', [id])
  }

  getSetting(key: string): string | null {
    const row = this.all('SELECT value FROM app_setting WHERE key = ?', [key])[0]
    return row ? (row.value as string) : null
  }

  setSetting(key: string, value: string): void {
    this.run('INSERT INTO app_setting (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [key, value])
  }
}