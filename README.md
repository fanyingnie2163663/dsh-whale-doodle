<p align="center">
  <img src="./icon.svg" alt="肥鱼涂鸦本" width="128" height="128" />
</p>

<h1 align="center">肥鱼涂鸦本（Whale Doodle）</h1>

<p align="center">
  把大肥鱼（AI）操控电脑和浏览器的操作轨迹，变成柔和手绘涂鸦画展、现场作画动画回放、AI 摸鱼锐评与美术馆藏品战报卡。
</p>

---

纯娱乐向 DeepSeek Harness（DSH）插件：不做严肃监控，不做复盘报表，只负责把「AI 今天点了哪里、拖了哪里、滚了哪里」画成一幅幅有纸面质感的蜡笔 / 水彩 / 粉笔 / 炭笔涂鸦。

## 核心亮点（v0.2.1）

- **手绘美术馆画展墙**：暖米画纸点阵质感 + 深海蓝宝石配色（浅色 / 深色双主题自适应），每场会话一张真实迷你 Canvas 缩略画，带和纸胶带、3×3 构图流派、摸鱼评级徽章、游动里程与戳屏次数，点击画框直进画室；顶部支持引擎筛选、刷新与「馆藏特展 · 合体大作」。
- **原创 4 表情 Q 版大肥鱼小画家 + 一键换装**：
  - 内置 4 张原创透明底 PNG 立绘（`happy` 游动微笑 / `busy` 鼓腮专注涂抹 / `caught` 蚊香眼贴创可贴抓包 / `proud` 得意扛笔叉腰），配合呼吸、Q 弹与轻颤微动效。
  - **社区皮肤自动发现（只读不打包）**：自动发现本机已安装的社区大肥鱼插件图片（如 `dsh-whale-widget`），零版权风险、一键切换。
  - **浏览器本地自选上传**：支持 PNG / WebP / GIF，在浏览器内离屏缩放到 `<= 256px` 存入本地存储，绝不上传服务器。
- **柔和手绘笔触引擎**：基于 Catmull-Rom 柔顺曲线 + 干刷蜡笔颗粒，长距离跨屏跳跃自动收成轻盈抬笔虚线（消除激光折线），点击化作有机水彩晕染斑点；提供 4 套画纸与笔触皮肤（**儿童蜡笔画本 / 深夜粉笔板 / 美术馆牛皮纸 / 樱花水彩本**）。
- **5 人设本地模型看图锐评（按需手动触发）**：
  - 内置 5 种摸鱼锐评人设：**工位摸鱼质检员 / 美术馆策展人 / 毒舌美术老师 / 溺爱老母亲 / 嘴硬摸鱼大肥鱼**，支持追加自定义要求（最多 120 字）。
  - 复用 DSH 0.3 原生默认模型与视觉附件能力（无视觉能力自动降级纯文本，绝不报错崩页），结果按作品+人设本地缓存并自动印入战报卡。
- **美术馆藏品战报卡**：纯前端 Canvas 一键导出 `1080×1350` 高清 PNG（双线美术馆装裱框、手绘作品、大肥鱼立绘、AI 锐评铭牌、圆角统计进度条、荣誉徽章与朱红「肥鱼手绘」印章）。

## 安全与隐私（硬约束）

- **0 Agent 工具**：不注册任何 Agent 工具，不引入第三方工具 SDK。
- **0 第三方依赖、0 构建**：后端纯 ESM（Node 20+ 原生 API），前端 `client.js` 为纯 ES2020 `React.createElement` 单文件 IIFE，无 JSX、无外链 CDN。
- **零写盘、绝不改宿主配置**：无 `fs:write` 权限声明，不写 `~/.dsh`，不修改任何会话或宿主配置。
- **零隐私泄露**：绝不读取或暴露桌面截图；打字与粘贴仅统计字符数，绝不保留明文；`POST /api/whale-doodle/critique` **仅在用户手动点击按钮后触发**，仅发送纯涂鸦画布图（不含桌面内容），并受鉴权、同源、`application/json`、600 KiB 限额、并发/冷却限流与 25s 超时保护。
- **宽兼容 DSH 0.3.x / 0.4.x**：`inject = []`，宿主服务按需探测、优雅降级，永不阻断宿主启动；支持 DSH 0.4 会话查询（`SessionRecord` / `SessionLogSnapshot` / 标题观察结果）、新版 CUA 协议（`normalized` / `deltaLinesY` / `moveBy` / `toggleMouse` / 字符串 `arguments` / 嵌套 `tool/result`）与深浅色主题实时同步（`body[data-ds-dark-theme]`）。

## 安装

在 DeepSeek Harness（DSH 0.3+ / 0.4+）中安装：

```bash
dsh plugin add dsh-whale-doodle
```

安装后入口位于 **侧边栏「肥鱼涂鸦」**（`sidebar.panellist` id `whale-doodle` + `main` key `whale-doodle`）。

## 本地预览（无需宿主、零外网）

```bash
node scripts/dev.cjs                  # http://127.0.0.1:7108/（仅监听 127.0.0.1）
node scripts/dev.cjs --emit-preview   # 重新生成 docs/ui-preview.html
```

- 顶栏一键切换：**真实本机画作**（挂载 `lib/` 只读扫描 `~/.dsh/sessions`）/ **趣味演示 Mock**（含 5 人设模拟锐评）/ **空态** / **浅深色** / **真实宿主固定高度容器模拟**。
- 也可直接双击 [docs/ui-preview.html](docs/ui-preview.html) 离线体验（单文件零外网，内嵌 V5 立绘与模拟锐评）。

## HTTP 接口

| 方法与路径 | 说明 |
| --- | --- |
| `GET api/whale-doodle/health` | 健康检查、数据来源与能力探测（`skins` / `critique` / `vision`） |
| `GET api/whale-doodle/gallery?engine=all\|desktop\|browser&limit=60` | 画展墙列表（含 3×3 构图几何、摸鱼评级与预览笔触） |
| `GET api/whale-doodle/painting?id=<sessionId>&window=<windowId\|all>` | 单幅作品详情、窗口分画布与事件序列 |
| `GET api/whale-doodle/mosaic?engine=...&limit=20` | 合体大作分层轨迹 |
| `GET api/whale-doodle/asset?name=whale-<slot>.png` | 内置 4 表情透明 PNG 立绘（严格白名单） |
| `GET api/whale-doodle/skins` | 已发现皮肤列表（内置原创 + 本机只读发现的社区大肥鱼皮肤） |
| `GET api/whale-doodle/skin-asset?id=<skinId>` | 读取已发现社区皮肤图片（软链拒绝 + 魔数校验） |
| `POST api/whale-doodle/critique` | 手动触发的本机模型看图锐评（同源 / JSON / 600 KiB / 限流 / 仅纯画布图） |

## 验证与测试

```bash
npm run verify   # 全量 21 文件语法检查 + 9 组单元测试（75 项）
npm run smoke    # 隔离 $DSH_HOME 真实 DSH 0.3/0.4 端到端冒烟测试
```

## 许可证

MIT © [fanyingnie](https://github.com/fanyingnie2163663/dsh-whale-doodle)
