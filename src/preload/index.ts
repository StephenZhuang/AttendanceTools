import { contextBridge, ipcRenderer } from 'electron'
import type { Api } from '../shared/types'

type AsyncApi = { [K in keyof Api]: (...args: Parameters<Api[K]>) => Promise<Awaited<ReturnType<Api[K]>>> }

const METHODS: (keyof Api)[] = [
  'listAlliances', 'createAlliance', 'renameAlliance', 'deleteAlliance', 'getSetting', 'setSetting',
  'listSeasons', 'createSeason', 'renameSeason', 'deleteSeason', 'listNodes', 'saveNode', 'deleteNode',
  'previewAttendance', 'createAttendance', 'listAttendances', 'getAttendanceDetail',
  'updateIgnored', 'deleteAttendance', 'mergeAttendances', 'unmergeAttendance', 'getLastIgnored',
  'listMembers', 'getMemberSnapshots', 'mergeMembers', 'getSeasonMemberHistories', 'getRangeStats',
  'copyPng', 'copyText', 'exportAttendanceExcel', 'exportRangeExcel', 'backupDatabase', 'openUserManual'
]

const api = Object.fromEntries(
  METHODS.map(m => [m, (...args: unknown[]) => ipcRenderer.invoke(`api:${m}`, ...args)])
) as AsyncApi

contextBridge.exposeInMainWorld('api', api)