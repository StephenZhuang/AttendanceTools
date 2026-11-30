import { IconDownload, IconFile, IconHistogram, IconStar, IconUserGroup } from '@douyinfe/semi-icons'
import { Button, CheckboxGroup, Modal, Space, Spin, Toast, Typography } from '@douyinfe/semi-ui'
import { toPng } from 'html-to-image'
import { useEffect, useRef, useState } from 'react'
import { aggregateAttendance } from '../../../core/stats'
import { formatDisplay } from '../../../core/csv'
import type { AttendanceDetail } from '../../../shared/types'
import { api } from '../api'
import AbsenteeCard from '../components/absentee-card'
import { buildMeritRows, buildRateRows, sortedAbsenteeFactions } from '../components/attendance-blocks'
import ExportView from '../components/export-view'
import RankRows from '../components/rank-rows'
import { HeroRate, Panel, PanelTitle } from '../components/ui'

interface Props { attendanceId: number; seasonId: number; isLatest: boolean; allianceName: string; raw: boolean }

export default function ResultPage({ attendanceId, seasonId, isLatest, allianceName, raw }: Props): JSX.Element {
  const [detail, setDetail] = useState<AttendanceDetail | null>(null)
  const [ignored, setIgnored] = useState<string[]>([])
  const [pngUrl, setPngUrl] = useState<string | null>(null)
  const exportRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    api.getAttendanceDetail(attendanceId, raw)
      .then(d => { setDetail(d); setIgnored(d.meta.ignored) })
      .catch(e => Toast.error((e as Error).message))
  }, [attendanceId, raw])

  if (!detail) return <Spin />
  const stats = aggregateAttendance(detail.results, ignored)
  const allFactions = [...new Set(detail.results.map(r => r.faction))]
  const subtitle = detail.meta.mergeCount > 1
    ? `${formatDisplay(detail.meta.startTime)} ~ ${formatDisplay(detail.meta.endTime)}（合并 ${detail.meta.mergeCount} 份考勤）`
    : `${formatDisplay(detail.meta.startTime)} ~ ${formatDisplay(detail.meta.endTime)}`
  const absenteeFactions = sortedAbsenteeFactions(stats.factions)
  const model = { kind: 'attendance' as const, title: allianceName ? `${allianceName} · 考勤报告` : '考勤报告', subtitle, ignored, stats }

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
  const exportPng = async (): Promise<void> => {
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
    try {
      const file = await api.exportAttendanceExcel(attendanceId, ignored)
      if (file) Toast.success(`已导出 ${file}`)
    } catch (e) {
      Toast.error((e as Error).message)
    }
  }

  return (
    <Space vertical align="start" spacing="loose" style={{ width: '100%' }}>
      <HeroRate
        rate={stats.rate}
        caption="全盟出勤率"
        sub={subtitle}
        side={[
          { label: '应勤人数', value: stats.eligible },
          { label: '出勤', value: stats.attended },
          { label: '缺勤', value: stats.eligible - stats.attended }
        ]}
      />
      <Panel delay={60}>
        <div className="result-toolbar">
          <span className="toolbar-label">忽略门阀</span>
          <CheckboxGroup direction="horizontal" value={ignored} onChange={v => toggle(v as string[])} options={allFactions} disabled={!isLatest || raw} />
          <span style={{ flex: 1 }} />
          {!raw && (
            <>
              <Button theme="solid" type="primary" icon={<IconDownload />} onClick={exportPng}>生成 PNG 长图</Button>
              <Button theme="solid" icon={<IconFile />} onClick={exportExcel}>生成 Excel</Button>
            </>
          )}
        </div>
      </Panel>
      <div className="charts-grid">
        <Panel delay={90}>
          <PanelTitle icon={<IconHistogram />}>门阀出勤率</PanelTitle>
          <RankRows rows={buildRateRows(stats.factions)} />
        </Panel>
        <Panel delay={120}>
          <PanelTitle icon={<IconStar />} tint="cyan">门阀新增战功</PanelTitle>
          <RankRows rows={buildMeritRows(stats.factions)} />
        </Panel>
      </div>
      <Panel delay={150}>
        <PanelTitle icon={<IconUserGroup />} tint="amber">缺勤名单</PanelTitle>
        {absenteeFactions.length > 0 ? (
          <div className="absentee-grid">
            {absenteeFactions.map(f => <AbsenteeCard key={f.faction} faction={f} />)}
          </div>
        ) : (
          <Typography.Text type="tertiary">无</Typography.Text>
        )}
        {(stats.newcomers.length > 0 || stats.leavers.length > 0) && (
          <div className="result-footnote">
            {stats.newcomers.length > 0 && <span>新增：{stats.newcomers.join('、')}</span>}
            {stats.leavers.length > 0 && <span>退盟：{stats.leavers.join('、')}</span>}
          </div>
        )}
      </Panel>
      <div style={{ position: 'fixed', left: -10000, top: 0 }}>
        <div ref={exportRef}>
          <ExportView model={model} />
        </div>
      </div>
      <Modal title="考勤长图" visible={pngUrl !== null} onCancel={() => setPngUrl(null)} footer={null} width={620}
        bodyStyle={{ maxHeight: '72vh', overflow: 'auto' }}>
        {pngUrl && <img src={pngUrl} alt="考勤长图" style={{ width: '100%', display: 'block', borderRadius: 8 }} />}
      </Modal>
    </Space>
  )
}
