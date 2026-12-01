# 发版手册

## 仓库与目标客户

- GitHub 仓库 `StephenZhuang/AttendanceTools` **必须保持 public**：私有仓库回到 Free 计划后 Actions 存储配额仅 500MB，且 macOS runner 按 10 倍分钟计费，很容易耗尽额度。
- 更新源为 GitHub Releases：客户端经 electron-updater 读取 Release 中的 `latest-mac.yml` / `latest.yml` 与安装包，发布后确认网络可达。

## 首次发版前置：GitHub Secrets

在仓库 Settings → Secrets and variables → Actions 一次性配置 5 个 Secret：

| Secret | 内容 |
|--------|------|
| `CSC_LINK` | Developer ID Application 证书 .p12 的 base64。macOS 下生成：`base64 -i DeveloperID.p12 \| pbcopy`，粘贴到 Secret 值即可 |
| `CSC_KEY_PASSWORD` | 导出 .p12 时设置的密码 |
| `APPLE_ID` | Apple 开发者账号邮箱 |
| `APPLE_APP_SPECIFIC_PASSWORD` | App 专用密码，在 appleid.apple.com 生成 |
| `APPLE_TEAM_ID` | 开发者账号 Team ID |

- mac 任务执行前有 `校验签名与公证凭据` preflight，缺任一 Secret 直接失败，不会空跑一次完整构建。
- Windows 安装包不签名：用户首次安装出现 SmartScreen 提示属预期，引导「更多信息 → 仍要运行」。

## 签名证书（Developer ID Application）

- 证书：`Developer ID Application: Changzhou Onsoft Co., Ltd (L9VJC84TY6)`，2026-12-01 签发，**2027-12-31 到期**，到期前在 developer.apple.com 重新签发并更新 `CSC_LINK` / `CSC_KEY_PASSWORD`。
- p12（含中间证书）与导出密码备份在本机 `~/Documents/attendance-codesign-backup/`（含私钥，勿提交仓库或上传网盘）。

## 日常发版步骤

1. 在 develop 上升级版本号并提交：

   ```bash
   npm version patch --no-git-tag-version   # 或 minor / major
   git add package.json package-lock.json
   git commit -m "chore: 版本号升至 x.y.z"
   ```

2. 合并 develop → main 并推送：

   ```bash
   git checkout main && git merge develop && git push
   ```

3. CI 自动执行：仅当 `package.json` 版本对应的 tag `vX.Y.Z` 不存在时才构建（先跑 typecheck + test）；mac（universal dmg+zip，签名+公证）与 win（x64 NSIS）并行构建，两平台都成功后 CI 先创建 draft Release、上传全部资产后再原子转正为非草稿（对外效果即直发）并打 tag。
4. 在 Actions 页面观察结果；失败按《CI 失败恢复》处理。
5. 发布后到 Releases 核对产物名（固定 ASCII，见下《产物命名》）：`attendance-tools-X.Y.Z-universal.dmg`、`attendance-tools-X.Y.Z-universal.zip`、`attendance-tools-setup-X.Y.Z.exe`、`latest-mac.yml`、`latest.yml` 及各 `.blockmap`。

## 产物命名

- 安装包文件名一律用 ASCII 包名（`electron-builder.yml` 的 `artifactName`），应用显示名仍是中文 `三战考勤工具`。
- 原因：`latest-mac.yml` / `latest.yml` 里的 `url` 由 electron-builder 按包名生成，而 GitHub 资产名会剥离非 ASCII 字符。若产物名含中文，两者不一致，客户端按 yml 下载会 404，自动更新直接失效。
- 每次发布后校验（两边名称必须逐字相同）：

  ```bash
  gh release view vX.Y.Z --json assets -q '.assets[].name'
  curl -sL "https://github.com/StephenZhuang/AttendanceTools/releases/download/vX.Y.Z/latest-mac.yml" | grep 'url:'
  curl -sL "https://github.com/StephenZhuang/AttendanceTools/releases/download/vX.Y.Z/latest.yml" | grep 'url:'
  ```

## 版本与 tag 规则

- tag 形如 `vX.Y.Z`，由 CI 发布时自动创建，**禁止手动 push tag**。
- tag 存在即视为该版本已发布：重复合并同版本会被跳过，不会重复构建。
- 首个带自动更新的版本是基线：更早安装的版本不含更新器，不会自动升级，需手动安装一次。

## CI 失败恢复

| 场景 | 处理 |
|------|------|
| 构建阶段失败（tag 尚未创建） | 修复后重新 push，或 `gh run rerun --failed`（同版本可重试） |
| 发布中途失败（publish 任务） | 见下方「发布中途失败」小节 |
| check 因临时网络失败判定异常 | 直接重跑即可，tag 门禁会重新判断 |

### 发布中途失败

发布任务先建草稿、上传资产后再 `gh release edit --draft=false` 转正，最终对外仍是直发非草稿。

- 现象：publish 任务失败（可能在 draft Release 或 tag 阶段），客户端看不到 draft，不会收到坏版本。
- 恢复步骤：
  1. `gh release delete vX.Y.Z --yes`（删除残留 draft；若提示不存在可跳过）
  2. 若远端 tag 已存在：`git push origin :refs/tags/vX.Y.Z`（或第 1 步改用 `gh release delete vX.Y.Z --yes --cleanup-tag` 一并清理）
  3. 重新运行工作流（同版本可重试，tag 门禁会重新判断）

## 手动触发（workflow_dispatch）

- 只能在 main 上手动触发：check 任务带 `if: github.ref == 'refs/heads/main'`，其他分支触发会被整体跳过。
- 典型用途：失败修复后重跑、tag 门禁重新判断。

## 本地应急发版（CI 不可用时）

需要 `GH_TOKEN` 环境变量（repo 权限）。先 `npm run build` 保证 `out/` 是最新代码。

macOS（本机需已安装 Developer ID 证书，并设置 `APPLE_ID` / `APPLE_APP_SPECIFIC_PASSWORD` / `APPLE_TEAM_ID`）：

```bash
GH_TOKEN=... npx electron-builder --mac --publish always
```

Windows x64（在 arm64 Mac 上必须显式 `--x64`，否则默认跟随宿主 arm64）：

```bash
GH_TOKEN=... npx electron-builder --win --x64 --publish always
```

发布后确认 Release 非 draft 且包含 `latest-mac.yml` / `latest.yml`。

## 本地免签名快速打包（仅自测，不用于发布）

`forceCodeSigning: true` 已开启，本地无证书时必须覆盖为 false，否则报错；electron-builder 只打包 `out/` 中已构建的产物，需先 `npm run build`：

```bash
npm run build && npx electron-builder --mac --dir -c.mac.notarize=false -c.mac.identity=null -c.mac.forceCodeSigning=false
```
