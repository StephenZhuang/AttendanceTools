# 管理页（同盟/赛季改名与删除） Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 新增「管理」导航页：同盟区块与赛季区块，支持改名（同盟重名报错）与输入名称强确认的删除（硬删除级联，删同盟含成员档案，删赛季保留成员档案），并处理删除后的选中回退。

**Architecture:** 主进程 `Repo` 增加改名/删除方法（删除走既有 `batch` 事务，按外键依赖顺序级联清理）；`listAlliances` / `listSeasons` 用子查询补充计数供列表展示与删除概况；渲染进程新增 `manage-page.tsx`，App 挂导航并通过 `use-app-state` 的 `refreshAlliances` / `refreshSeasons({ selectLatest: false })` 完成状态回退。

**Tech Stack:** Electron + React + TS、Semi Design、sql.js、vitest。

**事实源：** spec `docs/superpowers/specs/2026-11-27-attendance-tool-design.md` §3「管理页」（已确认，commit `055848f`）；`docs/data-model.md`「删除语义」。

---

### Task 1: 数据层 —— 类型、Repo 查询/改名/级联删除、IPC 接线

**Files:**
- Modify: `src/shared/types.ts`
- Modify: `src/main/repo.ts`
- Modify: `src/main/ipc.ts`
- Modify: `src/preload/index.ts`
- Test: `src/main/repo.test.ts`

- [ ] **Step 1: 在 `src/main/repo.test.ts` 写失败测试**

类型导入行改为（增加 `Season`）：

```ts
import type { MemberRow, Season, UploadInput } from '../shared/types'
```

文件末尾追加：

```ts
describe('管理操作：改名与删除', () => {
  async function seeded(): Promise<{ repo: Repo; allianceId: number; s1: Season; s2: Season }> {
    const repo = await freshRepo()
    const a = repo.createAlliance('manage-a')
    const s1 = repo.createSeason(a.id, 'S1', '2026-01-01T00:00:00')
    const s2 = repo.createSeason(a.id, 'S2', '2026-06-01T00:00:00')
    return { repo, allianceId: a.id, s1, s2 }
  }

  it('同盟改名；重名报错', async () => {
    const repo = await freshRepo()
    const a = repo.createAlliance('A')
    repo.createAlliance('B')
    repo.renameAlliance(a.id, 'A2')
    expect(repo.listAlliances().map(x => x.name)).toEqual(['A2', 'B'])
    expect(() => repo.renameAlliance(a.id, 'B')).toThrow('同盟名已存在')
  })

  it('赛季改名即时生效', async () => {
    const { repo, allianceId, s1 } = await seeded()
    repo.renameSeason(s1.id, 'S1-改')
    expect(repo.listSeasons(allianceId).find(s => s.id === s1.id)!.name).toBe('S1-改')
  })

  it('列表携带赛季数/成员数/考勤次数，软删考勤不计入', async () => {
    const { repo, allianceId, s1, s2 } = await seeded()
    const att = repo.createAttendance(s1.id, '2026-01-02T08:00:00', '2026-01-02T20:00:00', [],
      syntheticUpload('2026-01-02T08:00:00', [makeRow('甲', 10, 'F1')]),
      syntheticUpload('2026-01-02T20:00:00', [makeRow('甲', 20, 'F1')]))
    repo.createAttendance(s1.id, '2026-01-03T08:00:00', '2026-01-03T20:00:00', [],
      syntheticUpload('2026-01-03T08:00:00', [makeRow('甲', 20, 'F1')]),
      syntheticUpload('2026-01-03T20:00:00', [makeRow('甲', 30, 'F1')]))
    repo.deleteAttendance(s1.id, att.id)
    const all = repo.listAlliances().find(x => x.id === allianceId)!
    expect(all.seasonCount).toBe(2)
    expect(all.memberCount).toBe(1)
    expect(all.attendanceCount).toBe(1)
    const list = repo.listSeasons(allianceId)
    expect(list.find(s => s.id === s1.id)!.attendanceCount).toBe(1)
    expect(list.find(s => s.id === s2.id)!.attendanceCount).toBe(0)
  })

  it('删除赛季级联清理考勤/快照/节点，成员档案保留，最新回退', async () => {
    const { repo, allianceId, s1, s2 } = await seeded()
    repo.saveNode(s1.id, null, '中期结算', '2026-03-01T00:00:00')
    repo.createAttendance(s1.id, '2026-01-02T08:00:00', '2026-01-02T20:00:00', [],
      syntheticUpload('2026-01-02T08:00:00', [makeRow('甲', 10, 'F1')]),
      syntheticUpload('2026-01-02T20:00:00', [makeRow('甲', 20, 'F1')]))
    const m = repo.listMembers(allianceId).find(x => x.name === '甲')!
    expect(repo.getMemberSnapshots(m.id).length).toBe(2)
    repo.deleteSeason(s2.id)
    expect(repo.listSeasons(allianceId).map(s => s.id)).toEqual([s1.id])
    expect(repo.isLatestSeason(s1.id)).toBe(true)
    repo.deleteSeason(s1.id)
    expect(repo.listAttendances(s1.id)).toEqual([])
    expect(repo.listNodes(s1.id)).toEqual([])
    expect(repo.getMemberSnapshots(m.id)).toEqual([])
    expect(repo.listMembers(allianceId).map(x => x.name)).toEqual(['甲'])
  })

  it('删除同盟级联清空全部数据（含合并链）', async () => {
    const repo = await freshRepo()
    const a = repo.createAlliance('甲盟')
    const b = repo.createAlliance('乙盟')
    const s = repo.createSeason(a.id, 'S1', '2026-01-01T00:00:00')
    repo.createSeason(b.id, 'T1', '2026-01-01T00:00:00')
    repo.createAttendance(s.id, '2026-01-02T08:00:00', '2026-01-02T20:00:00', [],
      syntheticUpload('2026-01-02T08:00:00', [makeRow('旧名', 10, 'F1'), makeRow('目标', 10, 'F1')]),
      syntheticUpload('2026-01-02T20:00:00', [makeRow('旧名', 20, 'F1'), makeRow('目标', 20, 'F1')]))
    const ms = repo.listMembers(a.id)
    repo.mergeMembers(ms.find(m => m.name === '旧名')!.id, ms.find(m => m.name === '目标')!.id)
    repo.deleteAlliance(a.id)
    expect(repo.listAlliances().map(x => x.name)).toEqual(['乙盟'])
    expect(repo.listSeasons(a.id)).toEqual([])
    expect(repo.listMembers(a.id)).toEqual([])
    expect(repo.listSeasons(b.id).length).toBe(1)
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/main/repo.test.ts`
Expected: FAIL——`repo.renameAlliance is not a function`（或同名报错）。

- [ ] **Step 3: 在 `src/shared/types.ts` 扩展类型与 Api**

`Alliance` / `Season` 两行改为：

```ts
export interface Alliance { id: number; name: string; seasonCount: number; memberCount: number; attendanceCount: number }
export interface Season { id: number; allianceId: number; name: string; startTime: string; isLatest: boolean; attendanceCount: number }
```

`Api` 接口中 `createAlliance` 一行之后增加：

```ts
  renameAlliance(id: number, name: string): void
  deleteAlliance(id: number): void
```

`createSeason` 一行之后增加：

```ts
  renameSeason(seasonId: number, name: string): void
  deleteSeason(seasonId: number): void
```

- [ ] **Step 4: 实现 `src/main/repo.ts` 数据层**

`createAlliance` 整体替换为：

```ts
  createAlliance(name: string): Alliance {
    this.run('INSERT INTO alliance (name, created_at) VALUES (?, ?)', [name, this.now()])
    return { id: this.lastId(), name, seasonCount: 0, memberCount: 0, attendanceCount: 0 }
  }

  listAlliances(): Alliance[] {
    return this.all(`SELECT a.id, a.name,
      (SELECT COUNT(*) FROM season WHERE alliance_id = a.id) AS season_count,
      (SELECT COUNT(*) FROM member WHERE alliance_id = a.id AND status != 'merged') AS member_count,
      (SELECT COUNT(*) FROM attendance t JOIN season s ON t.season_id = s.id WHERE s.alliance_id = a.id AND t.deleted = 0) AS attendance_count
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
```

`createSeason` 整体替换为（返回值补计数）：

```ts
  createSeason(allianceId: number, name: string, startTime: string): Season {
    this.run('INSERT INTO season (alliance_id, name, start_time, created_at) VALUES (?, ?, ?, ?)', [allianceId, name, startTime, this.now()])
    return { id: this.lastId(), allianceId, name, startTime, isLatest: true, attendanceCount: 0 }
  }
```

`listSeasons` 整体替换为：

```ts
  listSeasons(allianceId: number): Season[] {
    const rows = this.all(`SELECT s.id, s.alliance_id, s.name, s.start_time,
      (SELECT COUNT(*) FROM attendance WHERE season_id = s.id AND deleted = 0) AS attendance_count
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
```

- [ ] **Step 5: 运行测试确认通过**

Run: `npx vitest run src/main/repo.test.ts`
Expected: PASS（原有用例 + 5 个新用例全绿）。

- [ ] **Step 6: IPC 与 preload 接线**

`src/main/ipc.ts` 的 `handlers` 对象中，`createAlliance` 一行之后增加（管理操作不加归档 guard，spec §3 明确豁免）：

```ts
    renameAlliance: (id, name) => repo.renameAlliance(id, name),
    deleteAlliance: id => repo.deleteAlliance(id),
```

`createSeason` 一行之后增加：

```ts
    renameSeason: (seasonId, name) => repo.renameSeason(seasonId, name),
    deleteSeason: seasonId => repo.deleteSeason(seasonId),
```

`src/preload/index.ts` 的 `METHODS` 数组前两行改为：

```ts
  'listAlliances', 'createAlliance', 'renameAlliance', 'deleteAlliance', 'getSetting', 'setSetting',
  'listSeasons', 'createSeason', 'renameSeason', 'deleteSeason', 'listNodes', 'saveNode', 'deleteNode',
```

- [ ] **Step 7: 类型检查**

Run: `npm run typecheck`
Expected: 无错误。若报 `Alliance`/`Season` 字面量缺字段，检查 repo.ts 两处返回字面量已按上文补齐；其余构造点不存在（全局仅 repo 构造这两个类型）。

- [ ] **Step 8: 提交**

```bash
git add src/shared/types.ts src/main/repo.ts src/main/repo.test.ts src/main/ipc.ts src/preload/index.ts
git commit -m "feat: 管理操作数据层——同盟/赛季改名与级联删除接口"
```

---

### Task 2: 状态层 —— 同盟/赛季列表刷新与选中回退

**Files:**
- Modify: `src/renderer/src/hooks/use-app-state.ts`

- [ ] **Step 1: 扩展 hook 返回类型**

`useAppState` 返回类型注解中：

`refreshSeasons` 一行改为：

```ts
  refreshSeasons: (opts?: { selectLatest?: boolean }) => Promise<void>
```

`createAlliance` 一行之后增加：

```ts
  refreshAlliances: () => Promise<void>
```

- [ ] **Step 2: 替换 `refreshSeasons` 实现**

```ts
  const refreshSeasons = useCallback(async (opts?: { selectLatest?: boolean }) => {
    if (allianceId === null) return
    try {
      const list = await api.listSeasons(allianceId)
      setSeasons(list)
      if (opts?.selectLatest === false) {
        // spec §3 管理页：保留当前选中；被删时回退剩余最新
        setSeasonId(cur => (cur !== null && list.some(s => s.id === cur)) ? cur : (list.length ? list[list.length - 1].id : null))
      } else {
        setSeasonId(list.length ? list[list.length - 1].id : null)
      }
    } catch (e) {
      Toast.error((e as Error).message)
    }
  }, [allianceId])
```

- [ ] **Step 3: 新增 `refreshAlliances` 实现**

`refreshSeasons` 之后增加：

```ts
  // spec §3 管理页：改名后刷新列表保持选中；删除当前同盟后切到剩余第一个，无剩余回到创建引导
  const refreshAlliances = useCallback(async () => {
    try {
      const list = await api.listAlliances()
      setAlliances(list)
      if (allianceId !== null && list.some(a => a.id === allianceId)) return
      if (list.length) {
        await selectAlliance(list[0].id)
      } else {
        setAllianceId(null)
        setSeasons([])
        setSeasonId(null)
      }
    } catch (e) {
      Toast.error((e as Error).message)
    }
  }, [allianceId, selectAlliance])
```

- [ ] **Step 4: 更新 return 语句**

```ts
  return { ready, alliances, allianceId, seasons, seasonId, selectAlliance, selectSeason: setSeasonId, createAlliance, refreshSeasons, refreshAlliances }
```

- [ ] **Step 5: 类型检查**

Run: `npm run typecheck`
Expected: 无错误（App.tsx 现有 `state.refreshSeasons()` 调用走默认分支，行为不变）。

- [ ] **Step 6: 提交**

```bash
git add src/renderer/src/hooks/use-app-state.ts
git commit -m "feat: 应用状态支持同盟列表刷新与删后选中回退"
```

---

### Task 3: 管理页 UI 与 App 导航接线

**Files:**
- Create: `src/renderer/src/pages/manage-page.tsx`
- Modify: `src/renderer/src/App.tsx`

- [ ] **Step 1: 创建 `src/renderer/src/pages/manage-page.tsx`**

```tsx
import { IconCalendar, IconUserGroup } from '@douyinfe/semi-icons'
import { Button, Input, Modal, Space, Table, Tag, Toast } from '@douyinfe/semi-ui'
import { useState } from 'react'
import { formatDisplay } from '../../../core/csv'
import type { Alliance, Season } from '../../../shared/types'
import { api } from '../api'
import { Panel, PanelTitle } from '../components/ui'

interface Props {
  alliances: Alliance[]
  allianceId: number
  seasons: Season[]
  seasonId: number | null
  onAlliancesChanged: () => Promise<void>
  onSeasonsChanged: () => Promise<void>
  onDeleted: () => void
}

type RenameTarget = { type: 'alliance' | 'season'; id: number; name: string }
type DeleteTarget =
  | { type: 'alliance'; id: number; name: string; seasons: number; attendances: number; members: number }
  | { type: 'season'; id: number; name: string; attendances: number }

export default function ManagePage({ alliances, allianceId, seasons, seasonId, onAlliancesChanged, onSeasonsChanged, onDeleted }: Props): JSX.Element {
  const [renaming, setRenaming] = useState<RenameTarget | null>(null)
  const [renameInput, setRenameInput] = useState('')
  const [deleting, setDeleting] = useState<DeleteTarget | null>(null)
  const [confirmInput, setConfirmInput] = useState('')

  const openRename = (target: RenameTarget): void => {
    setRenaming(target)
    setRenameInput(target.name)
  }

  const submitRename = async (): Promise<void> => {
    if (renaming === null) return
    const name = renameInput.trim()
    if (!name) { Toast.warning('请输入名称'); return }
    try {
      if (renaming.type === 'alliance') {
        await api.renameAlliance(renaming.id, name)
        await onAlliancesChanged()
      } else {
        await api.renameSeason(renaming.id, name)
        await onSeasonsChanged()
      }
      Toast.success('已改名')
      setRenaming(null)
    } catch (e) {
      Toast.error((e as Error).message)
    }
  }

  const submitDelete = async (): Promise<void> => {
    if (deleting === null) return
    if (confirmInput.trim() !== deleting.name) { Toast.warning('输入的名称不一致'); return }
    try {
      if (deleting.type === 'alliance') {
        await api.deleteAlliance(deleting.id)
        await onAlliancesChanged()
      } else {
        await api.deleteSeason(deleting.id)
        await onSeasonsChanged()
      }
      Toast.success('已删除')
      setDeleting(null)
      onDeleted()
    } catch (e) {
      Toast.error((e as Error).message)
    }
  }

  const deleteSummary = deleting === null ? ''
    : deleting.type === 'alliance'
      ? `将删除「${deleting.name}」及其 ${deleting.seasons} 个赛季、${deleting.attendances} 次考勤记录、${deleting.members} 名成员档案，不可恢复。输入同盟名确认：`
      : `将删除「${deleting.name}」及其 ${deleting.attendances} 次考勤记录（含已删除的留档），不可恢复。输入赛季名确认：`

  return (
    <Space vertical align="start" spacing="loose" style={{ width: '100%' }}>
      <Panel>
        <PanelTitle icon={<IconUserGroup />} tint="green">同盟管理</PanelTitle>
        <Table rowKey="id" pagination={false} dataSource={alliances}
          columns={[
            {
              title: '同盟', dataIndex: 'name',
              render: (v: string, a: Alliance) => (
                <Space>{v}{a.id === allianceId && <Tag color="blue">当前</Tag>}</Space>
              )
            },
            { title: '赛季数', dataIndex: 'seasonCount' },
            { title: '成员数', dataIndex: 'memberCount' },
            {
              title: '操作',
              render: (_: unknown, a: Alliance) => (
                <Space>
                  <Button size="small" onClick={() => openRename({ type: 'alliance', id: a.id, name: a.name })}>改名</Button>
                  <Button size="small" type="danger" onClick={() => {
                    setConfirmInput('')
                    setDeleting({ type: 'alliance', id: a.id, name: a.name, seasons: a.seasonCount, attendances: a.attendanceCount, members: a.memberCount })
                  }}>删除</Button>
                </Space>
              )
            }
          ]} />
      </Panel>
      <Panel delay={60}>
        <PanelTitle icon={<IconCalendar />} tint="violet">赛季管理</PanelTitle>
        <Table rowKey="id" pagination={false} dataSource={seasons}
          columns={[
            {
              title: '赛季', dataIndex: 'name',
              render: (v: string, s: Season) => (
                <Space>{v}{s.id === seasonId && <Tag color="blue">当前</Tag>}</Space>
              )
            },
            { title: '开始时间', dataIndex: 'startTime', render: (v: string) => formatDisplay(v) },
            {
              title: '状态', dataIndex: 'isLatest',
              render: (v: boolean) => v ? <Tag color="green">最新</Tag> : <Tag color="grey">归档</Tag>
            },
            { title: '考勤次数', dataIndex: 'attendanceCount' },
            {
              title: '操作',
              render: (_: unknown, s: Season) => (
                <Space>
                  <Button size="small" onClick={() => openRename({ type: 'season', id: s.id, name: s.name })}>改名</Button>
                  <Button size="small" type="danger" onClick={() => {
                    setConfirmInput('')
                    setDeleting({ type: 'season', id: s.id, name: s.name, attendances: s.attendanceCount })
                  }}>删除</Button>
                </Space>
              )
            }
          ]} />
      </Panel>
      <Modal title={renaming?.type === 'alliance' ? '同盟改名' : '赛季改名'} visible={renaming !== null} okText="保存"
        maskClosable={false} onOk={() => { void submitRename() }} onCancel={() => setRenaming(null)}>
        <Input value={renameInput} onChange={setRenameInput} style={{ width: '100%' }} />
      </Modal>
      <Modal title={deleting?.type === 'alliance' ? '删除同盟' : '删除赛季'} visible={deleting !== null} okText="删除" okType="danger"
        maskClosable={false} onOk={() => { void submitDelete() }} onCancel={() => setDeleting(null)}>
        <Space vertical align="start" style={{ width: '100%' }}>
          <span>{deleteSummary}</span>
          <Input value={confirmInput} onChange={setConfirmInput} style={{ width: '100%' }} />
        </Space>
      </Modal>
    </Space>
  )
}
```

- [ ] **Step 2: `src/renderer/src/App.tsx` 挂导航与页面**

图标导入行追加 `IconSetting`：

```tsx
import { IconCalendar, IconCalendarClock, IconClose, IconHistogram, IconSave, IconSetting, IconUpload, IconUserGroup } from '@douyinfe/semi-icons'
```

页面导入区追加：

```tsx
import ManagePage from './pages/manage-page'
```

`PageKey` 改为：

```tsx
type PageKey = 'upload' | 'result' | 'stats' | 'members' | 'season' | 'manage'
```

`Nav` 的 `items` 数组在「赛季」项之后追加：

```tsx
            { itemKey: 'manage', text: '管理', icon: <IconSetting /> }
```

`Layout.Content` 内 `page === 'season'` 块之后追加：

```tsx
        {page === 'manage' && state.allianceId !== null && (
          <ManagePage alliances={state.alliances} allianceId={state.allianceId}
            seasons={state.seasons} seasonId={state.seasonId}
            onAlliancesChanged={state.refreshAlliances}
            onSeasonsChanged={() => state.refreshSeasons({ selectLatest: false })}
            onDeleted={() => { setAttendanceId(null); setPage(p => p === 'result' ? 'upload' : p) }} />
        )}
```

- [ ] **Step 3: 类型检查**

Run: `npm run typecheck`
Expected: 无错误。

- [ ] **Step 4: 提交**

```bash
git add src/renderer/src/pages/manage-page.tsx src/renderer/src/App.tsx
git commit -m "feat: 新增管理页——同盟/赛季改名与输入名称确认删除"
```

> 执行备注（评审追加，已落地于 `d4baf94`）：赛季删除分支同时 `await onAlliancesChanged()` 刷新同盟表的赛季数与考勤次数；管理页挂载时刷新同盟/赛季两份列表（上传考勤、统计页删考勤、成员合并、建赛季等流程不顺带刷新这两份数据，避免删除确认弹窗里的计数过期）；改名/删除两个 Modal 增加 `busy` 防护（`confirmLoading` + OK 按钮 disabled），防止重复提交破坏性操作。

---

### Task 4: 全量验证与收尾

**Files:** 无新增（只验证与文档核对）

- [ ] **Step 1: 全量测试**

Run: `npm test`
Expected: 全部 PASS（含管理操作 5 个新用例）。

- [ ] **Step 2: 启动 dev 由用户手测**

Run: `npm run dev`（后台启动，timeout 设为 7200000，tail 日志确认启动成功；若之前有 dev 在跑先停掉，避免旧实例热更新不完整）

请用户按以下路径验证：
1. 导航出现「管理」页；同盟表格列出全部同盟，当前同盟带「当前」标签，赛季数/成员数正确
2. 赛季表格列出当前同盟全部赛季：开始时间、最新/归档标签、考勤次数、当前选中带「当前」标签
3. 改同盟名 → 顶栏切换器立即跟随；改成已存在的同盟名 → 报「同盟名已存在」，弹窗不关闭
4. 改赛季名 → 顶栏下拉与统计页标题立即跟随
5. 删除弹窗：输入错误名称无法删除并提示；输入正确名称删除成功
6. 删归档赛季：数据消失，当前选中不变；删当前赛季：自动选中剩余最新
7. 删当前同盟：自动切到剩余第一个同盟；删完所有同盟：回到「创建你的同盟」引导页
8. 手测通过后按用户指示合回 develop（功能分支保留至手测通过）

Expected: 以上全部符合；控制台无报错。

- [ ] **Step 3: 文档核对**

对照 spec §3「管理页」逐条核对实现（10 条要求逐条走查）；`docs/data-model.md` 无表结构变更，确认「删除语义」一节与实现一致。若发现漂移，先行修复再结束。

- [ ] **Step 4: 收尾确认**

与用户确认手测结果；无问题则本次功能完成。提交信息逐条对照代码实际行为。
