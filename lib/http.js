/**
 * 肥鱼涂鸦本 · 只读 GET + 受控 POST 锐评 HTTP 访问围栏与适配器（零第三方依赖）。
 * 身份顺序：DSH 0.3 Peer -> connection.requestRejection -> connection.admit -> 本机 loopback + Host DNS-Rebinding 校验。
 * POST 额外强制：同源校验 + application/json + 600 KiB 流式请求体上限。
 * @module dsh-whale-doodle/http
 */
import { describeError, isObject, tryGet } from './host.js'

export const JSON_HEADERS = Object.freeze({
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
})
export const POST_BODY_LIMIT_BYTES = 600 * 1024

export function isLoopbackRequest(request) {
  try {
    const address = request?.socket?.remoteAddress
    return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'
  } catch { return false }
}

export function isLoopbackHost(host) {
  if (typeof host !== 'string') return false
  const lower = host.trim().toLowerCase()
  if (lower === '127.0.0.1' || lower === 'localhost' || lower === '[::1]') return true
  const match = /^(127\.0\.0\.1|localhost|\[::1\]):(\d{1,5})$/.exec(lower)
  if (match === null) return false
  const port = Number(match[2])
  return port >= 1 && port <= 65535
}

function headerValue(request, name) {
  try {
    const headers = request?.headers
    if (!isObject(headers)) return ''
    const value = headers[name]
    if (typeof value === 'string') return value.trim()
    if (Array.isArray(value) && value.length > 0) return String(value[0]).trim()
    return ''
  } catch { return '' }
}

export function isAdmittedPeer(peer) {
  if (!isObject(peer)) return false
  const signal = peer.signal
  if (signal !== undefined && signal !== null && (typeof signal !== 'object' || signal.aborted === true)) return false
  const principal = peer.principal
  if (principal !== undefined && principal !== null && !isObject(principal)) return false
  return true
}

function resolveConnection(ctx) {
  const candidate = tryGet(ctx, 'connection')
  try {
    if (!isObject(candidate)) return undefined
    if (typeof candidate.admit === 'function' || typeof candidate.requestRejection === 'function') return candidate
    return undefined
  } catch { return undefined }
}

/**
 * @returns {{ status: 'admitted' } | { status: 'rejected', rejection: number } | { status: 'unconfirmed' }}
 */
export function hostAdmission(ctx, request, peer) {
  if (peer !== undefined && peer !== null) {
    return isAdmittedPeer(peer) ? { status: 'admitted' } : { status: 'rejected', rejection: 401 }
  }
  const connection = resolveConnection(ctx)
  if (connection === undefined) return { status: 'unconfirmed' }
  try {
    if (typeof connection.requestRejection === 'function') {
      const verdict = connection.requestRejection(request)
      if (verdict === undefined) return { status: 'admitted' }
      if (verdict && typeof verdict.then === 'function') return { status: 'rejected', rejection: 503 }
      const status = isObject(verdict) && typeof verdict.status === 'number' ? verdict.status : isObject(verdict) && typeof verdict.rejection === 'number' ? verdict.rejection : 403
      return { status: 'rejected', rejection: status }
    }
    if (typeof connection.admit === 'function') {
      const admission = connection.admit(request)
      if (admission && typeof admission.then === 'function') return { status: 'rejected', rejection: 503 }
      if (isObject(admission)) {
        if (typeof admission.rejection === 'number') return { status: 'rejected', rejection: admission.rejection }
        if (admission.rejected === true) return { status: 'rejected', rejection: 403 }
        if (admission.peer !== undefined && admission.peer !== null) return { status: 'admitted' }
        if (admission.admitted === true) return { status: 'admitted' }
      }
      return { status: 'rejected', rejection: 503 }
    }
  } catch { return { status: 'rejected', rejection: 503 } }
  return { status: 'rejected', rejection: 503 }
}

/**
 * @returns {{ source: 'host' | 'loopback' | '', rejection: number, detail: string }}
 */
export function accessFence(ctx, request, peer) {
  const admission = hostAdmission(ctx, request, peer)
  if (admission.status === 'admitted') return { source: 'host', rejection: 0, detail: 'host-admitted' }
  if (admission.status === 'rejected') return { source: '', rejection: admission.rejection, detail: 'host-admission-rejected' }
  if (!isLoopbackRequest(request)) return { source: '', rejection: 0, detail: 'remote-socket' }
  const host = headerValue(request, 'host').toLowerCase()
  if (host === '') return { source: '', rejection: 0, detail: 'missing-host' }
  if (!isLoopbackHost(host)) return { source: '', rejection: 0, detail: 'non-loopback-host:' + host }
  return { source: 'loopback', rejection: 0, detail: 'loopback' }
}

export function isRequestAllowed(ctx, request, peer) {
  return accessFence(ctx, request, peer).source !== ''
}

function normalizeHostPort(host, scheme) {
  const lower = String(host || '').trim().toLowerCase()
  if (scheme === 'http:' && lower.endsWith(':80')) return lower.slice(0, -3)
  if (scheme === 'https:' && lower.endsWith(':443')) return lower.slice(0, -4)
  return lower
}

/** POST 同源校验：至少存在 Origin 或合法 Sec-Fetch-Site；Origin.host === Host；Sec-Fetch-Site 仅允许 same-origin / none。 */
export function checkSameOrigin(request) {
  const origin = headerValue(request, 'origin')
  const fetchSite = headerValue(request, 'sec-fetch-site').toLowerCase()
  if (origin === '' && fetchSite === '') {
    return { ok: false, detail: 'missing-origin-and-fetch-site' }
  }
  if (fetchSite !== '' && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    return { ok: false, detail: 'sec-fetch-site:' + fetchSite }
  }
  if (origin !== '') {
    const host = headerValue(request, 'host').toLowerCase()
    if (host === '') return { ok: false, detail: 'origin-without-host' }
    let originHost = ''
    let scheme = 'http:'
    try {
      const parsed = new URL(origin)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return { ok: false, detail: 'origin-scheme' }
      scheme = parsed.protocol
      originHost = normalizeHostPort(parsed.host, scheme)
    } catch { return { ok: false, detail: 'invalid-origin' } }
    if (originHost === '' || originHost !== normalizeHostPort(host, scheme)) return { ok: false, detail: 'origin-host-mismatch' }
  }
  return { ok: true, detail: 'same-origin' }
}

function errorBody(code, message, detail) {
  const body = { ok: false, code, error: message }
  if (typeof detail === 'string' && detail !== '') body.detail = detail
  return body
}

function httpError(status, code, message, detail) {
  const error = new Error(message)
  error.status = status
  error.code = code
  if (typeof detail === 'string' && detail !== '') error.detail = detail
  return error
}

export function writeJson(response, status, body, extraHeaders) {
  if (response?.writableEnded === true) return
  let text
  try { text = JSON.stringify(body) } catch {
    text = '{"ok":false,"code":"RESPONSE_SERIALIZE_FAILED","error":"响应序列化失败"}'
  }
  if (typeof text !== 'string') text = ''
  try {
    const headers = extraHeaders && isObject(extraHeaders) ? { ...JSON_HEADERS, ...extraHeaders } : JSON_HEADERS
    response?.writeHead?.(status, headers)
    response?.end?.(text)
  } catch {
    try { response?.end?.() } catch { /* broken stream */ }
  }
}

function writeBinary(response, status, resultHeaders, body) {
  if (response?.writableEnded === true) return
  const rawHeaders = {}
  if (isObject(resultHeaders)) {
    for (const [k, v] of Object.entries(resultHeaders)) rawHeaders[String(k).toLowerCase()] = v
  }
  const headers = {
    ...rawHeaders,
    'content-type': typeof rawHeaders['content-type'] === 'string' && rawHeaders['content-type'] !== '' ? rawHeaders['content-type'] : 'application/octet-stream',
    'cache-control': typeof rawHeaders['cache-control'] === 'string' && rawHeaders['cache-control'] !== '' ? rawHeaders['cache-control'] : 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
  }
  try {
    response?.writeHead?.(status, headers)
    response?.end?.(body)
  } catch {
    try { response?.end?.() } catch { /* broken stream */ }
  }
}

function requestUrl(request) {
  const raw = typeof request?.url === 'string' && request.url !== '' ? request.url : '/'
  try { return new URL(raw, 'http://localhost') } catch { return new URL('/', 'http://localhost') }
}

function toBufferChunk(chunk) {
  if (Buffer.isBuffer(chunk)) return chunk
  if (chunk instanceof Uint8Array) return Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength)
  return Buffer.from(String(chunk ?? ''), 'utf8')
}

/** 流式读取请求体并施加硬上限；超限时暂停流而不提前销毁 socket，确保 413 JSON 正常送达客户端。 */
export async function readRequestBody(request, limit = POST_BODY_LIMIT_BYTES) {
  const max = Number.isInteger(limit) && limit > 0 ? limit : POST_BODY_LIMIT_BYTES
  const contentLength = headerValue(request, 'content-length')
  if (contentLength !== '' && /^\d+$/.test(contentLength) && Number(contentLength) > max) {
    try { request?.pause?.() } catch { /* ignore */ }
    throw httpError(413, 'PAYLOAD_TOO_LARGE', '请求体超过 600 KiB 上限')
  }
  const chunks = []
  let total = 0
  let limitHit = false
  const pushChunk = (chunk) => {
    if (chunk === undefined || chunk === null) return true
    const buf = toBufferChunk(chunk)
    if (buf.length === 0) return true
    total += buf.length
    if (total > max) { limitHit = true; return false }
    chunks.push(buf)
    return true
  }
  if (request && typeof request.on === 'function') {
    await new Promise((resolve, reject) => {
      let settled = false
      const cleanup = () => {
        try {
          request.removeListener?.('data', onData)
          request.removeListener?.('end', onEnd)
          request.removeListener?.('error', onError)
          request.removeListener?.('aborted', onAborted)
        } catch { /* ignore */ }
      }
      const onData = (chunk) => {
        if (settled) return
        if (!pushChunk(chunk)) {
          settled = true
          cleanup()
          try { request.pause?.() } catch { /* ignore */ }
          reject(httpError(413, 'PAYLOAD_TOO_LARGE', '请求体超过 600 KiB 上限'))
        }
      }
      const onEnd = () => {
        if (settled) return
        settled = true
        cleanup()
        resolve()
      }
      const onAborted = () => {
        if (settled) return
        settled = true
        cleanup()
        reject(httpError(400, 'REQUEST_ABORTED', '请求连接已中断'))
      }
      const onError = (error) => {
        if (settled) return
        settled = true
        cleanup()
        reject(error)
      }
      try {
        request.on('data', onData)
        request.on('end', onEnd)
        request.on('error', onError)
        request.on('aborted', onAborted)
        request.resume?.()
      } catch (error) {
        onError(error)
      }
    })
  } else if (request && typeof request[Symbol.asyncIterator] === 'function') {
    for await (const chunk of request) {
      if (!pushChunk(chunk)) break
    }
  } else if (request && request.body !== undefined && request.body !== null) {
    if (!pushChunk(request.body)) limitHit = true
  }
  if (limitHit) throw httpError(413, 'PAYLOAD_TOO_LARGE', '请求体超过 600 KiB 上限')
  return Buffer.concat(chunks)
}

export async function readJsonBody(request, limit = POST_BODY_LIMIT_BYTES) {
  const buf = await readRequestBody(request, limit)
  if (buf.length === 0) throw httpError(400, 'INVALID_JSON', '请求体不是合法 JSON 对象')
  let parsed
  try { parsed = JSON.parse(buf.toString('utf8')) } catch {
    throw httpError(400, 'INVALID_JSON', '请求体不是合法 JSON 对象')
  }
  if (!isObject(parsed)) throw httpError(400, 'INVALID_JSON', '请求体不是合法 JSON 对象')
  return parsed
}

function deliverResult(response, result) {
  if (isObject(result) && (Buffer.isBuffer(result.body) || result.body instanceof Uint8Array)) {
    const status = typeof result.status === 'number' ? result.status : 200
    const body = Buffer.isBuffer(result.body) ? result.body : Buffer.from(result.body.buffer, result.body.byteOffset, result.body.byteLength)
    writeBinary(response, status, result.headers, body)
    return
  }
  if (isObject(result) && typeof result.status === 'number') {
    writeJson(response, result.status, result.json ?? {}, isObject(result.headers) ? result.headers : undefined)
    return
  }
  writeJson(response, 200, result ?? {})
}

export function createHttpHandler(ctx, route) {
  const method = isObject(route) && typeof route.method === 'string' ? route.method.toUpperCase() : 'GET'
  return async (request, response, peer) => {
    try {
      const fence = accessFence(ctx, request, peer)
      if (fence.source === '') {
        if (fence.rejection === 401) {
          writeJson(response, 401, errorBody('UNAUTHORIZED', '需要确认宿主会话身份，请刷新 DSH 页面后重试', 'host admission rejected: 401'))
        } else if (fence.rejection === 503) {
          writeJson(response, 503, errorBody('HOST_AUTH_UNAVAILABLE', '宿主身份校验暂不可用，请稍后重试', 'host admission rejected: 503'))
        } else if (fence.detail.startsWith('non-loopback-host') || fence.detail === 'missing-host') {
          writeJson(response, 403, errorBody('FORBIDDEN', '仅允许在本机地址访问肥鱼涂鸦接口', 'forbidden: DNS rebinding guard (' + fence.detail + ')'))
        } else {
          writeJson(response, 403, errorBody('FORBIDDEN', '仅允许在本机 DSH 页面内访问肥鱼涂鸦接口', 'forbidden: loopback-only (' + fence.detail + ')'))
        }
        return
      }
      const requestMethod = typeof request?.method === 'string' ? request.method.toUpperCase() : ''
      if (method === 'POST') {
        if (requestMethod !== 'POST') {
          writeJson(response, 405, errorBody('METHOD_NOT_ALLOWED', '该接口仅支持 POST 请求', 'method not allowed: ' + requestMethod), { allow: 'POST' })
          return
        }
        const sameOrigin = checkSameOrigin(request)
        if (!sameOrigin.ok) {
          writeJson(response, 403, errorBody('FORBIDDEN', '同源校验未通过，仅允许本机 DSH 页面调用该接口', 'forbidden: same-origin guard (' + sameOrigin.detail + ')'))
          return
        }
        const contentType = headerValue(request, 'content-type').toLowerCase().split(';', 1)[0].trim()
        if (contentType !== 'application/json') {
          writeJson(response, 415, errorBody('UNSUPPORTED_MEDIA_TYPE', '请求体必须为 application/json', 'unsupported content-type'))
          return
        }
        const body = await readJsonBody(request, POST_BODY_LIMIT_BYTES)
        const result = await route.handler(body, { request, response, body, peer })
        deliverResult(response, result)
        return
      }
      if (method !== 'GET') {
        writeJson(response, 405, errorBody('METHOD_NOT_ALLOWED', '肥鱼涂鸦本只读，仅支持 GET 请求', 'method not allowed: ' + method), { allow: 'GET' })
        return
      }
      if (requestMethod !== 'GET') {
        writeJson(response, 405, errorBody('METHOD_NOT_ALLOWED', '肥鱼涂鸦本纯只读，仅支持 GET 请求', 'method not allowed: ' + requestMethod), { allow: 'GET' })
        return
      }
      const url = requestUrl(request)
      const payload = Object.fromEntries(url.searchParams.entries())
      const result = await route.handler(payload, { request, response })
      deliverResult(response, result)
    } catch (error) {
      const status = isObject(error) && typeof error.status === 'number' ? error.status : 500
      const code = isObject(error) && typeof error.code === 'string' ? error.code : 'INTERNAL_ERROR'
      const detail = isObject(error) && typeof error.detail === 'string' ? error.detail : undefined
      if (status === 413) {
        try { request?.resume?.() } catch { /* drain without buffering to avoid Windows TCP RST */ }
        writeJson(response, 413, errorBody(code, describeError(error), detail), { connection: 'close' })
        return
      }
      writeJson(response, status, errorBody(code, describeError(error), detail))
    }
  }
}
