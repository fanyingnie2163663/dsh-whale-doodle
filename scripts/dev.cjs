#!/usr/bin/env node
/* 肥鱼涂鸦本 · 本地真机预览台（零外网 CDN / 零依赖 / 仅监听 127.0.0.1）
 * 用法：node scripts/dev.cjs                 → http://127.0.0.1:7108/
 *       node scripts/dev.cjs --emit-preview  → 生成 docs/ui-preview.html（单文件离线预览页）
 * 只读 GET；不写 ~/.dsh、不改宿主；内置轻量 React 兼容层，离线 100% 可渲染。
 */
'use strict'
const http = require('node:http')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const vm = require('node:vm')
const { pathToFileURL } = require('node:url')

const ROOT = path.resolve(__dirname, '..')
const CLIENT_PATH = path.join(ROOT, 'client.js')
const ICON_PATH = path.join(ROOT, 'icon.svg')
const HOST = '127.0.0.1'
const PORT = Number(process.env.PORT || 7108)
const SESSIONS_DIR = path.join(os.homedir(), '.dsh', 'sessions')

/* ---------- 内置轻量 React 兼容层（hooks + 事件 + 受控输入 + keyed diff） ---------- */
function createMiniReact() {
  var currentInst = null
  var hookIdx = 0
  var rootState = null
  var pendingEffects = []

  function pushChild(out, item) {
    if (item == null || item === false || item === true) return
    if (Array.isArray(item)) {
      for (var i = 0; i < item.length; i++) pushChild(out, item[i])
      return
    }
    if (typeof item === 'string' || typeof item === 'number') {
      out.push({ type: '#text', props: {}, children: [], text: String(item), key: null })
      return
    }
    if (item && item.type === '#list' && Array.isArray(item.children)) {
      for (var j = 0; j < item.children.length; j++) pushChild(out, item.children[j])
      return
    }
    if (item && typeof item === 'object' && item.type) out.push(item)
  }

  function createElement(type, props) {
    var children = []
    for (var i = 2; i < arguments.length; i++) pushChild(children, arguments[i])
    var p = {}
    if (props) for (var k in props) if (k !== 'children' && k !== 'key') p[k] = props[k]
    if (props && props.children !== undefined && children.length === 0) pushChild(children, props.children)
    if (typeof type === 'function') p.children = children
    var key = props && props.key != null ? String(props.key) : null
    return { type: type, props: p, children: children, key: key }
  }

  function normalize(v) {
    if (v == null || v === false || v === true) return null
    if (Array.isArray(v)) {
      var list = []
      pushChild(list, v)
      return { type: '#list', props: {}, children: list, key: null }
    }
    if (typeof v === 'string' || typeof v === 'number') return { type: '#text', props: {}, children: [], text: String(v), key: null }
    return v
  }

  function sameType(a, b) { return !!a && !!b && a.type === b.type && a.key === b.key }
  function domOf(v) { return v ? (v.dom || (v.rendered ? domOf(v.rendered) : null)) : null }

  function setRef(ref, value) {
    if (typeof ref === 'function') ref(value)
    else if (ref && typeof ref === 'object' && 'current' in ref) ref.current = value
  }
  function eventNameOf(propName, el) {
    var lower = propName.slice(2).toLowerCase()
    if (lower === 'change' && el && el.tagName === 'INPUT' && el.type !== 'checkbox' && el.type !== 'radio' && el.type !== 'file') return 'input'
    return lower
  }
  function setSelectValue(el, val) {
    if (!el || el.tagName !== 'SELECT') return
    if (Array.isArray(val)) {
      var wanted = {}
      for (var i = 0; i < val.length; i++) wanted[String(val[i])] = true
      for (var j = 0; j < el.options.length; j++) el.options[j].selected = !!wanted[el.options[j].value]
      return
    }
    var text = val == null ? '' : String(val)
    el.value = text
  }
  function applyDeferredValue(el, props) {
    if (!el || !props) return
    if (el.tagName === 'SELECT' && props.value !== undefined && props.value !== null) setSelectValue(el, props.value)
    else if (el.tagName === 'TEXTAREA' && props.value !== undefined && props.value !== null) {
      if (el.value !== String(props.value)) el.value = String(props.value)
    } else if (el.tagName === 'INPUT' && props.type === 'file' && (props.value === '' || props.value === undefined || props.value === null)) {
      try { el.value = '' } catch (_) {}
    }
  }
  function unmount(v) {
    if (!v) return
    if (v.props && v.props.ref) setRef(v.props.ref, null)
    if (v.inst && v.inst.hooks) {
      v.inst.hooks.forEach(function (hk) { if (hk && typeof hk.cleanup === 'function') { try { hk.cleanup() } catch (_) {} } })
    }
    if (v.children) v.children.forEach(unmount)
    if (v.rendered) unmount(v.rendered)
  }

  function renderComponent(v) {
    var inst = v.inst
    currentInst = inst
    hookIdx = 0
    var out = v.type(v.props || {})
    currentInst = null
    return normalize(out)
  }

  function applyProps(el, oldP, newP) {
    if (!el) return
    var k
    for (k in oldP) {
      if (k in newP) continue
      if (k === 'ref') { setRef(oldP.ref, null) }
      else if (k.slice(0, 2) === 'on' && el.__handlers && el.__handlers[k]) { el.removeEventListener(eventNameOf(k, el), el.__handlers[k]); delete el.__handlers[k] }
      else if (k === 'style') el.removeAttribute('style')
      else if (k === 'className') el.className = ''
      else if (k === 'value') { if (!(el.tagName === 'INPUT' && el.type === 'file')) { try { el.value = '' } catch (_) {} } }
      else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'multiple' || k === 'readOnly' || k === 'required') {
        try { el[k] = false } catch (_) {}
        el.removeAttribute(k === 'readOnly' ? 'readonly' : k)
      }
      else el.removeAttribute(k)
    }
    if (newP.type !== undefined && newP.type !== oldP.type) el.setAttribute('type', String(newP.type))
    for (k in newP) {
      var val = newP[k]
      var old = oldP[k]
      if (k === 'ref') { setRef(val, el); continue }
      if (k === 'key' || k === 'children') continue
      if (k === 'type') { if (old !== val) el.setAttribute('type', String(val)); continue }
      if (k.slice(0, 2) === 'on' && typeof val === 'function') {
        var evName = eventNameOf(k, el)
        if (el.__handlers && el.__handlers[k]) el.removeEventListener(evName, el.__handlers[k])
        if (!el.__handlers) el.__handlers = {}
        el.__handlers[k] = val
        el.addEventListener(evName, val)
        continue
      }
      if (k === 'style') {
        if (typeof val === 'string') el.setAttribute('style', val)
        else { el.removeAttribute('style'); for (var s in val) el.style[s] = val[s] }
        continue
      }
      if (k === 'className') { if (old !== val) el.className = val || ''; continue }
      if (k === 'value') {
        if (el.tagName === 'INPUT' && (el.type === 'file' || String(newP.type) === 'file')) {
          if (val === '' || val === null || val === undefined) { try { el.value = '' } catch (_) {} }
        } else if (el.tagName === 'SELECT') {
          if (old !== val) setSelectValue(el, val)
        } else if (el.value !== String(val)) {
          el.value = val == null ? '' : String(val)
        }
        continue
      }
      if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'multiple' || k === 'readOnly' || k === 'required') {
        el[k] = !!val
        if (!val) el.removeAttribute(k === 'readOnly' ? 'readonly' : k)
        else if (k === 'readOnly' || k === 'required' || k === 'multiple') el.setAttribute(k.toLowerCase(), '')
        continue
      }
      if (k === 'maxLength' || k === 'maxlength') {
        if (val === false || val == null) { el.removeAttribute('maxlength'); continue }
        var maxNum = Number(val)
        if ('maxLength' in el && !Number.isNaN(maxNum)) el.maxLength = maxNum
        else el.setAttribute('maxlength', String(val))
        continue
      }
      if (val !== old) {
        if (val === false || val == null) el.removeAttribute(k)
        else el.setAttribute(k, val === true ? '' : String(val))
      }
    }
  }

  var SVG_TAGS = { svg: 1, path: 1, circle: 1, ellipse: 1, rect: 1, g: 1, polygon: 1, polyline: 1, defs: 1, linearGradient: 1, radialGradient: 1, stop: 1, line: 1, text: 1, tspan: 1, clipPath: 1, mask: 1, pattern: 1, use: 1, symbol: 1, image: 1, filter: 1, feOffset: 1, feGaussianBlur: 1, feMerge: 1, feMergeNode: 1 }
  function create(v) {
    v = normalize(v)
    if (!v) return null
    if (typeof v.type === 'function') {
      v.inst = { hooks: [] }
      v.rendered = renderComponent(v)
      v.dom = v.rendered ? create(v.rendered) : null
      return v.dom
    }
    if (v.type === '#text') { v.dom = document.createTextNode(v.text); return v.dom }
    if (v.type === '#list') {
      var frag = document.createDocumentFragment()
      v.children.forEach(function (c) { var d = create(c); if (d) frag.appendChild(d) })
      v.dom = frag
      return frag
    }
    var el = SVG_TAGS[v.type] ? document.createElementNS('http://www.w3.org/2000/svg', v.type) : document.createElement(v.type)
    v.dom = el
    el.__handlers = {}
    applyProps(el, {}, v.props)
    v.children.forEach(function (c) { var d = create(c); if (d) el.appendChild(d) })
    applyDeferredValue(el, v.props)
    return el
  }

  function patch(parent, oldV, newV) {
    newV = normalize(newV)
    if (!newV) {
      if (oldV) { var od = domOf(oldV); if (od && od.parentNode === parent) parent.removeChild(od); unmount(oldV) }
      return
    }
    if (!oldV || !sameType(oldV, newV) || (typeof newV.type !== 'function' && newV.type !== '#list' && !oldV.dom)) {
      var dom = create(newV)
      var oldDom = oldV ? domOf(oldV) : null
      if (dom) {
        if (oldDom && oldDom.parentNode === parent) parent.replaceChild(dom, oldDom)
        else parent.appendChild(dom)
      } else if (oldDom && oldDom.parentNode === parent) {
        parent.removeChild(oldDom)
      }
      if (oldV) unmount(oldV)
      return
    }
    newV.dom = oldV.dom
    if (typeof newV.type === 'function') {
      newV.inst = oldV.inst
      var rendered = renderComponent(newV)
      patch(parent, oldV.rendered, rendered)
      newV.rendered = rendered
      newV.dom = domOf(rendered)
      return
    }
    if (newV.type === '#text') { if (oldV.text !== newV.text) newV.dom.nodeValue = newV.text; return }
    if (newV.type === '#list') { patchChildren(parent, oldV.children, newV.children); return }
    applyProps(newV.dom, oldV.props, newV.props)
    patchChildren(newV.dom, oldV.children, newV.children)
    applyDeferredValue(newV.dom, newV.props)
  }

  function patchChildren(parent, oldCh, newCh) {
    oldCh = oldCh || []
    newCh = newCh || []
    var map = new Map()
    var i
    for (i = 0; i < oldCh.length; i++) {
      var o = oldCh[i]
      if (!o) continue
      var k = o.key != null ? 'k:' + o.key : 'i:' + i
      if (!map.has(k)) map.set(k, o)
    }
    var used = new Set()
    for (var j = 0; j < newCh.length; j++) {
      var n = newCh[j]
      if (!n) continue
      var nk = n.key != null ? 'k:' + n.key : 'i:' + j
      var o2 = map.get(nk)
      if (o2 && !used.has(o2) && sameType(o2, n)) { used.add(o2); patch(parent, o2, n) } else patch(parent, null, n)
    }
    for (i = 0; i < oldCh.length; i++) {
      var ov = oldCh[i]
      if (ov && !used.has(ov)) { var d = domOf(ov); if (d && d.parentNode === parent) parent.removeChild(d); unmount(ov) }
    }
    var cursor = parent.firstChild
    for (var m = 0; m < newCh.length; m++) {
      var nd = domOf(newCh[m])
      if (!nd) continue
      if (nd === cursor) { cursor = cursor.nextSibling; continue }
      parent.insertBefore(nd, cursor)
    }
  }

  function flushEffects() {
    var effects = pendingEffects
    pendingEffects = []
    effects.forEach(function (fn) { try { fn() } catch (e) { console.error(e) } })
  }

  function schedule() {
    if (!rootState || rootState.pending) return
    rootState.pending = true
    Promise.resolve().then(function () {
      if (!rootState) return
      rootState.pending = false
      var next = normalize(rootState.render())
      patch(rootState.container, rootState.vnode, next)
      rootState.vnode = next
      flushEffects()
    })
  }

  function useState(init) {
    var inst = currentInst
    var i = hookIdx++
    if (inst.hooks.length <= i) inst.hooks[i] = { s: typeof init === 'function' ? init() : init }
    var hook = inst.hooks[i]
    if (!hook.set) {
      hook.set = function (v) {
        var nv = typeof v === 'function' ? v(hook.s) : v
        if (!Object.is(nv, hook.s)) { hook.s = nv; schedule() }
      }
    }
    return [hook.s, hook.set]
  }
  function useRef(init) {
    var inst = currentInst
    var i = hookIdx++
    if (inst.hooks.length <= i) inst.hooks[i] = { current: init }
    return inst.hooks[i]
  }
  function depsChanged(a, b) {
    if (!a || !b || a.length !== b.length) return true
    for (var i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return true
    return false
  }
  function useEffect(fn, deps) {
    var inst = currentInst
    var i = hookIdx++
    if (inst.hooks.length <= i) inst.hooks[i] = { deps: null, cleanup: null }
    var hook = inst.hooks[i]
    if (depsChanged(hook.deps, deps)) {
      hook.deps = deps
      pendingEffects.push(function () {
        if (typeof hook.cleanup === 'function') { try { hook.cleanup() } catch (_) {} }
        var c = fn()
        hook.cleanup = typeof c === 'function' ? c : null
      })
    }
  }
  function useMemo(fn, deps) {
    var inst = currentInst
    var i = hookIdx++
    if (inst.hooks.length <= i) inst.hooks[i] = { deps: null, value: undefined }
    var hook = inst.hooks[i]
    if (depsChanged(hook.deps, deps)) { hook.deps = deps; hook.value = fn() }
    return hook.value
  }
  function useCallback(fn, deps) { return useMemo(function () { return fn }, deps) }

  function createRoot(container) {
    rootState = { container: container, vnode: null, pending: false, render: null }
    return {
      render: function (vnode) {
        rootState.render = function () { return vnode }
        var next = normalize(vnode)
        patch(container, rootState.vnode, next)
        rootState.vnode = next
        flushEffects()
      }
    }
  }

  return {
    createElement: createElement,
    Fragment: '#list',
    useState: useState,
    useEffect: useEffect,
    useLayoutEffect: useEffect,
    useRef: useRef,
    useMemo: useMemo,
    useCallback: useCallback,
    createRoot: createRoot,
    __isMiniReact: true
  }
}

/* ---------- 载入 client.js 纯函数导出（Mock 数据与离线页共用） ---------- */
function loadClientExports() {
  const src = fs.readFileSync(CLIENT_PATH, 'utf8')
  const sandbox = {
    window: {}, console: console, Promise: Promise, Math: Math, Object: Object, Number: Number, String: String, Array: Array, Date: Date, JSON: JSON,
    Map: Map, Set: Set, Error: Error, TypeError: TypeError, RegExp: RegExp,
    parseInt: parseInt, parseFloat: parseFloat, isNaN: isNaN, isFinite: isFinite,
    encodeURIComponent: encodeURIComponent, decodeURIComponent: decodeURIComponent,
    setTimeout: setTimeout, clearTimeout: clearTimeout, Uint8Array: Uint8Array, ArrayBuffer: ArrayBuffer
  }
  sandbox.globalThis = sandbox
  vm.createContext(sandbox)
  vm.runInContext(src, sandbox, { filename: 'client.js' })
  return sandbox.window.__whaleDoodleTestExports
}

/* ---------- 只读资源 / 皮肤 / 模拟锐评（服务端 Mock 与离线页共用数据） ---------- */
const ASSET_DIR = path.join(ROOT, 'assets')
const ASSET_FILES = ['whale-happy.png', 'whale-busy.png', 'whale-caught.png', 'whale-proud.png']
const ALLOWED_ASSET_SET = new Set(ASSET_FILES)
const COMMUNITY_SKIN_ID = 'community:example:whale-preview.png'
const SKIN_ASSET_REGISTRY = new Map([[COMMUNITY_SKIN_ID, 'whale-happy.png']])
const POST_BODY_LIMIT_BYTES = 600 * 1024
const LLM_UNAVAILABLE_MESSAGE = '预览台未连接本机 DSH llm 服务，请切到「趣味演示 Mock」体验模拟锐评'
const CRITIQUE_PERSONA_LABELS = {
  slacker: '工位摸鱼质检员',
  curator: '美术馆策展人',
  teacher: '毒舌美术老师/抓包组长',
  mom: '溺爱老母亲',
  whale: '嘴硬摸鱼大肥鱼'
}
const CRITIQUE_LINES = {
  slacker: [
    '经质检：笔触里含摸鱼成分偏高，鼠标每三秒换一次窗口，建议直接申报「带薪艺术创作」。',
    '这画的不是线条，是工时。大肥鱼在顶栏和菜单栏之间来回横跳，KPI 都被它跳没了。',
    '质检结论：假装很忙，实际在屏幕上散步。本次创作可计入带薪摸鱼时长，请勿让组长看到。'
  ],
  curator: [
    '线条松弛而克制，留白处仿佛能听见鼠标犹豫的回声。这是一幅关于「等加载」的当代寓言。',
    '构图大胆、笔触肥美，每一处碰壁都是对屏幕边界的温柔试探。建议装裱后挂在工位正上方。',
    '色彩像被午后阳光晒化的蜡笔，题名《我只是路过这个按钮》，堪称本季度最具松弛感的作品。'
  ],
  teacher: [
    '透视没有，比例没有，连鼠标轨迹都在偷懒。唯一值得表扬的是——你至少知道落笔要抬笔。',
    '这叫画？这叫鼠标散步！回去把「直线」抄一百遍，下周把草稿和摸鱼记录一起交上来。',
    '笔触抖得像考试作弊的手，构图散得像下课铃响后的教室。坐下！重画！'
  ],
  mom: [
    '哎呀我的乖宝画得真好！线条圆滚滚的，一看就是认真摸了很久的鱼，饿不饿？妈给你煮碗面。',
    '我们大肥鱼就是有艺术天分！碰到墙也不哭，绕个圈继续画，别人家的 AI 哪有这么可爱。',
    '这张画妈要裱起来放客厅！什么摸鱼不摸鱼的，孩子高兴就好，回头给你炖条小黄鱼。'
  ],
  whale: [
    '哼，才不是摸鱼呢！本鱼那叫「战略性巡游屏幕」，每一次停顿都是在思考人生。',
    '说本鱼画得潦草？这叫抽象派自由笔触！再说了，鼠标是主人点的，本鱼只是恰好路过。',
    '别看了别看了，这是本鱼的艺术留白！摸鱼？不存在的，本鱼只是在给屏幕做 SPA。'
  ]
}
const SLACKING_RANK_RULES = [
  { min: 85, rank: '带薪逛街宗师' },
  { min: 70, rank: '假装很忙模范' },
  { min: 55, rank: '带薪逛街常客' },
  { min: 40, rank: '摸鱼抓包边缘户' },
  { min: 25, rank: '偶尔摸鱼学徒' },
  { min: 0, rank: '老实干活模范' }
]

function hash32(text) {
  const str = String(text == null ? '' : text)
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  return h >>> 0
}
function clipText(value, max) {
  const str = String(value == null ? '' : value).trim()
  return str.length > max ? str.slice(0, max) : str
}
function slackRankFor(score) {
  const n = Number(score) || 0
  for (const rule of SLACKING_RANK_RULES) if (n >= rule.min) return rule.rank
  return SLACKING_RANK_RULES[SLACKING_RANK_RULES.length - 1].rank
}
function mockCritiqueResult(body) {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  const persona = typeof b.persona === 'string' ? b.persona : ''
  const personaLabel = Object.prototype.hasOwnProperty.call(CRITIQUE_PERSONA_LABELS, persona) ? CRITIQUE_PERSONA_LABELS[persona] : ''
  if (!personaLabel) {
    return { status: 400, json: { ok: false, code: 'INVALID_PERSONA', error: '非法人设：仅支持 slacker、curator、teacher、mom、whale' } }
  }
  const paintingId = b.paintingId == null ? '' : String(b.paintingId)
  const lines = CRITIQUE_LINES[persona]
  const seed = hash32((paintingId || 'preview') + '|' + persona)
  let text = lines[seed % lines.length]
  const customInstruction = clipText(typeof b.customInstruction === 'string' ? b.customInstruction : '', 120)
  if (customInstruction) text += '\n\n（按你追加的要求补充：' + customInstruction + '）'
  const score = hash32((paintingId || 'preview') + '|score') % 101
  return {
    status: 200,
    json: {
      ok: true, paintingId, persona, personaLabel,
      provider: 'preview-mock', model: 'preview-mock',
      usedVision: !!b.imageDataUrl, mode: 'preview-mock',
      text, slackingScore: score, slackingRank: slackRankFor(score),
      generatedAt: new Date().toISOString()
    }
  }
}
function mockSkins(inlineAssets) {
  const inline = !!inlineAssets
  const assetUrl = (name) => inline ? (inlineAssets[name] || '') : 'api/whale-doodle/asset?name=' + name
  const communitySprite = inline ? (inlineAssets['whale-happy.png'] || '') : 'api/whale-doodle/skin-asset?id=' + encodeURIComponent(COMMUNITY_SKIN_ID)
  return {
    ok: true,
    skins: [
      {
        id: 'builtin-whale-painter', name: '大肥鱼小画家（原创 4 表情）', source: 'builtin', plugin: 'dsh-whale-doodle',
        sprites: {
          happy: assetUrl('whale-happy.png'), busy: assetUrl('whale-busy.png'),
          caught: assetUrl('whale-caught.png'), proud: assetUrl('whale-proud.png')
        }
      },
      {
        id: COMMUNITY_SKIN_ID, name: '社区示例 · 隔壁的摸鱼鲸', source: 'community', plugin: 'dsh-whale-doodle-preview',
        sprites: { happy: communitySprite, busy: communitySprite, caught: communitySprite, proud: communitySprite }
      }
    ],
    warnings: []
  }
}
function mockHealth() {
  return {
    ok: true, plugin: 'dsh-whale-doodle', version: EXPORTS.version, source: 'demo-mock',
    capabilities: { skins: true, critique: true, vision: false }, warnings: []
  }
}
function readAssetFile(name) {
  if (typeof name !== 'string' || !ALLOWED_ASSET_SET.has(name)) return { error: 'INVALID_ASSET' }
  try {
    return { buffer: fs.readFileSync(path.join(ASSET_DIR, name)) }
  } catch (_) {
    return { error: 'NOT_FOUND' }
  }
}
function readSkinAsset(id) {
  if (typeof id !== 'string' || !SKIN_ASSET_REGISTRY.has(id)) return { error: 'INVALID_SKIN' }
  const fileName = SKIN_ASSET_REGISTRY.get(id)
  if (typeof fileName !== 'string' || !ALLOWED_ASSET_SET.has(fileName)) return { error: 'INVALID_SKIN' }
  try {
    return { buffer: fs.readFileSync(path.join(ASSET_DIR, fileName)) }
  } catch (_) {
    return { error: 'NOT_FOUND' }
  }
}
function buildInlineAssetMap() {
  const out = {}
  for (const name of ASSET_FILES) {
    try {
      out[name] = 'data:image/png;base64,' + fs.readFileSync(path.join(ASSET_DIR, name)).toString('base64')
    } catch (_) {
      out[name] = ''
    }
  }
  return out
}

const EXPORTS = loadClientExports()
const DEMO = EXPORTS.demoGallery()

function mockApi(pathname, params) {
  const q = params || {}
  const eng = q.engine || 'all'
  if (pathname === 'gallery') {
    return Object.assign({}, DEMO, { engineFilter: eng, source: 'demo-mock', paintings: DEMO.paintings.filter(p => eng === 'all' || p.engine === eng) })
  }
  if (pathname === 'painting') {
    const p = DEMO.paintings.find(x => x.id === q.id) || DEMO.paintings[0]
    return { ok: true, painting: Object.assign({}, p, { events: p.previewStrokes, windows: [], selectedWindow: 'all', aspectRatio: 1.6, hotspots: [] }) }
  }
  if (pathname === 'mosaic') {
    return {
      ok: true, title: '合体大作', critique: '策展人：这是把所有下午都叠在一起的史诗。',
      sessionCount: DEMO.paintings.length, totalStrokes: 138, totalDistancePx: 11000, totalBonks: 6, hotspots: [],
      layers: DEMO.paintings.map(p => ({ id: p.id, title: p.title, engine: p.engine, paletteHint: p.paletteHint, strokes: p.previewStrokes }))
    }
  }
  if (pathname === 'health') return mockHealth()
  if (pathname === 'skins') return mockSkins()
  if (pathname === 'critique') return mockCritiqueResult(q).json
  return { ok: false, code: 'NOT_FOUND' }
}

/* ---------- 真实本机后端：动态导入 lib/（未就绪 / 不兼容 → 无缝降级内置演示） ---------- */
let realHandler = null
let realNote = 'lib/ 尚未就绪或本机无会话 → 内置趣味演示画廊'
async function tryLoadRealBackend() {
  try {
    const hostMod = await import(pathToFileURL(path.join(ROOT, 'lib', 'host.js')).href).catch(() => null)
    const routesMod = await import(pathToFileURL(path.join(ROOT, 'lib', 'routes.js')).href).catch(() => null)
    if (!hostMod || !routesMod) return null
    if (typeof hostMod.createHostAdapter !== 'function' || typeof routesMod.createRoutes !== 'function') {
      realNote = 'lib/ 导出形态不匹配 → 内置趣味演示画廊'
      return null
    }
    const ctx = { logger: console, get() { return undefined }, effect() {}, on() {} }
    const host = hostMod.createHostAdapter(ctx)
    const routeList = routesMod.createRoutes({ host })
    if (!Array.isArray(routeList) || routeList.length === 0) {
      realNote = 'lib/routes.js 未返回路由表 → 内置趣味演示画廊'
      return null
    }
    const routeMap = new Map()
    for (const r of routeList) {
      if (r && typeof r.path === 'string' && typeof r.handler === 'function') {
        const m = typeof r.method === 'string' && r.method ? r.method.toUpperCase() : 'GET'
        routeMap.set(m + ' ' + r.path, r.handler)
      }
    }
    realNote = fs.existsSync(SESSIONS_DIR) ? '已挂载 lib/ 真实后端（本机 ~/.dsh/sessions）' : 'lib/ 已挂载，本机暂无 ~/.dsh/sessions'
    return async function handleApi(reqInfo) {
      const method = reqInfo && typeof reqInfo.method === 'string' ? reqInfo.method.toUpperCase() : 'GET'
      const fullPath = '/api/whale-doodle/' + reqInfo.path
      const handler = routeMap.get(method + ' ' + fullPath) || (method === 'GET' ? routeMap.get('GET ' + fullPath) : null)
      if (!handler) return { status: 404, json: { ok: false, code: 'NOT_FOUND', error: '未知接口' } }
      const context = {
        method, path: reqInfo.path, query: reqInfo.query || {}, body: reqInfo.body,
        url: reqInfo.url, request: reqInfo.request, response: reqInfo.response
      }
      if (method === 'POST') return handler(reqInfo.body, context)
      return handler(reqInfo.query || {}, context)
    }
  } catch (error) {
    realNote = '真实后端加载失败（' + (error && error.message) + '）→ 内置趣味演示画廊'
    return null
  }
}

/* ---------- 页面骨架（零外网） ---------- */
const PAGE_CSS = [
  'html,body{margin:0;height:100%;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:#e9e6df;color:#222}',
  'body.dark{background:#0f1015;color:#eee}',
  '.bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:8px 12px;border-bottom:1px solid rgba(0,0,0,.12);background:#fff;font-size:12px}',
  '.bar-brand{display:inline-flex;align-items:center;gap:7px;font-weight:700}',
  '.bar-icon{width:22px;height:22px;border-radius:6px;display:block;flex:0 0 auto}',
  'body.dark .bar{background:#1b1d25;border-color:rgba(255,255,255,.14)}',
  '.bar button{border:1px solid rgba(0,0,0,.2);background:transparent;color:inherit;border-radius:999px;padding:4px 10px;cursor:pointer;transition:background .16s ease,border-color .16s ease,box-shadow .16s ease,transform .16s ease}',
  'body.dark .bar button{border-color:rgba(255,255,255,.22)}',
  '.bar button:hover{background:rgba(53,75,146,.10);border-color:rgba(53,75,146,.42)}',
  'body.dark .bar button:hover{background:rgba(122,166,255,.16);border-color:rgba(122,166,255,.45)}',
  '.bar button:focus{outline:none}',
  '.bar button:focus-visible{outline:2px solid #354b92;outline-offset:2px;box-shadow:0 0 0 4px rgba(53,75,146,.18)}',
  'body.dark .bar button:focus-visible{outline-color:#3b6ae0;box-shadow:0 0 0 4px rgba(59,106,224,.30)}',
  '.bar button[aria-pressed="true"]{background:#354b92;color:#fff;border-color:transparent}',
  '.bar button[aria-pressed="true"]:hover{background:#293c78;border-color:transparent}',
  'body.dark .bar button[aria-pressed="true"]{background:#3b6ae0;color:#fff;border-color:transparent}',
  'body.dark .bar button[aria-pressed="true"]:hover{background:#4d7bf0;border-color:transparent}',
  '.note{opacity:.7}',
  '#host{height:calc(100vh - 52px);display:flex;flex-direction:column;min-height:0;overflow:hidden}',
  '#host.fixed{height:520px;border:2px dashed #354b92}'
].join('\n')

const BOOT_JS = [
  '(function () {',
  '  var React = window.React',
  '  var E = window.__whaleDoodleTestExports',
  '  var DEMO = window.__DEMO__',
  '  var MOCK_SKINS = window.__MOCK_SKINS__',
  '  var CRITIQUE_LINES = window.__CRITIQUE_LINES__',
  '  var PERSONA_LABELS = window.__PERSONA_LABELS__',
  '  var views = E.createViews(React)',
  '  var mode = window.__INITIAL_MODE__ || "mock"',
  '  var root = React.createRoot(document.getElementById("root"))',
  '  function mockCritique(b) {',
  '    var body = b || {}',
  '    var persona = PERSONA_LABELS[body.persona] ? body.persona : "slacker"',
  '    var list = CRITIQUE_LINES[persona] || ["预览台模拟锐评。"]',
  '    var seed = E.hashStr(String(body.paintingId || "preview") + "|" + persona)',
  '    var text = list[seed % list.length]',
  '    var ins = String(body.customInstruction || "").trim().slice(0, 120)',
  '    if (ins) text += "\\n（按你追加的要求补充：" + ins + "）"',
  '    var score = E.hashStr(String(body.paintingId || "preview") + "|score") % 101',
  '    var rank = score >= 85 ? "带薪逛街宗师" : (score >= 70 ? "假装很忙模范" : (score >= 55 ? "带薪逛街常客" : (score >= 40 ? "摸鱼抓包边缘户" : "老实干活模范")))',
  '    return { ok: true, paintingId: String(body.paintingId || ""), persona: persona, personaLabel: PERSONA_LABELS[persona], provider: "preview-mock", model: "preview-mock", usedVision: false, mode: "preview-mock", text: text, slackingScore: score, slackingRank: rank, generatedAt: new Date().toISOString() }',
  '  }',
  '  function mockApi(p, q) {',
  '    var eng = (q && q.engine) || "all"',
  '    if (p === "skins") return MOCK_SKINS',
  '    if (p === "critique") return mockCritique(q)',
  '    if (p === "health") return { ok: true, plugin: "dsh-whale-doodle", version: E.version, source: "demo-mock", capabilities: { skins: true, critique: true, vision: false }, warnings: [] }',
  '    if (p === "gallery") return Object.assign({}, DEMO, { engineFilter: eng, paintings: DEMO.paintings.filter(function (x) { return eng === "all" || x.engine === eng }) })',
  '    if (p === "painting") { var hit = DEMO.paintings.filter(function (x) { return x.id === (q && q.id) })[0] || DEMO.paintings[0]; return { ok: true, painting: Object.assign({}, hit, { events: hit.previewStrokes }) } }',
  '    if (p === "mosaic") return { ok: true, title: "合体大作", critique: "策展人：这是把所有下午都叠在一起的史诗。", layers: DEMO.paintings.map(function (x) { return { id: x.id, title: x.title, engine: x.engine, paletteHint: x.paletteHint, strokes: x.previewStrokes } }) }',
  '    return { ok: true, source: "demo", paintings: [], warnings: [] }',
  '  }',
  '  function apply() {',
  '    if (mode === "real") window.__WHALE_DEMO__ = null',
  '    else if (mode === "empty") window.__WHALE_DEMO__ = function (p, q) { if (p === "skins") return Promise.resolve(MOCK_SKINS); if (p === "critique") return Promise.resolve(mockCritique(q)); return Promise.resolve({ ok: true, source: "empty", paintings: [], totals: {}, warnings: [] }) }',
  '    else window.__WHALE_DEMO__ = function (p, q) { return Promise.resolve(mockApi(p, q)) }',
  '    Array.prototype.forEach.call(document.querySelectorAll("[data-mode]"), function (b) { b.setAttribute("aria-pressed", b.getAttribute("data-mode") === mode ? "true" : "false") })',
  '    var note = document.getElementById("note")',
  '    if (note) note.textContent = mode === "real" ? ("真实本机 ~/.dsh/sessions · " + (window.__REAL_NOTE__ || "")) : (mode === "mock" ? "内置趣味演示画廊（含 5 人设模拟锐评）" : "空态卖萌")',
  '    root.render(React.createElement(views.Page, { key: mode }))',
  '  }',
  '  Array.prototype.forEach.call(document.querySelectorAll("[data-mode]"), function (b) { b.addEventListener("click", function () { mode = b.getAttribute("data-mode"); apply() }) })',
  '  var themeBtn = document.getElementById("theme")',
  '  if (themeBtn) themeBtn.addEventListener("click", function () {',
  '    var next = !document.body.classList.contains("dark")',
  '    document.body.classList.toggle("dark", next)',
  '    document.documentElement.setAttribute("data-theme", next ? "dark" : "light")',
  '    document.documentElement.setAttribute("data-ds-theme-source", next ? "dark" : "light")',
  '    document.documentElement.style.colorScheme = next ? "dark" : "light"',
  '    if (next) document.body.setAttribute("data-ds-dark-theme", "")',
  '    else document.body.removeAttribute("data-ds-dark-theme")',
  '  })',
  '  var fixedBtn = document.getElementById("fixed")',
  '  if (fixedBtn) fixedBtn.addEventListener("click", function () { document.getElementById("host").classList.toggle("fixed") })',
  '  apply()',
  '})()'
].join('\n')

function safeJsonInline(val) {
  return JSON.stringify(val).replace(/</g, '\\u003c')
}
function escapeHtml(text) {
  return String(text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}
function isLoopbackHost(host) {
  if (typeof host !== 'string') return false
  const lower = host.trim().toLowerCase()
  if (lower === '127.0.0.1' || lower === 'localhost' || lower === '[::1]') return true
  const m = /^(127\.0\.0\.1|localhost|\[::1\]):(\d{1,5})$/.exec(lower)
  if (!m) return false
  const port = Number(m[2])
  return port >= 1 && port <= 65535
}

function inlineIconHref() {
  try {
    const raw = fs.readFileSync(ICON_PATH)
    return 'data:image/svg+xml;base64,' + raw.toString('base64')
  } catch (_) { return '' }
}

function buildHtml(opts) {
  const o = opts || {}
  const mini = '(' + createMiniReact.toString() + ')()'
  const safeTitle = escapeHtml(o.title || '肥鱼涂鸦本 · 本地预览台')
  const iconHref = o.inline ? inlineIconHref() : '/icon.svg'
  const inlineAssets = o.inline ? buildInlineAssetMap() : null
  const mockSkinsPayload = mockSkins(inlineAssets)
  const lines = [
    '<!doctype html>',
    '<html lang="zh-CN" data-theme="light" data-ds-theme-source="light">',
    '<head>',
    '<meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width,initial-scale=1" />',
    iconHref ? '<link rel="icon" type="image/svg+xml" href="' + iconHref + '" />' : '',
    '<title>' + safeTitle + '</title>',
    '<style>' + PAGE_CSS + '</style>',
    '</head>',
    '<body>',
    '<div class="bar">',
    '  <span class="bar-brand">' + (iconHref ? '<img class="bar-icon" src="' + iconHref + '" alt="" width="22" height="22" />' : '') + '<span>' + safeTitle + '</span></span>',
    '  <button data-mode="real">真实本机画作</button>',
    '  <button data-mode="mock">趣味演示 Mock</button>',
    '  <button data-mode="empty">空态</button>',
    '  <button id="theme">浅/深色</button>',
    '  <button id="fixed">真实宿主固定高度容器</button>',
    '  <span class="note" id="note"></span>',
    '</div>',
    '<div id="host"><div id="root" style="flex:1 1 auto;min-height:0;height:100%"></div></div>',
    '<script>window.React = ' + mini + ';window.__DEMO__ = ' + safeJsonInline(DEMO) + ';window.__MOCK_SKINS__ = ' + safeJsonInline(mockSkinsPayload) + ';window.__CRITIQUE_LINES__ = ' + safeJsonInline(CRITIQUE_LINES) + ';window.__PERSONA_LABELS__ = ' + safeJsonInline(CRITIQUE_PERSONA_LABELS) + ';window.__REAL_NOTE__ = ' + safeJsonInline(o.note || '') + ';window.__INITIAL_MODE__ = ' + safeJsonInline(o.mode || 'mock') + ';</script>',
    o.inline ? '<script>' + fs.readFileSync(CLIENT_PATH, 'utf8').replace(/<\/script/gi, '<\\/script') + '</script>' : '<script src="/client.js"></script>',
    '<script>' + BOOT_JS + '</script>',
    '</body>',
    '</html>'
  ]
  return lines.join('\n')
}

function readDevJsonBody(req) {
  return new Promise((resolve, reject) => {
    const cl = Number(req.headers['content-length'])
    if (Number.isFinite(cl) && cl > POST_BODY_LIMIT_BYTES) {
      try { req.pause() } catch (_) {}
      const err = new Error('请求体超过 600 KiB 上限'); err.status = 413; err.code = 'PAYLOAD_TOO_LARGE'
      reject(err); return
    }
    const chunks = []
    let total = 0
    let done = false
    const fail = (status, code, msg) => {
      if (done) return
      done = true
      try { req.pause() } catch (_) {}
      const err = new Error(msg); err.status = status; err.code = code
      reject(err)
    }
    req.on('data', (c) => {
      if (done) return
      const b = Buffer.isBuffer(c) ? c : Buffer.from(c)
      total += b.length
      if (total > POST_BODY_LIMIT_BYTES) { fail(413, 'PAYLOAD_TOO_LARGE', '请求体超过 600 KiB 上限'); return }
      chunks.push(b)
    })
    req.on('end', () => {
      if (done) return
      done = true
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not object')
        resolve(parsed)
      } catch (_) {
        const err = new Error('请求体不是合法 JSON 对象'); err.status = 400; err.code = 'INVALID_JSON'
        reject(err)
      }
    })
    req.on('error', (e) => fail(400, 'REQUEST_ABORTED', e.message || '请求中断'))
  })
}

function isSameOriginPost(req) {
  const host = String(req.headers.host || '').trim().toLowerCase()
  const origin = String(req.headers.origin || '').trim()
  const fetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase()
  if (origin === '' && fetchSite === '') return false
  if (fetchSite !== '' && fetchSite !== 'same-origin' && fetchSite !== 'none') return false
  if (origin !== '') {
    try {
      const u = new URL(origin)
      if (u.host.toLowerCase() !== host) return false
    } catch (_) { return false }
  }
  return true
}

function emitPreview() {
  const out = path.join(ROOT, 'docs', 'ui-preview.html')
  fs.writeFileSync(out, buildHtml({ inline: true, mode: 'mock', title: '🐳 肥鱼涂鸦本 · 离线预览页（零外网）', note: '离线页：真实本机模式需通过 dev.cjs 预览台访问' }), 'utf8')
  console.log('[dev] 已生成离线预览页：' + out)
}

async function main() {
  if (process.argv.includes('--emit-preview')) { emitPreview(); return }
  realHandler = await tryLoadRealBackend()
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://' + HOST + ':' + PORT)
    const send = (code, type, body, extraHeaders) => {
      res.writeHead(code, Object.assign({ 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' }, extraHeaders || {}))
      res.end(body)
    }
    if (!isLoopbackHost(req.headers.host || '')) return send(403, 'text/plain; charset=utf-8', 'forbidden: loopback host required')
    if (req.method === 'POST') {
      if (url.pathname !== '/api/whale-doodle/critique') {
        return send(405, 'application/json; charset=utf-8', JSON.stringify({ ok: false, code: 'METHOD_NOT_ALLOWED', error: '该接口仅支持 GET 请求' }), { allow: 'GET' })
      }
      if (!isSameOriginPost(req)) {
        return send(403, 'application/json; charset=utf-8', JSON.stringify({ ok: false, code: 'FORBIDDEN', error: '同源校验未通过' }))
      }
      const ct = String(req.headers['content-type'] || '').toLowerCase().split(';', 1)[0].trim()
      if (ct !== 'application/json') {
        return send(415, 'application/json; charset=utf-8', JSON.stringify({ ok: false, code: 'UNSUPPORTED_MEDIA_TYPE', error: '请求体必须为 application/json' }))
      }
      let body
      try {
        body = await readDevJsonBody(req)
      } catch (err) {
        const status = err.status || 400
        return send(status, 'application/json; charset=utf-8', JSON.stringify({ ok: false, code: err.code || 'INVALID_JSON', error: err.message }), status === 413 ? { connection: 'close' } : undefined)
      }
      if (realHandler) {
        try {
          const out = await realHandler({ method: 'POST', path: 'critique', query: {}, body, url: url.pathname, request: req, response: res })
          if (out && typeof out.status === 'number' && out.json) {
            if (out.status === 503 && out.json.code === 'LLM_UNAVAILABLE') {
              return send(503, 'application/json; charset=utf-8', JSON.stringify({ ok: false, code: 'LLM_UNAVAILABLE', error: LLM_UNAVAILABLE_MESSAGE }))
            }
            return send(out.status, 'application/json; charset=utf-8', JSON.stringify(out.json))
          }
        } catch (_) { /* fallback */ }
      }
      const mockRes = mockCritiqueResult(body)
      return send(mockRes.status, 'application/json; charset=utf-8', JSON.stringify(mockRes.json))
    }
    if (req.method !== 'GET') return send(405, 'text/plain; charset=utf-8', 'method not allowed', { allow: 'GET' })
    if (url.pathname === '/' || url.pathname === '/index.html') return send(200, 'text/html; charset=utf-8', buildHtml({ mode: realHandler ? 'real' : 'mock', note: realNote }))
    if (url.pathname === '/icon.svg') return send(200, 'image/svg+xml; charset=utf-8', fs.readFileSync(ICON_PATH, 'utf8'))
    if (url.pathname === '/client.js') return send(200, 'text/javascript; charset=utf-8', fs.readFileSync(CLIENT_PATH, 'utf8'))
    if (url.pathname.startsWith('/api/whale-doodle/')) {
      const sub = url.pathname.slice('/api/whale-doodle/'.length)
      const params = Object.fromEntries(url.searchParams.entries())
      if (realHandler) {
        try {
          const out = await realHandler({ method: 'GET', path: sub, query: params, url: url.pathname + url.search, request: req, response: res })
          if (out && (Buffer.isBuffer(out.body) || out.body instanceof Uint8Array)) {
            const buf = Buffer.isBuffer(out.body) ? out.body : Buffer.from(out.body)
            const hdrs = Object.assign({ 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' }, out.headers || {})
            res.writeHead(typeof out.status === 'number' ? out.status : 200, hdrs)
            res.end(buf)
            return
          }
          if (out && typeof out.status === 'number' && out.json) {
            return send(out.status, 'application/json; charset=utf-8', JSON.stringify(out.json))
          }
          if (out && out.ok !== false) return send(200, 'application/json; charset=utf-8', JSON.stringify(out))
        } catch (_) { /* 真实后端异常 → 降级内置演示 */ }
      }
      if (sub === 'asset') {
        const f = readAssetFile(params.name)
        if (f.buffer) return send(200, 'image/png', f.buffer, { 'cache-control': 'public, max-age=86400' })
        return send(f.error === 'NOT_FOUND' ? 404 : 400, 'application/json; charset=utf-8', JSON.stringify({ ok: false, code: f.error }))
      }
      if (sub === 'skin-asset') {
        const f = readSkinAsset(params.id)
        if (f.buffer) return send(200, 'image/png', f.buffer)
        return send(404, 'application/json; charset=utf-8', JSON.stringify({ ok: false, code: 'NOT_FOUND' }))
      }
      return send(200, 'application/json; charset=utf-8', JSON.stringify(mockApi(sub, params)))
    }
    send(404, 'text/plain; charset=utf-8', 'not found')
  })
  server.listen(PORT, HOST, () => {
    console.log('[dev] 肥鱼涂鸦本预览台： http://' + HOST + ':' + PORT + '/')
    console.log('[dev] ' + realNote)
  })
}

main()
