/**
 * 肥鱼涂鸦本 · 多引擎轨迹提取器（纯函数，零第三方依赖）。
 * 支持：官方 DSH CUA、社区 CUA（skydive / codex-cua / computer / mcp cua）、浏览器 ego_*。
 * 隐私红线：绝不输出打字/粘贴明文、图片 base64、attachmentId。
 * @module dsh-whale-doodle/adapters
 */

const OFFICIAL_METHOD_KIND = Object.freeze({
  screenshot: 'screenshot', screenshotWindow: 'screenshot', captureScreen: 'screenshot', readScreen: 'screenshot',
  click: 'click', doubleClick: 'click', rightClick: 'click', middleClick: 'click', mouseDown: 'click', mouseUp: 'click', toggleMouse: 'click',
  mouseMove: 'move', moveMouse: 'move', hover: 'move',
  scroll: 'scroll', drag: 'drag',
  invoke: 'a11y', performAction: 'a11y', setValue: 'a11y', selectText: 'a11y', focus: 'a11y',
  getState: 'a11y', listActions: 'a11y', getActionSchema: 'a11y',
  typeText: 'type', paste: 'type',
  pressKey: 'key', sendKeyEvent: 'key', keyDown: 'key', keyUp: 'key',
  getApp: 'app', launchApp: 'app', listApps: 'app', closeApp: 'app', findApps: 'app',
  activate: 'window', show: 'window', listWindows: 'window', getWindow: 'window', focusWindow: 'window',
  resizeWindow: 'window', minimizeWindow: 'window', maximizeWindow: 'window', restoreWindow: 'window', closeWindow: 'window',
  wait: 'wait', sleep: 'wait', getScreenSize: 'other', getDisplayInfo: 'other', getCapabilities: 'other',
})

const OFFICIAL_KIND_LOWER = Object.freeze(Object.fromEntries(
  Object.entries(OFFICIAL_METHOD_KIND).map(([key, value]) => [key.toLowerCase(), value]),
))

const COMMUNITY_KIND = Object.freeze({
  click: 'click', left_click: 'click', right_click: 'click', double_click: 'click',
  move: 'move', mouse_move: 'move', move_mouse: 'move', hover: 'move',
  drag: 'drag', scroll: 'scroll',
  type: 'type', type_text: 'type', typetext: 'type', write: 'type', input: 'type', paste: 'type',
  press: 'key', press_key: 'key', key: 'key', hotkey: 'key', key_press: 'key', send_key: 'key',
  screenshot: 'screenshot', get_screenshot: 'screenshot', capture_screenshot: 'screenshot',
  wait: 'wait', sleep: 'wait', navigate: 'app', open: 'app', launch_app: 'app', launchapp: 'app', app: 'app',
  window: 'window', list_windows: 'window', get_window: 'window', activate: 'window', show: 'window', focus_window: 'window',
  invoke: 'a11y', perform_action: 'a11y', set_value: 'a11y', setvalue: 'a11y', select_text: 'a11y', a11y: 'a11y',
})

const EGO_SUFFIX_KIND = Object.freeze({
  click: 'click', double_click: 'click', right_click: 'click', left_click: 'click', hover: 'move', move: 'move',
  screenshot: 'screenshot', snapshot: 'screenshot', navigate: 'app', goto: 'app', open: 'app', back: 'app',
  scroll: 'scroll', drag: 'drag', type: 'type', fill: 'type', input: 'type', press: 'key', key: 'key', hotkey: 'key',
  select: 'a11y', evaluate: 'other', wait: 'wait',
})

function isObject(v) { return typeof v === 'object' && v !== null && !Array.isArray(v) }
function clamp01(v) { const n = Number(v); if (!Number.isFinite(n)) return null; return Math.min(1, Math.max(0, n)) }
function round4(v) { return Math.round(Number(v) * 10000) / 10000 }
function toMs(value, fallback) {
  if (typeof value === 'number' && Number.isFinite(value)) return value < 1e12 ? Math.round(value * 1000) : Math.round(value)
  if (typeof value === 'string' && value !== '') {
    const n = Date.parse(value)
    if (Number.isFinite(n)) return n
    const num = Number(value)
    if (Number.isFinite(num)) return num < 1e12 ? Math.round(num * 1000) : Math.round(num)
  }
  return fallback
}
function eventTime(ev, fallback) {
  if (!isObject(ev)) return fallback
  return toMs(ev.timestamp ?? ev.time ?? ev.t ?? ev.ts ?? ev.createdAt ?? ev.at, fallback)
}
function safeString(v, max) {
  if (typeof v !== 'string' && typeof v !== 'number') return ''
  return String(v).replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, max || 160)
}
function safeKeyName(value) {
  let raw = ''
  if (typeof value === 'string') raw = value
  else if (Array.isArray(value)) raw = value.map((x) => safeString(x, 24)).filter(Boolean).join('+')
  else if (isObject(value)) raw = safeString(value.key ?? value.name ?? value.code ?? '', 32)
  const cleaned = raw.replace(/[^A-Za-z0-9+_\-./]/g, '').slice(0, 48)
  return cleaned || '组合键'
}
function parseJsonText(text) {
  if (typeof text !== 'string') return null
  const trimmed = text.trim()
  if (trimmed === '') return null
  try { const p = JSON.parse(trimmed); return isObject(p) ? p : null } catch {}
  const start = trimmed.indexOf('{')
  const end = trimmed.lastIndexOf('}')
  if (start >= 0 && end > start) {
    try { const p = JSON.parse(trimmed.slice(start, end + 1)); return isObject(p) ? p : null } catch {}
  }
  return null
}
/** 从工具结果里只提取结构化 JSON（丢弃图片/附件/任意明文）。 */
function resultJson(endData) {
  if (!isObject(endData)) return null
  const candidates = []
  const push = (v) => { if (v !== undefined && v !== null) candidates.push(v) }
  push(endData.structuredContent)
  push(endData.result)
  push(endData.output)
  push(endData.content)
  if (isObject(endData.message)) push(endData.message.content)
  if (Array.isArray(endData.content)) {
    for (const part of endData.content) {
      if (isObject(part) && typeof part.text === 'string') push(part.text)
    }
  }
  for (const c of candidates) {
    if (Array.isArray(c)) {
      for (const part of c) {
        if (isObject(part) && typeof part.text === 'string') {
          const parsed = parseJsonText(part.text)
          if (parsed) return parsed
        }
      }
      continue
    }
    if (isObject(c)) {
      if (Array.isArray(c.content)) {
        for (const part of c.content) {
          if (isObject(part) && typeof part.text === 'string') {
            const parsed = parseJsonText(part.text)
            if (parsed) return parsed
          }
        }
      }
      if (typeof c.text === 'string') { const p = parseJsonText(c.text); if (p) return p }
      return c
    }
    if (typeof c === 'string') { const p = parseJsonText(c); if (p) return p }
  }
  return null
}
function contentText(endData) {
  if (!isObject(endData)) return ''
  const values = [endData.content, endData.result, endData.output, isObject(endData.message) ? endData.message.content : undefined]
  for (const v of values) {
    if (typeof v === 'string') return v
    if (Array.isArray(v)) {
      for (const part of v) if (isObject(part) && typeof part.text === 'string') return part.text
    }
    if (isObject(v) && Array.isArray(v.content)) {
      for (const part of v.content) if (isObject(part) && typeof part.text === 'string') return part.text
    }
  }
  return ''
}
const IDENTIFIER_TOKEN = /^[A-Za-z0-9_.:-]{1,48}$/
function safeIdentifier(raw, fallback) {
  const text = typeof raw === 'string' ? raw.trim() : ''
  return IDENTIFIER_TOKEN.test(text) ? text : fallback
}
function errorCodeOf(data) {
  if (!isObject(data)) return ''
  const message = isObject(data.message) ? data.message : null
  // 仅取脱敏标识符（code/name）；绝不读取或输出 error.message / error.reason。
  const direct = data.error?.code ?? data.errorCode ?? data.code ?? data.error?.name ?? message?.error?.code ?? message?.error?.name
  if (typeof direct === 'string' && direct !== '') return safeIdentifier(direct, 'ERROR')
  if (isObject(data.result)) {
    const inner = data.result.error?.code ?? data.result.errorCode ?? data.result.error
    if (typeof inner === 'string' && inner !== '') return safeIdentifier(inner, 'ERROR')
  }
  return ''
}
function hasErrorFlag(data) {
  if (!isObject(data)) return false
  if (data.isError === true || data.is_error === true || data.error != null) return true
  if (isObject(data.message) && (data.message.isError === true || data.message.is_error === true || data.message.error != null)) return true
  if (isObject(data.result) && (data.result.isError === true || data.result.is_error === true || data.result.error != null)) return true
  return false
}
function sanitizeErrorCode(raw) { return safeIdentifier(raw || '', '') }

export function classifyTool(toolName) {
  const name = typeof toolName === 'string' ? toolName.trim().toLowerCase() : ''
  if (name === '') return null
  if (name === 'cua') return { adapter: 'official-cua', engine: 'desktop', flavor: 'official' }
  if (name.startsWith('ego_') || name.startsWith('ego-') || name === 'ego') return { adapter: 'browser-ego', engine: 'browser', flavor: 'ego' }
  if (name === 'cua_run_code') return { adapter: 'official-cua', engine: 'desktop', flavor: 'shell' }
  if (
    name === 'computer' || name === 'computer_use' || name === 'computer-use' ||
    name === 'dsh-codex-cua' || name === 'codex-cua' || name === 'skydive' ||
    name === 'dsh-skydive' || name.startsWith('dsh-skydive') || name.startsWith('skydive_') ||
    name.startsWith('mcp__cua__') || name.startsWith('mcp_cua_') || name.startsWith('cua_')
  ) return { adapter: 'community-cua', engine: 'desktop', flavor: 'community' }
  if (name.startsWith('mcp__ego') || name.startsWith('ego')) return { adapter: 'browser-ego', engine: 'browser', flavor: 'ego' }
  return null
}

function parseJsonObjectStrict(text) {
  if (typeof text !== 'string') return null
  try {
    const parsed = JSON.parse(text)
    return isObject(parsed) ? parsed : null
  } catch { return null }
}
function normalizeToolArgs(args) {
  // DSH 0.4 tool/call 的 data.arguments 为未解析的原始 JSON 字符串；仅接受合法 JSON 对象，非法/非对象一律容错为空对象。
  let value = args
  for (let depth = 0; depth < 2 && typeof value === 'string'; depth += 1) {
    const parsed = parseJsonObjectStrict(value)
    if (!parsed) return {}
    value = parsed
  }
  if (!isObject(value)) return {}
  if (typeof value.arguments === 'string' && value.method === undefined && value.action === undefined && value.tool === undefined) {
    const inner = parseJsonObjectStrict(value.arguments)
    if (inner) return inner
  }
  return value
}

function addWindow(windows, id, patch) {
  if (!id) return
  const key = String(id)
  const existing = windows.get(key) || { id: key, appName: '', title: '', width: 0, height: 0, bounds: null }
  const next = { ...existing, ...patch }
  if (isObject(patch?.bounds)) {
    const b = patch.bounds
    next.bounds = { x: Number(b.x) || 0, y: Number(b.y) || 0, width: Number(b.width ?? b.w) || 0, height: Number(b.height ?? b.h) || 0 }
    if (!next.width && next.bounds.width) next.width = next.bounds.width
    if (!next.height && next.bounds.height) next.height = next.bounds.height
  }
  if (!next.appName && next.title) next.appName = ''
  windows.set(key, next)
}

function windowDims(windows, windowId, override) {
  const w = windowId ? windows.get(String(windowId)) : undefined
  const width = Number(override?.width) || Number(w?.width) || 1920
  const height = Number(override?.height) || Number(w?.height) || 1080
  return { width: width > 0 ? width : 1920, height: height > 0 ? height : 1080 }
}

function isNormalizedCoords(params) {
  return params?.normalized === true || params?.relative === true
}

function pointFrom(params, dims, relative) {
  if (!isObject(params)) return null
  let x; let y
  if (Array.isArray(params.coordinate) && params.coordinate.length >= 2) { x = params.coordinate[0]; y = params.coordinate[1] }
  else if (isObject(params.coordinate)) { x = params.coordinate.x; y = params.coordinate.y }
  else if (isObject(params.position)) { x = params.position.x; y = params.position.y }
  else { x = params.x ?? params.clientX ?? params.px; y = params.y ?? params.clientY ?? params.py }
  const nxRaw = Number(x); const nyRaw = Number(y)
  if (!Number.isFinite(nxRaw) || !Number.isFinite(nyRaw)) return null
  if (relative) return { nx: round4(clamp01(nxRaw / 1000)), ny: round4(clamp01(nyRaw / 1000)) }
  return { nx: round4(clamp01(nxRaw / dims.width)), ny: round4(clamp01(nyRaw / dims.height)) }
}

function dragPoints(params, dims, relative) {
  if (!isObject(params)) return null
  let fx; let fy; let tx; let ty
  if (Array.isArray(params.start_coordinate)) { fx = params.start_coordinate[0]; fy = params.start_coordinate[1] }
  if (Array.isArray(params.end_coordinate)) { tx = params.end_coordinate[0]; ty = params.end_coordinate[1] }
  if (fx === undefined && isObject(params.from)) { fx = params.from.x; fy = params.from.y }
  if (tx === undefined && isObject(params.to)) { tx = params.to.x; ty = params.to.y }
  if (fx === undefined) { fx = params.fromX ?? params.startX ?? params.from_x ?? fx; fy = params.fromY ?? params.startY ?? params.from_y ?? fy }
  if (tx === undefined) { tx = params.toX ?? params.endX ?? params.to_x ?? tx; ty = params.toY ?? params.endY ?? params.end_y ?? ty }
  const nums = [fx, fy, tx, ty].map(Number)
  if (nums.some((n) => !Number.isFinite(n))) return null
  const conv = (v, total) => relative ? clamp01(v / 1000) : clamp01(v / total)
  return {
    nx: round4(conv(nums[0], dims.width)), ny: round4(conv(nums[1], dims.height)),
    toNx: round4(conv(nums[2], dims.width)), toNy: round4(conv(nums[3], dims.height)),
  }
}

function extractPagePoint(params, json, dims) {
  if (json && isObject(json.cursor) && isObject(json.page)) {
    const page = json.page
    const cursor = json.cursor
    const cx = Number(cursor.x); const cy = Number(cursor.y)
    const w = Number(page.w) || Number(page.pw) || dims.width
    const h = Number(page.h) || dims.height
    const ph = Number(page.ph) || h
    const sy = Number(page.sy) || 0
    if (Number.isFinite(cx) && Number.isFinite(cy)) {
      const nx = cx / (w > 0 ? w : dims.width)
      const relativeNy = (cy - sy) / (h > 0 ? h : dims.height)
      let ny
      if (relativeNy >= 0 && relativeNy <= 1) ny = relativeNy
      else if (ph > h) ny = cy / ph
      else ny = relativeNy
      return { nx: round4(clamp01(nx)), ny: round4(clamp01(ny)) }
    }
  }
  return pointFrom(params, dims, isNormalizedCoords(params))
}

function dedupe(list) { return [...new Set(list)] }

function inferAdapterFromEnd(toolName, endData) {
  const fromName = classifyTool(toolName)
  if (fromName) return fromName
  const args = normalizeToolArgs(endData?.arguments ?? {})
  const action = safeString(args.method ?? args.action ?? '', 32).toLowerCase()
  if (action !== '' && OFFICIAL_METHOD_KIND[action]) return { adapter: 'official-cua', engine: 'desktop', flavor: 'official' }
  return null
}

/**
 * 从原始事件流提取统一涂鸦事件。
 * @param {object} sessionMeta
 * @param {unknown[]} rawEvents
 */
export function extractDoodleSession(sessionMeta, rawEvents) {
  const meta = isObject(sessionMeta) ? sessionMeta : {}
  const list = Array.isArray(rawEvents) ? rawEvents : []
  const id = safeString(meta.id ?? meta.sessionId ?? meta.session_id ?? 'session', 128) || 'session'
  const sessionTitle = safeString(meta.title ?? meta.sessionTitle ?? meta.name ?? '', 140) || '未命名的大肥鱼画室'
  const warnings = []
  const windows = new Map()
  const appHandles = new Map()
  const lastCoords = new Map() // windowId -> 最近一次已知归一化坐标
  const pending = [] // FIFO pending start events
  const rawCalls = [] // {toolName, args, endData, startT, endT, isError, errorCode, flavor}

  let fallbackTime = toMs(meta.createdAt ?? meta.created_at, Date.now())
  let minT = Infinity
  let maxT = -Infinity
  for (const ev of list) {
    if (!isObject(ev)) continue
    const t = eventTime(ev, fallbackTime)
    fallbackTime = t
    const type = safeString(ev.type ?? ev.kind ?? '', 64)
    const data = isObject(ev.data) ? ev.data : isObject(ev.payload) ? ev.payload : {}
    const toolName = safeString(data.name ?? data.toolName ?? data.tool ?? ev.toolName ?? '', 96)
    const message = isObject(data.message) ? data.message : null
    const callId = safeString(
      data.subCallId ?? data.subCallID ?? data.callId ?? data.callID ?? message?.toolCallId ?? message?.callId ?? data.toolCallId ?? data.id ?? ev.callId ?? ev.id ?? '',
      128,
    )

    const isStart = type === 'tool/ptc-dispatch-start' || type === 'tool/call' || type === 'tool/start' || type === 'tool/use'
    const isEnd = type === 'tool/ptc-dispatch' || type === 'tool/result' || type === 'tool/end' || type === 'tool/outcome'
    if (isStart) {
      const args = normalizeToolArgs(data.arguments ?? data.input ?? data.args ?? data.params ?? {})
      pending.push({ toolName, args, callId, startT: t, raw: ev })
      continue
    }
    if (isEnd) {
      let idx = -1
      if (callId !== '') idx = pending.findIndex((p) => p.callId !== '' && p.callId === callId)
      if (idx < 0 && toolName !== '') idx = pending.findIndex((p) => p.toolName.toLowerCase() === toolName.toLowerCase())
      if (idx < 0 && pending.length > 0) idx = 0
      const start = idx >= 0 ? pending.splice(idx, 1)[0] : { toolName, args: normalizeToolArgs(data.arguments ?? data.input ?? {}), callId, startT: t }
      const name = start.toolName || toolName
      const endArgs = normalizeToolArgs(data.arguments ?? data.input ?? {})
      const args = Object.keys(start.args).length > 0 ? start.args : endArgs
      // DSH 0.4 tool/result：content / isError / toolCallId 位于 data.message 内；兼容旧版顶层字段。
      const endData = {
        ...data,
        ...(message ? {
          content: data.content ?? message.content,
          isError: data.isError === true || message.isError === true || message.is_error === true,
          ...(message.toolCallId !== undefined ? { toolCallId: message.toolCallId } : {}),
          ...(data.error === undefined && message.error !== undefined ? { error: message.error } : {}),
        } : {}),
        ...(toolName === '' && name !== '' ? { name } : {}),
      }
      const cls = inferAdapterFromEnd(name, endData) || { adapter: 'unknown', engine: 'desktop', flavor: 'unknown' }
      rawCalls.push({
        toolName: name, args, endData, startT: start.startT, endT: t,
        isError: hasErrorFlag(endData), errorCode: errorCodeOf(endData),
        cls, callId: start.callId || callId,
      })
      if (t < minT) minT = t
      if (t > maxT) maxT = t
    }
  }
  for (const start of pending) {
    const cls = inferAdapterFromEnd(start.toolName, {}) || null
    if (!cls) continue
    rawCalls.push({ toolName: start.toolName, args: start.args, endData: {}, startT: start.startT, endT: start.startT, isError: false, errorCode: '', cls })
    if (start.startT < minT) minT = start.startT
    if (start.startT > maxT) maxT = start.startT
  }
  rawCalls.sort((a, b) => a.startT - b.startT)

  let shellCount = 0
  const events = []
  for (const call of rawCalls) {
    try {
      const ev = processCall(call, { windows, appHandles, lastCoords })
      if (ev === 'SHELL') { shellCount += 1; continue }
      if (ev) events.push(ev)
    } catch (error) {
      warnings.push('解析工具事件失败：' + safeString(error?.message || error, 120))
    }
  }
  if (shellCount > 0 && events.length === 0) {
    warnings.push('只观察到 cua_run_code 外壳，未发现可绘制的 CUA 子事件')
  }

  events.sort((a, b) => a.t - b.t)
  events.forEach((ev, index) => { ev.seq = index + 1 })
  const adapters = dedupe(events.map((e) => e.adapter))
  const apps = dedupe(events.map((e) => e.appName).filter(Boolean))
  for (const w of windows.values()) if (w.appName) apps.push(w.appName)
  const createdAtRaw = meta.createdAt ?? meta.created_at ?? meta.created ?? (Number.isFinite(minT) ? minT : Date.now())
  const createdAt = toMs(createdAtRaw, Date.now())
  const durationMs = Number.isFinite(minT) && Number.isFinite(maxT) ? Math.max(0, Math.round(maxT - minT)) : 0
  const windowList = [...windows.values()].map((w) => ({
    id: w.id, app: w.appName || '', title: w.title || '', width: w.width || 0, height: w.height || 0,
  }))
  for (const ev of events) {
    if (!ev.windowId) continue
    if (!windowList.some((w) => w.id === ev.windowId)) {
      windowList.push({ id: ev.windowId, app: ev.appName || '', title: '', width: 0, height: 0 })
    }
  }
  return {
    id, sessionTitle, createdAt, updatedAt: toMs(meta.updatedAt ?? meta.updated_at, createdAt),
    durationMs, events, windows: windowList, apps: dedupe(apps), adapters, warnings: dedupe(warnings),
  }
}

function processCall(call, state) {
  const { windows, appHandles, lastCoords } = state
  const { toolName, args, endData, startT, endT, isError, errorCode, cls } = call
  const lowerName = String(toolName || '').toLowerCase()
  if (cls?.flavor === 'shell') return 'SHELL'
  if (!cls || cls.adapter === 'unknown') return null
  const actionRaw = safeString(args.method ?? args.action ?? args.operation ?? args.command ?? '', 64)
  let action = actionRaw.toLowerCase().replace(/[\s-]+/g, '_')
  const params = isObject(args.params) ? args.params : isObject(args.arguments) ? args.arguments : args
  const json = resultJson(endData)
  if (cls.flavor === 'ego') {
    if (action === '') action = lowerName.replace(/^mcp__ego[_-]?/, '').replace(/^ego[_-]?/, '').replace(/[\s-]+/g, '_')
  } else if (cls.flavor === 'community' && action === '') {
    action = lowerName.replace(/^mcp__cua__/, '').replace(/^mcp_cua_/, '').replace(/^dsh-codex-cua[_:]?/, '').replace(/^dsh-skydive[_:]?/, '').replace(/^skydive[_:]?/, '')
  } else if (cls.flavor === 'official' && action === '') {
    action = 'unknown'
  }
  const rawMethod = safeIdentifier(actionRaw || action, 'unknown')
  let kind = 'other'
  if (cls.flavor === 'ego') kind = EGO_SUFFIX_KIND[action] || 'other'
  else if (cls.flavor === 'community') kind = COMMUNITY_KIND[action] || OFFICIAL_KIND_LOWER[action] || 'other'
  else kind = OFFICIAL_KIND_LOWER[action] || 'other'

  // 窗口与 App 映射更新（仅元数据，不输出截图内容）
  const appHandle = safeString(params.appHandle ?? params.app_handle ?? params.handle ?? args.appHandle ?? '', 80)
  let appName = safeString(params.appName ?? params.app_name ?? params.application ?? params.app ?? args.appName ?? args.app ?? '', 80)
  if (appHandle && appName) appHandles.set(appHandle, appName)
  if (!appName && appHandle && appHandles.has(appHandle)) appName = appHandles.get(appHandle)
  let windowIdRaw = params.windowId ?? params.window_id ?? params.window ?? params.windowHandle ?? args.windowId ?? json?.windowId ?? ''
  let windowId = windowIdRaw === '' || windowIdRaw === undefined || windowIdRaw === null ? '' : safeString(windowIdRaw, 80)
  if (kind === 'app' || kind === 'window') {
    if (json) {
      const jHandle = safeString(json.appHandle ?? json.handle ?? json.app?.handle ?? '', 80)
      const jName = safeString(json.appName ?? json.app?.name ?? json.name ?? json.title ?? '', 80)
      if (jHandle && jName) appHandles.set(jHandle, jName)
      if (!appName && jName) appName = jName
      if (json.windowId !== undefined && windowId === '') windowId = safeString(json.windowId, 80)
    }
    if (kind === 'app' && (action === 'launchapp' || action === 'launch_app' || action === 'open')) {
      // launchApp 参数里通常带 appName 或 appHandle，已处理
    }
  }
  if (!windowId) windowId = cls.engine === 'browser' ? 'browser' : 'desktop'
  if (!appName) {
    const existing = windows.get(windowId)
    appName = existing?.appName || (cls.engine === 'browser' ? '浏览器' : '桌面')
  }
  addWindow(windows, windowId, { appName })
  if (windowIdRaw !== '' && windowIdRaw !== undefined && windowIdRaw !== null) {
    // keep original windowId association
  }

  const base = {
    adapter: cls.adapter, engine: cls.engine, kind, rawMethod, windowId, appName,
    hasCoord: false, nx: null, ny: null, toNx: null, toNy: null, deltaX: 0, deltaY: 0, charCount: 0,
    isError: Boolean(isError), errorCode: sanitizeErrorCode(errorCode), whaleMood: '', caption: '',
    t: startT, durationMs: Math.max(0, Math.round((endT || startT) - startT)),
  }

  if (kind === 'screenshot') {
    const jsonObj = json || (() => { const p = parseJsonText(contentText(endData)); return p })()
    const shotWindow = safeString(jsonObj?.windowId ?? windowIdRaw ?? windowId, 80) || windowId
    const pxW = Number(jsonObj?.pixelWidth ?? jsonObj?.width ?? jsonObj?.image?.attachment?.width) || 0
    const pxH = Number(jsonObj?.pixelHeight ?? jsonObj?.height ?? jsonObj?.image?.attachment?.height) || 0
    const bounds = isObject(jsonObj?.bounds) ? jsonObj.bounds : (Number(jsonObj?.x) || Number(jsonObj?.y)) ? { x: jsonObj.x, y: jsonObj.y, width: pxW, height: pxH } : null
    addWindow(windows, shotWindow, {
      appName: appName || windows.get(shotWindow)?.appName || '',
      title: windows.get(shotWindow)?.title || '',
      ...(pxW > 0 ? { width: pxW } : {}), ...(pxH > 0 ? { height: pxH } : {}),
      ...(bounds ? { bounds } : {}),
    })
    base.windowId = shotWindow
    base.appName = windows.get(shotWindow)?.appName || appName
    if (isObject(jsonObj?.page)) {
      const pw = Number(jsonObj.page.pw ?? jsonObj.page.w) || 0
      const ph = Number(jsonObj.page.ph ?? jsonObj.page.h) || 0
      if (pw > 0 && ph > 0) addWindow(windows, shotWindow, { width: pw, height: ph })
    }
    base.caption = '咔嚓！给「' + base.appName + '」截了张参考画布'
    return base
  }

  if (kind === 'click' || kind === 'move' || kind === 'scroll') {
    let pt = null
    const dimsForPoint = cls.flavor === 'ego'
      ? windowDims(windows, windowId)
      : windowDims(windows, windowId, { width: Number(params.width ?? args.width) || 0, height: Number(params.height ?? args.height) || 0 })
    const moveBy = params.moveBy === true || args.moveBy === true
    if (kind === 'move' && moveBy) {
      // DSH 0.4 相对位移：x/y 为有符号像素位移，从该窗口最近已知归一化坐标（默认画面中心）累加后再 clamp01。
      const dx = Number(params.x ?? params.dx)
      const dyPx = Number(params.y ?? params.dy)
      if (Number.isFinite(dx) && Number.isFinite(dyPx)) {
        const prev = lastCoords?.get(windowId) || { nx: 0.5, ny: 0.5 }
        pt = {
          nx: round4(clamp01(prev.nx + dx / dimsForPoint.width)),
          ny: round4(clamp01(prev.ny + dyPx / dimsForPoint.height)),
        }
      }
    } else if (cls.flavor === 'ego') {
      pt = extractPagePoint(params, json, dimsForPoint)
      if (!pt) pt = pointFrom(params, dimsForPoint, isNormalizedCoords(params))
    } else {
      pt = pointFrom(params, dimsForPoint, isNormalizedCoords(params))
      if (!pt && isObject(json) && isObject(json.cursor) && Number.isFinite(Number(json.cursor.x)) && Number.isFinite(Number(json.cursor.y))) {
        pt = { nx: round4(clamp01(Number(json.cursor.x) / dimsForPoint.width)), ny: round4(clamp01(Number(json.cursor.y) / dimsForPoint.height)) }
      }
    }
    if (pt && pt.nx !== null && pt.ny !== null) {
      base.hasCoord = true; base.nx = pt.nx; base.ny = pt.ny
      if (lastCoords) lastCoords.set(windowId, { nx: pt.nx, ny: pt.ny })
    }
    if (kind === 'scroll') {
      const resolveScrollDelta = (legacyRaw, linesRaw) => {
        if (legacyRaw !== undefined && legacyRaw !== null && Number.isFinite(Number(legacyRaw))) {
          return Math.max(-100000, Math.min(100000, Math.round(Number(legacyRaw))))
        }
        // DSH 0.4 scroll：deltaLinesX / deltaLinesY 为 -10..10 整数行，映射为有符号像素滚动量（120px/行）。
        const lines = Number(linesRaw)
        if (!Number.isFinite(lines) || lines === 0) return 0
        const clamped = Math.max(-10, Math.min(10, lines))
        const px = Math.round(clamped * 120)
        return px === 0 ? (Math.sign(clamped) || 1) : px
      }
      base.deltaX = resolveScrollDelta(
        params.deltaX ?? params.delta_x ?? params.scrollX ?? params.scroll_x ?? json?.deltaX,
        params.deltaLinesX ?? params.delta_lines_x ?? json?.deltaLinesX,
      )
      base.deltaY = resolveScrollDelta(
        params.deltaY ?? params.delta_y ?? params.scrollY ?? params.scroll_y ?? params.delta ?? params.amount ?? json?.deltaY,
        params.deltaLinesY ?? params.delta_lines_y ?? json?.deltaLinesY,
      )
      if (base.deltaY === 0 && base.deltaX !== 0) {
        base.caption = base.deltaX < 0 ? '往左横滑了一段，画纸沙沙响' : '往右横滑了一段，画纸沙沙响'
      } else {
        base.caption = base.deltaY < 0 ? '往上翻了一页，画纸沙沙响' : '顺着页面往下滑了一段'
      }
    } else if (kind === 'click') {
      base.caption = '在「' + base.appName + '」上戳了一下'
    } else {
      base.caption = '在「' + base.appName + '」里游来游去'
    }
    if (base.isError) base.caption = '碰壁了：' + (base.errorCode || '操作没成功')
    return base
  }

  if (kind === 'drag') {
    let pts = null
    if (cls.flavor === 'ego') {
      const dims = windowDims(windows, windowId)
      pts = dragPoints(params, dims, isNormalizedCoords(params))
    } else {
      const dims = windowDims(windows, windowId, { width: Number(params.width ?? args.width) || 0, height: Number(params.height ?? args.height) || 0 })
      pts = dragPoints(params, dims, isNormalizedCoords(params))
    }
    if (pts) {
      base.hasCoord = true; base.nx = pts.nx; base.ny = pts.ny; base.toNx = pts.toNx; base.toNy = pts.toNy
      if (lastCoords && pts.toNx !== null && pts.toNy !== null) lastCoords.set(windowId, { nx: pts.toNx, ny: pts.toNy })
    }
    base.caption = '拖着画笔在「' + base.appName + '」上涂了一大笔'
    if (base.isError) base.caption = '碰壁了：' + (base.errorCode || '拖拽没成功')
    return base
  }

  if (kind === 'type') {
    const rawText = params.text ?? params.value ?? params.content ?? params.input ?? args.text ?? ''
    base.charCount = typeof rawText === 'string' ? rawText.length : 0
    base.caption = base.charCount > 0 ? '噼里啪啦打了 ' + base.charCount + ' 个字（内容保密哦）' : '咔哒咔哒敲了几下键盘'
    if (action === 'paste') base.caption = '偷偷粘贴了 ' + base.charCount + ' 个字符（绝不偷看）'
    if (base.isError) base.caption = '碰壁了：' + (base.errorCode || '输入没成功')
    return base
  }

  if (kind === 'key') {
    const modifiersRaw = params.modifiers ?? args.modifiers
    const baseKeyInput = params.key ?? params.keys ?? params.combo ?? params.accelerator ?? params.keyName ?? params.name
    const keyInput = Array.isArray(modifiersRaw) && modifiersRaw.length > 0
      ? [...modifiersRaw, ...(Array.isArray(baseKeyInput) ? baseKeyInput : baseKeyInput === undefined || baseKeyInput === null ? [] : [baseKeyInput])]
      : baseKeyInput
    const keyName = safeKeyName(keyInput)
    base.caption = '按下了一串神秘组合键 ' + keyName
    if (base.isError) base.caption = '碰壁了：' + (base.errorCode || '按键没成功')
    return base
  }

  if (kind === 'a11y') {
    base.caption = (action === 'setvalue' || action === 'set_value') ? '给控件施展了「自动填充」魔法' : '戳了戳界面上的小控件'
    if (base.isError) base.caption = '碰壁了：' + (base.errorCode || '控件不理它')
    return base
  }

  if (kind === 'app') {
    base.caption = action === 'launchapp' || action === 'launch_app' || action === 'open' ? '打开了「' + base.appName + '」' : '打量着「' + base.appName + '」'
    if (cls.engine === 'browser' && (action === 'navigate' || action === 'goto')) base.caption = '浏览器游到了一个新页面'
    if (base.isError) base.caption = '碰壁了：' + (base.errorCode || '打不开应用')
    return base
  }

  if (kind === 'window') {
    const title = safeString(json?.title ?? params.title ?? '', 80)
    const bounds = isObject(json?.bounds) ? json.bounds : isObject(params.bounds) ? params.bounds : null
    addWindow(windows, windowId, {
      appName: base.appName, ...(title ? { title } : {}),
      ...(bounds ? { bounds } : {}),
      ...(Number(json?.width) > 0 ? { width: Number(json.width) } : {}),
      ...(Number(json?.height) > 0 ? { height: Number(json.height) } : {}),
    })
    base.caption = '整理了一下「' + base.appName + '」的小窗口'
    if (base.isError) base.caption = '碰壁了：' + (base.errorCode || '窗口不听话')
    return base
  }

  if (kind === 'wait') {
    base.caption = '停笔发了会儿呆，假装在构思'
    return base
  }

  base.caption = '做了个小动作（' + rawMethod + '）'
  if (base.isError) base.caption = '碰壁了：' + (base.errorCode || '动作失败')
  return base
}

export { OFFICIAL_METHOD_KIND, EGO_SUFFIX_KIND }
