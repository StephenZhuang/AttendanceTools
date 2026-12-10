import Papa from 'papaparse'
import type { MemberRow } from '../shared/types'

export const HEADERS = ['成员', '同盟贡献排行', '本服贡献排行', '贡献本周', '战功本周', '助攻本周', '捐献本周', '贡献总量', '战功总量', '助攻总量', '捐献总量', '势力值', '所属势力', '门阀'] as const

// 编码：UTF-8 BOM 优先，其次严格 UTF-8，失败回退 GBK（浏览器与 Node 均内置 gbk 解码）
export function decodeCsv(buf: Uint8Array): string {
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(buf.subarray(3))
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf)
  } catch {
    return new TextDecoder('gbk').decode(buf)
  }
}

export function parseMembers(csvText: string): MemberRow[] {
  const parsed = Papa.parse<string[]>(csvText.trim(), { skipEmptyLines: true })
  const rows = parsed.data.map(r => r.map(c => c.trim()))
  if (rows.length === 0) throw new Error('表格为空')
  const header = rows[0]
  if (header.length !== HEADERS.length || HEADERS.some((h, i) => header[i] !== h)) {
    throw new Error(`表头不符：应为 14 列「${HEADERS.join(', ')}」`)
  }
  const seen = new Set<string>()
  return rows.slice(1).map((r, idx) => {
    const lineNo = idx + 2
    if (r.length !== HEADERS.length) throw new Error(`第 ${lineNo} 行列数不符（${r.length} 列）`)
    if (seen.has(r[0])) throw new Error(`第 ${lineNo} 行昵称重复：「${r[0]}」`)
    seen.add(r[0])
    const num = (s: string): number => {
      // 跨服转入等暂无数据的成员，导出中数值列可能为空，语义即 0（spec §2）
      if (s === '') return 0
      const n = Number(s)
      if (!Number.isFinite(n)) throw new Error(`第 ${lineNo} 行数值非法：「${s}」`)
      return n
    }
    return {
      name: r[0],
      allianceRank: num(r[1]),
      serverRank: num(r[2]),
      contributionWeek: num(r[3]),
      meritWeek: num(r[4]),
      assistWeek: num(r[5]),
      donationWeek: num(r[6]),
      contributionTotal: num(r[7]),
      meritTotal: num(r[8]),
      assistTotal: num(r[9]),
      donationTotal: num(r[10]),
      power: num(r[11]),
      region: r[12],
      faction: r[13]
    }
  })
}

// 文件名时间 → 本地朴素格式 YYYY-MM-DDTHH:mm:ss
export function parseFileTime(filename: string): string | null {
  const m = filename.match(/(\d{4})年(\d{1,2})月(\d{1,2})日(\d{1,2})时(\d{1,2})分(\d{1,2})秒/)
  if (!m) return null
  const pad = (v: string): string => v.padStart(2, '0')
  return `${m[1]}-${pad(m[2])}-${pad(m[3])}T${pad(m[4])}:${pad(m[5])}:${pad(m[6])}`
}

// 上传的两份表格不分先后：按文件名时间排出较早/较晚；解析失败或时间相同保持传入顺序
export function orderByFileTime<T extends { name: string }>(a: T, b: T): [T, T] {
  const ta = parseFileTime(a.name)
  const tb = parseFileTime(b.name)
  return ta !== null && tb !== null && tb < ta ? [b, a] : [a, b]
}

export function formatLocal(d: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

// 展示用：兼容旧版 UTC ISO 串，统一转本地 YYYY-MM-DD HH:mm:ss
export function formatDisplay(time: string): string {
  const d = new Date(time)
  return Number.isNaN(d.getTime()) ? time : formatLocal(d).replace('T', ' ')
}