import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { JSON_HEADERS, POST_BODY_LIMIT_BYTES, isLoopbackHost, isLoopbackRequest, isAdmittedPeer, createHttpHandler, accessFence, checkSameOrigin } from '../lib/http.js'

function fakeRes() {
  return {
    status: 0, headers: null, body: '', writableEnded: false,
    writeHead(status, headers) { this.status = status; this.headers = headers },
    end(text) { this.body = text === undefined ? '' : text; this.writableEnded = true },
  }
}
function cleanHeaders(headers) {
  const out = {}
  for (const [k, v] of Object.entries(headers || {})) {
    if (v !== undefined && v !== null) out[k] = v
  }
  return out
}
function req({ method = 'GET', url = '/api/whale-doodle/health', remote = '127.0.0.1', host = '127.0.0.1:7108', headers = {} } = {}) {
  return { method, url, socket: { remoteAddress: remote }, headers: cleanHeaders(host === null ? { ...headers } : { host, ...headers }) }
}
function postReq({ method = 'POST', url = '/api/whale-doodle/critique', remote = '127.0.0.1', host = '127.0.0.1:7108', headers = {}, body = '{}', chunks = null } = {}) {
  const list = chunks || [Buffer.from(String(body), 'utf8')]
  const baseHeaders = cleanHeaders({ host, 'content-type': 'application/json', origin: 'http://' + host, 'sec-fetch-site': 'same-origin', ...headers })
  return {
    method, url, socket: { remoteAddress: remote }, headers: baseHeaders, destroyed: false,
    destroy() { this.destroyed = true },
    async *[Symbol.asyncIterator]() {
      for (const chunk of list) yield Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8')
    },
  }
}
const route = { method: 'GET', path: '/api/whale-doodle/health', handler: async () => ({ status: 200, json: { ok: true } }) }

test('JSON_HEADERS 与回环/Host/Peer 辅助函数', () => {
  assert.equal(JSON_HEADERS['content-type'], 'application/json; charset=utf-8')
  assert.equal(JSON_HEADERS['cache-control'], 'no-store')
  assert.equal(JSON_HEADERS['referrer-policy'], 'no-referrer')
  assert.equal(POST_BODY_LIMIT_BYTES, 600 * 1024)
  assert.equal(isLoopbackHost('127.0.0.1'), true)
  assert.equal(isLoopbackHost('localhost:7108'), true)
  assert.equal(isLoopbackHost('[::1]:80'), true)
  assert.equal(isLoopbackHost('evil.example'), false)
  assert.equal(isLoopbackHost('127.0.0.1:99999'), false)
  assert.equal(isLoopbackHost(''), false)
  assert.equal(isLoopbackRequest(req()), true)
  assert.equal(isLoopbackRequest(req({ remote: '::1' })), true)
  assert.equal(isLoopbackRequest(req({ remote: '10.0.0.2' })), false)
  assert.equal(isAdmittedPeer({ principal: {} }), true)
  assert.equal(isAdmittedPeer({ signal: { aborted: true } }), false)
  assert.equal(isAdmittedPeer({ principal: 'bad' }), false)
  assert.equal(isAdmittedPeer(null), false)
})

test('纯 GET：POST/PUT/DELETE 在已授权回环下返回 405 且带只读头部', async () => {
  const handler = createHttpHandler({}, route)
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
    const res = fakeRes()
    await handler(req({ method }), res)
    assert.equal(res.status, 405)
    assert.equal(res.headers['cache-control'], 'no-store')
    assert.equal(res.headers['referrer-policy'], 'no-referrer')
    assert.equal(res.headers.allow, 'GET')
    const body = JSON.parse(res.body)
    assert.equal(body.ok, false)
    assert.equal(body.code, 'METHOD_NOT_ALLOWED')
  }
})

test('回环回退：允许本机 Host，拒绝缺失 Host、外域 Host 与远端 socket', async () => {
  const handler = createHttpHandler({}, route)
  const okRes = fakeRes()
  await handler(req(), okRes)
  assert.equal(okRes.status, 200)
  assert.equal(okRes.headers['content-type'], 'application/json; charset=utf-8')
  assert.equal(okRes.headers['cache-control'], 'no-store')
  assert.equal(JSON.parse(okRes.body).ok, true)

  const noHost = fakeRes()
  await handler(req({ host: null }), noHost)
  assert.equal(noHost.status, 403)
  assert.match(JSON.parse(noHost.body).detail, /DNS rebinding|Host/i)

  const evilHost = fakeRes()
  await handler(req({ host: 'evil.example:7108' }), evilHost)
  assert.equal(evilHost.status, 403)
  assert.equal(JSON.parse(evilHost.body).ok, false)

  const remote = fakeRes()
  await handler(req({ remote: '203.0.113.5' }), remote)
  assert.equal(remote.status, 403)
  assert.equal(accessFence({}, req({ remote: '203.0.113.5' })).source, '')
})

test('DSH 0.3 Peer：合法 Peer 直接放行（即使远端），aborted/非法 principal 拒绝 401', async () => {
  const handler = createHttpHandler({}, route)
  const admitted = fakeRes()
  await handler(req({ remote: '203.0.113.5', host: 'whatever.example' }), admitted, { principal: { id: 'u1' }, signal: { aborted: false } })
  assert.equal(admitted.status, 200)

  const aborted = fakeRes()
  await handler(req(), aborted, { principal: { id: 'u1' }, signal: { aborted: true } })
  assert.equal(aborted.status, 401)
  assert.equal(JSON.parse(aborted.body).code, 'UNAUTHORIZED')

  const badPrincipal = fakeRes()
  await handler(req(), badPrincipal, { principal: 'oops' })
  assert.equal(badPrincipal.status, 401)
})

test('connection.requestRejection 与 connection.admit 身份围栏', async () => {
  const rejecting = { get: (n) => n === 'connection' ? { requestRejection: () => 'forbidden' } : undefined }
  const r1 = fakeRes()
  await createHttpHandler(rejecting, route)(req(), r1)
  assert.equal(r1.status, 403)

  const admitting = { get: (n) => n === 'connection' ? { requestRejection: () => undefined } : undefined }
  const r2 = fakeRes()
  await createHttpHandler(admitting, route)(req({ remote: '203.0.113.9', host: 'remote.example' }), r2)
  assert.equal(r2.status, 200)

  const admitReject = { get: (n) => n === 'connection' ? { admit: () => ({ rejection: 401 }) } : undefined }
  const r3 = fakeRes()
  await createHttpHandler(admitReject, route)(req(), r3)
  assert.equal(r3.status, 401)

  const admitPeer = { get: (n) => n === 'connection' ? { admit: () => ({ peer: { principal: {} } }) } : undefined }
  const r4 = fakeRes()
  await createHttpHandler(admitPeer, route)(req({ remote: '203.0.113.9', host: 'remote.example' }), r4)
  assert.equal(r4.status, 200)

  const throwing = { get: (n) => n === 'connection' ? { admit: () => { throw new Error('boom') } } : undefined }
  const r5 = fakeRes()
  await createHttpHandler(throwing, route)(req(), r5)
  assert.equal(r5.status, 503)
})

test('POST 围栏：同源校验、application/json、400 非法 JSON、413 超限', async () => {
  const postRoute = { method: 'POST', path: '/api/whale-doodle/critique', handler: async (body) => ({ status: 200, json: { ok: true, echo: body } }) }
  const handler = createHttpHandler({}, postRoute)

  const ok = fakeRes()
  await handler(postReq({ body: JSON.stringify({ paintingId: 'sess-1', persona: 'slacker' }) }), ok)
  assert.equal(ok.status, 200)
  assert.deepEqual(JSON.parse(ok.body).echo, { paintingId: 'sess-1', persona: 'slacker' })

  const none = fakeRes()
  await handler(postReq({ headers: { 'sec-fetch-site': 'none', origin: undefined }, body: '{"x":1}' }), none)
  assert.equal(none.status, 200)

  const badOrigin = fakeRes()
  await handler(postReq({ headers: { origin: 'http://evil.example:7108' }, body: '{}' }), badOrigin)
  assert.equal(badOrigin.status, 403)
  assert.equal(JSON.parse(badOrigin.body).code, 'FORBIDDEN')

  const badSite = fakeRes()
  await handler(postReq({ headers: { 'sec-fetch-site': 'cross-site' }, body: '{}' }), badSite)
  assert.equal(badSite.status, 403)
  assert.equal(JSON.parse(badSite.body).code, 'FORBIDDEN')

  assert.equal(checkSameOrigin({ headers: { host: '127.0.0.1:7108', origin: 'null' } }).ok, false)
  assert.equal(checkSameOrigin({ headers: { host: '127.0.0.1:7108' } }).ok, false)
  assert.equal(checkSameOrigin({ headers: { host: '127.0.0.1:7108', origin: 'http://127.0.0.1:7108', 'sec-fetch-site': 'cross-site' } }).ok, false)

  const badType = fakeRes()
  await handler(postReq({ headers: { 'content-type': 'text/plain' }, body: '{}' }), badType)
  assert.equal(badType.status, 415)
  assert.equal(JSON.parse(badType.body).code, 'UNSUPPORTED_MEDIA_TYPE')

  const missingType = fakeRes()
  await handler(postReq({ headers: { 'content-type': undefined }, body: '{}' }), missingType)
  assert.equal(missingType.status, 415)

  const badJson = fakeRes()
  await handler(postReq({ body: '{not-json' }), badJson)
  assert.equal(badJson.status, 400)
  assert.equal(JSON.parse(badJson.body).code, 'INVALID_JSON')

  const huge = '{"pad":"' + 'x'.repeat(POST_BODY_LIMIT_BYTES) + '"}'
  const tooLarge = fakeRes()
  const hugeReq = postReq({ body: huge })
  await handler(hugeReq, tooLarge)
  assert.equal(tooLarge.status, 413)
  assert.equal(JSON.parse(tooLarge.body).code, 'PAYLOAD_TOO_LARGE')
  assert.equal(tooLarge.headers.connection, 'close')
  assert.equal(tooLarge.headers['x-content-type-options'], 'nosniff')

  const declaredLarge = fakeRes()
  await handler(postReq({ headers: { 'content-length': String(POST_BODY_LIMIT_BYTES + 1) }, body: '{}' }), declaredLarge)
  assert.equal(declaredLarge.status, 413)
  assert.equal(declaredLarge.headers.connection, 'close')

  // 真实 Node http.Server 端到端验证：超 600 KiB 必须真正把 413 JSON 送达客户端（不提前 ECONNRESET）
  const srv = http.createServer((rq, rs) => { handler(rq, rs, { principal: { id: 'local' } }) })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  try {
    const port = srv.address().port
    const res = await fetch(`http://127.0.0.1:${port}/api/whale-doodle/critique`, {
      method: 'POST',
      headers: { origin: `http://127.0.0.1:${port}`, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
      body: JSON.stringify({ pad: 'a'.repeat(POST_BODY_LIMIT_BYTES + 4096) }),
    })
    assert.equal(res.status, 413)
    const j = await res.json()
    assert.equal(j.ok, false)
    assert.equal(j.code, 'PAYLOAD_TOO_LARGE')
  } finally {
    await new Promise((r) => srv.close(r))
  }

  const getOnPost = fakeRes()
  await handler(req({ method: 'GET', url: '/api/whale-doodle/critique' }), getOnPost)
  assert.equal(getOnPost.status, 405)
  assert.equal(getOnPost.headers.allow, 'POST')
})

test('POST 未授权/跨站先于内容校验被拒绝', async () => {
  const postRoute = { method: 'POST', path: '/api/whale-doodle/critique', handler: async () => ({ status: 200, json: { ok: true } }) }
  const handler = createHttpHandler({}, postRoute)
  const remote = fakeRes()
  await handler(postReq({ remote: '203.0.113.7', headers: { host: null, origin: undefined } }), remote)
  assert.equal(remote.status, 403)
  const peerReject = fakeRes()
  await handler(postReq(), peerReject, { principal: { id: 'u1' }, signal: { aborted: true } })
  assert.equal(peerReject.status, 401)
})

test('二进制响应：Buffer 直接输出且保留安全头', async () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const assetRoute = {
    method: 'GET', path: '/api/whale-doodle/asset',
    handler: async () => ({
      status: 200,
      headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400', 'content-length': String(png.length) },
      body: png,
    }),
  }
  const res = fakeRes()
  await createHttpHandler({}, assetRoute)(req({ url: '/api/whale-doodle/asset?name=whale-happy.png' }), res)
  assert.equal(res.status, 200)
  assert.ok(Buffer.isBuffer(res.body))
  assert.deepEqual([...res.body], [...png])
  assert.equal(res.headers['content-type'], 'image/png')
  assert.equal(res.headers['cache-control'], 'public, max-age=86400')
  assert.equal(res.headers['x-content-type-options'], 'nosniff')
  assert.equal(res.headers['referrer-policy'], 'no-referrer')
  assert.equal(res.headers['content-length'], '8')
})

test('处理器异常被捕获为 500 JSON，不逃逸', async () => {
  const boomRoute = { method: 'GET', path: '/x', handler: async () => { throw new Error('炸鱼了') } }
  const res = fakeRes()
  await createHttpHandler({}, boomRoute)(req({ url: '/x' }), res)
  assert.equal(res.status, 500)
  const body = JSON.parse(res.body)
  assert.equal(body.ok, false)
  assert.equal(body.code, 'INTERNAL_ERROR')
})
