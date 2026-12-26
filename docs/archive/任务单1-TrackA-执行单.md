# 任务单 1 · Track A 执行单（后端引擎 + 安全围栏 + 单测 + 隔离冒烟）

## 你的角色与文件白名单

你负责 `f:\工作区\dsh-whale-doodle` 的**后端全部模块、后端单测与隔离 DSH 冒烟脚本**。
请先阅读 `docs/任务单1-总规格.md` 和 `package.json`，并可参考同工作区精品插件 `f:\工作区\dsh-plugin-slim\lib\http.js`、`lib\index.js`、`scripts\smoke-dsh.mjs` 的防御式风格。

**仅允许新建/修改以下白名单路径（严禁触碰白名单外任何文件，包括 `client.js`、`scripts/dev.cjs`、`README.md`、`~/.dsh`）**：
- `lib/index.js`
- `lib/http.js`
- `lib/host.js`
- `lib/adapters.js`
- `lib/curator.js`
- `lib/routes.js`
- `test/adapters.test.js`
- `test/curator.test.js`
- `test/host.test.js`
- `test/http.test.js`
- `test/routes.test.js`
- `test/packaging.test.js`
- `scripts/smoke-dsh.mjs`
- `docs/任务单1-TrackA-交付回执.md`

## 必须实现的模块与契约

1. **`lib/http.js`**：
   - 纯 GET 只读访问围栏（拒绝非 GET 返回 `405`）。
   - 支持 DSH 0.3 `Peer` 身份确认（第 3 参数，检查 `signal.aborted` 与 `principal`）、`connection.requestRejection`、`connection.admit`，以及无连接服务时的本机 loopback + `Host` DNS-Rebinding 校验。
   - 响应头固定 `content-type: application/json; charset=utf-8`、`cache-control: no-store`、`referrer-policy: no-referrer`。
2. **`lib/host.js`**：
   - 防御式只读适配层：
     - 优先探测 `ctx.get('sessionQuery')`（`listSessions` + `readSession` + 可选 `readTitleSnapshots`）；
     - 若无 `sessionQuery`（例如本地预览台或旧宿主），提供**多帧 zstd 解压器**直读 `<dshHome>/sessions/*/*/session.v4.jsonl.zstd`（使用 Node 内置 `node:zlib` 的 `zstdDecompressSync` 按魔数 `0x28 0xB5 0x2F 0xFD` 分帧容错解压，严禁引入第三方依赖；带扫描数量与单文件字节安全上限，防止失控）。
     - 导出 `createHostAdapter(ctx, options)` 与 `decompressMultiFrameZstd(buf)` 便于单测和 `scripts/dev.cjs` 复用。
3. **`lib/adapters.js`**：
   - 纯函数多引擎提取器：`extractDoodleSession(sessionMeta, rawEvents)`。
   - 必须完整覆盖：
     - **官方 DSH CUA**（`tool/ptc-dispatch-start` + `tool/ptc-dispatch` + `tool/call` + `tool/result`，`name === "cua"`，31 个官方 method 全映射，精确配对起止时间戳算 `durationMs`，维护 `appHandle -> appName` 与 `windowId -> { appName, title, width, height }`，处理绝对截图像素与 `relative: true` 0..999 千分比，处理 `USER_ACTIVE` 等报错为 `bonk`）；
     - **社区 CUA 适配器**（`skydive*` / `dsh-skydive*` / `dsh-codex-cua` / `mcp__cua__*` / `computer` / `computer_use` 等常见工具名及 `coordinate: [x,y]` / `x,y` / `start_coordinate` 约定）；
     - **浏览器操控适配器**（`ego_click` / `ego_screenshot` / `ego_scroll` / `ego_navigate` / `ego_type` / `ego_drag` 等，正确处理整页滚动坐标归一化到 `[0, 1]`）。
   - **严格隐私红线**：绝不返回 `attachmentId`、图片 base64、用户输入明文（`typeText`/`paste`/`setValue` 仅输出 `charCount`）。
4. **`lib/curator.js`**：
   - 纯函数“肥鱼美术馆策展人”：
     - `curatePainting(extracted, options)`：计算统计数据（`distancePx`、点击/拖拽/滚轮/按键/无障碍/碰壁/抢鼠次数、热力聚簇 `hotspots`、`windowCount`、窗口分画布过滤）、生成**有趣、不雷同、有大肥鱼人设感的画作标题、策展人评语、趣味徽章、大肥鱼画室吐槽台词 `whaleLines`**、`mood` 与 `paletteHint`，以及最多 120 条 `previewStrokes`。
     - `curateMosaic(paintings, options)`：合并多场画作生成「合体大作」数据（含各层简化笔触与全局热点）。
   - 保持确定性（基于 sessionId / 统计特征的稳定哈希选词，方便单测且不会刷新乱跳）。
5. **`lib/routes.js`**：
   - 实现总规格书 §3 的 4 条精确 `GET` 路由（`/api/whale-doodle/health`、`gallery`、`painting`、`mosaic`）。
   - 带轻度内存 TTL 缓存（如 15 秒，可用 `?refresh=1` 强制刷新），避免面板频繁切画重复全量解压 zstd。
   - 严格校验 `id`、`engine`、`limit`、`window` 查询参数，非法输入返回清晰中文 `400/404`。
6. **`lib/index.js`**：
   - 导出 `name = 'dsh-whale-doodle'`、`inject = []`、`apply(ctx, config)`。
   - 0 Agent 工具（绝不触碰 `tools` 服务）；通过 `ctx.inject(['webServer'], ...)` 挂载 4 条 `GET` 路由并妥善注册清理钩子（`scope.effect` / `dispose` / `WeakMap` 防重挂）。
7. **完整单测（`test/*.test.js`）**：
   - 覆盖多帧 zstd 解压、官方 CUA / 社区 CUA / `ego_*` 三套引擎提取、隐私脱敏红线（断言输出 JSON 绝不含打字明文与 `attachmentId`）、策展人与合体大作、HTTP 身份/回环/DNS-Rebinding/405 围栏、路由缓存与参数校验、`packaging.test.js`（断言 0 Agent 工具、无 `fs:write`、无第三方依赖、`package.json` manifest 与 `files` 完整性）。
8. **`scripts/smoke-dsh.mjs`**：
   - 参考 `f:\工作区\dsh-plugin-slim\scripts\smoke-dsh.mjs` 实现独立隔离 `$DSH_HOME` 真实 DSH 0.3 冒烟脚本（严禁触碰真实 `~/.dsh`！），验证：初始化临时 profile → `npm pack` → `dsh plugin add` → 无头启动 web 宿主 → 未授权 `GET /api/whale-doodle/gallery` 返回 401/403 → 授权后 `health`/`gallery`/`mosaic` 返回 200 OK 且 0 Agent 工具（顺便写入 1 个合成的多帧 zstd 演示会话到临时 `$DSH_HOME/sessions/...` 验证端到端能画出 1 幅真画！）。

## 交付标准

- 跑通 `node scripts/verify.cjs`（全部语法检查与后端单测全绿）；
- 写明交付摘要到 `docs/任务单1-TrackA-交付回执.md`（列出改动文件、测试结果、已知限制）。
