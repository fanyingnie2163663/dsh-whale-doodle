# 任务单 1 · Track B 交付回执

交付范围（仅白名单文件）：`client.js`、`scripts/dev.cjs`、`test/client.test.js`、`docs/ui-preview.html`、`README.md`、本回执。
未触碰 `package.json`、`cordis.patch.yml`、`lib/`、`scripts/verify.cjs`、`scripts/smoke-dsh.mjs`、`~/.dsh`；未执行 `git commit` / `git push` / `npm publish`。

## 交付摘要

1. **前端 `client.js`**：零构建纯 ES2020 `React.createElement` 单文件 IIFE（无 JSX、无外链 CDN），通过 `window.__ModuleLoader__.load({ id: 'dsh-whale-doodle', factory })` 注册 `sidebar.panellist`（id `whale-doodle`，label「肥鱼涂鸦」）与 `main`（key `whale-doodle`），并暴露 `window.__whaleDoodleTestExports`。
   - 完整全身可动大肥鱼小画家（Canvas 2D 自绘）：蓝渐变躯干、奶白条纹肚皮、摆动尾鳍、双胸鳍（一只执握随主题变色的蜡笔）、歪戴贝雷帽、喷水孔颜料泡泡；7 种动态表情 swimming / poking / dragging / scrolling / typing / bonked / proud（蚊香眼 + 创可贴、得意眨眼 + 彩纸屑等）。
   - 三大视图：幼儿园画展墙（迷你实时 Canvas 缩略图、胶带装饰、心情徽章、引擎筛选、刷新、合体大作入口、空态卖萌 + 一键示例画）、大肥鱼画室现场作画回放（播放/暂停/重画/单步/0.5x-4x/可拖拽进度条/热力晕染·轨迹连线·序号印章·肥鱼开关/4 套画纸笔触主题）、合体大作叠加画。
   - 纯前端 Canvas 导出 1080×1350 高清 PNG「美术馆藏品战报卡」（画框、作品、肥鱼签名、朱红落款印章、编号、标题、策展人评语、数据条、徽章），支持预览弹窗与下载。
   - 只读：全部接口走相对路径 `api/whale-doodle/...` 且仅 `GET`；内置演示画廊兜底；无 localStorage、无写盘。
2. **防坍缩与主题**：根容器 `height: 100%; min-height: 0; overflow-y: auto; box-sizing: border-box`（同时以 inline style 施加），画布区 `aspect-ratio: 16/10` + `min-height` 保底；自适应 `:root[data-theme="dark"]`、`:root.dark`、`prefers-color-scheme: dark`。
3. **`scripts/dev.cjs`**：仅监听 `127.0.0.1:7108`，零外网依赖（内置轻量 React 兼容层，支持 hooks / 事件 / 受控输入 / keyed diff）；优先动态导入 `lib/host.js` + `lib/routes.js` 挂载本机 `~/.dsh/sessions` 真实画作，未就绪或不兼容时无缝降级内置演示画廊；顶栏可切换「真实本机画作 / 趣味演示 Mock / 空态 / 浅深色 / 真实宿主固定高度容器模拟」；`--emit-preview` 生成离线页。
4. **`docs/ui-preview.html`**：由 `node scripts/dev.cjs --emit-preview` 生成的单文件离线预览页（内联 mini-React + `client.js` + 演示数据），零 CDN。
5. **`README.md`**：产品介绍、0 Agent 工具 / 纯只读 / 零隐私泄露亮点、安装、本地预览命令、接口与测试说明。

## 校验结果（如实）

- `node --check client.js`：通过（无输出，退出码 0）。
- `node --check scripts/dev.cjs`：通过（无输出，退出码 0）。
- `node --check test/client.test.js`：通过（无输出，退出码 0）。
- `node --test test/client.test.js`：**9 个用例全部通过（pass 9 / fail 0）**。覆盖：测试导出、零构建约束（无 JSX/无外链/仅 GET/无写盘）、4 套主题、7 种表情映射、坐标安全边界、战报卡文案与空态兜底、防坍缩样式关键字与深浅色、内置演示画廊与纯渲染视图、宿主双槽位注册。
- 预览台冒烟（`node scripts/dev.cjs` 后请求 `http://127.0.0.1:7108`）：SMOKE index=200 client=200 mosaic=200 galleryBytes=17942。
- 组合命令 `node --check client.js scripts/dev.cjs test/client.test.js`：COMBINED_CHECK_OUT=

## 已知限制与后续

- 当前仓库尚无 `lib/`（Track A 未交付），`dev.cjs` 的真实后端挂载走的是防御式探测（按 `createHost` / `createRoutes` 等常见导出形态尝试），因此本机实测时自动降级为内置演示画廊；Track A 落地后需按其真实导出名对齐一次适配器（仅改 `scripts/dev.cjs`，不影响 `client.js`）。
- 浏览器端未做自动化 UI 截图回归（本机无浏览器自动化环境），视图正确性依靠纯渲染单测 + 预览台冒烟（HTTP 200）验证；建议人工打开 `docs/ui-preview.html` 或预览台做一次目视验收。
- 画室「多窗口画布切换」目前由后端 `window=all` 聚合提供，UI 未做逐窗口切换胶囊；事件序列按 600 条上限截断绘制以保证流畅。
