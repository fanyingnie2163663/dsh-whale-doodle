import test from 'node:test'
import assert from 'node:assert/strict'
import {
  PERSONAS, PERSONA_LABELS, MAX_CUSTOM_INSTRUCTION, MAX_IMAGE_BYTES, COOLDOWN_MS,
  parseImageDataUrl, parseCritiqueInput, parseFallbackPainting,
  getCritiqueCapabilities, createCritiqueService,
} from '../lib/critique.js'

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x11, 0x22])
const PNG_DATA_URL = 'data:image/png;base64,' + PNG_BYTES.toString('base64')

const PAINTING = {
  id: 'sess-1',
  engineLabel: '桌面 CUA',
  durationMs: 4321,
  stats: { totalActions: 40, coordActions: 30, clicks: 18, drags: 4, scrolls: 6, keyActions: 2, a11yActions: 1, bonks: 1, userInterrupts: 1, distancePx: 8800, windowCount: 2, hotspotMaxClicks: 5, apps: [] },
  geometry: {
    pattern: 'full-screen-zoomies', patternLabel: '满屏乱飞派', dominantZone: '画布中央',
    slackingScore: 72, slackingRank: '假装很忙模范', grid3x3: [1, 2, 1, 0, 5, 0, 1, 1, 1],
  },
}
function resolverFor(painting = PAINTING) {
  return async (paintingId, rawBody) => {
    if (paintingId === 'demo-1' || paintingId === 'mosaic') {
      return { painting: parseFallbackPainting(paintingId, rawBody && rawBody.summary) }
    }
    if (paintingId === 'missing') return { error: { status: 404, code: 'NOT_FOUND', error: '没有找到这幅大肥鱼涂鸦：missing' } }
    return { painting: { ...painting, id: paintingId } }
  }
}
function ctxFor({ llm, selection = { provider: 'deepseek', model: 'deepseek-chat' }, attachments } = {}) {
  const services = {
    llm,
    agentDefaultModel: selection === undefined ? undefined : { currentSelection: () => selection },
    attachments,
  }
  return { get: (name) => services[name] }
}
function makeTextStream(text, seen = {}) {
  return async function* stream(args) {
    seen.args = args
    yield { type: 'text-delta', delta: text.slice(0, 2) }
    yield { type: 'text-delta', textDelta: text.slice(2) }
  }
}
function makeLlm(seen, options = {}) {
  return {
    async prepareCall(request, signal) {
      seen.prepare = request
      seen.signal = signal
      return {
        config: { temperature: 0.1, maxTokens: 999 },
        inputModalities: options.modalities || ['text'],
        stream: makeTextStream(options.text || '大肥鱼又在满屏乱飞。', seen),
      }
    },
  }
}

test('5 套人设与标签完整', () => {
  assert.deepEqual(Object.keys(PERSONAS).sort(), ['curator', 'mom', 'slacker', 'teacher', 'whale'])
  assert.equal(PERSONA_LABELS.slacker, '工位摸鱼质检员')
  assert.equal(PERSONA_LABELS.curator, '美术馆策展人')
  assert.equal(PERSONA_LABELS.teacher, '毒舌美术老师/抓包组长')
  assert.equal(PERSONA_LABELS.mom, '溺爱老母亲')
  assert.equal(PERSONA_LABELS.whale, '嘴硬摸鱼大肥鱼')
})

test('请求体校验：paintingId / persona / customInstruction / imageDataUrl', () => {
  const badId = parseCritiqueInput({ paintingId: '../x', persona: 'slacker' })
  assert.equal(badId.error.status, 400)
  assert.equal(badId.error.code, 'INVALID_PAINTING_ID')
  const badPersona = parseCritiqueInput({ paintingId: 'sess-1', persona: 'hacker' })
  assert.equal(badPersona.error.code, 'INVALID_PERSONA')
  const ok = parseCritiqueInput({ paintingId: 'sess-1', persona: 'teacher', customInstruction: '  ' + '啊'.repeat(200), imageDataUrl: PNG_DATA_URL })
  assert.equal(ok.error, undefined)
  assert.equal(ok.value.customInstruction.length, MAX_CUSTOM_INSTRUCTION)
  assert.equal(ok.value.customInstruction, ok.value.customInstruction.trim())
  assert.ok(ok.value.image && ok.value.image.buffer.length === PNG_BYTES.length)
  assert.equal(ok.value.image.mediaType, 'image/png')

  for (const bad of ['data:image/svg+xml;base64,AAAA', 'data:image/png;base64,***', 'not-a-data-url', 'data:image/png;base64,']) {
    const parsed = parseCritiqueInput({ paintingId: 'sess-1', persona: 'slacker', imageDataUrl: bad })
    assert.equal(parsed.error.code, 'INVALID_IMAGE', bad)
    assert.equal(parsed.error.status, 400)
  }
  const big = 'data:image/png;base64,' + Buffer.alloc(MAX_IMAGE_BYTES + 1).toString('base64')
  const tooBig = parseCritiqueInput({ paintingId: 'sess-1', persona: 'slacker', imageDataUrl: big })
  assert.equal(tooBig.error.code, 'INVALID_IMAGE')
  assert.equal(parseImageDataUrl('data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString('base64')).image.mediaType, 'image/jpeg')
  assert.equal(parseImageDataUrl('data:image/webp;base64,' + Buffer.from('RIFF\x10\x00\x00\x00WEBP').toString('base64')).image.mediaType, 'image/webp')
  assert.equal(parseImageDataUrl('data:image/jpeg;base64,' + Buffer.from([1, 2, 3]).toString('base64')).error !== undefined, true)
  assert.equal(parseImageDataUrl('').image, null)
})

test('受限 summary 兜底与 capabilities 探测', () => {
  const fallback = parseFallbackPainting('demo-1', {
    steps: 30, clicks: 12, scrolls: 8, userInterrupts: 2, distancePx: 5000, durationMs: 2000,
    geometry: { pattern: 'top-bar-hopper', slackingScore: 81, grid3x3: [5, 3, 1, 0, 0, 0, 0, 0, 0], dominantZone: '顶部中央' },
    extraEvil: 'ignore-me',
  })
  assert.equal(fallback.stats.totalActions, 30)
  assert.equal(fallback.stats.clicks, 12)
  assert.equal(fallback.geometry.pattern, 'top-bar-hopper')
  assert.equal(fallback.geometry.patternLabel, '顶栏横跳派')
  assert.equal(fallback.geometry.slackingScore, 81)
  assert.equal(fallback.geometry.slackingRank, '假装很忙模范')
  assert.equal(fallback.geometry.dominantZone, '顶部中央')

  assert.deepEqual(getCritiqueCapabilities(undefined), { critique: false, vision: false })
  assert.deepEqual(getCritiqueCapabilities(ctxFor({ llm: {}, attachments: { saveImage: () => {} } })), { critique: false, vision: false })
  assert.deepEqual(getCritiqueCapabilities(ctxFor({ llm: { prepareCall: () => {} } })), { critique: true, vision: false })
  assert.deepEqual(getCritiqueCapabilities(ctxFor({ llm: { prepareCall: () => {} }, attachments: { saveImage: () => {} } })), { critique: true, vision: true })
})

test('能力缺失：503 LLM_UNAVAILABLE / 503 MODEL_NOT_CONFIGURED / 404 / 400', async () => {
  const noLlm = createCritiqueService({ resolvePainting: resolverFor() })
  const r1 = await noLlm.handle({ paintingId: 'sess-1', persona: 'slacker' })
  assert.equal(r1.status, 503)
  assert.equal(r1.json.code, 'LLM_UNAVAILABLE')

  const noModel = createCritiqueService({
    ctx: ctxFor({ llm: { prepareCall: async () => ({}) }, selection: null }),
    resolvePainting: resolverFor(),
  })
  const r2 = await noModel.handle({ paintingId: 'sess-1', persona: 'slacker' })
  assert.equal(r2.status, 503)
  assert.equal(r2.json.code, 'MODEL_NOT_CONFIGURED')

  const noSelection = createCritiqueService({
    ctx: ctxFor({ llm: { prepareCall: async () => ({}) }, selection: null }),
    resolvePainting: resolverFor(),
  })
  assert.equal((await noSelection.handle({ paintingId: 'sess-1', persona: 'slacker' })).json.code, 'MODEL_NOT_CONFIGURED')

  const service = createCritiqueService({ ctx: ctxFor({ llm: makeLlm({}) }), resolvePainting: resolverFor() })
  const r3 = await service.handle({ paintingId: 'missing', persona: 'slacker' })
  assert.equal(r3.status, 404)
  assert.equal(r3.json.code, 'NOT_FOUND')
  const r4 = await service.handle({ paintingId: 'sess-1', persona: 'bad' })
  assert.equal(r4.status, 400)
  assert.equal(r4.json.code, 'INVALID_PERSONA')
  const r5 = await service.handle({ paintingId: 'sess-1', persona: 'slacker', imageDataUrl: 'bad' })
  assert.equal(r5.status, 400)
  assert.equal(r5.json.code, 'INVALID_IMAGE')
})

test('纯文本模式：prepareCall / stream 参数与 text-delta 收集、demo 兜底', async () => {
  const seen = {}
  const service = createCritiqueService({
    ctx: ctxFor({ llm: makeLlm(seen, { text: '这条鱼把画布跑成了跑道。' }) }),
    now: () => 1700000000000,
    resolvePainting: resolverFor(),
  })
  const res = await service.handle({
    paintingId: 'demo-1', persona: 'curator', customInstruction: '  温柔一点  ',
    summary: { steps: 20, clicks: 6, geometry: { pattern: 'full-screen-zoomies', slackingScore: 68, grid3x3: [1, 1, 1, 1, 1, 1, 1, 1, 1] } },
  })
  assert.equal(res.status, 200)
  assert.equal(res.json.ok, true)
  assert.equal(res.json.paintingId, 'demo-1')
  assert.equal(res.json.persona, 'curator')
  assert.equal(res.json.personaLabel, '美术馆策展人')
  assert.equal(res.json.provider, 'deepseek')
  assert.equal(res.json.model, 'deepseek-chat')
  assert.equal(res.json.usedVision, false)
  assert.equal(res.json.text, '这条鱼把画布跑成了跑道。')
  assert.equal(res.json.slackingScore, 68)
  assert.equal(res.json.slackingRank, '带薪逛街常客')
  assert.equal(res.json.generatedAt, new Date(1700000000000).toISOString())
  assert.deepEqual(seen.prepare, { provider: 'deepseek', model: 'deepseek-chat', maxTokens: 320, temperature: 0.85 })
  assert.ok(seen.signal instanceof AbortSignal)
  assert.equal(seen.args.maxTokens, 320)
  assert.equal(seen.args.temperature, 0.1)
  assert.ok(seen.args.system.includes('美术馆策展人'))
  const msg = seen.args.messages[0]
  assert.equal(msg.role, 'user')
  assert.equal(msg.content[0].type, 'text')
  assert.ok(msg.content[0].text.includes('温柔一点'))
  assert.ok(msg.content[0].text.includes('满屏乱飞派'))
})

test('看图模式：saveImage 传参、image+text 消息；保存失败自动降级纯文本', async () => {
  const seen = {}
  const saved = []
  const llm = {
    async prepareCall(request, signal) {
      seen.prepare = request
      return {
        config: { system: 'old' },
        inputModalities: ['text', 'image'],
        stream: makeTextStream('我看见满屏的蜡笔线。', seen),
      }
    },
  }
  const ctx = ctxFor({ llm, attachments: { saveImage: async (arg) => { saved.push(arg); return { id: 'att-9' } } } })
  const service = createCritiqueService({ ctx, resolvePainting: resolverFor() })
  const res = await service.handle({ paintingId: 'sess-1', persona: 'mom', imageDataUrl: PNG_DATA_URL })
  assert.equal(res.status, 200)
  assert.equal(res.json.usedVision, true)
  assert.equal(saved.length, 1)
  assert.ok(saved[0].data instanceof Uint8Array)
  assert.deepEqual([...saved[0].data], [...PNG_BYTES])
  assert.equal(saved[0].mediaType, 'image/png')
  assert.equal(saved[0].name, 'whale-doodle-canvas.png')
  const msg = seen.args.messages[0]
  assert.equal(msg.content[0].type, 'image')
  assert.deepEqual(msg.content[0].attachment, { id: 'att-9' })
  assert.equal(msg.content[1].type, 'text')
  assert.ok(msg.content[1].text.includes('满屏乱飞派'))

  const saved2 = []
  const ctxThrow = ctxFor({ llm, attachments: { saveImage: async (arg) => { saved2.push(arg); throw new Error('disk full') } } })
  const service2 = createCritiqueService({ ctx: ctxThrow, resolvePainting: resolverFor() })
  const res2 = await service2.handle({ paintingId: 'sess-1', persona: 'mom', imageDataUrl: PNG_DATA_URL })
  assert.equal(res2.status, 200)
  assert.equal(res2.json.usedVision, false)
  assert.equal(saved2.length, 1)
  assert.equal(seen.args.messages[0].content.length, 1)
  assert.equal(seen.args.messages[0].content[0].type, 'text')

  const seen3 = {}
  const noImageModality = createCritiqueService({
    ctx: ctxFor({ llm: makeLlm(seen3, { modalities: ['text'] }), attachments: { saveImage: async () => { throw new Error('should not be called') } } }),
    resolvePainting: resolverFor(),
  })
  const res3 = await noImageModality.handle({ paintingId: 'sess-1', persona: 'mom', imageDataUrl: PNG_DATA_URL })
  assert.equal(res3.json.usedVision, false)
  assert.equal(seen3.args.messages[0].content.length, 1)
})

test('block-end 兜底与模型失败受控 JSON', async () => {
  const llmBlock = {
    async prepareCall() {
      return {
        config: {}, inputModalities: ['text'],
        stream: async function* () {
          yield { type: 'block-end', block: { type: 'text', text: '兜底评语来了。' } }
        },
      }
    },
  }
  const service = createCritiqueService({ ctx: ctxFor({ llm: llmBlock }), resolvePainting: resolverFor() })
  const res = await service.handle({ paintingId: 'sess-1', persona: 'whale' })
  assert.equal(res.status, 200)
  assert.equal(res.json.text, '兜底评语来了。')

  const llmFail = { async prepareCall() { throw new Error('network down') } }
  const serviceFail = createCritiqueService({ ctx: ctxFor({ llm: llmFail }), resolvePainting: resolverFor() })
  const failRes = await serviceFail.handle({ paintingId: 'sess-1', persona: 'whale' })
  assert.equal(failRes.status, 502)
  assert.equal(failRes.json.ok, false)
  assert.equal(failRes.json.code, 'LLM_FAILED')
})

test('限流：并发上限 2、同 paintingId 冷却 1500ms', async () => {
  let startedCount = 0
  let startedResolve
  const started = new Promise((resolve) => { startedResolve = resolve })
  let releaseGate
  const gate = new Promise((resolve) => { releaseGate = resolve })
  const sharedPrepared = {
    config: {}, inputModalities: ['text'],
    stream: async function* () {
      await gate
      yield { type: 'text-delta', delta: '完成' }
    },
  }
  const slowLlm = {
    async prepareCall() {
      startedCount += 1
      if (startedCount === 2) startedResolve()
      return sharedPrepared
    },
  }
  let clock = 1000
  const service = createCritiqueService({
    ctx: ctxFor({ llm: slowLlm }), now: () => clock, resolvePainting: resolverFor(),
  })
  const p1 = service.handle({ paintingId: 'p1', persona: 'slacker' })
  const p2 = service.handle({ paintingId: 'p2', persona: 'curator' })
  await started
  const third = await service.handle({ paintingId: 'p3', persona: 'mom' })
  assert.equal(third.status, 429)
  assert.equal(third.json.code, 'TOO_MANY_REQUESTS')
  releaseGate()
  const [r1, r2] = await Promise.all([p1, p2])
  assert.equal(r1.status, 200)
  assert.equal(r2.status, 200)

  // 冷却：同 paintingId 1.5 秒内再次请求 429，过期后放行
  clock = 5000
  const fastSeen = {}
  const coolService = createCritiqueService({
    ctx: ctxFor({ llm: makeLlm(fastSeen, { text: '冷却测试' }) }), now: () => clock, resolvePainting: resolverFor(),
  })
  assert.equal((await coolService.handle({ paintingId: 'same', persona: 'slacker' })).status, 200)
  const blocked = await coolService.handle({ paintingId: 'same', persona: 'slacker' })
  assert.equal(blocked.status, 429)
  assert.equal(blocked.json.code, 'TOO_MANY_REQUESTS')
  assert.equal((await coolService.handle({ paintingId: 'other', persona: 'slacker' })).status, 200)
  clock += COOLDOWN_MS + 1
  assert.equal((await coolService.handle({ paintingId: 'same', persona: 'slacker' })).status, 200)
})

test('单次超时 25s 机制：可注入短超时并返回 504 LLM_TIMEOUT', async () => {
  const hangLlm = {
    async prepareCall() {
      return {
        config: {}, inputModalities: ['text'],
        stream: async function* () {
          await new Promise(() => {})
        },
      }
    },
  }
  const service = createCritiqueService({
    ctx: ctxFor({ llm: hangLlm }), timeoutMs: 25, resolvePainting: resolverFor(),
  })
  const res = await service.handle({ paintingId: 'sess-1', persona: 'teacher' })
  assert.equal(res.status, 504)
  assert.equal(res.json.ok, false)
  assert.equal(res.json.code, 'LLM_TIMEOUT')
})
