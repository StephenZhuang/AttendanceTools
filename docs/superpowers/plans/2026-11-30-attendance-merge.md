# 考勤合并 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 连续多份考勤可合并为一个统计单元：取组内首份较早快照与末份较晚快照比对判定出勤，原单份仅展示不计入；支持组扩展、解除合并、整组删除、多选合并入口，忽略名单取末份。

**Architecture:** `attendance` 表新增 `merge_group_id` 列（同组共享，值为组内最小 id，NULL=未合并）。查询层做折叠：`Repo` 把同组考勤折叠为逻辑考勤单元（`foldUnits`），`getAttendanceDetail` 取首份 before upload + 末份 after upload 计算；`getRangeStats` / `getSeasonMemberHistories` / 计数均基于折叠后的单元。写操作（合并/解除/整组删除/忽略名单）按单元解析。渲染层考勤历史用 Semi Table 树形数据（合并行 + 子行），子行勾选框禁用、查看走 raw 只读模式。

**Tech Stack:** Electron + React + TS、Semi Design、sql.js、vitest。

**事实源：** spec `docs/superpowers/specs/2026-11-27-attendance-tool-design.md` §4「考勤合并」（已确认，commit `fd10acc`）；`docs/data-model.md` attendance 表 `merge_group_id` 与派生数据「合并单元」。

**关键口径（来自 spec，实现时不得偏离）：**
- 合并单元出勤判定 = 组内首份考勤的较早快照 vs 末份考勤的较晚快照（战功总量差 > 0 出勤）
- 合并单元区间 = 首份 start_time → 末份 end_time；门阀归属取末份快照
- 有效忽略名单 = 组内最后一份（按时间）的 ignored；调整即更新该份
- 选中的考勤单元必须连续（按时间排序相邻），合并组整体参与；最少 2 个单元
- 组标识 = 组内最小 attendance id；组扩展时全组统一为新最小值
- 删除以合并单元为单位（整组软删除）；解除合并清空组标识
- 统计/成员历史/管理页考勤次数：合并单元计 1 次

---

### Task 1: 数据模型与迁移 —— merge_group_id 列、类型扩展、列表携带折叠字段

**Files:**
- Modify: `src/main/db.ts`
- Modify: `src/main/db.test.ts`
- Modify: `src/shared/types.ts`
- Modify: `src/main/repo.ts`（仅 createAttendance 返回值、toMeta/listAttendances 字段、计数 SQL、历史条目占位字段）
- Modify: `src/renderer/src/components/member-history.test.ts`（类型补 `mergeCount`）

- [ ] **Step 1: 扩展 `src/main/db.test.ts` 迁移测试（先写失败断言）**

将文件顶部的 `describe('既有库启动迁移')` 整体替换为：

```ts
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
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/main/db.test.ts`
Expected: FAIL——`merge_group_id` 列不存在 / `mergeGroupId` 为 undefined。

- [ ] **Step 3: `src/main/db.ts` 加列与迁移**

`SCHEMA` 中 attendance 表 `deleted` 行之后加一行：

```sql
  merge_group_id INTEGER,
```

`openDb` 中的迁移段整体替换为：

```ts
  // 既有库迁移：旧版 attendance 缺 deleted（软删除标记）/ merge_group_id（考勤合并组），启动时补齐
  const cols = db.exec('PRAGMA table_info(attendance)')
  const hasColumn = (name: string): boolean => cols[0]?.values.some(r => r[1] === name) ?? false
  if (!hasColumn('deleted')) db.run('ALTER TABLE attendance ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0')
  if (!hasColumn('merge_group_id')) db.run('ALTER TABLE attendance ADD COLUMN merge_group_id INTEGER')
```

- [ ] **Step 4: `src/shared/types.ts` 扩展类型与 Api**

`MemberHistoryEntry` 改为：

```ts
export interface MemberHistoryEntry {
  attendanceId: number
  startTime: string
  endTime: string
  status: MemberAttendanceStatus
  mergeCount: number
}
```

`AttendanceMeta` 改为：

```ts
export interface AttendanceMeta { id: number; seasonId: number; startTime: string; endTime: string; ignored: string[]; createdAt: string; mergeGroupId: number | null; mergeCount: number }
```

`Api` 接口中 `getAttendanceDetail` 一行改为：

```ts
  getAttendanceDetail(id: number, raw?: boolean): AttendanceDetail
```

`deleteAttendance` 一行之后增加：

```ts
  mergeAttendances(seasonId: number, ids: number[]): void
  unmergeAttendance(seasonId: number, id: number): void
```

- [ ] **Step 5: `src/main/repo.ts` 同步字段（本步不改变折叠语义）**

`createAttendance` 的 return 语句改为：

```ts
      return { id: attendanceId, seasonId, startTime, endTime, ignored, createdAt: this.now(), mergeGroupId: null, mergeCount: 1 }
```

`listAttendances` 与 `toMeta` 整体替换为：

```ts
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
```

`getAttendanceDetail` 内既有的 `this.toMeta(this.all('SELECT ...'))` 调用改为（本步仅补合并字段，折叠逻辑在 Task 3）：

```ts
    const meta = this.toMeta(this.all('SELECT id, season_id, start_time, end_time, ignored, merge_group_id, created_at FROM attendance WHERE id = ?', [id])[0], 1)
```

`getSeasonMemberHistories` 中 push 的条目补字段：

```ts
        histories[id].push({ attendanceId: meta.id, startTime: meta.startTime, endTime: meta.endTime, status: byMember.get(id) ?? 'none', mergeCount: meta.mergeCount })
```

`src/renderer/src/components/member-history.test.ts` 第 5 行改为（`MemberHistoryEntry` 新增必填 `mergeCount`）：

```ts
const entry = (status: MemberHistoryEntry['status']): MemberHistoryEntry => ({ attendanceId: 0, startTime: '', endTime: '', status, mergeCount: 1 })
```

`listAlliances` 的考勤次数子查询改为（合并单元计 1 次）：

```sql
      (SELECT COUNT(DISTINCT COALESCE(t.merge_group_id, t.id)) FROM attendance t JOIN season s ON t.season_id = s.id WHERE s.alliance_id = a.id AND t.deleted = 0) AS attendance_count
```

`listSeasons` 的考勤次数子查询改为：

```sql
      (SELECT COUNT(DISTINCT COALESCE(merge_group_id, id)) FROM attendance WHERE season_id = s.id AND deleted = 0) AS attendance_count
```

- [ ] **Step 6: 运行迁移测试与类型检查**

Run: `npx vitest run src/main/db.test.ts src/renderer/src/components/member-history.test.ts && npm run typecheck`
Expected: PASS；typecheck 无错误。

- [ ] **Step 7: 提交**

```bash
git add src/main/db.ts src/main/db.test.ts src/shared/types.ts src/main/repo.ts src/renderer/src/components/member-history.test.ts
git commit -m "feat: 考勤表新增 merge_group_id 列——既有库迁移与列表折叠字段"
```

---

### Task 2: 合并写操作 —— 合并/解除/整组删除/忽略名单落组末份

**Files:**
- Modify: `src/main/repo.ts`
- Test: `src/main/repo.test.ts`

- [ ] **Step 1: 在 `src/main/repo.test.ts` 写失败测试**

顶部导入行改为：

```ts
import type { AttendanceMeta, MemberRow, Season, UploadInput } from '../shared/types'
```

文件末尾追加：

```ts
describe('考勤合并：写操作', () => {
  async function threeUnmerged(): Promise<{ repo: Repo; allianceId: number; seasonId: number; metas: AttendanceMeta[] }> {
    const repo = await freshRepo()
    const a = repo.createAlliance('M')
    const s = repo.createSeason(a.id, 'S1', '2026-11-01T00:00:00')
    const metas = [0, 1, 2].map(i => repo.createAttendance(s.id,
      `2026-11-02T${String(8 + i * 2).padStart(2, '0')}:00:00`, `2026-11-02T${String(9 + i * 2).padStart(2, '0')}:00:00`, [],
      syntheticUpload(`2026-11-02T${String(8 + i * 2).padStart(2, '0')}:00:00`, [makeRow('甲', 10 + i * 10, 'F1')]),
      syntheticUpload(`2026-11-02T${String(9 + i * 2).padStart(2, '0')}:00:00`, [makeRow('甲', 20 + i * 10, 'F1')])))
    return { repo, allianceId: a.id, seasonId: s.id, metas }
  }

  it('合并设置组标识为组内最小 id，列表携带组字段', async () => {
    const { repo, seasonId, metas } = await threeUnmerged()
    repo.mergeAttendances(seasonId, [metas[0].id, metas[1].id])
    const list = repo.listAttendances(seasonId)
    expect(list.map(x => x.mergeGroupId)).toEqual([metas[0].id, metas[0].id, null])
    expect(list.map(x => x.mergeCount)).toEqual([2, 2, 1])
  })

  it('连续性校验：最少两份且必须相邻', async () => {
    const { repo, seasonId, metas } = await threeUnmerged()
    expect(() => repo.mergeAttendances(seasonId, [metas[0].id])).toThrow(/至少选择两份/)
    expect(() => repo.mergeAttendances(seasonId, [metas[0].id, metas[2].id])).toThrow(/连续/)
  })

  it('组扩展：合并组作为整体可再与相邻考勤合并，组标识取新最小值', async () => {
    const { repo, seasonId, metas } = await threeUnmerged()
    repo.mergeAttendances(seasonId, [metas[1].id, metas[2].id])
    repo.mergeAttendances(seasonId, [metas[2].id, metas[0].id])
    const list = repo.listAttendances(seasonId)
    expect(list.map(x => x.mergeGroupId)).toEqual([metas[0].id, metas[0].id, metas[0].id])
    expect(list.map(x => x.mergeCount)).toEqual([3, 3, 3])
  })

  it('考勤次数按合并单元计 1 次', async () => {
    const { repo, allianceId, seasonId, metas } = await threeUnmerged()
    repo.mergeAttendances(seasonId, [metas[0].id, metas[1].id, metas[2].id])
    expect(repo.listSeasons(allianceId)[0].attendanceCount).toBe(1)
    expect(repo.listAlliances()[0].attendanceCount).toBe(1)
  })

  it('删除以合并单元为单位：整组软删除，快照留档', async () => {
    const { repo, allianceId, seasonId, metas } = await threeUnmerged()
    repo.mergeAttendances(seasonId, [metas[0].id, metas[1].id])
    repo.deleteAttendance(seasonId, metas[0].id)
    expect(repo.listAttendances(seasonId).map(x => x.id)).toEqual([metas[2].id])
    const m = repo.listMembers(allianceId).find(x => x.name === '甲')!
    expect(repo.getMemberSnapshots(m.id).length).toBe(6)
  })

  it('解除合并清空组标识，各份恢复独立', async () => {
    const { repo, seasonId, metas } = await threeUnmerged()
    repo.mergeAttendances(seasonId, [metas[0].id, metas[1].id])
    repo.unmergeAttendance(seasonId, metas[1].id)
    expect(repo.listAttendances(seasonId).map(x => x.mergeGroupId)).toEqual([null, null, null])
    expect(() => repo.unmergeAttendance(seasonId, metas[2].id)).toThrow(/未合并/)
  })

  it('合并单元忽略名单写到组内最后一份', async () => {
    const repo = await freshRepo()
    const a = repo.createAlliance('M')
    const s = repo.createSeason(a.id, 'S1', '2026-11-01T00:00:00')
    const m1 = repo.createAttendance(s.id, '2026-11-02T08:00:00', '2026-11-02T09:00:00', ['桃'],
      syntheticUpload('2026-11-02T08:00:00', [makeRow('甲', 10, 'F1')]),
      syntheticUpload('2026-11-02T09:00:00', [makeRow('甲', 20, 'F1')]))
    const m2 = repo.createAttendance(s.id, '2026-11-02T10:00:00', '2026-11-02T11:00:00', ['蜀'],
      syntheticUpload('2026-11-02T10:00:00', [makeRow('甲', 20, 'F1')]),
      syntheticUpload('2026-11-02T11:00:00', [makeRow('甲', 30, 'F1')]))
    repo.mergeAttendances(s.id, [m1.id, m2.id])
    repo.updateIgnored(s.id, m1.id, ['无门阀'])
    const rows = repo.listAttendances(s.id)
    expect(rows[0].ignored).toEqual(['桃'])
    expect(rows[1].ignored).toEqual(['无门阀'])
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/main/repo.test.ts`
Expected: FAIL——`repo.mergeAttendances is not a function`。

- [ ] **Step 3: 实现 `src/main/repo.ts` 写操作**

`updateIgnored` 整体替换为（合并单元更新组内最后一份）：

```ts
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
```

`deleteAttendance` 整体替换为（整组软删除）：

```ts
  deleteAttendance(seasonId: number, id: number): void {
    this.assertAttendanceInSeason(seasonId, id)
    const row = this.all('SELECT merge_group_id FROM attendance WHERE id = ?', [id])[0]
    const gid = (row.merge_group_id as number | null) ?? null
    // spec §4 考勤合并：删除以合并单元为单位，整组软删除；快照与原始 CSV 留档保留
    if (gid !== null) this.run('UPDATE attendance SET deleted = 1 WHERE merge_group_id = ?', [gid])
    else this.run('UPDATE attendance SET deleted = 1 WHERE id = ?', [id])
  }
```

`deleteAttendance` 方法之后新增两个方法：

```ts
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
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npx vitest run src/main/repo.test.ts`
Expected: PASS（新增 7 个用例 + 原有用例全绿）。

- [ ] **Step 5: 提交**

```bash
git add src/main/repo.ts src/main/repo.test.ts
git commit -m "feat: 考勤合并写操作——连续性校验、组扩展、整组删除、忽略名单落组末份"
```

---

### Task 3: 合并单元查询层折叠 —— 首末快照判定、统计与成员历史按单元计

**Files:**
- Modify: `src/main/repo.ts`
- Test: `src/main/repo.test.ts`

- [ ] **Step 1: 在 `src/main/repo.test.ts` 写失败测试**

文件末尾追加：

```ts
describe('考勤合并：查询折叠', () => {
  // a: 甲 10→20；b: 甲 20→35；c: 甲 35→40；乙全程 100 未动；a 忽略「桃」、c 忽略「蜀」
  async function merged(): Promise<{ repo: Repo; allianceId: number; seasonId: number; a: AttendanceMeta; b: AttendanceMeta; c: AttendanceMeta }> {
    const repo = await freshRepo()
    const al = repo.createAlliance('M')
    const s = repo.createSeason(al.id, 'S1', '2026-11-01T00:00:00')
    const a = repo.createAttendance(s.id, '2026-11-02T08:00:00', '2026-11-02T09:00:00', ['桃'],
      syntheticUpload('2026-11-02T08:00:00', [makeRow('甲', 10, 'F1'), makeRow('乙', 100, 'F1')]),
      syntheticUpload('2026-11-02T09:00:00', [makeRow('甲', 20, 'F1'), makeRow('乙', 100, 'F1')]))
    const b = repo.createAttendance(s.id, '2026-11-02T10:00:00', '2026-11-02T11:00:00', [],
      syntheticUpload('2026-11-02T10:00:00', [makeRow('甲', 20, 'F1'), makeRow('乙', 100, 'F1')]),
      syntheticUpload('2026-11-02T11:00:00', [makeRow('甲', 35, 'F1'), makeRow('乙', 100, 'F1')]))
    const c = repo.createAttendance(s.id, '2026-11-02T12:00:00', '2026-11-02T13:00:00', ['蜀'],
      syntheticUpload('2026-11-02T12:00:00', [makeRow('甲', 35, 'F1'), makeRow('乙', 100, 'F1')]),
      syntheticUpload('2026-11-02T13:00:00', [makeRow('甲', 40, 'F1'), makeRow('乙', 100, 'F1')]))
    repo.mergeAttendances(s.id, [a.id, b.id, c.id])
    return { repo, allianceId: al.id, seasonId: s.id, a, b, c }
  }
  const full = { start: '2026-11-01T00:00:00', end: '2026-11-30T23:59:59' }

  it('合并单元取首末快照比对：甲 10→40 出勤，乙全程未动缺勤', async () => {
    const { repo, a } = await merged()
    const d = repo.getAttendanceDetail(a.id)
    expect(d.meta.mergeGroupId).toBe(a.id)
    expect(d.meta.mergeCount).toBe(3)
    expect(d.meta.startTime).toBe('2026-11-02T08:00:00')
    expect(d.meta.endTime).toBe('2026-11-02T13:00:00')
    const jia = d.results.find(r => r.name === '甲')!
    expect(jia.status).toBe('attended')
    expect(jia.meritBefore).toBe(10)
    expect(jia.meritAfter).toBe(40)
    expect(d.results.find(r => r.name === '乙')!.status).toBe('absent')
  })

  it('有效忽略名单取组内末份', async () => {
    const { repo, a } = await merged()
    expect(repo.getAttendanceDetail(a.id).meta.ignored).toEqual(['蜀'])
  })

  it('raw 读取单份自身结果，不折叠', async () => {
    const { repo, b } = await merged()
    const d = repo.getAttendanceDetail(b.id, true)
    expect(d.meta.mergeCount).toBe(1)
    expect(d.meta.startTime).toBe('2026-11-02T10:00:00')
    expect(d.meta.endTime).toBe('2026-11-02T11:00:00')
    expect(d.meta.ignored).toEqual([])
    expect(d.results.find(r => r.name === '甲')!.delta).toBe(15)
  })

  it('范围统计按合并单元计 1 次，整体区间落入才计入', async () => {
    const { repo, seasonId } = await merged()
    const stats = repo.getRangeStats(seasonId, full)
    expect(stats.attendanceCount).toBe(1)
    const narrowed = repo.getRangeStats(seasonId, { start: '2026-11-02T09:30:00', end: '2026-11-02T12:30:00' })
    expect(narrowed.attendanceCount).toBe(0)
  })

  it('成员历史中合并单元占 1 格，按首末判定并携带份数', async () => {
    const { repo, allianceId, seasonId, a } = await merged()
    const h = repo.getSeasonMemberHistories(seasonId)
    const ms = repo.listMembers(allianceId)
    const jia = ms.find(m => m.name === '甲')!
    const yi = ms.find(m => m.name === '乙')!
    expect(h[jia.id]).toEqual([{ attendanceId: a.id, startTime: '2026-11-02T08:00:00', endTime: '2026-11-02T13:00:00', status: 'attended', mergeCount: 3 }])
    expect(h[yi.id][0].status).toBe('absent')
  })

  it('组扩展后取整体首末', async () => {
    const { repo, seasonId, a, c } = await merged()
    const d = repo.createAttendance(seasonId, '2026-11-02T14:00:00', '2026-11-02T15:00:00', [],
      syntheticUpload('2026-11-02T14:00:00', [makeRow('甲', 40, 'F1')]),
      syntheticUpload('2026-11-02T15:00:00', [makeRow('甲', 50, 'F1')]))
    repo.mergeAttendances(seasonId, [c.id, d.id])
    const det = repo.getAttendanceDetail(a.id)
    expect(det.meta.mergeCount).toBe(4)
    expect(det.results.find(r => r.name === '甲')!.delta).toBe(40)
  })

  it('解除合并后各份恢复独立统计', async () => {
    const { repo, seasonId, a } = await merged()
    expect(repo.getRangeStats(seasonId, full).attendanceCount).toBe(1)
    repo.unmergeAttendance(seasonId, a.id)
    expect(repo.getRangeStats(seasonId, full).attendanceCount).toBe(3)
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/main/repo.test.ts`
Expected: FAIL——合并单元 detail 仍是单份结果（`mergeCount` 为 1、delta 为 10 等）。

- [ ] **Step 3: 实现 `src/main/repo.ts` 折叠**

`getRangeStats` 方法之前新增私有方法 `foldUnits`：

```ts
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
```

`getAttendanceDetail` 整体替换为：

```ts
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
```

`getSeasonMemberHistories` 的遍历行改为：

```ts
    for (const meta of this.foldUnits(this.listAttendances(seasonId))) {
```

`getRangeStats` 的首行改为：

```ts
    const atts = this.foldUnits(this.listAttendances(seasonId)).filter(a => inRange(a, range))
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npx vitest run src/main/repo.test.ts`
Expected: PASS（新增 7 个用例 + 原有用例全绿）。

- [ ] **Step 5: 类型检查与提交**

Run: `npm run typecheck`
Expected: 无错误。

```bash
git add src/main/repo.ts src/main/repo.test.ts
git commit -m "feat: 合并单元查询层折叠——首末快照判定，统计与成员历史按单元计"
```

---

### Task 4: IPC 与 preload 接线

**Files:**
- Modify: `src/main/ipc.ts`
- Modify: `src/preload/index.ts`

- [ ] **Step 1: `src/main/ipc.ts` handlers 接线**

`getAttendanceDetail` 一行改为：

```ts
    getAttendanceDetail: (id, raw) => repo.getAttendanceDetail(id, raw === true),
```

`deleteAttendance` 一行之后增加（合并/解除仅最新赛季可操作，归档 guard）：

```ts
    mergeAttendances: (seasonId, ids) => { guard(seasonId); repo.mergeAttendances(seasonId, ids) },
    unmergeAttendance: (seasonId, id) => { guard(seasonId); repo.unmergeAttendance(seasonId, id) },
```

- [ ] **Step 2: `src/preload/index.ts` METHODS 数组**

第三行改为：

```ts
  'previewAttendance', 'createAttendance', 'listAttendances', 'getAttendanceDetail',
  'updateIgnored', 'deleteAttendance', 'mergeAttendances', 'unmergeAttendance', 'getLastIgnored',
```

- [ ] **Step 3: 类型检查**

Run: `npm run typecheck`
Expected: 无错误。

- [ ] **Step 4: 提交**

```bash
git add src/main/ipc.ts src/preload/index.ts
git commit -m "feat: 考勤合并 IPC 接口接线"
```

---

### Task 5: 统计页合并交互与结果页只读模式

**Files:**
- Modify: `src/renderer/src/pages/stats-page.tsx`
- Modify: `src/renderer/src/pages/result-page.tsx`
- Modify: `src/renderer/src/App.tsx`

- [ ] **Step 1: `src/renderer/src/pages/stats-page.tsx` 导入与 Props**

导入行替换为：

```tsx
import { IconClock, IconDownload, IconFile, IconHistogram, IconPlus, IconSearch, IconUserGroup } from '@douyinfe/semi-icons'
import { Button, DatePicker, Modal, Radio, RadioGroup, Select, Space, Table, Tag, Toast } from '@douyinfe/semi-ui'
```

Props 中 `onView` 改为（raw=true 表示原单份只读查看）：

```tsx
  onView: (attendanceId: number, raw?: boolean) => void
```

组件定义之前新增：

```tsx
interface HistoryRow extends AttendanceMeta {
  key: string
  isChild?: boolean
  children?: HistoryRow[]
}

// spec §4 考勤合并：合并单元折叠为一行（区间取首末、忽略名单取末份），原单份作为子行仅展示
function buildHistoryRows(list: AttendanceMeta[]): HistoryRow[] {
  const groups = new Map<number, AttendanceMeta[]>()
  for (const m of list) {
    if (m.mergeGroupId === null) continue
    const arr = groups.get(m.mergeGroupId) ?? []
    arr.push(m)
    groups.set(m.mergeGroupId, arr)
  }
  const rows: HistoryRow[] = []
  const emitted = new Set<number>()
  for (const m of list) {
    if (m.mergeGroupId === null) {
      rows.push({ ...m, key: `a-${m.id}` })
      continue
    }
    if (emitted.has(m.mergeGroupId)) continue
    emitted.add(m.mergeGroupId)
    const g = groups.get(m.mergeGroupId)!
    const last = g[g.length - 1]
    rows.push({
      ...g[0], key: `u-${m.mergeGroupId}`, id: m.mergeGroupId,
      endTime: last.endTime, ignored: last.ignored, mergeCount: g.length,
      children: g.map(x => ({ ...x, key: `a-${x.id}`, isChild: true }))
    })
  }
  return rows
}
```

- [ ] **Step 2: 组件状态与操作函数**

`const [history, setHistory] = useState<AttendanceMeta[]>([])` 之后增加：

```tsx
  const [selected, setSelected] = useState<string[]>([])
```

`reload` 中 `setHistory(hs)` 之后增加 `setSelected([])`。

`remove` 整体替换为（按合并单元删除）：

```tsx
  const remove = (row: HistoryRow): void => {
    Modal.confirm({
      title: '删除考勤',
      content: row.mergeCount > 1
        ? `删除整个合并考勤？组内 ${row.mergeCount} 份考勤将一并删除，相关统计自动回滚。确定删除？`
        : '删除后相关统计自动回滚，成员档案保留。确定删除？',
      onOk: async () => {
        try {
          await api.deleteAttendance(seasonId, row.id)
          await reload()
          if (stats) await query()
        } catch (e) {
          Toast.error((e as Error).message)
        }
      }
    })
  }

  const mergeSelected = (): void => {
    if (selected.length < 2) { Toast.warning('请选择至少两份考勤'); return }
    const ids = selected.map(k => Number(k.slice(2)))
    Modal.confirm({
      title: '合并考勤',
      content: `将选中的 ${selected.length} 项合并为一次考勤统计？合并后按首末两份快照比对判定出勤，原各份仅展示、不计入统计。`,
      onOk: async () => {
        try {
          await api.mergeAttendances(seasonId, ids)
          await reload()
          if (stats) await query()
        } catch (e) {
          Toast.error((e as Error).message)
        }
      }
    })
  }

  const unmerge = (row: HistoryRow): void => {
    Modal.confirm({
      title: '解除合并',
      content: `解除后组内 ${row.mergeCount} 份考勤将恢复各自独立计入统计。确认解除？`,
      onOk: async () => {
        try {
          await api.unmergeAttendance(seasonId, row.id)
          await reload()
          if (stats) await query()
        } catch (e) {
          Toast.error((e as Error).message)
        }
      }
    })
  }
```

- [ ] **Step 3: 替换「考勤历史」Panel 块**

将文件中现有的 `<Panel delay={stats ? 180 : 60}> ... 考勤历史 ... </Panel>` 整块替换为：

```tsx
      <Panel delay={stats ? 180 : 60}>
        <PanelTitle icon={<IconClock />} tint="amber" extra={
          isLatest
            ? <Button size="small" icon={<IconPlus />} disabled={selected.length < 2} onClick={mergeSelected}>合并考勤</Button>
            : undefined
        }>考勤历史</PanelTitle>
        <Table rowKey="key" pagination={false} dataSource={buildHistoryRows(history)}
          rowSelection={isLatest ? {
            selectedRowKeys: selected,
            onChange: keys => setSelected((keys ?? []).map(String)),
            getCheckboxProps: (r?: HistoryRow) => ({ disabled: r?.isChild === true })
          } : undefined}
          columns={[
            { title: '开始', dataIndex: 'startTime', render: (v: string) => formatDisplay(v) },
            { title: '结束', dataIndex: 'endTime', render: (v: string) => formatDisplay(v) },
            { title: '忽略门阀', dataIndex: 'ignored', render: (v: string[]) => v.join('、') || '无' },
            {
              title: '合并',
              render: (_: unknown, r: HistoryRow) => r.isChild
                ? <Tag color="grey">已合并·仅展示</Tag>
                : r.mergeCount > 1 ? <Tag color="blue">合并 {r.mergeCount} 份</Tag> : null
            },
            { title: '操作', render: (_: unknown, r: HistoryRow) => (
              <Space>
                <Button size="small" onClick={() => onView(r.id, r.isChild === true)}>查看</Button>
                {isLatest && !r.isChild && r.mergeGroupId !== null && <Button size="small" onClick={() => unmerge(r)}>解除合并</Button>}
                {isLatest && !r.isChild && <Button size="small" type="danger" onClick={() => remove(r)}>删除</Button>}
              </Space>
            ) }
          ]} />
      </Panel>
```

- [ ] **Step 4: `src/renderer/src/pages/result-page.tsx` 只读 raw 模式**

Props 改为：

```tsx
interface Props { attendanceId: number; seasonId: number; isLatest: boolean; allianceName: string; raw: boolean }
```

组件签名改为：

```tsx
export default function ResultPage({ attendanceId, seasonId, isLatest, allianceName, raw }: Props): JSX.Element {
```

加载 effect 改为：

```tsx
  useEffect(() => {
    api.getAttendanceDetail(attendanceId, raw)
      .then(d => { setDetail(d); setIgnored(d.meta.ignored) })
      .catch(e => Toast.error((e as Error).message))
  }, [attendanceId, raw])
```

`subtitle` 改为（合并单元注明份数）：

```tsx
  const subtitle = detail.meta.mergeCount > 1
    ? `${formatDisplay(detail.meta.startTime)} ~ ${formatDisplay(detail.meta.endTime)}（合并 ${detail.meta.mergeCount} 份考勤）`
    : `${formatDisplay(detail.meta.startTime)} ~ ${formatDisplay(detail.meta.endTime)}`
```

`toggle` 改为（raw 下不可调）：

```tsx
  const toggle = async (list: string[]): Promise<void> => {
    const prev = ignored
    setIgnored(list)
    if (isLatest && !raw) {
      try {
        await api.updateIgnored(seasonId, attendanceId, list)
      } catch (e) {
        setIgnored(prev)
        Toast.error((e as Error).message)
      }
    }
  }
```

结果页工具栏中 `CheckboxGroup` 的 `disabled` 改为 `disabled={!isLatest || raw}`；两个导出按钮包在 `{!raw && (<> ... </>)}` 中：

```tsx
          <CheckboxGroup direction="horizontal" value={ignored} onChange={v => toggle(v as string[])} options={allFactions} disabled={!isLatest || raw} />
          <span style={{ flex: 1 }} />
          {!raw && (
            <>
              <Button theme="solid" type="primary" icon={<IconDownload />} onClick={exportPng}>生成 PNG 长图</Button>
              <Button theme="solid" icon={<IconFile />} onClick={exportExcel}>生成 Excel</Button>
            </>
          )}
```

- [ ] **Step 5: `src/renderer/src/App.tsx` 接线 raw 状态**

`const [resultFrom, setResultFrom] = useState<'upload' | 'stats'>('upload')` 之后增加：

```tsx
  const [viewRaw, setViewRaw] = useState(false)
```

UploadPage 的 `onCreated` 改为：

```tsx
            onCreated={id => { setAttendanceId(id); setViewRaw(false); setResultFrom('upload'); setPage('result') }} />
```

ResultPage 调用改为：

```tsx
          <ResultPage attendanceId={attendanceId} seasonId={state.seasonId} isLatest={season?.isLatest ?? false} allianceName={allianceName} raw={viewRaw} />
```

StatsPage 的 `onView` 改为：

```tsx
              active={page === 'stats'} onView={(id, raw) => { setAttendanceId(id); setViewRaw(raw === true); setResultFrom('stats'); setPage('result') }} />
```

- [ ] **Step 6: 类型检查与提交**

Run: `npm run typecheck`
Expected: 无错误（若 Semi `rowSelection`/`getCheckboxProps` 报类型不匹配，将参数类型改为 `(r?: HistoryRow)` 或 `any` 的最小可用签名，语义不变）。

```bash
git add src/renderer/src/pages/stats-page.tsx src/renderer/src/pages/result-page.tsx src/renderer/src/App.tsx
git commit -m "feat: 考勤历史多选合并与解除合并——合并行折叠子行，原单份只读查看"
```

---

### Task 6: 成员出勤历史标注合并份数

**Files:**
- Modify: `src/renderer/src/components/member-history-sheet.tsx`
- （`member-history.test.ts` 的 `mergeCount` 已在 Task 1 补齐）

- [ ] **Step 1: `member-history-sheet.tsx` 浮窗补充合并信息**

Tooltip 的 `content` 改为：

```tsx
                  <Tooltip key={e.attendanceId} content={
                    <div>
                      <div>{HISTORY_STATUS_LABEL[e.status]}</div>
                      <div>{formatDisplay(e.startTime)} → {formatDisplay(e.endTime)}</div>
                      {e.mergeCount > 1 && <div>含 {e.mergeCount} 份考勤</div>}
                    </div>
                  }>
```

- [ ] **Step 2: 运行测试与类型检查**

Run: `npx vitest run src/renderer/src/components/member-history.test.ts && npm run typecheck`
Expected: PASS；无类型错误。

- [ ] **Step 3: 提交**

```bash
git add src/renderer/src/components/member-history-sheet.tsx
git commit -m "feat: 成员出勤历史合并单元占一格并标注份数"
```

---

### Task 7: 全量验证与收尾

**Files:** 无新增（只验证与文档核对）

- [ ] **Step 1: 全量测试**

Run: `npm test`
Expected: 全部 PASS。

- [ ] **Step 2: 启动 dev 由用户手测**

Run: `npm run dev`（后台启动，timeout 设为 7200000，tail 日志确认启动成功；若之前有 dev 在跑先停掉，避免旧实例热更新不完整）

请用户按以下路径验证（spec §4 考勤合并）：
1. 统计页考勤历史出现「合并考勤」按钮；勾选 <2 项时为禁用
2. 勾选两份相邻考勤 → 合并 → 出现合并行（标注「合并 N 份」），子行标注「已合并·仅展示」，勾选框只有合并行可选
3. 勾选间隔的考勤（如第 1、3 份）→ 点合并 → 报「只能合并连续的考勤，中间不能间隔其他考勤」
4. 点合并行「查看」→ 结果按首末快照比对，区间为首末跨度；最新赛季可调忽略门阀；调整后回到列表忽略门阀列跟随
5. 点子行「查看」→ 单次自身结果，只读（忽略门阀不可调、无导出按钮）
6. 合并行「解除合并」→ 二次确认 → 拆回独立考勤，统计次数恢复
7. 合并行「删除」→ 提示整组删除 → 组内各份消失
8. 成员页出勤历史：合并单元 1 格，悬停显示合并区间与「含 N 份考勤」
9. 统计页范围查询：合并单元计 1 次；PNG/Excel 导出正常，Excel 考勤明细为合并口径
10. 管理页考勤次数：合并单元计 1 次
11. 归档赛季：考勤历史可见合并行与子行，无合并/解除/删除按钮
12. 手测通过后再合回 develop（功能分支保留至手测通过）

Expected: 以上全部符合；控制台无报错。

- [ ] **Step 3: 文档核对**

对照 spec §4「考勤合并」10 条逐条核对实现，`docs/data-model.md` attendance 表与派生数据「合并单元」核对；发现漂移先行修复再结束。

- [ ] **Step 4: 收尾确认**

与用户确认手测结果；无问题则本次功能完成。提交信息逐条对照代码实际行为。
