---
trigger: always_on
---

# 项目概览

## 系统定位

AttendanceTools 是《三国志·战略版》同盟管理的考勤统计桌面工具，核心流程：

1. 上传两份游戏导出的「同盟统计」CSV（14 列，文件名自带导出时间）
2. 按同一昵称两份表「战功总量」增量判定出勤
3. 输出成员、门阀、全盟维度的出勤统计，支持赛季与阶段（节点）筛选
4. 导出手机适配 PNG 长图 / 多 sheet Excel，用于群内分享与存档

数据层级：同盟 → 赛季 → 考勤记录；成员档案归属同盟、跨赛季存在。

## 技术栈约束

- Electron + React + TypeScript，本地存储用 SQLite
- 平台：Windows + macOS；单机运行，无账号、无云同步；界面语言中文
- 组件库、测试框架、打包工具等在项目脚手架初始化时确定并回写本文件；同类依赖禁止引入第二套
- 已登记选型：组件库 Semi Design（@douyinfe/semi-ui），测试框架 vitest，打包 electron-builder，SQLite 驱动 sql.js（wasm，免原生重编译），CSV 解析 papaparse，GBK 解码用 TextDecoder('gbk')（iconv-lite 仅作测试夹具编码），Excel 生成 exceljs，PNG 导出 html-to-image，脚手架 electron-vite，自动更新 electron-updater（GitHub Releases 分发）、CI 发版 GitHub Actions

## 事实源约定

- 需求规格 `docs/superpowers/specs/2026-11-27-attendance-tool-design.md` 是唯一需求事实源；需求变更必须先改 spec 并获用户确认（见 10-change-management）
- 统计口径以 spec §4–§7 为准，禁止在代码中私自调整（见 40-attendance-data）
- `samples/` 下是真实考勤样例（256 人、7 个门阀分组的两份快照），作为测试夹具，禁止修改或删除

## 团队事实

- 单人开发 + AI 助手辅助
- 本规则体系的受众：开发者本人与 AI 编程助手