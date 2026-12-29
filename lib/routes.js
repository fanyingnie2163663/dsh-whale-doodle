/**
 * 肥鱼涂鸦本 · 只读 GET 路由 + 皮肤资源路由 + 唯一 POST 锐评路由（轻量 TTL 缓存）。
 * @module dsh-whale-doodle/routes
 */
import { extractDoodleSession } from './adapters.js'
import { curateMosaic, curatePainting, toPaintingSummary } from './curator.js'
import { createCritiqueService, getCritiqueCapabilities, parseFallbackPainting } from './critique.js'
import { isObject } from './host.js'
import { createSkinsRoutes } from './skins.js'

export const PLUGIN_NAME = 'dsh-whale-doodle'
export const PLUGIN_VERSION = '0.2.1'
const ID_PATTERN = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}$/
const ENGINE_VALUES = new Set(['all', 'desktop', 'browser'])
const DEFAULT_TTL_MS = 15000
const MAX_SESSIONS = 120
const GALLERY_LIMIT_DEFAULT = 60
const GALLERY_LIMIT_MAX = 120
const MOSAIC_LIMIT_DEFAULT = 20
const MOSAIC_LIMIT_MAX = 40

function fail(status, code, error) {
  return { status, json: { ok: false, code, error } }
}
function parseEngine(raw) {
  if (raw === undefined || raw === '') return { value: 'all' }
  if (typeof raw !== 'string' || !ENGINE_VALUES.has(raw)) {
    return { error: fail(400, 'INVALID_ENGINE', 'engine 参数非法：仅支持 all、desktop、browser') }
  }
  return { value: raw }
}
function parseLimit(raw, fallback, max, name) {
  if (raw === undefined || raw === '') return { value: fallback }
  if (typeof raw !== 'string' || !/^\d{1,6}$/.test(raw)) {
    return { error: fail(400, 'INVALID_LIMIT', name + ' 参数非法：必须是正整数') }
  }
  const n = Number(raw)
  if (!Number.isInteger(n) || n < 1) return { error: fail(400, 'INVALID_LIMIT', name + ' 参数非法：必须是大于 0 的整数') }
  return { value: Math.min(max, n), clamped: n > max }
}
function parseWindow(raw) {
  if (raw === undefined || raw === '') return { value: 'all' }
  if (raw === 'all') return { value: 'all' }
  if (typeof raw !== 'string' || !ID_PATTERN.test(raw)) {
    return { error: fail(400, 'INVALID_WINDOW', 'window 参数非法：仅支持 all 或合法窗口 ID') }
  }
  return { value: raw }
}
function parseId(raw) {
  if (typeof raw !== 'string' || raw === '') return { error: fail(400, 'INVALID_ID', '缺少 id 参数（会话 ID）') }
  if (!ID_PATTERN.test(raw)) return { error: fail(400, 'INVALID_ID', 'id 参数非法：仅允许字母、数字、点、下划线与连字符，长度 1-128') }
  return { value: raw }
}

/**
 * @param {{ host: object, ctx?: object, dshHome?: string, assetsDir?: string, now?: () => number, ttlMs?: number, version?: string }} deps
 */
export function createRoutes(deps) {
  const host = isObject(deps) ? deps.host : undefined
  if (!isObject(host) || typeof host.listSessions !== 'function' || typeof host.readSession !== 'function') {
    throw new TypeError('createRoutes requires a host adapter with listSessions/readSession')
  }
  const ctx = isObject(deps) ? deps.ctx : undefined
  const now = typeof deps.now === 'function' ? deps.now : () => Date.now()
  const ttlMs = Number.isInteger(deps.ttlMs) && deps.ttlMs >= 0 ? deps.ttlMs : DEFAULT_TTL_MS
  const version = typeof deps.version === 'string' && deps.version !== '' ? deps.version : PLUGIN_VERSION

  let skinsHome = ''
  if (typeof deps.dshHome === 'string' && deps.dshHome.trim() !== '') skinsHome = deps.dshHome.trim()
  else {
    try {
      if (typeof host.dshHome === 'string' && host.dshHome.trim() !== '') skinsHome = host.dshHome.trim()
    } catch { skinsHome = '' }
  }

  let cache = null // { at, source, warnings, entries: [{ meta, extracted, painting, summary }] }
  let inFlight = null

  async function loadAll(force) {
    if (!force && cache !== null && ttlMs > 0 && now() - cache.at < ttlMs) return cache
    if (!force && inFlight !== null) return inFlight
    const task = (async () => {
      const warnings = []
      const entries = []
      let source = 'empty'
      const seen = new Set()
      try {
        const listed = await host.listSessions()
        source = typeof host.source === 'function' ? host.source() : 'empty'
        if (typeof host.source !== 'function') source = Array.isArray(listed) && listed.length > 0 ? 'sessionQuery' : 'empty'
        const sessions = Array.isArray(listed) ? listed : []
        const ordered = [...sessions]
          .filter((m) => isObject(m) && typeof m.id === 'string' && ID_PATTERN.test(m.id) && !seen.has(m.id) && seen.add(m.id))
          .sort((a, b) => (Number(b.updatedAt ?? b.createdAt ?? 0) - Number(a.updatedAt ?? a.createdAt ?? 0)))
          .slice(0, MAX_SESSIONS)
        if (sessions.length > MAX_SESSIONS) warnings.push('会话数量较多，仅策展最近 ' + MAX_SESSIONS + ' 场')
        for (const meta of ordered) {
          try {
            const raw = await host.readSession(meta.id)
            if (raw === null || raw === undefined) { warnings.push('会话读取失败，已跳过：' + meta.id); continue }
            const rawEvents = Array.isArray(raw) ? raw : Array.isArray(raw.events) ? raw.events : []
            if (rawEvents.length === 0) continue
            const rawMeta = isObject(raw.meta) ? raw.meta : {}
            const mergedMeta = { ...meta, ...rawMeta }
            if ((!mergedMeta.title || mergedMeta.title === '') && meta.title) mergedMeta.title = meta.title
            if (typeof meta.createdAt === 'number' && Number.isFinite(meta.createdAt) && (typeof rawMeta.createdAt !== 'number' || !Number.isFinite(rawMeta.createdAt))) {
              mergedMeta.createdAt = meta.createdAt
            }
            const listUpdated = typeof meta.updatedAt === 'number' && Number.isFinite(meta.updatedAt) ? meta.updatedAt : undefined
            const rawUpdated = typeof rawMeta.updatedAt === 'number' && Number.isFinite(rawMeta.updatedAt) ? rawMeta.updatedAt : undefined
            if (listUpdated !== undefined && (rawUpdated === undefined || listUpdated > rawUpdated)) {
              mergedMeta.updatedAt = listUpdated
            }
            const extracted = extractDoodleSession(mergedMeta, rawEvents)
            // 没有任何可绘制/可记录事件则跳过，避免空画作污染画廊
            if (!Array.isArray(extracted.events) || extracted.events.length === 0) {
              if (Array.isArray(extracted.warnings)) for (const w of extracted.warnings) warnings.push(w)
              continue
            }
            const painting = curatePainting(extracted, { maxPreview: 120 })
            entries.push({ meta: mergedMeta, extracted, painting, summary: toPaintingSummary(painting) })
            for (const w of extracted.warnings) warnings.push(w)
          } catch (error) {
            warnings.push('策展会话失败（' + meta.id + '）：' + (error?.message || String(error)))
          }
        }
        if (typeof host.warnings === 'function') {
          for (const w of host.warnings() || []) if (!warnings.includes(w)) warnings.push(w)
        }
        if (entries.length === 0 && source === 'empty') warnings.push('还没有发现可绘制的大肥鱼会话轨迹，快开启一次电脑操控吧')
      } catch (error) {
        warnings.push('读取会话列表失败：' + (error?.message || String(error)))
      }
      cache = { at: now(), source: entries.length === 0 && source !== 'empty' ? source : source, warnings: [...new Set(warnings)], entries }
      return cache
    })()
    inFlight = task
    try {
      return await task
    } finally {
      if (inFlight === task) inFlight = null
    }
  }

  async function refreshIfRequested(query) {
    const refresh = typeof query?.refresh === 'string' && (query.refresh === '1' || query.refresh === 'true')
    return loadAll(refresh)
  }

  function filterByEngine(entries, engine) {
    if (engine === 'all') return entries
    return entries.filter((e) => e.summary.engine === engine || e.summary.engine === 'mixed')
  }

  async function resolveCritiquePainting(paintingId, rawBody) {
    let data
    try { data = await loadAll(false) } catch { data = { entries: [] } }
    const entries = Array.isArray(data.entries) ? data.entries : []
    const entry = entries.find((e) => e.summary?.id === paintingId || e.painting?.id === paintingId)
    if (entry) {
      const p = entry.painting
      return {
        painting: {
          id: p.id,
          stats: p.stats,
          geometry: p.geometry,
          engineLabel: p.engineLabel,
          durationMs: p.durationMs,
        },
      }
    }
    if (paintingId === 'mosaic' || paintingId.startsWith('demo-')) {
      return { painting: parseFallbackPainting(paintingId, isObject(rawBody) ? rawBody.summary : undefined) }
    }
    return { error: { status: 404, code: 'NOT_FOUND', error: '没有找到这幅大肥鱼涂鸦：' + paintingId } }
  }

  const critiqueService = createCritiqueService({ ctx, now, resolvePainting: resolveCritiquePainting })

  const healthRoute = {
    method: 'GET',
    path: '/api/whale-doodle/health',
    async handler(query) {
      const data = await refreshIfRequested(query)
      const warnings = [...data.warnings]
      const caps = getCritiqueCapabilities(ctx)
      return {
        status: 200,
        json: {
          ok: true,
          plugin: PLUGIN_NAME,
          version,
          source: data.source,
          capabilities: { skins: true, critique: caps.critique, vision: caps.vision },
          warnings,
        },
      }
    },
  }

  const galleryRoute = {
    method: 'GET',
    path: '/api/whale-doodle/gallery',
    async handler(query) {
      const engine = parseEngine(query?.engine)
      if (engine.error) return engine.error
      const limit = parseLimit(query?.limit, GALLERY_LIMIT_DEFAULT, GALLERY_LIMIT_MAX, 'limit')
      if (limit.error) return limit.error
      const data = await refreshIfRequested(query)
      const filtered = filterByEngine(data.entries, engine.value)
      const allSummaries = filtered.map((e) => e.summary)
      const paintings = allSummaries.slice(0, limit.value)
      const totals = {
        paintings: allSummaries.length,
        desktopCount: allSummaries.filter((p) => p.engine === 'desktop' || p.engine === 'mixed').length,
        browserCount: allSummaries.filter((p) => p.engine === 'browser' || p.engine === 'mixed').length,
        totalSteps: allSummaries.reduce((sum, p) => sum + Number(p.stats?.totalActions || 0), 0),
        totalClicks: allSummaries.reduce((sum, p) => sum + Number(p.stats?.clicks || 0), 0),
        totalBonks: allSummaries.reduce((sum, p) => sum + Number(p.stats?.bonks || 0), 0),
        totalDistancePx: allSummaries.reduce((sum, p) => sum + Number(p.stats?.distancePx || 0), 0),
      }
      const warnings = [...data.warnings]
      if (limit.clamped) warnings.push('limit 超过上限，已自动收敛为 ' + GALLERY_LIMIT_MAX)
      return {
        status: 200,
        json: {
          ok: true, generatedAt: new Date(now()).toISOString(), source: data.source,
          engineFilter: engine.value, totals, paintings, warnings,
        },
      }
    },
  }

  const paintingRoute = {
    method: 'GET',
    path: '/api/whale-doodle/painting',
    async handler(query) {
      const id = parseId(query?.id)
      if (id.error) return id.error
      const win = parseWindow(query?.window)
      if (win.error) return win.error
      const data = await refreshIfRequested(query)
      const entry = data.entries.find((e) => e.summary.id === id.value)
      if (!entry) return fail(404, 'NOT_FOUND', '没有找到这幅大肥鱼涂鸦：' + id.value)
      const painting = win.value === 'all' ? entry.painting : curatePainting(entry.extracted, { maxPreview: 120, window: win.value })
      const summary = toPaintingSummary(painting)
      return {
        status: 200,
        json: {
          ok: true,
          painting: {
            ...summary,
            windows: painting.windows, selectedWindow: painting.selectedWindow,
            aspectRatio: painting.aspectRatio, hotspots: painting.hotspots,
            whaleLines: painting.whaleLines, events: painting.events,
          },
          warnings: data.warnings,
        },
      }
    },
  }

  const mosaicRoute = {
    method: 'GET',
    path: '/api/whale-doodle/mosaic',
    async handler(query) {
      const engine = parseEngine(query?.engine)
      if (engine.error) return engine.error
      const limit = parseLimit(query?.limit, MOSAIC_LIMIT_DEFAULT, MOSAIC_LIMIT_MAX, 'limit')
      if (limit.error) return limit.error
      const data = await refreshIfRequested(query)
      const filtered = filterByEngine(data.entries, engine.value).slice(0, limit.value)
      const mosaic = curateMosaic(filtered.map((e) => e.summary), { maxLayers: limit.value, maxStrokesPerLayer: 36 })
      return {
        status: 200,
        json: {
          ok: true, ...mosaic, source: data.source,
          warnings: [...data.warnings, ...(limit.clamped ? ['limit 超过上限，已自动收敛为 ' + MOSAIC_LIMIT_MAX] : [])],
        },
      }
    },
  }

  const skinRoutes = createSkinsRoutes({
    dshHome: skinsHome,
    ...(typeof deps.assetsDir === 'string' && deps.assetsDir !== '' ? { assetsDir: deps.assetsDir } : {}),
  })

  const critiqueRoute = {
    method: 'POST',
    path: '/api/whale-doodle/critique',
    async handler(body, reqCtx) {
      return critiqueService.handle(body, {
        request: reqCtx?.request,
        signal: reqCtx?.peer?.signal,
      })
    },
  }

  return [healthRoute, galleryRoute, paintingRoute, mosaicRoute, ...skinRoutes, critiqueRoute]
}

export { ID_PATTERN, MAX_SESSIONS, DEFAULT_TTL_MS }
