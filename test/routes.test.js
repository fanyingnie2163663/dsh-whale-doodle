import test from 'node:test'
import assert from 'node:assert/strict'
import { createRoutes, PLUGIN_NAME, PLUGIN_VERSION } from '../lib/routes.js'
import { createHttpHandler } from '../lib/http.js'

const SECRET = 'ROUTE_SECRET_PLAINTEXT_77'
const T0 = 1700000000000
function ts(n) { return new Date(T0 + n).toISOString() }

function makeHost() {
  const eventsBySession = {
    'sess-desktop': [
      { type: 'tool/call', timestamp: ts(0), data: { name: 'cua', arguments: { method: 'launchApp', params: { appHandle: 'h1', appName: '画图' } } } },
      { type: 'tool/result', timestamp: ts(50), data: { name: 'cua', content: [{ type: 'text', text: '{"appHandle":"h1","appName":"画图"}' }] } },
      { type: 'tool/call', timestamp: ts(100), data: { name: 'cua', arguments: { method: 'screenshot', params: { windowId: 'w1', appName: '画图' } } } },
      { type: 'tool/result', timestamp: ts(150), data: { name: 'cua', content: [{ type: 'text', text: '{"pixelWidth":1920,"pixelHeight":1080,"windowId":"w1"}' }, { type: 'image', attachmentId: 'att-1' }] } },
      { type: 'tool/call', timestamp: ts(200), data: { name: 'cua', arguments: { method: 'click', params: { x: 500, y: 500, relative: true, windowId: 'w1' } } } },
      { type: 'tool/result', timestamp: ts(300), data: { name: 'cua', content: [] } },
      { type: 'tool/call', timestamp: ts(400), data: { name: 'cua', arguments: { method: 'click', params: { x: 960, y: 540, windowId: 'w1' } } } },
      { type: 'tool/result', timestamp: ts(500), data: { name: 'cua', isError: true, error: { code: 'USER_ACTIVE' }, content: [] } },
      { type: 'tool/call', timestamp: ts(600), data: { name: 'cua', arguments: { method: 'typeText', params: { text: SECRET, windowId: 'w1' } } } },
      { type: 'tool/result', timestamp: ts(700), data: { name: 'cua', content: [] } },
    ],
    'sess-browser': [
      { type: 'tool/call', timestamp: ts(1000), data: { name: 'ego_click', arguments: {} } },
      { type: 'tool/result', timestamp: ts(1100), data: { name: 'ego_click', content: [{ type: 'text', text: '{"page":{"w":1000,"h":1000,"pw":1000,"ph":2000},"cursor":{"x":500,"y":1000}}' }] } },
      { type: 'tool/call', timestamp: ts(1200), data: { name: 'ego_scroll', arguments: {} } },
      { type: 'tool/result', timestamp: ts(1300), data: { name: 'ego_scroll', content: [{ type: 'text', text: '{"page":{"w":1000,"h":1000,"pw":1000,"ph":2000},"cursor":{"x":500,"y":1500}}' }] } },
    ],
    'sess-empty': [],
  }
  let listCalls = 0
  const readCalls = []
  return {
    stats: () => ({ listCalls, readCalls }),
    async listSessions() {
      listCalls += 1
      return [
        { id: 'sess-desktop', title: '桌面涂鸦', createdAt: T0, updatedAt: T0 + 700 },
        { id: 'sess-browser', title: '浏览器涂鸦', createdAt: T0 + 1000, updatedAt: T0 + 1300 },
        { id: 'sess-empty', title: '空会话', createdAt: T0 + 2000, updatedAt: T0 + 2000 },
      ]
    },
    async readSession(id) {
      readCalls.push(id)
      if (!(id in eventsBySession)) return null
      return { events: eventsBySession[id], meta: { id } }
    },
    source: () => 'sessionQuery',
    warnings: () => [],
  }
}

function setup() {
  const host = makeHost()
  let clock = 1000000
  const routes = createRoutes({ host, now: () => clock, ttlMs: 15000 })
  return { host, routes, advance: (ms) => { clock += ms }, byPath: (p) => routes.find((r) => r.path === p) }
}

test('八条精确路由：沿用 4 条只读 GET + 3 条皮肤 GET + 1 条受控 POST 锐评', () => {
  const { routes } = setup()
  assert.deepEqual(routes.map((r) => r.path), [
    '/api/whale-doodle/health', '/api/whale-doodle/gallery',
    '/api/whale-doodle/painting', '/api/whale-doodle/mosaic',
    '/api/whale-doodle/asset', '/api/whale-doodle/skins', '/api/whale-doodle/skin-asset',
    '/api/whale-doodle/critique',
  ])
  assert.ok(routes.slice(0, 7).every((r) => r.method === 'GET'))
  assert.equal(routes[7].method, 'POST')
  assert.equal(PLUGIN_NAME, 'dsh-whale-doodle')
  assert.equal(PLUGIN_VERSION, '0.2.1')
})

test('health 返回契约字段', async () => {
  const { byPath } = setup()
  const res = await byPath('/api/whale-doodle/health').handler({})
  assert.equal(res.status, 200)
  assert.equal(res.json.ok, true)
  assert.equal(res.json.plugin, 'dsh-whale-doodle')
  assert.equal(res.json.version, '0.2.1')
  assert.equal(res.json.source, 'sessionQuery')
  assert.deepEqual(res.json.capabilities, { skins: true, critique: false, vision: false })
  assert.ok(Array.isArray(res.json.warnings))
})

test('gallery：契约字段、engine 过滤、limit、隐私与空会话跳过', async () => {
  const { byPath, host } = setup()
  const gallery = byPath('/api/whale-doodle/gallery')
  const res = await gallery.handler({})
  assert.equal(res.status, 200)
  const j = res.json
  assert.equal(j.ok, true)
  assert.equal(j.engineFilter, 'all')
  assert.equal(j.source, 'sessionQuery')
  assert.ok(!Number.isNaN(Date.parse(j.generatedAt)))
  assert.equal(j.paintings.length, 2)
  assert.deepEqual(j.totals, { paintings: 2, desktopCount: 1, browserCount: 1, totalSteps: j.totals.totalSteps, totalClicks: 3, totalBonks: 1, totalDistancePx: j.totals.totalDistancePx })
  assert.ok(j.totals.totalSteps > 0)
  const first = j.paintings[0]
  for (const key of ['id', 'title', 'sessionTitle', 'critique', 'engine', 'engineLabel', 'adapters', 'createdAt', 'durationMs', 'paletteHint', 'mood', 'badges', 'stats', 'geometry', 'previewStrokes']) {
    assert.ok(key in first, 'summary missing ' + key)
  }
  assert.equal(first.geometry.grid3x3.length, 9)
  assert.ok(['top-bar-hopper', 'corner-camper', 'full-screen-zoomies', 'center-spinner', 'vertical-scroller', 'minimalist'].includes(first.geometry.pattern))
  assert.equal(/鱼缸|吐泡泡|泡泡|小胸鳍|肚皮/.test(JSON.stringify(j)), false)
  assert.ok(first.previewStrokes.length <= 120)
  assert.equal(JSON.stringify(j).includes(SECRET), false)
  assert.equal(JSON.stringify(j).includes('attachmentId'), false)
  assert.equal(host.stats().listCalls, 1)

  const onlyDesktop = await gallery.handler({ engine: 'desktop' })
  assert.equal(onlyDesktop.json.engineFilter, 'desktop')
  assert.equal(onlyDesktop.json.paintings.length, 1)
  assert.equal(onlyDesktop.json.paintings[0].id, 'sess-desktop')
  assert.equal(onlyDesktop.json.totals.paintings, 1)

  const onlyBrowser = await gallery.handler({ engine: 'browser' })
  assert.equal(onlyBrowser.json.paintings[0].id, 'sess-browser')

  const limited = await gallery.handler({ limit: '1' })
  assert.equal(limited.json.paintings.length, 1)
  assert.equal(limited.json.totals.paintings, 2)

  const badEngine = await gallery.handler({ engine: 'mobile' })
  assert.equal(badEngine.status, 400)
  assert.equal(badEngine.json.ok, false)
  assert.equal(badEngine.json.code, 'INVALID_ENGINE')
  const badLimit = await gallery.handler({ limit: 'abc' })
  assert.equal(badLimit.status, 400)
  assert.equal(badLimit.json.code, 'INVALID_LIMIT')
  assert.equal((await gallery.handler({ limit: '0' })).status, 400)
})

test('painting：参数校验、404、窗口分画布与详情契约', async () => {
  const { byPath } = setup()
  const route = byPath('/api/whale-doodle/painting')
  const missing = await route.handler({})
  assert.equal(missing.status, 400)
  assert.equal(missing.json.code, 'INVALID_ID')
  const illegal = await route.handler({ id: '../etc' })
  assert.equal(illegal.status, 400)
  const notFound = await route.handler({ id: 'no-such' })
  assert.equal(notFound.status, 404)
  assert.equal(notFound.json.code, 'NOT_FOUND')
  assert.equal((await route.handler({ id: 'sess-desktop', window: 'bad window!' })).status, 400)

  const res = await route.handler({ id: 'sess-desktop' })
  assert.equal(res.status, 200)
  const p = res.json.painting
  assert.equal(p.id, 'sess-desktop')
  assert.equal(p.selectedWindow, 'all')
  assert.ok(Array.isArray(p.windows) && p.windows.some((w) => w.id === 'w1' && w.width === 1920 && w.height === 1080))
  assert.ok(typeof p.aspectRatio === 'number' && p.aspectRatio > 1)
  assert.ok(Array.isArray(p.hotspots) && p.hotspots.length > 0)
  assert.ok(Array.isArray(p.whaleLines) && p.whaleLines.length >= 2)
  assert.equal(new Set(p.whaleLines).size, p.whaleLines.length)
  assert.ok(p.geometry && Array.isArray(p.geometry.grid3x3) && p.geometry.grid3x3.length === 9)
  assert.equal(/鱼缸|吐泡泡|泡泡|小胸鳍|肚皮/.test(JSON.stringify(res.json)), false)
  assert.ok(Array.isArray(p.events) && p.events.length === 5)
  assert.equal(p.stats.userInterrupts, 1)
  assert.equal(JSON.stringify(res.json).includes(SECRET), false)
  assert.equal(JSON.stringify(res.json).includes('attachmentId'), false)

  const win = await route.handler({ id: 'sess-desktop', window: 'w1' })
  assert.equal(win.status, 200)
  assert.equal(win.json.painting.selectedWindow, 'w1')
  assert.ok(win.json.painting.events.every((e) => e.windowId === 'w1'))
})

test('mosaic：合体大作契约、engine 与 limit 校验', async () => {
  const { byPath } = setup()
  const route = byPath('/api/whale-doodle/mosaic')
  const res = await route.handler({})
  assert.equal(res.status, 200)
  const m = res.json
  assert.equal(m.ok, true)
  assert.equal(m.sessionCount, 2)
  assert.equal(m.layers.length, 2)
  assert.ok(m.totalStrokes > 0)
  assert.ok(m.totalDistancePx > 0)
  assert.equal(m.totalBonks, 1)
  assert.ok(Array.isArray(m.hotspots))
  assert.ok(m.title.length > 0 && m.critique.length > 0)
  assert.equal(JSON.stringify(m).includes(SECRET), false)

  const browser = await route.handler({ engine: 'browser' })
  assert.equal(browser.json.sessionCount, 1)
  assert.equal(browser.json.layers[0].engine, 'browser')
  assert.equal((await route.handler({ engine: 'x' })).status, 400)
  assert.equal((await route.handler({ limit: '-1' })).status, 400)
  const clamped = await route.handler({ limit: '999' })
  assert.equal(clamped.status, 200)
  assert.ok(clamped.json.warnings.some((w) => w.includes('40')))
})

test('TTL 缓存：15 秒内复用，refresh=1 与过期后重新扫描', async () => {
  const { byPath, host, advance } = setup()
  const gallery = byPath('/api/whale-doodle/gallery')
  await gallery.handler({})
  await gallery.handler({ engine: 'browser' })
  assert.equal(host.stats().listCalls, 1)
  advance(10000)
  await gallery.handler({})
  assert.equal(host.stats().listCalls, 1)
  await gallery.handler({ refresh: '1' })
  assert.equal(host.stats().listCalls, 2)
  advance(15001)
  await gallery.handler({})
  assert.equal(host.stats().listCalls, 3)
})

test('通过 HTTP 适配器访问路由：授权 Peer 返回 200，非 GET 405', async () => {
  const { byPath } = setup()
  const handler = createHttpHandler({}, byPath('/api/whale-doodle/gallery'))
  const res = { status: 0, headers: null, body: '', writableEnded: false, writeHead(s, h) { this.status = s; this.headers = h }, end(t) { this.body = t; this.writableEnded = true } }
  const request = { method: 'GET', url: '/api/whale-doodle/gallery?engine=browser', socket: { remoteAddress: '127.0.0.1' }, headers: { host: '127.0.0.1:7108' } }
  await handler(request, res, { principal: { id: 'local' } })
  assert.equal(res.status, 200)
  assert.equal(JSON.parse(res.body).paintings.length, 1)
  const res2 = { status: 0, headers: null, body: '', writableEnded: false, writeHead(s, h) { this.status = s; this.headers = h }, end(t) { this.body = t; this.writableEnded = true } }
  await handler({ ...request, method: 'DELETE' }, res2, { principal: { id: 'local' } })
  assert.equal(res2.status, 405)
})

test('health capabilities 随 ctx 服务动态变化', async () => {
  const host = makeHost()
  const services = {
    llm: { prepareCall: () => {} },
    attachments: { saveImage: () => {} },
  }
  const routes = createRoutes({ host, ctx: { get: (name) => services[name] }, now: () => 1000000, ttlMs: 15000 })
  const health = routes.find((r) => r.path === '/api/whale-doodle/health')
  const res = await health.handler({})
  assert.deepEqual(res.json.capabilities, { skins: true, critique: true, vision: true })
})

test('GET /asset 与 /skins：PNG 魔数、内置皮肤与白名单', async () => {
  const host = makeHost()
  const routes = createRoutes({ host, dshHome: '', now: () => 1000000, ttlMs: 15000 })
  const byPath = (p) => routes.find((r) => r.path === p)
  const assetHandler = createHttpHandler({}, byPath('/api/whale-doodle/asset'))
  const res = { status: 0, headers: null, body: null, writableEnded: false, writeHead(s, h) { this.status = s; this.headers = h }, end(t) { this.body = t; this.writableEnded = true } }
  await assetHandler({ method: 'GET', url: '/api/whale-doodle/asset?name=whale-happy.png', socket: { remoteAddress: '127.0.0.1' }, headers: { host: '127.0.0.1:7108' } }, res)
  assert.equal(res.status, 200)
  assert.ok(Buffer.isBuffer(res.body))
  assert.deepEqual([...res.body.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  assert.equal(res.headers['content-type'], 'image/png')
  assert.equal(res.headers['cache-control'], 'public, max-age=86400')
  assert.equal(res.headers['x-content-type-options'], 'nosniff')

  const bad = await byPath('/api/whale-doodle/asset').handler({ name: '../package.json' })
  assert.equal(bad.status, 400)
  assert.equal(bad.json.code, 'INVALID_ASSET')

  const skins = await byPath('/api/whale-doodle/skins').handler({})
  assert.equal(skins.status, 200)
  assert.equal(skins.json.ok, true)
  const builtin = skins.json.skins.find((s) => s.id === 'builtin-whale-painter')
  assert.ok(builtin)
  assert.equal(builtin.sprites.happy, 'api/whale-doodle/asset?name=whale-happy.png')
  assert.equal((await byPath('/api/whale-doodle/skin-asset').handler({ id: 'community:none:none.png' })).status, 404)
})

test('POST /critique：受控校验与无模型 503 不崩溃', async () => {
  const { byPath } = setup()
  const route = byPath('/api/whale-doodle/critique')
  assert.equal(route.method, 'POST')
  const noPersona = await route.handler({ paintingId: 'sess-desktop', persona: 'nope' })
  assert.equal(noPersona.status, 400)
  assert.equal(noPersona.json.code, 'INVALID_PERSONA')
  const noLlm = await route.handler({ paintingId: 'sess-desktop', persona: 'slacker' })
  assert.equal(noLlm.status, 503)
  assert.equal(noLlm.json.code, 'LLM_UNAVAILABLE')
  const missing = await route.handler({ paintingId: 'not-there', persona: 'slacker' })
  assert.equal(missing.status, 404)
  assert.equal(missing.json.code, 'NOT_FOUND')
  const demo = await route.handler({ paintingId: 'demo-1', persona: 'slacker', summary: { steps: 4, clicks: 2 } })
  assert.equal(demo.status, 503)
  assert.equal(demo.json.ok, false)
})

test('readSession 缺少 updatedAt 时不覆盖 listSessions 标题快照时间戳', async () => {
  const created = 1700000100000
  const titleUpdated = created + 90000
  const host = {
    source: () => 'sessionQuery',
    warnings: () => [],
    async listSessions() {
      return [{ id: 's-ts', title: '标题时间保留', createdAt: created, updatedAt: titleUpdated }]
    },
    async readSession(id) {
      return {
        meta: { id, createdAt: created },
        events: [
          { type: 'tool/call', timestamp: created + 10, data: { callId: 'c1', name: 'cua', arguments: JSON.stringify({ method: 'click', params: { x: 500, y: 500, normalized: true } }) } },
          { type: 'tool/result', timestamp: created + 30, data: { message: { toolCallId: 'c1', content: [] } } },
        ],
      }
    },
  }
  const routes = createRoutes({ host, now: () => created + 500000, ttlMs: 15000 })
  const gallery = await routes.find((r) => r.path === '/api/whale-doodle/gallery').handler({})
  assert.equal(gallery.status, 200)
  assert.equal(gallery.json.paintings.length, 1)
  assert.equal(gallery.json.paintings[0].createdAt, created)
  assert.equal(gallery.json.paintings[0].sessionTitle, '标题时间保留')
})
