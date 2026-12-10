import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import iconv from 'iconv-lite'
import { describe, expect, it } from 'vitest'
import { HEADERS, decodeCsv, formatDisplay, formatLocal, orderByFileTime, parseFileTime, parseMembers } from './csv'

const samplesDir = fileURLToPath(new URL('../../samples', import.meta.url))
const files = fs.readdirSync(samplesDir).filter(f => f.endsWith('.csv')).sort()
const beforeBuf = new Uint8Array(fs.readFileSync(path.join(samplesDir, files[0])))
const afterBuf = new Uint8Array(fs.readFileSync(path.join(samplesDir, files[1])))

describe('decodeCsv', () => {
  it('UTF-8 BOM 真实样例解码后不含 BOM', () => {
    const text = decodeCsv(beforeBuf)
    expect(text.startsWith('成员')).toBe(true)
  })
  it('GBK 编码兼容', () => {
    const text = decodeCsv(beforeBuf)
    const gbk = new Uint8Array(iconv.encode(text, 'gbk'))
    expect(decodeCsv(gbk)).toBe(text)
  })
  it('无 BOM 的纯 UTF-8 也能解码', () => {
    const text = decodeCsv(beforeBuf)
    const noBom = new Uint8Array(Buffer.from(text, 'utf-8'))
    expect(decodeCsv(noBom)).toBe(text)
  })
})

describe('parseMembers', () => {
  it('真实样例解析出 256 名成员、14 列全字段', () => {
    const rows = parseMembers(decodeCsv(beforeBuf))
    expect(rows.length).toBe(256)
    const first = rows.find(r => r.name === '无极可达鸭')!
    expect(first.meritTotal).toBe(6888017)
    expect(first.faction).toBe('天柚无极')
    expect(first.region).toBe('襄阳')
    expect(first.power).toBe(45590)
  })
  it('表头不符时报错', () => {
    const text = decodeCsv(beforeBuf).replace('战功总量', '战功总量X')
    expect(() => parseMembers(text)).toThrow(/表头不符/)
  })
  it('空表报错', () => {
    expect(() => parseMembers('')).toThrow(/为空/)
  })
  it('重复昵称报错', () => {
    const text = decodeCsv(beforeBuf)
    const lines = text.split('\n')
    expect(() => parseMembers([lines[0], lines[1], lines[1]].join('\n'))).toThrow(/重复/)
  })
  it('空数值单元格按 0 处理（跨服转入等暂无数据）', () => {
    const text = decodeCsv(beforeBuf)
    const lines = text.split('\n')
    const cells = lines[1].split(',')
    cells[2] = ''
    cells[8] = ' '
    const row = parseMembers([lines[0], cells.join(',')].join('\n'))[0]
    expect(row.serverRank).toBe(0)
    expect(row.meritTotal).toBe(0)
  })
  it('列数不符报错', () => {
    const text = decodeCsv(beforeBuf)
    const lines = text.split('\n')
    expect(() => parseMembers([lines[0], lines[1] + ',额外'].join('\n'))).toThrow(/列数不符/)
  })
  it('数值非法报错', () => {
    const text = decodeCsv(beforeBuf)
    const lines = text.split('\n')
    const cells = lines[1].split(',')
    cells[8] = 'abc'
    expect(() => parseMembers([lines[0], cells.join(',')].join('\n'))).toThrow(/数值非法/)
  })
})

describe('parseFileTime', () => {
  it('从真实文件名解析时间', () => {
    expect(parseFileTime(files[0])).toBe('2026-11-27T08:52:05')
    expect(parseFileTime(files[1])).toBe('2026-11-27T09:07:58')
  })
  it('解析失败返回 null（手动兜底）', () => {
    expect(parseFileTime('随便改的名字.csv')).toBeNull()
  })
})

describe('orderByFileTime', () => {
  const early = { name: files[0] }
  const late = { name: files[1] }
  it('与传入顺序无关，按文件名时间排出较早/较晚', () => {
    expect(orderByFileTime(late, early)).toEqual([early, late])
    expect(orderByFileTime(early, late)).toEqual([early, late])
  })
  it('时间解析失败时保持传入顺序', () => {
    const unknown = { name: '随便改的名字.csv' }
    expect(orderByFileTime(early, unknown)).toEqual([early, unknown])
    expect(orderByFileTime(unknown, early)).toEqual([unknown, early])
  })
  it('文件名时间相同时保持传入顺序', () => {
    const same = { name: files[0] }
    expect(orderByFileTime(early, same)).toEqual([early, same])
    expect(orderByFileTime(same, early)).toEqual([same, early])
  })
})

describe('formatLocal', () => {
  it('Date 转本地朴素时间字符串', () => {
    expect(formatLocal(new Date(2026, 10, 27, 8, 52, 5))).toBe('2026-11-27T08:52:05')
  })
})

describe('formatDisplay', () => {
  it('朴素 T 格式转空格分隔展示', () => {
    expect(formatDisplay('2026-11-27T08:52:05')).toBe('2026-11-27 08:52:05')
  })
  it('旧版 UTC ISO 串转回本地时间', () => {
    const d = new Date(2026, 10, 27, 3, 0, 0)
    expect(formatDisplay(d.toISOString())).toBe('2026-11-27 03:00:00')
  })
  it('非法字符串原样返回', () => {
    expect(formatDisplay('不是时间')).toBe('不是时间')
  })
})

describe('HEADERS', () => {
  it('与游戏导出 14 列一致', () => {
    expect([...HEADERS]).toEqual(['成员', '同盟贡献排行', '本服贡献排行', '贡献本周', '战功本周', '助攻本周', '捐献本周', '贡献总量', '战功总量', '助攻总量', '捐献总量', '势力值', '所属势力', '门阀'])
  })
})