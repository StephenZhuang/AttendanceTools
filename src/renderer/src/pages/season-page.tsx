import { IconCalendar } from '@douyinfe/semi-icons'
import { Button, DatePicker, Input, Modal, Space, Table, Toast } from '@douyinfe/semi-ui'
import { useCallback, useEffect, useRef, useState } from 'react'
import { formatDisplay, formatLocal } from '../../../core/csv'
import type { NodeMarker } from '../../../shared/types'
import { api } from '../api'
import { Panel, PanelTitle } from '../components/ui'

interface Props {
  seasonId: number | null
  seasonStartTime: string | null
  isLatest: boolean
}

export default function SeasonPage({ seasonId, seasonStartTime, isLatest }: Props): JSX.Element {
  const [nodes, setNodes] = useState<NodeMarker[]>([])
  const [nodeName, setNodeName] = useState('')
  const [nodeTime, setNodeTime] = useState<string | null>(null)
  const [editing, setEditing] = useState<NodeMarker | null>(null)
  const seq = useRef(0)

  const reload = useCallback(async () => {
    if (seasonId === null) return
    const my = ++seq.current
    try {
      const ns = await api.listNodes(seasonId)
      if (my !== seq.current) return
      setNodes(ns)
    } catch (e) {
      Toast.error((e as Error).message)
    }
  }, [seasonId])
  useEffect(() => { reload() }, [reload])
  useEffect(() => { setEditing(null); setNodeName(''); setNodeTime(null) }, [seasonId])

  const saveNode = async (): Promise<void> => {
    if (seasonId === null) return
    if (!nodeName.trim() || !nodeTime) { Toast.warning('请填写节点名与时间'); return }
    try {
      await api.saveNode(seasonId, editing?.id ?? null, nodeName.trim(), nodeTime)
      setNodeName(''); setNodeTime(null); setEditing(null)
      await reload()
    } catch (e) { Toast.error((e as Error).message) }
  }

  const removeNode = (n: NodeMarker): void => {
    if (seasonId === null) return
    Modal.confirm({
      title: '删除节点', content: `删除「${n.name}」？`,
      onOk: async () => {
        try { await api.deleteNode(seasonId, n.id); await reload() } catch (e) { Toast.error((e as Error).message) }
      }
    })
  }

  return (
    <Panel delay={60}>
      <PanelTitle icon={<IconCalendar />} tint="violet">阶段节点{!isLatest && '（归档只读）'}</PanelTitle>
      {seasonId !== null && (
        <>
          {isLatest && (
            <Space wrap style={{ marginBottom: 16 }}>
              <Input placeholder={editing ? `编辑：${editing.name}` : '如中期结算'} value={nodeName} onChange={setNodeName} style={{ width: 240 }} />
              <DatePicker type="dateTime" value={nodeTime ? new Date(nodeTime) : undefined}
                onChange={d => setNodeTime(d instanceof Date ? formatLocal(d) : null)} />
              <Button theme="solid" type="primary" onClick={saveNode}>{editing ? '保存修改' : '添加节点'}</Button>
              {editing && <Button onClick={() => { setEditing(null); setNodeName(''); setNodeTime(null) }}>取消编辑</Button>}
            </Space>
          )}
          <Table rowKey="id" pagination={false}
            dataSource={[
              { id: -1, seasonId, name: '赛季开始（内置）', time: seasonStartTime ?? '' },
              ...nodes
            ]}
            columns={[
              { title: '节点', dataIndex: 'name' },
              { title: '时间', dataIndex: 'time', render: (v: string) => formatDisplay(v) },
              { title: '操作', render: (_: unknown, n: NodeMarker) => n.id === -1 ? null : isLatest && (
                <Space>
                  <Button size="small" onClick={() => { setEditing(n); setNodeName(n.name); setNodeTime(n.time) }}>编辑</Button>
                  <Button size="small" type="danger" onClick={() => removeNode(n)}>删除</Button>
                </Space>
              ) }
            ]} />
        </>
      )}
    </Panel>
  )
}
