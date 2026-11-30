// 领域类型唯一事实源：主进程、渲染进程、测试共用
export interface MemberRow {
  name: string
  allianceRank: number
  serverRank: number
  contributionWeek: number
  meritWeek: number
  assistWeek: number
  donationWeek: number
  contributionTotal: number
  meritTotal: number
  assistTotal: number
  donationTotal: number
  power: number
  region: string
  faction: string
}

export type AttendanceStatus = 'attended' | 'absent' | 'new' | 'left'

export type MemberAttendanceStatus = 'attended' | 'absent' | 'new' | 'left' | 'ignored' | 'none'

export interface MemberHistoryEntry {
  attendanceId: number
  startTime: string
  endTime: string
  status: MemberAttendanceStatus
  mergeCount: number
}

export interface MemberResult {
  name: string
  faction: string
  meritBefore: number | null
  meritAfter: number | null
  delta: number | null
  status: AttendanceStatus
}

export interface FactionStats {
  faction: string
  eligible: number
  attended: number
  rate: number
  avgDelta: number
  absentees: string[]
}

export interface AttendanceStats {
  eligible: number
  attended: number
  rate: number
  factions: FactionStats[]
  newcomers: string[]
  leavers: string[]
}

export interface TimeRange {
  start: string
  end: string
}

export interface MemberStatRow {
  memberId: number
  name: string
  faction: string
  eligible: number
  attended: number
  rate: number
}

export interface FactionSeasonRow {
  faction: string
  rate: number
  attendances: number
}

export interface RangeStats {
  attendanceCount: number
  allianceRate: number
  members: MemberStatRow[]
  factions: FactionSeasonRow[]
}

export interface Alliance { id: number; name: string; seasonCount: number; memberCount: number; attendanceCount: number }
export interface Season { id: number; allianceId: number; name: string; startTime: string; isLatest: boolean; attendanceCount: number }
export interface NodeMarker { id: number; seasonId: number; name: string; time: string }
export interface Member { id: number; allianceId: number; name: string; status: 'active' | 'left' | 'merged'; mergedIntoId: number | null }
export interface AttendanceMeta { id: number; seasonId: number; startTime: string; endTime: string; ignored: string[]; createdAt: string; mergeGroupId: number | null; mergeCount: number }
export interface AttendanceDetail { meta: AttendanceMeta; results: MemberResult[]; memberIds: Record<string, number> }
export interface SnapshotRow extends MemberRow { id: number; uploadId: number; memberId: number; fileTime: string }
export interface UploadInput { filename: string; fileTime: string; rawCsv: string; rows: MemberRow[] }
export interface PreviewResult {
  beforeName: string; afterName: string
  beforeTime: string | null; afterTime: string | null
  common: number; newcomers: string[]; leavers: string[]
  beforeRows: MemberRow[]; afterRows: MemberRow[]
  beforeRaw: string; afterRaw: string
}

// 自动更新状态（主进程推送，spec §11）
export const UPDATE_STATUS_CHANNEL = 'update:status'

// 渲染进程订阅更新状态的桥接方法（preload 暴露）
export interface UpdateBridge {
  onUpdateStatus(cb: (status: UpdateStatus) => void): () => void
}

export type UpdateStatus =
  | { state: 'idle'; currentVersion: string }
  | { state: 'checking'; currentVersion: string }
  | { state: 'up-to-date'; currentVersion: string }
  | { state: 'downloading'; currentVersion: string; newVersion: string; percent: number }
  | { state: 'ready'; currentVersion: string; newVersion: string }
  | { state: 'error'; currentVersion: string }

export type UpdateEvent =
  | { type: 'checking' }
  | { type: 'not-available' }
  | { type: 'available'; newVersion: string }
  | { type: 'progress'; percent: number }
  | { type: 'downloaded'; newVersion: string }
  | { type: 'error' }

// IPC 契约：主进程实现 Api，preload 包装为 Promise 版暴露 window.api
export interface Api {
  listAlliances(): Alliance[]
  createAlliance(name: string): Alliance
  renameAlliance(id: number, name: string): void
  deleteAlliance(id: number): void
  getSetting(key: string): string | null
  setSetting(key: string, value: string): void
  listSeasons(allianceId: number): Season[]
  createSeason(allianceId: number, name: string, startTime: string): Season
  renameSeason(seasonId: number, name: string): void
  deleteSeason(seasonId: number): void
  listNodes(seasonId: number): NodeMarker[]
  saveNode(seasonId: number, id: number | null, name: string, time: string): NodeMarker
  deleteNode(seasonId: number, id: number): void
  previewAttendance(a: { name: string; buf: Uint8Array }, b: { name: string; buf: Uint8Array }): PreviewResult
  createAttendance(seasonId: number, startTime: string, endTime: string, ignored: string[], before: UploadInput, after: UploadInput): AttendanceMeta
  listAttendances(seasonId: number): AttendanceMeta[]
  getAttendanceDetail(id: number, raw?: boolean): AttendanceDetail
  updateIgnored(seasonId: number, id: number, ignored: string[]): void
  deleteAttendance(seasonId: number, id: number): void
  mergeAttendances(seasonId: number, ids: number[]): void
  unmergeAttendance(seasonId: number, id: number): void
  getLastIgnored(allianceId: number): string[]
  listMembers(allianceId: number): Member[]
  getMemberSnapshots(memberId: number): SnapshotRow[]
  getSeasonMemberHistories(seasonId: number): Record<number, MemberHistoryEntry[]>
  mergeMembers(oldId: number, targetId: number): void
  getRangeStats(seasonId: number, range: TimeRange): RangeStats
  copyPng(dataUrl: string): void
  copyText(text: string): void
  exportAttendanceExcel(attendanceId: number, ignored: string[]): Promise<string | null>
  exportRangeExcel(seasonId: number, range: TimeRange, label: string): Promise<string | null>
  backupDatabase(): Promise<string | null>
  openUserManual(): Promise<void>
  getUpdateStatus(): UpdateStatus
  checkForUpdates(): void
  installUpdate(): void
}