#!/usr/bin/env node
'use strict'
/**
 * 肥鱼涂鸦本 (dsh-whale-doodle) verification gate.
 *
 * Usage:
 *   node scripts/verify.cjs               # syntax check + unit tests
 *   node scripts/verify.cjs --syntax-only # syntax check only
 *   node scripts/verify.cjs --coverage    # syntax check + coverage
 */
const { existsSync, readdirSync } = require('node:fs')
const { join, resolve } = require('node:path')
const { spawnSync } = require('node:child_process')

const ROOT = resolve(__dirname, '..')
const ARGS = process.argv.slice(2)
const SYNTAX_ONLY = ARGS.includes('--syntax-only')
const COVERAGE = ARGS.includes('--coverage')

function listFiles(relativeDir, predicate) {
  const absoluteDir = join(ROOT, relativeDir)
  if (!existsSync(absoluteDir)) return []
  return readdirSync(absoluteDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && predicate(entry.name))
    .map((entry) => join(relativeDir, entry.name))
    .sort()
}

function collectSources() {
  const files = [
    ...listFiles('lib', (name) => /\.(?:js|mjs|cjs)$/.test(name)),
    ...listFiles('scripts', (name) => /\.(?:js|mjs|cjs)$/.test(name)),
    ...listFiles('test', (name) => /\.test\.(?:js|mjs|cjs)$/.test(name)),
  ]
  if (existsSync(join(ROOT, 'client.js'))) files.push('client.js')
  return files
}

function collectTests() {
  return listFiles('test', (name) => name.endsWith('.test.js'))
}

function checkSyntax(relativeFile) {
  const result = spawnSync(process.execPath, ['--check', join(ROOT, relativeFile)], { encoding: 'utf8' })
  return {
    ok: result.status === 0,
    output: [result.stdout, result.stderr].filter((t) => typeof t === 'string' && t.trim() !== '').join('\n').trim(),
  }
}

function main() {
  console.log('[whale-doodle] 语法检查（node --check）')
  const sources = collectSources()
  if (sources.length === 0) {
    console.error('[whale-doodle] 未找到源码文件。')
    process.exit(1)
  }
  let failures = 0
  for (const file of sources) {
    const res = checkSyntax(file)
    if (res.ok) {
      console.log('  ✔ ' + file)
    } else {
      failures += 1
      console.error('  ✖ ' + file)
      if (res.output) console.error(res.output.replace(/^/gm, '    '))
    }
  }
  if (failures > 0) {
    console.error('[whale-doodle] 语法检查失败：' + failures + ' 个文件未通过。')
    process.exit(1)
  }
  console.log('[whale-doodle] 语法检查通过：' + sources.length + ' 个文件。')

  if (SYNTAX_ONLY) return

  const tests = collectTests()
  if (tests.length === 0) {
    console.error('[whale-doodle] 未找到 test/*.test.js。')
    process.exit(1)
  }
  console.log('[whale-doodle] 单元测试（node --test）：' + tests.length + ' 个测试文件')
  const testArgs = ['--test']
  if (COVERAGE) testArgs.push('--experimental-test-coverage')
  for (const file of tests) testArgs.push(join(ROOT, file))
  const res = spawnSync(process.execPath, testArgs, { cwd: ROOT, stdio: 'inherit' })
  if (res.error || res.status !== 0) {
    console.error('[whale-doodle] 单元测试失败。')
    process.exit(res.status || 1)
  }
  console.log('[whale-doodle] 单元测试全部通过。')
}

main()
