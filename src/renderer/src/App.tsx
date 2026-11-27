import { Button, Empty, Input, Layout, Nav, Select, Space, Tag, Toast } from '@douyinfe/semi-ui'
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
  const [newName, setNewName] = useState('')
  const season = state.seasons.find(s => s.id === state.seasonId) ?? null

  if (!state.ready) return <Empty description="加载中" />

  if (state.allianceId === null) {
    return (
      <Layout style={{ height: '100vh', padding: 48 }}>
        <Empty description="还没有同盟，先创建一个">
          <Space>
            <Input placeholder="同盟名" value={newName} onChange={setNewName} style={{ width: 240 }} />
            <Button theme="solid" onClick={async () => {
              if (!newName.trim()) { Toast.warning('请输入同盟名'); return }
              await state.createAlliance(newName.trim())
              setNewName('')
            }}>创建同盟</Button>
          </Space>
        </Empty>
      </Layout>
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
    <Layout style={{ height: '100vh' }}>
      <Layout.Header style={{ padding: '12px 24px', display: 'flex', alignItems: 'center', gap: 16 }}>
        <strong>三战考勤工具</strong>
        <Select value={state.allianceId} onChange={id => state.selectAlliance(id as number)} style={{ width: 180 }}
          optionList={state.alliances.map(a => ({ label: a.name, value: a.id }))} />
        <Select value={state.seasonId ?? undefined} placeholder="无赛季" onChange={id => state.selectSeason(id as number)} style={{ width: 200 }}
          optionList={state.seasons.map(s => ({ label: s.isLatest ? s.name : `${s.name}（归档）`, value: s.id }))} />
        {season && !season.isLatest && <Tag color="grey">归档只读</Tag>}
        <div style={{ flex: 1 }} />
        <Button onClick={backup}>备份数据</Button>
      </Layout.Header>
      <Nav mode="horizontal" selectedKeys={[page]} onSelect={d => setPage(d.itemKey as PageKey)}
        items={[
          { itemKey: 'upload', text: '考勤' },
          { itemKey: 'stats', text: '统计' },
          { itemKey: 'members', text: '成员' },
          { itemKey: 'season', text: '赛季' }
        ]} />
      <Layout.Content style={{ padding: 24, overflow: 'auto' }}>
        {page === 'upload' && (
          <UploadPage seasonId={state.seasonId} allianceId={state.allianceId} isLatest={season?.isLatest ?? false}
            onCreated={id => { setAttendanceId(id); setPage('result') }} />
        )}
        {page === 'result' && attendanceId !== null && state.seasonId !== null && (
          <ResultPage attendanceId={attendanceId} seasonId={state.seasonId} isLatest={season?.isLatest ?? false} />
        )}
        {page === 'stats' && state.seasonId !== null && season && (
          <StatsPage seasonId={state.seasonId} seasonStartTime={season.startTime} isLatest={season.isLatest}
            onView={id => { setAttendanceId(id); setPage('result') }} />
        )}
        {page === 'members' && <MembersPage allianceId={state.allianceId} />}
        {page === 'season' && (
          <SeasonPage allianceId={state.allianceId} seasonId={state.seasonId} seasonStartTime={season?.startTime ?? null}
            isLatest={season?.isLatest ?? false} refreshSeasons={state.refreshSeasons} />
        )}
      </Layout.Content>
    </Layout>
  )
}