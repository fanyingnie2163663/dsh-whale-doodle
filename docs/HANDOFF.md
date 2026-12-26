# 项目交接单（HANDOFF）— `dsh-whale-doodle` v0.2.0

- **更新时间**：2026-12-26
- **仓库位置**：`f:\工作区\dsh-whale-doodle`
- **当前状态**：v0.2.0 全部研发、2 轮 UI 质感精修、V5 原创 4 表情透明立绘、256×256 新版 `icon.svg`、`README.md` / `docs/CHANGELOG.md` 同步与独立审计收口已完成；用户已明确下令正式发版（GitHub `fanyingnie2163663/dsh-whale-doodle` `v0.2.0` + npm `dsh-whale-doodle@0.2.0`）。

## 一、已实测验证项（全部有实据）

1. **语法与单元测试（`node scripts/verify.cjs`）**：
   - 21 个源码/脚本/测试文件 `node --check` 全绿；
   - 9 个测试文件 **67/67 用例全部通过**（含真实 Node `http.Server` 端到端 413 超限送达、魔数校验、软链拒绝、POST 同源/415/429/超时、视觉降级纯文本、脏 `localStorage` 跨版本回退、长跳/近描手绘路径）。
2. **跨厂独立只读审计与 P0/P1 清零**：
   - 审计阵型：`MiniMax-M4`（跨厂审后端）+ 指挥塔内置只读 `research` 子代理（审全栈，Kimi 本月额度耗尽后按 `team.md` 自动切兜底），SHA256 核验只读零改盘；
   - 已修复全部重叠与关键问题：
     - P0-1：`lib/http.js` 超 600 KiB 响应 413 时改为 `request.resume()` 静默排空 + `connection: close`，彻底解决 Windows TCP 提前 `ECONNRESET`；
     - P0-2：`scripts/dev.cjs` 补齐 `POST /critique`、二进制 `/asset` & `/skin-asset` 转发与离线 `docs/ui-preview.html` 内联立绘/模拟锐评；
     - P1：POST 缺失 `Origin` 与 `Sec-Fetch-Site` 同源拒绝、图片上传/社区皮肤魔数校验、客户端断连/超时 `stream.return()` 清理、`mosaic`/`demo-*` 传受限 `summary`、Canvas `StageCanvas` 离屏缓存与 `drawStrokes` 点击连线/拖拽终点锚点修复；
     - 实渲染验收现场抓出的真机 Bug：`preloadSprite` 对已就绪图片同步回调 `onReady` 导致的战报卡 Canvas 套娃递归，已 1 行根治并在浏览器复测截图确认彻底消失。
3. **隔离 `$DSH_HOME` 真实 DSH 0.3 端到端冒烟（`node scripts/smoke-dsh.mjs --dsh "F:\DSH_offical\resources\runtime\cli\bin\dsh.cmd" --require-dsh`）**：
   - `npm pack` 产出 `dsh-whale-doodle-0.2.0.tgz`（18 文件，含 `assets/whale-{happy,busy,caught,proud}.png`，0 第三方依赖，无 `fs:write`，0 Agent 工具）；
   - `dsh plugin add` 安装本地 tarball 成功；
   - 无头 DSH 0.3 web 宿主实测：`GET /health` 返回 `capabilities: { skins: true, critique: true, vision: true }`；`GET /asset?name=whale-happy.png` 返回合法 PNG 魔数 + `nosniff`；`GET /skins` 返回内置皮肤；未授权 `GET /gallery` 与 `POST /critique` 均拒绝 `401`；跨站 `Origin`/`Sec-Fetch-Site` 返回 `403`；非 JSON 返回 `415`；超 600 KiB 返回 `413 PAYLOAD_TOO_LARGE`；鉴权 `POST /critique` 返回受控 `200 OK`；既有 GET 路由 `POST /health` / `POST /gallery` 仍返回 `405`；响应不含打字明文。
4. **真实浏览器 2 轮循环精修与实渲染验收（`http://127.0.0.1:7108/`）**：
   - 全流程 **0 控制台报错、0 未捕获异常、0 失败请求**；
   - **第 1 轮精修（MiniMax-M4）**：建立「手绘美术馆画册 × 深海蓝宝石 `#354B92`」配色与阴影体系、暖米微点阵画纸底纹、自定义圆角进度条（替换浏览器默认蓝条）、一体化分段控件、画纸色点按钮、换装栏 36×36 皮肤头像、画室单气泡去重、战报卡双线美术馆框与毛玻璃弹窗、修复预览台重复标题；
   - **第 2 轮精修（MiniMax-M4，基于第 1 轮 4 视图实审反馈）**：彻底修复战报卡底部左右落款撞字（改为分隔线 + 双行无截断排版）与 AI 锐评铭牌框间距；升级深色模式高对比香槟金摸鱼徽章 `#ffd978`、WCAG AA 深海蓝按钮 `#3b6ae0` 与明确分段激活态；修复画廊和纸胶带被 `overflow:hidden` 裁切、改为舒展 4 列等高卡片（`364.05 px` 底边齐平）+ 特展横幅 3 枚 KPI 小胶囊；补齐进度条实时已播着色与画室底部当前皮肤立绘头像（点击切换台词）；统一预览台顶栏深海蓝配色并消除点击残余黄框；
   - **跨厂只读复核 P1 清零**：由独立只读 `research` 子代理审计，0 项 P0；已修复 3 项 P1（`SkinBar` 头像失败后切回有效皮肤自动恢复、`drawBattleCard` 脏 `badges` 防御、`.wd-mosaic-badge` 深色对比度）与 2 项 P2（`--wd-danger` 深色可读性、显式换行溢出省略号）；
   - 深色模式 + `520px` 固定高度 flex 宿主容器下 `.wd-stage` 保持 `1207×520 px`（无坍缩），滚轮顺滑滚动至换装栏与锐评面板。

## 二、尚未在真机 / 真实宿主验证的盲区（如实告知）

1. **真实 DSH 桌面端（Electron `desktop` profile）实装目视验收**：本轮隔离冒烟覆盖了真实 DSH 0.3 `web` 宿主完整 API（含真实 `llm` + `attachments` 探测），尚未将 tarball 装入用户的 `~/.dsh/profiles/desktop` 并在 Electron 桌面端内实看一次（严格遵守不擅自改动 `~/.dsh` 红线）。
2. **浏览器实机脏 `localStorage` 注入**：内置 `webview_browser` 安全沙箱不支持直接执行 `page.evaluate` / `localStorage.setItem`，该跨版本脏数据升级路径目前由 `test/client.test.js` 单元测试全覆盖，建议用户在自己浏览器 DevTools 里顺手抽检一次。
3. **真实视觉模型（多模态）端到端看图锐评**：隔离冒烟中 `POST /critique` 已走通 DSH 0.3 原生 `llm.prepareCall` + `stream`（纯文本/默认模型），真实多模态视觉模型的图片理解效果待用户在已配视觉模型的桌面端手点一次「让本地模型看图锐评」实看。

> 注：默认 4 表情原创立绘已按用户拍板的社区标准三视图（gitignored 的 `docs/references/` 方案 A + B，不入库不打包）完成 V5 精修、全缝隙镂空透明抠图、去非必要 PNG 元数据并热替换至 `assets/whale-{happy,busy,caught,proud}.png`（320×320，106–118 KB）；包图标 `icon.svg` 已同步重绘为 256×256 V5 大肥鱼近景抱笔徽章圆角图标（40.9 KB 自包含零外链），侧边栏与面板顶栏/预览台顶栏均已统一为 V5 小头像/新图标。

## 三、待用户拍板事项

1. 在本地浏览器刷新 `http://127.0.0.1:7108/` 目视体验「2 轮 UI 质感精修 + V5 大肥鱼 4 表情立绘 + 新版 `icon.svg`」完整成品；
2. 确认是否执行 `git commit`、本地 DSH 桌面端试装或 `npm publish`。
