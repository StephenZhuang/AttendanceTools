import { IconClock, IconDownload, IconFile, IconHistogram, IconPlus, IconSearch, IconUserGroup } from '@douyinfe/semi-icons'
import { Button, DatePicker, Modal, Radio, RadioGroup, Select, Space, Table, Tag, Toast } from '@douyinfe/semi-ui'
import { toPng } from 'html-to-image'
import { useCallback, useEffect, useRef, useState } from 'react'
import { formatDisplay, formatLocal } from '../../../core/csv'
import type { AttendanceMeta, MemberStatRow, NodeMarker, RangeStats, TimeRange } from '../../../shared/types'
import { api } from '../api'
import ExportView from '../components/export-view'
import { HeroRate, Panel, PanelTitle, RateBar } from '../components/ui'

interface Props {
  seasonId: number
  seasonStartTime: string
  isLatest: boolean
  allianceName: string
  active: boolean
  onView: (attendanceId: number, raw?: boolean) => void
}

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

// 「当前时间」内置节点的哨兵值：查询时才解析为实际时刻
const NOW_NODE = '__now__'

export default function StatsPage({ seasonId, seasonStartTime, isLatest, allianceName, active, onView }: Props): JSX.Element {
  const [mode, setMode] = useState<'time' | 'node'>('node')
  const [timeRange, setTimeRange] = useState<TimeRange | null>(null)
  const [nodeStart, setNodeStart] = useState<string | null>(seasonStartTime)
  const [nodeEnd, setNodeEnd] = useState<string | null>(NOW_NODE)
  const [nodes, setNodes] = useState<NodeMarker[]>([])
  const [history, setHistory] = useState<AttendanceMeta[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [mergeMode, setMergeMode] = useState(false)
  const [stats, setStats] = useState<RangeStats | null>(null)
  const [label, setLabel] = useState('')
  const [queriedRange, setQueriedRange] = useState<TimeRange | null>(null)
  const [pngUrl, setPngUrl] = useState<string | null>(null)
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
      setSelected([])
      setMergeMode(false)
    } catch (e) {
      Toast.error((e as Error).message)
    }
  }, [seasonId])

  useEffect(() => {
    setStats(null)
    setQueriedRange(null)
    setMode('node')
    setTimeRange(null)
    setNodeStart(seasonStartTime)
    setNodeEnd(NOW_NODE)
    setMergeMode(false)
  }, [reload, seasonStartTime])

  useEffect(() => { if (active) reload() }, [active, reload])

  const nodeOptions = [
    { label: '赛季开始（内置）', value: seasonStartTime },
    ...nodes.map(n => ({ label: n.name, value: n.time })),
    { label: '当前时间（内置）', value: NOW_NODE }
  ]

  const resolveNode = (v: string): string => (v === NOW_NODE ? formatLocal(new Date()) : v)

  const nodeLabel = (v: string | null): string => nodeOptions.find(o => o.value === v)?.label ?? formatDisplay(v ?? '')

  const currentRange = (): TimeRange | null => {
    if (mode === 'time') return timeRange
    if (!nodeStart || !nodeEnd) return null
    const start = resolveNode(nodeStart)
    const end = resolveNode(nodeEnd)
    return start <= end ? { start, end } : null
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
      setLabel(mode === 'time' ? `${formatDisplay(range.start)} ~ ${formatDisplay(range.end)}` : `${nodeLabel(nodeStart)} → ${nodeLabel(nodeEnd)}`)
    } catch (e) {
      Toast.error((e as Error).message)
    }
  }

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

  const cancelMerge = (): void => {
    setMergeMode(false)
    setSelected([])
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

  const exportPng = async (): Promise<void> => {
    if (!stats) return
    try {
      const dataUrl = await toPng(exportRef.current!, { pixelRatio: 2, backgroundColor: '#ffffff' })
      setPngUrl(dataUrl)
      await api.copyPng(dataUrl)
      Toast.success('已复制')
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

  const factionOptions = stats ? [...new Set(stats.members.map(m => m.faction))].sort((a, b) => a.localeCompare(b)) : []
  const historyRows = buildHistoryRows(history)

  return (
    <Space vertical align="start" spacing="loose" style={{ width: '100%' }}>
      <Panel>
        <PanelTitle icon={<IconSearch />}>统计范围</PanelTitle>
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
          <Button theme="solid" type="primary" icon={<IconSearch />} onClick={query}>查询</Button>
        </Space>
      </Panel>
      {stats && (
        <>
          <HeroRate rate={stats.allianceRate} caption="全盟出勤率"
            sub={`${label} · ${stats.attendanceCount} 次考勤，各次简单平均`} />
          <Panel delay={60}>
            <PanelTitle icon={<IconHistogram />}>门阀出勤</PanelTitle>
            <Table rowKey="faction" pagination={false} dataSource={stats.factions} columns={[
              { title: '门阀', dataIndex: 'faction' },
              { title: '出勤率（简单平均）', dataIndex: 'rate', render: (v: number) => <RateBar rate={v} /> },
              { title: '参与考勤次数', dataIndex: 'attendances' }
            ]} />
          </Panel>
          <Panel delay={120}>
            <PanelTitle icon={<IconUserGroup />} tint="cyan">成员出勤</PanelTitle>
            <Table rowKey="memberId" dataSource={stats.members} columns={[
              { title: '成员', dataIndex: 'name' },
              {
                title: '门阀',
                dataIndex: 'faction',
                filters: factionOptions.map(f => ({ text: f, value: f })),
                onFilter: (v, row?: MemberStatRow) => row?.faction === v
              },
              { title: '应参与', dataIndex: 'eligible' },
              { title: '出勤', dataIndex: 'attended' },
              { title: '出勤率', dataIndex: 'rate', render: (v: number) => <RateBar rate={v} />, sorter: (a?: MemberStatRow, b?: MemberStatRow) => (a?.rate ?? 0) - (b?.rate ?? 0) }
            ]} />
            <div className="panel-actions">
              <Button theme="solid" type="primary" icon={<IconDownload />} onClick={exportPng}>生成 PNG 长图</Button>
              <Button theme="solid" icon={<IconFile />} onClick={exportExcel}>生成 Excel</Button>
            </div>
          </Panel>
          <div style={{ position: 'fixed', left: -10000, top: 0 }}>
            <div ref={exportRef}>
              <ExportView model={{ kind: 'range', title: allianceName ? `${allianceName} · 三战考勤统计` : '三战考勤统计', subtitle: label, stats }} />
            </div>
          </div>
        </>
      )}
      <Modal title="统计长图" visible={pngUrl !== null} onCancel={() => setPngUrl(null)} footer={null} width={620}
        bodyStyle={{ maxHeight: '72vh', overflow: 'auto' }}>
        {pngUrl && <img src={pngUrl} alt="统计长图" style={{ width: '100%', display: 'block', borderRadius: 8 }} />}
      </Modal>
      <Panel delay={stats ? 180 : 60}>
        <PanelTitle icon={<IconClock />} tint="amber" extra={
          isLatest
            ? mergeMode
              ? <Space>
                  <Button size="small" theme="solid" type="primary" disabled={selected.length < 2} onClick={mergeSelected}>合并（{selected.length}）</Button>
                  <Button size="small" onClick={cancelMerge}>取消</Button>
                </Space>
              : <Button size="small" icon={<IconPlus />} disabled={historyRows.length < 2} onClick={() => setMergeMode(true)}>合并考勤</Button>
            : undefined
        }>考勤历史</PanelTitle>
        <Table rowKey="key" pagination={false} dataSource={historyRows}
          rowSelection={isLatest && mergeMode ? {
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
    </Space>
  )
}