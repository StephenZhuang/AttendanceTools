# 三战考勤工具

[![release](https://github.com/StephenZhuang/AttendanceTools/actions/workflows/release.yml/badge.svg)](https://github.com/StephenZhuang/AttendanceTools/actions/workflows/release.yml)

《三国志·战略版》同盟考勤统计桌面工具：上传两份游戏导出的「同盟统计」CSV，按战功总量增量判定出勤，输出成员 / 门阀 / 全盟维度的考勤统计，支持赛季与阶段筛选，一键生成手机适配的 PNG 长图或多 Sheet Excel，方便群内分享与存档。

## 功能特性

- **考勤判定**：同一昵称两份表「战功总量」相减 > 0 即出勤；新增成员自动建档（本次不计）、退盟成员剔除
- **同盟与赛季**：多同盟数据完全独立；创建新赛季时旧赛季自动归档只读；新赛季首次考勤须重新上传基线
- **考勤合并**：战况激烈一天多次考勤时，可将连续多份考勤合并为一次统计，按组内首末快照判定，避免单波缺席被误计
- **忽略门阀**：每次考勤可勾选忽略若干门阀，名单随考勤保存，统计与导出同步生效
- **统计与筛选**：按阶段节点范围或自定义时间筛选；提供全盟概览、门阀出勤率与新增战功排名、成员出勤表
- **成员档案**：14 列全字段快照随人存档，方块格子展示历次出勤状态，支持改名合并迁移历史数据
- **导出**：750px 手机宽度 PNG 长图（弹窗展示并自动复制到剪贴板，可直接粘贴发群）、多 Sheet Excel
- **可靠性**：原始 CSV 全文留档、统计由原始数据现算；数据本机 SQLite 存储，支持一键备份
- **自动更新**：electron-updater + GitHub Releases，启动静默检查、后台下载、重启安装

## 下载与安装

前往 [Releases](https://github.com/StephenZhuang/AttendanceTools/releases) 下载最新版本：

- **macOS**：`dmg` 安装包（universal，Intel 与 Apple Silicon 通用），已签名并公证
- **Windows**：`*Setup*.exe` NSIS 安装包（x64，未签名），首次安装出现 SmartScreen 提示时选择「更多信息 → 仍要运行」

安装后启动会自动检查更新。早期不含更新器的版本需手动安装一次带自动更新的版本，此后升级自动完成。

## 使用流程

1. 上传两份游戏导出的「同盟统计」CSV（不分先后，按文件名中的导出时间自动判定先后）
2. 预览确认两份时间、共同成员数、新增与退盟名单
3. 查看结果：全盟概览、门阀出勤率与新增战功排名、缺勤名单，可按需忽略门阀
4. 导出 PNG 长图发群，或导出 Excel 存档

详细操作见 [用户使用手册](docs/用户使用手册.html)（应用内「设置 → 用户使用手册」可直接打开）。

## 技术栈

Electron · React · TypeScript · Semi Design · SQLite（sql.js）· electron-vite · vitest · electron-builder · electron-updater

## 本地开发

环境要求：Node.js 22 及以上（CI 使用 Node 22）、npm。

```bash
npm install
npm run dev        # 启动开发模式
npm test           # 运行单元测试（vitest）
npm run typecheck  # 类型检查
npm run build      # 构建到 out/
```

国内网络下载 Electron 较慢时，可先设置镜像再安装：

```bash
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ npm install
```

### 目录结构

```
src/
  core/      纯逻辑：CSV 解析、出勤判定、统计口径
  main/      Electron 主进程：SQLite、IPC、Excel 导出、自动更新
  preload/   类型化 IPC 桥
  renderer/  React 界面（页面与组件）
docs/        需求规格、数据结构、发版手册、用户手册
samples/     真实考勤样例（只读测试夹具，禁止修改或删除）
```

## 打包

```bash
npm run dist:mac   # macOS universal dmg + zip（需要 Developer ID 签名与公证凭据）
npm run dist:win   # Windows NSIS 安装包
```

- 本地无签名证书的快速自测打包方式见 [发版手册](docs/release.md)。
- 在 Apple Silicon Mac 上打 Windows 包需显式指定 x64：`npm run dist:win -- --x64`，否则默认跟随宿主构建出 arm64 包。

## 数据与隐私

- 全部数据存储在本机 SQLite（系统 userData 目录下的 `attendance.db`），无账号、无云同步，不上传任何用户数据
- 原始 CSV 全文留档，删除考勤或调整忽略名单后统计自动重算，不做缓存补丁
- 设置页提供「备份数据」，可导出数据库文件副本，用于换机迁移或防丢

## 自动更新与发版

- 更新源为 GitHub Releases，仅获取版本元数据与安装包，不涉及用户数据
- 发版流程：develop 上升级版本号 → 合并 main → GitHub Actions 自动构建双平台、发布 Release 并打 tag
- 维护与故障恢复请阅读 [发版手册](docs/release.md)

## 项目文档

| 文档 | 说明 |
|------|------|
| [需求规格](docs/superpowers/specs/2026-11-27-attendance-tool-design.md) | 唯一需求事实源，功能与统计口径以此为准 |
| [数据结构](docs/data-model.md) | SQLite 表结构与字段说明 |
| [发版手册](docs/release.md) | CI 发版、签名公证、失败恢复 |
| [用户使用手册](docs/用户使用手册.html) | 面向最终用户的操作说明 |
| [实施计划](docs/superpowers/plans/) | 各阶段开发计划存档 |

## 说明

本工具解析的「同盟统计」CSV 由游戏内导出，14 列全字段按成员存档；本项目与游戏官方无关。

## 许可证

本项目基于 [MIT License](LICENSE) 开源。
