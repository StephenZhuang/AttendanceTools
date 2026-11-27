# AttendanceTools（三战考勤工具）

为《三国志·战略版》同盟管理提供的跨平台桌面考勤统计工具：上传两份游戏导出的「同盟统计」CSV → 按战功增量判定出勤 → 输出成员 / 门阀 / 全盟维度统计，支持赛季与阶段筛选，导出手机适配 PNG 长图或 Excel。

- 技术栈：Electron + React + TypeScript + SQLite
- 平台：Windows + macOS，单机本地存储，无账号、无云同步，界面中文
- 需求规格（唯一需求事实源）：`docs/superpowers/specs/2026-11-27-attendance-tool-design.md`
- 真实考勤样例（只读夹具）：`samples/`

## AI 协作规则索引

规则正文统一维护在 `.qoder/rules/`，按主题拆分：

| 文件 | 主题 |
|------|------|
| `.qoder/rules/00-project-overview.md` | 项目背景、技术栈约束、事实源约定 |
| `.qoder/rules/10-change-management.md` | 文档先行的变更管理流程 |
| `.qoder/rules/20-architecture.md` | Electron 分层边界与数据架构原则 |
| `.qoder/rules/30-coding-standards.md` | 编码规范与编辑后验证 |
| `.qoder/rules/40-attendance-data.md` | 考勤数据解析与统计口径 |
| `.qoder/rules/50-testing-platform.md` | 测试要求与跨平台验证 |