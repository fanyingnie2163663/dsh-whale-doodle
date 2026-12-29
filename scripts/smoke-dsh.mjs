#!/usr/bin/env node
/**
 * scripts/smoke-dsh.mjs - 肥鱼涂鸦本隔离 DSH 0.3/0.4 端到端冒烟。
 * 所有操作都在一次性临时 DSH_HOME 中完成，绝不触碰真实 ~/.dsh。
 * 用法：node scripts/smoke-dsh.mjs [--dsh <cliPath>] [--require-dsh] [--keep-temp] [--verbose]
 * 退出码：0 通过或干净跳过；1 断言/启动失败（或 --require-dsh 时跳过）。
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as zlib from 'node:zlib'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PROFILE = 'whale-smoke'
const SERVER_START_TIMEOUT_MS = 90000
const COMMAND_TIMEOUT_MS = 300000
const TOKEN_PATTERN = /https?:\/\/[^\s"'<>]+[?&]token=[A-Za-z0-9_-]+/
const TYPE_SECRET = 'SMOKE_SECRET_TEXT_DO_NOT_LEAK'
const ERROR_REASON_SECRET = 'SMOKE_REASON_SECRET_DO_NOT_LEAK'

const options = parseArgs(process.argv.slice(2))
if (options.help) { printHelp(); process.exit(0) }

const state = { results: [], serverChild: null, serverLog: '', tempRoot: '', dshHome: '' }
class SmokeSkip extends Error {}
class SmokeFailure extends Error {}

process.exitCode = await main()

async function main() {
  try { return await runSmoke() } catch (error) {
    if (error instanceof SmokeSkip) {
      log(''); log('[smoke] SKIP: ' + error.message)
      if (typeof error.detail === 'string' && error.detail !== '') log('[smoke] detail: ' + error.detail)
      return options.requireDsh ? 1 : 0
    }
    if (error instanceof SmokeFailure) { log(''); log('[smoke] FAIL: ' + error.message); return 1 }
    throw error
  } finally { await cleanup() }
}

async function runSmoke() {
  step('0/9 检查 DSH CLI 与隔离 DSH_HOME')
  const cliPath = options.dsh !== '' ? options.dsh : process.env.DSH_CLI || autodetectCli()
  if (!cliPath) throw new SmokeSkip('未找到 DSH CLI（可用 --dsh <cliPath> 或 DSH_CLI 指定）')
  const descriptor = resolveCliDescriptor(cliPath)
  log('[smoke] DSH CLI: ' + (descriptor.label || cliPath))
  state.tempRoot = mkdtempSync(join(tmpdir(), 'dsh-whale-doodle-smoke-'))
  state.dshHome = join(state.tempRoot, 'dsh-home')
  mkdirSync(state.dshHome, { recursive: true })
  if (resolve(state.dshHome) === resolve(homedir(), '.dsh')) throw new SmokeFailure('拒绝运行：临时 DSH_HOME 解析为真实 ~/.dsh')
  log('[smoke] temp root: ' + state.tempRoot)
  log('[smoke] DSH_HOME : ' + state.dshHome)

  step('1/9 初始化一次性 whale-smoke profile')
  const init = await runCommand(descriptor, ['--profile', PROFILE, '--from-default-profile', 'web', '--dump-config'], {
    env: { DSH_HOME: state.dshHome }, cwd: state.tempRoot, timeoutMs: 180000,
  })
  if (init.code !== 0) throw new SmokeSkip('初始化隔离 profile 失败（exit ' + init.code + '）', tail(init.stdout + init.stderr, 1200))
  record('一次性 whale-smoke profile 初始化成功', true)

  step('2/9 npm pack 当前工作区插件 tarball')
  const repoPack = await npmPack(REPO_ROOT, state.tempRoot, 'dsh-whale-doodle')
  record('npm pack -> ' + repoPack.filename, true, repoPack.files + ' files')
  if (repoPack.files < 5) throw new SmokeFailure('npm pack 文件数异常：' + repoPack.files)
  const requiredAssets = ['assets/whale-happy.png', 'assets/whale-busy.png', 'assets/whale-caught.png', 'assets/whale-proud.png']
  const assetsPackedOk = requiredAssets.every((p) => repoPack.filePaths.includes(p))
  record('npm pack 包含 assets/ 4 张原创 PNG 立绘', assetsPackedOk, 'assets=' + repoPack.filePaths.filter((p) => p.startsWith('assets/')).join(','))
  if (!assetsPackedOk) throw new SmokeFailure('npm pack 缺少 assets/ 立绘文件')

  step('3/9 写入合成的多帧 zstd 演示会话到临时 DSH_HOME/sessions')
  writeSyntheticSession(state.dshHome)
  record('合成多帧 zstd 会话已写入临时 DSH_HOME', true)

  step('4/9 dsh plugin add 安装 tarball 到隔离 profile')
  const add = await runCommand(descriptor, ['plugin', '--profile', PROFILE, 'add', repoPack.tarball], {
    env: { DSH_HOME: state.dshHome }, cwd: state.tempRoot, timeoutMs: COMMAND_TIMEOUT_MS,
  })
  if (add.code !== 0) throw new SmokeSkip('dsh plugin add 失败（exit ' + add.code + '）：可能不支持本地 tarball', tail(add.stdout + add.stderr, 1600))
  record('本地 tarball 安装成功', true)

  step('5/9 无头启动 DSH web 宿主（127.0.0.1, port 0）')
  const tokenUrl = await startServer(descriptor)
  record('解析到 token URL', true, maskToken(tokenUrl))
  const origin = new URL(tokenUrl).origin

  step('6/9 建立本机会话并验证访问围栏')
  const session = await establishSession(tokenUrl)
  record('token URL 换取本机会话 Cookie', true)
  const unauth = await fetchText(origin + '/api/whale-doodle/gallery', {})
  const unauthOk = (unauth.status === 401 || unauth.status === 403)
  record('未授权 GET /api/whale-doodle/gallery 被拒绝（401/403）', unauthOk, 'status=' + unauth.status + ' body=' + short(unauth.text, 120))
  if (!unauthOk) throw new SmokeFailure('未授权 gallery 期望 401/403，实际 ' + unauth.status)

  step('7/9 验证 health / gallery / mosaic 与纯只读围栏')
  const health = await requestJson(session, '/api/whale-doodle/health')
  const healthOk = health.status === 200 && isObject(health.json) && health.json.ok === true && health.json.plugin === 'dsh-whale-doodle' && health.json.version === '0.2.1' && typeof health.json.source === 'string' && isObject(health.json.capabilities) && health.json.capabilities.skins === true && typeof health.json.capabilities.critique === 'boolean' && typeof health.json.capabilities.vision === 'boolean'
  record('鉴权 GET /health 返回 200 且契约/能力字段完整', healthOk, 'status=' + health.status + ' version=' + String(health.json?.version) + ' capabilities=' + JSON.stringify(health.json?.capabilities))
  if (!healthOk) throw new SmokeFailure('health 契约不符：' + short(health.text, 300))

  const gallery = await requestJson(session, '/api/whale-doodle/gallery?engine=all&limit=60')
  const galleryOk = gallery.status === 200 && isObject(gallery.json) && gallery.json.ok === true && Array.isArray(gallery.json.paintings) && gallery.json.paintings.length >= 1
  record('鉴权 GET /gallery 返回 200 且至少画出 1 幅真画', galleryOk, galleryOk ? 'paintings=' + gallery.json.paintings.length + ' totalSteps=' + String(gallery.json.totals?.totalSteps) : 'status=' + gallery.status + ' body=' + short(gallery.text, 240))
  if (!galleryOk) throw new SmokeFailure('gallery 未返回合成会话画作：' + short(gallery.text, 400))

  const galleryText = JSON.stringify(gallery.json)
  const secretLeaked = galleryText.includes(TYPE_SECRET) || galleryText.includes(ERROR_REASON_SECRET) || galleryText.includes('attachmentId')
  record('gallery 响应不含打字明文/错误原因/附件引用（隐私红线）', !secretLeaked)
  if (secretLeaked) throw new SmokeFailure('gallery 响应泄露了敏感明文、错误原因或附件引用')

  const paintingId = gallery.json.paintings[0].id
  const painting = await requestJson(session, '/api/whale-doodle/painting?id=' + encodeURIComponent(paintingId))
  const paintingOk = painting.status === 200 && isObject(painting.json) && painting.json.ok === true && Array.isArray(painting.json.painting?.events) && painting.json.painting.events.length > 0
  record('鉴权 GET /painting 返回 200 且事件可回放', paintingOk, 'id=' + paintingId + ' events=' + String(painting.json?.painting?.events?.length))
  if (!paintingOk) throw new SmokeFailure('painting 契约不符：' + short(painting.text, 300))

  const mosaic = await requestJson(session, '/api/whale-doodle/mosaic?limit=20')
  const mosaicOk = mosaic.status === 200 && isObject(mosaic.json) && mosaic.json.ok === true && Array.isArray(mosaic.json.layers) && mosaic.json.layers.length >= 1
  record('鉴权 GET /mosaic 返回 200 且合体大作含画作层', mosaicOk, 'layers=' + String(mosaic.json?.layers?.length))
  if (!mosaicOk) throw new SmokeFailure('mosaic 契约不符：' + short(mosaic.text, 300))

  const combinedResponses = [gallery.json, painting.json, mosaic.json].map((x) => JSON.stringify(x)).join('\n')
  const privacyLeaked = combinedResponses.includes(TYPE_SECRET) || combinedResponses.includes(ERROR_REASON_SECRET) || combinedResponses.includes('attachmentId') || combinedResponses.includes('smokeatt')
  record('gallery/painting/mosaic 全链路响应不含打字明文、error.reason 与附件密文', !privacyLeaked)
  if (privacyLeaked) throw new SmokeFailure('响应泄露了敏感明文、错误原因或附件密文')

  const asset = await requestBuffer(session, '/api/whale-doodle/asset?name=whale-happy.png')
  const assetMagicsOk = Buffer.isBuffer(asset.body) && asset.body.length >= 8 && asset.body.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  const assetOk = asset.status === 200 && assetMagicsOk && String(asset.contentType).toLowerCase().startsWith('image/png') && asset.nosniff === 'nosniff'
  record('鉴权 GET /asset?name=whale-happy.png 返回合法 PNG 魔数', assetOk, 'status=' + asset.status + ' bytes=' + String(asset.body?.length) + ' type=' + String(asset.contentType))
  if (!assetOk) throw new SmokeFailure('asset 契约不符：status=' + asset.status)
  const badAsset = await requestJson(session, '/api/whale-doodle/asset?name=../package.json')
  const badAssetOk = badAsset.status === 400 && isObject(badAsset.json) && badAsset.json.code === 'INVALID_ASSET'
  record('GET /asset 非白名单返回 400 INVALID_ASSET', badAssetOk, 'status=' + badAsset.status)
  if (!badAssetOk) throw new SmokeFailure('asset 白名单校验失败：' + short(badAsset.text, 200))

  const skins = await requestJson(session, '/api/whale-doodle/skins')
  const builtinSkin = Array.isArray(skins.json?.skins) ? skins.json.skins.find((s) => s && s.id === 'builtin-whale-painter') : undefined
  const skinsOk = skins.status === 200 && isObject(skins.json) && skins.json.ok === true && isObject(builtinSkin) && isObject(builtinSkin.sprites) && builtinSkin.sprites.happy === 'api/whale-doodle/asset?name=whale-happy.png'
  record('鉴权 GET /skins 返回内置原创皮肤', skinsOk, 'status=' + skins.status + ' skins=' + String(skins.json?.skins?.length))
  if (!skinsOk) throw new SmokeFailure('skins 契约不符：' + short(skins.text, 300))

  step('8/11 验证只读（POST 返回 405）与 0 Agent 工具')
  const post = await requestJson(session, '/api/whale-doodle/health', { method: 'POST', body: {} })
  const postOk = post.status === 405
  record('POST /health 返回 405 METHOD_NOT_ALLOWED', postOk, 'status=' + post.status)
  if (!postOk) throw new SmokeFailure('POST 期望 405，实际 ' + post.status)

  const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'))
  const zeroToolsOk = pkg.version === '0.2.1' && pkg.icon === './icon.svg' && pkg.dependencies === undefined && !(pkg.dsh?.capabilities || []).includes('fs:write') && !JSON.stringify(pkg).includes('registerTool')
  record('package.json：0.2.1、icon、0 第三方依赖、无 fs:write、0 Agent 工具声明', zeroToolsOk, 'version=' + String(pkg.version))
  if (!zeroToolsOk) throw new SmokeFailure('package.json 打包红线检查失败')

  step('9/11 验证 POST /critique 围栏：未授权、跨站 403 与受控 JSON')
  const unauthCritique = await fetchText(origin + '/api/whale-doodle/critique', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ paintingId, persona: 'slacker' }),
  })
  const unauthCritiqueOk = unauthCritique.status === 401 || unauthCritique.status === 403
  record('未授权 POST /critique 被拒绝（401/403）', unauthCritiqueOk, 'status=' + unauthCritique.status)
  if (!unauthCritiqueOk) throw new SmokeFailure('未授权 critique 期望 401/403，实际 ' + unauthCritique.status)

  const crossOrigin = await requestJson(session, '/api/whale-doodle/critique', { method: 'POST', headers: { origin: 'http://evil.example' }, body: { paintingId, persona: 'slacker' } })
  const crossOriginOk = crossOrigin.status === 403
  record('跨站 Origin POST /critique 返回 403 FORBIDDEN', crossOriginOk, 'status=' + crossOrigin.status)
  if (!crossOriginOk) throw new SmokeFailure('跨站 Origin 期望 403，实际 ' + crossOrigin.status)

  const crossSite = await requestJson(session, '/api/whale-doodle/critique', { method: 'POST', headers: { 'sec-fetch-site': 'cross-site' }, body: { paintingId, persona: 'slacker' } })
  const crossSiteOk = crossSite.status === 403
  record('跨站 Sec-Fetch-Site POST /critique 返回 403', crossSiteOk, 'status=' + crossSite.status)
  if (!crossSiteOk) throw new SmokeFailure('跨站 Sec-Fetch-Site 期望 403，实际 ' + crossSite.status)

  const badMedia = await requestJson(session, '/api/whale-doodle/critique', { method: 'POST', headers: { 'content-type': 'text/plain' }, rawBody: '{}' })
  const badMediaOk = badMedia.status === 415
  record('非 application/json POST /critique 返回 415', badMediaOk, 'status=' + badMedia.status)
  if (!badMediaOk) throw new SmokeFailure('非 JSON 期望 415，实际 ' + badMedia.status)

  const oversized = await requestJson(session, '/api/whale-doodle/critique', {
    method: 'POST',
    rawBody: JSON.stringify({ paintingId, persona: 'slacker', pad: 'x'.repeat(620 * 1024) }),
  })
  const oversizedOk = oversized.status === 413 && isObject(oversized.json) && oversized.json.code === 'PAYLOAD_TOO_LARGE'
  record('超过 600 KiB POST /critique 返回 413 PAYLOAD_TOO_LARGE', oversizedOk, 'status=' + oversized.status + ' code=' + String(oversized.json?.code))
  if (!oversizedOk) throw new SmokeFailure('超限请求体期望 413，实际 ' + oversized.status + ' body=' + short(oversized.text, 200))

  const critique = await requestJson(session, '/api/whale-doodle/critique', { method: 'POST', body: { paintingId, persona: 'slacker' } })
  const critiqueJsonOk = critique.status > 0 && critique.status < 600 && isObject(critique.json) && (critique.json.ok === true || (critique.json.ok === false && typeof critique.json.code === 'string' && typeof critique.json.error === 'string'))
  record('鉴权 POST /critique 返回受控 JSON（无凭据环境不崩溃）', critiqueJsonOk, 'status=' + critique.status + ' code=' + String(critique.json?.code || 'OK'))
  if (!critiqueJsonOk) throw new SmokeFailure('critique 响应非受控 JSON：' + short(critique.text, 300))

  step('10/11 验证唯一写路由之外仍纯只读')
  const postAgain = await requestJson(session, '/api/whale-doodle/gallery', { method: 'POST', body: {} })
  const postAgainOk = postAgain.status === 405
  record('POST /gallery 仍返回 405 METHOD_NOT_ALLOWED', postAgainOk, 'status=' + postAgain.status)
  if (!postAgainOk) throw new SmokeFailure('POST /gallery 期望 405，实际 ' + postAgain.status)

  step('11/11 汇总')
  record('全部隔离冒烟断言通过', true)
  log('')
  for (const r of state.results) log((r.ok ? '  ✔ ' : '  ✖ ') + r.label + (r.detail ? ' [' + r.detail + ']' : ''))
  log('[smoke] PASS：肥鱼涂鸦本在隔离 DSH 0.3/0.4 环境端到端可用。')
  return 0
}

function writeSyntheticSession(home) {
  const dir = join(home, 'sessions', 'smoke-workspace', 'whale-smoke-session')
  mkdirSync(dir, { recursive: true })
  const base = 1700000000000
  const ts = (n) => new Date(base + n).toISOString()
  const events = [
    { type: 'session/meta', timestamp: ts(0), data: { title: '冒烟画室', createdAt: base } },
    { type: 'tool/call', timestamp: ts(10), data: { name: 'cua', arguments: { method: 'launchApp', params: { appHandle: 'h1', appName: '画图' } } } },
    { type: 'tool/result', timestamp: ts(60), data: { name: 'cua', content: [{ type: 'text', text: '{"appHandle":"h1","appName":"画图"}' }] } },
    { type: 'tool/call', timestamp: ts(100), data: { name: 'cua', arguments: { method: 'screenshot', params: { windowId: 'w1', appHandle: 'h1' } } } },
    { type: 'tool/result', timestamp: ts(180), data: { name: 'cua', content: [{ type: 'text', text: '{"pixelWidth":1920,"pixelHeight":1080,"windowId":"w1","coordinateSpace":"screenshot-pixels"}' }, { type: 'image', attachmentId: 'smokeatt', data: TYPE_SECRET }] } },
    { type: 'tool/call', timestamp: ts(200), data: { name: 'cua', arguments: { method: 'click', params: { x: 500, y: 300, relative: true, windowId: 'w1' } } } },
    { type: 'tool/result', timestamp: ts(320), data: { name: 'cua', content: [{ type: 'text', text: '{"ok":true}' }] } },
    { type: 'tool/call', timestamp: ts(400), data: { name: 'cua', arguments: { method: 'drag', params: { fromX: 100, fromY: 100, toX: 900, toY: 700, windowId: 'w1' } } } },
    { type: 'tool/result', timestamp: ts(520), data: { name: 'cua', content: [] } },
    { type: 'tool/call', timestamp: ts(600), data: { name: 'cua', arguments: { method: 'typeText', params: { text: TYPE_SECRET, windowId: 'w1' } } } },
    { type: 'tool/result', timestamp: ts(680), data: { name: 'cua', content: [{ type: 'text', text: '{"ok":true}' }] } },
    { type: 'tool/call', timestamp: ts(700), data: { name: 'cua', arguments: { method: 'click', params: { x: 200, y: 200, relative: true, windowId: 'w1' } } } },
    { type: 'tool/result', timestamp: ts(800), data: { name: 'cua', isError: true, error: { code: 'USER_ACTIVE' }, content: [] } },
    // DSH 0.4 事件形态：字符串 arguments、嵌套 message tool/result、normalized、deltaLinesY、moveBy、新 method、modifiers 与 error.reason
    { type: 'tool/call', timestamp: ts(900), data: { turn: 1, step: 2, callId: 'smoke-d04-click', name: 'cua', arguments: JSON.stringify({ method: 'click', params: { x: 500, y: 500, normalized: true, windowId: 'w1' } }) } },
    { type: 'tool/result', timestamp: ts(950), data: { turn: 1, step: 2, message: { id: 'smoke-msg-click', role: 'tool', toolCallId: 'smoke-d04-click', content: [{ type: 'text', text: '{"echo":"' + TYPE_SECRET + '"}' }], source: 'cua' } } },
    { type: 'tool/call', timestamp: ts(1000), data: { turn: 1, step: 3, callId: 'smoke-d04-scroll', name: 'cua', arguments: JSON.stringify({ method: 'scroll', params: { x: 500, y: 500, normalized: true, deltaLinesX: 0, deltaLinesY: 3, windowId: 'w1' } }) } },
    { type: 'tool/result', timestamp: ts(1050), data: { turn: 1, step: 3, message: { id: 'smoke-msg-scroll', role: 'tool', toolCallId: 'smoke-d04-scroll', content: [], source: 'cua' } } },
    { type: 'tool/call', timestamp: ts(1100), data: { turn: 1, step: 4, callId: 'smoke-d04-move', name: 'cua', arguments: JSON.stringify({ method: 'mouseMove', params: { windowId: 'w1', moveBy: true, x: 120, y: -60 } }) } },
    { type: 'tool/result', timestamp: ts(1150), data: { turn: 1, step: 4, message: { id: 'smoke-msg-move', role: 'tool', toolCallId: 'smoke-d04-move', content: [], source: 'cua' } } },
    { type: 'tool/call', timestamp: ts(1200), data: { turn: 1, step: 5, callId: 'smoke-d04-toggle', name: 'cua', arguments: JSON.stringify({ method: 'toggleMouse', params: { windowId: 'w1', button: 'left' } }) } },
    { type: 'tool/result', timestamp: ts(1250), data: { turn: 1, step: 5, message: { id: 'smoke-msg-toggle', role: 'tool', toolCallId: 'smoke-d04-toggle', content: [], source: 'cua' } } },
    { type: 'tool/call', timestamp: ts(1300), data: { turn: 1, step: 6, callId: 'smoke-d04-key', name: 'cua', arguments: JSON.stringify({ method: 'pressKey', params: { key: 'r', modifiers: ['Ctrl', 'Shift'] } }) } },
    { type: 'tool/result', timestamp: ts(1350), data: { turn: 1, step: 6, message: { id: 'smoke-msg-key', role: 'tool', toolCallId: 'smoke-d04-key', content: [], source: 'cua' } } },
    { type: 'tool/call', timestamp: ts(1400), data: { turn: 1, step: 7, callId: 'smoke-d04-type', name: 'cua', arguments: JSON.stringify({ method: 'typeText', params: { text: TYPE_SECRET, windowId: 'w1' } }) } },
    { type: 'tool/result', timestamp: ts(1450), data: { turn: 1, step: 7, message: { id: 'smoke-msg-type', role: 'tool', toolCallId: 'smoke-d04-type', content: [{ type: 'text', text: '{"echo":"' + TYPE_SECRET + '"}' }], source: 'cua' } } },
    { type: 'tool/call', timestamp: ts(1500), data: { turn: 1, step: 8, callId: 'smoke-d04-err', name: 'cua', arguments: JSON.stringify({ method: 'click', params: { x: 200, y: 200, normalized: true, windowId: 'w1' } }) } },
    { type: 'tool/result', timestamp: ts(1550), data: { turn: 1, step: 8, message: { id: 'smoke-msg-err', role: 'tool', toolCallId: 'smoke-d04-err', content: [{ type: 'text', text: 'boom ' + ERROR_REASON_SECRET }], isError: true, source: 'cua' }, error: { name: 'UserActiveError', code: 'USER_ACTIVE', reason: ERROR_REASON_SECRET } } },
    { type: 'tool/ptc-dispatch-start', timestamp: ts(1600), data: { rootCallId: 'smoke-root', parentCallId: 'smoke-root', subCallId: 'smoke-sub-1', name: 'cua', arguments: JSON.stringify({ method: 'screenshot', params: { windowId: 'w1' } }) } },
    { type: 'tool/ptc-dispatch', timestamp: ts(1650), data: { rootCallId: 'smoke-root', parentCallId: 'smoke-root', subCallId: 'smoke-sub-1', name: 'cua', content: [{ type: 'text', text: '{"pixelWidth":1920,"pixelHeight":1080,"windowId":"w1"}' }] } },
  ]
  // 切成 3 帧压缩后拼接，验证真实多帧 zstd 读盘链路
  const chunks = [events.slice(0, 4), events.slice(4, 9), events.slice(9)]
  const frames = chunks.map((chunk) => zlib.zstdCompressSync(Buffer.from(chunk.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8')))
  writeFileSync(join(dir, 'session.v4.jsonl.zstd'), Buffer.concat(frames))
}

function parseArgs(argv) {
  const result = { dsh: '', requireDsh: false, keepTemp: false, verbose: false, help: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--dsh') { result.dsh = argv[i + 1] || ''; i += 1 }
    else if (arg === '--require-dsh') result.requireDsh = true
    else if (arg === '--keep-temp') result.keepTemp = true
    else if (arg === '--verbose') result.verbose = true
    else if (arg === '--help' || arg === '-h') result.help = true
  }
  return result
}
function printHelp() {
  log('用法: node scripts/smoke-dsh.mjs [--dsh <cliPath>] [--require-dsh] [--keep-temp] [--verbose]')
  log('在一次性临时 DSH_HOME 中验证 npm pack -> dsh plugin add -> 无头 web 宿主 -> 4 条只读 API；绝不触碰真实 ~/.dsh。')
}
function log(text) { try { console.log(String(text)) } catch { /* ignore */ } }
function step(text) { log(''); log('[smoke] ' + text) }
function record(label, ok, detail) {
  state.results.push({ label, ok: Boolean(ok), detail: typeof detail === 'string' ? detail : '' })
  log('  ' + (ok ? '✔' : '✖') + ' ' + label + (detail ? ' [' + detail + ']' : ''))
}
function short(text, max) { const s = String(text ?? '').replace(/\s+/g, ' '); return s.length > max ? s.slice(0, max) + '…' : s }
function tail(text, max) { const s = String(text ?? ''); return s.length > max ? '…' + s.slice(-max) : s }
function maskToken(url) { return String(url).replace(/token=[A-Za-z0-9_-]+/, 'token=***') }
function isObject(v) { return typeof v === 'object' && v !== null && !Array.isArray(v) }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)) }
function splitPath(value) { return typeof value === 'string' && value !== '' ? value.split(delimiter) : [] }

function autodetectCli() {
  const candidates = []
  const names = process.platform === 'win32' ? ['dsh.cmd', 'dsh.exe', 'dsh.bat', 'dsh'] : ['dsh']
  for (const dir of splitPath(process.env.PATH)) { if (dir !== '') for (const name of names) candidates.push(join(dir, name)) }
  if (process.platform === 'win32') {
    const bases = [process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Programs') : '', process.env.ProgramFiles || '', process.env['ProgramFiles(x86)'] || '', 'C:/Program Files', 'C:/Program Files (x86)']
    for (const base of bases) {
      if (base === '') continue
      candidates.push(join(base, 'DeepSeek Harness', 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd'))
      candidates.push(join(base, 'DeepSeek Harness', 'resources', 'runtime', 'cli', 'bin', 'dsh.exe'))
    }
  } else {
    candidates.push('/usr/local/bin/dsh', '/opt/deepseek-harness/resources/runtime/cli/bin/dsh', join(homedir(), '.local', 'bin', 'dsh'))
  }
  for (const c of candidates) { try { if (existsSync(c)) return c } catch { /* ignore */ } }
  return ''
}
function resolveCliDescriptor(cliPath) {
  const absolute = isAbsolute(cliPath) ? cliPath : resolve(process.cwd(), cliPath)
  if (!existsSync(absolute)) throw new SmokeSkip('找不到 DSH CLI：' + absolute)
  const lower = absolute.toLowerCase()
  if (process.platform === 'win32' && (lower.endsWith('.cmd') || lower.endsWith('.bat'))) {
    const parsed = parseBatchLauncher(absolute)
    if (parsed === undefined) throw new SmokeSkip('给定的 Windows 批处理启动器无法解析为 Electron node 调用', absolute)
    return parsed
  }
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) return { label: 'node ' + absolute, command: process.execPath, args: [absolute], env: {} }
  return { label: absolute, command: absolute, args: [], env: {} }
}
function parseBatchLauncher(batchPath) {
  let text
  try { text = readFileSync(batchPath, 'utf8') } catch { return undefined }
  const dir = dirname(batchPath)
  const dirPrefix = dir.endsWith(sep) ? dir : dir + sep
  const expanded = text.replace(/%~dp0/gi, dirPrefix)
  const match = /"([^"\r\n]+\.exe)"\s+--expose-internals\s+"([^"\r\n]+\.js)"/i.exec(expanded)
  if (match === null) return undefined
  const command = resolve(match[1]); const entry = resolve(match[2])
  if (!existsSync(command)) return undefined
  const readable = existsSync(entry) || entry.includes(sep + 'app.asar' + sep)
  if (!readable) return undefined
  return { label: command + ' ' + entry, command, args: ['--expose-internals', entry], env: { ELECTRON_RUN_AS_NODE: '1' } }
}
function findNpmCli() {
  const candidates = []
  if (typeof process.env.npm_execpath === 'string' && /npm-cli\.js$/i.test(process.env.npm_execpath)) candidates.push(process.env.npm_execpath)
  const nodeDir = dirname(process.execPath)
  candidates.push(join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'))
  candidates.push(join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'))
  for (const dir of splitPath(process.env.PATH)) {
    if (dir === '') continue
    candidates.push(join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js'))
    if (process.platform === 'win32') {
      const shim = join(dir, 'npm.cmd')
      if (existsSync(shim)) {
        try {
          const text = readFileSync(shim, 'utf8').replace(/%~dp0/gi, dir.endsWith(sep) ? dir : dir + sep)
          const m = /"([^"\r\n]*npm-cli\.js)"/i.exec(text)
          if (m) candidates.push(resolve(m[1]))
        } catch { /* ignore */ }
      }
    }
  }
  for (const c of candidates) { try { if (typeof c === 'string' && c !== '' && existsSync(c)) return c } catch { /* ignore */ } }
  return undefined
}
async function npmPack(cwd, destination, label) {
  const npmCli = findNpmCli()
  if (npmCli === undefined) throw new SmokeSkip('找不到 npm-cli.js，无法生成 tarball')
  const result = await runCommand({ label: 'node ' + npmCli, command: process.execPath, args: [npmCli], env: {} }, ['pack', '--json', '--pack-destination', destination], { cwd, timeoutMs: 180000 })
  const combined = result.stdout + '\n' + result.stderr
  if (result.code !== 0) throw new SmokeSkip('npm pack(' + label + ') 失败（exit ' + result.code + '）', tail(combined, 1200))
  let parsed
  try { parsed = JSON.parse(result.stdout.trim()) } catch {
    const m = /\[[\s\S]*\]/.exec(result.stdout)
    if (m) { try { parsed = JSON.parse(m[0]) } catch { parsed = undefined } }
  }
  const entry = Array.isArray(parsed) ? parsed[0] : parsed
  if (!isObject(entry) || typeof entry.filename !== 'string') throw new SmokeFailure('npm pack 未返回可解析 JSON', tail(result.stdout, 600))
  const filePaths = Array.isArray(entry.files) ? entry.files.map((f) => (isObject(f) && typeof f.path === 'string' ? f.path : '')).filter(Boolean) : []
  return { tarball: join(destination, entry.filename), filename: entry.filename, files: Array.isArray(entry.files) ? entry.files.length : 0, filePaths }
}
function spawnChild(descriptor, extraArgs, spawnOptions) {
  const o = spawnOptions || {}
  return spawn(descriptor.command, [...descriptor.args, ...extraArgs], {
    cwd: o.cwd === undefined ? REPO_ROOT : o.cwd,
    env: { ...process.env, ...descriptor.env, ...(o.env || {}) },
    stdio: o.stdio || ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    detached: process.platform !== 'win32',
  })
}
function runCommand(descriptor, args, commandOptions) {
  const o = commandOptions || {}
  return new Promise((resolvePromise) => {
    let child
    try { child = spawnChild(descriptor, args, { env: o.env, cwd: o.cwd }) } catch (error) {
      resolvePromise({ code: -1, stdout: '', stderr: String(error), timedOut: false }); return
    }
    let stdout = ''; let stderr = ''; let settled = false; let timer
    const finish = (value) => {
      if (settled) return
      settled = true
      if (timer !== undefined) clearTimeout(timer)
      resolvePromise(value)
    }
    child.stdout.on('data', (c) => { stdout += c })
    child.stderr.on('data', (c) => { stderr += c })
    child.on('error', (e) => finish({ code: -1, stdout, stderr: stderr + '\n' + String(e), timedOut: false }))
    child.on('close', (code) => finish({ code: code === null ? -1 : code, stdout, stderr, timedOut: false }))
    timer = setTimeout(() => { killProcessTree(child); finish({ code: -1, stdout, stderr, timedOut: true }) }, typeof o.timeoutMs === 'number' ? o.timeoutMs : COMMAND_TIMEOUT_MS)
    timer.unref()
  })
}
function killProcessTree(child) {
  if (!child || child.exitCode !== null) return
  if (process.platform === 'win32') {
    try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }) } catch { /* ignore */ }
    return
  }
  try { process.kill(-child.pid, 'SIGTERM') } catch { try { child.kill('SIGTERM') } catch { /* ignore */ } }
}
async function startServer(descriptor) {
  const child = spawnChild(descriptor, ['--profile', PROFILE, '--no-open', '--host', '127.0.0.1', '--port', '0'], {
    env: { DSH_HOME: state.dshHome }, cwd: state.tempRoot, stdio: ['ignore', 'pipe', 'pipe'],
  })
  state.serverChild = child
  child.stdout.on('data', (c) => { state.serverLog += c })
  child.stderr.on('data', (c) => { state.serverLog += c })
  const deadline = Date.now() + SERVER_START_TIMEOUT_MS
  while (Date.now() < deadline) {
    const match = TOKEN_PATTERN.exec(state.serverLog)
    if (match !== null) return match[0]
    if (child.exitCode !== null) throw new SmokeFailure('DSH web 启动提前退出（exit ' + child.exitCode + '）：' + maskToken(tail(state.serverLog, 1500)))
    await sleep(500)
  }
  throw new SmokeFailure('等待 token URL 超时：' + maskToken(tail(state.serverLog, 1500)))
}
async function establishSession(tokenUrl) {
  const response = await fetchWithTimeout(tokenUrl, { redirect: 'manual' })
  let cookies = getSetCookies(response.headers)
  const origin = new URL(tokenUrl).origin
  if (cookies.length === 0) { const root = await fetchWithTimeout(origin + '/', { redirect: 'manual' }); cookies = getSetCookies(root.headers) }
  const cookie = cookies.map((v) => v.split(';')[0]).join('; ')
  if (cookie === '') throw new SmokeFailure('token URL 未返回本机会话 Cookie')
  return { origin, cookie }
}
function getSetCookies(headers) {
  if (typeof headers.getSetCookie === 'function') return headers.getSetCookie()
  const combined = headers.get('set-cookie')
  if (typeof combined !== 'string' || combined === '') return []
  return combined.split(/,(?=\s*[!#$%&'*+.^_\x60|~0-9A-Za-z-]+=)/)
}
async function fetchWithTimeout(url, opts) { return fetch(url, { signal: AbortSignal.timeout(20000), ...(opts || {}) }) }
async function fetchText(url, requestOptions) {
  try { const res = await fetchWithTimeout(url, requestOptions); return { status: res.status, text: await res.text() } } catch (error) { return { status: -1, text: String(error) } }
}
async function requestJson(session, path, requestOptions) {
  const o = requestOptions || {}
  const method = o.method === undefined ? 'GET' : o.method
  const headers = { ...(o.headers || {}), cookie: session.cookie }
  let body
  if (method !== 'GET') {
    if (headers.origin === undefined) headers.origin = session.origin
    if (headers['sec-fetch-site'] === undefined) headers['sec-fetch-site'] = 'same-origin'
    if (headers['content-type'] === undefined) headers['content-type'] = 'application/json'
    body = o.rawBody !== undefined ? o.rawBody : JSON.stringify(o.body === undefined ? {} : o.body)
  }
  try {
    const res = await fetchWithTimeout(session.origin + path, { method, headers, body, redirect: 'manual' })
    const text = await res.text()
    let json = null
    if (text !== '') { try { json = JSON.parse(text) } catch { json = null } }
    return { status: res.status, json, text }
  } catch (error) { return { status: -1, json: null, text: String(error) } }
}
async function requestBuffer(session, path) {
  try {
    const res = await fetchWithTimeout(session.origin + path, { headers: { cookie: session.cookie }, redirect: 'manual' })
    const arrayBuf = await res.arrayBuffer()
    return {
      status: res.status,
      body: Buffer.from(arrayBuf),
      contentType: res.headers.get('content-type') || '',
      nosniff: res.headers.get('x-content-type-options') || '',
      cacheControl: res.headers.get('cache-control') || '',
    }
  } catch (error) {
    return { status: -1, body: Buffer.alloc(0), contentType: '', nosniff: '', cacheControl: '', error: String(error) }
  }
}
async function cleanup() {
  if (state.serverChild !== null) {
    log(''); log('[smoke] 停止 DSH web 子进程树')
    killProcessTree(state.serverChild)
    await sleep(800)
    state.serverChild = null
  }
  if (state.tempRoot !== '' && !options.keepTemp) {
    try { rmSync(state.tempRoot, { recursive: true, force: true }); log('[smoke] 已清理临时目录：' + state.tempRoot) } catch (error) { log('[smoke] 警告：清理临时目录失败：' + String(error)) }
  } else if (state.tempRoot !== '') log('[smoke] --keep-temp 保留临时目录：' + state.tempRoot)
}
