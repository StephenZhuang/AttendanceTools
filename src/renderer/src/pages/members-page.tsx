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
  const historiesSeq = useRef(0)

  const reload = useCallback(async () => {
    try {
      setMembers(await api.listMembers(allianceId))
    } catch (e) { Toast.error((e as Error).message) }
  }, [allianceId])
  useEffect(() => { reload() }, [reload])
  useEffect(() => {
    setDetail(null); setHistory(null); setMergeOpen(false); setOldId(null); setTargetId(null); setSearch('')
    historiesRef.current = null
    historiesSeq.current += 1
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
      const seq = historiesSeq.current
      if (historiesRef.current === null) {
        const data = await api.getSeasonMemberHistories(seasonId)
        // 请求期间切换赛季/同盟或完成合并则丢弃结果（spec §9：数据变更后缓存失效）
        if (historiesSeq.current !== seq) return
        historiesRef.current = data
      }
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
          historiesSeq.current += 1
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
          onRow={(m?: Member) => ({ onClick: () => { if (m) void openHistory(m) } })}
          columns={[
            { title: '昵称', dataIndex: 'name' },
            {
              title: '状态', dataIndex: 'status',
              filters: STATUS_FILTERS, filterMultiple: false,
              onFilter: (v: unknown, m?: Member) => m?.status === v,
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
