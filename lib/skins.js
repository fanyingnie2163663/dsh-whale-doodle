/**
 * 肥鱼涂鸦本 · 原创 4 表情立绘只读路由 + 本机社区皮肤只读发现（零第三方依赖）。
 * 安全红线：严格白名单、lstatSync 拒绝软链、realpathSync 目录包含校验、单文件 <= 2 MiB、最多 12 个社区皮肤。
 * @module dsh-whale-doodle/skins
 */
import { lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isObject } from './host.js'

export const BUILTIN_SKIN_ID = 'builtin-whale-painter'
export const BUILTIN_SKIN_NAME = '大肥鱼小画家（原创 4 表情）'
export const BUILTIN_ASSET_NAMES = Object.freeze(['whale-happy.png', 'whale-busy.png', 'whale-caught.png', 'whale-proud.png'])
export const MAX_COMMUNITY_SKINS = 12
export const MAX_SKIN_FILE_BYTES = 2 * 1024 * 1024
export const MAX_PROFILES = 16

const BUILTIN_ASSET_SET = new Set(BUILTIN_ASSET_NAMES)
const OWN_PACKAGE = 'dsh-whale-doodle'
const SAFE_PACKAGE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const SAFE_FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const SAFE_PROFILE_NAME = /^[A-Za-z0-9._-]{1,128}$/
const COMMUNITY_ID_PATTERN = /^community:[A-Za-z0-9][A-Za-z0-9._-]{0,63}:[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const SCAN_TTL_MS = 15000
const MEDIA_TYPES = Object.freeze({ '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif' })
const DEFAULT_ASSETS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'assets')
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function hasValidImageMagic(buf, mediaType) {
  if (!Buffer.isBuffer(buf)) return false
  if (mediaType === 'image/png') return buf.length >= 8 && buf.subarray(0, 8).equals(PNG_MAGIC)
  if (mediaType === 'image/webp') return buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP'
  if (mediaType === 'image/gif') {
    if (buf.length < 6) return false
    const sig = buf.subarray(0, 6).toString('ascii')
    return sig === 'GIF87a' || sig === 'GIF89a'
  }
  return false
}

export function isBuiltinAssetName(name) {
  return typeof name === 'string' && BUILTIN_ASSET_SET.has(name)
}

export function builtinSkin() {
  return {
    id: BUILTIN_SKIN_ID,
    name: BUILTIN_SKIN_NAME,
    source: 'builtin',
    plugin: OWN_PACKAGE,
    sprites: {
      happy: 'api/whale-doodle/asset?name=whale-happy.png',
      busy: 'api/whale-doodle/asset?name=whale-busy.png',
      caught: 'api/whale-doodle/asset?name=whale-caught.png',
      proud: 'api/whale-doodle/asset?name=whale-proud.png',
    },
  }
}

function communitySkin(pkg, fileName) {
  const id = 'community:' + pkg + ':' + fileName
  const sprite = 'api/whale-doodle/skin-asset?id=' + encodeURIComponent(id)
  return {
    id,
    name: pkg + ' · ' + fileName.replace(/\.[^.]+$/, '') + '（社区皮肤）',
    source: 'community',
    plugin: pkg,
    sprites: { happy: sprite, busy: sprite, caught: sprite, proud: sprite },
  }
}

function isStrictChild(parentReal, childReal) {
  try {
    const rel = relative(parentReal, childReal)
    return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
  } catch { return false }
}

function inspectDirectory(dirPath, parentReal) {
  try {
    const st = lstatSync(dirPath)
    if (st.isSymbolicLink() || !st.isDirectory()) return null
    const real = realpathSync(dirPath)
    if (typeof parentReal === 'string' && parentReal !== '' && !isStrictChild(parentReal, real)) return null
    return { path: dirPath, real }
  } catch { return null }
}

function listSortedNames(dirPath) {
  try {
    return readdirSync(dirPath).filter((n) => typeof n === 'string' && n !== '' && n !== '.' && n !== '..').sort()
  } catch { return [] }
}

function realRootDirectory(dirPath) {
  try {
    const st = statSync(dirPath)
    if (!st.isDirectory()) return null
    return realpathSync(dirPath)
  } catch { return null }
}

/**
 * 只读扫描本机社区皮肤（绝不写入、绝不跟随软链）。
 * @param {{ dshHome?: string, maxProfiles?: number, maxCommunity?: number }} [options]
 */
export function discoverCommunitySkins(options = {}) {
  const opts = isObject(options) ? options : {}
  const dshHome = typeof opts.dshHome === 'string' && opts.dshHome.trim() !== '' ? opts.dshHome.trim() : ''
  const maxProfiles = Number.isInteger(opts.maxProfiles) && opts.maxProfiles > 0 ? Math.min(opts.maxProfiles, 64) : MAX_PROFILES
  const maxCommunity = Number.isInteger(opts.maxCommunity) && opts.maxCommunity > 0 ? Math.min(opts.maxCommunity, 64) : MAX_COMMUNITY_SKINS
  const warnings = []
  const skins = []
  const registry = new Map()
  if (dshHome === '') return { skins, registry, warnings }

  const homePath = resolve(dshHome)
  const homeReal = realRootDirectory(homePath)
  if (homeReal === null) return { skins, registry, warnings }

  let truncated = false
  const addFromPackageRoot = (rootPath, rootReal) => {
    const pkgNames = listSortedNames(rootPath).filter((name) => {
      if (!SAFE_PACKAGE_NAME.test(name)) return false
      const lower = name.toLowerCase()
      return lower.includes('whale') && lower !== OWN_PACKAGE
    })
    for (const pkg of pkgNames) {
      if (truncated) return
      const pkgDir = join(rootPath, pkg)
      const pkgInfo = inspectDirectory(pkgDir, rootReal)
      if (pkgInfo === null) continue
      const assetsDir = join(pkgDir, 'assets')
      const assetsInfo = inspectDirectory(assetsDir, pkgInfo.real)
      if (assetsInfo === null) continue
      const files = listSortedNames(assetsDir)
      for (const fileName of files) {
        if (truncated) return
        if (!SAFE_FILE_NAME.test(fileName)) continue
        const mediaType = MEDIA_TYPES[extname(fileName).toLowerCase()]
        if (mediaType === undefined) continue
        const id = 'community:' + pkg + ':' + fileName
        if (registry.has(id)) continue
        const filePath = join(assetsDir, fileName)
        let st
        try { st = lstatSync(filePath) } catch { continue }
        if (st.isSymbolicLink() || !st.isFile()) continue
        if (st.size > MAX_SKIN_FILE_BYTES) continue
        let fileReal
        try { fileReal = realpathSync(filePath) } catch { continue }
        if (!isStrictChild(assetsInfo.real, fileReal)) continue
        if (skins.length >= maxCommunity) {
          truncated = true
          return
        }
        registry.set(id, {
          path: fileReal,
          assetsReal: assetsInfo.real,
          mediaType,
          fileName,
          plugin: pkg,
          size: st.size,
        })
        skins.push(communitySkin(pkg, fileName))
      }
    }
  }

  // 1) <dshHome>/profiles/<profile>/node_modules/<pkg>/assets （最多 16 个 profile）
  const profilesRoot = join(homePath, 'profiles')
  const profilesInfo = inspectDirectory(profilesRoot, homeReal)
  if (profilesInfo !== null) {
    const profileCandidates = listSortedNames(profilesRoot).filter((name) => SAFE_PROFILE_NAME.test(name) && name !== '.' && name !== '..')
    const validProfiles = []
    for (const name of profileCandidates) {
      const profileInfo = inspectDirectory(join(profilesRoot, name), profilesInfo.real)
      if (profileInfo !== null) validProfiles.push({ name, info: profileInfo })
    }
    if (validProfiles.length > maxProfiles) warnings.push('本机 profile 数量超过 ' + maxProfiles + '，仅扫描前 ' + maxProfiles + ' 个')
    for (const profile of validProfiles.slice(0, maxProfiles)) {
      if (truncated) break
      const nodeModulesDir = join(profilesRoot, profile.name, 'node_modules')
      const nodeModulesInfo = inspectDirectory(nodeModulesDir, profile.info.real)
      if (nodeModulesInfo === null) continue
      addFromPackageRoot(nodeModulesDir, nodeModulesInfo.real)
    }
  }

  // 2) <dshHome>/plugins/<pkg>/assets
  if (!truncated) {
    const pluginsRoot = join(homePath, 'plugins')
    const pluginsInfo = inspectDirectory(pluginsRoot, homeReal)
    if (pluginsInfo !== null) addFromPackageRoot(pluginsRoot, pluginsInfo.real)
  }
  if (truncated && skins.length >= maxCommunity) warnings.push('社区皮肤最多发现 ' + maxCommunity + ' 个，其余已忽略')
  return { skins, registry, warnings }
}

export function readBuiltinAsset(name, assetsDir) {
  if (!isBuiltinAssetName(name)) return null
  const dir = typeof assetsDir === 'string' && assetsDir !== '' ? assetsDir : DEFAULT_ASSETS_DIR
  const dirReal = realRootDirectory(resolve(dir))
  if (dirReal === null) return null
  const filePath = join(dir, name)
  try {
    const st = lstatSync(filePath)
    if (st.isSymbolicLink() || !st.isFile() || st.size > MAX_SKIN_FILE_BYTES) return null
    const fileReal = realpathSync(filePath)
    if (!isStrictChild(dirReal, fileReal)) return null
    const buf = readFileSync(filePath)
    if (!Buffer.isBuffer(buf) || buf.length > MAX_SKIN_FILE_BYTES) return null
    return buf
  } catch { return null }
}

function binaryResult(body, mediaType, cacheControl) {
  return {
    status: 200,
    headers: {
      'content-type': mediaType,
      'content-length': String(body.length),
      'cache-control': cacheControl,
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
    },
    body,
  }
}

export function createSkinCatalog(options = {}) {
  const opts = isObject(options) ? options : {}
  const dshHome = typeof opts.dshHome === 'string' ? opts.dshHome.trim() : ''
  const assetsDir = typeof opts.assetsDir === 'string' && opts.assetsDir !== '' ? opts.assetsDir : DEFAULT_ASSETS_DIR
  const now = typeof opts.now === 'function' ? opts.now : () => Date.now()
  const ttlMs = Number.isInteger(opts.ttlMs) && opts.ttlMs >= 0 ? opts.ttlMs : SCAN_TTL_MS
  let registry = new Map()
  let cachedSkins = []
  let warnings = []
  let lastScanAt = -1

  function scan(force = false) {
    if (!force && lastScanAt >= 0 && ttlMs > 0 && now() - lastScanAt < ttlMs) {
      return { skins: cachedSkins, registry, warnings }
    }
    const result = discoverCommunitySkins({ dshHome })
    registry = result.registry
    cachedSkins = result.skins
    warnings = result.warnings
    lastScanAt = now()
    return result
  }

  function list() {
    const result = scan(false)
    return { skins: [builtinSkin(), ...result.skins], warnings: result.warnings }
  }

  function readCommunityAsset(id) {
    if (typeof id !== 'string' || !COMMUNITY_ID_PATTERN.test(id)) return null
    if (!registry.has(id)) scan(false)
    const entry = registry.get(id)
    if (entry === undefined) return null
    try {
      const st = lstatSync(entry.path)
      if (st.isSymbolicLink() || !st.isFile()) return null
      if (st.size > MAX_SKIN_FILE_BYTES) return null
      const fileReal = realpathSync(entry.path)
      if (!isStrictChild(entry.assetsReal, fileReal)) return null
      const buf = readFileSync(entry.path)
      if (!Buffer.isBuffer(buf) || buf.length > MAX_SKIN_FILE_BYTES) return null
      if (!hasValidImageMagic(buf, entry.mediaType)) return null
      return { body: buf, mediaType: entry.mediaType, fileName: entry.fileName, plugin: entry.plugin }
    } catch { return null }
  }

  return {
    assetsDir,
    scan,
    list,
    readCommunityAsset,
    getWarnings: () => [...warnings],
    registrySnapshot: () => new Map(registry),
  }
}

export function createSkinsRoutes(options = {}) {
  const catalog = createSkinCatalog(options)

  const assetRoute = {
    method: 'GET',
    path: '/api/whale-doodle/asset',
    async handler(query) {
      const name = isObject(query) ? query.name : undefined
      if (!isBuiltinAssetName(name)) {
        return {
          status: 400,
          json: {
            ok: false,
            code: 'INVALID_ASSET',
            error: 'name 参数非法：仅支持 ' + BUILTIN_ASSET_NAMES.join('、'),
          },
        }
      }
      const buf = readBuiltinAsset(name, catalog.assetsDir)
      if (buf === null) {
        return { status: 404, json: { ok: false, code: 'NOT_FOUND', error: '内置立绘资源缺失：' + name } }
      }
      return binaryResult(buf, 'image/png', 'public, max-age=86400')
    },
  }

  const skinsRoute = {
    method: 'GET',
    path: '/api/whale-doodle/skins',
    async handler() {
      const result = catalog.list()
      return { status: 200, json: { ok: true, skins: result.skins, warnings: result.warnings } }
    },
  }

  const skinAssetRoute = {
    method: 'GET',
    path: '/api/whale-doodle/skin-asset',
    async handler(query) {
      const id = isObject(query) ? query.id : undefined
      if (typeof id !== 'string' || id === '') {
        return { status: 400, json: { ok: false, code: 'INVALID_ID', error: '缺少 id 参数（皮肤 ID）' } }
      }
      const asset = catalog.readCommunityAsset(id)
      if (asset === null) {
        return { status: 404, json: { ok: false, code: 'NOT_FOUND', error: '没有找到该社区皮肤，请刷新皮肤列表后重试' } }
      }
      return binaryResult(asset.body, asset.mediaType, 'no-store')
    },
  }

  return [assetRoute, skinsRoute, skinAssetRoute]
}

export { SAFE_PACKAGE_NAME, SAFE_FILE_NAME, MEDIA_TYPES }
