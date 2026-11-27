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

export interface Alliance { id: number; name: string }
export interface Season { id: number; allianceId: number; name: string; startTime: string; isLatest: boolean }
export interface NodeMarker { id: number; seasonId: number; name: string; time: string }
export interface Member { id: number; allianceId: number; name: string; status: 'active' | 'left' | 'merged'; mergedIntoId: number | null }
export interface AttendanceMeta { id: number; seasonId: number; startTime: string; endTime: string; ignored: string[]; createdAt: string }
export interface AttendanceDetail { meta: AttendanceMeta; results: MemberResult[]; memberIds: Record<string, number> }
export interface SnapshotRow extends MemberRow { id: number; uploadId: number; memberId: number; fileTime: string }
export interface UploadInput { filename: string; fileTime: string; rawCsv: string; rows: MemberRow[] }
export interface PreviewResult {
  beforeName: string; afterName: string
  beforeTime: string | null; afterTime: string | null
  common: number; newcomers: string[]; leavers: string[]
  beforeRows: MemberRow[]; afterRows: MemberRow[]
}