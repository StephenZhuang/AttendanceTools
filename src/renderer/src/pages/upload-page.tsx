import { IconEyeOpened, IconFile, IconSearch, IconTickCircle, IconUpload } from '@douyinfe/semi-icons'
import { Button, DatePicker, Descriptions, Modal, Space, Toast, Typography } from '@douyinfe/semi-ui'
import { useEffect, useState } from 'react'
import { formatLocal } from '../../../core/csv'
import type { PreviewResult, UploadInput } from '../../../shared/types'
import { api } from '../api'
import { Panel, PanelTitle } from '../components/ui'

interface Props {
  seasonId: number | null
  allianceId: number
  isLatest: boolean
  onCreated: (id: number) => void
}

export default function UploadPage({ seasonId, allianceId, isLatest, onCreated }: Props): JSX.Element {
  const [fileA, setFileA] = useState<File | null>(null)
  const [fileB, setFileB] = useState<File | null>(null)
  const [preview, setPreview] = useState<PreviewResult | null>(null)
  const [timeEarly, setTimeEarly] = useState<string | null>(null)
  const [timeLate, setTimeLate] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => { setPreview(null) }, [seasonId, allianceId])

  if (seasonId === null) return (
    <Panel><PanelTitle icon={<IconUpload />}>新建考勤</PanelTitle>
      <Typography.Text type="tertiary">当前同盟还没有赛季，请先在顶部赛季切换器选择「＋ 进入新赛季」创建。</Typography.Text></Panel>
  )
  if (!isLatest) return (
    <Panel><PanelTitle icon={<IconUpload />}>新建考勤</PanelTitle>
      <Typography.Text type="tertiary">归档赛季只读，请切换到最新赛季进行考勤。</Typography.Text></Panel>
  )

  const doPreview = async (): Promise<void> => {
    if (!fileA || !fileB) { Toast.warning('请选择两份 CSV'); return }
    setBusy(true)
    try {
      const p = await api.previewAttendance(
        { name: fileA.name, buf: new Uint8Array(await fileA.arrayBuffer()) },
        { name: fileB.name, buf: new Uint8Array(await fileB.arrayBuffer()) }
      )
      setPreview(p)
      setTimeEarly(p.beforeTime)
      setTimeLate(p.afterTime)
      if (!p.beforeTime || !p.afterTime) Toast.warning('文件名时间解析失败，请手动指定时间')
    } catch (e) {
      Toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const confirm = async (): Promise<void> => {
    if (!preview || !timeEarly || !timeLate) { Toast.warning('请补全两份表格的时间'); return }
    setBusy(true)
    try {
      // 前后以时间排序决定，兼容手动修正时间后颠倒的情况
      const entries = [
        { time: timeEarly, input: { filename: preview.beforeName, fileTime: timeEarly, rawCsv: preview.beforeRaw, rows: preview.beforeRows } as UploadInput },
        { time: timeLate, input: { filename: preview.afterName, fileTime: timeLate, rawCsv: preview.afterRaw, rows: preview.afterRows } as UploadInput }
      ].sort((x, y) => x.time.localeCompare(y.time))
      const start = entries[0].time
      const end = entries[1].time
      const doCreate = async (): Promise<void> => {
        try {
          const ignored = await api.getLastIgnored(allianceId)
          const meta = await api.createAttendance(seasonId, start, end, ignored, entries[0].input, entries[1].input)
          Toast.success('考勤已生成')
          onCreated(meta.id)
        } catch (e) {
          Toast.error((e as Error).message)
        }
      }
      const dup = (await api.listAttendances(seasonId)).some(a => a.startTime === start && a.endTime === end)
      if (dup) {
        Modal.confirm({ title: '重复考勤', content: '已存在相同时间区间的考勤，仍要创建吗？', onOk: doCreate })
      } else {
        await doCreate()
      }
    } catch (e) {
      Toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const timePicker = (value: string | null, onChange: (v: string | null) => void): JSX.Element => (
    <DatePicker type="dateTime" value={value ? new Date(value) : undefined}
      onChange={d => onChange(d instanceof Date ? formatLocal(d) : null)} />
  )

  const dropzone = (file: File | null, label: string, onPick: (f: File | null) => void): JSX.Element => (
    <label className={`dropzone${file ? ' filled' : ''}`}>
      <input type="file" accept=".csv" style={{ display: 'none' }}
        onChange={e => { onPick(e.target.files?.[0] ?? null); setPreview(null) }} />
      {file ? <IconTickCircle className="dz-ok" /> : <IconFile className="dz-icon" />}
      <span className="dz-title">{file ? file.name : label}</span>
      <span className="dz-sub">{file ? '点击可重新选择' : '选择顺序不限，自动按文件名判定先后'}</span>
    </label>
  )

  return (
    <Space vertical align="start" spacing="loose" style={{ width: '100%' }}>
      <Panel>
        <PanelTitle icon={<IconUpload />}>新建考勤</PanelTitle>
        <div className="dropzone-row">
          {dropzone(fileA, '第 1 份', setFileA)}
          {dropzone(fileB, '第 2 份', setFileB)}
        </div>
        <div className="panel-actions">
          <Button theme="solid" type="primary" icon={<IconSearch />} loading={busy} onClick={doPreview}>解析预览</Button>
        </div>
      </Panel>
      {preview && (
        <Panel delay={80}>
          <PanelTitle icon={<IconEyeOpened />} tint="cyan">解析结果</PanelTitle>
          <Descriptions row data={[
            { key: '共同成员', value: `${preview.common} 人` },
            { key: '新增（不计本次）', value: preview.newcomers.join('、') || '无' },
            { key: '退盟（剔除）', value: preview.leavers.join('、') || '无' }
          ]} />
          <div className="time-row">
            <span>较早：{preview.beforeName} 时间：</span>{timePicker(timeEarly, setTimeEarly)}
            <span>较晚：{preview.afterName} 时间：</span>{timePicker(timeLate, setTimeLate)}
          </div>
          <div className="panel-actions">
            <Button theme="solid" type="primary" size="large" icon={<IconTickCircle />} loading={busy} onClick={confirm}>确认生成考勤</Button>
          </div>
        </Panel>
      )}
    </Space>
  )
}