import { Button, DatePicker, Modal, Radio, RadioGroup, Select, Space, Table, Toast, Typography } from '@douyinfe/semi-ui'
import { toPng } from 'html-to-image'
import { useCallback, useEffect, useRef, useState } from 'react'
import { formatDisplay, formatLocal } from '../../../core/csv'
import type { AttendanceMeta, MemberStatRow, NodeMarker, RangeStats, TimeRange } from '../../../shared/types'
import { api } from '../api'
import ExportView from '../components/export-view'

interface Props {
  seasonId: number
  seasonStartTime: string
  isLatest: boolean
  onView: (attendanceId: number) => void
}

const pct = (r: number): string => `${(r * 100).toFixed(1)}%`

export default function StatsPage({ seasonId, seasonStartTime, isLatest, onView }: Props): JSX.Element {
  const [mode, setMode] = useState<'time' | 'node'>('time')
  const [timeRange, setTimeRange] = useState<TimeRange | null>(null)
  const [nodeStart, setNodeStart] = useState<string | null>(null)
  const [nodeEnd, setNodeEnd] = useState<string | null>(null)
  const [nodes, setNodes] = useState<NodeMarker[]>([])
  const [history, setHistory] = useState<AttendanceMeta[]>([])
  const [stats, setStats] = useState<RangeStats | null>(null)
  const [label, setLabel] = useState('')
  const [queriedRange, setQueriedRange] = useState<TimeRange | null>(null)
  const exportRef = useRef<HTMLDivElement>(null)
  const seq = useRef(0)

  const reload = useCallback(async () => {
    const my = ++seq.current
    try {
      const ns = await api.listNodes(seasonId)
      const hs = await api.listAttendances(seasonId)
      if (my !== seq.current) return
      setNodes(ns)
      setHistory(hs)
    } catch (e) {
      Toast.error((e as Error).message)
    }
  }, [seasonId])

  useEffect(() => {
    reload()
    setStats(null)
    setQueriedRange(null)
    setTimeRange(null)
    setNodeStart(null)
    setNodeEnd(null)
  }, [reload])

  const nodeOptions = [
    { label: '赛季开始（内置）', value: seasonStartTime },
    ...nodes.map(n => ({ label: n.name, value: n.time }))
  ]

  const currentRange = (): TimeRange | null => {
    if (mode === 'time') return timeRange
    if (nodeStart && nodeEnd && nodeStart <= nodeEnd) return { start: nodeStart, end: nodeEnd }
    return null
  }

  const query = async (): Promise<void> => {
    const range = currentRange()
    if (!range) { Toast.warning('请选择完整的统计范围'); return }
    const my = ++seq.current
    try {
      const s = await api.getRangeStats(seasonId, range)
      if (my !== seq.current) return
      setStats(s)
      setQueriedRange(range)
      setLabel(mode === 'time' ? `${formatDisplay(range.start)} ~ ${formatDisplay(range.end)}` : `${nodeOptions.find(o => o.value === range.start)?.label ?? formatDisplay(range.start)} → ${nodeOptions.find(o => o.value === range.end)?.label ?? formatDisplay(range.end)}`)
    } catch (e) {
      Toast.error((e as Error).message)
    }
  }

  const remove = (id: number): void => {
    Modal.confirm({
      title: '删除考勤', content: '删除后相关统计自动回滚，成员档案保留。确定删除？',
      onOk: async () => {
        try {
          await api.deleteAttendance(seasonId, id)
          await reload()
          if (stats) await query()
        } catch (e) {
          Toast.error((e as Error).message)
        }
      }
    })
  }

  const exportPng = async (): Promise<void> => {
    if (!stats) return
    try {
      const dataUrl = await toPng(exportRef.current!, { pixelRatio: 2, backgroundColor: '#ffffff' })
      const file = await api.savePng(dataUrl, `统计_${label.replace(/:/g, '-')}.png`)
      if (file) Toast.success(`已导出 ${file}`)
    } catch (e) {
      Toast.error((e as Error).message)
    }
  }
  const exportExcel = async (): Promise<void> => {
    if (!queriedRange || !stats) return
    try {
      const file = await api.exportRangeExcel(seasonId, queriedRange, label)
      if (file) Toast.success(`已导出 ${file}`)
    } catch (e) {
      Toast.error((e as Error).message)
    }
  }

  return (
    <Space vertical align="start" spacing="loose" style={{ width: '100%' }}>
      <Typography.Title heading={4}>赛季统计</Typography.Title>
      <Space wrap>
        <RadioGroup value={mode} onChange={e => setMode(e.target.value as 'time' | 'node')}>
          <Radio value="time">时间范围</Radio>
          <Radio value="node">节点范围</Radio>
        </RadioGroup>
        {mode === 'time' ? (
          <DatePicker type="dateTimeRange" value={timeRange ? [new Date(timeRange.start), new Date(timeRange.end)] : undefined}
            onChange={v => {
              const arr = v as Date[] | null
              setTimeRange(arr && arr.length === 2 ? { start: formatLocal(arr[0]), end: formatLocal(arr[1]) } : null)
            }} />
        ) : (
          <>
            <Select placeholder="起节点" style={{ width: 200 }} optionList={nodeOptions} value={nodeStart ?? undefined} onChange={v => setNodeStart(v as string)} />
            <Select placeholder="止节点" style={{ width: 200 }} optionList={nodeOptions} value={nodeEnd ?? undefined} onChange={v => setNodeEnd(v as string)} />
          </>
        )}
        <Button theme="solid" onClick={query}>查询</Button>
      </Space>
      {stats && (
        <>
          <Typography.Title heading={3}>全盟出勤率 {pct(stats.allianceRate)}（{stats.attendanceCount} 次考勤，各次简单平均）</Typography.Title>
          <Table rowKey="faction" pagination={false} dataSource={stats.factions} columns={[
            { title: '门阀', dataIndex: 'faction' },
            { title: '出勤率（简单平均）', dataIndex: 'rate', render: (v: number) => pct(v) },
            { title: '参与考勤次数', dataIndex: 'attendances' }
          ]} />
          <Table rowKey="memberId" dataSource={stats.members} columns={[
            { title: '成员', dataIndex: 'name' },
            { title: '门阀', dataIndex: 'faction' },
            { title: '应参与', dataIndex: 'eligible' },
            { title: '出勤', dataIndex: 'attended' },
            { title: '出勤率', dataIndex: 'rate', render: (v: number) => pct(v), sorter: (a?: MemberStatRow, b?: MemberStatRow) => (a?.rate ?? 0) - (b?.rate ?? 0) }
          ]} />
          <Space>
            <Button theme="solid" onClick={exportPng}>生成 PNG 长图</Button>
            <Button theme="solid" onClick={exportExcel}>生成 Excel</Button>
          </Space>
          <div ref={exportRef} style={{ position: 'fixed', left: -10000, top: 0 }}>
            <ExportView model={{ kind: 'range', title: '三战考勤统计', subtitle: label, stats }} />
          </div>
        </>
      )}
      <Typography.Title heading={5}>考勤历史</Typography.Title>
      <Table rowKey="id" pagination={false} dataSource={history} columns={[
        { title: '开始', dataIndex: 'startTime', render: (v: string) => formatDisplay(v) },
        { title: '结束', dataIndex: 'endTime', render: (v: string) => formatDisplay(v) },
        { title: '忽略门阀', dataIndex: 'ignored', render: (v: string[]) => v.join('、') || '无' },
        { title: '操作', render: (_: unknown, r: AttendanceMeta) => (
          <Space>
            <Button size="small" onClick={() => onView(r.id)}>查看</Button>
            {isLatest && <Button size="small" type="danger" onClick={() => remove(r.id)}>删除</Button>}
          </Space>
        ) }
      ]} />
    </Space>
  )
}