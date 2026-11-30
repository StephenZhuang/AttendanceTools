# 软件自动更新与 CI 发版 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为打包应用接入 electron-updater 自动更新（GitHub Releases），并在合并进 main 且版本号上涨时由 GitHub Actions 直发双平台 Release。

**Architecture:** 主进程 `UpdateService` 封装 electron-updater，状态由纯函数 reducer 计算后经 `update:status` IPC 推送到渲染进程；设置页展示版本与状态并提供手动检查，下载完成全局 Toast 提供「重启安装」；CI 以 package.json 的 version 对应 tag 为开关，mac/win 并行构建产物，全部成功后由发布任务统一创建 Release 并打 tag。

**Tech Stack:** electron-updater、electron-builder（github provider）、GitHub Actions、Semi Design、vitest

**事实源：** spec `docs/superpowers/specs/2026-11-27-attendance-tool-design.md` §11「软件更新与自动发布」（已确认，2026-11-30）；`docs/data-model.md` 无表结构变更。

---

## 分支与约定

- 从 develop 切出 `feature/auto-update`，全部提交在此分支；**手测通过前不合并**，合并后删除本地与远端 feature 分支
- 依赖安装（npm install）前台同步执行；构建 / 测试 / dev 后台运行，dev 需显式长 timeout
- 提交信息用中文 Conventional Commits，逐条对照实际改动

## 文件结构

| 文件 | 动作 | 职责 |
|------|------|------|
| `package.json` / `package-lock.json` | 改 | 新增运行时依赖 electron-updater |
| `electron-builder.yml` | 改 | GitHub 发布配置、mac dmg+zip universal、notarize |
| `src/shared/types.ts` | 改 | `UpdateStatus` / `UpdateEvent` 类型 + `Api` 契约三方法 |
| `src/main/update-state.ts` | 新建 | 更新状态纯函数 reducer（可单测） |
| `src/main/update-state.test.ts` | 新建 | reducer 单测 |
| `src/main/update.ts` | 新建 | `UpdateService`：封装 autoUpdater、事件→状态推送 |
| `src/main/ipc.ts` | 改 | 注册三方法 handler，deps 注入 update 服务 |
| `src/main/index.ts` | 改 | 实例化 UpdateService 并启动 |
| `src/preload/index.ts` | 改 | METHODS 白名单加三方法 + `onUpdateStatus` 事件桥 |
| `src/renderer/src/api.ts` | 改 | Window 类型补 `onUpdateStatus` |
| `src/renderer/src/pages/settings-page.tsx` | 改 | 软件更新 SideSheet：版本、状态、检查/重启按钮 |
| `src/renderer/src/App.tsx` | 改 | 全局订阅：ready 时 Toast「重启安装」 |
| `.github/workflows/release.yml` | 新建 | CI 自动发版 |
| `docs/release.md` | 新建 | 发版手册（Secrets、流程、失败恢复、本地应急） |
| `.qoder/rules/00-project-overview.md` | 改 | 已登记选型补 electron-updater / GitHub Actions |

---

### Task 0: 创建功能分支

- [ ] **Step 1: 确认工作区干净并切分支**

Run: `git status && git checkout develop && git checkout -b feature/auto-update`
Expected: 无未提交改动，切到 `feature/auto-update`

---

### Task 1: 依赖与构建配置

**Files:**
- Modify: `package.json`
- Modify: `package-lock.json`
- Modify: `electron-builder.yml`

- [ ] **Step 1: 安装 electron-updater（前台运行）**

Run: `npm install electron-updater`
Expected: `package.json` 的 `dependencies` 出现 `"electron-updater": "^6.x"`，lockfile 更新，exit 0

- [ ] **Step 2: 修改 electron-builder.yml**

完整替换为：

```yaml
appId: com.attendance.tools
productName: 三战考勤工具
directories:
  output: dist
files:
  - out/**
  - package.json
extraResources:
  - from: docs/用户使用手册.html
    to: 用户使用手册.html
publish:
  provider: github
  owner: StephenZhuang
  repo: AttendanceTools
  releaseType: release
mac:
  target:
    - target: dmg
      arch: universal
    - target: zip
      arch: universal
  category: public.app-category.utilities
  notarize: true
win:
  target: nsis
nsis:
  oneClick: false
  allowToChangeInstallationDirectory: true
```

- [ ] **Step 3: 验证构建能走通打包配置（不签名不公证的冒烟检查）**

Run: `npm run typecheck`
Expected: PASS（本步只确认改动未破坏类型；构建产物验证在 Task 7）

- [ ] **Step 4: 提交**

```bash
git add package.json package-lock.json electron-builder.yml
git commit -m "chore: 引入 electron-updater 并配置 GitHub 发布"
```

---

### Task 2: 更新状态机（TDD）

**Files:**
- Modify: `src/shared/types.ts`
- Create: `src/main/update-state.ts`
- Test: `src/main/update-state.test.ts`

- [ ] **Step 1: 先写失败测试**

创建 `src/main/update-state.test.ts`：

```ts
import { describe, expect, it } from 'vitest'
import type { UpdateStatus } from '../shared/types'
import { applyUpdateEvent, initialUpdateStatus } from './update-state'

describe('update-state', () => {
  it('初始状态为 idle 并携带当前版本', () => {
    expect(initialUpdateStatus('1.2.3')).toEqual({ state: 'idle', currentVersion: '1.2.3' })
  })

  it('checking 与 not-available 迁移', () => {
    const s1 = applyUpdateEvent(initialUpdateStatus('1.2.3'), { type: 'checking' })
    expect(s1).toEqual({ state: 'checking', currentVersion: '1.2.3' })
    const s2 = applyUpdateEvent(s1, { type: 'not-available' })
    expect(s2).toEqual({ state: 'up-to-date', currentVersion: '1.2.3' })
  })

  it('available 进入下载态，progress 取整并夹在 0-100', () => {
    const s1 = applyUpdateEvent(initialUpdateStatus('1.2.3'), { type: 'available', newVersion: '1.3.0' })
    expect(s1).toEqual({ state: 'downloading', currentVersion: '1.2.3', newVersion: '1.3.0', percent: 0 })
    const s2 = applyUpdateEvent(s1, { type: 'progress', percent: 45.6 })
    expect(s2).toEqual({ state: 'downloading', currentVersion: '1.2.3', newVersion: '1.3.0', percent: 46 })
    expect(applyUpdateEvent(s2, { type: 'progress', percent: 123.4 })).toMatchObject({ percent: 100 })
    expect(applyUpdateEvent(s2, { type: 'progress', percent: -1 })).toMatchObject({ percent: 0 })
  })

  it('非下载态收到 progress 时保持原状态', () => {
    const s = applyUpdateEvent(initialUpdateStatus('1.2.3'), { type: 'not-available' })
    expect(applyUpdateEvent(s, { type: 'progress', percent: 50 })).toBe(s)
  })

  it('downloaded 进入 ready，保留当前版本并记录新版本', () => {
    let s: UpdateStatus = initialUpdateStatus('1.2.3')
    s = applyUpdateEvent(s, { type: 'available', newVersion: '1.3.0' })
    s = applyUpdateEvent(s, { type: 'downloaded', newVersion: '1.3.0' })
    expect(s).toEqual({ state: 'ready', currentVersion: '1.2.3', newVersion: '1.3.0' })
  })

  it('error 可进入且之后可重新检查', () => {
    const e = applyUpdateEvent(initialUpdateStatus('1.2.3'), { type: 'error' })
    expect(e).toEqual({ state: 'error', currentVersion: '1.2.3' })
    expect(applyUpdateEvent(e, { type: 'checking' })).toEqual({ state: 'checking', currentVersion: '1.2.3' })
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/main/update-state.test.ts`
Expected: FAIL，报错 `Cannot find module './update-state'`

- [ ] **Step 3: 在 src/shared/types.ts 追加类型（放在 `Api` 接口定义之前）**

```ts
// 自动更新状态（主进程推送，spec §11）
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
```

- [ ] **Step 4: 实现 src/main/update-state.ts**

```ts
import type { UpdateEvent, UpdateStatus } from '../shared/types'

export function initialUpdateStatus(currentVersion: string): UpdateStatus {
  return { state: 'idle', currentVersion }
}

export function applyUpdateEvent(status: UpdateStatus, event: UpdateEvent): UpdateStatus {
  switch (event.type) {
    case 'checking':
      return { state: 'checking', currentVersion: status.currentVersion }
    case 'not-available':
      return { state: 'up-to-date', currentVersion: status.currentVersion }
    case 'available':
      return { state: 'downloading', currentVersion: status.currentVersion, newVersion: event.newVersion, percent: 0 }
    case 'progress':
      if (status.state !== 'downloading') return status
      return { ...status, percent: Math.min(100, Math.max(0, Math.round(event.percent))) }
    case 'downloaded':
      return { state: 'ready', currentVersion: status.currentVersion, newVersion: event.newVersion }
    case 'error':
      return { state: 'error', currentVersion: status.currentVersion }
  }
}
```

- [ ] **Step 5: 运行测试确认通过**

Run: `npx vitest run src/main/update-state.test.ts`
Expected: PASS（6 个用例）（update-state 实际扩至 11 个用例，全量 101；见「执行偏差记录」）

- [ ] **Step 6: 提交**

```bash
git add src/shared/types.ts src/main/update-state.ts src/main/update-state.test.ts
git commit -m "feat: 新增更新状态机与类型定义"
```

---

### Task 3: 主进程更新服务与 IPC 契约

**Files:**
- Modify: `src/shared/types.ts`（`Api` 接口 +3 方法）
- Create: `src/main/update.ts`
- Modify: `src/main/ipc.ts:10,100-102`
- Modify: `src/main/index.ts:27-35`
- Modify: `src/preload/index.ts`
- Modify: `src/renderer/src/api.ts`

- [ ] **Step 1: src/shared/types.ts 的 `Api` 接口末尾（`openUserManual` 之后）追加**

```ts
  getUpdateStatus(): UpdateStatus
  checkForUpdates(): void
  installUpdate(): void
```

- [ ] **Step 2: 创建 src/main/update.ts**

```ts
import { app } from 'electron'
import { autoUpdater } from 'electron-updater'
import type { UpdateEvent, UpdateStatus } from '../shared/types'
import { applyUpdateEvent, initialUpdateStatus } from './update-state'

export class UpdateService {
  private status: UpdateStatus = initialUpdateStatus(app.getVersion())
  private started = false

  constructor(private readonly broadcast: (status: UpdateStatus) => void) {}

  start(): void {
    if (this.started || !app.isPackaged) return
    this.started = true
    autoUpdater.autoDownload = true
    autoUpdater.autoInstallOnAppQuit = true
    autoUpdater.on('checking-for-update', () => this.emit({ type: 'checking' }))
    autoUpdater.on('update-not-available', () => this.emit({ type: 'not-available' }))
    autoUpdater.on('update-available', info => this.emit({ type: 'available', newVersion: info.version }))
    autoUpdater.on('download-progress', progress => this.emit({ type: 'progress', percent: progress.percent }))
    autoUpdater.on('update-downloaded', info => this.emit({ type: 'downloaded', newVersion: info.version }))
    autoUpdater.on('error', () => this.emit({ type: 'error' }))
    setTimeout(() => this.check(), 5000)
  }

  getStatus(): UpdateStatus {
    return this.status
  }

  check(): void {
    if (!app.isPackaged) return
    if (this.status.state === 'downloading' || this.status.state === 'ready') return
    autoUpdater.checkForUpdates().catch(() => this.emit({ type: 'error' }))
  }

  install(): void {
    if (this.status.state !== 'ready') return
    autoUpdater.quitAndInstall()
  }

  private emit(event: UpdateEvent): void {
    this.status = applyUpdateEvent(this.status, event)
    this.broadcast(this.status)
  }
}
```

- [ ] **Step 3: src/main/ipc.ts 接线**

import 区追加：

```ts
import type { UpdateService } from './update'
```

第 10 行 `registerIpc` 签名改为：

```ts
export function registerIpc(repo: Repo, deps: { dbBytes: () => Uint8Array; win: () => BrowserWindow | null; update: UpdateService }): void {
```

`handlers` 中 `openUserManual` 块（第 95-102 行）之后追加：

```ts
    getUpdateStatus: () => deps.update.getStatus(),
    checkForUpdates: () => deps.update.check(),
    installUpdate: () => deps.update.install()
```

- [ ] **Step 4: src/main/index.ts 接线**

import 区追加：

```ts
import { UpdateService } from './update'
```

`bootstrap()` 内改为：

```ts
  const update = new UpdateService(status => mainWindow?.webContents.send('update:status', status))
  registerIpc(repo, { dbBytes: () => db.export(), win: () => mainWindow, update })
  createWindow()
  update.start()
```

（window 创建后再 start；broadcast 闭包惰性读取 `mainWindow`，安全。）

- [ ] **Step 5: src/preload/index.ts 完整替换为**

```ts
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { Api, UpdateStatus } from '../shared/types'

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

contextBridge.exposeInMainWorld('api', {
  ...api,
  onUpdateStatus: (cb: (status: UpdateStatus) => void) => {
    const listener = (_e: IpcRendererEvent, status: UpdateStatus): void => cb(status)
    ipcRenderer.on('update:status', listener)
    return () => { ipcRenderer.removeListener('update:status', listener) }
  }
})
```

- [ ] **Step 6: src/renderer/src/api.ts 完整替换为**

```ts
import type { Api, UpdateStatus } from '../../shared/types'

export type AsyncApi = { [K in keyof Api]: (...args: Parameters<Api[K]>) => Promise<Awaited<ReturnType<Api[K]>>> }

interface UpdateBridge {
  onUpdateStatus(cb: (status: UpdateStatus) => void): () => void
}

declare global {
  interface Window { api: AsyncApi & UpdateBridge }
}

export const api = window.api
```

- [ ] **Step 7: 验证**

Run: `npm run typecheck && npm test`
Expected: 全部 PASS（update-state 11 个用例；全量 101 个用例）

- [ ] **Step 8: 提交**

```bash
git add src/shared/types.ts src/main/update.ts src/main/ipc.ts src/main/index.ts src/preload/index.ts src/renderer/src/api.ts
git commit -m "feat: 主进程自动更新服务与 IPC 契约"
```

---

### Task 4: 设置页入口与全局就绪提示

**Files:**
- Modify: `src/renderer/src/pages/settings-page.tsx`
- Modify: `src/renderer/src/App.tsx`

- [ ] **Step 1: settings-page.tsx 顶部 import 补 UpdateStatus 类型**

第 5 行改为：

```ts
import type { Alliance, Season, UpdateStatus } from '../../../shared/types'
```

- [ ] **Step 2: settings-page.tsx 状态区（`const [busy, setBusy] = useState(false)` 之后）追加**

```ts
  const [updateVisible, setUpdateVisible] = useState(false)
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus | null>(null)
```

- [ ] **Step 3: settings-page.tsx 组件外（文件顶部 import 之后）追加状态文案函数**

```ts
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
```

- [ ] **Step 4: settings-page.tsx 增加订阅 effect（放在现有进入页面刷新 effect 之后）**

```tsx
  useEffect(() => {
    void api.getUpdateStatus().then(setUpdateStatus)
    return api.onUpdateStatus(setUpdateStatus)
  }, [])
```

- [ ] **Step 5: settings-page.tsx 替换「软件更新」菜单项**

第 107 行改为：

```ts
    { key: 'update', icon: <IconRefresh />, tint: 'amber', text: '软件更新', onClick: () => setUpdateVisible(true) }
```

- [ ] **Step 6: settings-page.tsx 在「赛季管理」SideSheet 之后、改名 Modal 之前插入**

```tsx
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
```

- [ ] **Step 7: App.tsx 补 useEffect import**

第 3 行改为：

```ts
import { useEffect, useState } from 'react'
```

- [ ] **Step 8: App.tsx 在状态声明完成后、`if (!state.ready)` 提前返回之前插入订阅 effect**

```tsx
  useEffect(() => {
    return api.onUpdateStatus(s => {
      if (s.state !== 'ready') return
      Toast.open({
        content: (
          <span>
            新版本 v{s.newVersion} 已就绪，
            <a style={{ cursor: 'pointer' }} onClick={() => void api.installUpdate()}>重启安装</a>
          </span>
        ),
        duration: 10
      })
    })
  }, [])
```

（必须放在提前返回之前，遵守 hooks 调用顺序。）

- [ ] **Step 9: 验证**

Run: `npm run typecheck && npm test`
Expected: PASS

- [ ] **Step 10: 提交**

```bash
git add src/renderer/src/pages/settings-page.tsx src/renderer/src/App.tsx
git commit -m "feat: 设置页软件更新入口与下载完成提示"
```

---

### Task 5: CI 自动发版工作流

**Files:**
- Create: `.github/workflows/release.yml`

- [ ] **Step 1: 创建 .github/workflows/release.yml**

```yaml
name: release

on:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: write

jobs:
  check:
    runs-on: ubuntu-latest
    outputs:
      release: ${{ steps.v.outputs.release }}
      version: ${{ steps.v.outputs.version }}
    steps:
      - uses: actions/checkout@v4
      - id: v
        name: 版本号与 tag 比对
        run: |
          VERSION=$(node -p "require('./package.json').version")
          echo "version=$VERSION" >> "$GITHUB_OUTPUT"
          if git ls-remote --tags origin "refs/tags/v$VERSION" | grep -q .; then
            echo "release=false" >> "$GITHUB_OUTPUT"
          else
            echo "release=true" >> "$GITHUB_OUTPUT"
          fi

  mac:
    needs: check
    if: needs.check.outputs.release == 'true'
    runs-on: macos-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npm run build
      - name: 构建 macOS universal（签名 + 公证）
        run: npx electron-builder --mac --publish never
        env:
          CSC_LINK: ${{ secrets.CSC_LINK }}
          CSC_KEY_PASSWORD: ${{ secrets.CSC_KEY_PASSWORD }}
          APPLE_ID: ${{ secrets.APPLE_ID }}
          APPLE_APP_SPECIFIC_PASSWORD: ${{ secrets.APPLE_APP_SPECIFIC_PASSWORD }}
          APPLE_TEAM_ID: ${{ secrets.APPLE_TEAM_ID }}
      - uses: actions/upload-artifact@v4
        with:
          name: mac
          if-no-files-found: error
          path: |
            dist/*.dmg
            dist/*.zip
            dist/*.blockmap
            dist/latest-mac.yml

  win:
    needs: check
    if: needs.check.outputs.release == 'true'
    runs-on: windows-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npm run build
      - name: 构建 Windows x64 NSIS
        run: npx electron-builder --win --x64 --publish never
      - uses: actions/upload-artifact@v4
        with:
          name: win
          if-no-files-found: error
          path: |
            dist/*.exe
            dist/*.blockmap
            dist/latest.yml

  publish:
    needs: [check, mac, win]
    if: needs.check.outputs.release == 'true'
    runs-on: ubuntu-latest
    env:
      GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
      VERSION: ${{ needs.check.outputs.version }}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/download-artifact@v4
        with:
          path: artifacts
          merge-multiple: true
      - name: 创建 Release 并上传产物
        run: gh release create "v$VERSION" --target "$GITHUB_SHA" --title "v$VERSION" --generate-notes artifacts/*
```

要点：两个构建任务并行；任一失败则 publish 不执行、tag 与 Release 都不会产生（tag 由最后一步 `gh release create` 原子创建）。

- [ ] **Step 2: 校验 YAML 可解析**

Run: `node -e "require('js-yaml').load(require('fs').readFileSync('.github/workflows/release.yml','utf8')); console.log('yaml ok')"`
Expected: 输出 `yaml ok`（js-yaml 为 electron-updater 的传递依赖，安装后可 require）

- [ ] **Step 3: 提交**

```bash
git add .github/workflows/release.yml
git commit -m "feat: 新增 CI 自动发版工作流"
```

---

### Task 6: 发版手册与规则补录

**Files:**
- Create: `docs/release.md`
- Modify: `.qoder/rules/00-project-overview.md`

- [ ] **Step 1: 创建 docs/release.md**

```markdown
# 发版手册

## 前提

- GitHub 仓库必须保持公开：私有仓库会恢复 Actions 存储 500MB 配额与分钟计费（macOS runner 10 倍计费）
- 一次性配置 —— GitHub 仓库 Settings → Secrets and variables → Actions 添加：

| Secret | 内容 |
|--------|------|
| `CSC_LINK` | Developer ID Application 证书导出 .p12 后 base64（`base64 -i cert.p12 \| pbcopy`） |
| `CSC_KEY_PASSWORD` | 导出 p12 时设置的密码 |
| `APPLE_ID` | Apple 开发者账号邮箱 |
| `APPLE_APP_SPECIFIC_PASSWORD` | appleid.apple.com 生成的 App 专用密码 |
| `APPLE_TEAM_ID` | 开发者账号 Team ID |

## 日常发版（自动）

1. develop 上更新版本号并提交：

   ```bash
   npm version patch --no-git-tag-version   # 或 minor / major
   git add package.json package-lock.json
   git commit -m "chore: 版本号升至 x.y.z"
   ```

2. 合并进 main 并推送：

   ```bash
   git checkout main && git merge develop && git push
   ```

3. CI 行为：tag `vX.Y.Z` 不存在 → mac（universal，签名+公证）与 win（x64）并行构建 → 全部成功后创建 Release 并打 tag；tag 已存在 → 跳过（版本号未变的日常合并静默通过）
4. GitHub Releases 确认产物齐全：`.dmg`、`.zip`、`latest-mac.yml`、`*Setup*.exe`、`latest.yml`
5. 客户端下次启动 5 秒内自动检查并后台下载，提示后点击「重启安装」生效

## CI 失败恢复

- 构建阶段失败：不产生 tag 与 Release，修复后重推 main 即可（同一版本号重试）
- Release 已发布但有问题：直接补丁版本号发下一版（推荐，自动更新会覆盖）；或删除该 Release 与 tag 后重跑 `release` workflow（手动触发）

## 本地应急发版

```bash
GH_TOKEN=<repo token> \
CSC_LINK=... CSC_KEY_PASSWORD=... \
APPLE_ID=... APPLE_APP_SPECIFIC_PASSWORD=... APPLE_TEAM_ID=... \
npm run dist:mac -- --publish always

# macOS 交叉构建 Windows 必须显式 --x64（否则默认跟随宿主 arm64）
GH_TOKEN=... npm run dist:win -- --x64 --publish always
```

本地快速冒烟构建（不签名不公证，仅本机验证，勿分发）：

```bash
npm run dist:mac -- -c.mac.notarize=false -c.mac.identity=null -c.mac.forceCodeSigning=false
```

## 版本与 tag 规则

- `package.json` 的 version 是唯一版本来源；CI 生成的 tag 为 `v<version>`
- 不要让本地 `npm version` 自动打 tag（用 `--no-git-tag-version`），tag 由 CI 发布时创建

## 首次生效基线

当前已分发版本不含更新器：需手动安装第一个带更新功能的版本，此后自动更新链才生效。
```

- [ ] **Step 2: .qoder/rules/00-project-overview.md 的「已登记选型」行末追加**

在现有「…脚手架 electron-vite」之后追加「、自动更新 electron-updater（GitHub Releases 直发，CI 为 GitHub Actions）」。

- [ ] **Step 3: 提交**

```bash
git add docs/release.md .qoder/rules/00-project-overview.md
git commit -m "docs: 新增发版手册并补录自动更新选型"
```

---

### Task 7: 验收

- [ ] **Step 1: 全量检查**

Run: `npm run typecheck && npm test`
Expected: `npm run typecheck` 0 errors；`npm test` 101/101 全部通过

- [ ] **Step 2: 构建验证**

Run: `npm run build`
Expected: `out/` 生成成功，exit 0

- [ ] **Step 3: dev 冒烟（后台运行 dev，交由用户查看界面）**

Run: `npm run dev`（后台，长 timeout）
用户核对：
- 设置页「软件更新」打开 SideSheet：显示 `版本 0.1.0`，状态为空，`检查更新` 可点但无动作（dev 不检查）
- 点击不报错、无控制台异常

- [ ] **Step 4: 对照 spec §11 逐条核对**

| spec §11 要求 | 实现位置 | 验证 |
|---|---|---|
| 更新源 GitHub Releases，仅请求不上传数据 | electron-builder.yml publish + UpdateService | 配置核对 ✅/待首次实发验证 |
| 启动静默检查一次、dev 不检查、失败静默 | update.ts `start()` + `isPackaged` 守卫 | 待打包版验证 |
| 自动下载 + ready 轻提示 + 点击重启 + 退出自动安装 | autoDownload / autoInstallOnAppQuit / App.tsx Toast | 待实机验证 |
| 设置页版本 + 状态 + 检查按钮 | settings-page.tsx | dev 冒烟可验 ✅ |
| mac 签名公证 universal dmg+zip；win NSIS 不签名 | electron-builder.yml | 首次 CI 发版验证 |
| 更新不动用户数据 | 无代码改动（DB 在 userData） | 代码核对 ✅ |
| CI：push main、tag 开关、双平台并行、draft 转正、失败不发 tag | release.yml | 首次发版验证 |
| 验收：mac 本机全流程 + Windows 用户实机 | — | 首次发版后用户手测 |

- [ ] **Step 5: 汇报并等待手测**

不合并分支。向用户汇报改动清单与 dev 冒烟指引；首次真实发版（合并 main）前需先在 GitHub 配置 5 个 Secrets。

---

## 风险与说明

- **签名/公证首次配置**是最大不确定性：证书导出 p12、App 专用密码、Team ID 都在用户侧完成，首次 CI 发版可能需要往复
- **发布采用 draft 先建、上传资产后 `gh release edit --draft=false` 原子转正**（最终对外仍是直发非草稿）：草稿阶段可挡住上传失败与缺产物，转正后坏包会直接推给客户端，仍需靠「mac 本机安装验证 + typecheck/test」控制风险
- **本地 `npm run dist:mac`** 现在默认走 universal + 公证，无凭据时用 `-c.mac.notarize=false -c.mac.identity=null -c.mac.forceCodeSigning=false` 冒烟
- 更新器测试只能端到端验证（需要已发布的两版应用），开发期以 reducer 单测 + dev 冒烟覆盖

---

## 执行偏差记录

- Toast 用 `Toast.info({ content, duration: 10 })`（Semi 2.105 无 `Toast.open`）。
- update-state 增加去重契约：同百分比 progress、ready 后 error、重复 downloaded/error 均返回原引用，UpdateService.emit 相同引用不广播。
- 主进程广播前检查 `mainWindow && !mainWindow.isDestroyed()`，并监听 `closed` 置空。
- 新增 `UPDATE_STATUS_CHANNEL` 常量集中定义。
- CI 工作流按代码审查加固：`forceCodeSigning: true` + 签名凭据 preflight、`check` 仅限 main 分支、发布改为 draft→`gh release edit --draft=false` 原子转正、`git ls-remote --exit-code` 区分 tag 不存在与网络错误、check 任务在构建前跑 typecheck+test、并发组/超时/产物保留 7 天。
- 终审加固：下载停滞 5 分钟无进度看门狗转 error 恢复按钮、安装锁 30 秒后解锁允许重试、就绪提示挂载时从 `getUpdateStatus` 补种并同版本去重、updater error 本地 console 输出、`UpdateBridge` 类型上收 `shared/types.ts`、广播前补 `webContents.isDestroyed()` 守卫。
