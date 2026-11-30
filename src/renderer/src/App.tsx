import { IconCalendar, IconCalendarClock, IconClose, IconHistogram, IconSave, IconSetting, IconUpload, IconUserGroup } from '@douyinfe/semi-icons'
import { Button, DatePicker, Empty, Input, Layout, Modal, Nav, Select, Space, Tag, Toast, Typography } from '@douyinfe/semi-ui'
import { useEffect, useState } from 'react'
import type { UpdateStatus } from '../../shared/types'
import { formatLocal } from '../../core/csv'
import { api } from './api'
import { useAppState } from './hooks/use-app-state'
import SettingsPage from './pages/settings-page'
import MembersPage from './pages/members-page'
import ResultPage from './pages/result-page'
import SeasonPage from './pages/season-page'
import StatsPage from './pages/stats-page'
import UploadPage from './pages/upload-page'

type PageKey = 'upload' | 'result' | 'stats' | 'members' | 'season' | 'settings'

const CREATE_ALLIANCE = '__create_alliance__'
const ENTER_SEASON = '__enter_season__'

export default function App(): JSX.Element {
  const state = useAppState()
  const [page, setPage] = useState<PageKey>('upload')
  const [attendanceId, setAttendanceId] = useState<number | null>(null)
  const [resultFrom, setResultFrom] = useState<'upload' | 'stats'>('upload')
  const [viewRaw, setViewRaw] = useState(false)
  const [newName, setNewName] = useState('')
  const [allianceModal, setAllianceModal] = useState(false)
  const [newAllianceName, setNewAllianceName] = useState('')
  const [seasonModal, setSeasonModal] = useState(false)
  const [newSeasonName, setNewSeasonName] = useState('')
  const [newSeasonStart, setNewSeasonStart] = useState<string | null>(null)
  const season = state.seasons.find(s => s.id === state.seasonId) ?? null
  const allianceName = state.alliances.find(a => a.id === state.allianceId)?.name ?? ''

  useEffect(() => {
    let shownVersion: string | null = null
    const showReady = (s: UpdateStatus): void => {
      if (s.state !== 'ready' || shownVersion === s.newVersion) return
      shownVersion = s.newVersion
      Toast.info({
        content: (
          <span>
            新版本 v{s.newVersion} 已就绪，
            <Button theme="borderless" type="primary" size="small" style={{ height: 'auto', padding: 0 }} onClick={() => void api.installUpdate()}>重启安装</Button>
          </span>
        ),
        duration: 10
      })
    }
    // 挂载时补种：下载可能在渲染进程订阅前已完成
    void api.getUpdateStatus().then(showReady).catch(() => {})
    return api.onUpdateStatus(showReady)
  }, [])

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

  const createAlliance = async (): Promise<void> => {
    if (!newAllianceName.trim()) { Toast.warning('请输入同盟名'); return }
    await state.createAlliance(newAllianceName.trim())
    setNewAllianceName('')
    setAllianceModal(false)
  }

  const createSeason = (): void => {
    if (!newSeasonName.trim() || !newSeasonStart) { Toast.warning('请填写赛季名与开始时间'); return }
    const name = newSeasonName.trim()
    const startTime = newSeasonStart
    Modal.confirm({
      title: '进入新赛季',
      content: `创建「${name}」后，当前赛季将自动归档为只读，新赛季需重新上传两份表建立基线。确认进入？`,
      okText: '确认进入',
      onOk: async () => {
        if (state.allianceId === null) return
        try {
          await api.createSeason(state.allianceId, name, startTime)
          Toast.success('已进入新赛季，旧赛季自动归档')
          setSeasonModal(false)
          setNewSeasonName('')
          setNewSeasonStart(null)
          await state.refreshSeasons()
          await state.refreshAlliances()
        } catch (e) {
          Toast.error((e as Error).message)
        }
      }
    })
  }

  return (
    <Layout style={{ height: '100vh', background: 'transparent' }}>
      <Layout.Header className="app-header">
        <span className="logo-badge"><IconCalendarClock /></span>
        <strong className="app-title">三战考勤工具</strong>
        <Select value={state.allianceId} style={{ width: 180 }}
          onChange={id => {
            if (id === CREATE_ALLIANCE) { setAllianceModal(true); return }
            state.selectAlliance(id as number)
          }}
          optionList={[
            ...state.alliances.map(a => ({ label: a.name, value: a.id })),
            { label: '＋ 创建同盟', value: CREATE_ALLIANCE }
          ]} />
        <Select value={state.seasonId ?? undefined} placeholder="无赛季" style={{ width: 200 }}
          onChange={id => {
            if (id === ENTER_SEASON) { setSeasonModal(true); return }
            state.selectSeason(id as number)
          }}
          optionList={[
            ...state.seasons.map(s => ({ label: s.isLatest ? s.name : `${s.name}（归档）`, value: s.id })),
            { label: '＋ 进入新赛季', value: ENTER_SEASON }
          ]} />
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
            { itemKey: 'season', text: '节点', icon: <IconCalendar /> },
            { itemKey: 'settings', text: '设置', icon: <IconSetting /> }
          ]} />
        {page === 'result' && (
          <Button className="result-close" theme="borderless" icon={<IconClose size="large" />} title="关闭"
            onClick={() => setPage(resultFrom)} />
        )}
      </div>
      <Layout.Content className="app-content">
        {page === 'upload' && (
          <UploadPage seasonId={state.seasonId} allianceId={state.allianceId} isLatest={season?.isLatest ?? false}
            onCreated={id => { setAttendanceId(id); setViewRaw(false); setResultFrom('upload'); setPage('result') }} />
        )}
        {page === 'result' && attendanceId !== null && state.seasonId !== null && (
          <ResultPage attendanceId={attendanceId} seasonId={state.seasonId} isLatest={season?.isLatest ?? false} allianceName={allianceName} raw={viewRaw} />
        )}
        <div style={{ display: page === 'stats' ? 'block' : 'none' }}>
          {state.seasonId !== null && season && (
            <StatsPage seasonId={state.seasonId} seasonStartTime={season.startTime} isLatest={season.isLatest} allianceName={allianceName}
              active={page === 'stats'} onView={(id, raw) => { setAttendanceId(id); setViewRaw(raw === true); setResultFrom('stats'); setPage('result') }} />
          )}
        </div>
        {page === 'members' && <MembersPage allianceId={state.allianceId} seasonId={state.seasonId} seasonName={season?.name ?? ''} />}
        {page === 'season' && (
          <SeasonPage seasonId={state.seasonId} seasonStartTime={season?.startTime ?? null} isLatest={season?.isLatest ?? false} />
        )}
        {page === 'settings' && state.allianceId !== null && (
          <SettingsPage alliances={state.alliances} allianceId={state.allianceId}
            seasons={state.seasons} seasonId={state.seasonId}
            onAlliancesChanged={state.refreshAlliances}
            onSeasonsChanged={() => state.refreshSeasons({ selectLatest: false })}
            onDeleted={() => { setAttendanceId(null); setPage(p => p === 'result' ? 'upload' : p) }} />
        )}
      </Layout.Content>
      <Modal title="创建同盟" visible={allianceModal} okText="创建" maskClosable={false}
        onOk={createAlliance} onCancel={() => setAllianceModal(false)}>
        <Input placeholder="同盟名" value={newAllianceName} onChange={setNewAllianceName} style={{ width: '100%' }} />
      </Modal>
      <Modal title="进入新赛季" visible={seasonModal} okText="创建" maskClosable={false}
        onOk={createSeason} onCancel={() => setSeasonModal(false)}>
        <Space vertical style={{ width: '100%' }}>
          <Input placeholder="赛季名（如s2、龙舆争衡等）" value={newSeasonName} onChange={setNewSeasonName} style={{ width: '100%' }} />
          <DatePicker type="dateTime" placeholder="赛季开始时间" style={{ width: '100%' }}
            value={newSeasonStart ? new Date(newSeasonStart) : undefined}
            onChange={d => setNewSeasonStart(d instanceof Date ? formatLocal(d) : null)} />
        </Space>
      </Modal>
    </Layout>
  )
}
