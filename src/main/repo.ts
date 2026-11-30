import type { Database, SqlValue } from 'sql.js'
import { computeAttendance } from '../core/attendance'
import { formatLocal } from '../core/csv'
import { aggregateAttendance, averageRate, inRange, memberRate } from '../core/stats'
import type { Alliance, AttendanceDetail, AttendanceMeta, AttendanceStatus, Member, MemberAttendanceStatus, MemberHistoryEntry, MemberRow, NodeMarker, RangeStats, Season, SnapshotRow, UploadInput } from '../shared/types'

type Row = Record<string, SqlValue>

export class Repo {
  constructor(private db: Database, private persist: () => void) {}

  private all(sql: string, params: SqlValue[] = []): Row[] {
    const stmt = this.db.prepare(sql)
    try {
      stmt.bind(params)
      const rows: Row[] = []
      while (stmt.step()) rows.push(stmt.getAsObject())
      return rows
    } finally {
      stmt.free()
    }
  }

  private inBatch = false

  // 多语句变更包在事务里：中途失败回滚，落盘只在提交后触发一次
  private batch<T>(fn: () => T): T {
    this.db.run('BEGIN')
    this.inBatch = true
    let result: T
    try {
      result = fn()
      this.db.run('COMMIT')
    } catch (e) {
      this.db.run('ROLLBACK')
      throw e
    } finally {
      this.inBatch = false
    }
    this.persist()
    return result
  }

  private run(sql: string, params: SqlValue[] = []): void {
    this.db.run(sql, params)
    if (!this.inBatch) this.persist()
  }

  private lastId(): number {
    return this.all('SELECT last_insert_rowid() AS id')[0].id as number
  }

  private now(): string {
    return formatLocal(new Date())
  }

  createAlliance(name: string): Alliance {
    this.run('INSERT INTO alliance (name, created_at) VALUES (?, ?)', [name, this.now()])
    return { id: this.lastId(), name, seasonCount: 0, memberCount: 0, attendanceCount: 0 }
  }

  listAlliances(): Alliance[] {
    return this.all(`SELECT a.id, a.name,
      (SELECT COUNT(*) FROM season WHERE alliance_id = a.id) AS season_count,
      (SELECT COUNT(*) FROM member WHERE alliance_id = a.id AND status != 'merged') AS member_count,
      (SELECT COUNT(DISTINCT COALESCE(t.merge_group_id, t.id)) FROM attendance t JOIN season s ON t.season_id = s.id WHERE s.alliance_id = a.id AND t.deleted = 0) AS attendance_count
      FROM alliance a ORDER BY a.id`)
      .map(r => ({
        id: r.id as number, name: r.name as string,
        seasonCount: r.season_count as number, memberCount: r.member_count as number, attendanceCount: r.attendance_count as number
      }))
  }

  // 同盟名 UNIQUE 由库约束兜底，转成面向用户的中文提示
  renameAlliance(id: number, name: string): void {
    try {
      this.run('UPDATE alliance SET name = ? WHERE id = ?', [name, id])
    } catch (e) {
      if ((e as Error).message.includes('UNIQUE')) throw new Error('同盟名已存在')
      throw e
    }
  }

  // 硬删级联（spec §3 管理页 / data-model 删除语义）；先清合并链引用再删成员，规避外键约束
  deleteAlliance(id: number): void {
    this.batch(() => {
      this.run('DELETE FROM member_snapshot WHERE upload_id IN (SELECT u.id FROM upload u JOIN attendance a ON u.attendance_id = a.id JOIN season s ON a.season_id = s.id WHERE s.alliance_id = ?)', [id])
      this.run('DELETE FROM upload WHERE attendance_id IN (SELECT a.id FROM attendance a JOIN season s ON a.season_id = s.id WHERE s.alliance_id = ?)', [id])
      this.run('DELETE FROM attendance WHERE season_id IN (SELECT id FROM season WHERE alliance_id = ?)', [id])
      this.run('DELETE FROM node WHERE season_id IN (SELECT id FROM season WHERE alliance_id = ?)', [id])
      this.run('DELETE FROM season WHERE alliance_id = ?', [id])
      this.run('UPDATE member SET merged_into_id = NULL WHERE alliance_id = ?', [id])
      this.run('DELETE FROM member WHERE alliance_id = ?', [id])
      this.run('DELETE FROM alliance WHERE id = ?', [id])
    })
  }

  createSeason(allianceId: number, name: string, startTime: string): Season {
    this.run('INSERT INTO season (alliance_id, name, start_time, created_at) VALUES (?, ?, ?, ?)', [allianceId, name, startTime, this.now()])
    return { id: this.lastId(), allianceId, name, startTime, isLatest: true, attendanceCount: 0 }
  }

  listSeasons(allianceId: number): Season[] {
    const rows = this.all(`SELECT s.id, s.alliance_id, s.name, s.start_time,
      (SELECT COUNT(DISTINCT COALESCE(merge_group_id, id)) FROM attendance WHERE season_id = s.id AND deleted = 0) AS attendance_count
      FROM season s WHERE s.alliance_id = ? ORDER BY s.id`, [allianceId])
    const maxId = rows.length ? Math.max(...rows.map(r => r.id as number)) : -1
    return rows.map(r => ({
      id: r.id as number, allianceId: r.alliance_id as number, name: r.name as string,
      startTime: r.start_time as string, isLatest: r.id === maxId, attendanceCount: r.attendance_count as number
    }))
  }

  renameSeason(seasonId: number, name: string): void {
    this.run('UPDATE season SET name = ? WHERE id = ?', [name, seasonId])
  }

  // 硬删级联；成员档案跨赛季保留（spec §3 管理页）
  deleteSeason(seasonId: number): void {
    this.batch(() => {
      this.run('DELETE FROM member_snapshot WHERE upload_id IN (SELECT id FROM upload WHERE attendance_id IN (SELECT id FROM attendance WHERE season_id = ?))', [seasonId])
      this.run('DELETE FROM upload WHERE attendance_id IN (SELECT id FROM attendance WHERE season_id = ?)', [seasonId])
      this.run('DELETE FROM attendance WHERE season_id = ?', [seasonId])
      this.run('DELETE FROM node WHERE season_id = ?', [seasonId])
      this.run('DELETE FROM season WHERE id = ?', [seasonId])
    })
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
    this.assertNodeInSeason(seasonId, id)
    this.run('UPDATE node SET name = ?, time = ? WHERE id = ?', [name, time, id])
    return { id, seasonId, name, time }
  }

  // 写入按赛季归属校验，堵住用最新赛季 id 改归档数据的绕过
  private assertNodeInSeason(seasonId: number, id: number): void {
    const node = this.all('SELECT season_id FROM node WHERE id = ?', [id])[0]
    if (!node || node.season_id !== seasonId) throw new Error('节点不属于当前赛季')
  }

  private assertAttendanceInSeason(seasonId: number, id: number): void {
    const att = this.all('SELECT season_id FROM attendance WHERE id = ?', [id])[0]
    if (!att || att.season_id !== seasonId) throw new Error('考勤不属于当前赛季')
  }

  deleteNode(seasonId: number, id: number): void {
    this.assertNodeInSeason(seasonId, id)
    this.run('DELETE FROM node WHERE id = ?', [id])
  }

  getSetting(key: string): string | null {
    const row = this.all('SELECT value FROM app_setting WHERE key = ?', [key])[0]
    return row ? (row.value as string) : null
  }

  setSetting(key: string, value: string): void {
    this.run('INSERT INTO app_setting (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [key, value])
  }

  // 按昵称建档；命中已合并成员时沿链解析到目标（禁止自动猜测合并）
  ensureMember(allianceId: number, name: string): Member {
    const row = this.all('SELECT id, alliance_id, name, status, merged_into_id FROM member WHERE alliance_id = ? AND name = ?', [allianceId, name])[0]
    if (row) {
      let cur = row
      while (cur.merged_into_id !== null) {
        cur = this.all('SELECT id, alliance_id, name, status, merged_into_id FROM member WHERE id = ?', [cur.merged_into_id])[0]
      }
      return { id: cur.id as number, allianceId: cur.alliance_id as number, name: cur.name as string, status: cur.status as Member['status'], mergedIntoId: null }
    }
    this.run('INSERT INTO member (alliance_id, name, status, created_at) VALUES (?, ?, ?, ?)', [allianceId, name, 'active', this.now()])
    return { id: this.lastId(), allianceId, name, status: 'active', mergedIntoId: null }
  }

  listMembers(allianceId: number): Member[] {
    return this.all('SELECT id, alliance_id, name, status, merged_into_id FROM member WHERE alliance_id = ? ORDER BY id', [allianceId])
      .map(r => ({ id: r.id as number, allianceId: r.alliance_id as number, name: r.name as string, status: r.status as Member['status'], mergedIntoId: (r.merged_into_id as number | null) ?? null }))
  }

  createAttendance(seasonId: number, startTime: string, endTime: string, ignored: string[], before: UploadInput, after: UploadInput): AttendanceMeta {
    return this.batch(() => {
      const season = this.all('SELECT alliance_id FROM season WHERE id = ?', [seasonId])[0]
      const allianceId = season.alliance_id as number
      this.run('INSERT INTO attendance (season_id, start_time, end_time, ignored, created_at) VALUES (?, ?, ?, ?, ?)', [seasonId, startTime, endTime, JSON.stringify(ignored), this.now()])
      const attendanceId = this.lastId()
      const memberIds = new Map<string, number>()
      for (const file of [before, after]) {
        this.run('INSERT INTO upload (attendance_id, filename, file_time, raw_csv) VALUES (?, ?, ?, ?)', [attendanceId, file.filename, file.fileTime, file.rawCsv])
        const uploadId = this.lastId()
        for (const r of file.rows) {
          const m = this.ensureMember(allianceId, r.name)
          memberIds.set(r.name, m.id)
          this.run(
            'INSERT INTO member_snapshot (upload_id, member_id, name, alliance_rank, server_rank, contribution_week, merit_week, assist_week, donation_week, contribution_total, merit_total, assist_total, donation_total, power, region, faction) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [uploadId, m.id, r.name, r.allianceRank, r.serverRank, r.contributionWeek, r.meritWeek, r.assistWeek, r.donationWeek, r.contributionTotal, r.meritTotal, r.assistTotal, r.donationTotal, r.power, r.region, r.faction]
          )
        }
      }
      const afterNames = new Set(after.rows.map(r => r.name))
      for (const r of before.rows) {
        if (!afterNames.has(r.name)) this.run('UPDATE member SET status = ? WHERE id = ?', ['left', memberIds.get(r.name)!])
      }
      for (const r of after.rows) {
        this.run('UPDATE member SET status = ? WHERE id = ?', ['active', memberIds.get(r.name)!])
      }
      return { id: attendanceId, seasonId, startTime, endTime, ignored, createdAt: this.now(), mergeGroupId: null, mergeCount: 1 }
    })
  }

  listAttendances(seasonId: number): AttendanceMeta[] {
    const rows = this.all('SELECT id, season_id, start_time, end_time, ignored, merge_group_id, created_at FROM attendance WHERE season_id = ? AND deleted = 0 ORDER BY start_time, id', [seasonId])
    const counts = new Map<number, number>()
    for (const r of rows) {
      const key = (r.merge_group_id as number | null) ?? (r.id as number)
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    return rows.map(r => {
      const gid = (r.merge_group_id as number | null) ?? null
      return this.toMeta(r, counts.get(gid ?? (r.id as number)) ?? 1)
    })
  }

  private toMeta(r: Row, mergeCount: number): AttendanceMeta {
    return {
      id: r.id as number, seasonId: r.season_id as number,
      startTime: r.start_time as string, endTime: r.end_time as string,
      ignored: JSON.parse(r.ignored as string) as string[], createdAt: r.created_at as string,
      mergeGroupId: (r.merge_group_id as number | null) ?? null, mergeCount
    }
  }

  getAttendanceDetail(id: number, raw = false): AttendanceDetail {
    const row = this.all('SELECT id, season_id, start_time, end_time, ignored, merge_group_id, created_at FROM attendance WHERE id = ?', [id])[0]
    if (!row) throw new Error('考勤不存在')
    const gid = (row.merge_group_id as number | null) ?? null
    // spec §4 考勤合并：非 raw 读取折叠为单元；判定取首份较早快照 vs 末份较晚快照
    const rows = raw || gid === null
      ? [row]
      : this.all('SELECT id, season_id, start_time, end_time, ignored, merge_group_id, created_at FROM attendance WHERE merge_group_id = ? AND deleted = 0 ORDER BY start_time, id', [gid])
    const first = rows[0]
    const last = rows[rows.length - 1]
    const beforeUpload = this.all('SELECT id FROM upload WHERE attendance_id = ? ORDER BY id', [first.id as number])[0]
    const afterUpload = this.all('SELECT id FROM upload WHERE attendance_id = ? ORDER BY id', [last.id as number])[1]
    const b = this.loadUploadRows(beforeUpload.id as number)
    const a = this.loadUploadRows(afterUpload.id as number)
    const meta: AttendanceMeta = {
      ...this.toMeta(raw ? row : first, raw ? 1 : rows.length),
      id: raw ? id : (gid ?? id),
      startTime: first.start_time as string,
      endTime: last.end_time as string,
      ignored: JSON.parse(last.ignored as string) as string[],
      createdAt: first.created_at as string
    }
    return { meta, results: computeAttendance(b.rows, a.rows), memberIds: { ...b.ids, ...a.ids } }
  }

  private loadUploadRows(uploadId: number): { rows: MemberRow[]; ids: Record<string, number> } {
    const snaps = this.all('SELECT * FROM member_snapshot WHERE upload_id = ?', [uploadId])
    const ids: Record<string, number> = {}
    const rows = snaps.map(s => {
      ids[s.name as string] = s.member_id as number
      return this.snapshotToRow(s)
    })
    return { rows, ids }
  }

  private snapshotToRow(s: Row): MemberRow {
    return {
      name: s.name as string, allianceRank: s.alliance_rank as number, serverRank: s.server_rank as number,
      contributionWeek: s.contribution_week as number, meritWeek: s.merit_week as number, assistWeek: s.assist_week as number,
      donationWeek: s.donation_week as number, contributionTotal: s.contribution_total as number, meritTotal: s.merit_total as number,
      assistTotal: s.assist_total as number, donationTotal: s.donation_total as number, power: s.power as number,
      region: s.region as string, faction: s.faction as string
    }
  }

  updateIgnored(seasonId: number, id: number, ignored: string[]): void {
    this.assertAttendanceInSeason(seasonId, id)
    const row = this.all('SELECT merge_group_id FROM attendance WHERE id = ?', [id])[0]
    const gid = (row.merge_group_id as number | null) ?? null
    // spec §4 考勤合并：有效忽略名单存在组内最后一份（按时间）上
    const target = gid === null
      ? id
      : (this.all('SELECT id FROM attendance WHERE merge_group_id = ? AND deleted = 0 ORDER BY start_time DESC, id DESC LIMIT 1', [gid])[0].id as number)
    this.run('UPDATE attendance SET ignored = ? WHERE id = ?', [JSON.stringify(ignored), target])
  }

  deleteAttendance(seasonId: number, id: number): void {
    this.assertAttendanceInSeason(seasonId, id)
    const row = this.all('SELECT merge_group_id FROM attendance WHERE id = ?', [id])[0]
    const gid = (row.merge_group_id as number | null) ?? null
    // spec §4 考勤合并：删除以合并单元为单位，整组软删除；快照与原始 CSV 留档保留
    if (gid !== null) this.run('UPDATE attendance SET deleted = 1 WHERE merge_group_id = ?', [gid])
    else this.run('UPDATE attendance SET deleted = 1 WHERE id = ?', [id])
  }

  // spec §4 考勤合并：选中的考勤单元必须连续（按时间相邻），合并组整体参与；组标识取组内最小 id
  mergeAttendances(seasonId: number, ids: number[]): void {
    this.batch(() => {
      const rows = this.all('SELECT id, merge_group_id FROM attendance WHERE season_id = ? AND deleted = 0 ORDER BY start_time, id', [seasonId])
      const byId = new Map(rows.map(r => [r.id as number, r]))
      for (const id of ids) if (!byId.has(id)) throw new Error('考勤不存在或已删除')
      const unitKey = (r: Row): number => (r.merge_group_id as number | null) ?? (r.id as number)
      const unitRows = new Map<number, number[]>()
      for (const r of rows) {
        const k = unitKey(r)
        const list = unitRows.get(k) ?? []
        list.push(r.id as number)
        unitRows.set(k, list)
      }
      // 选中的任一行都代表其所属单元整体（组内单份不可拆出；UI 已禁用子行勾选，此处兜底）
      const selectedUnits = new Set(ids.map(id => unitKey(byId.get(id)!)))
      if (selectedUnits.size < 2) throw new Error('至少选择两份考勤')
      const order = [...unitRows.keys()]
      const positions = [...selectedUnits].map(k => order.indexOf(k)).sort((a, b) => a - b)
      if (positions[positions.length - 1] - positions[0] + 1 !== positions.length) {
        throw new Error('只能合并连续的考勤，中间不能间隔其他考勤')
      }
      const groupId = Math.min(...[...selectedUnits].flatMap(k => unitRows.get(k)!))
      for (const k of selectedUnits) {
        for (const rid of unitRows.get(k)!) this.run('UPDATE attendance SET merge_group_id = ? WHERE id = ?', [groupId, rid])
      }
    })
  }

  unmergeAttendance(seasonId: number, id: number): void {
    this.assertAttendanceInSeason(seasonId, id)
    const row = this.all('SELECT merge_group_id FROM attendance WHERE id = ?', [id])[0]
    const gid = (row.merge_group_id as number | null) ?? null
    if (gid === null) throw new Error('该考勤未合并')
    this.run('UPDATE attendance SET merge_group_id = NULL WHERE merge_group_id = ?', [gid])
  }

  getLastIgnored(allianceId: number): string[] {
    const row = this.all('SELECT a.ignored FROM attendance a JOIN season s ON a.season_id = s.id WHERE s.alliance_id = ? AND a.deleted = 0 ORDER BY a.id DESC LIMIT 1', [allianceId])[0]
    return row ? (JSON.parse(row.ignored as string) as string[]) : []
  }

  getMemberSnapshots(memberId: number): SnapshotRow[] {
    return this.all('SELECT ms.*, u.file_time FROM member_snapshot ms JOIN upload u ON ms.upload_id = u.id WHERE ms.member_id = ? ORDER BY u.file_time, u.id', [memberId])
      .map(s => ({ ...this.snapshotToRow(s), id: s.id as number, uploadId: s.upload_id as number, memberId: s.member_id as number, fileTime: s.file_time as string }))
  }

  mergeMembers(oldId: number, targetId: number): void {
    this.batch(() => {
      if (oldId === targetId) throw new Error('不能合并到自身')
      const old = this.all('SELECT alliance_id, status FROM member WHERE id = ?', [oldId])[0]
      const target = this.all('SELECT alliance_id, status FROM member WHERE id = ?', [targetId])[0]
      if (!old || !target) throw new Error('成员不存在')
      if (old.alliance_id !== target.alliance_id) throw new Error('只能合并同一同盟的成员')
      if (target.status === 'merged') throw new Error('目标成员已被合并，请沿合并链选择最终成员')
      if (old.status === 'merged') throw new Error('该成员已被合并，请对其最终成员操作')
      this.run('UPDATE member_snapshot SET member_id = ? WHERE member_id = ?', [targetId, oldId])
      this.run('UPDATE member SET status = ?, merged_into_id = ? WHERE id = ?', ['merged', targetId, oldId])
    })
  }

  // spec §9：当前赛季全员出勤历史，原始数据现算（含不计场次），供成员详情使用
  getSeasonMemberHistories(seasonId: number): Record<number, MemberHistoryEntry[]> {
    const season = this.all('SELECT alliance_id FROM season WHERE id = ?', [seasonId])[0]
    const memberIds = this.all("SELECT id FROM member WHERE alliance_id = ? AND status != 'merged'", [season.alliance_id as number])
      .map(r => r.id as number)
    const histories: Record<number, MemberHistoryEntry[]> = {}
    for (const id of memberIds) histories[id] = []
    const priority: MemberAttendanceStatus[] = ['attended', 'absent', 'ignored', 'new', 'left']
    for (const meta of this.foldUnits(this.listAttendances(seasonId))) {
      const detail = this.getAttendanceDetail(meta.id)
      const ign = new Set(meta.ignored)
      const byMember = new Map<number, MemberAttendanceStatus>()
      for (const r of detail.results) {
        const mid = detail.memberIds[r.name]
        if (mid === undefined) continue
        const st: MemberAttendanceStatus = (r.status === 'attended' || r.status === 'absent') && ign.has(r.faction)
          ? 'ignored'
          : r.status
        const prev = byMember.get(mid)
        if (prev === undefined || priority.indexOf(st) < priority.indexOf(prev)) byMember.set(mid, st)
      }
      for (const id of memberIds) {
        histories[id].push({ attendanceId: meta.id, startTime: meta.startTime, endTime: meta.endTime, status: byMember.get(id) ?? 'none', mergeCount: meta.mergeCount })
      }
    }
    return histories
  }

  // spec §4 考勤合并：同组考勤折叠为一个逻辑单元（首份区间起点、末份区间终点与忽略名单）
  private foldUnits(metas: AttendanceMeta[]): AttendanceMeta[] {
    const groups = new Map<number, AttendanceMeta[]>()
    for (const m of metas) {
      if (m.mergeGroupId === null) continue
      const list = groups.get(m.mergeGroupId) ?? []
      list.push(m)
      groups.set(m.mergeGroupId, list)
    }
    const units: AttendanceMeta[] = []
    const emitted = new Set<number>()
    for (const m of metas) {
      if (m.mergeGroupId === null) {
        units.push(m)
        continue
      }
      if (emitted.has(m.mergeGroupId)) continue
      emitted.add(m.mergeGroupId)
      const rows = groups.get(m.mergeGroupId)!
      const last = rows[rows.length - 1]
      units.push({ ...rows[0], id: m.mergeGroupId, endTime: last.endTime, ignored: last.ignored, mergeCount: rows.length })
    }
    return units
  }

  getRangeStats(seasonId: number, range: { start: string; end: string }): RangeStats {
    const atts = this.foldUnits(this.listAttendances(seasonId)).filter(a => inRange(a, range))
    const perAtt = atts.map(meta => {
      const detail = this.getAttendanceDetail(meta.id)
      return { meta, detail, stats: aggregateAttendance(detail.results, meta.ignored) }
    })
    const byMember = new Map<number, AttendanceStatus[]>()
    const lastFaction = new Map<number, string>()
    for (const p of perAtt) {
      const ign = new Set(p.meta.ignored)
      for (const r of p.detail.results) {
        if (ign.has(r.faction) || (r.status !== 'attended' && r.status !== 'absent')) continue
        const mid = p.detail.memberIds[r.name]
        if (mid === undefined) continue
        const list = byMember.get(mid) ?? []
        list.push(r.status)
        byMember.set(mid, list)
        lastFaction.set(mid, r.faction)
      }
    }
    const members = [...byMember.entries()].map(([mid, statuses]) => {
      const m = this.all('SELECT name FROM member WHERE id = ?', [mid])[0]
      return { memberId: mid, name: m.name as string, faction: lastFaction.get(mid) ?? '', ...memberRate(statuses) }
    })
    const factionRates = new Map<string, number[]>()
    for (const p of perAtt) {
      for (const f of p.stats.factions) {
        if (f.eligible === 0) continue
        const list = factionRates.get(f.faction) ?? []
        list.push(f.rate)
        factionRates.set(f.faction, list)
      }
    }
    const factions = [...factionRates.entries()]
      .map(([faction, rates]) => ({ faction, rate: averageRate(rates), attendances: rates.length }))
      .sort((a, b) => b.rate - a.rate || a.faction.localeCompare(b.faction))
    return { attendanceCount: atts.length, allianceRate: averageRate(perAtt.map(p => p.stats.rate)), members, factions }
  }
}