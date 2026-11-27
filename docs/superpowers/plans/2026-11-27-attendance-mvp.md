# 三战考勤工具 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 实现 spec `docs/superpowers/specs/2026-11-27-attendance-tool-design.md` 定义的跨平台桌面考勤工具 MVP。

**Architecture:** Electron 主进程负责 SQLite（sql.js/wasm）读写、CSV 解析、文件 IO 与 Excel/PNG 落盘；渲染进程（React + Semi Design）只做 UI，统计由纯函数模块 `src/core/` 从原始快照现算，主/渲染进程共用。渲染与主进程经类型化 IPC 契约通信。

**Tech Stack:** Electron 33 + electron-vite 2 + React 18 + TypeScript(strict) + Semi Design 2 + sql.js + papaparse + iconv-lite + exceljs + html-to-image + vitest 2 + electron-builder 25。

**项目规则（必须遵守）：**
- doc-first：Task 1 的数据模型文档须经用户确认后才能写后续代码
- 统计口径以 spec §4–§7 为准（`.qoder/rules/40-attendance-data.md` 有不变量清单）
- `samples/` 真实样例只读，禁止修改；测试断言从 spec 口径推导
- 构建/测试后台非交互运行；禁止提交 console.log；文档注释中文、标识符英文
- 分支：从 develop 切 `feature/attendance-mvp`，一个功能一个提交（Conventional Commits）
- macOS 本机实测 UI；Windows 只构建不声称已验证

**关键决策登记：**
- SQLite 驱动选 **sql.js**（wasm）：原生 better-sqlite3 需为 Electron ABI 重编译，vitest（Node）无法加载同一二进制；sql.js 两端一致、免原生编译。数据量级下每次变更后全量导出写盘（`db.export()` → fs.writeFileSync）足够。
- 时间一律存**本地朴素格式** `YYYY-MM-DDTHH:mm:ss`（无时区后缀），字符串比较即时间比较，避免时区换算错误。
- 赛季归档为**派生状态**：同盟下最新创建的赛季为活跃赛季，其余自动只读，不存归档标记。
- 判定结果与统计**不落库**：库中只存原始快照，`computeAttendance`/`aggregate*` 每次现算。
- PNG：渲染进程用 html-to-image 截取 750px 导出视图得到 dataURL，经 IPC 交主进程落盘（渲染=UI，落盘=主进程，符合分层规则）。
- Excel：主进程用 exceljs 从库中数据现算生成，渲染进程只触发。

---

## 文件结构

```
package.json / electron.vite.config.ts / electron-builder.yml
tsconfig.json / tsconfig.node.json / tsconfig.web.json
docs/data-model.md                      数据结构文档（Task 1）
src/
  shared/types.ts                       领域类型 + IPC 契约（唯一类型事实源）
  core/                                 纯函数，无 Node/Electron 依赖，主/渲染共用
    csv.ts        csv.test.ts           解码(BOM/GBK)、14列解析校验、文件名时间
    attendance.ts attendance.test.ts    出勤判定（新人/退盟/换门阀）
    stats.ts      stats.test.ts         单次聚合、忽略名单、区间筛选、简单平均、成员出勤率
  main/
    index.ts                            app 入口、窗口、wasm 加载
    db.ts                               sql.js 打开/建表/导出
    repo.ts       repo.test.ts          数据访问（同盟/赛季/节点/成员/考勤/快照/合并/设置）
    ipc.ts                              IPC handler 注册（含归档只读守卫）
    export-excel.ts                     exceljs 工作簿生成
  preload/index.ts                      contextBridge 暴露 window.api
  renderer/
    index.html
    src/
      main.tsx / App.tsx                入口 + 壳（同盟/赛季切换器、导航、备份）
      api.ts                            window.api 类型化引用
      hooks/use-app-state.ts            同盟/赛季选择与本地记忆
      pages/upload-page.tsx             上传→预览→确认
      pages/result-page.tsx             结果 + 忽略勾选 + 导出按钮
      pages/stats-page.tsx              筛选 + 成员/门阀/全盟统计 + 考勤历史
      pages/members-page.tsx            成员列表/档案/改名合并
      pages/season-page.tsx             赛季创建 + 节点管理
      components/export-view.tsx        750px PNG 导出视图
samples/                                只读真实夹具（已存在）
```

---

### Task 1: 数据模型文档（doc-first 门禁）

**Files:**
- Create: `docs/data-model.md`

- [ ] **Step 1: 从 develop 切功能分支**

```bash
git checkout develop && git pull && git checkout -b feature/attendance-mvp
```

- [ ] **Step 2: 写数据模型文档**

写入 `docs/data-model.md` 完整内容：

````markdown
# 数据模型

需求事实源：`docs/superpowers/specs/2026-11-27-attendance-tool-design.md`。本文档定义存储结构；表结构/字段含义变更必须先改本文档并经用户确认。

## 存储方式

- SQLite，驱动 sql.js（WebAssembly）。数据库文件：`app.getPath('userData')/attendance.db`
- 每次写操作后 `db.export()` 全量写盘；启动时读文件载入，文件不存在则建新库
- 备份 = 复制数据库文件到用户选择的位置
- 时间统一存本地朴素字符串 `YYYY-MM-DDTHH:mm:ss`，字符串比较即时间比较

## 表结构（schema v1）

### alliance 同盟
| 列 | 类型 | 说明 |
|---|---|---|
| id | INTEGER PK AUTOINCREMENT | |
| name | TEXT NOT NULL UNIQUE | 同盟名 |
| created_at | TEXT NOT NULL | 创建时间 |

### season 赛季
| 列 | 类型 | 说明 |
|---|---|---|
| id | INTEGER PK AUTOINCREMENT | |
| alliance_id | INTEGER NOT NULL → alliance.id | |
| name | TEXT NOT NULL | 赛季名 |
| start_time | TEXT NOT NULL | 赛季开始时间 = 内置节点「赛季开始」，不另存节点行 |
| created_at | TEXT NOT NULL | |

归档为派生状态：同盟下 id 最大的赛季为活跃赛季，其余只读（可查看/筛选/导出，禁止增删考勤、节点、忽略名单）。

### node 阶段节点
| 列 | 类型 | 说明 |
|---|---|---|
| id | INTEGER PK AUTOINCREMENT | |
| season_id | INTEGER NOT NULL → season.id | |
| name | TEXT NOT NULL | 如「一阶段结束」「中期结算」 |
| time | TEXT NOT NULL | 时间标记 |

### member 成员档案（归属同盟，跨赛季）
| 列 | 类型 | 说明 |
|---|---|---|
| id | INTEGER PK AUTOINCREMENT | |
| alliance_id | INTEGER NOT NULL → alliance.id | |
| name | TEXT NOT NULL | 游戏昵称，UNIQUE(alliance_id, name) |
| status | TEXT NOT NULL | active 在盟 / left 退盟 / merged 已被合并 |
| merged_into_id | INTEGER NULL → member.id | 改名合并指向目标成员 |
| created_at | TEXT NOT NULL | |

上传按昵称精确匹配建档；命中 merged 成员时沿 merged_into_id 链解析到目标成员（禁止自动猜测合并）。退盟成员再次出现在表中自动恢复 active。

### attendance 考勤记录
| 列 | 类型 | 说明 |
|---|---|---|
| id | INTEGER PK AUTOINCREMENT | |
| season_id | INTEGER NOT NULL → season.id | |
| start_time | TEXT NOT NULL | 较早文件时间 |
| end_time | TEXT NOT NULL | 较晚文件时间 |
| ignored | TEXT NOT NULL | 忽略门阀名单，JSON 数组字符串 |
| created_at | TEXT NOT NULL | |

### upload 原始上传（每次考勤 2 行）
| 列 | 类型 | 说明 |
|---|---|---|
| id | INTEGER PK AUTOINCREMENT | |
| attendance_id | INTEGER NOT NULL → attendance.id | |
| filename | TEXT NOT NULL | 原始文件名 |
| file_time | TEXT NOT NULL | 文件名解析时间（或手动指定） |
| raw_csv | TEXT NOT NULL | 解码后的 CSV 全文留档 |

### member_snapshot 成员快照（每份表每人一行，14 列全字段）
| 列 | 类型 | 来源列 |
|---|---|---|
| id | INTEGER PK | |
| upload_id | INTEGER NOT NULL → upload.id | |
| member_id | INTEGER NOT NULL → member.id | |
| name | TEXT NOT NULL | 成员 |
| alliance_rank | INTEGER | 同盟贡献排行 |
| server_rank | INTEGER | 本服贡献排行 |
| contribution_week | INTEGER | 贡献本周 |
| merit_week | INTEGER | 战功本周 |
| assist_week | INTEGER | 助攻本周 |
| donation_week | INTEGER | 捐献本周 |
| contribution_total | INTEGER | 贡献总量 |
| merit_total | INTEGER | 战功总量 |
| assist_total | INTEGER | 助攻总量 |
| donation_total | INTEGER | 捐献总量 |
| power | INTEGER | 势力值 |
| region | TEXT | 所属势力 |
| faction | TEXT | 门阀 |

### app_setting 应用设置
| 列 | 类型 | 说明 |
|---|---|---|
| key | TEXT PK | 如 last_alliance_id |
| value | TEXT NOT NULL | |

## 派生数据（不落库）

- 出勤判定：两份快照按昵称匹配，战功总量差 > 0 出勤；仅后表有 = 新人不计；仅前表有 = 退盟剔除
- 门阀归属取后表（退盟者取前表）；「无门阀」独立分组
- 忽略名单为考勤级：被忽略门阀成员不计出勤/缺勤/应参与次数，新人/退盟名单同样过滤
- 成员出勤率 = 出勤次数 ÷ 应参与次数（按 member_id 累计，改名合并后历史跟随）
- 门阀/全盟赛季与阶段出勤率 = 范围内各次考勤出勤率简单平均（门阀仅对 eligible>0 的考勤取平均）
- 门阀平均增加战功 = 本次出勤成员增量平均（缺勤不计入）
- 筛选归属：考勤整个区间 [start_time, end_time] 落入筛选范围才计入
- 新建考勤默认忽略名单 = 该同盟最近一次考勤的忽略名单（派生，不另存）
````

- [ ] **Step 3: 提交文档**

```bash
git add docs/data-model.md
git commit -m "docs: 建立数据模型文档（sql.js 存储、7 表结构、派生统计口径）"
```

- [ ] **Step 4: 请用户确认数据模型文档**

**门禁：用户确认后才能开始 Task 2。** 询问：「数据模型文档已提交，请审阅 docs/data-model.md，确认后我开始搭脚手架。」

---

### Task 2: 脚手架与验证脚本

**Files:**
- Create: `package.json`, `electron.vite.config.ts`, `tsconfig.json`, `tsconfig.node.json`, `tsconfig.web.json`, `electron-builder.yml`, `src/main/index.ts`, `src/preload/index.ts`, `src/renderer/index.html`, `src/renderer/src/main.tsx`, `src/renderer/src/App.tsx`, `src/shared/types.ts`（空壳）, `src/core/smoke.test.ts`
- Modify: `.qoder/rules/30-coding-standards.md`, `.qoder/rules/00-project-overview.md`

- [ ] **Step 1: 写 package.json**

```json
{
  "name": "attendance-tools",
  "version": "0.1.0",
  "description": "三战考勤工具",
  "main": "out/main/index.js",
  "scripts": {
    "dev": "electron-vite dev",
    "typecheck": "tsc --noEmit -p tsconfig.node.json && tsc --noEmit -p tsconfig.web.json",
    "test": "vitest run",
    "build": "electron-vite build",
    "dist:mac": "electron-vite build && electron-builder --mac",
    "dist:win": "electron-vite build && electron-builder --win",
    "postinstall": "electron-builder install-app-deps"
  },
  "dependencies": {
    "@douyinfe/semi-icons": "^2.60.0",
    "@douyinfe/semi-ui": "^2.60.0",
    "exceljs": "^4.4.0",
    "html-to-image": "^1.11.11",
    "papaparse": "^5.4.1",
    "react": "^18.3.1",
    "react-dom": "^18.3.1",
    "sql.js": "^1.12.0"
  },
  "devDependencies": {
    "@types/node": "^22.9.0",
    "@types/papaparse": "^5.3.15",
    "@types/react": "^18.3.12",
    "@types/react-dom": "^18.3.1",
    "@types/sql.js": "^1.4.9",
    "@vitejs/plugin-react": "^4.3.3",
    "electron": "^33.2.0",
    "electron-builder": "^25.1.8",
    "electron-vite": "^2.3.0",
    "iconv-lite": "^0.6.3",
    "typescript": "^5.6.3",
    "vite": "^5.4.11",
    "vitest": "^2.1.5"
  }
}
```

- [ ] **Step 2: 写构建配置**

`electron.vite.config.ts`：

```ts
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: { plugins: [externalizeDepsPlugin()] },
  preload: { plugins: [externalizeDepsPlugin()] },
  renderer: { plugins: [react()] }
})
```

`tsconfig.json`：

```json
{
  "files": [],
  "references": [{ "path": "./tsconfig.node.json" }, { "path": "./tsconfig.web.json" }]
}
```

`tsconfig.node.json`：

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "noEmit": true,
    "types": ["node"]
  },
  "include": ["src/main/**/*", "src/preload/**/*", "src/core/**/*", "src/shared/**/*", "electron.vite.config.ts"]
}
```

`tsconfig.web.json`：

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "noEmit": true,
    "jsx": "react-jsx",
    "lib": ["ES2022", "DOM", "DOM.Iterable"]
  },
  "include": ["src/renderer/**/*", "src/core/**/*", "src/shared/**/*"],
  "exclude": ["src/**/*.test.ts"]
}
```

`electron-builder.yml`：

```yaml
appId: com.attendance.tools
productName: 三战考勤工具
directories:
  output: dist
files:
  - out/**
  - package.json
mac:
  target: dmg
  category: public.app-category.utilities
win:
  target: nsis
nsis:
  oneClick: false
  allowToChangeInstallationDirectory: true
```

- [ ] **Step 3: 写最小可运行入口**

`src/shared/types.ts`（先放领域基础类型，Task 8 扩充 IPC 契约）：

```ts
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
```

`src/main/index.ts`：

```ts
import { app, BrowserWindow } from 'electron'
import path from 'node:path'

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    title: '三战考勤工具',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: false
    }
  })
  if (process.env.ELECTRON_RENDERER_URL) {
    win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    win.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(() => {
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
```

`src/preload/index.ts`（Task 8 填充）：

```ts
// IPC 桥：Task 8 实现 window.api
export {}
```

`src/renderer/index.html`：

```html
<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <title>三战考勤工具</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

`src/renderer/src/main.tsx`：

```tsx
import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
```

`src/renderer/src/App.tsx`（Task 9 替换为完整壳）：

```tsx
export default function App(): JSX.Element {
  return <div>三战考勤工具</div>
}
```

`src/core/smoke.test.ts`：

```ts
import { describe, expect, it } from 'vitest'

describe('脚手架', () => {
  it('测试框架可用', () => {
    expect(1 + 1).toBe(2)
  })
})
```

- [ ] **Step 4: 安装依赖并验证**

```bash
npm install
npm run typecheck
npm test
```

预期：typecheck 无错误；vitest 1 个用例 PASS。全部后台非交互运行。

- [ ] **Step 5: 回填规则文件**

`.qoder/rules/30-coding-standards.md`：把「**当前状态：项目尚未初始化脚手架……**」整段替换为：

```markdown
脚手架已初始化，验证命令如下，每次编辑核心文件必须运行对应最小验证命令：
```

（保留其后的 `npm run typecheck` / `npm test` 两条目原文。）

`.qoder/rules/00-project-overview.md` 的「## 技术栈约束」末尾追加：

```markdown
- 已登记选型：组件库 Semi Design（@douyinfe/semi-ui），测试框架 vitest，打包 electron-builder，SQLite 驱动 sql.js（wasm，免原生重编译），CSV 解析 papaparse，GBK 解码用 TextDecoder('gbk')（iconv-lite 仅作测试夹具编码），Excel 生成 exceljs，PNG 导出 html-to-image，脚手架 electron-vite
```

- [ ] **Step 6: 提交**

```bash
git add package.json package-lock.json electron.vite.config.ts tsconfig*.json electron-builder.yml src/ .qoder/rules/
git commit -m "chore: electron-vite + React + Semi Design 脚手架，建立 typecheck/test 验证脚本并回填规则"
```

### Task 3: CSV 解析与文件时间（core/csv.ts）

**Files:**
- Create: `src/core/csv.ts`, `src/core/csv.test.ts`

- [ ] **Step 1: 写失败测试**

`src/core/csv.test.ts`：

```ts
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import iconv from 'iconv-lite'
import { describe, expect, it } from 'vitest'
import { HEADERS, decodeCsv, formatLocal, parseFileTime, parseMembers } from './csv'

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

describe('formatLocal', () => {
  it('Date 转本地朴素时间字符串', () => {
    expect(formatLocal(new Date(2026, 10, 27, 8, 52, 5))).toBe('2026-11-27T08:52:05')
  })
})

describe('HEADERS', () => {
  it('与游戏导出 14 列一致', () => {
    expect([...HEADERS]).toEqual(['成员', '同盟贡献排行', '本服贡献排行', '贡献本周', '战功本周', '助攻本周', '捐献本周', '贡献总量', '战功总量', '助攻总量', '捐献总量', '势力值', '所属势力', '门阀'])
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run src/core/csv.test.ts`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现 csv.ts**

```ts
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

export function formatLocal(d: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run src/core/csv.test.ts && npm run typecheck`
Expected: 全部 PASS，typecheck 无错误

- [ ] **Step 5: 提交**

```bash
git add src/core/csv.ts src/core/csv.test.ts
git commit -m "feat: CSV 解码（BOM/GBK）、14 列解析校验、文件名时间解析"
```

---

### Task 4: 出勤判定（core/attendance.ts）

**Files:**
- Create: `src/core/attendance.ts`, `src/core/attendance.test.ts`

- [ ] **Step 1: 写失败测试**

`src/core/attendance.test.ts`：

```ts
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { MemberRow } from '../shared/types'
import { computeAttendance } from './attendance'
import { decodeCsv, parseMembers } from './csv'

const samplesDir = fileURLToPath(new URL('../../samples', import.meta.url))
const files = fs.readdirSync(samplesDir).filter(f => f.endsWith('.csv')).sort()
const before = parseMembers(decodeCsv(new Uint8Array(fs.readFileSync(path.join(samplesDir, files[0])))))
const after = parseMembers(decodeCsv(new Uint8Array(fs.readFileSync(path.join(samplesDir, files[1])))))

function makeRow(name: string, meritTotal: number, faction: string): MemberRow {
  return { name, allianceRank: 0, serverRank: 0, contributionWeek: 0, meritWeek: 0, assistWeek: 0, donationWeek: 0, contributionTotal: 0, meritTotal, assistTotal: 0, donationTotal: 0, power: 0, region: '', faction }
}

describe('computeAttendance 真实样例', () => {
  const results = computeAttendance(before, after)
  it('256 人全部参与判定，无新人无退盟', () => {
    expect(results.length).toBe(256)
    expect(results.filter(r => r.status === 'new').length).toBe(0)
    expect(results.filter(r => r.status === 'left').length).toBe(0)
  })
  it('spec 口径：战功总量相减 > 0 出勤，共 121 人出勤、135 人缺勤', () => {
    expect(results.filter(r => r.status === 'attended').length).toBe(121)
    expect(results.filter(r => r.status === 'absent').length).toBe(135)
  })
  it('门阀取后表（考勤当时）归属', () => {
    const r = results.find(x => x.name === '无极可达鸭')!
    expect(r.faction).toBe('天柚无极')
    expect(r.delta).toBe(6898910 - 6888017)
  })
})

describe('computeAttendance 边界（补充夹具，真实样例无此场景）', () => {
  it('新人不计：仅后表有的成员 status=new，无增量', () => {
    const results = computeAttendance([makeRow('甲', 100, 'A')], [makeRow('甲', 150, 'A'), makeRow('乙', 999, 'B')])
    const newcomer = results.find(r => r.name === '乙')!
    expect(newcomer.status).toBe('new')
    expect(newcomer.delta).toBeNull()
    expect(newcomer.meritBefore).toBeNull()
  })
  it('退盟剔除：仅前表有的成员 status=left，门阀取前表', () => {
    const results = computeAttendance([makeRow('甲', 100, 'A'), makeRow('丙', 50, 'C')], [makeRow('甲', 150, 'A')])
    const leaver = results.find(r => r.name === '丙')!
    expect(leaver.status).toBe('left')
    expect(leaver.faction).toBe('C')
  })
  it('换门阀：门阀取后表，增量照常判定', () => {
    const results = computeAttendance([makeRow('甲', 100, 'A')], [makeRow('甲', 150, 'B')])
    expect(results[0].faction).toBe('B')
    expect(results[0].status).toBe('attended')
  })
  it('增量为 0 或负数均缺勤', () => {
    const results = computeAttendance([makeRow('甲', 100, 'A'), makeRow('乙', 100, 'A')], [makeRow('甲', 100, 'A'), makeRow('乙', 90, 'A')])
    expect(results.every(r => r.status === 'absent')).toBe(true)
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run src/core/attendance.test.ts`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现 attendance.ts**

```ts
import type { MemberResult, MemberRow } from '../shared/types'

// spec §4：同名战功总量差 > 0 出勤；仅后表有 = 新人不计；仅前表有 = 退盟剔除；门阀取后表（退盟取前表）
export function computeAttendance(before: MemberRow[], after: MemberRow[]): MemberResult[] {
  const beforeMap = new Map(before.map(r => [r.name, r]))
  const afterNames = new Set(after.map(r => r.name))
  const results: MemberResult[] = []
  for (const a of after) {
    const b = beforeMap.get(a.name)
    if (!b) {
      results.push({ name: a.name, faction: a.faction, meritBefore: null, meritAfter: a.meritTotal, delta: null, status: 'new' })
      continue
    }
    const delta = a.meritTotal - b.meritTotal
    results.push({ name: a.name, faction: a.faction, meritBefore: b.meritTotal, meritAfter: a.meritTotal, delta, status: delta > 0 ? 'attended' : 'absent' })
  }
  for (const b of before) {
    if (!afterNames.has(b.name)) {
      results.push({ name: b.name, faction: b.faction, meritBefore: b.meritTotal, meritAfter: null, delta: null, status: 'left' })
    }
  }
  return results
}
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run src/core/attendance.test.ts && npm run typecheck`
Expected: 全部 PASS

- [ ] **Step 5: 提交**

```bash
git add src/core/attendance.ts src/core/attendance.test.ts
git commit -m "feat: 出勤判定——战功增量>0 出勤，新人不计、退盟剔除、门阀取当时归属"
```

---

### Task 5: 统计聚合与筛选（core/stats.ts）

**Files:**
- Create: `src/core/stats.ts`, `src/core/stats.test.ts`
- Modify: `src/shared/types.ts`（追加统计类型）

- [ ] **Step 1: 追加类型到 src/shared/types.ts**

在文件末尾追加：

```ts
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
```

- [ ] **Step 2: 写失败测试**

`src/core/stats.test.ts`：

```ts
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { MemberResult } from '../shared/types'
import { computeAttendance } from './attendance'
import { decodeCsv, parseMembers } from './csv'
import { aggregateAttendance, averageRate, inRange, memberRate } from './stats'

const samplesDir = fileURLToPath(new URL('../../samples', import.meta.url))
const files = fs.readdirSync(samplesDir).filter(f => f.endsWith('.csv')).sort()
const before = parseMembers(decodeCsv(new Uint8Array(fs.readFileSync(path.join(samplesDir, files[0])))))
const after = parseMembers(decodeCsv(new Uint8Array(fs.readFileSync(path.join(samplesDir, files[1])))))
const results = computeAttendance(before, after)

describe('aggregateAttendance 真实样例', () => {
  it('全盟：应考勤 256、出勤 121', () => {
    const stats = aggregateAttendance(results, [])
    expect(stats.eligible).toBe(256)
    expect(stats.attended).toBe(121)
    expect(stats.rate).toBeCloseTo(121 / 256, 10)
  })
  it('7 个门阀分组，含「无门阀」', () => {
    const stats = aggregateAttendance(results, [])
    expect(stats.factions.length).toBe(7)
    expect(stats.factions.map(f => f.faction).sort()).toEqual(['天柚无极', '无双', '无门阀', '未来可期', '桃', '無璃', '虎团'].sort())
  })
  it('门阀平均增加战功 = 仅出勤者增量平均（spec 口径，从原始表独立推导）', () => {
    const stats = aggregateAttendance(results, [])
    const faction = '天柚无极'
    const attendedDeltas = after
      .filter(a => a.faction === faction)
      .map(a => a.meritTotal - before.find(b => b.name === a.name)!.meritTotal)
      .filter(d => d > 0)
    const expected = attendedDeltas.reduce((s, d) => s + d, 0) / attendedDeltas.length
    expect(stats.factions.find(f => f.faction === faction)!.avgDelta).toBeCloseTo(expected, 6)
  })
  it('忽略门阀：该门阀成员不计出勤/缺勤/应参与，全盟分母同步缩小', () => {
    const ignored = '无门阀'
    const ignoredCount = results.filter(r => r.faction === ignored).length
    const stats = aggregateAttendance(results, [ignored])
    expect(stats.eligible).toBe(256 - ignoredCount)
    expect(stats.factions.some(f => f.faction === ignored)).toBe(false)
  })
})

describe('aggregateAttendance 忽略名单对新人/退盟名单同样过滤', () => {
  const synthetic: MemberResult[] = [
    { name: '甲', faction: 'A', meritBefore: 1, meritAfter: 2, delta: 1, status: 'attended' },
    { name: '乙', faction: 'B', meritBefore: null, meritAfter: 9, delta: null, status: 'new' },
    { name: '丙', faction: 'B', meritBefore: 9, meritAfter: null, delta: null, status: 'left' }
  ]
  it('忽略 B 后新人/退盟名单不含 B 门阀成员', () => {
    const stats = aggregateAttendance(synthetic, ['B'])
    expect(stats.newcomers).toEqual([])
    expect(stats.leavers).toEqual([])
    expect(stats.eligible).toBe(1)
  })
})

describe('inRange 整区间落入', () => {
  const att = { startTime: '2026-11-27T08:52:05', endTime: '2026-11-27T09:07:58' }
  it('完全包含（含边界相等）计入', () => {
    expect(inRange(att, { start: '2026-11-27T08:52:05', end: '2026-11-27T09:07:58' })).toBe(true)
    expect(inRange(att, { start: '2026-11-01T00:00:00', end: '2026-11-30T23:59:59' })).toBe(true)
  })
  it('部分重叠不计入', () => {
    expect(inRange(att, { start: '2026-11-27T09:00:00', end: '2026-11-27T10:00:00' })).toBe(false)
    expect(inRange(att, { start: '2026-11-27T08:00:00', end: '2026-11-27T09:00:00' })).toBe(false)
  })
})

describe('averageRate 简单平均', () => {
  it('各次权重相同', () => {
    expect(averageRate([0.5, 1])).toBeCloseTo(0.75, 10)
  })
  it('空集合为 0', () => {
    expect(averageRate([])).toBe(0)
  })
})

describe('memberRate 跟人走', () => {
  it('只计 attended/absent，new/left 不计应参与', () => {
    const r = memberRate(['attended', 'absent', 'new', 'left'])
    expect(r.eligible).toBe(2)
    expect(r.attended).toBe(1)
    expect(r.rate).toBe(0.5)
  })
})
```

- [ ] **Step 3: 运行确认失败**

Run: `npx vitest run src/core/stats.test.ts`
Expected: FAIL（模块不存在）

- [ ] **Step 4: 实现 stats.ts**

```ts
import type { AttendanceStats, AttendanceStatus, FactionStats, MemberResult, TimeRange } from '../shared/types'

// spec §5/§6：忽略门阀的成员不计出勤/缺勤/应参与；新人退盟名单同样过滤
export function aggregateAttendance(results: MemberResult[], ignored: string[]): AttendanceStats {
  const ign = new Set(ignored)
  const counted = results.filter(r => (r.status === 'attended' || r.status === 'absent') && !ign.has(r.faction))
  const factionNames = [...new Set(counted.map(r => r.faction))]
  const factions: FactionStats[] = factionNames.map(f => {
    const rows = counted.filter(r => r.faction === f)
    const attendedRows = rows.filter(r => r.status === 'attended')
    return {
      faction: f,
      eligible: rows.length,
      attended: attendedRows.length,
      rate: rows.length ? attendedRows.length / rows.length : 0,
      avgDelta: attendedRows.length ? attendedRows.reduce((s, r) => s + (r.delta ?? 0), 0) / attendedRows.length : 0,
      absentees: rows.filter(r => r.status === 'absent').map(r => r.name)
    }
  })
  const attended = counted.filter(r => r.status === 'attended').length
  return {
    eligible: counted.length,
    attended,
    rate: counted.length ? attended / counted.length : 0,
    factions,
    newcomers: results.filter(r => r.status === 'new' && !ign.has(r.faction)).map(r => r.name),
    leavers: results.filter(r => r.status === 'left' && !ign.has(r.faction)).map(r => r.name)
  }
}

// spec §7：考勤整个区间落入筛选范围才计入（含边界）
export function inRange(att: { startTime: string; endTime: string }, range: TimeRange): boolean {
  return att.startTime >= range.start && att.endTime <= range.end
}

// spec §6：赛季/阶段出勤率 = 各次简单平均
export function averageRate(rates: number[]): number {
  return rates.length ? rates.reduce((s, r) => s + r, 0) / rates.length : 0
}

export function memberRate(statuses: AttendanceStatus[]): { eligible: number; attended: number; rate: number } {
  const counted = statuses.filter(s => s === 'attended' || s === 'absent')
  const attended = counted.filter(s => s === 'attended').length
  return { eligible: counted.length, attended, rate: counted.length ? attended / counted.length : 0 }
}
```

- [ ] **Step 5: 运行确认通过**

Run: `npx vitest run && npm run typecheck`
Expected: 全部 PASS

- [ ] **Step 6: 提交**

```bash
git add src/core/stats.ts src/core/stats.test.ts src/shared/types.ts
git commit -m "feat: 统计聚合——忽略名单口径、整区间筛选、简单平均、成员出勤率"
```

### Task 6: 数据库与基础数据访问（db.ts + repo 上半）

**Files:**
- Create: `src/main/db.ts`, `src/main/repo.ts`, `src/main/repo.test.ts`
- Modify: `src/shared/types.ts`（追加实体类型）

- [ ] **Step 1: 追加实体类型到 src/shared/types.ts**

```ts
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
```

- [ ] **Step 2: 写失败测试**

`src/main/repo.test.ts`（本任务先测基础部分，Task 7 追加）：

```ts
import fs from 'node:fs'
import { createRequire } from 'node:module'
import { beforeAll, describe, expect, it } from 'vitest'
import { openDb } from './db'
import { Repo } from './repo'

const require = createRequire(import.meta.url)
const wasm = new Uint8Array(fs.readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm')))

async function freshRepo(): Promise<Repo> {
  const db = await openDb(wasm)
  return new Repo(db, () => {})
}

describe('同盟/赛季/节点/设置', () => {
  it('创建并列出同盟', async () => {
    const repo = await freshRepo()
    const a = repo.createAlliance('测试同盟')
    expect(repo.listAlliances().map(x => x.name)).toEqual(['测试同盟'])
    expect(a.id).toBeGreaterThan(0)
  })
  it('最新赛季为活跃，旧赛季派生归档', async () => {
    const repo = await freshRepo()
    const a = repo.createAlliance('A')
    const s1 = repo.createSeason(a.id, 'S1', '2026-01-01T00:00:00')
    const s2 = repo.createSeason(a.id, 'S2', '2026-06-01T00:00:00')
    const list = repo.listSeasons(a.id)
    expect(list.find(s => s.id === s1.id)!.isLatest).toBe(false)
    expect(list.find(s => s.id === s2.id)!.isLatest).toBe(true)
    expect(repo.isLatestSeason(s2.id)).toBe(true)
    expect(repo.isLatestSeason(s1.id)).toBe(false)
  })
  it('节点增删改', async () => {
    const repo = await freshRepo()
    const a = repo.createAlliance('A')
    const s = repo.createSeason(a.id, 'S1', '2026-01-01T00:00:00')
    const n = repo.saveNode(s.id, null, '一阶段结束', '2026-02-01T00:00:00')
    expect(repo.listNodes(s.id).length).toBe(1)
    repo.saveNode(s.id, n.id, '一阶段结束（改）', '2026-02-02T00:00:00')
    expect(repo.listNodes(s.id)[0].name).toBe('一阶段结束（改）')
    repo.deleteNode(n.id)
    expect(repo.listNodes(s.id).length).toBe(0)
  })
  it('设置读写', async () => {
    const repo = await freshRepo()
    expect(repo.getSetting('last_alliance_id')).toBeNull()
    repo.setSetting('last_alliance_id', '3')
    expect(repo.getSetting('last_alliance_id')).toBe('3')
  })
})
```

- [ ] **Step 3: 运行确认失败**

Run: `npx vitest run src/main/repo.test.ts`
Expected: FAIL（模块不存在）

- [ ] **Step 4: 实现 db.ts**

```ts
import initSqlJs, { type Database } from 'sql.js'

// 表结构事实源：docs/data-model.md（schema v1）
const SCHEMA = `
CREATE TABLE IF NOT EXISTS alliance (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS season (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  alliance_id INTEGER NOT NULL REFERENCES alliance(id),
  name TEXT NOT NULL,
  start_time TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS node (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  season_id INTEGER NOT NULL REFERENCES season(id),
  name TEXT NOT NULL,
  time TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS member (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  alliance_id INTEGER NOT NULL REFERENCES alliance(id),
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  merged_into_id INTEGER REFERENCES member(id),
  created_at TEXT NOT NULL,
  UNIQUE(alliance_id, name)
);
CREATE TABLE IF NOT EXISTS attendance (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  season_id INTEGER NOT NULL REFERENCES season(id),
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  ignored TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS upload (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  attendance_id INTEGER NOT NULL REFERENCES attendance(id),
  filename TEXT NOT NULL,
  file_time TEXT NOT NULL,
  raw_csv TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS member_snapshot (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  upload_id INTEGER NOT NULL REFERENCES upload(id),
  member_id INTEGER NOT NULL REFERENCES member(id),
  name TEXT NOT NULL,
  alliance_rank INTEGER NOT NULL,
  server_rank INTEGER NOT NULL,
  contribution_week INTEGER NOT NULL,
  merit_week INTEGER NOT NULL,
  assist_week INTEGER NOT NULL,
  donation_week INTEGER NOT NULL,
  contribution_total INTEGER NOT NULL,
  merit_total INTEGER NOT NULL,
  assist_total INTEGER NOT NULL,
  donation_total INTEGER NOT NULL,
  power INTEGER NOT NULL,
  region TEXT NOT NULL,
  faction TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS app_setting (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`

export async function openDb(wasmBinary: Uint8Array, existing?: Uint8Array): Promise<Database> {
  const SQL = await initSqlJs({ wasmBinary: wasmBinary as unknown as ArrayBuffer })
  const db = existing ? new SQL.Database(existing) : new SQL.Database()
  db.run(SCHEMA)
  return db
}
```

- [ ] **Step 5: 实现 repo.ts（基础部分）**

```ts
import type { Database, SqlValue } from 'sql.js'
import { formatLocal } from '../core/csv'
import type { Alliance, NodeMarker, Season } from '../shared/types'

type Row = Record<string, SqlValue>

export class Repo {
  constructor(private db: Database, private persist: () => void) {}

  private all(sql: string, params: SqlValue[] = []): Row[] {
    const stmt = this.db.prepare(sql)
    stmt.bind(params)
    const rows: Row[] = []
    while (stmt.step()) rows.push(stmt.getAsObject())
    stmt.free()
    return rows
  }

  private run(sql: string, params: SqlValue[] = []): void {
    this.db.run(sql, params)
    this.persist()
  }

  private lastId(): number {
    return this.all('SELECT last_insert_rowid() AS id')[0].id as number
  }

  private now(): string {
    return formatLocal(new Date())
  }

  createAlliance(name: string): Alliance {
    this.run('INSERT INTO alliance (name, created_at) VALUES (?, ?)', [name, this.now()])
    return { id: this.lastId(), name }
  }

  listAlliances(): Alliance[] {
    return this.all('SELECT id, name FROM alliance ORDER BY id').map(r => ({ id: r.id as number, name: r.name as string }))
  }

  createSeason(allianceId: number, name: string, startTime: string): Season {
    this.run('INSERT INTO season (alliance_id, name, start_time, created_at) VALUES (?, ?, ?, ?)', [allianceId, name, startTime, this.now()])
    return { id: this.lastId(), allianceId, name, startTime, isLatest: true }
  }

  listSeasons(allianceId: number): Season[] {
    const rows = this.all('SELECT id, alliance_id, name, start_time FROM season WHERE alliance_id = ? ORDER BY id', [allianceId])
    const maxId = rows.length ? Math.max(...rows.map(r => r.id as number)) : -1
    return rows.map(r => ({ id: r.id as number, allianceId: r.alliance_id as number, name: r.name as string, startTime: r.start_time as string, isLatest: r.id === maxId }))
  }

  isLatestSeason(seasonId: number): boolean {
    const row = this.all('SELECT alliance_id FROM season WHERE id = ?', [seasonId])[0]
    if (!row) return false
    const max = this.all('SELECT MAX(id) AS m FROM season WHERE alliance_id = ?', [row.alliance_id])[0].m
    return max === seasonId
  }

  listNodes(seasonId: number): NodeMarker[] {
    return this.all('SELECT id, season_id, name, time FROM node WHERE season_id = ? ORDER BY time', [seasonId])
      .map(r => ({ id: r.id as number, seasonId: r.season_id as number, name: r.name as string, time: r.time as string }))
  }

  saveNode(seasonId: number, id: number | null, name: string, time: string): NodeMarker {
    if (id === null) {
      this.run('INSERT INTO node (season_id, name, time) VALUES (?, ?, ?)', [seasonId, name, time])
      return { id: this.lastId(), seasonId, name, time }
    }
    this.run('UPDATE node SET name = ?, time = ? WHERE id = ?', [name, time, id])
    return { id, seasonId, name, time }
  }

  deleteNode(id: number): void {
    this.run('DELETE FROM node WHERE id = ?', [id])
  }

  getSetting(key: string): string | null {
    const row = this.all('SELECT value FROM app_setting WHERE key = ?', [key])[0]
    return row ? (row.value as string) : null
  }

  setSetting(key: string, value: string): void {
    this.run('INSERT INTO app_setting (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [key, value])
  }
}
```

- [ ] **Step 6: 运行确认通过**

Run: `npx vitest run src/main/repo.test.ts && npm run typecheck`
Expected: 全部 PASS

- [ ] **Step 7: 提交**

```bash
git add src/main/db.ts src/main/repo.ts src/main/repo.test.ts src/shared/types.ts
git commit -m "feat: sql.js 建库与同盟/赛季/节点/设置数据访问，赛季归档派生判定"
```

---

### Task 7: 成员建档、考勤存取与改名合并（repo 下半）

**Files:**
- Modify: `src/main/repo.ts`, `src/main/repo.test.ts`

- [ ] **Step 1: 追加失败测试到 repo.test.ts**

在文件顶部 import 区追加：

```ts
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodeCsv, parseMembers } from '../core/csv'
import type { MemberRow, UploadInput } from '../shared/types'

const samplesDir = fileURLToPath(new URL('../../samples', import.meta.url))
const sampleFiles = fs.readdirSync(samplesDir).filter(f => f.endsWith('.csv')).sort()
function sampleUpload(idx: number): UploadInput {
  const rawCsv = decodeCsv(new Uint8Array(fs.readFileSync(path.join(samplesDir, sampleFiles[idx]))))
  const fileTime = idx === 0 ? '2026-11-27T08:52:05' : '2026-11-27T09:07:58'
  return { filename: sampleFiles[idx], fileTime, rawCsv, rows: parseMembers(rawCsv) }
}
function makeRow(name: string, meritTotal: number, faction: string): MemberRow {
  return { name, allianceRank: 0, serverRank: 0, contributionWeek: 0, meritWeek: 0, assistWeek: 0, donationWeek: 0, contributionTotal: 0, meritTotal, assistTotal: 0, donationTotal: 0, power: 0, region: '', faction }
}
function syntheticUpload(fileTime: string, rows: MemberRow[]): UploadInput {
  return { filename: `synthetic-${fileTime}.csv`, fileTime, rawCsv: '', rows }
}
```

在文件末尾追加：

```ts
describe('考勤存取与成员建档', () => {
  it('真实样例入库：256 人建档，判定 121 出勤，快照全字段留档', async () => {
    const repo = await freshRepo()
    const a = repo.createAlliance('A')
    const s = repo.createSeason(a.id, 'S1', '2026-11-01T00:00:00')
    const meta = repo.createAttendance(s.id, '2026-11-27T08:52:05', '2026-11-27T09:07:58', [], sampleUpload(0), sampleUpload(1))
    expect(repo.listMembers(a.id).length).toBe(256)
    const detail = repo.getAttendanceDetail(meta.id)
    expect(detail.results.filter(r => r.status === 'attended').length).toBe(121)
    expect(Object.keys(detail.memberIds).length).toBe(256)
    const first = repo.listMembers(a.id).find(m => m.name === '无极可达鸭')!
    const snaps = repo.getMemberSnapshots(first.id)
    expect(snaps.length).toBe(2)
    expect(snaps[0].meritTotal).toBe(6888017)
    expect(snaps[1].meritTotal).toBe(6898910)
  })
  it('新人自动建档不计本次；退盟标记 left；回归恢复 active', async () => {
    const repo = await freshRepo()
    const a = repo.createAlliance('A')
    const s = repo.createSeason(a.id, 'S1', '2026-11-01T00:00:00')
    const m1 = repo.createAttendance(s.id, '2026-11-27T08:00:00', '2026-11-27T09:00:00', [],
      syntheticUpload('2026-11-27T08:00:00', [makeRow('甲', 100, 'A'), makeRow('丙', 50, 'C')]),
      syntheticUpload('2026-11-27T09:00:00', [makeRow('甲', 150, 'A'), makeRow('乙', 999, 'B')]))
    const d1 = repo.getAttendanceDetail(m1.id)
    expect(d1.results.find(r => r.name === '乙')!.status).toBe('new')
    expect(repo.listMembers(a.id).find(m => m.name === '丙')!.status).toBe('left')
    expect(repo.listMembers(a.id).find(m => m.name === '乙')!.status).toBe('active')
    repo.createAttendance(s.id, '2026-11-28T08:00:00', '2026-11-28T09:00:00', [],
      syntheticUpload('2026-11-28T08:00:00', [makeRow('甲', 150, 'A'), makeRow('丙', 50, 'C')]),
      syntheticUpload('2026-11-28T09:00:00', [makeRow('甲', 200, 'A'), makeRow('丙', 60, 'C')]))
    expect(repo.listMembers(a.id).find(m => m.name === '丙')!.status).toBe('active')
  })
  it('删除考勤连带快照回滚，成员档案保留', async () => {
    const repo = await freshRepo()
    const a = repo.createAlliance('A')
    const s = repo.createSeason(a.id, 'S1', '2026-11-01T00:00:00')
    const meta = repo.createAttendance(s.id, '2026-11-27T08:52:05', '2026-11-27T09:07:58', [], sampleUpload(0), sampleUpload(1))
    repo.deleteAttendance(meta.id)
    expect(repo.listAttendances(s.id).length).toBe(0)
    expect(repo.listMembers(a.id).length).toBe(256)
    const m = repo.listMembers(a.id)[0]
    expect(repo.getMemberSnapshots(m.id).length).toBe(0)
  })
  it('忽略名单更新与默认继承（取同盟最近一次考勤）', async () => {
    const repo = await freshRepo()
    const a = repo.createAlliance('A')
    const s = repo.createSeason(a.id, 'S1', '2026-11-01T00:00:00')
    expect(repo.getLastIgnored(a.id)).toEqual([])
    const meta = repo.createAttendance(s.id, '2026-11-27T08:52:05', '2026-11-27T09:07:58', ['无门阀'], sampleUpload(0), sampleUpload(1))
    expect(repo.getLastIgnored(a.id)).toEqual(['无门阀'])
    repo.updateIgnored(meta.id, ['桃'])
    expect(repo.getAttendanceDetail(meta.id).meta.ignored).toEqual(['桃'])
    expect(repo.getLastIgnored(a.id)).toEqual(['桃'])
  })
})

describe('改名合并', () => {
  it('合并后快照改挂目标，旧名解析到目标，历史跟人走', async () => {
    const repo = await freshRepo()
    const a = repo.createAlliance('A')
    const s = repo.createSeason(a.id, 'S1', '2026-11-01T00:00:00')
    repo.createAttendance(s.id, '2026-11-27T08:00:00', '2026-11-27T09:00:00', [],
      syntheticUpload('2026-11-27T08:00:00', [makeRow('旧名', 100, 'A')]),
      syntheticUpload('2026-11-27T09:00:00', [makeRow('旧名', 150, 'A')]))
    repo.createAttendance(s.id, '2026-11-28T08:00:00', '2026-11-28T09:00:00', [],
      syntheticUpload('2026-11-28T08:00:00', [makeRow('新名', 150, 'A')]),
      syntheticUpload('2026-11-28T09:00:00', [makeRow('新名', 200, 'A')]))
    const old = repo.listMembers(a.id).find(m => m.name === '旧名')!
    const target = repo.listMembers(a.id).find(m => m.name === '新名')!
    repo.mergeMembers(old.id, target.id)
    expect(repo.listMembers(a.id).find(m => m.id === old.id)!.status).toBe('merged')
    expect(repo.getMemberSnapshots(target.id).length).toBe(4)
    expect(repo.ensureMember(a.id, '旧名').id).toBe(target.id)
    const stats = repo.getRangeStats(s.id, { start: '2026-11-01T00:00:00', end: '2026-11-30T23:59:59' })
    const row = stats.members.find(m => m.memberId === target.id)!
    expect(row.name).toBe('新名')
    expect(row.eligible).toBe(2)
    expect(row.attended).toBe(2)
  })
})

describe('getRangeStats 赛季/阶段汇总', () => {
  it('整区间落入筛选；全盟与门阀出勤率为各次简单平均；成员跟人累计', async () => {
    const repo = await freshRepo()
    const a = repo.createAlliance('A')
    const s = repo.createSeason(a.id, 'S1', '2026-11-01T00:00:00')
    // 第一次：甲出勤、乙缺勤（A 门阀 1/2）
    repo.createAttendance(s.id, '2026-11-27T08:00:00', '2026-11-27T09:00:00', [],
      syntheticUpload('2026-11-27T08:00:00', [makeRow('甲', 100, 'A'), makeRow('乙', 100, 'A')]),
      syntheticUpload('2026-11-27T09:00:00', [makeRow('甲', 150, 'A'), makeRow('乙', 100, 'A')]))
    // 第二次：甲缺勤、乙出勤（A 门阀 1/2）
    repo.createAttendance(s.id, '2026-11-28T08:00:00', '2026-11-28T09:00:00', [],
      syntheticUpload('2026-11-28T08:00:00', [makeRow('甲', 150, 'A'), makeRow('乙', 100, 'A')]),
      syntheticUpload('2026-11-28T09:00:00', [makeRow('甲', 150, 'A'), makeRow('乙', 120, 'A')]))
    // 范围外一次（整区间未落入）
    repo.createAttendance(s.id, '2026-12-01T08:00:00', '2026-12-01T09:00:00', [],
      syntheticUpload('2026-12-01T08:00:00', [makeRow('甲', 150, 'A')]),
      syntheticUpload('2026-12-01T09:00:00', [makeRow('甲', 999, 'A')]))
    const stats = repo.getRangeStats(s.id, { start: '2026-11-01T00:00:00', end: '2026-11-30T23:59:59' })
    expect(stats.attendanceCount).toBe(2)
    expect(stats.allianceRate).toBeCloseTo(0.5, 10)
    expect(stats.factions.find(f => f.faction === 'A')!.rate).toBeCloseTo(0.5, 10)
    expect(stats.factions.find(f => f.faction === 'A')!.attendances).toBe(2)
    expect(stats.members.find(m => m.name === '甲')!.rate).toBeCloseTo(0.5, 10)
    expect(stats.members.find(m => m.name === '乙')!.rate).toBeCloseTo(0.5, 10)
  })
  it('各次考勤按各自忽略名单计算', async () => {
    const repo = await freshRepo()
    const a = repo.createAlliance('A')
    const s = repo.createSeason(a.id, 'S1', '2026-11-01T00:00:00')
    repo.createAttendance(s.id, '2026-11-27T08:00:00', '2026-11-27T09:00:00', ['B'],
      syntheticUpload('2026-11-27T08:00:00', [makeRow('甲', 100, 'A'), makeRow('乙', 100, 'B')]),
      syntheticUpload('2026-11-27T09:00:00', [makeRow('甲', 150, 'A'), makeRow('乙', 100, 'B')]))
    const stats = repo.getRangeStats(s.id, { start: '2026-11-01T00:00:00', end: '2026-11-30T23:59:59' })
    expect(stats.allianceRate).toBe(1)
    expect(stats.members.some(m => m.name === '乙')).toBe(false)
    expect(stats.factions.some(f => f.faction === 'B')).toBe(false)
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run src/main/repo.test.ts`
Expected: FAIL（方法不存在）

- [ ] **Step 3: 在 Repo 类中追加实现**

import 区追加：

```ts
import { computeAttendance } from '../core/attendance'
import { aggregateAttendance, averageRate, inRange, memberRate } from '../core/stats'
import type { AttendanceDetail, AttendanceMeta, AttendanceStatus, Member, MemberRow, RangeStats, SnapshotRow, UploadInput } from '../shared/types'
```

类内追加方法：

```ts
  // 按昵称建档；命中已合并成员时沿链解析到目标（禁止自动猜测合并）
  ensureMember(allianceId: number, name: string): Member {
    const row = this.all('SELECT id, alliance_id, name, status, merged_into_id FROM member WHERE alliance_id = ? AND name = ?', [allianceId, name])[0]
    if (row) {
      let cur = row
      while (cur.merged_into_id !== null) {
        cur = this.all('SELECT id, alliance_id, name, status, merged_into_id FROM member WHERE id = ?', [cur.merged_into_id])[0]
      }
      return { id: cur.id as number, allianceId: cur.alliance_id as number, name: cur.name as string, status: cur.status as Member['status'], mergedIntoId: null }
    }
    this.run('INSERT INTO member (alliance_id, name, status, created_at) VALUES (?, ?, ?, ?)', [allianceId, name, 'active', this.now()])
    return { id: this.lastId(), allianceId, name, status: 'active', mergedIntoId: null }
  }

  listMembers(allianceId: number): Member[] {
    return this.all('SELECT id, alliance_id, name, status, merged_into_id FROM member WHERE alliance_id = ? ORDER BY id', [allianceId])
      .map(r => ({ id: r.id as number, allianceId: r.alliance_id as number, name: r.name as string, status: r.status as Member['status'], mergedIntoId: (r.merged_into_id as number | null) ?? null }))
  }

  createAttendance(seasonId: number, startTime: string, endTime: string, ignored: string[], before: UploadInput, after: UploadInput): AttendanceMeta {
    const season = this.all('SELECT alliance_id FROM season WHERE id = ?', [seasonId])[0]
    const allianceId = season.alliance_id as number
    this.run('INSERT INTO attendance (season_id, start_time, end_time, ignored, created_at) VALUES (?, ?, ?, ?, ?)', [seasonId, startTime, endTime, JSON.stringify(ignored), this.now()])
    const attendanceId = this.lastId()
    const memberIds = new Map<string, number>()
    for (const file of [before, after]) {
      this.run('INSERT INTO upload (attendance_id, filename, file_time, raw_csv) VALUES (?, ?, ?, ?)', [attendanceId, file.filename, file.fileTime, file.rawCsv])
      const uploadId = this.lastId()
      for (const r of file.rows) {
        const m = this.ensureMember(allianceId, r.name)
        memberIds.set(r.name, m.id)
        this.run(
          'INSERT INTO member_snapshot (upload_id, member_id, name, alliance_rank, server_rank, contribution_week, merit_week, assist_week, donation_week, contribution_total, merit_total, assist_total, donation_total, power, region, faction) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [uploadId, m.id, r.name, r.allianceRank, r.serverRank, r.contributionWeek, r.meritWeek, r.assistWeek, r.donationWeek, r.contributionTotal, r.meritTotal, r.assistTotal, r.donationTotal, r.power, r.region, r.faction]
        )
      }
    }
    const afterNames = new Set(after.rows.map(r => r.name))
    for (const r of before.rows) {
      if (!afterNames.has(r.name)) this.run('UPDATE member SET status = ? WHERE id = ?', ['left', memberIds.get(r.name)!])
    }
    for (const r of after.rows) {
      this.run('UPDATE member SET status = ? WHERE id = ?', ['active', memberIds.get(r.name)!])
    }
    return { id: attendanceId, seasonId, startTime, endTime, ignored, createdAt: this.now() }
  }

  listAttendances(seasonId: number): AttendanceMeta[] {
    return this.all('SELECT id, season_id, start_time, end_time, ignored, created_at FROM attendance WHERE season_id = ? ORDER BY start_time', [seasonId])
      .map(r => this.toMeta(r))
  }

  private toMeta(r: Row): AttendanceMeta {
    return { id: r.id as number, seasonId: r.season_id as number, startTime: r.start_time as string, endTime: r.end_time as string, ignored: JSON.parse(r.ignored as string) as string[], createdAt: r.created_at as string }
  }

  getAttendanceDetail(id: number): AttendanceDetail {
    const meta = this.toMeta(this.all('SELECT id, season_id, start_time, end_time, ignored, created_at FROM attendance WHERE id = ?', [id])[0])
    const uploads = this.all('SELECT id, file_time FROM upload WHERE attendance_id = ? ORDER BY file_time', [id])
    const loadRows = (uploadId: number): { rows: MemberRow[]; ids: Record<string, number> } => {
      const snaps = this.all('SELECT * FROM member_snapshot WHERE upload_id = ?', [uploadId])
      const ids: Record<string, number> = {}
      const rows = snaps.map(s => {
        ids[s.name as string] = s.member_id as number
        return this.snapshotToRow(s)
      })
      return { rows, ids }
    }
    const b = loadRows(uploads[0].id as number)
    const a = loadRows(uploads[1].id as number)
    return { meta, results: computeAttendance(b.rows, a.rows), memberIds: { ...b.ids, ...a.ids } }
  }

  private snapshotToRow(s: Row): MemberRow {
    return {
      name: s.name as string, allianceRank: s.alliance_rank as number, serverRank: s.server_rank as number,
      contributionWeek: s.contribution_week as number, meritWeek: s.merit_week as number, assistWeek: s.assist_week as number,
      donationWeek: s.donation_week as number, contributionTotal: s.contribution_total as number, meritTotal: s.merit_total as number,
      assistTotal: s.assist_total as number, donationTotal: s.donation_total as number, power: s.power as number,
      region: s.region as string, faction: s.faction as string
    }
  }

  updateIgnored(id: number, ignored: string[]): void {
    this.run('UPDATE attendance SET ignored = ? WHERE id = ?', [JSON.stringify(ignored), id])
  }

  deleteAttendance(id: number): void {
    this.run('DELETE FROM member_snapshot WHERE upload_id IN (SELECT id FROM upload WHERE attendance_id = ?)', [id])
    this.run('DELETE FROM upload WHERE attendance_id = ?', [id])
    this.run('DELETE FROM attendance WHERE id = ?', [id])
  }

  getLastIgnored(allianceId: number): string[] {
    const row = this.all('SELECT a.ignored FROM attendance a JOIN season s ON a.season_id = s.id WHERE s.alliance_id = ? ORDER BY a.id DESC LIMIT 1', [allianceId])[0]
    return row ? (JSON.parse(row.ignored as string) as string[]) : []
  }

  getMemberSnapshots(memberId: number): SnapshotRow[] {
    return this.all('SELECT ms.*, u.file_time FROM member_snapshot ms JOIN upload u ON ms.upload_id = u.id WHERE ms.member_id = ? ORDER BY u.file_time', [memberId])
      .map(s => ({ ...this.snapshotToRow(s), id: s.id as number, uploadId: s.upload_id as number, memberId: s.member_id as number, fileTime: s.file_time as string }))
  }

  mergeMembers(oldId: number, targetId: number): void {
    if (oldId === targetId) throw new Error('不能合并到自身')
    const old = this.all('SELECT alliance_id, status FROM member WHERE id = ?', [oldId])[0]
    const target = this.all('SELECT alliance_id, status FROM member WHERE id = ?', [targetId])[0]
    if (!old || !target) throw new Error('成员不存在')
    if (old.alliance_id !== target.alliance_id) throw new Error('只能合并同一同盟的成员')
    if (target.status === 'merged') throw new Error('目标成员已被合并，请沿合并链选择最终成员')
    this.run('UPDATE member_snapshot SET member_id = ? WHERE member_id = ?', [targetId, oldId])
    this.run('UPDATE member SET status = ?, merged_into_id = ? WHERE id = ?', ['merged', targetId, oldId])
  }

  getRangeStats(seasonId: number, range: { start: string; end: string }): RangeStats {
    const atts = this.listAttendances(seasonId).filter(a => inRange(a, range))
    const perAtt = atts.map(meta => {
      const detail = this.getAttendanceDetail(meta.id)
      return { meta, detail, stats: aggregateAttendance(detail.results, meta.ignored) }
    })
    const byMember = new Map<number, AttendanceStatus[]>()
    const lastFaction = new Map<number, string>()
    for (const p of perAtt) {
      const ign = new Set(p.meta.ignored)
      for (const r of p.detail.results) {
        if (ign.has(r.faction) || (r.status !== 'attended' && r.status !== 'absent')) continue
        const mid = p.detail.memberIds[r.name]
        if (mid === undefined) continue
        const list = byMember.get(mid) ?? []
        list.push(r.status)
        byMember.set(mid, list)
        lastFaction.set(mid, r.faction)
      }
    }
    const members = [...byMember.entries()].map(([mid, statuses]) => {
      const m = this.all('SELECT name FROM member WHERE id = ?', [mid])[0]
      return { memberId: mid, name: m.name as string, faction: lastFaction.get(mid) ?? '', ...memberRate(statuses) }
    })
    const factionRates = new Map<string, number[]>()
    for (const p of perAtt) {
      for (const f of p.stats.factions) {
        if (f.eligible === 0) continue
        const list = factionRates.get(f.faction) ?? []
        list.push(f.rate)
        factionRates.set(f.faction, list)
      }
    }
    const factions = [...factionRates.entries()].map(([faction, rates]) => ({ faction, rate: averageRate(rates), attendances: rates.length }))
    return { attendanceCount: atts.length, allianceRate: averageRate(perAtt.map(p => p.stats.rate)), members, factions }
  }
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run && npm run typecheck`
Expected: 全部 PASS

- [ ] **Step 5: 提交**

```bash
git add src/main/repo.ts src/main/repo.test.ts
git commit -m "feat: 成员建档/退盟/回归、考勤存取与删除回滚、忽略名单继承、改名合并、赛季区间汇总"
```

### Task 8: IPC 契约、Excel 导出与主进程接线

**Files:**
- Create: `src/main/ipc.ts`, `src/main/export-excel.ts`
- Modify: `src/shared/types.ts`, `src/main/index.ts`, `src/preload/index.ts`

- [ ] **Step 1: 追加 IPC 契约到 src/shared/types.ts**

先给 Task 6 定义的 `PreviewResult` 增加两个字段（原始 CSV 留档用）：在 `beforeRows: MemberRow[]; afterRows: MemberRow[]` 一行后追加 `beforeRaw: string; afterRaw: string`。

再追加契约（通道名约定 `api:<方法名>`，preload 与 ipc.ts 共用此唯一类型源）：

```ts
// IPC 契约：主进程实现 Api，preload 包装为 Promise 版暴露 window.api
export interface Api {
  listAlliances(): Alliance[]
  createAlliance(name: string): Alliance
  getSetting(key: string): string | null
  setSetting(key: string, value: string): void
  listSeasons(allianceId: number): Season[]
  createSeason(allianceId: number, name: string, startTime: string): Season
  listNodes(seasonId: number): NodeMarker[]
  saveNode(seasonId: number, id: number | null, name: string, time: string): NodeMarker
  deleteNode(seasonId: number, id: number): void
  previewAttendance(before: { name: string; buf: Uint8Array }, after: { name: string; buf: Uint8Array }): PreviewResult
  createAttendance(seasonId: number, startTime: string, endTime: string, ignored: string[], before: UploadInput, after: UploadInput): AttendanceMeta
  listAttendances(seasonId: number): AttendanceMeta[]
  getAttendanceDetail(id: number): AttendanceDetail
  updateIgnored(seasonId: number, id: number, ignored: string[]): void
  deleteAttendance(seasonId: number, id: number): void
  getLastIgnored(allianceId: number): string[]
  listMembers(allianceId: number): Member[]
  getMemberSnapshots(memberId: number): SnapshotRow[]
  mergeMembers(oldId: number, targetId: number): void
  getRangeStats(seasonId: number, range: TimeRange): RangeStats
  savePng(dataUrl: string, defaultName: string): Promise<string | null>
  exportAttendanceExcel(id: number): Promise<string | null>
  exportRangeExcel(seasonId: number, range: TimeRange, label: string): Promise<string | null>
  backupDatabase(): Promise<string | null>
}
```

- [ ] **Step 2: 实现 export-excel.ts**

```ts
import ExcelJS from 'exceljs'
import type { AttendanceMeta, AttendanceStats, MemberResult, RangeStats } from '../shared/types'

const pct = (r: number): string => `${(r * 100).toFixed(1)}%`
const STATUS_LABEL = { attended: '出勤', absent: '缺勤', new: '新人不计', left: '退盟剔除' } as const

export function buildAttendanceWorkbook(meta: AttendanceMeta, stats: AttendanceStats, results: MemberResult[]): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook()
  wb.addWorksheet('汇总').addRows([
    ['考勤区间', `${meta.startTime} ~ ${meta.endTime}`],
    ['全盟出勤率', pct(stats.rate)],
    ['应考勤人数', stats.eligible],
    ['出勤人数', stats.attended],
    ['忽略门阀', meta.ignored.join('、') || '无'],
    ['新增成员（不计本次）', stats.newcomers.join('、') || '无'],
    ['退盟成员（剔除）', stats.leavers.join('、') || '无']
  ])
  const f = wb.addWorksheet('门阀统计')
  f.addRow(['门阀', '应考勤', '出勤', '出勤率', '平均增加战功（仅出勤者）'])
  for (const x of stats.factions) f.addRow([x.faction, x.eligible, x.attended, pct(x.rate), Math.round(x.avgDelta)])
  const abs = wb.addWorksheet('缺勤名单')
  abs.addRow(['门阀', '成员'])
  for (const x of stats.factions) for (const n of x.absentees) abs.addRow([x.faction, n])
  const det = wb.addWorksheet('成员明细')
  det.addRow(['成员', '门阀', '战功（前）', '战功（后）', '增量', '判定'])
  for (const r of results) det.addRow([r.name, r.faction, r.meritBefore ?? '', r.meritAfter ?? '', r.delta ?? '', STATUS_LABEL[r.status]])
  return wb
}

export function buildRangeWorkbook(label: string, stats: RangeStats): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook()
  wb.addWorksheet('汇总').addRows([
    ['统计范围', label],
    ['考勤次数', stats.attendanceCount],
    ['全盟出勤率（各次简单平均）', pct(stats.allianceRate)]
  ])
  const f = wb.addWorksheet('门阀统计')
  f.addRow(['门阀', '出勤率（简单平均）', '参与考勤次数'])
  for (const x of stats.factions) f.addRow([x.faction, pct(x.rate), x.attendances])
  const m = wb.addWorksheet('成员明细')
  m.addRow(['成员', '门阀', '应参与', '出勤', '出勤率'])
  for (const x of stats.members) m.addRow([x.name, x.faction, x.eligible, x.attended, pct(x.rate)])
  return wb
}
```

- [ ] **Step 3: 实现 ipc.ts**

```ts
import { BrowserWindow, dialog, ipcMain } from 'electron'
import fs from 'node:fs'
import { decodeCsv, parseFileTime, parseMembers } from '../core/csv'
import { aggregateAttendance } from '../core/stats'
import type { Api } from '../shared/types'
import { buildAttendanceWorkbook, buildRangeWorkbook } from './export-excel'
import type { Repo } from './repo'

export function registerIpc(repo: Repo, deps: { dbBytes: () => Uint8Array; win: BrowserWindow }): void {
  // 归档赛季只读守卫（spec §3）
  const guard = (seasonId: number): void => {
    if (!repo.isLatestSeason(seasonId)) throw new Error('归档赛季只读，不可修改')
  }
  const saveDialog = async (defaultName: string, ext: string): Promise<string | null> => {
    const res = await dialog.showSaveDialog(deps.win, { defaultPath: defaultName, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] })
    return res.canceled || !res.filePath ? null : res.filePath
  }
  const handlers: Api = {
    listAlliances: () => repo.listAlliances(),
    createAlliance: name => repo.createAlliance(name),
    getSetting: key => repo.getSetting(key),
    setSetting: (key, value) => repo.setSetting(key, value),
    listSeasons: allianceId => repo.listSeasons(allianceId),
    createSeason: (allianceId, name, startTime) => repo.createSeason(allianceId, name, startTime),
    listNodes: seasonId => repo.listNodes(seasonId),
    saveNode: (seasonId, id, name, time) => { guard(seasonId); return repo.saveNode(seasonId, id, name, time) },
    deleteNode: (seasonId, id) => { guard(seasonId); repo.deleteNode(id) },
    previewAttendance: (before, after) => {
      const beforeRaw = decodeCsv(before.buf)
      const afterRaw = decodeCsv(after.buf)
      const beforeRows = parseMembers(beforeRaw)
      const afterRows = parseMembers(afterRaw)
      const bn = new Set(beforeRows.map(r => r.name))
      const an = new Set(afterRows.map(r => r.name))
      return {
        beforeName: before.name, afterName: after.name,
        beforeTime: parseFileTime(before.name), afterTime: parseFileTime(after.name),
        common: beforeRows.filter(r => an.has(r.name)).length,
        newcomers: afterRows.filter(r => !bn.has(r.name)).map(r => r.name),
        leavers: beforeRows.filter(r => !an.has(r.name)).map(r => r.name),
        beforeRows, afterRows, beforeRaw, afterRaw
      }
    },
    createAttendance: (seasonId, startTime, endTime, ignored, before, after) => {
      guard(seasonId)
      return repo.createAttendance(seasonId, startTime, endTime, ignored, before, after)
    },
    listAttendances: seasonId => repo.listAttendances(seasonId),
    getAttendanceDetail: id => repo.getAttendanceDetail(id),
    updateIgnored: (seasonId, id, ignored) => { guard(seasonId); repo.updateIgnored(id, ignored) },
    deleteAttendance: (seasonId, id) => { guard(seasonId); repo.deleteAttendance(id) },
    getLastIgnored: allianceId => repo.getLastIgnored(allianceId),
    listMembers: allianceId => repo.listMembers(allianceId),
    getMemberSnapshots: memberId => repo.getMemberSnapshots(memberId),
    mergeMembers: (oldId, targetId) => repo.mergeMembers(oldId, targetId),
    getRangeStats: (seasonId, range) => repo.getRangeStats(seasonId, range),
    savePng: async (dataUrl, defaultName) => {
      const file = await saveDialog(defaultName, 'png')
      if (!file) return null
      fs.writeFileSync(file, Buffer.from(dataUrl.split(',')[1], 'base64'))
      return file
    },
    exportAttendanceExcel: async id => {
      const detail = repo.getAttendanceDetail(id)
      const stats = aggregateAttendance(detail.results, detail.meta.ignored)
      const file = await saveDialog(`考勤_${detail.meta.startTime.slice(0, 10)}.xlsx`, 'xlsx')
      if (!file) return null
      await buildAttendanceWorkbook(detail.meta, stats, detail.results).xlsx.writeFile(file)
      return file
    },
    exportRangeExcel: async (seasonId, range, label) => {
      const stats = repo.getRangeStats(seasonId, range)
      const file = await saveDialog(`统计_${range.start.slice(0, 10)}_${range.end.slice(0, 10)}.xlsx`, 'xlsx')
      if (!file) return null
      await buildRangeWorkbook(label, stats).xlsx.writeFile(file)
      return file
    },
    backupDatabase: async () => {
      const file = await saveDialog(`attendance-backup-${new Date().toISOString().slice(0, 10)}.db`, 'db')
      if (!file) return null
      fs.writeFileSync(file, Buffer.from(deps.dbBytes()))
      return file
    }
  }
  for (const [name, fn] of Object.entries(handlers)) {
    ipcMain.handle(`api:${name}`, (_event, ...args: unknown[]) => (fn as (...a: unknown[]) => unknown)(...args))
  }
}
```

- [ ] **Step 4: 实现 preload/index.ts**

```ts
import { contextBridge, ipcRenderer } from 'electron'
import type { Api } from '../shared/types'

type AsyncApi = { [K in keyof Api]: (...args: Parameters<Api[K]>) => Promise<Awaited<ReturnType<Api[K]>>> }

const METHODS: (keyof Api)[] = [
  'listAlliances', 'createAlliance', 'getSetting', 'setSetting',
  'listSeasons', 'createSeason', 'listNodes', 'saveNode', 'deleteNode',
  'previewAttendance', 'createAttendance', 'listAttendances', 'getAttendanceDetail',
  'updateIgnored', 'deleteAttendance', 'getLastIgnored',
  'listMembers', 'getMemberSnapshots', 'mergeMembers', 'getRangeStats',
  'savePng', 'exportAttendanceExcel', 'exportRangeExcel', 'backupDatabase'
]

const api = Object.fromEntries(
  METHODS.map(m => [m, (...args: unknown[]) => ipcRenderer.invoke(`api:${m}`, ...args)])
) as AsyncApi

contextBridge.exposeInMainWorld('api', api)
```

- [ ] **Step 5: 接线 main/index.ts**

替换为：

```ts
import { app, BrowserWindow } from 'electron'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { openDb } from './db'
import { registerIpc } from './ipc'
import { Repo } from './repo'

const req = createRequire(__filename)

async function bootstrap(): Promise<void> {
  const wasm = new Uint8Array(fs.readFileSync(req.resolve('sql.js/dist/sql-wasm.wasm')))
  const dbPath = path.join(app.getPath('userData'), 'attendance.db')
  const existing = fs.existsSync(dbPath) ? new Uint8Array(fs.readFileSync(dbPath)) : undefined
  const db = await openDb(wasm, existing)
  const repo = new Repo(db, () => fs.writeFileSync(dbPath, Buffer.from(db.export())))
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    title: '三战考勤工具',
    webPreferences: { preload: path.join(__dirname, '../preload/index.js'), contextIsolation: true, sandbox: false }
  })
  registerIpc(repo, { dbBytes: () => db.export(), win })
  if (process.env.ELECTRON_RENDERER_URL) {
    win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    win.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(() => {
  bootstrap()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) bootstrap()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
```

- [ ] **Step 6: 验证**

Run: `npm run typecheck && npm test && npm run build`
Expected: typecheck 无错误、测试全 PASS、electron-vite 构建成功（后台非交互）

- [ ] **Step 7: 提交**

```bash
git add src/shared/types.ts src/main/ src/preload/
git commit -m "feat: 类型化 IPC 契约与主进程接线，Excel 四 sheet 导出、PNG 落盘、数据库备份"
```

---

### Task 9: 渲染壳与全局状态（App + useAppState）

**Files:**
- Create: `src/renderer/src/api.ts`, `src/renderer/src/hooks/use-app-state.ts`
- Modify: `src/renderer/src/App.tsx`, `src/renderer/src/main.tsx`

- [ ] **Step 1: 实现 api.ts**

```ts
import type { Api } from '../../shared/types'

export type AsyncApi = { [K in keyof Api]: (...args: Parameters<Api[K]>) => Promise<Awaited<ReturnType<Api[K]>>> }

declare global {
  interface Window { api: AsyncApi }
}

export const api = window.api
```

- [ ] **Step 2: 实现 use-app-state.ts**

```ts
import { useCallback, useEffect, useState } from 'react'
import type { Alliance, Season } from '../../../shared/types'
import { api } from '../api'

// 同盟本地记忆 + 赛季默认最新（spec §3）
export function useAppState(): {
  ready: boolean
  alliances: Alliance[]
  allianceId: number | null
  seasons: Season[]
  seasonId: number | null
  selectAlliance: (id: number) => Promise<void>
  selectSeason: (id: number) => void
  createAlliance: (name: string) => Promise<void>
  refreshSeasons: () => Promise<void>
} {
  const [ready, setReady] = useState(false)
  const [alliances, setAlliances] = useState<Alliance[]>([])
  const [allianceId, setAllianceId] = useState<number | null>(null)
  const [seasons, setSeasons] = useState<Season[]>([])
  const [seasonId, setSeasonId] = useState<number | null>(null)

  const selectAlliance = useCallback(async (id: number) => {
    setAllianceId(id)
    await api.setSetting('last_alliance_id', String(id))
    const list = await api.listSeasons(id)
    setSeasons(list)
    setSeasonId(list.length ? list[list.length - 1].id : null)
  }, [])

  const refreshSeasons = useCallback(async () => {
    if (allianceId === null) return
    const list = await api.listSeasons(allianceId)
    setSeasons(list)
    setSeasonId(list.length ? list[list.length - 1].id : null)
  }, [allianceId])

  useEffect(() => {
    ;(async () => {
      const list = await api.listAlliances()
      setAlliances(list)
      const last = await api.getSetting('last_alliance_id')
      const current = list.find(a => a.id === Number(last)) ?? list[0]
      if (current) await selectAlliance(current.id)
      setReady(true)
    })()
  }, [selectAlliance])

  const createAlliance = useCallback(async (name: string) => {
    const a = await api.createAlliance(name)
    setAlliances(await api.listAlliances())
    await selectAlliance(a.id)
  }, [selectAlliance])

  return { ready, alliances, allianceId, seasons, seasonId, selectAlliance, selectSeason: setSeasonId, createAlliance, refreshSeasons }
}
```

- [ ] **Step 3: 实现 App.tsx（壳 + 导航，页面先占位）**

```tsx
import { Button, Empty, Input, Layout, Nav, Select, Space, Tag, Toast } from '@douyinfe/semi-ui'
import { useState } from 'react'
import { api } from './api'
import { useAppState } from './hooks/use-app-state'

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
    const file = await api.backupDatabase()
    if (file) Toast.success(`已备份到 ${file}`)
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
        {page === 'upload' && <div>考勤页（Task 10）</div>}
        {page === 'result' && <div>结果页（Task 11）attendanceId={attendanceId}</div>}
        {page === 'stats' && <div>统计页（Task 12）</div>}
        {page === 'members' && <div>成员页（Task 13）</div>}
        {page === 'season' && <div>赛季页（Task 14）</div>}
      </Layout.Content>
    </Layout>
  )
}
```

（`setAttendanceId` 在 Task 10 接入上传回调后使用；本任务先保留状态定义，`attendanceId` 已在占位 JSX 中引用。）

- [ ] **Step 4: main.tsx 引入 Semi 样式**

```tsx
import '@douyinfe/semi-ui/dist/css/semi.min.css'
import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
```

- [ ] **Step 5: 验证**

Run: `npm run typecheck && npm test && npm run build`
Expected: 全部通过

- [ ] **Step 6: 提交**

```bash
git add src/renderer/
git commit -m "feat: 渲染壳——同盟记忆/赛季默认最新切换器、导航、备份入口"
```

### Task 10: 考勤上传页（upload-page.tsx）

**Files:**
- Create: `src/renderer/src/pages/upload-page.tsx`
- Modify: `src/renderer/src/App.tsx`（接入页面）

- [ ] **Step 1: 实现 upload-page.tsx**

```tsx
import { Button, DatePicker, Descriptions, Modal, Space, Toast, Typography } from '@douyinfe/semi-ui'
import { useState } from 'react'
import { formatLocal } from '../../../core/csv'
import type { PreviewResult, UploadInput } from '../../../shared/types'
import { api } from '../api'

interface Props {
  seasonId: number | null
  allianceId: number
  isLatest: boolean
  onCreated: (id: number) => void
}

export default function UploadPage({ seasonId, allianceId, isLatest, onCreated }: Props): JSX.Element {
  const [beforeFile, setBeforeFile] = useState<File | null>(null)
  const [afterFile, setAfterFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<PreviewResult | null>(null)
  const [timeA, setTimeA] = useState<string | null>(null)
  const [timeB, setTimeB] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  if (seasonId === null) return <Typography.Text>当前同盟还没有赛季，请先到「赛季」页创建。</Typography.Text>
  if (!isLatest) return <Typography.Text>归档赛季只读，请切换到最新赛季进行考勤。</Typography.Text>

  const doPreview = async (): Promise<void> => {
    if (!beforeFile || !afterFile) { Toast.warning('请选择两份 CSV'); return }
    setBusy(true)
    try {
      const p = await api.previewAttendance(
        { name: beforeFile.name, buf: new Uint8Array(await beforeFile.arrayBuffer()) },
        { name: afterFile.name, buf: new Uint8Array(await afterFile.arrayBuffer()) }
      )
      setPreview(p)
      setTimeA(p.beforeTime)
      setTimeB(p.afterTime)
      if (!p.beforeTime || !p.afterTime) Toast.warning('文件名时间解析失败，请手动指定时间')
    } catch (e) {
      Toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const confirm = async (): Promise<void> => {
    if (!preview || !timeA || !timeB) { Toast.warning('请补全两份表格的时间'); return }
    // 前后以时间排序决定，而非选择顺序
    const entries = [
      { time: timeA, input: { filename: preview.beforeName, fileTime: timeA, rawCsv: preview.beforeRaw, rows: preview.beforeRows } as UploadInput },
      { time: timeB, input: { filename: preview.afterName, fileTime: timeB, rawCsv: preview.afterRaw, rows: preview.afterRows } as UploadInput }
    ].sort((x, y) => x.time.localeCompare(y.time))
    const start = entries[0].time
    const end = entries[1].time
    const doCreate = async (): Promise<void> => {
      const ignored = await api.getLastIgnored(allianceId)
      const meta = await api.createAttendance(seasonId, start, end, ignored, entries[0].input, entries[1].input)
      Toast.success('考勤已生成')
      onCreated(meta.id)
    }
    const dup = (await api.listAttendances(seasonId)).some(a => a.startTime === start && a.endTime === end)
    if (dup) {
      Modal.confirm({ title: '重复考勤', content: '已存在相同时间区间的考勤，仍要创建吗？', onOk: doCreate })
    } else {
      await doCreate()
    }
  }

  const timePicker = (value: string | null, onChange: (v: string | null) => void): JSX.Element => (
    <DatePicker type="dateTime" value={value ? new Date(value) : null}
      onChange={d => onChange(d instanceof Date ? formatLocal(d) : null)} />
  )

  return (
    <Space vertical align="start" spacing="loose" style={{ width: '100%' }}>
      <Typography.Title heading={4}>新建考勤</Typography.Title>
      <Space>
        <label>较早一份：<input type="file" accept=".csv" onChange={e => setBeforeFile(e.target.files?.[0] ?? null)} /></label>
        <label>较晚一份：<input type="file" accept=".csv" onChange={e => setAfterFile(e.target.files?.[0] ?? null)} /></label>
        <Button theme="solid" loading={busy} onClick={doPreview}>解析预览</Button>
      </Space>
      {preview && (
        <>
          <Descriptions row data={[
            { key: '共同成员', value: `${preview.common} 人` },
            { key: '新增（不计本次）', value: preview.newcomers.join('、') || '无' },
            { key: '退盟（剔除）', value: preview.leavers.join('、') || '无' }
          ]} />
          <Space>
            <span>{preview.beforeName} 时间：</span>{timePicker(timeA, setTimeA)}
            <span>{preview.afterName} 时间：</span>{timePicker(timeB, setTimeB)}
          </Space>
          <Button theme="solid" type="primary" onClick={confirm}>确认生成考勤</Button>
        </>
      )}
    </Space>
  )
}
```

- [ ] **Step 2: App.tsx 接入**

import 区追加 `import UploadPage from './pages/upload-page'`；把占位行 `{page === 'upload' && <div>考勤页（Task 10）</div>}` 替换为：

```tsx
{page === 'upload' && (
  <UploadPage seasonId={state.seasonId} allianceId={state.allianceId} isLatest={season?.isLatest ?? false}
    onCreated={id => { setAttendanceId(id); setPage('result') }} />
)}
```

- [ ] **Step 3: 验证**

Run: `npm run typecheck && npm test && npm run build`
Expected: 全部通过

- [ ] **Step 4: 提交**

```bash
git add src/renderer/src/pages/upload-page.tsx src/renderer/src/App.tsx
git commit -m "feat: 考勤上传页——解析预览、时间手动兜底、重复提示、按时间排序定前后"
```

---

### Task 11: 考勤结果页与 PNG 导出视图

**Files:**
- Create: `src/renderer/src/components/export-view.tsx`, `src/renderer/src/pages/result-page.tsx`
- Modify: `src/renderer/src/App.tsx`

- [ ] **Step 1: 实现 export-view.tsx（750px 手机长图布局，纯内联样式保证截图稳定）**

```tsx
import type { CSSProperties } from 'react'
import type { AttendanceStats, RangeStats } from '../../../shared/types'

export type ExportModel =
  | { kind: 'attendance'; title: string; subtitle: string; stats: AttendanceStats }
  | { kind: 'range'; title: string; subtitle: string; stats: RangeStats }

const pct = (r: number): string => `${(r * 100).toFixed(1)}%`
const th: CSSProperties = { padding: '8px 10px', borderBottom: '2px solid #e5e5e5', textAlign: 'left', fontSize: 13, color: '#666' }
const td: CSSProperties = { padding: '8px 10px', borderBottom: '1px solid #f0f0f0', fontSize: 13 }

export default function ExportView({ model }: { model: ExportModel }): JSX.Element {
  return (
    <div style={{ width: 750, padding: 24, background: '#fff', fontFamily: 'sans-serif', color: '#222', boxSizing: 'border-box' }}>
      <h2 style={{ margin: '0 0 4px' }}>{model.title}</h2>
      <div style={{ color: '#888', fontSize: 13, marginBottom: 16 }}>{model.subtitle}</div>
      <div style={{ fontSize: 28, fontWeight: 700, marginBottom: 16 }}>全盟出勤率 {pct(model.stats.allianceRate)}</div>
      {model.kind === 'attendance' ? (
        <>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={th}>门阀</th><th style={th}>应考勤</th><th style={th}>出勤</th><th style={th}>出勤率</th><th style={th}>平均增加战功</th></tr></thead>
            <tbody>
              {model.stats.factions.map(f => (
                <tr key={f.faction}>
                  <td style={td}>{f.faction}</td><td style={td}>{f.eligible}</td><td style={td}>{f.attended}</td>
                  <td style={td}>{pct(f.rate)}</td><td style={td}>{Math.round(f.avgDelta)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h3 style={{ margin: '20px 0 8px' }}>缺勤名单</h3>
          {model.stats.factions.filter(f => f.absentees.length > 0).map(f => (
            <div key={f.faction} style={{ marginBottom: 8, fontSize: 13 }}><strong>{f.faction}</strong>：{f.absentees.join('、')}</div>
          ))}
          {model.stats.newcomers.length > 0 && <div style={{ fontSize: 13, color: '#888', marginTop: 12 }}>新增（不计本次）：{model.stats.newcomers.join('、')}</div>}
          {model.stats.leavers.length > 0 && <div style={{ fontSize: 13, color: '#888' }}>退盟（剔除）：{model.stats.leavers.join('、')}</div>}
        </>
      ) : (
        <>
          <div style={{ fontSize: 13, color: '#888', marginBottom: 8 }}>考勤次数 {model.stats.attendanceCount}，出勤率为各次简单平均</div>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={th}>门阀</th><th style={th}>出勤率</th><th style={th}>参与考勤次数</th></tr></thead>
            <tbody>
              {model.stats.factions.map(f => (
                <tr key={f.faction}><td style={td}>{f.faction}</td><td style={td}>{pct(f.rate)}</td><td style={td}>{f.attendances}</td></tr>
              ))}
            </tbody>
          </table>
          <h3 style={{ margin: '20px 0 8px' }}>成员出勤</h3>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={th}>成员</th><th style={th}>门阀</th><th style={th}>应参与</th><th style={th}>出勤</th><th style={th}>出勤率</th></tr></thead>
            <tbody>
              {model.stats.members.map(m => (
                <tr key={m.memberId}><td style={td}>{m.name}</td><td style={td}>{m.faction}</td><td style={td}>{m.eligible}</td><td style={td}>{m.attended}</td><td style={td}>{pct(m.rate)}</td></tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  )
}
```

- [ ] **Step 2: 实现 result-page.tsx**

```tsx
import { Button, CheckboxGroup, Space, Spin, Table, Toast, Typography } from '@douyinfe/semi-ui'
import { toPng } from 'html-to-image'
import { useEffect, useRef, useState } from 'react'
import { aggregateAttendance } from '../../../core/stats'
import type { AttendanceDetail } from '../../../shared/types'
import { api } from '../api'
import ExportView from '../components/export-view'

interface Props { attendanceId: number; seasonId: number; isLatest: boolean }

const pct = (r: number): string => `${(r * 100).toFixed(1)}%`

export default function ResultPage({ attendanceId, seasonId, isLatest }: Props): JSX.Element {
  const [detail, setDetail] = useState<AttendanceDetail | null>(null)
  const [ignored, setIgnored] = useState<string[]>([])
  const exportRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    api.getAttendanceDetail(attendanceId).then(d => { setDetail(d); setIgnored(d.meta.ignored) })
  }, [attendanceId])

  if (!detail) return <Spin />
  const stats = aggregateAttendance(detail.results, ignored)
  const allFactions = [...new Set(detail.results.map(r => r.faction))]
  const model = { kind: 'attendance' as const, title: '三战考勤', subtitle: `${detail.meta.startTime} ~ ${detail.meta.endTime}`, stats }

  const toggle = async (list: string[]): Promise<void> => {
    setIgnored(list)
    if (isLatest) await api.updateIgnored(seasonId, attendanceId, list)
  }
  const exportPng = async (): Promise<void> => {
    const dataUrl = await toPng(exportRef.current!, { pixelRatio: 2, backgroundColor: '#ffffff' })
    const file = await api.savePng(dataUrl, `考勤_${detail.meta.startTime.slice(0, 10)}.png`)
    if (file) Toast.success(`已导出 ${file}`)
  }
  const exportExcel = async (): Promise<void> => {
    const file = await api.exportAttendanceExcel(attendanceId)
    if (file) Toast.success(`已导出 ${file}`)
  }

  return (
    <Space vertical align="start" spacing="loose" style={{ width: '100%' }}>
      <Typography.Title heading={4}>考勤结果　{detail.meta.startTime} ~ {detail.meta.endTime}</Typography.Title>
      <Typography.Title heading={2}>全盟出勤率 {pct(stats.rate)}（{stats.attended}/{stats.eligible}）</Typography.Title>
      <Space>
        <span>忽略门阀（仅本次）：</span>
        <CheckboxGroup value={ignored} onChange={v => toggle(v as string[])} options={allFactions} />
      </Space>
      <Table rowKey="faction" pagination={false} dataSource={stats.factions} columns={[
        { title: '门阀', dataIndex: 'faction' },
        { title: '应考勤', dataIndex: 'eligible' },
        { title: '出勤', dataIndex: 'attended' },
        { title: '出勤率', dataIndex: 'rate', render: (v: number) => pct(v) },
        { title: '平均增加战功（仅出勤者）', dataIndex: 'avgDelta', render: (v: number) => Math.round(v) },
        { title: '缺勤名单', dataIndex: 'absentees', render: (v: string[]) => v.join('、') || '无' }
      ]} />
      {stats.newcomers.length > 0 && <Typography.Text type="tertiary">新增（不计本次）：{stats.newcomers.join('、')}</Typography.Text>}
      {stats.leavers.length > 0 && <Typography.Text type="tertiary">退盟（剔除）：{stats.leavers.join('、')}</Typography.Text>}
      <Space>
        <Button theme="solid" onClick={exportPng}>生成 PNG 长图</Button>
        <Button theme="solid" onClick={exportExcel}>生成 Excel</Button>
      </Space>
      <div ref={exportRef} style={{ position: 'fixed', left: -10000, top: 0 }}>
        <ExportView model={model} />
      </div>
    </Space>
  )
}
```

- [ ] **Step 3: App.tsx 接入**

import 追加 `import ResultPage from './pages/result-page'`；占位行 `{page === 'result' && <div>结果页（Task 11）attendanceId={attendanceId}</div>}` 替换为：

```tsx
{page === 'result' && attendanceId !== null && state.seasonId !== null && (
  <ResultPage attendanceId={attendanceId} seasonId={state.seasonId} isLatest={season?.isLatest ?? false} />
)}
```

- [ ] **Step 4: 验证**

Run: `npm run typecheck && npm test && npm run build`
Expected: 全部通过

- [ ] **Step 5: 提交**

```bash
git add src/renderer/src/components/export-view.tsx src/renderer/src/pages/result-page.tsx src/renderer/src/App.tsx
git commit -m "feat: 考勤结果页——全盟/门阀统计、忽略勾选即时重算、PNG 长图与 Excel 导出"
```

### Task 12: 统计页（stats-page.tsx）

**Files:**
- Create: `src/renderer/src/pages/stats-page.tsx`
- Modify: `src/renderer/src/App.tsx`

- [ ] **Step 1: 实现 stats-page.tsx**

```tsx
import { Button, DatePicker, Modal, Radio, RadioGroup, Select, Space, Table, Toast, Typography } from '@douyinfe/semi-ui'
import { toPng } from 'html-to-image'
import { useCallback, useEffect, useRef, useState } from 'react'
import { formatLocal } from '../../../core/csv'
import type { AttendanceMeta, MemberStatRow, NodeMarker, RangeStats, TimeRange } from '../../../shared/types'
import { api } from '../api'
import ExportView from '../components/export-view'

interface Props {
  seasonId: number
  seasonStartTime: string
  isLatest: boolean
  onView: (attendanceId: number) => void
}

const pct = (r: number): string => `${(r * 100).toFixed(1)}%`

export default function StatsPage({ seasonId, seasonStartTime, isLatest, onView }: Props): JSX.Element {
  const [mode, setMode] = useState<'time' | 'node'>('time')
  const [timeRange, setTimeRange] = useState<TimeRange | null>(null)
  const [nodeStart, setNodeStart] = useState<string | null>(null)
  const [nodeEnd, setNodeEnd] = useState<string | null>(null)
  const [nodes, setNodes] = useState<NodeMarker[]>([])
  const [history, setHistory] = useState<AttendanceMeta[]>([])
  const [stats, setStats] = useState<RangeStats | null>(null)
  const [label, setLabel] = useState('')
  const exportRef = useRef<HTMLDivElement>(null)

  const reload = useCallback(async () => {
    setNodes(await api.listNodes(seasonId))
    setHistory(await api.listAttendances(seasonId))
  }, [seasonId])

  useEffect(() => { reload(); setStats(null) }, [reload])

  const nodeOptions = [
    { label: '赛季开始（内置）', value: seasonStartTime },
    ...nodes.map(n => ({ label: n.name, value: n.time }))
  ]

  const currentRange = (): TimeRange | null => {
    if (mode === 'time') return timeRange
    if (nodeStart && nodeEnd && nodeStart <= nodeEnd) return { start: nodeStart, end: nodeEnd }
    return null
  }

  const query = async (): Promise<void> => {
    const range = currentRange()
    if (!range) { Toast.warning('请选择完整的统计范围'); return }
    setStats(await api.getRangeStats(seasonId, range))
    setLabel(mode === 'time' ? `${range.start} ~ ${range.end}` : `${nodeOptions.find(o => o.value === range.start)?.label ?? range.start} → ${nodeOptions.find(o => o.value === range.end)?.label ?? range.end}`)
  }

  const remove = (id: number): void => {
    Modal.confirm({
      title: '删除考勤', content: '删除后相关统计自动回滚，成员档案保留。确定删除？',
      onOk: async () => { await api.deleteAttendance(seasonId, id); await reload(); if (stats) await query() }
    })
  }

  const exportPng = async (): Promise<void> => {
    if (!stats) return
    const dataUrl = await toPng(exportRef.current!, { pixelRatio: 2, backgroundColor: '#ffffff' })
    const file = await api.savePng(dataUrl, `统计_${label}.png`)
    if (file) Toast.success(`已导出 ${file}`)
  }
  const exportExcel = async (): Promise<void> => {
    const range = currentRange()
    if (!range || !stats) return
    const file = await api.exportRangeExcel(seasonId, range, label)
    if (file) Toast.success(`已导出 ${file}`)
  }

  return (
    <Space vertical align="start" spacing="loose" style={{ width: '100%' }}>
      <Typography.Title heading={4}>赛季统计</Typography.Title>
      <Space wrap>
        <RadioGroup value={mode} onChange={e => setMode(e.target.value as 'time' | 'node')}>
          <Radio value="time">时间范围</Radio>
          <Radio value="node">节点范围</Radio>
        </RadioGroup>
        {mode === 'time' ? (
          <DatePicker type="dateTimeRange" value={timeRange ? [new Date(timeRange.start), new Date(timeRange.end)] : null}
            onChange={v => {
              const arr = v as Date[] | null
              setTimeRange(arr && arr.length === 2 ? { start: formatLocal(arr[0]), end: formatLocal(arr[1]) } : null)
            }} />
        ) : (
          <>
            <Select placeholder="起节点" style={{ width: 200 }} optionList={nodeOptions} value={nodeStart ?? undefined} onChange={v => setNodeStart(v as string)} />
            <Select placeholder="止节点" style={{ width: 200 }} optionList={nodeOptions} value={nodeEnd ?? undefined} onChange={v => setNodeEnd(v as string)} />
          </>
        )}
        <Button theme="solid" onClick={query}>查询</Button>
      </Space>
      {stats && (
        <>
          <Typography.Title heading={3}>全盟出勤率 {pct(stats.allianceRate)}（{stats.attendanceCount} 次考勤，各次简单平均）</Typography.Title>
          <Table rowKey="faction" pagination={false} dataSource={stats.factions} columns={[
            { title: '门阀', dataIndex: 'faction' },
            { title: '出勤率（简单平均）', dataIndex: 'rate', render: (v: number) => pct(v) },
            { title: '参与考勤次数', dataIndex: 'attendances' }
          ]} />
          <Table rowKey="memberId" dataSource={stats.members} columns={[
            { title: '成员', dataIndex: 'name' },
            { title: '门阀', dataIndex: 'faction' },
            { title: '应参与', dataIndex: 'eligible' },
            { title: '出勤', dataIndex: 'attended' },
            { title: '出勤率', dataIndex: 'rate', render: (v: number) => pct(v), sorter: (a: MemberStatRow, b: MemberStatRow) => a.rate - b.rate }
          ]} />
          <Space>
            <Button theme="solid" onClick={exportPng}>生成 PNG 长图</Button>
            <Button theme="solid" onClick={exportExcel}>生成 Excel</Button>
          </Space>
          <div ref={exportRef} style={{ position: 'fixed', left: -10000, top: 0 }}>
            <ExportView model={{ kind: 'range', title: '三战考勤统计', subtitle: label, stats }} />
          </div>
        </>
      )}
      <Typography.Title heading={5}>考勤历史</Typography.Title>
      <Table rowKey="id" pagination={false} dataSource={history} columns={[
        { title: '开始', dataIndex: 'startTime' },
        { title: '结束', dataIndex: 'endTime' },
        { title: '忽略门阀', dataIndex: 'ignored', render: (v: string[]) => v.join('、') || '无' },
        { title: '操作', render: (_: unknown, r: AttendanceMeta) => (
          <Space>
            <Button size="small" onClick={() => onView(r.id)}>查看</Button>
            {isLatest && <Button size="small" type="danger" onClick={() => remove(r.id)}>删除</Button>}
          </Space>
        ) }
      ]} />
    </Space>
  )
}
```

- [ ] **Step 2: App.tsx 接入**

import 追加 `import StatsPage from './pages/stats-page'`；占位行 `{page === 'stats' && <div>统计页（Task 12）</div>}` 替换为：

```tsx
{page === 'stats' && state.seasonId !== null && season && (
  <StatsPage seasonId={state.seasonId} seasonStartTime={season.startTime} isLatest={season.isLatest}
    onView={id => { setAttendanceId(id); setPage('result') }} />
)}
```

- [ ] **Step 3: 验证**

Run: `npm run typecheck && npm test && npm run build`
Expected: 全部通过

- [ ] **Step 4: 提交**

```bash
git add src/renderer/src/pages/stats-page.tsx src/renderer/src/App.tsx
git commit -m "feat: 统计页——时间/节点双模式筛选、成员门阀全盟汇总、考勤历史查看删除、范围导出"
```

---

### Task 13: 成员页（members-page.tsx）

**Files:**
- Create: `src/renderer/src/pages/members-page.tsx`
- Modify: `src/renderer/src/App.tsx`

- [ ] **Step 1: 实现 members-page.tsx**

```tsx
import { Button, Modal, Select, SideSheet, Space, Table, Tag, Toast, Typography } from '@douyinfe/semi-ui'
import { useCallback, useEffect, useState } from 'react'
import type { Member, SnapshotRow } from '../../../shared/types'
import { api } from '../api'

interface Props { allianceId: number }

const STATUS_LABEL = { active: '在盟', left: '退盟', merged: '已合并' } as const
const STATUS_COLOR = { active: 'green', left: 'grey', merged: 'orange' } as const

export default function MembersPage({ allianceId }: Props): JSX.Element {
  const [members, setMembers] = useState<Member[]>([])
  const [filter, setFilter] = useState<'all' | 'active' | 'left'>('all')
  const [detail, setDetail] = useState<{ member: Member; snaps: SnapshotRow[] } | null>(null)
  const [oldId, setOldId] = useState<number | null>(null)
  const [targetId, setTargetId] = useState<number | null>(null)

  const reload = useCallback(async () => { setMembers(await api.listMembers(allianceId)) }, [allianceId])
  useEffect(() => { reload() }, [reload])

  const shown = members.filter(m => m.status !== 'merged' && (filter === 'all' || m.status === filter))
  const mergeable = members.filter(m => m.status !== 'merged')

  const openDetail = async (m: Member): Promise<void> => {
    setDetail({ member: m, snaps: await api.getMemberSnapshots(m.id) })
  }

  const doMerge = (): void => {
    if (oldId === null || targetId === null) { Toast.warning('请选择旧成员与目标成员'); return }
    const oldName = members.find(m => m.id === oldId)?.name
    const targetName = members.find(m => m.id === targetId)?.name
    Modal.confirm({
      title: '改名合并',
      content: `把「${oldName}」的档案与全部历史快照迁移到「${targetName}」，此操作不可撤销。确认？`,
      onOk: async () => {
        try {
          await api.mergeMembers(oldId, targetId)
          Toast.success('合并完成')
          setOldId(null); setTargetId(null)
          await reload()
        } catch (e) { Toast.error((e as Error).message) }
      }
    })
  }

  return (
    <Space vertical align="start" spacing="loose" style={{ width: '100%' }}>
      <Typography.Title heading={4}>成员档案</Typography.Title>
      <Space>
        <Select value={filter} onChange={v => setFilter(v as typeof filter)} style={{ width: 140 }}
          optionList={[{ label: '全部', value: 'all' }, { label: '在盟', value: 'active' }, { label: '退盟', value: 'left' }]} />
        <span>改名合并：</span>
        <Select placeholder="旧成员" style={{ width: 180 }} showSearch value={oldId ?? undefined}
          optionList={mergeable.map(m => ({ label: m.name, value: m.id }))} onChange={v => setOldId(v as number)} />
        <Select placeholder="目标成员" style={{ width: 180 }} showSearch value={targetId ?? undefined}
          optionList={mergeable.map(m => ({ label: m.name, value: m.id }))} onChange={v => setTargetId(v as number)} />
        <Button type="danger" onClick={doMerge}>合并</Button>
      </Space>
      <Table rowKey="id" dataSource={shown} columns={[
        { title: '昵称', dataIndex: 'name' },
        { title: '状态', dataIndex: 'status', render: (v: Member['status']) => <Tag color={STATUS_COLOR[v]}>{STATUS_LABEL[v]}</Tag> },
        { title: '操作', render: (_: unknown, m: Member) => <Button size="small" onClick={() => openDetail(m)}>档案</Button> }
      ]} />
      <SideSheet title={detail ? `${detail.member.name} 的历史快照` : ''} visible={detail !== null} onCancel={() => setDetail(null)} width={900}>
        {detail && (
          <Table rowKey="id" pagination={false} scroll={{ x: 1600 }} dataSource={detail.snaps} columns={[
            { title: '时间', dataIndex: 'fileTime', fixed: 'left' },
            { title: '门阀', dataIndex: 'faction' },
            { title: '战功总量', dataIndex: 'meritTotal' },
            { title: '贡献总量', dataIndex: 'contributionTotal' },
            { title: '助攻总量', dataIndex: 'assistTotal' },
            { title: '捐献总量', dataIndex: 'donationTotal' },
            { title: '战功本周', dataIndex: 'meritWeek' },
            { title: '贡献本周', dataIndex: 'contributionWeek' },
            { title: '助攻本周', dataIndex: 'assistWeek' },
            { title: '捐献本周', dataIndex: 'donationWeek' },
            { title: '势力值', dataIndex: 'power' },
            { title: '所属势力', dataIndex: 'region' },
            { title: '同盟排行', dataIndex: 'allianceRank' },
            { title: '本服排行', dataIndex: 'serverRank' }
          ]} />
        )}
      </SideSheet>
    </Space>
  )
}
```

- [ ] **Step 2: App.tsx 接入**

import 追加 `import MembersPage from './pages/members-page'`；占位行 `{page === 'members' && <div>成员页（Task 13）</div>}` 替换为：

```tsx
{page === 'members' && <MembersPage allianceId={state.allianceId} />}
```

- [ ] **Step 3: 验证**

Run: `npm run typecheck && npm test && npm run build`
Expected: 全部通过

- [ ] **Step 4: 提交**

```bash
git add src/renderer/src/pages/members-page.tsx src/renderer/src/App.tsx
git commit -m "feat: 成员页——在盟/退盟筛选、全字段历史快照档案、改名手动合并"
```

---

### Task 14: 赛季页（season-page.tsx）

**Files:**
- Create: `src/renderer/src/pages/season-page.tsx`
- Modify: `src/renderer/src/App.tsx`

- [ ] **Step 1: 实现 season-page.tsx**

```tsx
import { Button, DatePicker, Input, Modal, Space, Table, Toast, Typography } from '@douyinfe/semi-ui'
import { useCallback, useEffect, useState } from 'react'
import { formatLocal } from '../../../core/csv'
import type { NodeMarker } from '../../../shared/types'
import { api } from '../api'

interface Props {
  allianceId: number
  seasonId: number | null
  seasonStartTime: string | null
  isLatest: boolean
  refreshSeasons: () => Promise<void>
}

export default function SeasonPage({ allianceId, seasonId, seasonStartTime, isLatest, refreshSeasons }: Props): JSX.Element {
  const [name, setName] = useState('')
  const [startTime, setStartTime] = useState<string | null>(null)
  const [nodes, setNodes] = useState<NodeMarker[]>([])
  const [nodeName, setNodeName] = useState('')
  const [nodeTime, setNodeTime] = useState<string | null>(null)
  const [editing, setEditing] = useState<NodeMarker | null>(null)

  const reload = useCallback(async () => {
    if (seasonId !== null) setNodes(await api.listNodes(seasonId))
  }, [seasonId])
  useEffect(() => { reload() }, [reload])

  const createSeason = async (): Promise<void> => {
    if (!name.trim() || !startTime) { Toast.warning('请填写赛季名与开始时间'); return }
    await api.createSeason(allianceId, name.trim(), startTime)
    Toast.success('赛季已创建，旧赛季自动归档')
    setName(''); setStartTime(null)
    await refreshSeasons()
  }

  const saveNode = async (): Promise<void> => {
    if (seasonId === null) return
    if (!nodeName.trim() || !nodeTime) { Toast.warning('请填写节点名与时间'); return }
    await api.saveNode(seasonId, editing?.id ?? null, nodeName.trim(), nodeTime)
    setNodeName(''); setNodeTime(null); setEditing(null)
    await reload()
  }

  const removeNode = (n: NodeMarker): void => {
    if (seasonId === null) return
    Modal.confirm({
      title: '删除节点', content: `删除「${n.name}」？`,
      onOk: async () => { await api.deleteNode(seasonId, n.id); await reload() }
    })
  }

  return (
    <Space vertical align="start" spacing="loose" style={{ width: '100%' }}>
      <Typography.Title heading={4}>创建新赛季</Typography.Title>
      <Space>
        <Input placeholder="赛季名（如 S2）" value={name} onChange={setName} style={{ width: 200 }} />
        <DatePicker type="dateTime" placeholder="赛季开始时间" value={startTime ? new Date(startTime) : null}
          onChange={d => setStartTime(d instanceof Date ? formatLocal(d) : null)} />
        <Button theme="solid" onClick={createSeason}>创建（旧赛季自动归档）</Button>
      </Space>
      <Typography.Title heading={4}>阶段节点{!isLatest && '（归档只读）'}</Typography.Title>
      {seasonId !== null && (
        <>
          {isLatest && (
            <Space>
              <Input placeholder={editing ? `编辑：${editing.name}` : '节点名（如 一阶段结束）'} value={nodeName} onChange={setNodeName} style={{ width: 240 }} />
              <DatePicker type="dateTime" value={nodeTime ? new Date(nodeTime) : null}
                onChange={d => setNodeTime(d instanceof Date ? formatLocal(d) : null)} />
              <Button theme="solid" onClick={saveNode}>{editing ? '保存修改' : '添加节点'}</Button>
              {editing && <Button onClick={() => { setEditing(null); setNodeName(''); setNodeTime(null) }}>取消编辑</Button>}
            </Space>
          )}
          <Table rowKey="id" pagination={false}
            dataSource={[
              { id: -1, seasonId, name: '赛季开始（内置）', time: seasonStartTime ?? '' },
              ...nodes
            ]}
            columns={[
              { title: '节点', dataIndex: 'name' },
              { title: '时间', dataIndex: 'time' },
              { title: '操作', render: (_: unknown, n: NodeMarker) => n.id === -1 ? null : isLatest && (
                <Space>
                  <Button size="small" onClick={() => { setEditing(n); setNodeName(n.name); setNodeTime(n.time) }}>编辑</Button>
                  <Button size="small" type="danger" onClick={() => removeNode(n)}>删除</Button>
                </Space>
              ) }
            ]} />
        </>
      )}
    </Space>
  )
}
```

- [ ] **Step 2: App.tsx 接入**

import 追加 `import SeasonPage from './pages/season-page'`；占位行 `{page === 'season' && <div>赛季页（Task 14）</div>}` 替换为：

```tsx
{page === 'season' && (
  <SeasonPage allianceId={state.allianceId} seasonId={state.seasonId} seasonStartTime={season?.startTime ?? null}
    isLatest={season?.isLatest ?? false} refreshSeasons={state.refreshSeasons} />
)}
```

- [ ] **Step 3: 验证**

Run: `npm run typecheck && npm test && npm run build`
Expected: 全部通过

- [ ] **Step 4: 提交**

```bash
git add src/renderer/src/pages/season-page.tsx src/renderer/src/App.tsx
git commit -m "feat: 赛季页——创建赛季自动归档、内置赛季开始节点、自定义节点增删改"
```

---

### Task 15: 收敛验收、打包与文档回写

**Files:**
- Modify: `docs/data-model.md`（如实现有出入则回写）、`.qoder/rules/00-project-overview.md`（选型已登记则跳过）

- [ ] **Step 1: spec 逐条对照（收敛验收，规则 10）**

逐条核对 spec §1–§11 与实现，填写核对表（在本计划文件末尾追加「验收记录」节）：

| spec 条目 | 实现位置 | 状态 |
|---|---|---|
| §3 多同盟/记忆/最新赛季 | use-app-state.ts | |
| §3 归档只读 | ipc.ts guard + 各页 isLatest | |
| §4 上传/时间区间/手动兜底/重复提示 | upload-page.tsx | |
| §4 判定/新人/退盟/门阀归属 | core/attendance.ts | |
| §4 删除重传回滚 | repo.deleteAttendance | |
| §5 忽略门阀考勤级/记忆/输出排除 | result-page.tsx + aggregateAttendance | |
| §6 各口径 | core/stats.ts + repo.getRangeStats | |
| §7 节点/双模式筛选/整区间落入 | season-page.tsx + stats-page.tsx + inRange | |
| §8 PNG/Excel | export-view.tsx + export-excel.ts | |
| §9 建档/全字段/改名合并 | repo.ts + members-page.tsx | |
| §10 备份/错误处理 | ipc.ts backupDatabase + csv.ts 报错 | |
| §11 单测覆盖 | core/*.test.ts + repo.test.ts | |

发现缺口 → 列出待补任务，与用户确认后补齐，直到对齐。

- [ ] **Step 2: 全量验证**

Run: `npm run typecheck && npm test && npm run build`
Expected: 全部通过（后台非交互）

- [ ] **Step 3: macOS 打包**

Run: `npm run dist:mac`（后台运行）
Expected: `dist/` 生成 dmg。安装后由用户按下方清单实测。

- [ ] **Step 4: Windows 打包（仅构建，不声称已验证）**

Run: `npm run dist:win`（后台运行；mac 上交叉构建 nsis 若失败，记录原因，留待 Windows 机器或 CI 构建）
Expected: 生成 exe 或明确的失败记录。**AI 不得声称 Windows 功能已验证。**

- [ ] **Step 5: 用户实测清单（macOS）**

请用户按序验证并回报：
1. 创建同盟 → 创建赛季（填开始时间）→ 重启应用确认默认选中记忆同盟 + 最新赛季
2. 用 `samples/` 两份表上传 → 预览显示 256 共同成员 → 确认 → 全盟出勤率 47.3%（121/256）、7 门阀
3. 勾选忽略「无门阀」→ 数字即时变化 → 生成 PNG/Excel 确认不含该门阀 → 重启后该考勤忽略名单保留
4. 新建第二次考勤默认带上次忽略勾选
5. 赛季页添加节点 → 统计页节点范围查询 → 整区间落入规则生效
6. 成员页查看档案全字段 → 改名合并 → 历史跟人走
7. 创建新赛季 → 旧赛季归档只读（上传/删除/节点编辑被禁）→ 旧赛季统计仍可导出
8. 删除一次考勤 → 统计回滚、成员档案保留
9. 备份数据 → 得到 .db 文件

- [ ] **Step 6: 文档回写与最终提交**

核对 `docs/data-model.md` 与最终表结构/派生口径一致（有出入先改文档）；把验收记录提交：

```bash
git add docs/
git commit -m "docs: 收敛验收记录与数据模型回写"
```

完成后按 superpowers:finishing-a-development-branch 流程与用户确认合回 develop。

---

## 验收记录（2026-11-27 收敛验收）

### spec 逐条核对

| spec 条目 | 实现位置 | 状态 |
|---|---|---|
| §3 多同盟/记忆/最新赛季 | use-app-state.ts（last_alliance_id 记忆、默认最新赛季、切换序号防竞态） | ✅ |
| §3 归档只读 | ipc.ts guard + repo 归属断言 + 各页 isLatest（结果页忽略勾选归档禁用） | ✅ |
| §4 上传/时间区间/手动兜底/重复提示 | upload-page.tsx（时间排序、手动兜底、重复 Modal、busy 防重） | ✅ |
| §4 判定/新人/退盟/门阀归属 | core/attendance.ts（门阀取后表，退盟取前表） | ✅ |
| §4 删除重传回滚 | repo.deleteAttendance 软删除（deleted=1），快照与原始留档保留 | ✅（e8d34c4 修复） |
| §5 忽略门阀考勤级/记忆/输出排除 | result-page.tsx + aggregateAttendance + getLastIgnored（排除已删除） | ✅ |
| §6 各口径 | core/stats.ts + repo.getRangeStats（简单平均、仅出勤者均增、跟人累计） | ✅ |
| §7 节点/双模式筛选/整区间落入 | season-page.tsx + stats-page.tsx + inRange | ✅ |
| §8 PNG/Excel 不含被忽略门阀 | export-view.tsx + export-excel.ts（成员明细按忽略过滤，e8d34c4 修复） | ✅ |
| §9 建档/全字段/改名合并 | repo.ts + members-page.tsx（合并守卫、切同盟清空选择） | ✅ |
| §10 备份/错误处理 | ipc.ts backupDatabase + csv.ts 明确报错 + 渲染层 Toast 兜底 | ✅ |
| §11 单测覆盖 | core/*.test.ts + repo.test.ts + db.test.ts + export-excel.test.ts，53 通过 | ✅ |

### 收敛缺口与处置（均经用户确认）

1. 删除考勤连带删快照/原始 CSV（Critical）→ 用户选软删除：attendance.deleted 标记，启动迁移旧库；data-model.md 先行回写（4299cc8），代码 e8d34c4。
2. Excel 成员明细含被忽略门阀（Important）→ 按 meta.ignored 过滤，IPC 传页面当前忽略名单（e8d34c4）。
3. 归档赛季忽略勾选可本地修改（Important）→ CheckboxGroup disabled={!isLatest}（e8d34c4）。

### 实现期授权偏离（非 spec 变更）

- Semi DatePicker value 用 undefined 替代 null（严格 TS）；Select 用 filter 替代 showSearch（版本无此 prop）；Table sorter 参数可选化。
- exportAttendanceExcel 增加 ignored 参数，与页面/PNG 口径一致。
- 渲染层 IPC 统一 try/catch + Toast；selectAlliance/reload/query 序号防竞态；上传/创建赛季 busy 防重；切同盟/赛季清空残留状态。
- PNG 默认文件名去冒号兼容 Windows。

### 遗留观察（不阻塞，记录备查）

- 单次考勤区间内恰好改名（前表旧名/后表新名）仍判退盟+新人；跨考勤改名由合并链正确跟随。spec 未定义区间内改名口径。
- 节点 Select 以 time 为 value，同时刻两节点会选项冲突（极端边界）。
- 结果页停留时切换全局赛季，seasonId 与所查看考勤错位（repo 断言兜底，仅 UX）。
- smoke.test.ts 为脚手架遗留。

### 验证与打包

- typecheck / 53 单测 / electron-vite build 全部通过（后台非交互）。
- macOS dmg：`dist/三战考勤工具-0.1.0-arm64.dmg`（含 e8d34c4 修复，2026-11-27 16:19 重打）。
- Windows x64 nsis：`dist/三战考勤工具 Setup 0.1.0.exe`（archs=x64；首次默认 arm64 已重打纠正）。
- Windows 功能未实机验证，须用户实机实测；macOS UI 全流程须用户按 Task 15 Step 5 清单实测。