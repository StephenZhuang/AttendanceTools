import { IconUserGroup } from '@douyinfe/semi-icons'
import { Button, Modal, Select, SideSheet, Space, Table, Tag, Toast } from '@douyinfe/semi-ui'
import { useCallback, useEffect, useState } from 'react'
import { formatDisplay } from '../../../core/csv'
import type { Member, SnapshotRow } from '../../../shared/types'
import { api } from '../api'
import { Panel, PanelTitle } from '../components/ui'

interface Props { allianceId: number }

const STATUS_LABEL = { active: '在盟', left: '退盟', merged: '已合并' } as const
const STATUS_COLOR = { active: 'green', left: 'grey', merged: 'orange' } as const

export default function MembersPage({ allianceId }: Props): JSX.Element {
  const [members, setMembers] = useState<Member[]>([])
  const [filter, setFilter] = useState<'all' | 'active' | 'left'>('all')
  const [detail, setDetail] = useState<{ member: Member; snaps: SnapshotRow[] } | null>(null)
  const [oldId, setOldId] = useState<number | null>(null)
  const [targetId, setTargetId] = useState<number | null>(null)

  const reload = useCallback(async () => {
    try {
      setMembers(await api.listMembers(allianceId))
    } catch (e) { Toast.error((e as Error).message) }
  }, [allianceId])
  useEffect(() => { reload() }, [reload])
  useEffect(() => { setDetail(null); setOldId(null); setTargetId(null) }, [allianceId])

  const shown = members.filter(m => m.status !== 'merged' && (filter === 'all' || m.status === filter))
  const mergeable = members.filter(m => m.status !== 'merged')

  const openDetail = async (m: Member): Promise<void> => {
    try {
      setDetail({ member: m, snaps: await api.getMemberSnapshots(m.id) })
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
          setOldId(null); setTargetId(null)
          await reload()
        } catch (e) { Toast.error((e as Error).message) }
      }
    })
  }

  return (
    <Space vertical align="start" spacing="loose" style={{ width: '100%' }}>
      <Panel>
        <PanelTitle icon={<IconUserGroup />}>成员档案</PanelTitle>
        <Space wrap style={{ marginBottom: 16 }}>
          <Select value={filter} onChange={v => setFilter(v as typeof filter)} style={{ width: 140 }}
            optionList={[{ label: '全部', value: 'all' }, { label: '在盟', value: 'active' }, { label: '退盟', value: 'left' }]} />
          <span style={{ color: '#5b6478', fontSize: 13 }}>改名合并：</span>
          <Select placeholder="旧成员" style={{ width: 180 }} filter value={oldId ?? undefined}
            optionList={mergeable.map(m => ({ label: m.name, value: m.id }))} onChange={v => setOldId(v as number)} />
          <Select placeholder="目标成员" style={{ width: 180 }} filter value={targetId ?? undefined}
            optionList={mergeable.map(m => ({ label: m.name, value: m.id }))} onChange={v => setTargetId(v as number)} />
          <Button type="danger" onClick={doMerge}>合并</Button>
        </Space>
        <Table rowKey="id" dataSource={shown} columns={[
          { title: '昵称', dataIndex: 'name' },
          { title: '状态', dataIndex: 'status', render: (v: Member['status']) => <Tag color={STATUS_COLOR[v]}>{STATUS_LABEL[v]}</Tag> },
          { title: '操作', render: (_: unknown, m: Member) => <Button size="small" onClick={() => openDetail(m)}>档案</Button> }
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
    </Space>
  )
}