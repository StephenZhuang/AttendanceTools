import { IconDownload, IconFile, IconHistogram } from '@douyinfe/semi-icons'
import { Button, CheckboxGroup, Space, Spin, Table, Toast, Typography } from '@douyinfe/semi-ui'
import { toPng } from 'html-to-image'
import { useEffect, useRef, useState } from 'react'
import { aggregateAttendance } from '../../../core/stats'
import { formatDisplay } from '../../../core/csv'
import type { AttendanceDetail } from '../../../shared/types'
import { api } from '../api'
import ExportView from '../components/export-view'
import { HeroRate, Panel, PanelTitle, RateBar } from '../components/ui'

interface Props { attendanceId: number; seasonId: number; isLatest: boolean }

export default function ResultPage({ attendanceId, seasonId, isLatest }: Props): JSX.Element {
  const [detail, setDetail] = useState<AttendanceDetail | null>(null)
  const [ignored, setIgnored] = useState<string[]>([])
  const exportRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    api.getAttendanceDetail(attendanceId)
      .then(d => { setDetail(d); setIgnored(d.meta.ignored) })
      .catch(e => Toast.error((e as Error).message))
  }, [attendanceId])

  if (!detail) return <Spin />
  const stats = aggregateAttendance(detail.results, ignored)
  const allFactions = [...new Set(detail.results.map(r => r.faction))]
  const model = { kind: 'attendance' as const, title: '三战考勤', subtitle: `${formatDisplay(detail.meta.startTime)} ~ ${formatDisplay(detail.meta.endTime)}`, stats }

  const toggle = async (list: string[]): Promise<void> => {
    const prev = ignored
    setIgnored(list)
    if (isLatest) {
      try {
        await api.updateIgnored(seasonId, attendanceId, list)
      } catch (e) {
        setIgnored(prev)
        Toast.error((e as Error).message)
      }
    }
  }
  const exportPng = async (): Promise<void> => {
    try {
      const dataUrl = await toPng(exportRef.current!, { pixelRatio: 2, backgroundColor: '#ffffff' })
      const file = await api.savePng(dataUrl, `考勤_${formatDisplay(detail.meta.startTime).slice(0, 10)}.png`)
      if (file) Toast.success(`已导出 ${file}`)
    } catch (e) {
      Toast.error((e as Error).message)
    }
  }
  const exportExcel = async (): Promise<void> => {
    try {
      const file = await api.exportAttendanceExcel(attendanceId, ignored)
      if (file) Toast.success(`已导出 ${file}`)
    } catch (e) {
      Toast.error((e as Error).message)
    }
  }

  return (
    <Space vertical align="start" spacing="loose" style={{ width: '100%' }}>
      <HeroRate rate={stats.rate} caption="全盟出勤率"
        sub={`${formatDisplay(detail.meta.startTime)} ~ ${formatDisplay(detail.meta.endTime)} · 出勤 ${stats.attended}/${stats.eligible} 人`} />
      <Panel delay={60}>
        <PanelTitle icon={<IconHistogram />} extra={
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
            <span>忽略门阀（仅本次）：</span>
            <CheckboxGroup direction="horizontal" value={ignored} onChange={v => toggle(v as string[])} options={allFactions} disabled={!isLatest} />
          </span>
        }>门阀统计</PanelTitle>
        <Table rowKey="faction" pagination={false} dataSource={stats.factions} columns={[
          { title: '门阀', dataIndex: 'faction' },
          { title: '应考勤', dataIndex: 'eligible' },
          { title: '出勤', dataIndex: 'attended' },
          { title: '出勤率', dataIndex: 'rate', render: (v: number) => <RateBar rate={v} /> },
          { title: '平均增加战功（仅出勤者）', dataIndex: 'avgDelta', render: (v: number) => Math.round(v) },
          { title: '缺勤名单', dataIndex: 'absentees', render: (v: string[]) => v.join('、') || '无' }
        ]} />
        {stats.newcomers.length > 0 && <Typography.Text type="tertiary" style={{ display: 'block', marginTop: 12 }}>新增（不计本次）：{stats.newcomers.join('、')}</Typography.Text>}
        {stats.leavers.length > 0 && <Typography.Text type="tertiary" style={{ display: 'block', marginTop: 4 }}>退盟（剔除）：{stats.leavers.join('、')}</Typography.Text>}
        <div className="panel-actions">
          <Button theme="solid" type="primary" icon={<IconDownload />} onClick={exportPng}>生成 PNG 长图</Button>
          <Button theme="solid" icon={<IconFile />} onClick={exportExcel}>生成 Excel</Button>
        </div>
      </Panel>
      <div ref={exportRef} style={{ position: 'fixed', left: -10000, top: 0 }}>
        <ExportView model={model} />
      </div>
    </Space>
  )
}