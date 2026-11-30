import { IconCalendar, IconCalendarClock, IconClose, IconHistogram, IconSave, IconUpload, IconUserGroup } from '@douyinfe/semi-icons'
import { Button, Empty, Input, Layout, Nav, Select, Space, Tag, Toast, Typography } from '@douyinfe/semi-ui'
import { useState } from 'react'
import { api } from './api'
import { useAppState } from './hooks/use-app-state'
import MembersPage from './pages/members-page'
import ResultPage from './pages/result-page'
import SeasonPage from './pages/season-page'
import StatsPage from './pages/stats-page'
import UploadPage from './pages/upload-page'

type PageKey = 'upload' | 'result' | 'stats' | 'members' | 'season'

export default function App(): JSX.Element {
  const state = useAppState()
  const [page, setPage] = useState<PageKey>('upload')
  const [attendanceId, setAttendanceId] = useState<number | null>(null)
  const [resultFrom, setResultFrom] = useState<'upload' | 'stats'>('upload')
  const [newName, setNewName] = useState('')
  const season = state.seasons.find(s => s.id === state.seasonId) ?? null
  const allianceName = state.alliances.find(a => a.id === state.allianceId)?.name ?? ''

  if (!state.ready) return <div className="onboard-wrap"><Empty description="加载中" /></div>

  if (state.allianceId === null) {
    return (
      <div className="onboard-wrap">
        <div className="panel onboard-card">
          <div className="onboard-badge"><IconUserGroup /></div>
          <Typography.Title heading={3} style={{ margin: 0 }}>创建你的同盟</Typography.Title>
          <Typography.Text type="tertiary">上传两份游戏导出的「同盟统计」CSV，自动判定出勤</Typography.Text>
          <Space style={{ marginTop: 8 }}>
            <Input placeholder="同盟名" value={newName} onChange={setNewName} style={{ width: 220 }} />
            <Button theme="solid" type="primary" onClick={async () => {
              if (!newName.trim()) { Toast.warning('请输入同盟名'); return }
              await state.createAlliance(newName.trim())
              setNewName('')
            }}>创建同盟</Button>
          </Space>
        </div>
      </div>
    )
  }

  const backup = async (): Promise<void> => {
    try {
      const file = await api.backupDatabase()
      if (file) Toast.success(`已备份到 ${file}`)
    } catch (e) {
      Toast.error((e as Error).message)
    }
  }

  return (
    <Layout style={{ height: '100vh', background: 'transparent' }}>
      <Layout.Header className="app-header">
        <span className="logo-badge"><IconCalendarClock /></span>
        <strong className="app-title">三战考勤工具</strong>
        <Select value={state.allianceId} onChange={id => state.selectAlliance(id as number)} style={{ width: 180 }}
          optionList={state.alliances.map(a => ({ label: a.name, value: a.id }))} />
        <Select value={state.seasonId ?? undefined} placeholder="无赛季" onChange={id => state.selectSeason(id as number)} style={{ width: 200 }}
          optionList={state.seasons.map(s => ({ label: s.isLatest ? s.name : `${s.name}（归档）`, value: s.id }))} />
        {season && !season.isLatest && <Tag color="grey">归档只读</Tag>}
        <div style={{ flex: 1 }} />
        <Button icon={<IconSave />} onClick={backup}>备份数据</Button>
      </Layout.Header>
      <div className="nav-wrap">
        <Nav mode="horizontal" className="app-nav" selectedKeys={[page === 'result' ? resultFrom : page]} onSelect={d => setPage(d.itemKey as PageKey)}
          items={[
            { itemKey: 'upload', text: '考勤', icon: <IconUpload /> },
            { itemKey: 'stats', text: '统计', icon: <IconHistogram /> },
            { itemKey: 'members', text: '成员', icon: <IconUserGroup /> },
            { itemKey: 'season', text: '赛季', icon: <IconCalendar /> }
          ]} />
        {page === 'result' && (
          <Button className="result-close" theme="borderless" icon={<IconClose size="large" />} title="关闭"
            onClick={() => setPage(resultFrom)} />
        )}
      </div>
      <Layout.Content className="app-content">
        {page === 'upload' && (
          <UploadPage seasonId={state.seasonId} allianceId={state.allianceId} isLatest={season?.isLatest ?? false}
            onCreated={id => { setAttendanceId(id); setResultFrom('upload'); setPage('result') }} />
        )}
        {page === 'result' && attendanceId !== null && state.seasonId !== null && (
          <ResultPage attendanceId={attendanceId} seasonId={state.seasonId} isLatest={season?.isLatest ?? false} allianceName={allianceName} />
        )}
        <div style={{ display: page === 'stats' ? 'block' : 'none' }}>
          {state.seasonId !== null && season && (
            <StatsPage seasonId={state.seasonId} seasonStartTime={season.startTime} isLatest={season.isLatest} allianceName={allianceName}
              active={page === 'stats'} onView={id => { setAttendanceId(id); setResultFrom('stats'); setPage('result') }} />
          )}
        </div>
        {page === 'members' && <MembersPage allianceId={state.allianceId} seasonId={state.seasonId} seasonName={season?.name ?? ''} />}
        {page === 'season' && (
          <SeasonPage allianceId={state.allianceId} seasonId={state.seasonId} seasonStartTime={season?.startTime ?? null}
            isLatest={season?.isLatest ?? false} refreshSeasons={state.refreshSeasons} />
        )}
      </Layout.Content>
    </Layout>
  )
}