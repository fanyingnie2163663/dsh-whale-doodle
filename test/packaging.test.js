import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as plugin from '../lib/index.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))

test('package.json：0 第三方依赖、无 fs:write、manifest 与 files 完整', () => {
  assert.equal(pkg.name, 'dsh-whale-doodle')
  assert.equal(pkg.version, '0.2.1')
  assert.equal(pkg.icon, './icon.svg')
  assert.ok(existsSync(join(ROOT, 'icon.svg')))
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.main, './lib/index.js')
  assert.equal(pkg.dependencies, undefined)
  assert.equal(pkg.devDependencies, undefined)
  assert.equal(pkg.optionalDependencies, undefined)
  const dshRange = '>=0.1.5-alpha.1 <0.2.0 || >=0.2.0-0 <0.3.0 || >=0.3.0-rc.1 <0.4.0 || >=0.4.0-0 <0.5.0'
  assert.equal(pkg.peerDependencies?.['@deepseek-ai/dsh'], dshRange)
  assert.equal(pkg.engines?.dsh, dshRange)
  assert.ok(Array.isArray(pkg.files))
  for (const entry of ['lib', 'assets', 'client.js', 'icon.svg', 'cordis.patch.yml', 'README.md', 'LICENSE']) {
    assert.ok(pkg.files.includes(entry), 'files missing ' + entry)
  }
  assert.ok(pkg.exports['.'] === './lib/index.js')
  assert.ok(pkg.exports['./client'] === './client.js')
  const caps = pkg.dsh?.capabilities
  assert.ok(Array.isArray(caps))
  assert.equal(caps.includes('fs:write'), false)
  for (const cap of ['fs:read', 'network:ingress', 'sessions:read']) assert.ok(caps.includes(cap))
  assert.equal(pkg.dsh?.manifestVersion, 1)
  assert.equal(pkg.dsh?.kind, 'plugin')
  assert.equal(pkg.dsh?.bundle?.patch, './cordis.patch.yml')
  assert.deepEqual(pkg.dsh?.client?.inject, [])
  assert.equal(JSON.stringify(pkg.dsh).includes('write'), false)
  assert.ok(existsSync(join(ROOT, 'cordis.patch.yml')))
  const patch = readFileSync(join(ROOT, 'cordis.patch.yml'), 'utf8')
  assert.match(patch, /id:\s*whale-doodle/)
  assert.match(patch, /name:\s*dsh-whale-doodle/)
})

test('lib 模块全部存在、仅使用 node:* 与相对导入（零第三方依赖）', () => {
  const files = ['index.js', 'http.js', 'host.js', 'adapters.js', 'curator.js', 'routes.js', 'skins.js', 'critique.js']
  const libDir = join(ROOT, 'lib')
  const actual = readdirSync(libDir).filter((f) => f.endsWith('.js')).sort()
  assert.deepEqual(actual, [...files].sort())
  for (const file of files) {
    const source = readFileSync(join(libDir, file), 'utf8')
    const importPattern = /(?:^|\n)\s*import\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g
    let match
    while ((match = importPattern.exec(source)) !== null) {
      const spec = match[1]
      assert.ok(spec.startsWith('node:') || spec.startsWith('./'), file + ' 引入了非法依赖：' + spec)
    }
    const dynamicPattern = /import\(\s*['"]([^'"]+)['"]\s*\)/g
    while ((match = dynamicPattern.exec(source)) !== null) {
      const spec = match[1]
      assert.ok(spec.startsWith('node:') || spec.startsWith('./'), file + ' 动态引入了非法依赖：' + spec)
    }
    assert.equal(/\b(writeFile|writeFileSync|appendFile|appendFileSync|mkdirSync|rmSync|unlinkSync|renameSync|createWriteStream)\b/.test(source), false, file + ' 不应包含写盘 API')
  }
  const indexSource = readFileSync(join(libDir, 'index.js'), 'utf8')
  assert.match(indexSource, /export const name = 'dsh-whale-doodle'/)
  assert.match(indexSource, /export const inject = \[\]/)
  const indexNoComments = indexSource.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  assert.equal(/\bregisterTool\b|\btools\s*\.\s*(register|add|create|define)\b|\bctx\.tools\b|inject\s*\(\s*\[\s*['"]tools['"]/.test(indexNoComments), false)
})

test('lib/index.js 导出契约与 0 Agent 工具挂载', () => {
  assert.equal(plugin.name, 'dsh-whale-doodle')
  assert.deepEqual(plugin.inject, [])
  assert.equal(typeof plugin.apply, 'function')

  const registered = []
  const releases = []
  let toolsTouched = false
  const webServer = {
    register(registration) {
      registered.push(registration)
      return () => { releases.push(registration.path) }
    },
  }
  let effectCleanup = null
  const scope = {
    webServer,
    effect(fn) { effectCleanup = fn() },
  }
  let injectNames = null
  const ctx = {
    get(name) {
      if (name === 'tools') { toolsTouched = true; return { register() { toolsTouched = true } } }
      return undefined
    },
    inject(names, callback) { injectNames = names; callback(scope) },
    logger: { warn() {} },
  }
  plugin.apply(ctx, { ttlMs: 15000 })
  assert.deepEqual(injectNames, ['webServer'])
  assert.equal(toolsTouched, false)
  assert.equal(registered.length, 8)
  assert.deepEqual(registered.map((r) => r.path), [
    '/api/whale-doodle/health', '/api/whale-doodle/gallery',
    '/api/whale-doodle/painting', '/api/whale-doodle/mosaic',
    '/api/whale-doodle/asset', '/api/whale-doodle/skins',
    '/api/whale-doodle/skin-asset', '/api/whale-doodle/critique',
  ])
  assert.ok(registered.every((r) => r.kind === 'exact' && r.auth === 'required' && typeof r.handler === 'function'))
  assert.equal(typeof effectCleanup, 'function')

  // 同一 webServer 再次 apply 必须先回收旧路由（防重挂）
  plugin.apply(ctx, {})
  assert.equal(releases.length, 8)
  assert.equal(registered.length, 16)
  effectCleanup()
})

test('lib/index.js 防御式：缺少 inject/webServer 不抛出', () => {
  const warnings = []
  const logger = { warn: (m) => warnings.push(m) }
  assert.doesNotThrow(() => plugin.apply({ logger }, {}))
  assert.ok(warnings.some((w) => w.includes('ctx.inject')))
  const ctx = {
    logger,
    inject(names, cb) { cb({ webServer: {} }) },
  }
  assert.doesNotThrow(() => plugin.apply(ctx, {}))
  assert.ok(warnings.some((w) => w.includes('webServer')))
})
