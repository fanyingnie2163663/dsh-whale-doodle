# 任务单 1 · Track A 交付回执（后端引擎 + 安全围栏 + 单测 + 隔离冒烟）

## 改动文件（全部位于白名单内）

| 文件 | 说明 |
| --- | --- |
| lib/index.js | 插件入口：导出 name = 'dsh-whale-doodle'、inject = []、apply(ctx, config)；0 Agent 工具；ctx.inject(['webServer']) 挂载 4 条精确 GET 路由（auth: 'required'）；scope.effect / dispose / WeakMap 防重挂与回滚清理；任何失败仅告警不阻断宿主启动。 |
| lib/http.js | 纯只读 GET 访问围栏：非 GET 返回 405（附 allow: GET）；DSH 0.3 Peer 确认（检查 signal.aborted 与 principal）；connection.requestRejection / connection.admit；无连接服务时本机 loopback + Host DNS-Rebinding 校验；响应头固定 content-type、cache-control: no-store、referrer-policy: no-referrer。 |
| lib/host.js | 防御式只读宿主适配层：优先 sessionQuery（listSessions / readSession / readTitleSnapshots）；为空或缺失时降级多帧 zstd 读盘（按魔数 0x28 0xB5 0x2F 0xFD 分帧容错解压，仅使用 node:zlib）；带会话数、单文件字节、总字节、单行容错安全上限与 id 白名单防目录穿越；导出 createHostAdapter、decompressMultiFrameZstd。 |
| lib/adapters.js | 纯函数多引擎提取 extractDoodleSession：官方 DSH CUA（31+ method 全映射、ptc-dispatch-start/call 与 ptc-dispatch/result 配对算 durationMs、appHandle→appName 与 windowId 尺寸映射、relative 千分比与绝对截图像素归一化、USER_ACTIVE 等报错标记 bonk）；社区 CUA（skydive/dsh-skydive/dsh-codex-cua/mcp__cua__*/computer/computer_use/cua_* 与 coordinate/start_coordinate 约定）；ego_* 浏览器引擎（page/cursor 整页滚动稳健归一化到 [0,1]）；严格隐私：typeText/paste 仅输出 charCount，绝不输出明文、attachmentId、图片 base64。 |
| lib/curator.js | 纯函数确定性策展人（FNV-1a 稳定哈希）：curatePainting 统计（距离、点击/拖拽/滚轮/按键/无障碍/碰壁/抢鼠、热区聚簇 hotspots、windowCount、窗口分画布过滤）、标题/评语/徽章/whaleLines/mood/paletteHint、最多 120 条 previewStrokes、DoodleEvent 规范化；curateMosaic 合并多场生成合体大作（分层简化笔触、全局热点与汇总）；toPaintingSummary 严格字段白名单。 |
| lib/routes.js | 4 条精确 GET 路由（health / gallery / painting / mosaic）严格实现总规格 §3 契约；id/engine/limit/window 参数校验与中文 400/404；15 秒内存 TTL 缓存，支持 ?refresh=1 强制刷新；空会话跳过并给出友好 warnings。 |
| test/adapters.test.js | 覆盖官方/社区/ego 三套引擎、配对时长、隐私脱敏红线（断言输出 JSON 不含明文与 attachmentId/base64）、USER_ACTIVE bonk 与 31 method 映射。 |
| test/curator.test.js | 覆盖确定性、统计、热区、预览笔触上限、窗口过滤、混合引擎、摘要白名单与合体大作。 |
| test/host.test.js | 覆盖多帧 zstd 拼接/损坏尾帧容错、sessionQuery 优先与标题快照、无 sessionQuery 磁盘降级、扫描上限与非法 id 防护。 |
| test/http.test.js | 覆盖 405、回环 Host 校验、DNS-Rebinding 拒绝、Peer（aborted/非法 principal）与 requestRejection/admit、响应头与异常兜底。 |
| test/routes.test.js | 覆盖 4 条路由契约、engine/limit/id/window 校验与 400/404、隐私红线、TTL 缓存与 refresh、经 HTTP 适配器访问。 |
| test/packaging.test.js | 断言 0 第三方依赖、无 fs:write、无写盘 API、仅 node:* 与相对导入、0 Agent 工具、manifest 与 files 完整性、index 挂载与防重挂。 |
| scripts/smoke-dsh.mjs | 隔离临时 DSH_HOME 的真实 DSH 0.3 冒烟：临时 profile 初始化 → npm pack → 写入合成多帧 zstd 演示会话 → dsh plugin add → 无头 web 宿主 → 未授权 gallery 401/403 → 授权 health/gallery/painting/mosaic 200 且至少 1 幅真画 → 响应不含打字明文 → POST 405 → 0 Agent 工具声明检查；绝不触碰真实 ~/.dsh。 |

未修改任何白名单外文件（package.json、cordis.patch.yml、client.js、scripts/dev.cjs、scripts/verify.cjs、README.md、~/.dsh 均未触碰）。

## 验证结果

- 运行命令：node scripts/verify.cjs
- 语法检查（node --check）：16 个文件全部通过（含并行完成的 Track B 文件 client.js、scripts/dev.cjs、test/client.test.js）。
- 单元测试（node --test test/*.test.js）：7 个测试文件、41 项测试全部通过（pass 41 / fail 0）。其中 Track A 后端测试 6 个文件、32 项全部通过；Track B 前端测试 9 项同时通过。
- 隔离冒烟脚本 scripts/smoke-dsh.mjs 已实现并通过 node --check 语法检查。本机环境未执行真实 DSH CLI 冒烟（未在本次交付中声称冒烟已通过）；在安装有 DSH 0.3 CLI 的机器上可运行 node scripts/smoke-dsh.mjs 或 npm run smoke 进行实机验证。

## 已知限制

1. 本机若 Node 版本低于内置 zlib.zstdDecompressSync 可用的版本，磁盘降级解压会抛出明确错误；插件会捕获并降级为 warnings，不影响 sessionQuery 路径与宿主启动。
2. 磁盘扫描默认上限：80 个会话、单文件 8 MB、总字节 32 MB、40 个工作区；超出会截断并以中文 warnings 提示，可通过 createHostAdapter options 调整。
3. 合成磁盘会话采用 session/meta 事件的 data.title 作为会话标题；真实宿主优先从 sessionQuery 与 readTitleSnapshots 获取标题。
4. 未连接真实 DSH 0.3 宿主的隔离冒烟尚未在本机执行（见上），仅完成脚本语法检查与单元级全链路验证。
5. 全部接口纯只读 GET，不写盘、不修改配置、不注册 Agent 工具、不读取桌面截图或返回输入明文。
