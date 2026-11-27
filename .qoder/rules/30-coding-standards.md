---
trigger: glob
globs: "*.ts,*.tsx"
---

# 编码规范

## 通用

- 代码标识符（变量、函数、类、文件名）一律英文
- 文档与注释一律中文
- 禁止提交 `console.log` 等调试代码
- 禁止提交任何密钥、口令、token

## TypeScript / React

- tsconfig 开启 strict 模式
- 组件名 PascalCase，一个文件一个组件
- 目录名 kebab-case
- 自定义 Hook 统一 `use` 前缀
- 组件库、状态管理、测试框架以 00-project-overview 中登记的选型为准，禁止引入同类第二套

## 编辑后验证（必须执行）

脚手架已初始化，验证命令如下，每次编辑核心文件必须运行对应最小验证命令：

- **TypeScript 修改后**：`npm run typecheck`
- **统计 / 解析等核心逻辑修改后**：`npm test`
- 验证失败时，先定位原因并修复，再继续后续编辑
- 构建与测试一律以非交互方式在后台运行，不启动浏览器窗口或弹窗