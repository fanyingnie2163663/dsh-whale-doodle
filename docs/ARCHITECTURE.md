# 架构速览（ARCHITECTURE）

> 肥鱼涂鸦本（`dsh-whale-doodle`）v0.2.1 — 把大肥鱼（AI）操控电脑和浏览器的轨迹变成绘本手绘涂鸦画展、现场作画回放、社区皮肤换装、5 人设本地模型看图锐评与美术馆藏品战报卡（兼容 DSH 0.3 / 0.4）。

## 定位与红线

- **纯娱乐向、0 隐私泄露**：绝不读取或暴露用户桌面截图文件，绝不输出打字/粘贴/控件输入明文（仅统计字符数）；AI 看图锐评仅由用户手动点击触发，且仅发送当前纯涂鸦画布图。
- **0 Agent 工具、无 `fs:write`**：`lib/index.js` 绝不注册 Agent 工具；`package.json` 不声明 `fs:write`；全量 7 条只读 `GET` 路由 + 1 条受控 `POST /api/whale-doodle/critique` 路由。
- **零第三方依赖、零构建**：后端纯 ESM（仅 Node 内置 `node:*`）；前端 `client.js` 为纯 ES2020 `React.createElement` 单文件 IIFE（无 JSX、无外链 CDN）。
- **合规素材隔离**：`assets/` 仅打包 4 张原创透明底 PNG（已去元数据）；本机第三方社区插件皮肤（如 `dsh-whale-widget`）仅只读发现、按登记 ID 吐出，绝不随 npm 包分发。
- **宽兼容**：`inject = []`，宿主服务（`webServer`、`sessionQuery`、`connection`、`llm`、`agentDefaultModel`、`attachments`）全部防御式探测与优雅降级。

## 模块地图

```mermaid
flowchart TD
  idx["lib/index.js 挂载入口 (0 Agent 工具)"] --> http["lib/http.js GET 只读 + POST 同源/600KiB/二进制围栏"]
  http --> routes["lib/routes.js 8 条精确路由 + 15s TTL 缓存"]
  routes --> host["lib/host.js sessionQuery 优先 + 多帧 zstd 读盘降级"]
  routes --> adapters["lib/adapters.js 多引擎轨迹提取 (官方 CUA / 社区 CUA / ego_*)"]
  routes --> curator["lib/curator.js 3x3 构图几何 + 摸鱼指数 + 去重策展"]
  routes --> skins["lib/skins.js 原创 4 立绘 + 本机社区皮肤只读发现"]
  routes --> critique["lib/critique.js 5 人设按需本地模型看图/纯文本锐评"]
  client["client.js 绘本手绘笔触 + 4 表情换装 + 5 人设锐评 + PNG 战报卡"] -.GET / POST.-> http
```

| 文件 | 职责 |
|---|---|
| `lib/index.js` | 插件入口，通过 `webServer.register` 挂载 8 条精确路由并注册清理钩子 |
| `lib/http.js` | 身份围栏（DSH 0.3 Peer / `connection` / 回环 + DNS-Rebinding 防护）；GET 路由严拒非 GET（405）；唯一 POST 路由强制同源 + `application/json`（415）+ 600 KiB 限额（413 + `connection: close`）；二进制响应强制 `nosniff` |
| `lib/host.js` | 优先 `sessionQuery`（双兼容 DSH 0.3 扁平结构与 DSH 0.4 `SessionRecord` / `SessionTitleObservationResult` / `SessionLogSnapshot`）；降级直读 `~/.dsh/sessions` 多帧 zstd（线性 O(K) 前瞻、32 MiB 单文件解压上限、拒绝软链） |
| `lib/adapters.js` | 官方 DSH CUA（双兼容 0.3 与 0.4：`normalized` / `deltaLinesY` / `moveBy` / `toggleMouse` / 字符串 `arguments` / 嵌套 `message` / PTC `subCallId`）、社区 CUA（Skydive / Codex CUA / `mcp__cua__*`）、`ego_*` 浏览器自动化统一提取，零明文零截图 |
| `lib/curator.js` | 3×3 构图几何（6 大流派）、摸鱼指数与评级、去重差异化离线标题/策展评语/台词与「合体大作」分层聚合 |
| `lib/skins.js` | 白名单吐出 `assets/whale-{happy,busy,caught,proud}.png`；15s TTL 只读扫描本机社区插件皮肤（拒绝软链、`realpathSync` 包含校验、魔数校验、单文件 `<=2 MiB`、上限 12 个） |
| `lib/critique.js` | 5 套摸鱼人设 + 并发 2 / 同画作 1.5s 冷却限流 + 400 KiB 图片魔数校验；调用 DSH 0.3 原生 `agentDefaultModel` + `llm.prepareCall` + `attachments.saveImage` + `prepared.stream`（无视觉能力自动降级纯文本） |
| `lib/routes.js` | `health`、`gallery`、`painting`、`mosaic`、`asset`、`skins`、`skin-asset`、`POST critique` 8 条精确路由 |
| `assets/` | 4 张原创透明底大肥鱼小画家 PNG 立绘（320×320，已剥离非必要元数据块） |
| `client.js` | Catmull-Rom 手绘干刷蜡笔/水彩笔触 + 长跳抬笔虚线、DSH 0.4 深浅色实时同步（`body[data-ds-dark-theme]`）与侧边栏图标尺寸自适应（`{ size, active }`）、4 表情立绘动画 + 一键换装（含本地上传）、5 人设按需锐评与版本化 `localStorage` 缓存、1080×1350 高清 PNG 战报卡导出 |

## 脚本与门禁

| 路径 | 用途 |
|---|---|
| `scripts/verify.cjs` | 语法检查（21 文件）+ 全量单元测试（9 文件、75 用例） |
| `scripts/dev.cjs` | 本地真机预览台（`http://127.0.0.1:7108/`，支持真实本机后端 + Mock 5 人设锐评 + DSH 0.4 深浅色模拟 + `--emit-preview` 生成内联立绘的 `docs/ui-preview.html`） |
| `scripts/smoke-dsh.mjs` | 隔离 `$DSH_HOME` 真实 DSH 0.3/0.4 端到端冒烟（绝不触碰真实 `~/.dsh`） |
