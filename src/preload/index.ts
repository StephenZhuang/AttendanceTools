import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { UPDATE_STATUS_CHANNEL, type Api, type UpdateBridge, type UpdateStatus } from '../shared/types'

type AsyncApi = { [K in keyof Api]: (...args: Parameters<Api[K]>) => Promise<Awaited<ReturnType<Api[K]>>> }

const METHODS: (keyof Api)[] = [
  'listAlliances', 'createAlliance', 'renameAlliance', 'deleteAlliance', 'getSetting', 'setSetting',
  'listSeasons', 'createSeason', 'renameSeason', 'deleteSeason', 'listNodes', 'saveNode', 'deleteNode',
  'previewAttendance', 'createAttendance', 'listAttendances', 'getAttendanceDetail',
  'updateIgnored', 'deleteAttendance', 'mergeAttendances', 'unmergeAttendance', 'getLastIgnored',
  'listMembers', 'getMemberSnapshots', 'mergeMembers', 'getSeasonMemberHistories', 'getRangeStats',
  'copyPng', 'copyText', 'exportAttendanceExcel', 'exportRangeExcel', 'backupDatabase', 'openUserManual',
  'getUpdateStatus', 'checkForUpdates', 'installUpdate'
]

const api = Object.fromEntries(
  METHODS.map(m => [m, (...args: unknown[]) => ipcRenderer.invoke(`api:${m}`, ...args)])
) as AsyncApi

const onUpdateStatus: UpdateBridge['onUpdateStatus'] = cb => {
  const listener = (_e: IpcRendererEvent, status: UpdateStatus): void => cb(status)
  ipcRenderer.on(UPDATE_STATUS_CHANNEL, listener)
  return () => { ipcRenderer.removeListener(UPDATE_STATUS_CHANNEL, listener) }
}

const bridge: AsyncApi & UpdateBridge = { ...api, onUpdateStatus }

contextBridge.exposeInMainWorld('api', bridge)
