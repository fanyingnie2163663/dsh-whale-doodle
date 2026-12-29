/**
 * 肥鱼涂鸦本 · 防御式只读宿主适配层。
 * 优先 sessionQuery；无 sessionQuery 或为空时降级为多帧 zstd 读盘（带安全上限）。
 * @module dsh-whale-doodle/host
 */
import { existsSync, lstatSync, readdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import * as zlib from 'node:zlib'

const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
const MAX_WARNINGS = 20
const MAX_WARNING_CHARS = 400
const SESSION_FILE = 'session.v4.jsonl.zstd'

export function isObject(v) { return typeof v === 'object' && v !== null && !Array.isArray(v) }
export function describeError(error) {
  if (error instanceof Error) return error.message || error.name
  try { return String(error) } catch { return 'unknown error' }
}
export function tryGet(ctx, name) {
  try {
    if (!ctx) return undefined
    if (typeof ctx.get === 'function') return ctx.get(name)
    return ctx[name]
  } catch { return undefined }
}

/** Resolve the DSH home directory without touching it. */
export function resolveDshHome(options = {}) {
  const opts = isObject(options) ? options : {}
  if (typeof opts.home === 'string' && opts.home.trim() !== '') return opts.home.trim()
  if (typeof opts.profileContext?.home === 'string' && opts.profileContext.home.trim() !== '') return opts.profileContext.home.trim()
  if (typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim() !== '') return process.env.DSH_HOME.trim()
  return join(homedir(), '.dsh')
}

function findMagicPositions(buf) {
  const positions = []
  let offset = 0
  for (;;) {
    const idx = buf.indexOf(ZSTD_MAGIC, offset)
    if (idx < 0) break
    positions.push(idx)
    offset = idx + 1
  }
  return positions
}

const SAFE_SESSION_ID = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}$/
const DEFAULT_MAX_DECOMPRESSED_BYTES = 32 * 1024 * 1024
const MAX_FRAME_LOOKAHEAD = 8

/**
 * 按 zstd 帧魔数 0x28 0xB5 0x2F 0xFD 切分并逐帧容错解压。
 * Node zlib.zstdDecompressSync 单次只解压第 1 帧，因此必须循环。
 * 防护：限制单会话解压后总字节上限（默认 32 MiB）及每帧最大前瞻次数（线性 O(K)），防止解压炸弹与主线程卡死。
 * @param {Buffer|Uint8Array} input
 * @param {{ maxOutputBytes?: number }} [options]
 * @returns {Buffer}
 */
export function decompressMultiFrameZstd(input, options = {}) {
  if (!(input instanceof Uint8Array)) throw new TypeError('decompressMultiFrameZstd expects a Buffer or Uint8Array')
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input.buffer, input.byteOffset, input.byteLength)
  if (buf.length === 0) return Buffer.alloc(0)
  const decompress = zlib.zstdDecompressSync
  if (typeof decompress !== 'function') throw new Error('当前 Node 运行时不支持 zlib.zstdDecompressSync（需要 Node 20.19+ 内置 zstd 支持）')
  const maxOutputBytes = Number.isInteger(options?.maxOutputBytes) && options.maxOutputBytes > 0
    ? options.maxOutputBytes
    : DEFAULT_MAX_DECOMPRESSED_BYTES
  const positions = findMagicPositions(buf)
  if (positions.length === 0) return Buffer.alloc(0)
  const outputs = []
  let totalOut = 0
  const tryDecode = (buffer, remaining) => {
    try { return decompress(buffer, { maxOutputLength: remaining }) } catch { return null }
  }
  let startIdx = 0
  let guard = 0
  while (startIdx < positions.length && guard < 100000 && totalOut < maxOutputBytes) {
    guard += 1
    let decoded = false
    const maxEndIdx = Math.min(positions.length, startIdx + MAX_FRAME_LOOKAHEAD)
    for (let endIdx = startIdx + 1; endIdx <= maxEndIdx; endIdx += 1) {
      const end = endIdx < positions.length ? positions[endIdx] : buf.length
      const slice = buf.subarray(positions[startIdx], end)
      const remaining = maxOutputBytes - totalOut
      if (remaining <= 0) break
      const out = tryDecode(slice, remaining)
      if (out !== null) {
        outputs.push(out)
        totalOut += out.length
        startIdx = endIdx
        decoded = true
        break
      }
    }
    if (!decoded) break
  }
  return Buffer.concat(outputs)
}

function parseJsonl(text) {
  const events = []
  if (typeof text !== 'string') return events
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed === '') continue
    try {
      const parsed = JSON.parse(trimmed)
      if (isObject(parsed)) events.push(parsed)
    } catch { /* tolerate a corrupt line */ }
  }
  return events
}

function parseJsonlBuffer(buf) {
  if (buf.length === 0) return []
  const events = []
  // 多帧各自可能包含独立的 JSONL 片段（甚至一行被拆到帧边界），统一按换行拼接后解析。
  // 由于帧是压缩后再拼接的，逐帧解压后的文本依次拼接即可还原行。
  const text = buf.toString('utf8')
  return parseJsonl(text)
}

function extractMetaFromEvents(events, fallback) {
  let title = ''
  let createdAt
  let updatedAt
  for (const ev of events) {
    if (!isObject(ev)) continue
    const type = String(ev.type || '')
    const data = isObject(ev.data) ? ev.data : {}
    if (type === 'session/meta' || type === 'session/title' || type === 'session/info' || type === 'meta') {
      if (typeof data.title === 'string' && data.title !== '') title = data.title
      if (data.createdAt !== undefined && createdAt === undefined) createdAt = data.createdAt
      if (data.updatedAt !== undefined) updatedAt = data.updatedAt
    }
    if (title === '' && type === 'session/title' && typeof ev.title === 'string') title = ev.title
  }
  return { title, createdAt: createdAt ?? fallback?.createdAt, updatedAt: updatedAt ?? fallback?.updatedAt }
}

function normalizeTime(value, fallback) {
  if (typeof value === 'number' && Number.isFinite(value)) return value < 1e12 ? Math.round(value * 1000) : Math.round(value)
  if (typeof value === 'string' && value !== '') { const n = Date.parse(value); if (Number.isFinite(n)) return n }
  return fallback
}
function normalizeSessionMeta(raw, index = 0) {
  if (!isObject(raw)) return null
  // DSH 0.4 SessionRecord / SessionHeader：id、createdAt、cwd 等字段位于 header 内；兼容旧版扁平元数据。
  const header = isObject(raw.header) ? raw.header : null
  const idRaw = raw.id ?? raw.sessionId ?? raw.session_id ?? raw.sessionID ?? header?.id ?? ''
  const id = typeof idRaw === 'string' || typeof idRaw === 'number' ? String(idRaw).slice(0, 128) : ''
  if (id === '') return null
  const now = Date.now()
  const createdRaw = raw.createdAt ?? raw.created_at ?? raw.created ?? raw.startedAt ?? header?.createdAt ?? header?.created_at
  const updatedRaw = raw.updatedAt ?? raw.updated_at ?? raw.modifiedAt ?? raw.lastActiveAt ?? header?.updatedAt ?? header?.updated_at
  const titleRaw = typeof raw.title === 'string' ? raw.title : typeof raw.sessionTitle === 'string' ? raw.sessionTitle : typeof header?.title === 'string' ? header.title : ''
  const workspaceRaw = typeof raw.workspace === 'string'
    ? raw.workspace
    : typeof raw.workspacePath === 'string'
      ? raw.workspacePath
      : typeof raw.cwd === 'string'
        ? raw.cwd
        : typeof header?.cwd === 'string'
          ? header.cwd
          : typeof header?.workspace === 'string' ? header.workspace : ''
  return {
    id,
    title: titleRaw.slice(0, 200),
    createdAt: normalizeTime(createdRaw, now - index),
    updatedAt: normalizeTime(updatedRaw ?? createdRaw, normalizeTime(createdRaw, now)),
    workspace: workspaceRaw,
  }
}

export function createHostAdapter(ctx, options = {}) {
  const opts = isObject(options) ? options : {}
  const dshHome = resolveDshHome({
    home: opts.home,
    profileContext: (() => { const pc = tryGet(ctx, 'profileContext'); return isObject(pc) ? pc : undefined })(),
  })
  const maxSessions = Number.isInteger(opts.maxSessions) && opts.maxSessions > 0 ? Math.min(500, opts.maxSessions) : 240
  const maxFileBytes = Number.isInteger(opts.maxFileBytes) && opts.maxFileBytes > 0 ? opts.maxFileBytes : 16 * 1024 * 1024
  const maxTotalBytes = Number.isInteger(opts.maxTotalBytes) && opts.maxTotalBytes > 0 ? opts.maxTotalBytes : 128 * 1024 * 1024
  const warnings = []
  let source = 'empty'
  let diskIndex = null
  let sessionQuery = null

  const warn = (message) => {
    const text = String(message).slice(0, MAX_WARNING_CHARS)
    if (warnings.includes(text)) return
    warnings.push(text)
    if (warnings.length > MAX_WARNINGS) warnings.shift()
  }

  const probeSessionQuery = () => {
    const candidate = tryGet(ctx, 'sessionQuery')
    if (!isObject(candidate)) return null
    if (typeof candidate.listSessions !== 'function' || typeof candidate.readSession !== 'function') return null
    return candidate
  }

  async function listFromSessionQuery() {
    const sq = sessionQuery || (sessionQuery = probeSessionQuery())
    if (!sq) return null
    try {
      const listed = await sq.listSessions()
      const rows = Array.isArray(listed) ? listed : isObject(listed) && Array.isArray(listed.sessions) ? listed.sessions : []
      const metas = rows.map(normalizeSessionMeta).filter(Boolean)
      if (metas.length === 0) return []
      let snapshots = null
      if (typeof sq.readTitleSnapshots === 'function') {
        try {
          snapshots = await sq.readTitleSnapshots(metas.map((m) => m.id))
        } catch (error) {
          warn('sessionQuery.readTitleSnapshots 读取失败，已降级忽略：' + describeError(error))
        }
      }
      const titleMap = normalizeTitleSnapshotEntries(snapshots)
      return metas.map((m) => {
        const t = titleMap.get(m.id)
        if (!t) return m
        const next = { ...m, title: t.title }
        if (typeof t.updatedAt === 'number' && Number.isFinite(t.updatedAt) && t.updatedAt > (next.updatedAt || 0)) {
          next.updatedAt = t.updatedAt
        }
        return next
      }).sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
    } catch (error) {
      warn('sessionQuery.listSessions 读取失败，尝试磁盘降级：' + describeError(error))
      return null
    }
  }

  function normalizeTitleSnapshotEntries(snapshots) {
    const map = new Map()
    const put = (idRaw, titleRaw, updatedRaw) => {
      const id = typeof idRaw === 'string' || typeof idRaw === 'number' ? String(idRaw).slice(0, 128) : ''
      if (id === '') return
      let title = ''
      let updatedAt
      if (typeof titleRaw === 'string') {
        title = titleRaw
      } else if (isObject(titleRaw)) {
        title = typeof titleRaw.title === 'string' ? titleRaw.title : typeof titleRaw.sessionTitle === 'string' ? titleRaw.sessionTitle : ''
        updatedAt = titleRaw.updatedAt ?? titleRaw.updated_at ?? titleRaw.updated
      }
      if (updatedRaw !== undefined && updatedRaw !== null) updatedAt = updatedRaw
      if (title === '') return
      const normalizedUpdated = updatedAt === undefined || updatedAt === null ? undefined : normalizeTime(updatedAt, undefined)
      const existing = map.get(id)
      map.set(id, {
        title: title.slice(0, 200),
        ...(normalizedUpdated !== undefined ? { updatedAt: normalizedUpdated } : existing?.updatedAt !== undefined ? { updatedAt: existing.updatedAt } : {}),
      })
    }
    if (snapshots instanceof Map) {
      for (const [k, v] of snapshots.entries()) {
        if (typeof v === 'string') put(k, v)
        else if (isObject(v)) put(k, v.title ?? v.sessionTitle ?? '', v.updatedAt)
      }
      return map
    }
    if (Array.isArray(snapshots)) {
      for (const row of snapshots) {
        if (!isObject(row)) continue
        if (row.status === 'rejected') continue
        // DSH 0.4 SessionTitleObservationResult：{ sessionId, status: 'fulfilled', value: { session, title: { title, updatedAt } } }
        if (row.status === 'fulfilled' || isObject(row.value)) {
          const value = row.value
          if (!isObject(value)) continue
          const session = isObject(value.session) ? value.session : null
          const sessionHeader = session && isObject(session.header) ? session.header : null
          const id = row.sessionId ?? row.session_id ?? row.id ?? session?.id ?? sessionHeader?.id ?? ''
          if (typeof value.title === 'string') put(id, value.title, row.updatedAt)
          else if (isObject(value.title)) put(id, value.title, value.title.updatedAt ?? value.title.updated_at)
          continue
        }
        // 旧版数组形态：{ id / sessionId, title / sessionTitle }
        put(row.id ?? row.sessionId ?? row.session_id ?? '', row.title ?? row.sessionTitle ?? '', row.updatedAt)
      }
      return map
    }
    if (isObject(snapshots)) {
      for (const [k, v] of Object.entries(snapshots)) {
        if (typeof v === 'string') put(k, v)
        else if (isObject(v)) put(k, v.title ?? v.sessionTitle ?? '', v.updatedAt)
      }
    }
    return map
  }

  function normalizeTitleSnapshots(snapshots) {
    const map = new Map()
    for (const [id, entry] of normalizeTitleSnapshotEntries(snapshots).entries()) {
      map.set(id, entry.title)
    }
    return map
  }

  async function scanDisk() {
    const sessionsRoot = join(dshHome, 'sessions')
    const index = new Map()
    const metas = []
    if (!existsSync(sessionsRoot)) return { metas, index }
    let totalBytes = 0
    let scannedWorkspaces = 0
    let workspaceDirs = []
    try { workspaceDirs = readdirSync(sessionsRoot, { withFileTypes: true }).filter((e) => e.isDirectory()) } catch (error) {
      warn('读取本机会话目录失败：' + describeError(error)); return { metas, index }
    }
    for (const ws of workspaceDirs) {
      if (scannedWorkspaces >= 60) { warn('工作区数量超过扫描上限，已截断扫描'); break }
      scannedWorkspaces += 1
      let sessionDirs = []
      try { sessionDirs = readdirSync(join(sessionsRoot, ws.name), { withFileTypes: true }).filter((e) => e.isDirectory()) } catch { continue }
      for (const sd of sessionDirs) {
        const id = sd.name
        if (!SAFE_SESSION_ID.test(id)) continue
        const file = join(sessionsRoot, ws.name, id, SESSION_FILE)
        let st
        try { st = lstatSync(file) } catch { continue }
        if (!st.isFile() || st.isSymbolicLink()) continue
        if (st.size > maxFileBytes) { warn('跳过超过单文件上限的会话：' + id); continue }
        index.set(id, { file, size: st.size, mtimeMs: st.mtimeMs, workspace: ws.name, birthtimeMs: st.birthtimeMs || st.mtimeMs })
      }
    }
    const ordered = [...index.entries()].sort((a, b) => b[1].mtimeMs - a[1].mtimeMs)
    for (const [id, info] of ordered) {
      if (metas.length >= maxSessions) { warn('本机会话数量超过扫描上限，仅展示最近 ' + maxSessions + ' 场'); break }
      if (totalBytes + info.size > maxTotalBytes) { warn('本机会话总字节数超过扫描上限，已截断'); break }
      totalBytes += info.size
      metas.push({
        id,
        title: '',
        createdAt: Math.round(info.birthtimeMs || info.mtimeMs),
        updatedAt: Math.round(info.mtimeMs),
        workspace: info.workspace,
      })
    }
    return { metas, index }
  }

  async function ensureDisk(force) {
    if (diskIndex !== null && !force) return diskIndex
    const scanned = await scanDisk()
    diskIndex = scanned.index
    diskReturnCache = scanned.metas
    return diskIndex
  }
  let diskReturnCache = []

  async function readFromSessionQuery(id) {
    const sq = sessionQuery || (sessionQuery = probeSessionQuery())
    if (!sq) return null
    try {
      let raw
      try { raw = await sq.readSession(id) } catch (firstError) {
        raw = await sq.readSession({ id })
      }
      if (Array.isArray(raw)) return { events: raw }
      if (isObject(raw)) {
        const events = Array.isArray(raw.events) ? raw.events : Array.isArray(raw.history) ? raw.history : Array.isArray(raw.messages) ? raw.messages : []
        // DSH 0.4 SessionLogSnapshot：{ session: SessionHeader, inheritedEventCount, events }；兼容旧版 { events, meta }。
        const metaSource = isObject(raw.meta) ? raw.meta : isObject(raw.session) ? raw.session : raw
        const meta = isObject(metaSource) ? { ...metaSource } : { id }
        const normalized = normalizeSessionMeta(metaSource, 0)
        if (normalized) {
          const header = isObject(metaSource.header) ? metaSource.header : null
          const hasCreated = (metaSource.createdAt ?? metaSource.created_at ?? metaSource.created ?? metaSource.startedAt ?? header?.createdAt ?? header?.created_at) !== undefined
          const hasUpdated = (metaSource.updatedAt ?? metaSource.updated_at ?? metaSource.modifiedAt ?? metaSource.lastActiveAt ?? header?.updatedAt ?? header?.updated_at) !== undefined
          meta.id = normalized.id
          if (normalized.title !== '') meta.title = normalized.title
          if (normalized.workspace !== '') meta.workspace = normalized.workspace
          if (hasCreated) meta.createdAt = normalized.createdAt
          if (hasUpdated) meta.updatedAt = normalized.updatedAt
        } else if (!meta.id) {
          meta.id = id
        }
        return { events, meta }
      }
      return null
    } catch (error) {
      warn('sessionQuery.readSession(' + id + ') 读取失败：' + describeError(error))
      return null
    }
  }

  async function readFromDisk(id) {
    if (!SAFE_SESSION_ID.test(id)) return null
    const index = await ensureDisk(false)
    let info = index.get(id)
    if (!info) {
      // 可能会话在扫描后被新建：强制重扫一次
      const fresh = await ensureDisk(true)
      info = fresh.get(id)
      if (!info) return null
    }
    if (info.size > maxFileBytes) { warn('会话文件超过大小上限，已跳过：' + id); return null }
    try {
      const st = lstatSync(info.file)
      if (!st.isFile() || st.isSymbolicLink() || st.size > maxFileBytes) {
        warn('会话文件状态或大小不合法，已跳过：' + id)
        return null
      }
      const raw = await readFile(info.file)
      if (raw.length > maxFileBytes) { warn('会话文件超过大小上限，已跳过：' + id); return null }
      const decompressed = decompressMultiFrameZstd(raw, { maxOutputBytes: DEFAULT_MAX_DECOMPRESSED_BYTES })
      const text = decompressed.toString('utf8')
      if (!/"(?:cua|cua_[^"]*|ego|ego[_-][^"]*|mcp__ego[^"]*|skydive[^"]*|dsh-skydive[^"]*|dsh-codex-cua|codex-cua|mcp__cua__[^"]*|mcp_cua_[^"]*|computer|computer_use|computer-use)"/i.test(text)) {
        const headEvents = parseJsonl(text.slice(0, 8192))
        const metaFromHead = extractMetaFromEvents(headEvents, { createdAt: info.birthtimeMs || info.mtimeMs, updatedAt: info.mtimeMs })
        return {
          events: [],
          meta: { id, title: metaFromHead.title, createdAt: normalizeTime(metaFromHead.createdAt, info.birthtimeMs || info.mtimeMs), updatedAt: normalizeTime(metaFromHead.updatedAt, info.mtimeMs) },
        }
      }
      const events = parseJsonl(text)
      const metaFromEvents = extractMetaFromEvents(events, { createdAt: info.birthtimeMs || info.mtimeMs, updatedAt: info.mtimeMs })
      return {
        events,
        meta: { id, title: metaFromEvents.title, createdAt: normalizeTime(metaFromEvents.createdAt, info.birthtimeMs || info.mtimeMs), updatedAt: normalizeTime(metaFromEvents.updatedAt, info.mtimeMs) },
      }
    } catch (error) {
      warn('读取会话文件失败（' + id + '）：' + describeError(error))
      return null
    }
  }

  return {
    get dshHome() { return dshHome },
    source: () => source,
    warnings: () => [...warnings],
    addWarning: warn,
    async listSessions() {
      const fromSq = await listFromSessionQuery()
      if (fromSq !== null && fromSq.length > 0) {
        source = 'sessionQuery'
        return fromSq
      }
      const diskIndexNow = await ensureDisk(true)
      const diskMetas = []
      let totalBytes = 0
      for (const meta of diskReturnCache) {
        const info = diskIndexNow.get(meta.id)
        if (info && totalBytes + info.size > maxTotalBytes) { warn('本机会话总字节数超过扫描上限，已截断'); break }
        if (info) totalBytes += info.size
        diskMetas.push(meta)
      }
      if (diskMetas.length > 0) {
        source = 'disk-zstd'
        if (fromSq !== null) warn('sessionQuery 暂无会话，已降级读取本机磁盘会话')
        return diskMetas
      }
      source = 'empty'
      return []
    },
    async readSession(id) {
      const safeId = typeof id === 'string' ? id : ''
      if (!SAFE_SESSION_ID.test(safeId)) return null
      if (source === 'sessionQuery') {
        const fromSq = await readFromSessionQuery(safeId)
        if (fromSq !== null) return fromSq
      }
      const fromDisk = await readFromDisk(safeId)
      if (fromDisk !== null) return fromDisk
      const fromSqFallback = await readFromSessionQuery(safeId)
      return fromSqFallback
    },
    async readTitleSnapshots(ids) {
      const sq = sessionQuery || (sessionQuery = probeSessionQuery())
      if (!sq || typeof sq.readTitleSnapshots !== 'function') return new Map()
      try {
        const list = Array.isArray(ids) ? ids.filter((x) => typeof x === 'string') : []
        const raw = await sq.readTitleSnapshots(list)
        return normalizeTitleSnapshots(raw)
      } catch (error) {
        warn('readTitleSnapshots 失败：' + describeError(error))
        return new Map()
      }
    },
  }
}
