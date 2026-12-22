# 滑动推荐（Swipe Recommend）

对齐红果手机 App「推荐」tab 的桌面实现：单列全屏竖屏、上下滑切剧、单集播完自动连播、整剧播完切下一部推荐，推荐流使用 App 个性化 landpage 接口。

## 1. 功能范围（v1）

- 新增侧边栏页面「滑动推荐」（`src/components/SwipeRecommend.jsx`）。
- 推荐来源：App `POST /reading/distribution/category/landpage/v/`（经 `src/native/hongguo-app-catalog.js` 的签名与游标实现），支持 **综合 / 真人剧 / 漫剧 / AI剧** 四种流；综合为三路交错。
- 交互：
  - 滚轮/触控板累计位移、`↑/↓`、`J/K`、竖直拖拽 → 上一部/下一部推荐。
  - 一集播完自动下一集；整剧播完自动切下一部推荐（第 1 集）。底部「看全集」按钮进入播放页查看整部剧集。
  - `Space` 播放/暂停、`←/→` ±5 秒、`F` 全屏、`M` 静音、`L` 收藏、`S` 不感兴趣。
  - 右侧栏：收藏、选集、不感兴趣、静音、全屏；底部剧名/集数/简介/进度条。
- 预取：播放到 70% 或剩余 ≤10 秒时预取下一集（`prepareOnlinePlay({prefetch:true})`），切换时 promote，离开时 release。
- 进度：每 5 秒、暂停、切集、离开页面时写入现有观看记录；回到页面按上次进度续播。
- 不感兴趣：本地隐藏该剧并立即切下一部（v1 不回传 App）。
- 匿名设备身份：`%APPDATA%/hongguo-downloader/app-device.json` 持久化 `iid/device_id`，让 App 推荐流跨启动累积偏好。

未包含（可作为 v2）：App「不感兴趣」接口回传（`/reading/articleapi/relation/update/v1/`）、观看进度回传（`/reading/bookapi/read_history/update/v`）、推荐页弹幕/评论。

## 2. 改动清单与锚点

新增文件：

| 文件 | 作用 |
| --- | --- |
| `src/native/recommend-feed.js` | 推荐流数据源：多类型交错、已看过滤、游标耗尽重开 |
| `src/components/SwipeRecommend.jsx` / `.css` | 滑动推荐页面与样式 |
| `src/components/swipeRecommendModel.mjs` | 队列/切集/预取纯逻辑（可单测） |
| `src/components/__tests__/swipe-recommend.test.mjs` | 纯逻辑测试 |
| `scripts/check-swipe-patch.cjs` | 锚点守护脚本 |
| `.github/workflows/swipe-release.yml` | fork 自动构建与发布（更新通道） |

上游文件只做最小改动（共 6 处）：

1. `src/App.jsx`：`MENU` 增加 `{ id: 'swipe', label: '滑动推荐' }`、`renderPage` 增加 `case 'swipe'`、引入组件。
2. `preload.js`：暴露 `recommendFeed(options)`。
3. `main.js`：注册 `ipcMain.handle('recommend-feed', …)`；启动时 `initMetadataDevice(...)`。
4. `src/native/app-source.js`：`metadataDevice` 支持持久化身份，导出 `initMetadataDevice`。
5. `src/native/hongguo-app-catalog.js`：`catalogScope` 白名单增加 `'recommend'`，避免与发现页共享游标。
6. `scripts/setup-software-player.cjs`：支持 `SOFTWARE_ASSETS_TEMPLATE` 镜像（仅构建便利性，不影响功能）。

`npm run check:swipe` 会逐项验证上述锚点与新文件；任一失效即退出码 1。

## 3. 更新不覆盖方案（自建 fork 通道）

已把 `package.json` 的 `build.publish` 改为：

```json
"publish": { "provider": "github", "owner": "${env.GH_OWNER}", "repo": "${env.GH_REPO}" }
```

因此构建时必须提供 `GH_OWNER` / `GH_REPO`，生成的 `resources/app-update.yml` 指向你的 fork。官方 Release 不再被检查，官方更新不会覆盖本功能。

### 一次性设置

1. 在 GitHub fork `jackotom/hongguo-drama`（保持仓库名可自定义）。
2. 把本仓库代码推到 fork 的 `main`。
3. 打 tag（例如 `v7.6.1-swipe.1`）或手动运行 `swipe-release` 工作流；CI 会用 `GITHUB_TOKEN` 构建 NSIS 并发布 Release + `latest.yml`。
4. 安装该 Release 的安装包（同 appId，可直接覆盖现有安装并保留用户数据）。
5. 以后发新版本只需 tag；客户端自动从 fork 更新。

### 本地构建

```bat
set GH_OWNER=你的GitHub用户名
set GH_REPO=你的仓库名
set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
set ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/
set SOFTWARE_ASSETS_TEMPLATE=https://fastly.jsdelivr.net/gh/zhaohappy/libmedia@{commit}/dist/{name}
npm ci
npm run build:swipe
```

产物：`dist/hongguo-downloader-7.7-win-x64-setup.exe`（及 `latest.yml`）。

> 版本策略：与上游同步开发时保持上游版本（如 `7.6.0`，`buildVersion 7.6.1`），便于 `check-release-version` / `check-windows-installer` 通过；
> 发布到 fork 时把 `package.json`、`package-lock.json` 与 artifactName 改为下一个公开版本（本项目首个自建版本为 `7.7.0` / `buildVersion 7.7.1`），客户端只比较 fork 的 Release，因此不会被官方版本覆盖。

## 4. 同步上游

```bat
git remote add upstream https://github.com/jackotom/hongguo-drama.git
git fetch upstream
git rebase upstream/main
npm run check:swipe   :: 锚点缺失会立即失败
npm run test:swipe
```

若锚点失败：按第 2 节清单手工重新挂接，再跑 `check:swipe`。

## 5. 验证清单

- [ ] `npm run test:swipe` 全绿（队列去重、切集边界、预取阈值、滚轮方向）。
- [ ] `npm run check:swipe` 通过。
- [ ] 开发模式：滑动推荐首屏 15–30 部，滚轮/↑↓ 连切 ≥2 部剧各 ≥3 集。
- [x] 一集播完自动下一集；整剧末集播完自动下一部。
- [x] 上下滑一次切换一部剧；底部「看全集」进入整部剧集。
- [ ] 切到其他页面音频停止；返回后按原进度续播。
- [ ] 综合/真人/漫剧/AI 四类均能出流并播放。
- [ ] 不感兴趣后当前剧不再出现（`hongguo:swipe:hidden:v1`）。
- [ ] 安装包覆盖安装后功能仍在，`app-update.yml` 指向 fork。

## 6. 当前自建通道（本机已落地）

- fork：`https://github.com/cunzhang144/hongguo-drama`（分支 `swipe`）
- Release：`v10.2.2`（基于上游 10.2.1，安装包 + `latest.yml` + SHA256）
- 客户端更新源：`src/native/repo-info.js` 统一提供 owner/repo，默认 `cunzhang144/hongguo-drama`；
  `app-update.yml`、electron-updater feed、检查更新 API/发布页、公告地址都从这里取。
  可用 `HONGGUO_REPO_OWNER` / `HONGGUO_REPO_NAME` 覆盖，便于再次迁移。
- 已安装版本：`10.2.2`（build 10.2.3），`D:\Apps\hongguo-downloader`；更新检查已验证返回本 fork 的 Release URL。

### 发新版本

1. 改 `package.json`、`package-lock.json` 与各 `artifactName` 到下一个 `X.Y.0`（如 `10.2.2`），`buildVersion` 同步。
2. `npm run check:swipe && npm run test:swipe`。
3. 打 tag（如 `v10.2.2`）推送：`swipe-release` 工作流取 ffmpeg、构建 NSIS 并上传 Actions Artifacts（构建校验）。
4. 正式发布：本地 `npm run build:swipe`（使用官方 media 工具与 `build/sdk-playback/win32-x64/hongguo-sdk-playback.exe`，功能完整），
   然后 `gh release upload v10.2.2 -R <owner>/<repo> dist/* --clobber` 替换 Release 资产。
   CI 主机缺少 librempeg，因此不让 CI 直接覆盖可用安装包。

## 7. 高倍速缓存策略

- 桌面在线缓存预算 512MB，覆盖“当前集 + 前 1 集 + 后 3 集”。
- 滑动推荐进入一集后串行预取后 3 集；播放、自动连播、手动切集后都会补齐水位。
- 播放速度 ≥2× 时，桌面端预取优先 720p，减少 4× 观看时的带宽和缓存占用；安卓端保持 auto 兼容。
- 播放页同样在 ≥2× 时把预取窗口从 2 集扩到 3 集。
- 预取按距离排序，切剧/离开页面立即取消并释放，避免无效流量。

## 8. 自动更新与下一季

- 桌面：`swipe-release` 在 `v*` tag 上构建并直接发布 `.exe`、`.blockmap`、`latest.yml`，electron-updater 无需手工上传。
- 安卓：应用内查询 fork 的 `android-v*` Release（GitHub API，失败时走 gh-proxy），下载 APK 到缓存后交给系统安装器；默认开启，可在设置关闭。
- 安卓更新包通过自定义 `UpdateProvider` 暴露 content URI，不依赖 AndroidX；manifest 已加 `REQUEST_INSTALL_PACKAGES`，standalone 包会把 authority 改成当前包名。
- 下一季：播放页分集列表末尾新增「下一季」区，自动按剧名/季数关联；到达本季最后一集时自动查询，也可手动查找。

## 9. 上游同步

- 2026-12-22 已合并上游 `v10.2.1`（大集分组、自动下一季、沉浸刷剧、播放诊断等）；此前 2026-12-03 合并 `v8.5`（Electron 44.11.5、SDK 播放助手、四来源、Fake-IP DoH 等）；本 fork 版本号 `8.5.0` / build `8.5.1`。
- 8.5 的 `app-source` 不再导出 `initMetadataDevice`，滑动推荐改为直接复用 8.5 的 App 播放/分集链路；`check-swipe-patch.cjs` 锚点已同步。
- 本机打包需先生成 `build/sdk-playback/win32-x64/hongguo-sdk-playback.exe`；该文件被 `.gitignore` 忽略，不随仓库分发。

## 10. 安卓手机版（独立包）

- 构建：`.github/workflows/android-swipe.yml`（workflow_dispatch 或 `android-v*` tag），使用 JDK21 + 预装 Android SDK 36 + build-tools 36.0.0。
- 包名：`io.github.hongguo.personal2`（`build.py --standalone`，与官方/旧个人版共存）。
- 当前版本：`1.6.0` / versionCode `10600`；Release：`android-v1.6.0`。
- 签名：`android/.private/install.p12` + `password`（已同步为仓库 Secrets `ANDROID_KEYSTORE_BASE64` / `ANDROID_KEYSTORE_PASSWORD`）。
  **必须保管好这份密钥**：丢失后无法覆盖升级，只能卸载重装（会丢应用私有数据）。
- 滑动推荐接入：`android/mobile/bridge.js` 增加 `recommendFeed`（复用桌面同款 landpage 流），
  App 导航精简为「发现 / 推荐 / 剧库 / 记录」，其余入口收进设置；CSS 增加 `touch-action` 与安全区适配。
- 升级规则：同包名 + 同签名 + versionCode 递增 → 覆盖安装保留设置、历史与滑动功能。
  发新版时改 `android/package.json` 的 `standaloneVersion`（如 `1.6.0`），打 `android-v1.6.0` tag。
- 1.3.0 交互：推荐页倍速（0.75×–4×，长按 0.3s 临时 4×、松手恢复）；
  安卓全屏使用 WebView 内沉浸层（隐藏 App 外壳），按视频宽高比请求横/竖屏，返回键先退出全屏；
  全屏下方 1/3 横向拖动调进度，无任何常驻按钮；类型只保留「综合 / 真人剧 / 漫剧」（AI 剧并入漫剧）。
- 1.4.1 修复：官网分集已改为 `v1_` token，安卓解析器此前只接受数字 vid，导致列表/播放失败；现支持 token 并直接调用官网公开片源兜底接口。
- 已知边界：未做真机验收；WebView 的 HEVC 解码取决于机型；在线播放按集准备（单集 64MB 上限），
  滑动页会预取 1 集，低内存设备可改成不预取。
