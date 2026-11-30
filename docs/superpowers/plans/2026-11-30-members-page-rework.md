# 成员页改造 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 成员页新增昵称搜索（标题下方）、表头状态筛选、菜单式改名合并入口，以及点击成员行查看当前赛季出勤历史（方块格子 + 出勤率），全员历史在成员页会话内只算一次。

**Architecture:** 主进程新增只读查询 `getSeasonMemberHistories(seasonId)`，一遍遍历赛季内考勤、现算全员每场状态（attended/absent/new/left/ignored/none），不落库；渲染进程在成员页组件内存缓存整份结果（离开页面/切赛季/合并后失效）。成员详情复用现有 SideSheet 交互，历史快照入口保留原「档案」按钮。

**Tech Stack:** Electron + React + TS、Semi Design、sql.js、vitest。

**事实源：** spec `docs/superpowers/specs/2026-11-27-attendance-tool-design.md` §9（已更新并经用户确认）。

---

### Task 1: 数据层 —— 类型、Repo 查询、IPC 接线

**Files:**
- Modify: `src/shared/types.ts`
- Modify: `src/main/repo.ts`
- Modify: `src/main/ipc.ts`
- Modify: `src/preload/index.ts`
- Test: `src/main/repo.test.ts`

- [ ] **Step 1: 在 `src/shared/types.ts` 增加类型与 Api 方法**

`AttendanceStatus` 定义之后增加：

```ts
export type MemberAttendanceStatus = 'attended' | 'absent' | 'new' | 'left' | 'ignored' | 'none'

export interface MemberHistoryEntry {
  attendanceId: number
  startTime: string
  endTime: string
  status: MemberAttendanceStatus
}
```

`Api` 接口中 `getMemberSnapshots` 一行之后增加：

```ts
  getSeasonMemberHistories(seasonId: number): Record<number, MemberHistoryEntry[]>
```

- [ ] **Step 2: 在 `src/main/repo.test.ts` 写失败测试**

顶部类型导入保持原样（已含 `MemberRow, UploadInput`，无需改动；`makeRow` / `syntheticUpload` / `freshRepo` 为文件内既有辅助函数）。文件末尾追加：

```ts
describe('成员出勤历史', () => {
  async function setup(): Promise<{ repo: Repo; allianceId: number; seasonId: number }> {
    const repo = await freshRepo()
    const a = repo.createAlliance('历史同盟')
    const s = repo.createSeason(a.id, 'S1', '2026-11-01T00:00:00')
    return { repo, allianceId: a.id, seasonId: s.id }
  }
  const up = (t: string, rows: MemberRow[]): UploadInput => syntheticUpload(t, rows)

  it('按场次标注出勤/缺勤/新增/未参与', async () => {
    const { repo, allianceId, seasonId } = await setup()
    repo.createAttendance(seasonId, '2026-11-02T08:00:00', '2026-11-02T20:00:00', [],
      up('2026-11-02T08:00:00', [makeRow('甲', 10, 'F1'), makeRow('乙', 10, 'F1')]),
      up('2026-11-02T20:00:00', [makeRow('甲', 20, 'F1'), makeRow('乙', 10, 'F1')]))
    repo.createAttendance(seasonId, '2026-11-03T08:00:00', '2026-11-03T20:00:00', [],
      up('2026-11-03T08:00:00', [makeRow('甲', 20, 'F1')]),
      up('2026-11-03T20:00:00', [makeRow('甲', 30, 'F1'), makeRow('丙', 5, 'F2')]))
    const h = repo.getSeasonMemberHistories(seasonId)
    const id = (name: string): number => repo.listMembers(allianceId).find(m => m.name === name)!.id
    expect(h[id('甲')].map(e => e.status)).toEqual(['attended', 'attended'])
    expect(h[id('乙')].map(e => e.status)).toEqual(['absent', 'none'])
    expect(h[id('丙')].map(e => e.status)).toEqual(['none', 'new'])
    expect(h[id('甲')][0]).toMatchObject({ startTime: '2026-11-02T08:00:00', endTime: '2026-11-02T20:00:00' })
  })

  it('门阀被忽略的场次记为不计', async () => {
    const { repo, allianceId, seasonId } = await setup()
    repo.createAttendance(seasonId, '2026-11-02T08:00:00', '2026-11-02T20:00:00', ['F1'],
      up('2026-11-02T08:00:00', [makeRow('甲', 10, 'F1'), makeRow('乙', 10, 'F2')]),
      up('2026-11-02T20:00:00', [makeRow('甲', 20, 'F1'), makeRow('乙', 20, 'F2')]))
    const h = repo.getSeasonMemberHistories(seasonId)
    const all = repo.listMembers(allianceId)
    expect(h[all.find(m => m.name === '甲')!.id].map(e => e.status)).toEqual(['ignored'])
    expect(h[all.find(m => m.name === '乙')!.id].map(e => e.status)).toEqual(['attended'])
  })

  it('改名合并后历史跟随目标成员', async () => {
    const { repo, allianceId, seasonId } = await setup()
    repo.createAttendance(seasonId, '2026-11-02T08:00:00', '2026-11-02T20:00:00', [],
      up('2026-11-02T08:00:00', [makeRow('旧名', 10, 'F1'), makeRow('目标', 10, 'F1')]),
      up('2026-11-02T20:00:00', [makeRow('旧名', 30, 'F1'), makeRow('目标', 10, 'F1')]))
    const ms = repo.listMembers(allianceId)
    const oldM = ms.find(m => m.name === '旧名')!
    const target = ms.find(m => m.name === '目标')!
    repo.mergeMembers(oldM.id, target.id)
    const h = repo.getSeasonMemberHistories(seasonId)
    expect(h[oldM.id]).toBeUndefined()
    expect(h[target.id].map(e => e.status)).toEqual(['attended'])
  })
})
```

- [ ] **Step 3: 运行测试确认失败**

Run: `npx vitest run src/main/repo.test.ts`
Expected: FAIL——`repo.getSeasonMemberHistories is not a function`（或 TS 编译报方法不存在）。

- [ ] **Step 4: 实现 `Repo.getSeasonMemberHistories`**

`src/main/repo.ts` 顶部类型导入改为（追加两个类型）：

```ts
import type { Alliance, AttendanceDetail, AttendanceMeta, AttendanceStatus, Member, MemberAttendanceStatus, MemberHistoryEntry, MemberRow, NodeMarker, RangeStats, Season, SnapshotRow, UploadInput } from '../shared/types'
```

`mergeMembers` 方法之后增加：

```ts
  // spec §9：当前赛季全员出勤历史，原始数据现算（含不计场次），供成员详情使用
  getSeasonMemberHistories(seasonId: number): Record<number, MemberHistoryEntry[]> {
    const season = this.all('SELECT alliance_id FROM season WHERE id = ?', [seasonId])[0]
    const memberIds = this.all("SELECT id FROM member WHERE alliance_id = ? AND status != 'merged'", [season.alliance_id as number])
      .map(r => r.id as number)
    const histories: Record<number, MemberHistoryEntry[]> = {}
    for (const id of memberIds) histories[id] = []
    const priority: MemberAttendanceStatus[] = ['attended', 'absent', 'ignored', 'new', 'left']
    for (const meta of this.listAttendances(seasonId)) {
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
        histories[id].push({ attendanceId: meta.id, startTime: meta.startTime, endTime: meta.endTime, status: byMember.get(id) ?? 'none' })
      }
    }
    return histories
  }
```

- [ ] **Step 5: 运行测试确认通过**

Run: `npx vitest run src/main/repo.test.ts`
Expected: PASS（原有用例 + 3 个新用例全绿）。

- [ ] **Step 6: IPC 与 preload 接线**

`src/main/ipc.ts` 的 `handlers` 对象中，`mergeMembers` 一行之后增加：

```ts
    getSeasonMemberHistories: seasonId => repo.getSeasonMemberHistories(seasonId),
```

`src/preload/index.ts` 的 `METHODS` 数组中 `'mergeMembers'` 后追加 `'getSeasonMemberHistories'`，即该行改为：

```ts
  'listMembers', 'getMemberSnapshots', 'mergeMembers', 'getSeasonMemberHistories', 'getRangeStats',
```

- [ ] **Step 7: 类型检查**

Run: `npm run typecheck`
Expected: 无错误。

- [ ] **Step 8: 提交**

```bash
git add src/shared/types.ts src/main/repo.ts src/main/repo.test.ts src/main/ipc.ts src/preload/index.ts
git commit -m "feat: 新增赛季全员出勤历史查询接口（主进程现算，含不计场次）"
```

---

### Task 2: 渲染层 —— 历史摘要工具与出勤历史侧边栏

**Files:**
- Create: `src/renderer/src/components/member-history.ts`
- Create: `src/renderer/src/components/member-history.test.ts`
- Create: `src/renderer/src/components/member-history-sheet.tsx`
- Modify: `src/renderer/src/theme.css`

- [ ] **Step 1: 写失败测试 `member-history.test.ts`**

```ts
import { describe, expect, it } from 'vitest'
import type { MemberHistoryEntry } from '../../../shared/types'
import { HISTORY_STATUS_LABEL, historySummary } from './member-history'

const entry = (status: MemberHistoryEntry['status']): MemberHistoryEntry => ({ attendanceId: 0, startTime: '', endTime: '', status })

describe('historySummary', () => {
  it('仅出勤/缺勤计入应参与', () => {
    const s = historySummary([entry('attended'), entry('absent'), entry('attended'), entry('new'), entry('left'), entry('ignored'), entry('none')])
    expect(s).toEqual({ eligible: 3, attended: 2, rate: 2 / 3 })
  })
  it('无应参与场次时出勤率为 0', () => {
    expect(historySummary([])).toEqual({ eligible: 0, attended: 0, rate: 0 })
    expect(historySummary([entry('none')])).toEqual({ eligible: 0, attended: 0, rate: 0 })
  })
})

describe('HISTORY_STATUS_LABEL', () => {
  it('覆盖全部状态', () => {
    expect(Object.keys(HISTORY_STATUS_LABEL).sort()).toEqual(['absent', 'attended', 'ignored', 'left', 'new', 'none'])
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run src/renderer/src/components/member-history.test.ts`
Expected: FAIL——模块 `./member-history` 不存在。

- [ ] **Step 3: 实现 `member-history.ts`**

```ts
import type { MemberAttendanceStatus, MemberHistoryEntry } from '../../../shared/types'

export const HISTORY_STATUS_LABEL: Record<MemberAttendanceStatus, string> = {
  attended: '出勤',
  absent: '缺勤',
  new: '新增成员，不计',
  left: '退盟剔除，不计',
  ignored: '门阀忽略，不计',
  none: '未参与该次考勤'
}

// spec §9/§6：出勤率 = 出勤 ÷ 应参与，仅出勤/缺勤计入，不计场次不计
export function historySummary(entries: MemberHistoryEntry[]): { eligible: number; attended: number; rate: number } {
  const eligible = entries.filter(e => e.status === 'attended' || e.status === 'absent').length
  const attended = entries.filter(e => e.status === 'attended').length
  return { eligible, attended, rate: eligible ? attended / eligible : 0 }
}
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run src/renderer/src/components/member-history.test.ts`
Expected: PASS。

- [ ] **Step 5: 创建 `member-history-sheet.tsx`**

```tsx
import { Empty, SideSheet, Tag, Tooltip } from '@douyinfe/semi-ui'
import { formatDisplay } from '../../../core/csv'
import type { Member, MemberHistoryEntry } from '../../../shared/types'
import { HISTORY_STATUS_LABEL, historySummary } from './member-history'
import { HeroRate } from './ui'

interface Props {
  member: Member | null
  seasonName: string
  entries: MemberHistoryEntry[] | null
  onClose: () => void
}

export default function MemberHistorySheet({ member, seasonName, entries, onClose }: Props): JSX.Element {
  const summary = entries ? historySummary(entries) : { eligible: 0, attended: 0, rate: 0 }
  return (
    <SideSheet title={member ? `${member.name} · 出勤历史` : ''} visible={member !== null} onCancel={onClose} width={560}>
      {member && entries !== null && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          {seasonName !== '' && <div><Tag color="blue">{seasonName}</Tag></div>}
          {entries.length === 0 ? (
            <Empty description="本赛季暂无考勤记录" />
          ) : (
            <>
              <HeroRate rate={summary.rate} caption="出勤率" sub={`出勤 ${summary.attended} / 应参与 ${summary.eligible}`} />
              <div className="history-grid">
                {entries.map(e => (
                  <Tooltip key={e.attendanceId} content={
                    <div>
                      <div>{HISTORY_STATUS_LABEL[e.status]}</div>
                      <div>{formatDisplay(e.startTime)} → {formatDisplay(e.endTime)}</div>
                    </div>
                  }>
                    <span className={`history-cell history-${e.status}`} />
                  </Tooltip>
                ))}
              </div>
              <div className="history-legend">
                <span><i className="history-cell history-attended" />出勤</span>
                <span><i className="history-cell history-absent" />缺勤</span>
                <span><i className="history-cell history-ignored" />不计</span>
              </div>
            </>
          )}
        </div>
      )}
    </SideSheet>
  )
}
```

- [ ] **Step 6: `theme.css` 末尾追加样式**

```css
/* ===== 成员出勤历史 ===== */

.members-table .semi-table-row {
  cursor: pointer;
}

.history-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.history-cell {
  display: inline-block;
  width: 18px;
  height: 18px;
  border-radius: 5px;
  box-sizing: border-box;
  transition: transform 0.15s ease;
}

.history-cell:hover {
  transform: scale(1.18);
}

.history-attended { background: linear-gradient(135deg, #22c55e, #4ade80); }
.history-absent { background: #fff; border: 1.5px solid #d3dae8; }
.history-new, .history-left, .history-ignored, .history-none { background: #e8ecf3; }

.history-legend {
  display: flex;
  gap: 18px;
  font-size: 12px;
  color: #5b6478;
}

.history-legend > span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.history-legend .history-cell {
  width: 14px;
  height: 14px;
  border-radius: 4px;
}
```

- [ ] **Step 7: 类型检查**

Run: `npm run typecheck`
Expected: 无错误（`member-history-sheet.tsx` 尚未被引用，属预期）。

- [ ] **Step 8: 提交**

```bash
git add src/renderer/src/components/member-history.ts src/renderer/src/components/member-history.test.ts src/renderer/src/components/member-history-sheet.tsx src/renderer/src/theme.css
git commit -m "feat: 成员出勤历史侧边栏组件（方块格子三态与出勤率）"
```

---

### Task 3: 成员页重构与 App 接线

**Files:**
- Modify: `src/renderer/src/pages/members-page.tsx`（整文件按下方内容替换）
- Modify: `src/renderer/src/App.tsx`

- [ ] **Step 1: 用以下内容替换 `src/renderer/src/pages/members-page.tsx` 全文**

```tsx
import { IconMenu, IconSearch, IconUserGroup } from '@douyinfe/semi-icons'
import { Button, Dropdown, Input, Modal, Select, SideSheet, Space, Table, Tag, Toast } from '@douyinfe/semi-ui'
import { useCallback, useEffect, useRef, useState } from 'react'
import { formatDisplay } from '../../../core/csv'
import type { Member, MemberHistoryEntry, SnapshotRow } from '../../../shared/types'
import { api } from '../api'
import MemberHistorySheet from '../components/member-history-sheet'
import { Panel, PanelTitle } from '../components/ui'

interface Props { allianceId: number; seasonId: number | null; seasonName: string }

const STATUS_LABEL = { active: '在盟', left: '退盟', merged: '已合并' } as const
const STATUS_COLOR = { active: 'green', left: 'grey', merged: 'orange' } as const
const STATUS_FILTERS = [{ text: '在盟', value: 'active' }, { text: '退盟', value: 'left' }]

export default function MembersPage({ allianceId, seasonId, seasonName }: Props): JSX.Element {
  const [members, setMembers] = useState<Member[]>([])
  const [search, setSearch] = useState('')
  const [detail, setDetail] = useState<{ member: Member; snaps: SnapshotRow[] } | null>(null)
  const [history, setHistory] = useState<{ member: Member; entries: MemberHistoryEntry[] } | null>(null)
  const [mergeOpen, setMergeOpen] = useState(false)
  const [oldId, setOldId] = useState<number | null>(null)
  const [targetId, setTargetId] = useState<number | null>(null)
  // spec §9：全员历史在成员页会话内只计算一次，离开页面/切换赛季/合并后失效
  const historiesRef = useRef<Record<number, MemberHistoryEntry[]> | null>(null)

  const reload = useCallback(async () => {
    try {
      setMembers(await api.listMembers(allianceId))
    } catch (e) { Toast.error((e as Error).message) }
  }, [allianceId])
  useEffect(() => { reload() }, [reload])
  useEffect(() => {
    setDetail(null); setHistory(null); setMergeOpen(false); setOldId(null); setTargetId(null); setSearch('')
    historiesRef.current = null
  }, [allianceId, seasonId])

  const keyword = search.trim().toLowerCase()
  const shown = members.filter(m => m.status !== 'merged' && (keyword === '' || m.name.toLowerCase().includes(keyword)))
  const mergeable = members.filter(m => m.status !== 'merged')

  const openDetail = async (m: Member): Promise<void> => {
    try {
      setDetail({ member: m, snaps: await api.getMemberSnapshots(m.id) })
    } catch (e) { Toast.error((e as Error).message) }
  }

  const openHistory = async (m: Member): Promise<void> => {
    if (seasonId === null) { Toast.warning('请先创建赛季'); return }
    try {
      if (historiesRef.current === null) historiesRef.current = await api.getSeasonMemberHistories(seasonId)
      setHistory({ member: m, entries: historiesRef.current[m.id] ?? [] })
    } catch (e) { Toast.error((e as Error).message) }
  }

  const doMerge = (): void => {
    if (oldId === null || targetId === null) { Toast.warning('请选择旧成员与目标成员'); return }
    const oldName = members.find(m => m.id === oldId)?.name
    const targetName = members.find(m => m.id === targetId)?.name
    Modal.confirm({
      title: '改名合并',
      content: `把「${oldName}」的档案与全部历史快照迁移到「${targetName}」，此操作不可撤销。确认？`,
      onOk: async () => {
        try {
          await api.mergeMembers(oldId, targetId)
          Toast.success('合并完成')
          setMergeOpen(false); setOldId(null); setTargetId(null)
          historiesRef.current = null
          await reload()
        } catch (e) { Toast.error((e as Error).message) }
      }
    })
  }

  return (
    <Space vertical align="start" spacing="loose" style={{ width: '100%' }}>
      <Panel>
        <PanelTitle icon={<IconUserGroup />} extra={
          <Dropdown trigger="click" position="bottomRight"
            menu={[{ node: 'item', name: '改名合并', onClick: () => setMergeOpen(true) }]}>
            <Button icon={<IconMenu />} theme="borderless" aria-label="菜单" />
          </Dropdown>
        }>成员档案</PanelTitle>
        <Input prefix={<IconSearch />} placeholder="搜索昵称" value={search} onChange={setSearch} showClear
          style={{ width: 260, marginBottom: 16 }} />
        <Table className="members-table" rowKey="id" dataSource={shown}
          onRow={(m: Member) => ({ onClick: () => { void openHistory(m) } })}
          columns={[
            { title: '昵称', dataIndex: 'name' },
            {
              title: '状态', dataIndex: 'status',
              filters: STATUS_FILTERS, filterMultiple: false,
              onFilter: (v: unknown, m: Member) => m.status === v,
              render: (v: Member['status']) => <Tag color={STATUS_COLOR[v]}>{STATUS_LABEL[v]}</Tag>
            },
            {
              title: '操作',
              render: (_: unknown, m: Member) => (
                <Button size="small" onClick={e => { e.stopPropagation(); void openDetail(m) }}>档案</Button>
              )
            }
          ]} />
      </Panel>
      <SideSheet title={detail ? `${detail.member.name} 的历史快照` : ''} visible={detail !== null} onCancel={() => setDetail(null)} width={900}>
        {detail && (
          <Table rowKey="id" pagination={false} scroll={{ x: 1600 }} dataSource={detail.snaps} columns={[
            { title: '时间', dataIndex: 'fileTime', fixed: 'left', render: (v: string) => formatDisplay(v) },
            { title: '门阀', dataIndex: 'faction' },
            { title: '战功总量', dataIndex: 'meritTotal' },
            { title: '贡献总量', dataIndex: 'contributionTotal' },
            { title: '助攻总量', dataIndex: 'assistTotal' },
            { title: '捐献总量', dataIndex: 'donationTotal' },
            { title: '战功本周', dataIndex: 'meritWeek' },
            { title: '贡献本周', dataIndex: 'contributionWeek' },
            { title: '助攻本周', dataIndex: 'assistWeek' },
            { title: '捐献本周', dataIndex: 'donationWeek' },
            { title: '势力值', dataIndex: 'power' },
            { title: '所属势力', dataIndex: 'region' },
            { title: '同盟排行', dataIndex: 'allianceRank' },
            { title: '本服排行', dataIndex: 'serverRank' }
          ]} />
        )}
      </SideSheet>
      <MemberHistorySheet member={history?.member ?? null} seasonName={seasonName} entries={history?.entries ?? null}
        onClose={() => setHistory(null)} />
      <Modal title="改名合并" visible={mergeOpen} okText="合并" okType="danger" onOk={doMerge}
        onCancel={() => { setMergeOpen(false); setOldId(null); setTargetId(null) }}>
        <Space vertical align="start" spacing="medium">
          <Select placeholder="旧成员" style={{ width: 240 }} filter value={oldId ?? undefined}
            optionList={mergeable.map(m => ({ label: m.name, value: m.id }))} onChange={v => setOldId(v as number)} />
          <Select placeholder="目标成员" style={{ width: 240 }} filter value={targetId ?? undefined}
            optionList={mergeable.map(m => ({ label: m.name, value: m.id }))} onChange={v => setTargetId(v as number)} />
        </Space>
      </Modal>
    </Space>
  )
}
```

- [ ] **Step 2: `src/renderer/src/App.tsx` 传入赛季信息**

将第 94 行：

```tsx
        {page === 'members' && <MembersPage allianceId={state.allianceId} />}
```

改为：

```tsx
        {page === 'members' && <MembersPage allianceId={state.allianceId} seasonId={state.seasonId} seasonName={season?.name ?? ''} />}
```

- [ ] **Step 3: 类型检查**

Run: `npm run typecheck`
Expected: 无错误。

- [ ] **Step 4: 提交**

```bash
git add src/renderer/src/pages/members-page.tsx src/renderer/src/App.tsx
git commit -m "feat: 成员页重构：昵称搜索、表头状态筛选、菜单式改名合并与行点击出勤历史"
```

---

### Task 4: 全量验证与收尾

**Files:** 无新增（只验证与文档核对）

- [ ] **Step 1: 全量测试**

Run: `npm test`
Expected: 全部 PASS（含新加的 repo 历史用例、member-history 摘要用例）。

- [ ] **Step 2: 启动 dev 由用户手测**

Run: `npm run dev`（后台启动，不阻塞）
Then 请用户按以下路径验证：
1. 成员页：标题下方搜索框按昵称即时过滤，`showClear` 可清空
2. 「状态」列头漏斗筛选：在盟 / 退盟
3. 标题右侧三条横线按钮 → 下拉「改名合并」→ 弹窗选成员合并；合并后立即再点行，历史按合并后结果展示（缓存已失效）
4. 点击成员行 → 出勤历史侧边栏：赛季标签、出勤率 + 出勤/应参与、格子三态、悬停浮窗显示状态与时间段、图例；空赛季提示
5. 点「档案」按钮 → 原历史快照弹窗，且不会同时弹出出勤历史
6. 切换顶部赛季后再进成员页，出勤历史跟随所选赛季

Expected: 以上全部符合；控制台无报错。

- [ ] **Step 3: 文档核对**

对照 spec §9 逐条核对实现；`docs/data-model.md` 无表结构变更，确认无需修改。若发现漂移，先行修复再结束。

- [ ] **Step 4: 收尾确认**

与用户确认手测结果；无问题则本次功能完成（如需代为提交或推送，按用户指示执行）。
