import test from 'node:test'
import assert from 'node:assert/strict'
import { extractDoodleSession } from '../lib/adapters.js'
import {
  curatePainting, curateMosaic, toPaintingSummary, fnv1a, MAX_PREVIEW_STROKES,
  computeGeometry, PATTERN_VALUES, PATTERN_LABELS, slackingRankForScore,
} from '../lib/curator.js'

function ts(n) { return new Date(1700000000000 + n).toISOString() }
const FORBIDDEN_CLICHE = /鱼缸|吐泡泡|泡泡|小胸鳍|肚皮/

function makeExtracted(overrides = {}) {
  const events = []
  for (let i = 0; i < 140; i += 1) {
    events.push({ type: 'tool/call', timestamp: ts(i * 100), data: { name: 'cua', arguments: { method: 'click', params: { x: (i % 20) * 50, y: (i % 10) * 100, windowId: i % 2 === 0 ? 'w1' : 'w2' } } } })
    events.push({ type: 'tool/result', timestamp: ts(i * 100 + 30), data: { name: 'cua', content: [] } })
  }
  events.push({ type: 'tool/call', timestamp: ts(20000), data: { name: 'cua', arguments: { method: 'typeText', params: { text: 'HIDDEN_SECRET', windowId: 'w1' } } } })
  events.push({ type: 'tool/result', timestamp: ts(20010), data: { name: 'cua', content: [] } })
  events.push({ type: 'tool/call', timestamp: ts(20100), data: { name: 'cua', arguments: { method: 'click', params: { x: 10, y: 10, windowId: 'w1' } } } })
  events.push({ type: 'tool/result', timestamp: ts(20200), data: { name: 'cua', isError: true, error: { code: 'USER_ACTIVE' }, content: [] } })
  const extracted = extractDoodleSession({ id: 'cur-1', title: '策展测试', createdAt: 1700000000000 }, events)
  return { ...extracted, ...overrides }
}

function geometryExtracted(id, events) {
  return {
    id, sessionTitle: '构图实验', events, windows: [], adapters: [], createdAt: 1, durationMs: 1200, warnings: [],
  }
}
function point(kind, nx, ny, extra = {}) {
  return { kind, hasCoord: true, nx, ny, appName: '画图', t: 0, durationMs: 50, ...extra }
}

test('curatePainting 确定性、统计、热区与预览笔触上限', () => {
  const extracted = makeExtracted()
  const a = curatePainting(extracted)
  const b = curatePainting(makeExtracted())
  assert.deepEqual(a, b)
  assert.equal(a.id, 'cur-1')
  assert.equal(a.engine, 'desktop')
  assert.equal(a.stats.clicks, 141)
  assert.equal(a.stats.bonks, 1)
  assert.equal(a.stats.userInterrupts, 1)
  assert.ok(a.stats.distancePx > 0)
  assert.equal(a.stats.windowCount, 2)
  assert.ok(a.hotspots.length > 0 && a.hotspots.length <= 8)
  assert.equal(a.stats.hotspotMaxClicks, a.hotspots[0].count)
  assert.equal(a.previewStrokes.length, MAX_PREVIEW_STROKES)
  assert.ok(a.previewStrokes.every((s) => s.nx >= 0 && s.nx <= 1 && s.ny >= 0 && s.ny <= 1))
  assert.ok(['ocean', 'coral', 'berry', 'sunbeam'].includes(a.paletteHint))
  assert.ok(['proud', 'dizzy', 'obsessed', 'chill', 'hyper'].includes(a.mood))
  assert.ok(a.title.length > 0 && a.critique.length > 0)
  assert.ok(a.badges.length >= 1 && a.badges.length <= 5)
  assert.ok(a.whaleLines.length >= 2)
  assert.equal(a.events.length, 142)
  const ev = a.events[0]
  for (const key of ['seq', 't', 'durationMs', 'adapter', 'engine', 'kind', 'rawMethod', 'windowId', 'appName', 'hasCoord', 'nx', 'ny', 'toNx', 'toNy', 'deltaY', 'charCount', 'isError', 'errorCode', 'whaleMood', 'caption']) {
    assert.ok(key in ev, 'event missing ' + key)
  }
  assert.equal(a.events.find((e) => e.kind === 'type').whaleMood, 'typing')
  assert.equal(a.events.find((e) => e.isError).whaleMood, 'bonked')
  assert.equal(JSON.stringify(a).includes('HIDDEN_SECRET'), false)
  assert.equal(JSON.stringify(a).includes('attachmentId'), false)
})

test('geometry：3×3 构图形状、摸鱼指数合法范围与字段契约', () => {
  const painting = curatePainting(makeExtracted())
  const g = painting.geometry
  assert.ok(g !== null && typeof g === 'object')
  assert.ok(PATTERN_VALUES.includes(g.pattern))
  assert.equal(g.patternLabel, PATTERN_LABELS[g.pattern])
  assert.equal(typeof g.dominantZone, 'string')
  assert.ok(g.dominantZone.length > 0)
  assert.ok(Number.isInteger(g.slackingScore))
  assert.ok(g.slackingScore >= 0 && g.slackingScore <= 100)
  assert.equal(typeof g.slackingRank, 'string')
  assert.ok(g.slackingRank.length > 0)
  assert.equal(g.slackingRank, slackingRankForScore(g.slackingScore))
  assert.ok(Array.isArray(g.grid3x3))
  assert.equal(g.grid3x3.length, 9)
  assert.ok(g.grid3x3.every((n) => Number.isInteger(n) && n >= 0))
  assert.ok(g.grid3x3.reduce((s, n) => s + n, 0) > 0)
  const empty = computeGeometry([], { totalActions: 0 })
  assert.equal(empty.pattern, 'minimalist')
  assert.deepEqual(empty.grid3x3, [0, 0, 0, 0, 0, 0, 0, 0, 0])
  assert.equal(empty.patternLabel, '极简摸鱼派')
})

test('geometry：六种构图模式可区分', () => {
  const topBar = curatePainting(geometryExtracted('g-top', [
    point('click', 0.1, 0.05), point('click', 0.5, 0.08), point('click', 0.9, 0.06), point('click', 0.4, 0.02),
  ]))
  assert.equal(topBar.geometry.pattern, 'top-bar-hopper')
  assert.equal(topBar.geometry.grid3x3[0] + topBar.geometry.grid3x3[1] + topBar.geometry.grid3x3[2], 4)

  const corner = curatePainting(geometryExtracted('g-corner', [
    point('click', 0.02, 0.98), point('click', 0.05, 0.92), point('click', 0.08, 0.96), point('click', 0.04, 0.9),
  ]))
  assert.equal(corner.geometry.pattern, 'corner-camper')
  assert.equal(corner.geometry.dominantZone, '左下角')

  const center = curatePainting(geometryExtracted('g-center', [
    point('click', 0.5, 0.5), point('click', 0.52, 0.48), point('click', 0.48, 0.52), point('click', 0.5, 0.5),
  ]))
  assert.equal(center.geometry.pattern, 'center-spinner')

  const vertical = curatePainting(geometryExtracted('g-vertical', [
    point('scroll', 0.5, 0.1, { deltaY: 120 }), point('scroll', 0.52, 0.5, { deltaY: 120 }), point('scroll', 0.48, 0.9, { deltaY: 120 }),
  ]))
  assert.equal(vertical.geometry.pattern, 'vertical-scroller')

  const points = []
  for (let gy = 0; gy < 3; gy += 1) {
    for (let gx = 0; gx < 3; gx += 1) points.push(point('click', (gx + 0.5) / 3, (gy + 0.5) / 3))
  }
  const zoomies = curatePainting(geometryExtracted('g-zoomies', points))
  assert.equal(zoomies.geometry.pattern, 'full-screen-zoomies')
  assert.equal(new Set(zoomies.geometry.grid3x3.filter((n) => n > 0)).size, 1)
  assert.equal(zoomies.geometry.grid3x3.filter((n) => n > 0).length, 9)

  const minimal = curatePainting(geometryExtracted('g-minimal', [point('click', 0.5, 0.5)]))
  assert.equal(minimal.geometry.pattern, 'minimalist')
  const blank = curatePainting({ id: 'g-blank', title: '空', events: [], windows: [], adapters: [], createdAt: 1, durationMs: 0 })
  assert.equal(blank.geometry.pattern, 'minimalist')
})

test('离线 title / critique / whaleLines 清除套话并保持去重差异化', () => {
  const extracted = makeExtracted()
  const titles = new Set()
  const critiques = new Set()
  for (let i = 0; i < 24; i += 1) {
    const p = curatePainting({ ...extracted, id: 'cur-' + i })
    const copy = [p.title, p.critique, ...p.whaleLines].join(' ')
    assert.equal(FORBIDDEN_CLICHE.test(copy), false, 'forbidden cliche in ' + p.id + ': ' + copy)
    assert.ok(p.whaleLines.length >= 2)
    assert.equal(new Set(p.whaleLines).size, p.whaleLines.length, 'whaleLines must be unique')
    assert.ok(p.critique.includes(p.geometry.slackingRank) || p.critique.includes(String(p.geometry.slackingScore)))
    assert.ok(p.critique.includes(p.geometry.patternLabel) || p.critique.length > 30)
    titles.add(p.title)
    critiques.add(p.critique)
  }
  assert.ok(titles.size >= 6)
  assert.ok(critiques.size >= 6)

  const scenarios = [
    [point('click', 0.1, 0.05), point('click', 0.5, 0.05), point('click', 0.9, 0.05)],
    [point('click', 0.05, 0.95), point('click', 0.06, 0.96), point('click', 0.04, 0.94)],
    [point('click', 0.5, 0.5), point('click', 0.51, 0.49), point('click', 0.49, 0.51)],
    [point('scroll', 0.5, 0.1, { deltaY: 90 }), point('scroll', 0.5, 0.5, { deltaY: 90 }), point('scroll', 0.5, 0.9, { deltaY: 90 })],
  ]
  for (let i = 0; i < scenarios.length; i += 1) {
    const p = curatePainting(geometryExtracted('sc-' + i, scenarios[i]))
    const copy = [p.title, p.critique, ...p.whaleLines].join(' ')
    assert.equal(FORBIDDEN_CLICHE.test(copy), false)
    assert.equal(new Set(p.whaleLines).size, p.whaleLines.length)
  }
})

test('窗口分画布过滤、混合引擎与空事件容错', () => {
  const extracted = makeExtracted()
  const all = curatePainting(extracted)
  assert.equal(all.windows.length, 2)
  assert.equal(all.selectedWindow, 'all')
  const filtered = curatePainting(extracted, { window: 'w2' })
  assert.equal(filtered.selectedWindow, 'w2')
  assert.ok(filtered.events.length > 0 && filtered.events.length < all.events.length)
  assert.ok(filtered.events.every((e) => e.windowId === 'w2'))
  assert.equal(filtered.stats.totalActions, filtered.events.length)
  assert.ok(filtered.aspectRatio >= 0.3 && filtered.aspectRatio <= 3)
  assert.ok(Array.isArray(filtered.geometry.grid3x3) && filtered.geometry.grid3x3.length === 9)

  const events = [
    { type: 'tool/call', timestamp: ts(0), data: { name: 'cua', arguments: { method: 'click', params: { x: 100, y: 100 } } } },
    { type: 'tool/result', timestamp: ts(10), data: { name: 'cua', content: [] } },
    { type: 'tool/call', timestamp: ts(20), data: { name: 'ego_click', arguments: {} } },
    { type: 'tool/result', timestamp: ts(30), data: { name: 'ego_click', content: [{ type: 'text', text: '{"page":{"w":1000,"h":1000,"pw":1000,"ph":1000},"cursor":{"x":500,"y":500}}' }] } },
  ]
  const mixed = curatePainting(extractDoodleSession({ id: 'mix', title: 'mixed' }, events))
  assert.equal(mixed.engine, 'mixed')
  assert.equal(mixed.adapters.length, 2)
  const empty = curatePainting({ id: 'empty', title: '空', events: [], windows: [], adapters: [], createdAt: 1, durationMs: 0 })
  assert.equal(empty.stats.totalActions, 0)
  assert.equal(empty.events.length, 0)
  assert.ok(empty.badges.length >= 1)
  assert.equal(empty.geometry.pattern, 'minimalist')
})

test('toPaintingSummary 严格字段白名单（含 geometry）', () => {
  const full = curatePainting(makeExtracted())
  const summary = toPaintingSummary(full)
  assert.deepEqual(Object.keys(summary).sort(), ['adapters', 'badges', 'createdAt', 'critique', 'durationMs', 'engine', 'engineLabel', 'geometry', 'id', 'mood', 'paletteHint', 'previewStrokes', 'sessionTitle', 'stats', 'title'].sort())
  assert.equal('events' in summary, false)
  assert.equal('windows' in summary, false)
  assert.deepEqual(summary.geometry, full.geometry)
  const fallback = toPaintingSummary({})
  assert.equal(Array.isArray(fallback.geometry.grid3x3), true)
  assert.equal(fallback.geometry.grid3x3.length, 9)
})

test('curateMosaic 合体大作：分层、总数与热点', () => {
  const p1 = curatePainting(makeExtracted())
  const p2 = curatePainting({ ...makeExtracted(), id: 'cur-2' })
  const mosaic = curateMosaic([p1, p2], { maxLayers: 20, maxStrokesPerLayer: 30 })
  assert.equal(mosaic.sessionCount, 2)
  assert.equal(mosaic.layers.length, 2)
  assert.ok(mosaic.layers.every((l) => l.strokes.length <= 30))
  assert.equal(mosaic.totalStrokes, mosaic.layers.reduce((s, l) => s + l.strokes.length, 0))
  assert.ok(mosaic.totalDistancePx > 0)
  assert.equal(mosaic.totalBonks, 2)
  assert.ok(mosaic.hotspots.length > 0)
  assert.ok(mosaic.title.length > 0 && mosaic.critique.length > 0)
  assert.equal(FORBIDDEN_CLICHE.test(mosaic.title + ' ' + mosaic.critique), false)
  assert.equal(JSON.stringify(mosaic).includes('HIDDEN_SECRET'), false)
  const empty = curateMosaic([])
  assert.equal(empty.sessionCount, 0)
  assert.equal(empty.layers.length, 0)
  assert.ok(empty.title.length > 0)
  assert.equal(fnv1a('abc'), fnv1a('abc'))
  assert.notEqual(fnv1a('abc'), fnv1a('abd'))
})
