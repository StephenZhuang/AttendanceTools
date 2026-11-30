import { IconBook, IconCalendar, IconChevronRight, IconRefresh, IconUserGroup } from '@douyinfe/semi-icons'
import { Button, Input, Modal, SideSheet, Space, Table, Tag, Toast } from '@douyinfe/semi-ui'
import { useEffect, useState } from 'react'
import { formatDisplay } from '../../../core/csv'
import type { Alliance, Season, UpdateStatus } from '../../../shared/types'
import { api } from '../api'
import { Panel } from '../components/ui'

interface Props {
  alliances: Alliance[]
  allianceId: number
  seasons: Season[]
  seasonId: number | null
  onAlliancesChanged: () => Promise<void>
  onSeasonsChanged: () => Promise<void>
  onDeleted: () => void
}

type RenameTarget = { type: 'alliance' | 'season'; id: number; name: string }
type DeleteTarget =
  | { type: 'alliance'; id: number; name: string; seasons: number; attendances: number; members: number }
  | { type: 'season'; id: number; name: string; attendances: number }

function updateStatusText(s: UpdateStatus | null): string {
  if (s === null) return ''
  switch (s.state) {
    case 'idle': return ''
    case 'checking': return '检查中…'
    case 'up-to-date': return '已是最新'
    case 'downloading': return `下载中 ${s.percent}%`
    case 'ready': return `新版本 v${s.newVersion} 已就绪`
    case 'error': return '检查失败'
  }
}

export default function SettingsPage({ alliances, allianceId, seasons, seasonId, onAlliancesChanged, onSeasonsChanged, onDeleted }: Props): JSX.Element {
  const [sheet, setSheet] = useState<'alliance' | 'season' | null>(null)
  const [renaming, setRenaming] = useState<RenameTarget | null>(null)
  const [renameInput, setRenameInput] = useState('')
  const [deleting, setDeleting] = useState<DeleteTarget | null>(null)
  const [confirmInput, setConfirmInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [updateVisible, setUpdateVisible] = useState(false)
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus | null>(null)

  const openRename = (target: RenameTarget): void => {
    setRenaming(target)
    setRenameInput(target.name)
  }

  const submitRename = async (): Promise<void> => {
    if (renaming === null || busy) return
    const name = renameInput.trim()
    if (!name) { Toast.warning('请输入名称'); return }
    setBusy(true)
    try {
      if (renaming.type === 'alliance') {
        await api.renameAlliance(renaming.id, name)
        await onAlliancesChanged()
      } else {
        await api.renameSeason(renaming.id, name)
        await onSeasonsChanged()
      }
      Toast.success('已改名')
      setRenaming(null)
    } catch (e) {
      Toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const submitDelete = async (): Promise<void> => {
    if (deleting === null || busy) return
    if (confirmInput.trim() !== deleting.name) { Toast.warning('输入的名称不一致'); return }
    setBusy(true)
    try {
      if (deleting.type === 'alliance') {
        await api.deleteAlliance(deleting.id)
        await onAlliancesChanged()
      } else {
        await api.deleteSeason(deleting.id)
        // 删赛季会改变同盟的赛季数/考勤次数计数，顶表需一并刷新
        await onSeasonsChanged()
        await onAlliancesChanged()
      }
      Toast.success('已删除')
      setDeleting(null)
      onDeleted()
    } catch (e) {
      Toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const openManual = async (): Promise<void> => {
    try {
      await api.openUserManual()
    } catch (e) {
      Toast.error((e as Error).message)
    }
  }

  const deleteSummary = deleting === null ? ''
    : deleting.type === 'alliance'
      ? `将删除「${deleting.name}」及其 ${deleting.seasons} 个赛季、${deleting.attendances} 次考勤记录、${deleting.members} 名成员档案，不可恢复。输入同盟名确认：`
      : `将删除「${deleting.name}」及其 ${deleting.attendances} 次考勤记录（含已删除的留档），不可恢复。输入赛季名确认：`

  // 进入页面刷新一次：上传/删考勤、成员合并、建赛季等流程不会刷新这两份列表。
  // onSeasonsChanged 是 App 的内联箭头函数，每次渲染都变；故依赖留空，避免循环刷新。
  useEffect(() => {
    void onAlliancesChanged()
    void onSeasonsChanged()
  }, [])

  useEffect(() => {
    void api.getUpdateStatus().then(setUpdateStatus).catch(e => Toast.error((e as Error).message))
    return api.onUpdateStatus(setUpdateStatus)
  }, [])

  const menuItems: { key: string; icon: JSX.Element; tint: string; text: string; onClick: () => void }[] = [
    { key: 'alliance', icon: <IconUserGroup />, tint: 'green', text: '同盟管理', onClick: () => setSheet('alliance') },
    { key: 'season', icon: <IconCalendar />, tint: 'violet', text: '赛季管理', onClick: () => setSheet('season') },
    { key: 'manual', icon: <IconBook />, tint: 'cyan', text: '用户使用手册', onClick: () => { void openManual() } },
    { key: 'update', icon: <IconRefresh />, tint: 'amber', text: '软件更新', onClick: () => setUpdateVisible(true) }
  ]

  return (
    <>
      <Panel>
        <div className="settings-menu">
          {menuItems.map(item => (
            <button key={item.key} type="button" className="settings-item" onClick={item.onClick}>
              <span className={`chip chip-${item.tint}`}>{item.icon}</span>
              <span className="settings-item-label">{item.text}</span>
              <IconChevronRight className="settings-item-arrow" />
            </button>
          ))}
        </div>
      </Panel>
      <SideSheet title="同盟管理" visible={sheet === 'alliance'} width={720} onCancel={() => setSheet(null)}>
        <Table rowKey="id" pagination={false} dataSource={alliances}
          columns={[
            {
              title: '同盟', dataIndex: 'name',
              render: (v: string, a: Alliance) => (
                <Space>{v}{a.id === allianceId && <Tag color="blue">当前</Tag>}</Space>
              )
            },
            { title: '赛季数', dataIndex: 'seasonCount' },
            { title: '成员数', dataIndex: 'memberCount' },
            {
              title: '操作',
              render: (_: unknown, a: Alliance) => (
                <Space>
                  <Button size="small" onClick={() => openRename({ type: 'alliance', id: a.id, name: a.name })}>改名</Button>
                  <Button size="small" type="danger" onClick={() => {
                    setConfirmInput('')
                    setDeleting({ type: 'alliance', id: a.id, name: a.name, seasons: a.seasonCount, attendances: a.attendanceCount, members: a.memberCount })
                  }}>删除</Button>
                </Space>
              )
            }
          ]} />
      </SideSheet>
      <SideSheet title="赛季管理" visible={sheet === 'season'} width={720} onCancel={() => setSheet(null)}>
        <Table rowKey="id" pagination={false} dataSource={seasons}
          columns={[
            {
              title: '赛季', dataIndex: 'name',
              render: (v: string, s: Season) => (
                <Space>{v}{s.id === seasonId && <Tag color="blue">当前</Tag>}</Space>
              )
            },
            { title: '开始时间', dataIndex: 'startTime', render: (v: string) => formatDisplay(v) },
            {
              title: '状态', dataIndex: 'isLatest',
              render: (v: boolean) => v ? <Tag color="green">最新</Tag> : <Tag color="grey">归档</Tag>
            },
            { title: '考勤次数', dataIndex: 'attendanceCount' },
            {
              title: '操作',
              render: (_: unknown, s: Season) => (
                <Space>
                  <Button size="small" onClick={() => openRename({ type: 'season', id: s.id, name: s.name })}>改名</Button>
                  <Button size="small" type="danger" onClick={() => {
                    setConfirmInput('')
                    setDeleting({ type: 'season', id: s.id, name: s.name, attendances: s.attendanceCount })
                  }}>删除</Button>
                </Space>
              )
            }
          ]} />
      </SideSheet>
      <SideSheet title="软件更新" visible={updateVisible} width={420} onCancel={() => setUpdateVisible(false)}>
        <Space vertical align="start" style={{ width: '100%' }}>
          <span>版本 {updateStatus?.currentVersion ?? ''}</span>
          <span style={{ minHeight: 20 }}>{updateStatusText(updateStatus)}</span>
          <Space>
            <Button
              disabled={updateStatus === null || updateStatus.state === 'checking' || updateStatus.state === 'downloading' || updateStatus.state === 'ready'}
              onClick={() => void api.checkForUpdates()}
            >检查更新</Button>
            {updateStatus?.state === 'ready' && (
              <Button theme="solid" type="primary" onClick={() => void api.installUpdate()}>重启安装</Button>
            )}
          </Space>
        </Space>
      </SideSheet>
      <Modal title={renaming?.type === 'alliance' ? '同盟改名' : '赛季改名'} visible={renaming !== null} okText="保存"
        maskClosable={false} confirmLoading={busy} okButtonProps={{ disabled: busy }}
        onOk={() => { void submitRename() }} onCancel={() => setRenaming(null)}>
        <Input value={renameInput} onChange={setRenameInput} style={{ width: '100%' }} />
      </Modal>
      <Modal title={deleting?.type === 'alliance' ? '删除同盟' : '删除赛季'} visible={deleting !== null} okText="删除" okType="danger"
        maskClosable={false} confirmLoading={busy} okButtonProps={{ disabled: busy }}
        onOk={() => { void submitDelete() }} onCancel={() => setDeleting(null)}>
        <Space vertical align="start" style={{ width: '100%' }}>
          <span>{deleteSummary}</span>
          <Input value={confirmInput} onChange={setConfirmInput} style={{ width: '100%' }} />
        </Space>
      </Modal>
    </>
  )
}
