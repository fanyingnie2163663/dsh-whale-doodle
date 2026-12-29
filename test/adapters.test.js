import test from 'node:test'
import assert from 'node:assert/strict'
import { extractDoodleSession, OFFICIAL_METHOD_KIND, classifyTool } from '../lib/adapters.js'

const SECRET = 'SUPER_SECRET_TYPED_TEXT_9x9'
function ts(n) { return new Date(1700000000000 + n).toISOString() }
function run(events, meta = {}) { return extractDoodleSession({ id: 's-official', title: '官方测试会话', createdAt: 1700000000000, ...meta }, events) }

test('官方 CUA：截图尺寸、相对/绝对坐标归一化、起止配对时长', () => {
  const shotResult = JSON.stringify({ pixelWidth: 2000, pixelHeight: 1000, windowId: 'w1', bounds: { x: 0, y: 0, width: 2000, height: 1000 }, coordinateSpace: 'screenshot-pixels' })
  const events = [
    { type: 'tool/ptc-dispatch-start', timestamp: ts(0), data: { name: 'cua', arguments: { method: 'launchApp', params: { appHandle: 'h1', appName: '画图' } } } },
    { type: 'tool/ptc-dispatch', timestamp: ts(100), data: { name: 'cua', content: [{ type: 'text', text: '{"appHandle":"h1","appName":"画图"}' }] } },
    { type: 'tool/ptc-dispatch-start', timestamp: ts(200), data: { name: 'cua', arguments: { method: 'screenshot', params: { windowId: 'w1', appHandle: 'h1' } } } },
    { type: 'tool/ptc-dispatch', timestamp: ts(500), data: { name: 'cua', content: [{ type: 'text', text: shotResult }, { type: 'image', attachmentId: 'att-secret-123', data: 'base64...' }] } },
    { type: 'tool/call', timestamp: ts(600), data: { name: 'cua', arguments: { method: 'click', params: { x: 500, y: 250, relative: true, windowId: 'w1' } } } },
    { type: 'tool/result', timestamp: ts(1800), data: { name: 'cua', content: [{ type: 'text', text: '{"ok":true}' }] } },
    { type: 'tool/call', timestamp: ts(1900), data: { name: 'cua', arguments: { method: 'click', params: { x: 1000, y: 750, windowId: 'w1' } } } },
    { type: 'tool/result', timestamp: ts(2000), data: { name: 'cua', content: [{ type: 'text', text: '{"ok":true}' }] } },
    { type: 'tool/call', timestamp: ts(2100), data: { name: 'cua', arguments: { method: 'drag', params: { fromX: 0, fromY: 0, toX: 2000, toY: 1000, windowId: 'w1' } } } },
    { type: 'tool/result', timestamp: ts(2300), data: { name: 'cua', content: [] } },
    { type: 'tool/call', timestamp: ts(2400), data: { name: 'cua', arguments: { method: 'scroll', params: { x: 500, y: 500, deltaY: 120, windowId: 'w1' } } } },
    { type: 'tool/result', timestamp: ts(2500), data: { name: 'cua', content: [] } },
  ]
  const out = run(events)
  assert.equal(out.id, 's-official')
  assert.equal(out.adapters[0], 'official-cua')
  assert.ok(out.windows.some((w) => w.id === 'w1' && w.width === 2000 && w.height === 1000 && w.app === '画图'))
  const clicks = out.events.filter((e) => e.rawMethod === 'click')
  assert.equal(clicks.length, 2)
  assert.equal(clicks[0].nx, 0.5)
  assert.equal(clicks[0].ny, 0.25)
  assert.equal(clicks[0].durationMs, 1200)
  assert.equal(clicks[1].nx, 0.5)
  assert.equal(clicks[1].ny, 0.75)
  const drag = out.events.find((e) => e.kind === 'drag')
  assert.equal(drag.toNx, 1)
  assert.equal(drag.toNy, 1)
  const scroll = out.events.find((e) => e.kind === 'scroll')
  assert.equal(scroll.deltaY, 120)
  assert.ok(out.events.every((e) => e.engine === 'desktop'))
})

test('隐私红线：typeText/paste 仅输出 charCount，不含明文、attachmentId、图片 base64', () => {
  const events = [
    { type: 'tool/call', timestamp: ts(0), data: { name: 'cua', arguments: { method: 'typeText', params: { text: SECRET, windowId: 'w1' } } } },
    { type: 'tool/result', timestamp: ts(50), data: { name: 'cua', content: [{ type: 'text', text: '{"echo":"' + SECRET + '"}' }] } },
    { type: 'tool/call', timestamp: ts(100), data: { name: 'cua', arguments: { method: 'paste', params: { text: SECRET + '!', windowId: 'w1' } } } },
    { type: 'tool/result', timestamp: ts(150), data: { name: 'cua', content: [] } },
    { type: 'tool/call', timestamp: ts(200), data: { name: 'cua', arguments: { method: 'setValue', params: { windowId: 'w1', value: SECRET } } } },
    { type: 'tool/result', timestamp: ts(250), data: { name: 'cua', content: [] } },
    { type: 'tool/call', timestamp: ts(300), data: { name: 'cua', arguments: { method: 'pressKey', params: { key: 'Ctrl+R' } } } },
    { type: 'tool/result', timestamp: ts(350), data: { name: 'cua', content: [] } },
    { type: 'tool/call', timestamp: ts(400), data: { name: 'cua', arguments: { method: 'screenshot', params: { windowId: 'w1' } } } },
    { type: 'tool/result', timestamp: ts(450), data: { name: 'cua', content: [{ type: 'text', text: '{"pixelWidth":800,"pixelHeight":600}' }, { type: 'image', attachmentId: 'att-secret-999', data: 'data:image/png;base64,AAAA' }] } },
  ]
  const out = run(events, { id: 'privacy' })
  const json = JSON.stringify(out)
  assert.equal(json.includes(SECRET), false)
  assert.equal(json.includes('attachmentId'), false)
  assert.equal(json.includes('att-secret'), false)
  assert.equal(json.includes('base64'), false)
  const typed = out.events.filter((e) => e.kind === 'type')
  assert.equal(typed.length, 2)
  assert.equal(typed[0].charCount, SECRET.length)
  assert.equal(typed[1].charCount, SECRET.length + 1)
  const a11y = out.events.find((e) => e.kind === 'a11y')
  assert.equal(a11y.charCount, 0)
  const key = out.events.find((e) => e.kind === 'key')
  assert.match(key.caption, /Ctrl\+R/)
  assert.equal('text' in key, false)
})

test('官方 CUA：报错 USER_ACTIVE 标记 bonk，并保留脱敏 errorCode', () => {
  const events = [
    { type: 'tool/call', timestamp: ts(0), data: { name: 'cua', arguments: { method: 'click', params: { x: 100, y: 100, windowId: 'w1' } } } },
    { type: 'tool/result', timestamp: ts(100), data: { name: 'cua', isError: true, error: { code: 'USER_ACTIVE', message: 'user is moving mouse ' + SECRET }, content: [] } },
  ]
  const out = run(events, { id: 'bonk' })
  const ev = out.events[0]
  assert.equal(ev.isError, true)
  assert.equal(ev.errorCode, 'USER_ACTIVE')
  assert.equal(JSON.stringify(out).includes(SECRET), false)
})

test('官方 31 个 method 映射完整', () => {
  const keys = Object.keys(OFFICIAL_METHOD_KIND)
  assert.ok(keys.length >= 31)
  for (const method of ['screenshot', 'click', 'mouseMove', 'scroll', 'drag', 'invoke', 'performAction', 'setValue', 'selectText', 'typeText', 'paste', 'pressKey', 'sendKeyEvent', 'getApp', 'launchApp', 'activate', 'show', 'listWindows']) {
    assert.ok(typeof OFFICIAL_METHOD_KIND[method] === 'string', 'missing ' + method)
    assert.notEqual(OFFICIAL_METHOD_KIND[method], 'other')
  }
})

test('社区 CUA 适配器：skydive / codex-cua / mcp__cua__ / computer 与 coordinate 约定', () => {
  assert.equal(classifyTool('dsh-skydive')?.adapter, 'community-cua')
  assert.equal(classifyTool('skydive_click')?.adapter, 'community-cua')
  assert.equal(classifyTool('dsh-codex-cua')?.adapter, 'community-cua')
  assert.equal(classifyTool('mcp__cua__click')?.adapter, 'community-cua')
  assert.equal(classifyTool('computer')?.adapter, 'community-cua')
  assert.equal(classifyTool('computer_use')?.adapter, 'community-cua')
  const events = [
    { type: 'tool/call', timestamp: ts(0), data: { name: 'skydive_click', arguments: { action: 'click', coordinate: [250, 750], width: 1000, height: 1000 } } },
    { type: 'tool/result', timestamp: ts(10), data: { content: [] } },
    { type: 'tool/call', timestamp: ts(20), data: { name: 'dsh-codex-cua', arguments: { action: 'drag', start_coordinate: [0, 0], end_coordinate: [500, 500], width: 1000, height: 1000 } } },
    { type: 'tool/result', timestamp: ts(30), data: { content: [] } },
    { type: 'tool/call', timestamp: ts(40), data: { name: 'mcp__cua__type', arguments: { text: SECRET } } },
    { type: 'tool/result', timestamp: ts(50), data: { content: [] } },
    { type: 'tool/call', timestamp: ts(60), data: { name: 'computer', arguments: { action: 'mouse_move', x: 960, y: 540 } } },
    { type: 'tool/result', timestamp: ts(70), data: { content: [] } },
  ]
  const out = run(events, { id: 'community' })
  assert.equal(out.events.length, 4)
  assert.ok(out.events.every((e) => e.adapter === 'community-cua'))
  const click = out.events.find((e) => e.kind === 'click')
  assert.equal(click.nx, 0.25)
  assert.equal(click.ny, 0.75)
  const drag = out.events.find((e) => e.kind === 'drag')
  assert.equal(drag.toNx, 0.5)
  assert.equal(drag.toNy, 0.5)
  const typed = out.events.find((e) => e.kind === 'type')
  assert.equal(typed.charCount, SECRET.length)
  const move = out.events.find((e) => e.kind === 'move')
  assert.equal(move.nx, 0.5)
  assert.equal(move.ny, 0.5)
  assert.equal(JSON.stringify(out).includes(SECRET), false)
})

test('ego_* 浏览器引擎：整页滚动坐标稳健归一化且不越界', () => {
  const pageJson = (cursor, page = { w: 1280, h: 800, sx: 0, sy: 0, pw: 1280, ph: 2000 }) => JSON.stringify({ page, cursor })
  const events = [
    { type: 'tool/call', timestamp: ts(0), data: { name: 'ego_click', arguments: {} } },
    { type: 'tool/result', timestamp: ts(40), data: { content: [{ type: 'text', text: pageJson({ x: 640, y: 1200 }) }] } },
    { type: 'tool/call', timestamp: ts(100), data: { name: 'ego_scroll', arguments: {} } },
    { type: 'tool/result', timestamp: ts(140), data: { content: [{ type: 'text', text: pageJson({ x: 320, y: 600 }, { w: 1280, h: 800, sx: 0, sy: 400, pw: 1280, ph: 2000 }) }] } },
    { type: 'tool/call', timestamp: ts(200), data: { name: 'ego_type', arguments: { text: SECRET } } },
    { type: 'tool/result', timestamp: ts(240), data: { content: [{ type: 'text', text: '{"ok":true}' }] } },
    { type: 'tool/call', timestamp: ts(300), data: { name: 'ego_screenshot', arguments: {} } },
    { type: 'tool/result', timestamp: ts(340), data: { content: [{ type: 'text', text: '{"page":{"w":1280,"h":800,"pw":1280,"ph":3000}}' }, { type: 'image', attachmentId: 'ego-att', data: SECRET }] } },
    { type: 'tool/call', timestamp: ts(400), data: { name: 'ego_press', arguments: { key: 'Enter' } } },
    { type: 'tool/result', timestamp: ts(440), data: { content: [] } },
  ]
  const out = run(events, { id: 'ego' })
  assert.ok(out.events.every((e) => e.adapter === 'browser-ego' && e.engine === 'browser'))
  const click = out.events.find((e) => e.kind === 'click')
  assert.equal(click.nx, 0.5)
  assert.ok(click.ny >= 0 && click.ny <= 1)
  assert.equal(click.ny, 0.6)
  const scroll = out.events.find((e) => e.kind === 'scroll')
  assert.equal(scroll.nx, 0.25)
  assert.ok(scroll.ny >= 0 && scroll.ny <= 1)
  assert.equal(scroll.ny, 0.25)
  const typed = out.events.find((e) => e.kind === 'type')
  assert.equal(typed.charCount, SECRET.length)
  const press = out.events.find((e) => e.kind === 'key')
  assert.match(press.caption, /Enter/)
  const json = JSON.stringify(out)
  assert.equal(json.includes(SECRET), false)
  assert.equal(json.includes('attachmentId'), false)
})

test('官方 CUA：DSH 0.4 事件流（字符串 arguments、嵌套 message、subCallId 乱序、normalized、deltaLinesY、moveBy、新 method 与隐私）', () => {
  const REASON_SECRET = 'REASON_SECRET_SHOULD_NOT_LEAK_42'
  const IMG_SECRET = 'BASE64_IMG_SECRET_DO_NOT_LEAK'
  const args = (obj) => JSON.stringify(obj)
  const resultEvent = (t, callId, text, opts = {}) => ({
    type: 'tool/result',
    timestamp: ts(t),
    data: {
      turn: 1,
      step: 1,
      message: {
        id: 'msg-' + callId,
        role: 'tool',
        toolCallId: callId,
        content: opts.content !== undefined ? opts.content : text === undefined ? [] : [{ type: 'text', text }],
        ...(opts.isError ? { isError: true } : {}),
        source: 'cua',
      },
      ...(opts.error ? { error: opts.error } : {}),
    },
  })
  const callEvent = (t, callId, method, params) => ({
    type: 'tool/call',
    timestamp: ts(t),
    data: { turn: 1, step: 1, callId, name: 'cua', arguments: args({ method, params }) },
  })
  const events = [
    callEvent(0, 'c-launch', 'launchApp', { appHandle: 'h1', appName: '画图' }),
    resultEvent(50, 'c-launch', '{"appHandle":"h1","appName":"画图"}'),
    callEvent(100, 'c-shot', 'screenshot', { windowId: 'w1', appHandle: 'h1' }),
    resultEvent(150, 'c-shot', undefined, {
      content: [
        { type: 'text', text: '{"pixelWidth":2000,"pixelHeight":1000,"windowId":"w1","coordinateSpace":"screenshot-pixels"}' },
        { type: 'image', attachmentId: 'att-dsh04-secret', data: 'data:image/png;base64,' + IMG_SECRET },
      ],
    }),
    callEvent(200, 'c-mv1', 'mouseMove', { windowId: 'w1', moveBy: true, x: 200, y: 100 }),
    resultEvent(220, 'c-mv1'),
    callEvent(300, 'c-mv2', 'mouseMove', { windowId: 'w1', moveBy: true, x: -200, y: -250 }),
    resultEvent(320, 'c-mv2'),
    callEvent(400, 'c-click', 'click', { windowId: 'w1', normalized: true, x: 500, y: 250 }),
    resultEvent(450, 'c-click', '{"ok":true}'),
    callEvent(500, 'c-toggle', 'toggleMouse', { windowId: 'w1', button: 'left' }),
    resultEvent(520, 'c-toggle'),
    callEvent(600, 'c-scroll1', 'scroll', { windowId: 'w1', normalized: true, x: 500, y: 500, deltaLinesX: 0, deltaLinesY: 3 }),
    resultEvent(620, 'c-scroll1'),
    callEvent(700, 'c-scroll2', 'scroll', { windowId: 'w1', normalized: true, x: 500, y: 500, deltaLinesX: -2, deltaLinesY: -2 }),
    resultEvent(720, 'c-scroll2'),
    callEvent(750, 'c-scroll3', 'scroll', { windowId: 'w1', normalized: true, x: 500, y: 500, deltaLinesX: 4, deltaLinesY: 0 }),
    resultEvent(770, 'c-scroll3'),
    callEvent(800, 'c-key', 'pressKey', { key: 'r', modifiers: ['Ctrl', 'Shift'] }),
    resultEvent(820, 'c-key'),
    {
      type: 'tool/ptc-dispatch-start', timestamp: ts(900),
      data: { rootCallId: 'root-1', parentCallId: 'root-1', subCallId: 'sub-click-A', name: 'cua', arguments: args({ method: 'click', params: { windowId: 'w1', normalized: true, x: 200, y: 300 } }) },
    },
    {
      type: 'tool/ptc-dispatch-start', timestamp: ts(1000),
      data: { rootCallId: 'root-1', parentCallId: 'root-1', subCallId: 'sub-click-B', name: 'cua', arguments: args({ method: 'click', params: { windowId: 'w1', normalized: true, x: 800, y: 700 } }) },
    },
    {
      type: 'tool/ptc-dispatch', timestamp: ts(1050),
      data: { rootCallId: 'root-1', parentCallId: 'root-1', subCallId: 'sub-click-B', name: 'cua', content: [{ type: 'text', text: '{"ok":true}' }], isError: false },
    },
    {
      type: 'tool/ptc-dispatch', timestamp: ts(1400),
      data: { rootCallId: 'root-1', parentCallId: 'root-1', subCallId: 'sub-click-A', name: 'cua', content: [] },
    },
    callEvent(1500, 'c-type', 'typeText', { windowId: 'w1', text: SECRET }),
    resultEvent(1550, 'c-type', JSON.stringify({ echo: SECRET })),
    callEvent(1600, 'c-err', 'click', { windowId: 'w1', x: 10, y: 10 }),
    resultEvent(1650, 'c-err', 'boom ' + REASON_SECRET, {
      isError: true,
      error: { name: 'UserActiveError', code: 'USER_ACTIVE', reason: REASON_SECRET },
    }),
    { type: 'tool/call', timestamp: ts(1700), data: { turn: 1, step: 9, callId: 'c-bad', name: 'cua', arguments: '{not valid json' } },
    resultEvent(1720, 'c-bad'),
    { type: 'tool/call', timestamp: ts(1750), data: { turn: 1, step: 10, callId: 'c-arr', name: 'cua', arguments: '[1,2,3]' } },
    resultEvent(1770, 'c-arr'),
  ]
  const out = run(events, { id: 'dsh-04' })
  const clickEvents = out.events.filter((e) => e.rawMethod === 'click')
  const normalizedClick = clickEvents.find((e) => e.nx === 0.5 && e.ny === 0.25)
  assert.ok(normalizedClick)
  assert.equal(normalizedClick.kind, 'click')
  const moves = out.events.filter((e) => e.rawMethod === 'mouseMove')
  assert.equal(moves.length, 2)
  assert.equal(moves[0].nx, 0.6)
  assert.equal(moves[0].ny, 0.6)
  assert.equal(moves[1].nx, 0.5)
  assert.equal(moves[1].ny, 0.35)
  const scrolls = out.events.filter((e) => e.rawMethod === 'scroll')
  assert.equal(scrolls.length, 3)
  assert.equal(scrolls[0].deltaX, 0)
  assert.equal(scrolls[0].deltaY, 360)
  assert.equal(scrolls[1].deltaX, -240)
  assert.equal(scrolls[1].deltaY, -240)
  assert.equal(scrolls[2].deltaX, 480)
  assert.equal(scrolls[2].deltaY, 0)
  assert.match(scrolls[2].caption, /往右横滑/)
  const toggle = out.events.find((e) => e.rawMethod === 'toggleMouse')
  assert.ok(toggle)
  assert.equal(toggle.kind, 'click')
  const key = out.events.find((e) => e.rawMethod === 'pressKey')
  assert.ok(key)
  assert.match(key.caption, /Ctrl\+Shift\+r/)
  const subA = clickEvents.find((e) => e.nx === 0.2 && e.ny === 0.3)
  const subB = clickEvents.find((e) => e.nx === 0.8 && e.ny === 0.7)
  assert.ok(subA && subB)
  assert.equal(subA.durationMs, 500)
  assert.equal(subB.durationMs, 50)
  const typed = out.events.find((e) => e.rawMethod === 'typeText')
  assert.equal(typed.charCount, SECRET.length)
  const failed = out.events.find((e) => e.errorCode === 'USER_ACTIVE')
  assert.ok(failed)
  assert.equal(failed.isError, true)
  assert.equal(out.events.filter((e) => e.rawMethod === 'unknown').length, 2)
  assert.equal(OFFICIAL_METHOD_KIND.toggleMouse, 'click')
  assert.equal(OFFICIAL_METHOD_KIND.findApps, 'app')
  assert.equal(OFFICIAL_METHOD_KIND.getState, 'a11y')
  assert.equal(OFFICIAL_METHOD_KIND.listActions, 'a11y')
  assert.equal(OFFICIAL_METHOD_KIND.getActionSchema, 'a11y')
  assert.equal(OFFICIAL_METHOD_KIND.getCapabilities, 'other')
  const json = JSON.stringify(out)
  assert.equal(json.includes(SECRET), false)
  assert.equal(json.includes(REASON_SECRET), false)
  assert.equal(json.includes(IMG_SECRET), false)
  assert.equal(json.includes('attachmentId'), false)
  assert.equal(json.includes('att-dsh04'), false)
  assert.equal(json.includes('base64'), false)
})

test('PTC 子调用同时携带根 callId 与 subCallId 时优先按 subCallId 精确配对', () => {
  const events = [
    {
      type: 'tool/ptc-dispatch-start', timestamp: ts(100),
      data: { callId: 'shared-root', rootCallId: 'shared-root', subCallId: 'sub-1', name: 'cua', arguments: JSON.stringify({ method: 'click', params: { windowId: 'w1', normalized: true, x: 100, y: 100 } }) },
    },
    {
      type: 'tool/ptc-dispatch-start', timestamp: ts(200),
      data: { callId: 'shared-root', rootCallId: 'shared-root', subCallId: 'sub-2', name: 'cua', arguments: JSON.stringify({ method: 'click', params: { windowId: 'w1', normalized: true, x: 900, y: 900 } }) },
    },
    {
      type: 'tool/ptc-dispatch', timestamp: ts(240),
      data: { callId: 'shared-root', rootCallId: 'shared-root', subCallId: 'sub-2', name: 'cua', content: [], isError: false },
    },
    {
      type: 'tool/ptc-dispatch', timestamp: ts(700),
      data: { callId: 'shared-root', rootCallId: 'shared-root', subCallId: 'sub-1', name: 'cua', content: [], isError: false },
    },
  ]
  const out = run(events, { id: 'ptc-shared-root' })
  const e1 = out.events.find((e) => e.nx === 0.1 && e.ny === 0.1)
  const e2 = out.events.find((e) => e.nx === 0.9 && e.ny === 0.9)
  assert.ok(e1 && e2)
  assert.equal(e1.durationMs, 600)
  assert.equal(e2.durationMs, 40)
})
