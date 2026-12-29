import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as zlib from 'node:zlib'
import { decompressMultiFrameZstd, createHostAdapter, resolveDshHome, tryGet } from '../lib/host.js'

function frame(obj) { return zlib.zstdCompressSync(Buffer.from(JSON.stringify(obj) + '\n', 'utf8')) }

test('多帧 zstd 解压：逐帧拼接、损坏尾帧容错、空输入', () => {
  const f1 = zlib.zstdCompressSync(Buffer.from('{"type":"session/meta","data":{"title":"多帧画室"}}\n'))
  const f2 = zlib.zstdCompressSync(Buffer.from('{"type":"tool/call","data":{"name":"cua"}}\n'))
  const f3 = zlib.zstdCompressSync(Buffer.from('{"type":"tool/result","data":{"name":"cua"}}\n'))
  const combined = Buffer.concat([f1, f2, f3])
  const out = decompressMultiFrameZstd(combined).toString('utf8')
  const lines = out.trim().split('\n')
  assert.equal(lines.length, 3)
  assert.ok(lines[0].includes('多帧画室'))
  assert.ok(lines[2].includes('tool/result'))
  const damaged = Buffer.concat([f1, f2, Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 0x00, 0x01])])
  const partial = decompressMultiFrameZstd(damaged).toString('utf8')
  assert.ok(partial.includes('多帧画室'))
  assert.ok(partial.includes('tool/call'))
  assert.equal(decompressMultiFrameZstd(Buffer.alloc(0)).length, 0)
  assert.equal(decompressMultiFrameZstd(Buffer.from('not zstd at all')).length, 0)
  assert.throws(() => decompressMultiFrameZstd('string'), TypeError)
})

test('host 适配器：优先 sessionQuery（含标题快照）并规范化返回', async () => {
  const calls = { list: 0, read: 0, titles: 0 }
  const fakeCtx = {
    get(name) {
      if (name !== 'sessionQuery') return undefined
      return {
        async listSessions() {
          calls.list += 1
          return [
            { sessionId: 's1', title: '', createdAt: 1700000000000, updatedAt: 1700000005000 },
            { id: 's2', title: '原始标题', createdAt: '2023-11-14T22:13:20.000Z', updatedAt: '2023-11-14T22:13:21.000Z' },
          ]
        },
        async readSession(id) {
          calls.read += 1
          return { events: [{ type: 'tool/call', data: { name: 'cua' }, timestamp: 1 }], meta: { id, title: '会话' } }
        },
        async readTitleSnapshots(ids) {
          calls.titles += 1
          return { s1: { title: '快照标题一' } }
        },
      }
    },
  }
  const host = createHostAdapter(fakeCtx, { home: join(tmpdir(), 'no-such-dsh-home-xyz') })
  const sessions = await host.listSessions()
  assert.equal(host.source(), 'sessionQuery')
  assert.equal(sessions.length, 2)
  assert.equal(sessions[0].id, 's1')
  assert.equal(sessions[0].title, '快照标题一')
  assert.ok(sessions.some((s) => s.id === 's2' && s.title === '原始标题'))
  const raw = await host.readSession('s1')
  assert.equal(raw.events.length, 1)
  assert.ok(calls.list >= 1 && calls.read >= 1 && calls.titles >= 1)
  assert.equal(await host.readSession('../evil'), null)
  const snaps = await host.readTitleSnapshots(['s1'])
  assert.equal(snaps.get('s1'), '快照标题一')
})

test('host 适配器：无 sessionQuery 时多帧 zstd 读盘（带上限与非法 id 防护）', async () => {
  const root = mkdtempSync(join(tmpdir(), 'whale-host-'))
  try {
    const home = join(root, 'dsh-home')
    const s1 = join(home, 'sessions', 'workspace-a', 'session-one')
    const s2 = join(home, 'sessions', 'workspace-a', 'session-two')
    mkdirSync(s1, { recursive: true })
    mkdirSync(s2, { recursive: true })
    const metaFrame = zlib.zstdCompressSync(Buffer.from(JSON.stringify({ type: 'session/meta', data: { title: '磁盘画室' } }) + '\n'))
    const callFrame = frame({ type: 'tool/call', timestamp: 1700000000000, data: { name: 'cua', arguments: { method: 'click', params: { x: 100, y: 100 } } } })
    const resultFrame = frame({ type: 'tool/result', timestamp: 1700000000100, data: { name: 'cua', content: [] } })
    writeFileSync(join(s1, 'session.v4.jsonl.zstd'), Buffer.concat([metaFrame, callFrame, resultFrame]))
    writeFileSync(join(s2, 'session.v4.jsonl.zstd'), Buffer.concat([metaFrame, callFrame, resultFrame]))
    const host = createHostAdapter({}, { home, maxSessions: 1 })
    const sessions = await host.listSessions()
    assert.equal(host.source(), 'disk-zstd')
    assert.equal(sessions.length, 1)
    assert.ok(host.warnings().some((w) => w.includes('扫描上限')))
    const raw = await host.readSession(sessions[0].id)
    assert.ok(raw.events.length >= 3)
    assert.equal(raw.meta.title, '磁盘画室')
    assert.equal(await host.readSession('missing-id'), null)
    assert.equal(await host.readSession('../../etc/passwd'), null)
    assert.equal(resolveDshHome({ home: 'C:/custom' }), 'C:/custom')
    assert.equal(tryGet({ get: () => 42 }, 'anything'), 42)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('host 适配器：sessionQuery 为空时降级磁盘并记录 warning', async () => {
  const root = mkdtempSync(join(tmpdir(), 'whale-host2-'))
  try {
    const home = join(root, 'home')
    const s1 = join(home, 'sessions', 'ws', 'disk-session')
    mkdirSync(s1, { recursive: true })
    const frameData = zlib.zstdCompressSync(Buffer.from(JSON.stringify({ type: 'session/meta', data: { title: '降级会话' } }) + '\n'))
    writeFileSync(join(s1, 'session.v4.jsonl.zstd'), frameData)
    const ctx = { get: (name) => name === 'sessionQuery' ? { async listSessions() { return [] }, async readSession() { return { events: [] } } } : undefined }
    const host = createHostAdapter(ctx, { home })
    const sessions = await host.listSessions()
    assert.equal(host.source(), 'disk-zstd')
    assert.equal(sessions.length, 1)
    assert.equal(host.readSession ? (await host.readSession('disk-session')).meta.title : '', '降级会话')
    assert.ok(host.warnings().some((w) => w.includes('降级')))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('host 适配器：兼容 DSH 0.4 SessionRecord / SessionTitleObservationResult / SessionLogSnapshot', async () => {
  const createdA = 1700000100000
  const createdB = createdA + 10000
  const titleUpdated = createdA + 60000
  const snapshotEvents = [
    { type: 'tool/call', timestamp: createdA + 100, data: { turn: 1, step: 1, callId: 'c1', name: 'cua', arguments: JSON.stringify({ method: 'click', params: { x: 1, y: 2 } }) } },
  ]
  let observationsArgs = null
  const fakeCtx = {
    get(name) {
      if (name !== 'sessionQuery') return undefined
      return {
        async listSessions() {
          return [
            { header: { version: 4, id: 's4-a', createdAt: createdA, cwd: '/workspace/a', title: '' }, live: true, persisted: true },
            { header: { version: 4, id: 's4-b', createdAt: createdB, cwd: '/workspace/b' }, live: false, persisted: true, formatStatus: 'ok' },
          ]
        },
        async readTitleSnapshots(ids) {
          observationsArgs = ids
          return [
            { sessionId: 's4-a', status: 'fulfilled', value: { session: { version: 4, id: 's4-a', createdAt: createdA }, title: { title: 'DSH 0.4 新标题', updatedAt: titleUpdated } } },
            { sessionId: 's4-b', status: 'rejected', reason: new Error('missing title file') },
          ]
        },
        async readSession(id) {
          return {
            session: { version: 4, id, createdAt: createdA, cwd: '/workspace/a' },
            inheritedEventCount: 0,
            events: id === 's4-a' ? snapshotEvents : [],
          }
        },
      }
    },
  }
  const host = createHostAdapter(fakeCtx, { home: join(tmpdir(), 'no-such-dsh-home-dsh04') })
  const sessions = await host.listSessions()
  assert.equal(host.source(), 'sessionQuery')
  assert.equal(sessions.length, 2)
  assert.deepEqual(observationsArgs, ['s4-a', 's4-b'])
  const a = sessions.find((s) => s.id === 's4-a')
  const b = sessions.find((s) => s.id === 's4-b')
  assert.ok(a && b)
  assert.equal(a.title, 'DSH 0.4 新标题')
  assert.equal(a.createdAt, createdA)
  assert.equal(a.updatedAt, titleUpdated)
  assert.equal(a.workspace, '/workspace/a')
  assert.equal(b.title, '')
  assert.equal(b.workspace, '/workspace/b')
  assert.equal(b.createdAt, createdB)
  assert.equal(sessions[0].id, 's4-a')
  const raw = await host.readSession('s4-a')
  assert.equal(raw.events.length, 1)
  assert.equal(raw.meta.id, 's4-a')
  assert.equal(raw.meta.cwd, '/workspace/a')
  assert.equal(raw.meta.workspace, '/workspace/a')
  const snaps = await host.readTitleSnapshots(['s4-a', 's4-b'])
  assert.equal(snaps.get('s4-a'), 'DSH 0.4 新标题')
  assert.equal(snaps.has('s4-b'), false)
})
