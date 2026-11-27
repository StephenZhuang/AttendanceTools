import { Button, DatePicker, Descriptions, Modal, Space, Toast, Typography } from '@douyinfe/semi-ui'
import { useEffect, useState } from 'react'
import { formatLocal } from '../../../core/csv'
import type { PreviewResult, UploadInput } from '../../../shared/types'
import { api } from '../api'

interface Props {
  seasonId: number | null
  allianceId: number
  isLatest: boolean
  onCreated: (id: number) => void
}

export default function UploadPage({ seasonId, allianceId, isLatest, onCreated }: Props): JSX.Element {
  const [beforeFile, setBeforeFile] = useState<File | null>(null)
  const [afterFile, setAfterFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<PreviewResult | null>(null)
  const [timeA, setTimeA] = useState<string | null>(null)
  const [timeB, setTimeB] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => { setPreview(null) }, [seasonId, allianceId])

  if (seasonId === null) return <Typography.Text>当前同盟还没有赛季，请先到「赛季」页创建。</Typography.Text>
  if (!isLatest) return <Typography.Text>归档赛季只读，请切换到最新赛季进行考勤。</Typography.Text>

  const doPreview = async (): Promise<void> => {
    if (!beforeFile || !afterFile) { Toast.warning('请选择两份 CSV'); return }
    setBusy(true)
    try {
      const p = await api.previewAttendance(
        { name: beforeFile.name, buf: new Uint8Array(await beforeFile.arrayBuffer()) },
        { name: afterFile.name, buf: new Uint8Array(await afterFile.arrayBuffer()) }
      )
      setPreview(p)
      setTimeA(p.beforeTime)
      setTimeB(p.afterTime)
      if (!p.beforeTime || !p.afterTime) Toast.warning('文件名时间解析失败，请手动指定时间')
    } catch (e) {
      Toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const confirm = async (): Promise<void> => {
    if (!preview || !timeA || !timeB) { Toast.warning('请补全两份表格的时间'); return }
    setBusy(true)
    try {
      // 前后以时间排序决定，而非选择顺序
      const entries = [
        { time: timeA, input: { filename: preview.beforeName, fileTime: timeA, rawCsv: preview.beforeRaw, rows: preview.beforeRows } as UploadInput },
        { time: timeB, input: { filename: preview.afterName, fileTime: timeB, rawCsv: preview.afterRaw, rows: preview.afterRows } as UploadInput }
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

  return (
    <Space vertical align="start" spacing="loose" style={{ width: '100%' }}>
      <Typography.Title heading={4}>新建考勤</Typography.Title>
      <Space>
        <label>较早一份：<input type="file" accept=".csv" onChange={e => { setBeforeFile(e.target.files?.[0] ?? null); setPreview(null) }} /></label>
        <label>较晚一份：<input type="file" accept=".csv" onChange={e => { setAfterFile(e.target.files?.[0] ?? null); setPreview(null) }} /></label>
        <Button theme="solid" loading={busy} onClick={doPreview}>解析预览</Button>
      </Space>
      {preview && (
        <>
          <Descriptions row data={[
            { key: '共同成员', value: `${preview.common} 人` },
            { key: '新增（不计本次）', value: preview.newcomers.join('、') || '无' },
            { key: '退盟（剔除）', value: preview.leavers.join('、') || '无' }
          ]} />
          <Space>
            <span>{preview.beforeName} 时间：</span>{timePicker(timeA, setTimeA)}
            <span>{preview.afterName} 时间：</span>{timePicker(timeB, setTimeB)}
          </Space>
          <Button theme="solid" type="primary" loading={busy} onClick={confirm}>确认生成考勤</Button>
        </>
      )}
    </Space>
  )
}