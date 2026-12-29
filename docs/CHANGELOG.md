# 更新日志（CHANGELOG）

## v0.2.1 — 2026-12-29

DSH 0.4 兼容适配补丁版（向后兼容 DSH 0.2 / 0.3，0 第三方依赖与安全隐私红线不变）。

### 适配与修复
- **插件清单与版本兼容**：
  - `engines.dsh` 与 `peerDependencies["@deepseek-ai/dsh"]` 扩展支持 `>=0.4.0-0 <0.5.0`（保留 `0.1.5+` / `0.2.x` / `0.3.x` 兼容）；
  - `package.json` 补齐顶层 `"icon": "./icon.svg"` 标准图标声明；前后端版本同步升至 `0.2.1`。
- **宿主会话直读双兼容（`lib/host.js`）**：
  - 适配 DSH 0.4 `sessionQuery.listSessions()` 返回的嵌套 `header`（`SessionRecord`）、`readTitleSnapshots()` 返回的 `SessionTitleObservationResult[]`（支持 `fulfilled`/`rejected` 及最新标题时间戳）以及 `readSession()` 返回的 `SessionLogSnapshot`（`session` + `events`），避免切入新版存储后退回扫旧盘或漏画。
- **电脑操控轨迹与日志格式双兼容（`lib/adapters.js`）**：
  - 支持 DSH 0.4 `tool/call` 原始 JSON 字符串 `arguments` 安全解析、`tool/result` 嵌套 `data.message`（`toolCallId` / `content` / `isError`）与 `tool/ptc-dispatch*` 的 `subCallId` 乱序配对；
  - 适配 `normalized: true` 千分比坐标、`scroll` 的 `deltaLinesX` / `deltaLinesY`（含横向滚动字幕与 `deltaX` 透传）、`mouseMove` 的 `moveBy: true` 相对位移累加（防止负位移缩到左上角）、`pressKey` 的 `modifiers` 组合以及新增 method（`toggleMouse` / `findApps` / `getState` / `listActions` / `getActionSchema` / `getCapabilities`）；
  - 严守隐私红线：新增屏蔽 `tool/result` 中 `error.reason` 原始文本，确保零明文、零截图、零附件 ID 泄露。
- **DSH 0.4 深浅色实时同步与侧边栏图标自适应（`client.js` & `scripts/dev.cjs`）**：
  - 样式与 `readIsDark()` 全面适配 `body[data-ds-dark-theme]` 与 `:root[data-ds-theme-source]`，`MutationObserver` 同步监听 `document.body`、`document.documentElement` 与系统配色变更，且确保显式浅色不被系统暗色覆盖；
  - 侧边栏 `Icon(props)` 响应 DSH 0.4 传入的 `{ size, active }`（展开 `16px` / 收起 `18px`，选中态带克制高亮边框，无参调用安全兜底）；
  - 同步更新 `scripts/dev.cjs` 主题切换模拟与离线预览页 `docs/ui-preview.html`。

### 质量与安全门禁
- `node scripts/verify.cjs`：21 文件语法全绿 + **75/75 单元测试全通过**（含 PTC `subCallId` 优先级、`readSession` 时间戳不覆盖与 `Page` `MutationObserver`/`matchMedia` 实时主题同步回归用例）；
- 隔离 `$DSH_HOME` 真实 DSH `0.4.0-rc.1` 端到端冒烟：11/11 步骤 · 27/27 断言全通过（`npm pack` 精确 18 文件，含 DSH 0.4 合成事件与 `error.reason` 隐私校验）；
- 真实浏览器实渲染验收通过（含画室内原地实时切换浅/深色不重置画室、固定高度容器防坍缩与战报卡弹窗，0 控制台报错、0 网络失败）；
- 双轮跨厂只读审查（MiniMax-M4 全量核查 + 内置只读研究代理前端与接缝异厂核查）确认 0 P0，全部 P1 已修复并复测核销。

## v0.2.0 — 2026-12-26

首个公开发布版本（含完整 v0.2 三大升级、2 轮 UI 美术馆质感精修、V5 原创 4 表情立绘与新版应用图标）。

### 新增与升级
- **柔和手绘笔触引擎**：
  - 引入 Catmull-Rom 柔顺曲线、多笔层干刷蜡笔颗粒与速度感知飞白；
  - 超过归一化距离 `0.24` 的跨屏跳跃改为轻盈抬笔虚线，点击改为有机水彩晕染斑点；
  - 4 套画纸与笔触皮肤：儿童蜡笔画本 / 深夜粉笔板 / 美术馆牛皮纸 / 樱花水彩本。
- **原创 V5 Q 版大肥鱼 4 表情立绘 + 一键换装**：
  - 内置 4 张 320×320 无白边透明 PNG 立绘（`happy` / `busy` / `caught` / `proud`），已剥离非必要 PNG 元数据；
  - 新增只读社区皮肤发现（`GET /api/whale-doodle/skins` 与 `skin-asset`），自动识别本机已装社区大肥鱼插件资产，不打包任何非 MIT 图片，强制 `lstatSync` 拒绝软链与魔数校验；
  - 支持浏览器本地上传自选图片（离屏缩放至 `<= 256px` 存本地 `wd_skin_v2`，绝不上传服务器）。
- **摸鱼属性 5 人设本地模型看图锐评**：
  - 新增 3×3 网格构图几何分析与摸鱼指数 / 评级，重构离线去重文案；
  - 新增手动触发的 `POST /api/whale-doodle/critique`（工位摸鱼质检员 / 美术馆策展人 / 毒舌美术老师 / 溺爱老母亲 / 嘴硬摸鱼大肥鱼 + 可选自定义指令），复用 DSH 0.3 原生默认模型与视觉附件服务，无视觉模型自动降级纯文本；
  - 严格安全围栏：鉴权 + 同源（`Origin`/`Sec-Fetch-Site`）+ `application/json` 415 + 600 KiB 413 优雅排空 + 并发 2 / 冷却 1.5s 限流 + 25s 超时与断连中断；本地缓存 `wd_critique_cache_v2` 并同步印入 1080×1350 战报卡。
- **UI 美术馆质感与图标统一**：
  - 暖米画纸点阵浅色主题 + 深海靛青高对比深色主题（WCAG AA 主按钮与香槟金评级徽章）；
  - 自定义已播着色进度条、画纸色点按钮、4 列等高画廊展卡与完整压边和纸胶带、无撞字双行落款战报卡；
  - 全新 256×256 圆角大肥鱼抱笔徽章 `icon.svg`，侧边栏 / 顶栏 / 预览台 Favicon 与头像全面统一。

### 质量与安全门禁
- 0 第三方依赖、0 构建、0 Agent 工具、无 `fs:write`、无 JSX / 无外链 CDN；
- `node scripts/verify.cjs`：21 文件语法检查 + 67/67 单元测试全通过；
- 隔离 `$DSH_HOME` 真实 DSH 0.3 端到端冒烟：11/11 全通过；
- 真实浏览器浅色画廊 / 浅色画室 / 战报卡弹窗 / 深色 520px 固定高度宿主容器全链路 0 报错验收通过。
