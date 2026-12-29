// 肥鱼涂鸦本 · 前端单测（node --test）
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SRC = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8')

function loadInto(win) {
  const sandbox = { window: win, console, Promise, Math, Object, Number, String, Array, Date, JSON, Set, Map, Error, RegExp }
  if (win && win.localStorage !== undefined) sandbox.localStorage = win.localStorage
  sandbox.globalThis = sandbox
  vm.createContext(sandbox)
  vm.runInContext(SRC, sandbox, { filename: 'client.js' })
  return win
}

const E = loadInto({}).__whaleDoodleTestExports
const stubReact = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
  useState: (v) => [typeof v === 'function' ? v() : v, () => {}],
  useEffect: () => {},
  useLayoutEffect: () => {},
  useRef: (v) => ({ current: v }),
  useMemo: (fn) => fn(),
  useCallback: (fn) => fn
}

function flatten(vnode, out = []) {
  if (!vnode || typeof vnode !== 'object') return out
  if (Array.isArray(vnode)) { for (const c of vnode) flatten(c, out); return out }
  out.push(vnode)
  for (const c of vnode.children || []) flatten(c, out)
  return out
}

function collectStrings(vnode, out = []) {
  if (typeof vnode === 'string' || typeof vnode === 'number') { out.push(String(vnode)); return out }
  if (Array.isArray(vnode)) { for (const c of vnode) collectStrings(c, out); return out }
  if (vnode && typeof vnode === 'object' && vnode.children) collectStrings(vnode.children, out)
  return out
}

/** 把 vm 跨 realm 的 JSON 结构转成宿主对象，便于 deepEqual。 */
function plain(value) {
  return JSON.parse(JSON.stringify(value))
}

/** 把注释与字符串内容替换为空格（保持索引与换行不变），用于只校验可执行代码中的标识符引用。 */
function codeOnly(source) {
  const out = []
  let state = 'code'
  for (let i = 0; i < source.length; i++) {
    const ch = source[i]
    const next = source[i + 1]
    if (state === 'code') {
      if (ch === '/' && next === '/') { out.push('  '); i += 1; state = 'line'; continue }
      if (ch === '/' && next === '*') { out.push('  '); i += 1; state = 'block'; continue }
      if (ch === "'" || ch === '"' || ch === '`') { out.push(' '); state = ch; continue }
      out.push(ch)
    } else if (state === 'line') {
      if (ch === '\n') { out.push('\n'); state = 'code' } else out.push(' ')
    } else if (state === 'block') {
      if (ch === '*' && next === '/') { out.push('  '); i += 1; state = 'code'; continue }
      out.push(ch === '\n' ? '\n' : ' ')
    } else {
      if (ch === '\\') {
        out.push(' ')
        if (i + 1 < source.length) { out.push(source[i + 1] === '\n' ? '\n' : ' '); i += 1 }
        continue
      }
      if (ch === state) { out.push(' '); state = 'code'; continue }
      out.push(ch === '\n' ? '\n' : ' ')
    }
  }
  return out.join('')
}

function assertDefaultSkinState(state, label) {
  assert.ok(state && typeof state === 'object', label + '：应返回皮肤状态对象')
  assert.equal(state.version, 2, label + '：应回退到 version 2')
  assert.equal(state.skinId, 'builtin-whale-painter', label + '：应回退默认皮肤 builtin-whale-painter')
  assert.equal(state.custom, null, label + '：自定义皮肤应清空为 null')
}

test('client.js 在 Node 下可加载并导出测试对象', () => {
  assert.ok(E, '必须导出 __whaleDoodleTestExports')
  assert.equal(E.version, '0.2.1')
  assert.equal(E.PANEL_ID, 'whale-doodle')
  assert.equal(E.SLOT_PANEL_LIST, 'sidebar.panellist')
  assert.equal(E.SLOT_MAIN, 'main')
  assert.equal(E.API_BASE, 'api/whale-doodle/')
})

test('v0.2 导出契约清单齐全', () => {
  const fnNames = [
    'clamp01', 'safeNorm', 'fmtInt', 'fmtDuration', 'apiUrl', 'hashStr', 'moodForEvent', 'normalizeStrokes',
    'pickLine', 'battleCardModel', 'emptyStateModel', 'demoGallery', 'createViews', 'createPanelPlugin',
    'drawWhale', 'drawStrokes', 'drawBattleCard', 'drawStage',
    'brushProfile', 'normDist', 'classifySegment', 'catmullRom', 'catmullRomPoints', 'paceOf', 'liftOffAlpha',
    'drawHandPath', 'drawLiftOff', 'drawBlot', 'drawPaper',
    'spriteSlotForMood', 'spriteMotion', 'preloadSprite', 'spriteFor', 'drawSprite',
    'personaOf', 'critiqueKey', 'critiqueModeLabel',
    'safeGetItem', 'safeSetItem', 'safeRemoveItem',
    'parseSkinState', 'loadSkinState', 'saveSkinState', 'resolveSkinId', 'resolveActiveSkin', 'builtinSkin',
    'parseCritiqueCache', 'trimCritiqueCache', 'loadCritiqueCache', 'saveCritiqueCache',
    'fitWithin', 'exportDoodleDataUrl', 'readImageFileToDataUrl', 'postCritique', 'readIsDark'
  ]
  const valueNames = [
    'version', 'PANEL_ID', 'SLOT_PANEL_LIST', 'SLOT_MAIN', 'API_BASE', 'THEMES', 'THEME_ORDER',
    'MOODS', 'MOOD_KEYS', 'STYLE_GUARD', 'STYLE_TEXT', 'ROOT_STYLE',
    'LONG_JUMP', 'BRUSH_PROFILE', 'SPRITE_SLOTS', 'MOOD_SLOT',
    'PERSONA_ORDER', 'PERSONAS',
    'SKIN_STORE_KEY', 'CRITIQUE_STORE_KEY', 'CRITIQUE_CACHE_MAX', 'DEFAULT_SKIN_ID'
  ]
  const missing = []
  for (const name of fnNames) if (typeof E[name] !== 'function') missing.push(name + '(function)')
  for (const name of valueNames) if (E[name] === undefined || E[name] === null) missing.push(name)
  assert.deepEqual(missing, [], '缺少 v0.2 导出：' + missing.join(', '))
})

test('安全红线：无 JSX / 无外链 / 唯一 POST 仅用于 critique / localStorage 仅限安全封装块', () => {
  assert.ok(!/<[a-z]+[ >]/i.test(SRC), '不得出现 JSX 标签')
  assert.ok(!/https?:\/\//.test(SRC), '不得引用外链 CDN')
  assert.ok(!/writeFile|document\.cookie/.test(SRC), '不得写盘或触碰 document.cookie')

  const methods = [...SRC.matchAll(/\bmethod\s*:\s*['"]([A-Za-z]+)['"]/g)].map((m) => m[1].toUpperCase())
  assert.ok(methods.includes('GET'), '至少应保留 GET 请求')
  for (const m of methods) assert.ok(m === 'GET' || m === 'POST', '出现非法请求方法：' + m)
  const posts = [...SRC.matchAll(/method\s*:\s*['"]POST['"]/g)]
  assert.equal(posts.length, 1, "method: 'POST' 在源码中只允许出现一次")
  const postIdx = posts[0].index
  const postContext = SRC.slice(Math.max(0, postIdx - 320), postIdx + 320)
  assert.ok(postContext.includes('critique'), "唯一的 POST 请求上下文必须关联 critique 锐评路由")
  assert.equal(methods.filter((m) => m === 'POST').length, 1, '只允许唯一的 POST')

  const safeStart = SRC.indexOf('function safeGetItem')
  const safeEnd = SRC.indexOf('function parseSkinState')
  assert.ok(safeStart >= 0, '缺少 function safeGetItem 安全封装')
  assert.ok(safeEnd > safeStart, 'function safeGetItem 与 function parseSkinState 应构成安全封装区间')
  // 注释说明与界面文案里提到 localStorage 不算真实访问；仅校验可执行代码中的引用。
  const executableCode = codeOnly(SRC)
  const token = /localStorage/g
  let m
  let count = 0
  while ((m = token.exec(executableCode))) {
    count += 1
    assert.ok(m.index > safeStart && m.index < safeEnd, 'localStorage 访问越出安全封装块（索引 ' + m.index + '）')
  }
  assert.ok(count > 0, '应存在受控的 localStorage 访问')
})

test('4 套画纸/笔触主题齐备且 brush 互不相同（abyss 为深夜粉笔板）', () => {
  assert.equal(E.THEME_ORDER.join(','), 'crayon,abyss,gallery,sakura')
  const brushes = new Set()
  for (const id of E.THEME_ORDER) {
    const t = E.THEMES[id]
    assert.ok(t, '缺少主题 ' + id)
    assert.equal(t.id, id)
    assert.ok(t.label && t.paper && t.darkPaper && t.accent)
    assert.ok(Array.isArray(t.palette) && t.palette.length >= 4)
    assert.ok(t.brush, '主题 ' + id + ' 缺少 brush')
    brushes.add(t.brush)
  }
  assert.equal(brushes.size, 4, '4 套主题笔触应各不相同')
  assert.equal(E.THEMES.abyss.label, '深夜粉笔板')
  assert.equal(E.THEMES.abyss.brush, 'chalk')

  assert.ok(E.BRUSH_PROFILE && typeof E.BRUSH_PROFILE === 'object', '缺少 BRUSH_PROFILE')
  for (const b of ['crayon', 'chalk', 'charcoal', 'watercolor']) {
    assert.ok(E.BRUSH_PROFILE[b], 'BRUSH_PROFILE 缺少 ' + b)
  }
  for (const id of E.THEME_ORDER) {
    const prof = E.brushProfile(E.THEMES[id])
    assert.ok(prof && typeof prof === 'object', 'brushProfile(' + id + ') 应返回笔触档案对象')
  }
})

test('7 种大肥鱼表情映射', () => {
  assert.equal(E.MOOD_KEYS.length, 7)
  for (const k of ['swimming', 'poking', 'dragging', 'scrolling', 'typing', 'bonked', 'proud']) {
    assert.ok(E.MOODS[k], '缺少表情 ' + k)
    assert.ok(E.MOODS[k].label && E.MOODS[k].emoji && E.MOODS[k].lines.length > 0)
  }
  assert.equal(E.moodForEvent(null), 'swimming')
  assert.equal(E.moodForEvent({ kind: 'click' }), 'poking')
  assert.equal(E.moodForEvent({ kind: 'drag' }), 'dragging')
  assert.equal(E.moodForEvent({ kind: 'scroll' }), 'scrolling')
  assert.equal(E.moodForEvent({ kind: 'typeText' }), 'typing')
  assert.equal(E.moodForEvent({ kind: 'click', isError: true }), 'bonked')
  assert.equal(E.moodForEvent({ kind: 'click', errorCode: 'USER_ACTIVE' }), 'bonked')
  assert.equal(E.moodForEvent({ whaleMood: 'proud' }), 'proud')
  assert.equal(E.moodForEvent({ kind: 'mouseMove' }), 'swimming')
})

test('坐标绘制安全边界与 apiUrl', () => {
  assert.equal(E.clamp01(-3), 0)
  assert.equal(E.clamp01(7), 1)
  assert.equal(E.clamp01('abc'), 0)
  assert.equal(E.safeNorm(500, 1000), 0.5)
  assert.equal(E.safeNorm(5000, 1000), 1)
  assert.equal(E.safeNorm(10, 0, 0.25), 0.25)
  const s = E.normalizeStrokes([{ nx: 9, ny: -4, toNx: -1, toNy: 2 }, { nx: 'x', ny: null }], 10)
  assert.equal(s.length, 2)
  for (const st of s) {
    assert.ok(st.nx >= 0 && st.nx <= 1 && st.ny >= 0 && st.ny <= 1)
    if (st.toNx != null) assert.ok(st.toNx >= 0 && st.toNx <= 1 && st.toNy >= 0 && st.toNy <= 1)
  }
  assert.equal(E.normalizeStrokes(new Array(50).fill({ nx: 0.5, ny: 0.5 }), 12).length, 12)
  assert.equal(E.normalizeStrokes(null).length, 0)
  assert.equal(E.apiUrl('gallery', { engine: 'all', limit: 60 }), 'api/whale-doodle/gallery?engine=all&limit=60')
})

test('长跳/近描手绘路径：classifySegment / normDist / Catmull-Rom / paceOf / liftOffAlpha', () => {
  assert.equal(E.LONG_JUMP, 0.24)
  for (const fn of ['drawHandPath', 'drawLiftOff', 'drawBlot', 'drawPaper']) {
    assert.equal(typeof E[fn], 'function', fn + ' 应为可导出绘制函数')
  }

  const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, msg || (a + ' 应约等于 ' + b))
  near(E.normDist(0, 0, 0.3, 0.4), 0.5, '3-4-5 归一化距离应为 0.5')
  near(E.normDist(0.5, 0.5, 0.5, 0.5), 0, '同点距离应为 0')
  near(E.normDist(0, 0, 1, 0), 1, '横向单位距离应为 1')
  near(E.normDist(0.1, 0.2, 0.4, 0.6), 0.5, '斜向归一化距离应为 0.5')

  const P = (x, y) => ({ nx: x, ny: y })
  assert.equal(E.classifySegment(null, { kind: 'click', nx: 0.5, ny: 0.5 }), 'stamp', '无 to 的 click 应走戳印')
  assert.equal(E.classifySegment(P(0, 0), { kind: 'click', nx: 0.9, ny: 0.9 }), 'stamp', '无 to 的 click 即使离 prev 很远也应走戳印')
  assert.equal(E.classifySegment(P(0, 0), { kind: 'drag', nx: 0.9, ny: 0.9 }), 'drag', 'drag 永远走拖拽')
  assert.equal(E.classifySegment(P(0, 0), { kind: 'drag', nx: 0, ny: 0, toNx: 0.9, toNy: 0.9 }), 'drag', 'drag 即使带长距离 to 也不得变 longjump')
  assert.equal(E.classifySegment(null, { kind: 'move', nx: 0.9, ny: 0.9 }), 'near', 'prev 为 null 时应走 near')
  assert.equal(E.classifySegment(P(0.2, 0.2), { kind: 'move', nx: 0.25, ny: 0.25 }), 'near')
  assert.equal(E.classifySegment(P(0, 0), { kind: 'move', nx: 0.24, ny: 0 }), 'near', '恰好 0.24 不算长跳')
  assert.equal(E.classifySegment(P(0, 0), { kind: 'move', nx: 0.25, ny: 0 }), 'longjump')
  assert.equal(E.classifySegment(P(0.1, 0.1), { kind: 'move', nx: 0.9, ny: 0.9 }), 'longjump')
  assert.equal(E.classifySegment(P(0.9, 0.9), { kind: 'move', nx: 0.1, ny: 0.1, toNx: 0.15, toNy: 0.1 }), 'near', '带 to 时按该段距离判断（近）')
  assert.equal(E.classifySegment(P(0.1, 0.1), { kind: 'move', nx: 0.1, ny: 0.1, toNx: 0.7, toNy: 0.1 }), 'longjump', '带 to 时按该段距离判断（远）')
  assert.equal(E.classifySegment(P(0.1, 0.1), { kind: 'click', nx: 0.1, ny: 0.1, toNx: 0.9, toNy: 0.1 }), 'longjump', 'click 若带 to 则按段距离判断')

  const p0 = { x: 0, y: 0 }
  const p1 = { x: 1, y: 0 }
  const p2 = { x: 2, y: 0 }
  const p3 = { x: 3, y: 0 }
  const c0 = E.catmullRom(0, 1, 2, 3, 0)
  const c1 = E.catmullRom(0, 1, 2, 3, 1)
  const cm = E.catmullRom(0, 1, 2, 3, 0.5)
  near(c0, 1, 't=0 应落在 p1')
  near(c1, 2, 't=1 应落在 p2')
  assert.ok(cm > 1 && cm < 2, 't=0.5 应位于 p1 与 p2 之间')

  const pts = Array.from(E.catmullRomPoints(p0, p1, p2, p3, 6))
  assert.equal(pts.length, 7, 'catmullRomPoints 应返回 steps+1 个点')
  assert.equal(pts[0].x, p1.x, '起点应精确等于 b.x')
  assert.equal(pts[0].y, p1.y, '起点应精确等于 b.y')
  const last = pts[pts.length - 1]
  assert.equal(last.x, p2.x, '终点应精确等于 c.x')
  assert.equal(last.y, p2.y, '终点应精确等于 c.y')
  for (let i = 1; i < pts.length; i++) {
    assert.ok(pts[i].x >= pts[i - 1].x - 1e-12, '采样点应沿参数单调推进')
  }

  assert.equal(E.paceOf(0), 0)
  assert.equal(E.paceOf(-1), 0)
  assert.equal(E.paceOf(5), 1)
  near(E.paceOf(0.12), 0.5, 'paceOf(0.12) 应为 0.5')
  near(E.paceOf(0.24), 1, 'paceOf(0.24) 应为 1')

  for (let i = 0; i < 80; i++) {
    const a = E.liftOffAlpha(i)
    assert.equal(typeof a, 'number', 'liftOffAlpha 应返回数字')
    assert.ok(Number.isFinite(a), 'liftOffAlpha 不应为 NaN/Infinity')
    assert.ok(a >= 0.20 - 1e-9 && a <= 0.26 + 1e-9, 'liftOffAlpha(' + i + ')=' + a + ' 应落在 [0.20, 0.26]')
  }
})

test('4 表情立绘槽位映射与动画参数', () => {
  assert.deepEqual(Array.from(E.SPRITE_SLOTS), ['happy', 'busy', 'caught', 'proud'])
  assert.ok(E.MOOD_SLOT && typeof E.MOOD_SLOT === 'object', '缺少 MOOD_SLOT 映射表')
  const expected = {
    swimming: 'happy', poking: 'busy', dragging: 'busy',
    scrolling: 'happy', typing: 'happy', bonked: 'caught', proud: 'proud'
  }
  for (const [mood, slot] of Object.entries(expected)) {
    assert.equal(E.spriteSlotForMood(mood), slot, mood + ' 应映射到 ' + slot)
  }
  assert.equal(E.spriteSlotForMood('unknown-mood'), 'happy', '未知 mood 应兜底 happy')
  assert.equal(E.spriteSlotForMood(''), 'happy')
  assert.equal(E.spriteSlotForMood(null), 'happy')

  for (const slot of Array.from(E.SPRITE_SLOTS)) {
    const motion = E.spriteMotion(slot, 0.37)
    assert.ok(motion && typeof motion === 'object', slot + ' spriteMotion 应返回对象')
    for (const key of ['bob', 'tilt', 'sx', 'sy', 'shake']) {
      assert.equal(typeof motion[key], 'number', slot + '.' + key + ' 应为数字')
      assert.ok(Number.isFinite(motion[key]), slot + '.' + key + ' 应为有限数值')
    }
  }
  const shakes = [0.13, 0.37, 0.61, 0.89].map((t) => E.spriteMotion('caught', t).shake)
  assert.ok(shakes.some((v) => v !== 0), 'caught 槽位应带被抓包抖动 shake')

  for (const fn of ['preloadSprite', 'spriteFor', 'drawSprite']) {
    assert.equal(typeof E[fn], 'function', fn + ' 应为可导出函数')
  }
  const skin = E.builtinSkin()
  assert.ok(skin && skin.sprites, 'builtinSkin 应返回带 sprites 的皮肤')
  for (const slot of Array.from(E.SPRITE_SLOTS)) {
    assert.ok(typeof skin.sprites[slot] === 'string' && skin.sprites[slot].length > 0, '内置皮肤缺少 ' + slot + ' 立绘地址')
  }
  assert.doesNotThrow(() => E.preloadSprite(skin.sprites.happy), 'preloadSprite 不应抛错')
  assert.doesNotThrow(() => E.spriteFor(skin, 'happy'), '无 Image 的 Node 环境 spriteFor 应安全降级')
})

test('5 人设定义、兜底与锐评缓存键', () => {
  const order = Array.from(E.PERSONA_ORDER)
  assert.deepEqual(order, ['slacker', 'curator', 'teacher', 'mom', 'whale'])
  const expectedLabels = ['工位摸鱼质检员', '美术馆策展人', '毒舌美术老师', '溺爱老母亲', '嘴硬摸鱼大肥鱼']
  const list = Array.isArray(E.PERSONAS) ? Array.from(E.PERSONAS) : order.map((id) => E.PERSONAS && E.PERSONAS[id])
  assert.equal(list.length, 5, 'PERSONAS 应包含 5 个人设')
  for (let i = 0; i < order.length; i++) {
    const p = list[i]
    assert.ok(p, '缺少人设 ' + order[i])
    assert.equal(p.id, order[i])
    assert.equal(p.label, expectedLabels[i])
    assert.ok(p.short, p.id + ' 缺少 short')
    assert.ok(p.emoji, p.id + ' 缺少 emoji')
  }
  const idOf = (x) => (x && typeof x === 'object' ? x.id : x)
  assert.equal(idOf(E.personaOf('teacher')), 'teacher')
  assert.equal(idOf(E.personaOf('mom')), 'mom')
  assert.equal(idOf(E.personaOf('not-a-persona')), 'slacker', '非法人设应兜底 slacker')
  assert.equal(idOf(E.personaOf(undefined)), 'slacker')
  assert.equal(E.critiqueKey('p-1', 'teacher'), 'p-1:teacher')
  assert.ok(String(E.critiqueModeLabel('vision')).includes('看图模式'))
  assert.ok(String(E.critiqueModeLabel('preview-mock')).includes('预览台模拟'))
  assert.ok(String(E.critiqueModeLabel('text-fallback')).includes('纯文本降级'))
  assert.ok(String(E.critiqueModeLabel('')).includes('纯文本降级'))
})

test('跨版本存储：脏 JSON / 旧版本 / 无效皮肤 ID 安全回退、锐评缓存裁剪与等比缩放', () => {
  assert.equal(E.SKIN_STORE_KEY, 'wd_skin_v2')
  assert.equal(E.CRITIQUE_STORE_KEY, 'wd_critique_cache_v2')
  assert.equal(E.CRITIQUE_CACHE_MAX, 60)
  assert.equal(E.DEFAULT_SKIN_ID, 'builtin-whale-painter')

  const dirtyCases = [
    ['旧版本 v1', '{"version":1,"skinId":"x"}'],
    ['脏 JSON', 'not json'],
    ['null', null],
    ['custom-local 缺 custom', '{"version":2,"skinId":"custom-local"}'],
    ['custom-local 空 custom', '{"version":2,"skinId":"custom-local","custom":{}}'],
    ['空字符串', '']
  ]
  for (const [label, raw] of dirtyCases) {
    let state
    assert.doesNotThrow(() => { state = E.parseSkinState(raw) }, label + ' 不应抛错')
    assertDefaultSkinState(state, label)
  }

  const validCommunity = E.parseSkinState(JSON.stringify({ version: 2, skinId: 'community:pkg:a.png' }))
  assert.equal(validCommunity.version, 2)
  assert.equal(validCommunity.skinId, 'community:pkg:a.png')
  assert.ok(validCommunity.custom == null, '未上传本地皮肤时 custom 应为空')

  const dataUrl = 'data:image/png;base64,AAAA'
  const validLocal = E.parseSkinState(JSON.stringify({ version: 2, skinId: 'custom-local', custom: { dataUrl } }))
  assert.equal(validLocal.skinId, 'custom-local')
  assert.equal(validLocal.custom.dataUrl, dataUrl)

  assert.equal(E.resolveSkinId({ skinId: 'community:gone:x' }, [{ id: 'builtin-whale-painter' }]), 'builtin-whale-painter', '已失效社区皮肤应回退默认')
  assert.equal(E.resolveSkinId({ skinId: 'custom-local', custom: null }, []), 'builtin-whale-painter', '无效本地上传应回退默认')
  assert.equal(E.resolveSkinId({ skinId: 'builtin-whale-painter' }, []), 'builtin-whale-painter')
  const skins = [{ id: 'builtin-whale-painter' }, { id: 'community:pkg:a.png' }]
  assert.equal(E.resolveSkinId({ skinId: 'community:pkg:a.png' }, skins), 'community:pkg:a.png')
  assert.equal(E.resolveSkinId({ skinId: 'custom-local', custom: { dataUrl } }, []), 'custom-local', '有效本地上传应保留 custom-local')

  const builtinActive = E.resolveActiveSkin([], { version: 2, skinId: 'builtin-whale-painter', custom: null })
  assert.ok(builtinActive && typeof builtinActive === 'object', '空皮肤列表应返回内置皮肤对象')
  assert.equal(builtinActive.id, 'builtin-whale-painter')
  assert.equal(builtinActive.source, 'builtin')
  assert.ok(builtinActive.name)
  for (const slot of Array.from(E.SPRITE_SLOTS)) {
    assert.ok(builtinActive.sprites && builtinActive.sprites[slot], '内置皮肤缺少 ' + slot + ' 立绘')
  }
  const customActive = E.resolveActiveSkin([], { version: 2, skinId: 'custom-local', custom: { dataUrl } })
  assert.ok(customActive, '有效本地皮肤应返回活动皮肤对象')
  assert.equal(customActive.id, 'custom-local')
  for (const slot of Array.from(E.SPRITE_SLOTS)) {
    assert.equal(customActive.sprites[slot], dataUrl, '本地上传皮肤 4 个立绘槽位都应指向 custom.dataUrl')
  }
  const builtin = E.builtinSkin()
  assert.ok(builtin && builtin.id === E.DEFAULT_SKIN_ID && builtin.sprites && builtin.sprites.happy)

  assert.deepEqual(plain(E.parseCritiqueCache('{bad')), {})
  assert.deepEqual(plain(E.parseCritiqueCache('{"version":1,"entries":{}}')), {})
  assert.deepEqual(plain(E.parseCritiqueCache(null)), {})
  const cache = E.parseCritiqueCache(JSON.stringify({
    version: 2,
    entries: {
      'p1:teacher': { text: '这构图，摸鱼含量极高。', savedAt: 10 },
      'p2:mom': { text: '', savedAt: 20 },
      'p3:whale': { text: 123, savedAt: 30 },
      'p4:slacker': { savedAt: 40 },
      'p5:curator': null
    }
  }))
  assert.equal(cache['p1:teacher'].text, '这构图，摸鱼含量极高。')
  assert.ok(!cache['p2:mom'], '空 text 条目应被丢弃')
  assert.ok(!cache['p3:whale'], '非字符串 text 条目应被丢弃')
  assert.ok(!cache['p4:slacker'], '缺 text 条目应被丢弃')
  assert.ok(!cache['p5:curator'], 'null 条目应被丢弃')

  const many = {}
  for (let i = 0; i < 80; i++) many['p' + i + ':slacker'] = { text: '锐评 ' + i, savedAt: i }
  const trimmed = E.trimCritiqueCache(many)
  const vals = Array.isArray(trimmed) ? Array.from(trimmed) : Object.values(trimmed)
  assert.equal(vals.length, 60, '80 条缓存应裁剪为 60 条')
  assert.ok(vals.every((v) => v && v.savedAt >= 20), '应按 savedAt 升序淘汰最旧 20 条')
  assert.ok(vals.some((v) => v.savedAt === 79), '最新一条应保留')
  assert.ok(!vals.some((v) => v.savedAt === 0), '最旧一条应被淘汰')

  const big = E.fitWithin(1000, 500, 256)
  assert.equal(big.width, 256)
  assert.equal(big.height, 128)
  const small = E.fitWithin(100, 50, 256)
  assert.equal(small.width, 100, '小图不应被放大')
  assert.equal(small.height, 50, '小图不应被放大')
  const tall = E.fitWithin(300, 600, 256)
  assert.equal(tall.width, 128)
  assert.equal(tall.height, 256)

  assert.equal(E.exportDoodleDataUrl([], 'crayon'), '', '无 document 时导出应安全返回空串')
  assert.equal(E.exportDoodleDataUrl([{ nx: 0.5, ny: 0.5, kind: 'click' }], 'abyss'), '', '无 document 时导出应安全返回空串')
})

test('localStorage 抛错时安全封装与读写入口不抛错', () => {
  const nasty = {
    getItem() { throw new Error('storage denied') },
    setItem() { throw new Error('storage denied') },
    removeItem() { throw new Error('storage denied') }
  }
  const win = { localStorage: nasty }
  loadInto(win)
  const E2 = win.__whaleDoodleTestExports
  assert.ok(E2, '抛错 localStorage 环境下客户端仍应可加载')
  assert.equal(E2.safeGetItem(E2.SKIN_STORE_KEY), null)
  assert.equal(E2.safeSetItem(E2.SKIN_STORE_KEY, 'x'), false)
  assert.doesNotThrow(() => E2.safeRemoveItem(E2.SKIN_STORE_KEY))

  let loadedSkin
  assert.doesNotThrow(() => { loadedSkin = E2.loadSkinState() })
  assertDefaultSkinState(loadedSkin, 'loadSkinState 遇抛错存储')
  let loadedCache
  assert.doesNotThrow(() => { loadedCache = E2.loadCritiqueCache() })
  assert.deepEqual(plain(loadedCache), {})

  assert.doesNotThrow(() => E2.saveSkinState({ version: 2, skinId: 'builtin-whale-painter', custom: null }))
  assert.doesNotThrow(() => E2.saveCritiqueCache({}))
  assert.ok(win.__whaleDoodleTestExports, '验证结束后窗口导出仍存在')

  // 正常内存版 localStorage 下可闭环读写（不触碰真实浏览器存储）
  const mem = new Map()
  const good = {
    getItem(k) { return mem.has(String(k)) ? mem.get(String(k)) : null },
    setItem(k, v) { mem.set(String(k), String(v)) },
    removeItem(k) { mem.delete(String(k)) }
  }
  const win2 = { localStorage: good }
  loadInto(win2)
  const E3 = win2.__whaleDoodleTestExports
  E3.safeSetItem('probe', 'ok')
  assert.equal(E3.safeGetItem('probe'), 'ok')
  E3.safeRemoveItem('probe')
  assert.equal(E3.safeGetItem('probe'), null)

  const dataUrl = 'data:image/png;base64,AAAA'
  E3.saveSkinState({ version: 2, skinId: 'custom-local', custom: { dataUrl } })
  const roundSkin = E3.loadSkinState()
  assert.equal(roundSkin.skinId, 'custom-local')
  assert.equal(roundSkin.custom.dataUrl, dataUrl)
  E3.saveCritiqueCache({ 'p1:teacher': { text: '这构图，摸鱼含量极高。', savedAt: 5 } })
  const roundCache = E3.loadCritiqueCache()
  assert.equal(roundCache['p1:teacher'].text, '这构图，摸鱼含量极高。')
})

test('战报卡印入 AI 锐评与离线兜底', () => {
  const p = {
    id: 's1', title: '《戳戳》', engineLabel: '桌面 CUA', durationMs: 65000,
    stats: { distancePx: 12345, clicks: 30, bonks: 2 }, badges: [{ label: '连戳大师' }]
  }
  const m = E.battleCardModel(p)
  assert.match(m.no, /^No\.\d{4}$/)
  assert.equal(m.title, '《戳戳》')
  assert.equal(m.stats.length, 3)
  assert.equal(m.stats[0].value, '12,345 px')
  for (const st of m.stats) assert.ok(st.pct >= 0 && st.pct <= 1)
  assert.equal(m.seal, '肥鱼手绘')
  assert.ok(m.footer.includes('纯只读'))
  assert.equal(m.aiPersona, '', '未传 AI 锐评时 aiPersona 应为空串')
  assert.ok(typeof m.critique === 'string' && m.critique.length > 0, '未传 AI 时应使用离线文案')

  const offline = E.battleCardModel(Object.assign({}, p, { critique: '离线锐评：笔触坚定。' }))
  assert.equal(offline.critique, '离线锐评：笔触坚定。')
  assert.equal(offline.aiPersona, '')

  const ai = E.battleCardModel(p, { text: '这构图，摸鱼含量极高。', persona: 'teacher', slackingRank: '带薪逛街' })
  assert.equal(ai.critique, '这构图，摸鱼含量极高。')
  assert.equal(ai.aiPersona, 'teacher')
  assert.equal(ai.aiPersonaLabel, '毒舌美术老师')
  assert.equal(ai.aiRank, '带薪逛街')
  assert.equal(ai.title, '《戳戳》')

  const blank = E.battleCardModel(null)
  assert.equal(blank.title, '无题涂鸦')
  assert.equal(blank.badges.length, 0)
  assert.equal(blank.aiPersona, '')

  assert.equal(E.emptyStateModel('').cta, '看内置趣味示例画')
  assert.ok(E.emptyStateModel('offline').title.includes('信号不好'))
  assert.equal(E.pickLine([], 3), '本鱼今天也在认真涂鸦。')
  assert.equal(E.pickLine(['a', 'b'], 3), 'b')
})

test('防坍缩样式关键字（.wd-stage）与深浅色主题', () => {
  for (const kw of ['height:100%', 'min-height:0', 'overflow-y:auto', 'box-sizing:border-box', 'aspect-ratio', 'min-height:260px']) {
    assert.ok(E.STYLE_TEXT.includes(kw), '样式缺少 ' + kw)
  }
  assert.ok(E.STYLE_TEXT.includes('data-theme="dark"'))
  assert.ok(E.STYLE_TEXT.includes(':root.dark'))
  assert.ok(E.STYLE_TEXT.includes('prefers-color-scheme:dark'))
  assert.equal(E.ROOT_STYLE.height, '100%')
  assert.equal(E.ROOT_STYLE.minHeight, 0)
  assert.equal(E.ROOT_STYLE.overflowY, 'auto')
  assert.equal(E.ROOT_STYLE.boxSizing, 'border-box')

  const stageCss = [...E.STYLE_TEXT.matchAll(/\.wd-stage\s*\{([^}]*)\}/g)].map((m) => m[1]).join(';')
  assert.ok(stageCss.length > 0, '样式应包含 .wd-stage 规则')
  assert.match(stageCss, /aspect-ratio\s*:\s*16\s*\/\s*10/, '.wd-stage 应固定 16/10 画幅')
  assert.match(stageCss, /min-height\s*:\s*260px/, '.wd-stage 应保底 260px 防坍缩')
  assert.match(stageCss, /max-height\s*:\s*520px/, '.wd-stage 应限制最高 520px')
  assert.match(stageCss, /flex\s*:\s*0\s+0\s+auto/, '.wd-stage 不应被 flex 压扁')
})

test('内置演示画廊几何信息与纯渲染视图', () => {
  const demo = E.demoGallery()
  assert.ok(demo.paintings.length >= 3)
  const geoLabels = []
  for (const p of demo.paintings) {
    assert.ok(E.MOODS[p.mood])
    assert.ok(p.previewStrokes.length > 0 && p.previewStrokes.length <= 120)
    assert.ok(p.whaleLines.length > 0)
    assert.ok(p.geometry && typeof p.geometry.patternLabel === 'string' && p.geometry.patternLabel.length > 0, 'demo 画作缺少 geometry.patternLabel')
    assert.ok(typeof p.geometry.slackingRank === 'string' && p.geometry.slackingRank.length > 0, 'demo 画作缺少 geometry.slackingRank')
    geoLabels.push(p.geometry.patternLabel, p.geometry.slackingRank)
  }

  const views = E.createViews(stubReact)
  let galleryVnode
  assert.doesNotThrow(() => {
    galleryVnode = views.renderGallery({
      gallery: demo, onOpen() {}, onMosaic() {}, onExport() {}, onDemo() {},
      onSkin() {}, onCritique() {}
    })
  })
  const full = flatten(galleryVnode)
  assert.ok(full.some((v) => v.props && v.props.className === 'wd-thumb'))
  assert.ok(full.some((v) => v.props && v.props.className === 'wd-card wd-mosaic'))
  const texts = collectStrings(galleryVnode)
  const hasGeoText = texts.some((t) => geoLabels.some((g) => g && t.includes(g)))
  const hasGeoNode = full.some((v) => v.props && String(v.props.className || '').includes('wd-geo'))
  assert.ok(hasGeoText || hasGeoNode, '画廊卡片应展示 geometry 构图/摸鱼信息（文本节点或 wd-geo 节点）')

  let emptyVnode
  assert.doesNotThrow(() => {
    emptyVnode = views.renderGallery({ gallery: { paintings: [] }, reason: '', onDemo() {} })
  })
  const empty = flatten(emptyVnode)
  assert.ok(empty.some((v) => v.props && String(v.props.className).includes('wd-empty')))

  const builtin = E.builtinSkin()
  let studioVnode
  assert.doesNotThrow(() => {
    studioVnode = views.renderStudio({
      painting: demo.paintings[0],
      stage: { strokes: demo.paintings[0].previewStrokes },
      themeId: 'abyss',
      onBack() {}, onToggle() {}, onRestart() {}, onStep() {}, onSpeed() {}, onSeek() {},
      onFlag() {}, onTheme() {}, onNextLine() {}, onPersona() {}, onSkin() {}, onUploadSkin() {}, onCritique() {},
      progress: 0.5, speed: 1, playing: true, lineIdx: 0,
      skins: builtin ? [builtin] : [], activeSkin: builtin, skinId: E.DEFAULT_SKIN_ID,
      skinState: { version: 2, skinId: E.DEFAULT_SKIN_ID, custom: null },
      persona: 'slacker', critique: null, critiqueBusy: false, critiqueError: ''
    })
  })
  const studio = flatten(studioVnode)
  assert.ok(studio.some((v) => v.props && String(v.props.className).includes('wd-stage')))
  assert.ok(studio.some((v) => v.props && v.props.className === 'wd-bar'))
})

/* ---------- DSH 0.4 主题同步 / 侧边栏图标自适应 ---------- */
function fakeEl(attrs, classes, style) {
  const a = attrs || {}
  const c = classes || []
  return {
    getAttribute: (k) => (Object.prototype.hasOwnProperty.call(a, k) ? a[k] : null),
    classList: { contains: (name) => c.indexOf(name) >= 0 },
    style: style || {}
  }
}
function loadWithDom(doc, win) {
  const w = win || {}
  const sandbox = { window: w, document: doc, console, Promise, Math, Object, Number, String, Array, Date, JSON, Set, Map, Error, RegExp }
  sandbox.globalThis = sandbox
  vm.createContext(sandbox)
  vm.runInContext(SRC, sandbox, { filename: 'client.js' })
  return w.__whaleDoodleTestExports
}
function readIsDarkIn(opts) {
  const o = opts || {}
  const doc = { body: o.body || null, documentElement: o.root || null }
  const win = { matchMedia: () => ({ matches: !!o.systemDark }) }
  return loadWithDom(doc, win).readIsDark()
}

test('STYLE_TEXT 覆盖 DSH 0.4 深色选择器并隔离显式浅色', () => {
  const css = E.STYLE_TEXT
  assert.ok(css.includes('body[data-ds-dark-theme]:not([data-ds-dark-theme="false"]) .wd-root'), '应覆盖 body[data-ds-dark-theme] 且排除 ="false"')
  assert.ok(css.includes('body.dark .wd-root'), '应与 readIsDark 保持 body.dark 对称')
  assert.ok(css.includes(':root[data-ds-theme-source="dark"] .wd-root'), '应覆盖 data-ds-theme-source=dark')
  assert.ok(css.includes(':not([data-ds-theme-source="light"])'), '系统兜底应排除宿主显式浅色')
  assert.ok(css.includes(':root[data-theme="dark"] .wd-root'), '应保留旧版 data-theme 兼容')
  assert.ok(css.includes(':root.dark .wd-root'), '应保留旧版 .dark 兼容')
  for (const sel of [
    'body[data-ds-dark-theme]:not([data-ds-dark-theme="false"]) .wd-root .wd-chip-rank',
    'body.dark .wd-root .wd-chip-rank',
    'body[data-ds-dark-theme]:not([data-ds-dark-theme="false"]) .wd-root .wd-mosaic',
    'body.dark .wd-root .wd-mosaic',
    'body[data-ds-dark-theme]:not([data-ds-dark-theme="false"]) .wd-root .wd-seg .wd-pill[aria-pressed="true"]',
    'body.dark .wd-root .wd-seg .wd-pill[aria-pressed="true"]',
    'body[data-ds-dark-theme]:not([data-ds-dark-theme="false"]) .wd-nav-icon-active',
    'body.dark .wd-nav-icon-active'
  ]) {
    assert.ok(css.includes(sel), '深色覆写缺少 ' + sel)
  }
  const media = css.slice(css.indexOf('@media (prefers-color-scheme:dark)'))
  assert.ok(media.includes(':not([data-theme="light"])') && media.includes(':not(.light)'), '兜底应保留旧版浅色排除')
})

test('readIsDark 判定优先级（DSH 0.4 宿主 → 旧版宿主 → 系统）', () => {
  assert.equal(E.readIsDark(), false, '无 document 时应安全降级为 false')

  assert.equal(readIsDarkIn({ body: fakeEl({ 'data-ds-dark-theme': '' }), root: fakeEl({ 'data-ds-theme-source': 'light' }), systemDark: false }), true, 'body[data-ds-dark-theme] 优先')
  assert.equal(readIsDarkIn({ body: fakeEl({ 'data-ds-dark-theme': 'false' }), root: fakeEl({ 'data-ds-theme-source': 'light' }), systemDark: false }), false, 'data-ds-dark-theme="false" 不应误判深色')
  assert.equal(readIsDarkIn({ body: fakeEl({}, ['dark']), root: fakeEl({}), systemDark: false }), true, 'body.dark 兼容')
  assert.equal(readIsDarkIn({ body: fakeEl({}), root: fakeEl({ 'data-ds-theme-source': 'light' }), systemDark: true }), false, '显式浅色应压过系统暗色')
  assert.equal(readIsDarkIn({ body: fakeEl({}), root: fakeEl({ 'data-ds-theme-source': 'dark' }), systemDark: false }), true)
  assert.equal(readIsDarkIn({ body: fakeEl({}), root: fakeEl({ 'data-ds-theme-source': 'system' }), systemDark: true }), true, 'system 应回退系统偏好')
  assert.equal(readIsDarkIn({ body: fakeEl({}), root: fakeEl({ 'data-theme': 'dark' }), systemDark: false }), true)
  assert.equal(readIsDarkIn({ body: fakeEl({}), root: fakeEl({ 'data-theme': 'light' }), systemDark: true }), false)
  assert.equal(readIsDarkIn({ body: fakeEl({}), root: fakeEl({}, ['dark']), systemDark: false }), true)
  assert.equal(readIsDarkIn({ body: fakeEl({}), root: fakeEl({}, [], { colorScheme: 'dark' }), systemDark: false }), true)
  assert.equal(readIsDarkIn({ body: fakeEl({}), root: fakeEl({}, [], { colorScheme: 'light' }), systemDark: true }), false)
  assert.equal(readIsDarkIn({ body: fakeEl({}), root: fakeEl({}), systemDark: true }), true)
  assert.equal(readIsDarkIn({ body: fakeEl({}), root: fakeEl({}), systemDark: false }), false)
  assert.equal(readIsDarkIn({ body: null, root: null, systemDark: true }), true, '无 body/root 时回退系统偏好')
})

test('侧边栏图标自适应 { size, active } 与无参兜底', () => {
  const views = E.createViews(stubReact)
  const render = (vnode) => vnode.type(vnode.props)

  const on = views.Icon({ size: 16, active: true })
  assert.equal(on.props.size, 16)
  assert.equal(on.props.style.width, '16px')
  assert.equal(on.props.style.height, '16px')
  assert.equal(on.props.className, 'wd-nav-icon wd-nav-icon-active')
  assert.ok(on.props.style.boxShadow, '激活态应有光晕提示')
  assert.notEqual(on.props.style.border, '1px solid rgba(53,75,146,.22)', '激活态边框应更清晰')
  const onImg = render(on)
  assert.equal(onImg.props.width, 16)
  assert.equal(onImg.props.height, 16)

  const off = views.Icon({ size: 18, active: false })
  assert.equal(off.props.size, 18)
  assert.equal(off.props.className, 'wd-nav-icon')
  assert.equal(off.props.style.width, '18px')
  assert.equal(off.props.style.boxShadow, undefined, '非激活态不应有光晕')
  assert.equal(render(off).props.width, 18)

  const bare = views.Icon()
  assert.equal(bare.props.size, 18, '无参调用应回退默认 18')
  assert.equal(bare.props.style.width, '18px')
  assert.equal(bare.props.style.boxShadow, undefined)
  assert.equal(render(bare).props.height, 18)

  assert.equal(views.Icon({ size: 999 }).props.size, 28, '超大尺寸应夹持到 28')
  assert.equal(views.Icon({ size: 2 }).props.size, 14, '过小尺寸应夹持到 14')
  assert.equal(views.Icon({ size: 'abc' }).props.size, 18, '非数值应回退默认')
  assert.equal(views.Icon(null).props.size, 18, 'null props 应安全兜底')
})

test('宿主注册：sidebar.panellist + main 双槽位', () => {
  const win = {}
  let captured = null
  win.__ModuleLoader__ = { load(opts) { captured = opts } }
  loadInto(win)
  assert.ok(captured && captured.id === 'dsh-whale-doodle')
  const plugin = captured.factory(() => stubReact)
  assert.equal(plugin.name, 'dsh-whale-doodle')
  const registered = []
  const ctx = {
    slots: {
      inject(slot, fn) { const r = fn(); registered.push({ slot, r }); return () => {} },
      register(descriptor, component) { return { descriptor, component } }
    },
    effect(fn) { fn() }
  }
  plugin.apply(ctx)
  assert.deepEqual(registered.map((r) => r.slot), ['sidebar.panellist', 'main'])
  assert.equal(registered[0].r.descriptor.id, 'whale-doodle')
  assert.equal(registered[0].r.descriptor.label(), '肥鱼涂鸦')
  assert.equal(registered[1].r.descriptor.key, 'whale-doodle')
})

test('Page 实时深浅色同步：驱动 MutationObserver 与 matchMedia 监听及卸载清理', () => {
  const attrsBody = {}
  const attrsRoot = { 'data-ds-theme-source': 'light' }
  const body = {
    getAttribute: (k) => (Object.prototype.hasOwnProperty.call(attrsBody, k) ? attrsBody[k] : null),
    classList: { contains: () => false }
  }
  const root = {
    getAttribute: (k) => (Object.prototype.hasOwnProperty.call(attrsRoot, k) ? attrsRoot[k] : null),
    classList: { contains: () => false },
    style: {}
  }
  const doc = {
    body,
    documentElement: root,
    head: { appendChild() {} },
    querySelector: () => ({ id: 'existing-style' }),
    createElement: () => ({ setAttribute() {}, textContent: '' })
  }
  const observed = []
  let moCallback = null
  let moDisconnected = 0
  class FakeMO {
    constructor(cb) { moCallback = cb }
    observe(target, opts) { observed.push({ target, opts }) }
    disconnect() { moDisconnected += 1 }
  }
  let mqlDark = false
  let mqlListener = null
  let mqlRemoved = 0
  const fakeMql = {
    get matches() { return mqlDark },
    addEventListener(type, fn) { if (type === 'change') mqlListener = fn },
    removeEventListener(type, fn) { if (type === 'change' && fn === mqlListener) mqlRemoved += 1 }
  }
  const win = {
    matchMedia: () => fakeMql,
    __WHALE_DEMO__: () => ({ ok: true, paintings: [], skins: [] })
  }
  const sandbox = {
    window: win, document: doc, MutationObserver: FakeMO,
    console, Promise, Math, Object, Number, String, Array, Date, JSON, Set, Map, Error, RegExp
  }
  sandbox.globalThis = sandbox
  vm.createContext(sandbox)
  vm.runInContext(SRC, sandbox, { filename: 'client.js' })

  const stateValues = []
  const stateSetters = []
  const effects = []
  const hookReact = {
    createElement: stubReact.createElement,
    useState(init) {
      const idx = stateValues.length
      stateValues.push(typeof init === 'function' ? init() : init)
      const setter = (v) => { stateValues[idx] = typeof v === 'function' ? v(stateValues[idx]) : v }
      stateSetters.push(setter)
      return [stateValues[idx], setter]
    },
    useEffect(fn) { effects.push(fn) },
    useLayoutEffect() {},
    useRef: (v) => ({ current: v }),
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn
  }
  const views = win.__whaleDoodleTestExports.createViews(hookReact)
  views.Page()
  // 运行全部挂载 effect，捕获 cleanup
  const cleanups = effects.map((fn) => fn()).filter((c) => typeof c === 'function')
  assert.equal(observed.length, 2, 'MutationObserver 应同时监听 documentElement 与 body')
  assert.ok(observed.some((o) => o.target === root && o.opts.attributeFilter.includes('data-ds-theme-source')))
  assert.ok(observed.some((o) => o.target === body && o.opts.attributeFilter.includes('data-ds-dark-theme')))
  assert.equal(typeof moCallback, 'function')
  assert.equal(typeof mqlListener, 'function')

  // 定位 dark state 槽（初始化为 false，且由 moCallback 驱动更新）
  const before = stateValues.slice()
  attrsBody['data-ds-dark-theme'] = ''
  moCallback()
  const changedIdx = stateValues.findIndex((v, i) => before[i] === false && v === true)
  assert.ok(changedIdx >= 0, 'body 加上 data-ds-dark-theme 后 MutationObserver 应将 dark 更新为 true')

  delete attrsBody['data-ds-dark-theme']
  moCallback()
  assert.equal(stateValues[changedIdx], false, 'body 移除 data-ds-dark-theme 后应恢复 false')

  attrsRoot['data-ds-theme-source'] = 'system'
  mqlDark = true
  mqlListener()
  assert.equal(stateValues[changedIdx], true, 'system 模式下 matchMedia change 应同步更新为 true')

  for (const c of cleanups) c()
  assert.equal(moDisconnected, 1, '卸载时应 disconnect MutationObserver')
  assert.equal(mqlRemoved, 1, '卸载时应移除 matchMedia change 监听')
})
