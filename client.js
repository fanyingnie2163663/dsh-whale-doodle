/* 肥鱼涂鸦本（Whale Doodle）· client.js
 * 零构建 · 纯 ES2020 · React.createElement（无 JSX / 无外链 CDN / 无第三方运行时）。
 * 只读：GET api/whale-doodle/*；唯一写操作是用户手动点击触发的 POST api/whale-doodle/critique（纯画布图，绝不读桌面截图）。
 */
(function () {
  'use strict'

  var VERSION = '0.2.1'
  var PANEL_ID = 'whale-doodle'
  var SLOT_PANEL_LIST = 'sidebar.panellist'
  var SLOT_MAIN = 'main'
  var API_BASE = 'api/whale-doodle/'
  var STYLE_MARKER = 'data-whale-doodle-style'
  var g = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : {})

  // ===================== 纯工具（可单测） =====================
  function clamp01(v) {
    var n = Number(v)
    if (!isFinite(n)) return 0
    return n < 0 ? 0 : (n > 1 ? 1 : n)
  }
  /** 把像素/千分比安全归一化到 [0,1]，永不越界。 */
  function safeNorm(value, size, fallback) {
    var s = Number(size)
    if (!(s > 0)) return clamp01(fallback == null ? 0.5 : fallback)
    return clamp01(Number(value) / s)
  }
  function fmtInt(n) {
    var v = Math.round(Number(n) || 0)
    return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  }
  function fmtDuration(ms) {
    var s = Math.round((Number(ms) || 0) / 1000)
    if (s < 60) return s + ' 秒'
    var m = Math.floor(s / 60)
    return m + ' 分 ' + (s % 60) + ' 秒'
  }
  function hashStr(str) {
    var h = 2166136261
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = (h * 16777619) >>> 0 }
    return h >>> 0
  }
  function apiUrl(path, params) {
    var q = []
    var keys = params ? Object.keys(params) : []
    for (var i = 0; i < keys.length; i++) {
      var v = params[keys[i]]
      if (v === undefined || v === null || v === '') continue
      q.push(encodeURIComponent(keys[i]) + '=' + encodeURIComponent(String(v)))
    }
    return API_BASE + path + (q.length ? '?' + q.join('&') : '')
  }

  // ===================== 4 套画纸 / 笔触主题 =====================
  var THEMES = {
    crayon: {
      id: 'crayon', label: '儿童蜡笔画本', brush: 'crayon',
      paper: '#fffaf0', paperEdge: '#f1e4c8', ink: '#2b2b3a', accent: '#ff6b6b',
      palette: ['#ff6b6b', '#ffb400', '#2ec4b6', '#4d7cff', '#9b5de5', '#06d6a0'],
      darkPaper: '#20222e', darkInk: '#f6f1e4'
    },
    abyss: {
      id: 'abyss', label: '深夜粉笔板', brush: 'chalk',
      paper: '#071a2e', paperEdge: '#0d2c4d', ink: '#e6f7ff', accent: '#3df2ff',
      palette: ['#3df2ff', '#7cffb2', '#ffd166', '#ff5fd2', '#8f7bff', '#5ef0a8'],
      darkPaper: '#040d18', darkInk: '#e6f7ff'
    },
    gallery: {
      id: 'gallery', label: '美术馆牛皮纸', brush: 'charcoal',
      paper: '#d9bf95', paperEdge: '#b89a6a', ink: '#2a2118', accent: '#c2371f',
      palette: ['#2a2118', '#c2371f', '#6b4f2a', '#1f4e5f', '#8c6a3f', '#a63a2b'],
      darkPaper: '#3a2c1c', darkInk: '#f3e6cf'
    },
    sakura: {
      id: 'sakura', label: '樱花水彩本', brush: 'watercolor',
      paper: '#fff5f7', paperEdge: '#f6d5de', ink: '#4a2b36', accent: '#ff8fab',
      palette: ['#ff8fab', '#ffc2d1', '#b8c0ff', '#9be7d8', '#ffd6a5', '#cdb4db'],
      darkPaper: '#2a1d24', darkInk: '#ffe9ef'
    }
  }
  var THEME_ORDER = ['crayon', 'abyss', 'gallery', 'sakura']

  // ===================== 7 种大肥鱼表情 =====================
  var MOODS = {
    swimming: { id: 'swimming', label: '游动赶路', emoji: '🐳', lines: ['本鱼正在赶往下一个按钮～', '尾巴摇一摇，里程涨一涨。'] },
    poking: { id: 'poking', label: '戳戳点击', emoji: '👉', lines: ['戳！戳！再戳一下！', '这一下，屏幕都抖了三抖。'] },
    dragging: { id: 'dragging', label: '拖拽涂抹', emoji: '🖍️', lines: ['鼓起腮帮子，拉一条大粗线！', '拖拽一时爽，一直拖一直爽。'] },
    scrolling: { id: 'scrolling', label: '滚轮翻页', emoji: '🌊', lines: ['尾巴拍水，哗啦啦翻页～', '再往下滚一点，下面有宝贝。'] },
    typing: { id: 'typing', label: '敲键盘', emoji: '🎵', lines: ['哒哒哒，音符冒出来啦。', '只数字数不看内容，放心～'] },
    bonked: { id: 'bonked', label: '碰壁/被抢鼠', emoji: '@_@', lines: ['呜…被主人抢鼠标了，贴张创可贴。', '撞墙了，本鱼先晕一会儿 @_@'] },
    proud: { id: 'proud', label: '画完收工', emoji: '✨', lines: ['收工！本鱼是天才小画家 ^◡^', '这幅可以挂进美术馆了！'] }
  }
  var MOOD_KEYS = ['swimming', 'poking', 'dragging', 'scrolling', 'typing', 'bonked', 'proud']
  var PAINTING_MOOD_ALIAS = { dizzy: 'bonked', obsessed: 'poking', chill: 'swimming', hyper: 'dragging', proud: 'proud' }
  var PAINTING_MOOD_BADGE = {
    dizzy: { emoji: '@_@', label: '晕乎乎' },
    obsessed: { emoji: '👉', label: '戳屏上头' },
    chill: { emoji: '🐳', label: '悠闲摸鱼' },
    hyper: { emoji: '🖍️', label: '精力过剩' },
    proud: { emoji: '✨', label: '得意收工' }
  }
  function resolveMoodKey(mood) {
    var m = String(mood || '')
    if (MOODS[m]) return m
    if (PAINTING_MOOD_ALIAS[m]) return PAINTING_MOOD_ALIAS[m]
    return 'swimming'
  }
  function moodMeta(mood) {
    var m = String(mood || '')
    if (PAINTING_MOOD_BADGE[m]) return PAINTING_MOOD_BADGE[m]
    var key = resolveMoodKey(m)
    return { emoji: MOODS[key].emoji, label: MOODS[key].label }
  }

  function moodForEvent(ev) {
    if (!ev) return 'swimming'
    if (ev.isError || ev.errorCode) return 'bonked'
    var m = String(ev.whaleMood || '')
    if (MOODS[m]) return m
    if (PAINTING_MOOD_ALIAS[m]) return PAINTING_MOOD_ALIAS[m]
    var k = String(ev.kind || ev.rawMethod || '').toLowerCase()
    if (k.indexOf('drag') >= 0) return 'dragging'
    if (k.indexOf('click') >= 0 || k.indexOf('poke') >= 0 || k.indexOf('tap') >= 0) return 'poking'
    if (k.indexOf('scroll') >= 0 || k.indexOf('wheel') >= 0) return 'scrolling'
    if (k.indexOf('type') >= 0 || k.indexOf('key') >= 0 || k.indexOf('paste') >= 0 || k === 'a11y') return 'typing'
    if (k.indexOf('proud') >= 0 || k === 'done' || k === 'finish') return 'proud'
    return 'swimming'
  }

  /** 把任意来源的笔触清洗成安全坐标（越界/NaN 一律夹紧），保留无坐标事件元数据防画到 (0,0)。 */
  function normalizeStrokes(list, limit) {
    var src = Array.isArray(list) ? list : []
    var max = limit > 0 ? limit : 400
    var out = []
    for (var i = 0; i < src.length && out.length < max; i++) {
      var s = src[i] || {}
      var explicitNoCoord = s.hasCoord === false || s.nx === null || s.ny === null || s.nx === undefined || s.ny === undefined
      var hasCoord = !explicitNoCoord && Number.isFinite(Number(s.nx)) && Number.isFinite(Number(s.ny))
      out.push({
        kind: String(s.kind || 'move'),
        hasCoord: hasCoord,
        nx: hasCoord ? clamp01(s.nx) : null,
        ny: hasCoord ? clamp01(s.ny) : null,
        toNx: hasCoord && s.toNx !== undefined && s.toNx !== null && Number.isFinite(Number(s.toNx)) ? clamp01(s.toNx) : null,
        toNy: hasCoord && s.toNy !== undefined && s.toNy !== null && Number.isFinite(Number(s.toNy)) ? clamp01(s.toNy) : null,
        isError: !!s.isError,
        errorCode: s.errorCode ? String(s.errorCode) : '',
        whaleMood: s.whaleMood ? String(s.whaleMood) : '',
        caption: s.caption ? String(s.caption) : '',
        layerBreak: !!s.layerBreak,
        layerIndex: typeof s.layerIndex === 'number' ? s.layerIndex : 0,
        seq: s.seq === undefined ? i + 1 : s.seq
      })
    }
    return out
  }

  function pickLine(lines, idx) {
    var arr = Array.isArray(lines) && lines.length ? lines : ['本鱼今天也在认真涂鸦。']
    var n = Math.abs(Math.floor(Number(idx) || 0)) % arr.length
    return String(arr[n])
  }

  // ===================== v0.2 手绘笔触几何 / 分类（可单测） =====================
  var LONG_JUMP = 0.24
  var BRUSH_PROFILE = {
    crayon: { base: 0.62, layers: 3, grain: 0.9, dash: [4, 6], blot: 1 },
    chalk: { base: 0.56, layers: 3, grain: 1.2, dash: [3, 7], blot: 0.9 },
    charcoal: { base: 0.5, layers: 4, grain: 1.35, dash: [5, 7], blot: 0.85 },
    watercolor: { base: 0.3, layers: 3, grain: 0.55, dash: [2, 8], blot: 1.15 }
  }
  function brushProfile(theme) { return BRUSH_PROFILE[(theme && theme.brush) || 'crayon'] || BRUSH_PROFILE.crayon }
  /** 归一化平面距离。 */
  function normDist(ax, ay, bx, by) {
    var dx = clamp01(bx) - clamp01(ax)
    var dy = clamp01(by) - clamp01(ay)
    return Math.sqrt(dx * dx + dy * dy)
  }
  /** 笔触分类：stamp（点击戳印）/ longjump（抬笔虚线）/ drag（拖拽厚涂）/ near（近中距离手绘）。 */
  function classifySegment(prev, cur) {
    if (!cur) return 'stamp'
    var kind = String(cur.kind || '')
    var hasTo = cur.toNx != null && cur.toNy != null
    if (!hasTo && kind === 'click') return 'stamp'
    if (kind === 'drag') return 'drag'
    if (hasTo) return normDist(cur.nx, cur.ny, cur.toNx, cur.toNy) > LONG_JUMP ? 'longjump' : 'near'
    if (!prev) return 'near'
    return normDist(prev.nx, prev.ny, cur.nx, cur.ny) > LONG_JUMP ? 'longjump' : 'near'
  }
  function catmullRomScalar(p0, p1, p2, p3, t) {
    var t2 = t * t
    var t3 = t2 * t
    return 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  }
  /** Catmull-Rom 插值：传点对象返回 { x, y }，传标量返回标量。 */
  function catmullRom(p0, p1, p2, p3, t) {
    if (p0 && typeof p0 === 'object') {
      return { x: catmullRomScalar(p0.x, p1.x, p2.x, p3.x, t), y: catmullRomScalar(p0.y, p1.y, p2.y, p3.y, t) }
    }
    return catmullRomScalar(p0, p1, p2, p3, t)
  }
  function catmullRomPoints(a, b, c, d, steps) {
    var n = Math.max(2, steps | 0)
    var out = []
    for (var i = 0; i <= n; i++) {
      var t = i / n
      out.push({ x: catmullRom(a.x, b.x, c.x, d.x, t), y: catmullRom(a.y, b.y, c.y, d.y, t) })
    }
    return out
  }
  /** 步长节奏：0=慢而厚重饱和，1=快而轻盈飞白。 */
  function paceOf(dist) { return clamp01(Number(dist) / LONG_JUMP) }
  /** 抬笔虚线透明度：恒定落在 0.20~0.26 的轻盈区间。 */
  function liftOffAlpha(seed) { return 0.20 + 0.06 * ((hashStr('lift' + seed) % 100) / 100) }

  // ===================== 5 人设 / 4 表情立绘槽位 =====================
  var PERSONA_ORDER = ['slacker', 'curator', 'teacher', 'mom', 'whale']
  var PERSONAS = {
    slacker: { id: 'slacker', label: '工位摸鱼质检员', short: '摸鱼质检员', emoji: '🧐' },
    curator: { id: 'curator', label: '美术馆策展人', short: '策展人', emoji: '🖼️' },
    teacher: { id: 'teacher', label: '毒舌美术老师', short: '抓包组长', emoji: '📏' },
    mom: { id: 'mom', label: '溺爱老母亲', short: '老母亲', emoji: '🍲' },
    whale: { id: 'whale', label: '嘴硬摸鱼大肥鱼', short: '大肥鱼', emoji: '🐳' }
  }
  function personaOf(id) { return PERSONAS[String(id || '')] || PERSONAS.slacker }
  function critiqueKey(paintingId, persona) { return String(paintingId || 'unknown') + ':' + personaOf(persona).id }
  function critiqueModeLabel(mode) {
    if (mode === 'vision') return '👁️ 看图模式'
    if (mode === 'preview-mock') return '🧪 预览台模拟'
    return '📝 纯文本降级'
  }

  var SPRITE_SLOTS = ['happy', 'busy', 'caught', 'proud']
  var MOOD_SLOT = { swimming: 'happy', scrolling: 'happy', typing: 'happy', poking: 'busy', dragging: 'busy', bonked: 'caught', proud: 'proud' }
  function spriteSlotForMood(mood) { return MOOD_SLOT[resolveMoodKey(mood)] || 'happy' }
  var SLOT_MOOD = { happy: 'swimming', busy: 'poking', caught: 'bonked', proud: 'proud' }
  /** 立绘微动画：呼吸起伏 / 移动微倾 / 戳屏 Q 弹 / 被抓包轻颤（无水泡粒子）。 */
  function spriteMotion(slot, t) {
    var tt = Number(t) || 0
    var m = { bob: Math.sin(tt * 2.2) * 3.2, tilt: Math.sin(tt * 1.6) * 0.045, sx: 1, sy: 1, shake: 0 }
    if (slot === 'busy') { var q = Math.sin(tt * 13); m.sx = 1 + q * 0.07; m.sy = 1 - q * 0.07; m.tilt = Math.sin(tt * 5) * 0.08 }
    else if (slot === 'caught') { m.shake = Math.sin(tt * 26) * 2.4; m.tilt = -0.1 + Math.sin(tt * 9) * 0.05 }
    else if (slot === 'proud') { m.bob = -Math.abs(Math.sin(tt * 2.6)) * 6; m.sy = 1.03 }
    return m
  }

  // ===================== 跨版本安全本地存储（全部 try/catch） =====================
  var SKIN_STORE_KEY = 'wd_skin_v2'
  var CRITIQUE_STORE_KEY = 'wd_critique_cache_v2'
  var CRITIQUE_CACHE_MAX = 60
  var DEFAULT_SKIN_ID = 'builtin-whale-painter'
  function safeGetItem(key) {
    try {
      var ls = storageRef()
      return ls ? ls.getItem(key) : null
    } catch (_) { return null }
  }
  function safeSetItem(key, value) {
    try {
      var ls = storageRef()
      if (!ls) return false
      ls.setItem(key, value)
      return true
    } catch (_) { return false }
  }
  function safeRemoveItem(key) {
    try {
      var ls = storageRef()
      if (!ls) return false
      ls.removeItem(key)
      return true
    } catch (_) { return false }
  }
  /** 存储句柄解析：优先宿主 window.localStorage，其次全局；任何异常都降级为不可用。 */
  function storageRef() {
    try {
      if (g && g.localStorage) return g.localStorage
      if (typeof localStorage !== 'undefined' && localStorage) return localStorage
    } catch (_) { return null }
    return null
  }
  /** 皮肤状态：只接受 { version: 2, skinId, custom? }；脏 JSON / 旧版本 / 坏结构一律静默回退默认。 */
  function parseSkinState(raw) {
    var fallback = { version: 2, skinId: DEFAULT_SKIN_ID, custom: null }
    if (typeof raw !== 'string' || !raw) return fallback
    var obj = null
    try { obj = JSON.parse(raw) } catch (_) { return fallback }
    if (!obj || typeof obj !== 'object' || obj.version !== 2) return fallback
    var custom = null
    if (obj.custom && typeof obj.custom === 'object' && typeof obj.custom.dataUrl === 'string' &&
      /^data:image\/(png|webp|gif);base64,/.test(obj.custom.dataUrl) && obj.custom.dataUrl.length < 900000) {
      custom = { name: String(obj.custom.name || '本地表情包').slice(0, 40), dataUrl: obj.custom.dataUrl }
    }
    var id = typeof obj.skinId === 'string' && obj.skinId ? obj.skinId : DEFAULT_SKIN_ID
    if (id === 'custom-local' && !custom) id = DEFAULT_SKIN_ID
    return { version: 2, skinId: id, custom: custom }
  }
  function loadSkinState() { return parseSkinState(safeGetItem(SKIN_STORE_KEY)) }
  function saveSkinState(state) {
    return safeSetItem(SKIN_STORE_KEY, JSON.stringify({
      version: 2,
      skinId: String((state && state.skinId) || DEFAULT_SKIN_ID),
      custom: (state && state.custom) || null
    }))
  }
  /** 皮肤 ID 有效性：不在已发现列表且非有效本地上传 → 回退默认内置皮肤。 */
  function resolveSkinId(state, skins) {
    var id = String((state && state.skinId) || DEFAULT_SKIN_ID)
    if (id === 'custom-local' && state && state.custom && state.custom.dataUrl) return id
    var list = Array.isArray(skins) ? skins : []
    for (var i = 0; i < list.length; i++) if (list[i] && list[i].id === id) return id
    return DEFAULT_SKIN_ID
  }
  function builtinSkin() {
    return {
      id: DEFAULT_SKIN_ID, name: '大肥鱼小画家（原创 4 表情）', source: 'builtin', plugin: 'dsh-whale-doodle',
      sprites: {
        happy: API_BASE + 'asset?name=whale-happy.png',
        busy: API_BASE + 'asset?name=whale-busy.png',
        caught: API_BASE + 'asset?name=whale-caught.png',
        proud: API_BASE + 'asset?name=whale-proud.png'
      }
    }
  }
  function resolveActiveSkin(skins, state) {
    var list = Array.isArray(skins) ? skins : []
    var id = resolveSkinId(state, list)
    if (id === 'custom-local' && state && state.custom && state.custom.dataUrl) {
      var url = state.custom.dataUrl
      return { id: 'custom-local', name: state.custom.name, source: 'local', plugin: 'local', sprites: { happy: url, busy: url, caught: url, proud: url } }
    }
    for (var i = 0; i < list.length; i++) if (list[i] && list[i].id === id && list[i].sprites) return list[i]
    return builtinSkin()
  }
  /** 锐评缓存：{ version: 2, entries }；损坏静默清空，LRU 上限 60 条。 */
  function parseCritiqueCache(raw) {
    var out = {}
    if (typeof raw !== 'string' || !raw) return out
    var obj = null
    try { obj = JSON.parse(raw) } catch (_) { return out }
    if (!obj || typeof obj !== 'object' || obj.version !== 2 || !obj.entries || typeof obj.entries !== 'object') return out
    var keys = Object.keys(obj.entries)
    for (var i = 0; i < keys.length; i++) {
      var e = obj.entries[keys[i]]
      if (!e || typeof e !== 'object' || typeof e.text !== 'string' || !e.text) continue
      out[keys[i]] = {
        text: e.text.slice(0, 1200),
        persona: personaOf(e.persona).id,
        personaLabel: String(e.personaLabel || personaOf(e.persona).label),
        mode: String(e.mode || 'text'),
        slackingRank: e.slackingRank ? String(e.slackingRank) : '',
        slackingScore: Number.isFinite(Number(e.slackingScore)) ? Number(e.slackingScore) : null,
        savedAt: Number.isFinite(Number(e.savedAt)) ? Number(e.savedAt) : 0
      }
    }
    return trimCritiqueCache(out)
  }
  function trimCritiqueCache(entries) {
    var map = entries || {}
    var keys = Object.keys(map)
    if (keys.length <= CRITIQUE_CACHE_MAX) return map
    keys.sort(function (a, b) { return (map[a].savedAt || 0) - (map[b].savedAt || 0) })
    for (var i = 0; i < keys.length - CRITIQUE_CACHE_MAX; i++) delete map[keys[i]]
    return map
  }
  function loadCritiqueCache() { return parseCritiqueCache(safeGetItem(CRITIQUE_STORE_KEY)) }
  function saveCritiqueCache(entries) {
    return safeSetItem(CRITIQUE_STORE_KEY, JSON.stringify({ version: 2, entries: trimCritiqueCache(Object.assign({}, entries || {})) }))
  }
  /** 等比缩放且不放大：长边 <= max。 */
  function fitWithin(w, h, max) {
    var iw = Math.max(1, Number(w) || 1)
    var ih = Math.max(1, Number(h) || 1)
    var m = Math.max(1, Number(max) || 256)
    var k = Math.min(1, m / Math.max(iw, ih))
    return { width: Math.max(1, Math.round(iw * k)), height: Math.max(1, Math.round(ih * k)) }
  }
  /** 本地自选表情包：浏览器端离屏缩放到 <=256px 转 PNG DataURL，绝不上传服务器。 */
  function readImageFileToDataUrl(file) {
    return new Promise(function (resolve) {
      try {
        if (!file || typeof FileReader !== 'function' || typeof Image !== 'function' || typeof document === 'undefined') { resolve(''); return }
        var reader = new FileReader()
        reader.onerror = function () { resolve('') }
        reader.onload = function () {
          var img = new Image()
          img.onerror = function () { resolve('') }
          img.onload = function () {
            try {
              var box = fitWithin(img.naturalWidth || img.width || 1, img.naturalHeight || img.height || 1, 256)
              var cv = document.createElement('canvas')
              cv.width = box.width
              cv.height = box.height
              var ctx = cv.getContext('2d')
              ctx.clearRect(0, 0, cv.width, cv.height)
              ctx.drawImage(img, 0, 0, cv.width, cv.height)
              resolve(String(cv.toDataURL('image/png') || ''))
            } catch (_) { resolve('') }
          }
          img.src = String(reader.result || '')
        }
        reader.readAsDataURL(file)
      } catch (_) { resolve('') }
    })
  }
  /** 导出纯涂鸦画布图（不含立绘 / 热力 / 序号），压缩到 <= 320 KiB。 */
  var CRITIQUE_IMAGE_MAX = 320 * 1024
  function exportDoodleDataUrl(strokes, themeId) {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return ''
    try {
      var cv = document.createElement('canvas')
      cv.width = 640
      cv.height = 400
      var ctx = cv.getContext && cv.getContext('2d')
      if (!ctx) return ''
      var theme = themeOf(themeId)
      drawPaper(ctx, 640, 400, theme, false)
      drawStrokes(ctx, 640, 400, strokes, theme, { lineWidth: 3 })
      var url = String(cv.toDataURL('image/jpeg', 0.82) || '')
      if (url.length * 0.75 > CRITIQUE_IMAGE_MAX) url = String(cv.toDataURL('image/png') || '')
      if (url.length * 0.75 > CRITIQUE_IMAGE_MAX) return ''
      return url
    } catch (_) { return '' }
  }

  // ===================== 战报卡 / 空态文案 =====================
  function battleCardModel(painting, ai) {
    var p = painting || {}
    var st = p.stats || {}
    var dist = Math.round(Number(st.distancePx) || 0)
    var clicks = Number(st.clicks) || 0
    var bonks = Number(st.bonks) || 0
    return {
      no: 'No.' + (hashStr(String(p.id || p.title || 'whale')) % 9000 + 1000),
      title: String(p.title || '无题涂鸦'),
      subtitle: String(p.engineLabel || '桌面 CUA') + ' · ' + fmtDuration(p.durationMs),
      critique: ai && ai.text ? String(ai.text) : String(p.critique || '策展人：这笔触，肥美而坚定。'),
      aiPersona: ai && ai.text ? personaOf(ai.persona).id : '',
      aiPersonaLabel: ai && ai.text ? personaOf(ai.persona).label : '',
      aiRank: ai && ai.slackingRank ? String(ai.slackingRank) : '',
      stats: [
        { label: '游动里程', value: fmtInt(dist) + ' px', pct: clamp01(dist / 20000) },
        { label: '乱戳次数', value: fmtInt(clicks) + ' 次', pct: clamp01(clicks / 120) },
        { label: '碰壁/被抢鼠', value: fmtInt(bonks) + ' 次', pct: clamp01(bonks / 10) }
      ],
      badges: (Array.isArray(p.badges) ? p.badges : []).slice(0, 4),
      signature: '肥鱼手绘 · ' + String(p.sessionTitle || '无名画室'),
      seal: '肥鱼手绘',
      footer: 'dsh-whale-doodle v' + VERSION + ' · 纯只读 · 0 隐私泄露'
    }
  }

  function emptyStateModel(reason) {
    var offline = String(reason || '') === 'offline'
    return {
      title: offline ? '画室信号不好，本鱼先摆摆尾巴' : '大肥鱼还没摸过鼠标呢',
      hint: offline
        ? '接口没连上（可能是离线预览或宿主未就绪），先看内置趣味示例画吧～'
        : '快开一次电脑操控或浏览器自动化，让大肥鱼涂两笔吧～',
      cta: '看内置趣味示例画'
    }
  }

  // ===================== 防坍缩样式 =====================
  var ROOT_STYLE = { height: '100%', minHeight: 0, overflowY: 'auto', boxSizing: 'border-box' }
  var STYLE_GUARD = ['height: 100%', 'min-height: 0', 'overflow-y: auto', 'box-sizing: border-box', 'aspect-ratio', 'min-height']
  var STYLE_TEXT = [
    '.wd-root{height:100%;min-height:0;overflow-y:auto;box-sizing:border-box;display:flex;flex-direction:column;gap:12px;padding:14px;',
    '--wd-bg:#f6f2ea;--wd-card:#fffdf9;--wd-surface:#f3eee4;--wd-soft:rgba(53,75,146,.07);--wd-line:rgba(43,39,34,.10);--wd-line-strong:rgba(43,39,34,.18);',
    '--wd-text:#232634;--wd-dim:#686c7e;--wd-accent:#354b92;--wd-accent-hover:#293c78;--wd-accent-soft:rgba(53,75,146,.12);',
    '--wd-accent-btn:#354b92;--wd-accent-btn-hover:#293c78;--wd-track:rgba(53,75,146,.18);--wd-danger:#c2371f;',
    '--wd-shadow-sm:0 1px 2px rgba(43,39,34,.06),0 4px 12px rgba(43,39,34,.05);--wd-shadow-md:0 2px 6px rgba(43,39,34,.07),0 14px 32px rgba(43,39,34,.09);',
    'background-color:var(--wd-bg);background-image:radial-gradient(rgba(43,39,34,.055) 1px,transparent 1.2px);background-size:18px 18px;',
    'color:var(--wd-text);font-size:13px;line-height:1.55;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei","Segoe UI",sans-serif;font-variant-numeric:tabular-nums;}',
    'body[data-ds-dark-theme]:not([data-ds-dark-theme="false"]) .wd-root,body.dark .wd-root,:root[data-ds-theme-source="dark"] .wd-root,:root[data-theme="dark"] .wd-root,:root.dark .wd-root{--wd-bg:#111420;--wd-card:#191d2d;--wd-surface:#141826;--wd-soft:rgba(108,155,255,.10);--wd-line:rgba(210,224,255,.11);--wd-line-strong:rgba(210,224,255,.20);--wd-text:#edf0fa;--wd-dim:#9aa3be;--wd-accent:#7aa6ff;--wd-accent-hover:#96bbff;--wd-accent-soft:rgba(122,166,255,.16);--wd-accent-btn:#3b6ae0;--wd-accent-btn-hover:#4d7bf0;--wd-track:rgba(122,166,255,.22);--wd-danger:#ff7b72;--wd-shadow-sm:0 1px 0 rgba(255,255,255,.04) inset,0 6px 16px rgba(4,8,20,.42);--wd-shadow-md:0 1px 0 rgba(255,255,255,.05) inset,0 18px 40px rgba(4,8,20,.55);}',
    'body[data-ds-dark-theme]:not([data-ds-dark-theme="false"]) .wd-root .wd-chip-rank,body.dark .wd-root .wd-chip-rank,:root[data-ds-theme-source="dark"] .wd-root .wd-chip-rank,:root[data-theme="dark"] .wd-root .wd-chip-rank,:root.dark .wd-root .wd-chip-rank{background:rgba(255,198,70,.16);color:#ffd978;border-color:rgba(255,217,120,.30);}',
    'body[data-ds-dark-theme]:not([data-ds-dark-theme="false"]) .wd-root .wd-seg .wd-pill[aria-pressed="true"],body.dark .wd-root .wd-seg .wd-pill[aria-pressed="true"],:root[data-ds-theme-source="dark"] .wd-root .wd-seg .wd-pill[aria-pressed="true"],:root[data-theme="dark"] .wd-root .wd-seg .wd-pill[aria-pressed="true"],:root.dark .wd-root .wd-seg .wd-pill[aria-pressed="true"]{background:#27304b;color:#f4f7ff;border:1px solid rgba(122,166,255,.36);box-shadow:0 2px 6px rgba(0,0,0,.35);}',
    'body[data-ds-dark-theme]:not([data-ds-dark-theme="false"]) .wd-root .wd-mosaic,body.dark .wd-root .wd-mosaic,:root[data-ds-theme-source="dark"] .wd-root .wd-mosaic,:root[data-theme="dark"] .wd-root .wd-mosaic,:root.dark .wd-root .wd-mosaic{background:linear-gradient(120deg,rgba(59,106,224,.24),rgba(22,30,64,.62) 56%,var(--wd-card) 92%);}',
    'body[data-ds-dark-theme]:not([data-ds-dark-theme="false"]) .wd-nav-icon-active,body.dark .wd-nav-icon-active,:root[data-ds-theme-source="dark"] .wd-nav-icon-active,:root[data-theme="dark"] .wd-nav-icon-active,:root.dark .wd-nav-icon-active{border-color:#7aa6ff!important;box-shadow:0 0 0 2px rgba(122,166,255,.42)!important;}',
    '@media (prefers-color-scheme:dark){:root:not([data-theme="light"]):not(.light):not([data-ds-theme-source="light"]) .wd-root{--wd-bg:#111420;--wd-card:#191d2d;--wd-surface:#141826;--wd-soft:rgba(108,155,255,.10);--wd-line:rgba(210,224,255,.11);--wd-line-strong:rgba(210,224,255,.20);--wd-text:#edf0fa;--wd-dim:#9aa3be;--wd-accent:#7aa6ff;--wd-accent-hover:#96bbff;--wd-accent-soft:rgba(122,166,255,.16);--wd-accent-btn:#3b6ae0;--wd-accent-btn-hover:#4d7bf0;--wd-track:rgba(122,166,255,.22);--wd-danger:#ff7b72;--wd-shadow-sm:0 1px 0 rgba(255,255,255,.04) inset,0 6px 16px rgba(4,8,20,.42);--wd-shadow-md:0 1px 0 rgba(255,255,255,.05) inset,0 18px 40px rgba(4,8,20,.55);}',
    ':root:not([data-theme="light"]):not(.light):not([data-ds-theme-source="light"]) .wd-root .wd-chip-rank{background:rgba(255,198,70,.16);color:#ffd978;border-color:rgba(255,217,120,.30);}',
    ':root:not([data-theme="light"]):not(.light):not([data-ds-theme-source="light"]) .wd-root .wd-seg .wd-pill[aria-pressed="true"]{background:#27304b;color:#f4f7ff;border:1px solid rgba(122,166,255,.36);box-shadow:0 2px 6px rgba(0,0,0,.35);}',
    ':root:not([data-theme="light"]):not(.light):not([data-ds-theme-source="light"]) .wd-root .wd-mosaic{background:linear-gradient(120deg,rgba(59,106,224,.24),rgba(22,30,64,.62) 56%,var(--wd-card) 92%);}',
    ':root:not([data-theme="light"]):not(.light):not([data-ds-theme-source="light"]) .wd-nav-icon-active{border-color:#7aa6ff!important;box-shadow:0 0 0 2px rgba(122,166,255,.42)!important;}}',
    '.wd-root *{box-sizing:border-box;}',
    '.wd-top{display:flex;flex-wrap:wrap;align-items:center;gap:8px;flex:0 0 auto;}',
    '.wd-brand{display:flex;align-items:center;gap:8px;font-weight:700;font-size:15px;}',
    '.wd-pill{border:1px solid var(--wd-line);background:var(--wd-card);color:var(--wd-text);border-radius:999px;padding:4px 12px;cursor:pointer;font-size:12px;}',
    '.wd-pill[aria-pressed="true"]{background:var(--wd-accent-btn);color:#fff;border-color:transparent;}',
    '.wd-btn{border:1px solid var(--wd-line);background:var(--wd-card);color:var(--wd-text);border-radius:10px;padding:5px 10px;cursor:pointer;font-size:12px;text-decoration:none;display:inline-flex;align-items:center;gap:4px;}',
    '.wd-card{background:var(--wd-card);border:1px solid var(--wd-line);border-radius:14px;padding:12px;flex:0 0 auto;}',
    '.wd-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(256px,1fr));gap:14px;flex:0 0 auto;}',
    '.wd-thumb{position:relative;width:100%;aspect-ratio:16/10;min-height:120px;border-radius:10px;overflow:hidden;border:1px solid var(--wd-line);background:var(--wd-card);}',
    '.wd-thumb canvas{display:block;width:100%;height:100%;}',
    '.wd-thumb-wrap{position:relative;flex:0 0 auto;}',
    '.wd-tape{position:absolute;top:-8px;left:50%;transform:translateX(-50%) rotate(-2deg);width:64px;height:16px;background:rgba(255,221,87,.75);border-radius:3px;z-index:3;pointer-events:none;}',
    '.wd-stage{position:relative;width:100%;aspect-ratio:16/10;min-height:260px;max-height:520px;flex:0 0 auto;border-radius:12px;overflow:hidden;border:1px solid var(--wd-line);background:var(--wd-card);}',
    '.wd-stage canvas{display:block;width:100%;height:100%;}',
    '.wd-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px;}',
    '.wd-bar{flex:1 1 160px;min-width:120px;}',
    '.wd-bubble{display:flex;align-items:center;gap:10px;flex:0 0 auto;}',
    '.wd-bubble-text{flex:1 1 auto;border:1px dashed var(--wd-line);border-radius:12px;padding:8px 12px;background:var(--wd-card);cursor:pointer;}',
    '.wd-dim{color:var(--wd-dim);font-size:12px;}',
    '.wd-empty{display:flex;flex-direction:column;align-items:center;gap:10px;padding:26px 12px;text-align:center;}',
    '.wd-modal{position:fixed;inset:0;background:rgba(10,12,20,.62);display:flex;align-items:center;justify-content:center;padding:16px;z-index:40;}',
    '.wd-modal-box{background:var(--wd-card);border-radius:16px;padding:14px;max-width:min(560px,94vw);max-height:92vh;overflow:auto;}',
    '.wd-modal-box canvas{display:block;width:100%;height:auto;border-radius:10px;}',
    '.wd-mosaic{grid-column:1/-1;display:flex;flex-wrap:wrap;align-items:center;gap:12px;}',
    '.wd-skinbar,.wd-critique{flex:0 0 auto;}',
    '.wd-select{border:1px solid var(--wd-line);background:var(--wd-card);color:var(--wd-text);border-radius:10px;padding:4px 8px;font-size:12px;max-width:100%;}',
    '.wd-input{border:1px solid var(--wd-line);background:var(--wd-card);color:var(--wd-text);border-radius:10px;padding:5px 10px;font-size:12px;min-width:160px;}',
    '.wd-primary{background:var(--wd-accent-btn);color:#fff;border-color:transparent;}',
    '.wd-chip{display:inline-flex;align-items:center;gap:4px;border:1px solid var(--wd-line);border-radius:999px;padding:2px 8px;font-size:11px;background:var(--wd-card);}',
    '.wd-chip-rank{border-color:transparent;background:rgba(255,180,0,.2);}',
    '.wd-critique-text{margin-top:8px;white-space:pre-wrap;word-break:break-word;line-height:1.6;}',
    '.wd-critique-error{margin-top:8px;color:var(--wd-danger);font-size:12px;}',
    '.wd-geo{margin-top:4px;}',
    '.wd-top{background:var(--wd-card);border:1px solid var(--wd-line);border-radius:14px;padding:8px 10px;box-shadow:var(--wd-shadow-sm);}',
    '.wd-brand{letter-spacing:.2px;}',
    '.wd-brand-icon{width:24px;height:24px;border-radius:7px;object-fit:contain;background:var(--wd-surface);border:1px solid var(--wd-line-strong);flex:0 0 auto;display:block;}',
    '.wd-empty-avatar{width:68px;height:68px;border-radius:18px;object-fit:contain;background:var(--wd-card);border:1px solid var(--wd-line);padding:4px;}',
    '.wd-ver{display:inline-flex;align-items:center;border-radius:999px;padding:1px 7px;font-size:10px;font-weight:600;color:var(--wd-accent);background:var(--wd-accent-soft);}',
    '.wd-seg{display:inline-flex;align-items:center;gap:2px;padding:3px;border-radius:999px;background:var(--wd-soft);border:1px solid var(--wd-line);}',
    '.wd-seg .wd-pill{border:0;background:transparent;color:var(--wd-dim);box-shadow:none;}',
    '.wd-seg .wd-pill[aria-pressed="true"]{background:var(--wd-card);color:var(--wd-text);box-shadow:var(--wd-shadow-sm);}',
    '.wd-top-right{margin-left:auto;display:flex;align-items:center;gap:8px;}',
    '.wd-btn,.wd-pill{transition:background .16s ease,border-color .16s ease,transform .16s ease,box-shadow .16s ease;}',
    '.wd-btn:hover,.wd-pill:hover{border-color:var(--wd-line-strong);transform:translateY(-1px);}',
    '.wd-btn:active,.wd-pill:active{transform:scale(.98);}',
    '.wd-btn:focus-visible,.wd-pill:focus-visible,.wd-select:focus-visible,.wd-input:focus-visible{outline:2px solid var(--wd-accent);outline-offset:2px;box-shadow:0 0 0 4px var(--wd-accent-soft);}',
    '.wd-btn.wd-primary{background:var(--wd-accent-btn);border-color:transparent;color:#fff;box-shadow:var(--wd-shadow-sm);}',
    '.wd-btn.wd-primary:hover{background:var(--wd-accent-btn-hover);border-color:transparent;}',
    '.wd-btn.wd-ghost{background:transparent;}',
    '.wd-card{border-color:var(--wd-line);box-shadow:var(--wd-shadow-sm);}',
    '.wd-mosaic{position:relative;overflow:hidden;gap:14px;padding:16px;background:linear-gradient(120deg,rgba(255,236,196,.78),rgba(214,228,255,.60) 52%,var(--wd-card) 90%);border-color:var(--wd-line-strong);box-shadow:var(--wd-shadow-md);}',
    '.wd-mosaic-badge{display:inline-flex;align-items:center;border-radius:999px;padding:2px 9px;font-size:11px;font-weight:600;color:#fff;background:var(--wd-accent-btn);}',
    '.wd-mosaic-stats{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px;font-size:12px;color:var(--wd-dim);}',
    '.wd-mosaic-stats b{color:var(--wd-text);font-weight:700;}',
    '.wd-painting-card{padding:10px;transition:background .16s ease,border-color .16s ease,transform .16s ease,box-shadow .16s ease;}',
    '.wd-painting-card{display:flex;flex-direction:column;height:100%;}',
    '.wd-card-title{min-height:2.8em;line-height:1.4;}',
    '.wd-card-actions{margin-top:auto;padding-top:9px;flex-wrap:nowrap;}',
    '.wd-card-actions .wd-btn.wd-primary{flex:1 1 auto;justify-content:center;}',
    '.wd-card-actions .wd-btn.wd-ghost{flex:0 0 auto;}',
    '.wd-kpi{display:inline-flex;align-items:baseline;gap:5px;border-radius:999px;padding:3px 11px;font-size:12px;color:var(--wd-dim);background:var(--wd-card);border:1px solid var(--wd-line);box-shadow:var(--wd-shadow-sm);}',
    '.wd-kpi b{color:var(--wd-text);font-weight:700;font-variant-numeric:tabular-nums;}',
    '.wd-painting-card:hover{transform:translateY(-2px);border-color:var(--wd-accent-soft);box-shadow:var(--wd-shadow-md);}',
    '.wd-thumb{padding:5px;background:var(--wd-surface);border-color:var(--wd-line-strong);cursor:pointer;}',
    '.wd-thumb canvas{border-radius:6px;}',
    '.wd-thumb-hint{position:absolute;top:10px;right:10px;opacity:0;transform:translateY(-2px);transition:opacity .16s ease,transform .16s ease;border-radius:999px;padding:3px 9px;font-size:11px;color:#fff;background:rgba(20,26,48,.72);}',
    '.wd-thumb:hover .wd-thumb-hint{opacity:1;transform:none;}',
    '.wd-tape{top:-7px;width:58px;height:15px;background:rgba(255,236,170,.82);box-shadow:0 1px 4px rgba(43,39,34,.22),inset 0 0 0 1px rgba(255,255,255,.35);}',
    '.wd-title{font-weight:700;margin-top:9px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;}',
    '.wd-tags{display:flex;flex-wrap:wrap;gap:5px;margin-top:6px;}',
    '.wd-chip{border-color:var(--wd-line);background:var(--wd-soft);}',
    '.wd-chip-rank{background:rgba(255,180,0,.18);color:#8a5a00;border-color:transparent;}',
    '.wd-metrics{margin-top:6px;font-size:12px;color:var(--wd-dim);font-variant-numeric:tabular-nums;}',
    '.wd-empty{border:1px dashed var(--wd-line-strong);background:var(--wd-surface);border-radius:14px;}',
    '.wd-stage{box-shadow:var(--wd-shadow-md);border-color:var(--wd-line-strong);}',
    '.wd-stage-badge{position:absolute;top:10px;right:10px;z-index:2;border-radius:999px;padding:3px 10px;font-size:11px;color:#fff;background:rgba(20,26,48,.62);font-variant-numeric:tabular-nums;}',
    '.wd-dock{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:10px;padding:8px 10px;border-radius:12px;background:var(--wd-surface);border:1px solid var(--wd-line);}',
    '.wd-toolstrip{display:flex;flex-wrap:wrap;gap:10px;margin-top:10px;}',
    '.wd-toolgroup{flex:1 1 260px;padding:8px 10px;border-radius:12px;border:1px solid var(--wd-line);background:var(--wd-card);}',
    '.wd-toolgroup-label{display:block;margin-bottom:6px;font-size:11px;letter-spacing:.4px;color:var(--wd-dim);}',
    '.wd-swatch{display:inline-block;width:10px;height:10px;border-radius:50%;border:1.5px solid #999;margin-right:6px;vertical-align:-1px;}',
    '.wd-skinbar,.wd-critique{background:var(--wd-surface);border-color:var(--wd-line);box-shadow:none;}',
    '.wd-panel-title{font-weight:700;display:flex;align-items:center;gap:6px;}',
    '.wd-skin-avatar{width:36px;height:36px;border-radius:12px;object-fit:contain;background:var(--wd-card);border:1px solid var(--wd-line);flex:0 0 auto;}',
    '.wd-critique-body{margin-top:10px;padding:10px 12px;border-radius:12px;background:var(--wd-card);border:1px solid var(--wd-line);border-left:3px solid var(--wd-accent);}',
    '.wd-bubble{background:var(--wd-surface);border:1px solid var(--wd-line);border-radius:14px;padding:8px 10px;}',
    '.wd-bubble-text{border:0;background:transparent;padding:4px 2px;}',
    '.wd-bubble-avatar{width:38px;height:38px;border-radius:12px;object-fit:contain;background:var(--wd-card);border:1px solid var(--wd-line);flex:0 0 auto;}',
    '.wd-bubble-tip{flex:0 0 auto;font-size:11px;color:var(--wd-dim);white-space:nowrap;padding-right:4px;}',
    '.wd-modal{background:rgba(12,14,24,.58);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);}',
    '.wd-modal-box{border:1px solid var(--wd-line);box-shadow:var(--wd-shadow-md);padding:16px;}',
    '.wd-modal-box canvas{box-shadow:var(--wd-shadow-sm);border:1px solid var(--wd-line);}',
    'input.wd-bar[type="range"]{-webkit-appearance:none;appearance:none;height:6px;margin:6px 0;padding:0;border:0;border-radius:999px;background:var(--wd-track);cursor:pointer;flex:1 1 180px;min-width:140px;}',
    'input.wd-bar[type="range"]::-webkit-slider-runnable-track{height:6px;border-radius:999px;background:transparent;border:0;}',
    'input.wd-bar[type="range"]::-webkit-slider-thumb{-webkit-appearance:none;appearance:none;width:16px;height:16px;margin-top:-6px;border-radius:50%;background:var(--wd-accent-btn);border:2px solid #fff;box-shadow:0 1px 4px rgba(20,30,70,.35);transition:transform .16s ease,box-shadow .16s ease;}',
    'input.wd-bar[type="range"]:hover::-webkit-slider-thumb{transform:scale(1.12);}',
    'input.wd-bar[type="range"]::-moz-range-track{height:6px;border-radius:999px;background:transparent;border:0;}',
    'input.wd-bar[type="range"]::-moz-range-thumb{width:14px;height:14px;border-radius:50%;background:var(--wd-accent-btn);border:2px solid #fff;}'
  ].join('\n')

  function ensureStyle() {
    if (typeof document === 'undefined' || !document.head || typeof document.createElement !== 'function') return
    if (document.querySelector('style[' + STYLE_MARKER + ']')) return
    var style = document.createElement('style')
    style.setAttribute(STYLE_MARKER, '1')
    style.textContent = STYLE_TEXT
    document.head.appendChild(style)
  }

  /** DSH 0.4 宿主深浅色判定：body[data-ds-dark-theme] 优先 → root 显式声明 → 回退系统偏好。 */
  function readIsDark() {
    if (typeof document === 'undefined') return false
    var body = document.body || null
    var root = document.documentElement || null
    if (body) {
      if (typeof body.getAttribute === 'function') {
        var dsDark = body.getAttribute('data-ds-dark-theme')
        if (dsDark !== null && String(dsDark).trim().toLowerCase() !== 'false') return true
      }
      if (body.classList && typeof body.classList.contains === 'function' && body.classList.contains('dark')) return true
    }
    if (root) {
      if (typeof root.getAttribute === 'function') {
        var source = root.getAttribute('data-ds-theme-source')
        if (source === 'dark') return true
        if (source === 'light') return false
        var attr = root.getAttribute('data-theme')
        if (attr === 'dark') return true
        if (attr === 'light') return false
      }
      if (root.classList && typeof root.classList.contains === 'function') {
        if (root.classList.contains('dark')) return true
        if (root.classList.contains('light')) return false
      }
      var scheme = root.style && root.style.colorScheme ? String(root.style.colorScheme).trim().toLowerCase() : ''
      if (scheme === 'dark') return true
      if (scheme === 'light') return false
    }
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && !!window.matchMedia('(prefers-color-scheme: dark)').matches
  }

  // ===================== 内置趣味演示画廊（离线兜底） =====================
  function demoGallery() {
    function mk(id, title, engine, engineLabel, paletteHint, mood, seed, badges) {
      var strokes = []
      var n = 46
      for (var i = 0; i < n; i++) {
        var a = (i / n) * Math.PI * 6 + seed
        var r = 0.12 + 0.3 * ((i % 7) / 7)
        strokes.push({
          kind: i % 9 === 0 ? 'click' : (i % 11 === 0 ? 'drag' : 'move'),
          nx: clamp01(0.5 + Math.cos(a) * r),
          ny: clamp01(0.5 + Math.sin(a * 1.3) * r * 0.8),
          toNx: i % 11 === 0 ? clamp01(0.5 + Math.cos(a + 0.5) * r) : null,
          toNy: i % 11 === 0 ? clamp01(0.5 + Math.sin(a + 0.5) * r) : null,
          isError: i % 17 === 5
        })
      }
      return {
        id: id, title: title, sessionTitle: title + '的画室', critique: '策展人：线条肥美，构图大胆。',
        engine: engine, engineLabel: engineLabel, adapters: ['demo'], createdAt: 0, durationMs: 42000 + seed * 1000,
        paletteHint: paletteHint, mood: mood, badges: badges,
        geometry: {
          pattern: 'center-spinner', patternLabel: '原地打转派', dominantZone: '正中',
          slackingScore: 40 + seed, slackingRank: seed % 2 ? '带薪逛街' : '假装很忙模范',
          grid3x3: [0, 12, 4, 1, 5, 0, 0, 2, 1]
        },
        stats: { totalActions: n, coordActions: n - 6, clicks: 9, drags: 4, scrolls: 3, keyActions: 2, a11yActions: 1, bonks: 2, userInterrupts: 1, distancePx: 3800 + seed * 220, apps: 2, windowCount: 1, hotspotMaxClicks: 4 },
        previewStrokes: normalizeStrokes(strokes, 120),
        whaleLines: MOODS[mood].lines
      }
    }
    var paintings = [
      mk('demo-1', '《在浏览器里游了一圈的下午》', 'browser', '浏览器', 'ocean', 'swimming', 3, [{ id: 'b1', label: '游动健将', tone: 'blue' }]),
      mk('demo-2', '《戳戳戳，戳出一朵小红花》', 'desktop', '桌面 CUA', 'coral', 'poking', 7, [{ id: 'b2', label: '连戳大师', tone: 'red' }]),
      mk('demo-3', '《被主人抢鼠标的那一秒》', 'desktop', '桌面 CUA', 'berry', 'bonked', 11, [{ id: 'b3', label: '碰壁选手', tone: 'amber' }])
    ]
    return {
      ok: true, generatedAt: 0, source: 'demo', engineFilter: 'all',
      totals: { paintings: paintings.length, desktopCount: 2, browserCount: 1, totalSteps: 138, totalClicks: 27, totalBonks: 6, totalDistancePx: 11000 },
      paintings: paintings, warnings: ['内置趣味演示数据']
    }
  }

  // ===================== Canvas 绘制 =====================
  function themeOf(id) { return THEMES[id] || THEMES.crayon }

  function drawPaper(ctx, w, h, theme, dark) {
    var paper = dark ? theme.darkPaper : theme.paper
    ctx.fillStyle = paper
    ctx.fillRect(0, 0, w, h)
    ctx.save()
    ctx.strokeStyle = theme.ink
    ctx.fillStyle = theme.ink
    ctx.lineWidth = 1
    var fibers = Math.max(24, Math.min(180, Math.round((w * h) / 5200)))
    for (var i = 0; i < fibers; i++) {
      var k = hashStr('fiber' + i)
      var x = (k % 1000) / 1000 * w
      var y = ((k >>> 10) % 1000) / 1000 * h
      var len = 5 + (k % 17)
      var ang = ((k >>> 4) % 314) / 100
      ctx.globalAlpha = 0.03 + ((k >>> 8) % 10) / 1000
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len)
      ctx.stroke()
    }
    var specks = Math.max(40, Math.min(260, Math.round((w * h) / 3600)))
    for (var j = 0; j < specks; j++) {
      var k2 = hashStr('speck' + j)
      ctx.globalAlpha = 0.025 + (k2 % 10) / 500
      ctx.fillRect((k2 % 1000) / 1000 * w, ((k2 >>> 10) % 1000) / 1000 * h, 1, 1)
    }
    ctx.restore()
  }

  function strokeColor(theme, i) { return theme.palette[i % theme.palette.length] }

  function strokePolyline(ctx, pts, offset, seed) {
    if (!pts || pts.length < 2) return
    ctx.beginPath()
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i]
      var jx = 0
      var jy = 0
      if (seed) {
        jx = ((hashStr('sx' + seed + ':' + i) % 1000) / 1000 - 0.5) * offset
        jy = ((hashStr('sy' + seed + ':' + i) % 1000) / 1000 - 0.5) * offset
      } else { jx = offset * 0.5; jy = -offset * 0.5 }
      if (i === 0) ctx.moveTo(p.x + jx, p.y + jy)
      else ctx.lineTo(p.x + jx, p.y + jy)
    }
    ctx.stroke()
  }

  /** Catmull-Rom 柔顺手绘曲线 + 多层微抖干刷蜡笔颗粒与碎屑（慢则厚重饱和，快则轻盈飞白）。 */
  function drawHandPath(ctx, pts, lw, prof, color, pace, seed) {
    if (!pts || pts.length < 2) return
    var samples = []
    for (var i = 0; i < pts.length - 1; i++) {
      var p0 = pts[Math.max(0, i - 1)]
      var p1 = pts[i]
      var p2 = pts[i + 1]
      var p3 = pts[Math.min(pts.length - 1, i + 2)]
      var seg = Math.hypot(p2.x - p1.x, p2.y - p1.y)
      var steps = Math.max(2, Math.min(14, Math.round(seg / Math.max(2, lw))))
      var part = catmullRomPoints(p0, p1, p2, p3, steps)
      for (var k = (i === 0 ? 0 : 1); k < part.length; k++) samples.push(part[k])
    }
    if (samples.length < 2) return
    var heavy = 1 - clamp01(pace)
    ctx.save()
    ctx.strokeStyle = color
    ctx.fillStyle = color
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.globalAlpha = prof.base * (0.55 + 0.45 * heavy)
    ctx.lineWidth = lw * (1.05 + 0.5 * heavy)
    if (pace > 0.55) ctx.setLineDash([lw * 2.2, lw * 0.9])
    strokePolyline(ctx, samples, 0, 0)
    ctx.setLineDash([])
    for (var layer = 1; layer < prof.layers; layer++) {
      var off = lw * (0.42 * layer) / Math.max(1, prof.layers - 1)
      ctx.globalAlpha = prof.base * (0.3 + 0.25 * heavy) / layer
      ctx.lineWidth = Math.max(1, lw * (0.62 - 0.1 * layer))
      strokePolyline(ctx, samples, off * (layer % 2 ? 1 : -1), (seed || 0) + layer * 31)
    }
    var grains = Math.min(260, Math.round(samples.length * (0.5 + prof.grain)))
    for (var g = 0; g < grains; g++) {
      var sp = samples[hashStr('g' + seed + ':' + g) % samples.length]
      var jx = ((hashStr('jx' + seed + g) % 1000) / 1000 - 0.5) * lw * 2.2
      var jy = ((hashStr('jy' + seed + g) % 1000) / 1000 - 0.5) * lw * 2.2
      ctx.globalAlpha = (0.16 + 0.3 * heavy) * (0.6 + 0.4 * ((hashStr('ga' + g) % 100) / 100))
      ctx.fillRect(sp.x + jx, sp.y + jy, Math.max(1, lw * 0.28), Math.max(1, lw * 0.2))
    }
    ctx.restore()
  }

  /** 长距离跨屏跳跃：轻盈抬笔虚线 / 浅铅笔掠痕（彻底消除横穿屏幕的激光折线）。 */
  function drawLiftOff(ctx, a, b, lw, prof, color, seed) {
    if (!a || !b) return
    var dx = b.x - a.x
    var dy = b.y - a.y
    var len = Math.hypot(dx, dy)
    if (len < 1) return
    var bow = Math.min(48, len * 0.12)
    var mx = (a.x + b.x) / 2 + (-dy / len) * bow
    var my = (a.y + b.y) / 2 + (dx / len) * bow
    ctx.save()
    ctx.strokeStyle = color
    ctx.lineCap = 'round'
    ctx.globalAlpha = liftOffAlpha(seed)
    ctx.lineWidth = Math.max(1, lw * 0.55)
    ctx.setLineDash((prof && prof.dash) || [4, 6])
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.quadraticCurveTo(mx, my, b.x, b.y)
    ctx.stroke()
    ctx.setLineDash([])
    ctx.restore()
  }

  /** 点击戳印：不规则有机水彩晕染斑点（多层偏心柔和椭圆 + 轻微颜料边缘），同点反复戳自然叠深。 */
  function drawBlot(ctx, x, y, lw, color, prof, seed) {
    ctx.save()
    ctx.fillStyle = color
    ctx.strokeStyle = color
    var r = lw * 2.6 * ((prof && prof.blot) || 1)
    for (var layer = 0; layer < 4; layer++) {
      var k = hashStr('blot' + seed + ':' + layer)
      var ex = ((k % 1000) / 1000 - 0.5) * r * 0.9
      var ey = (((k >>> 10) % 1000) / 1000 - 0.5) * r * 0.9
      var rx = r * (0.55 + (((k >>> 3) % 100) / 100) * 0.6)
      var ry = r * (0.45 + (((k >>> 7) % 100) / 100) * 0.6)
      ctx.globalAlpha = 0.16 + layer * 0.05
      ctx.beginPath()
      ctx.ellipse(x + ex, y + ey, rx, ry, (k % 628) / 100, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.globalAlpha = 0.22
    ctx.lineWidth = Math.max(1, lw * 0.35)
    ctx.beginPath()
    ctx.ellipse(x, y, r * 0.92, r * 0.78, (hashStr('edge' + seed) % 628) / 100, 0, Math.PI * 2)
    ctx.stroke()
    ctx.restore()
  }

  function drawStrokes(ctx, w, h, strokes, theme, opts) {
    var o = opts || {}
    var list = Array.isArray(strokes) ? strokes : []
    var count = o.count == null ? list.length : Math.max(0, Math.min(list.length, o.count))
    var lw = o.lineWidth || Math.max(2, Math.round(Math.min(w, h) / 70))
    var unit = Math.max(1, Math.min(w, h))
    var prof = brushProfile(theme)
    ctx.save()
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    var prev = null
    var path = []
    function flush() {
      if (o.trail !== false && path.length >= 2) {
        var len = 0
        for (var q = 1; q < path.length; q++) len += Math.hypot(path[q].x - path[q - 1].x, path[q].y - path[q - 1].y)
        drawHandPath(ctx, path, lw, prof, path[path.length - 1].color, paceOf(len / path.length / unit), path[0].seq)
      }
      path = []
    }
    for (var i = 0; i < count; i++) {
      var s = list[i] || {}
      if (s.layerBreak) { flush(); prev = null }
      if (s.hasCoord === false || s.nx === null || s.ny === null || s.nx === undefined || s.ny === undefined) continue
      var color = s.isError ? '#ff4d4f' : (o.color || strokeColor(theme, i + (s.layerIndex || o.layerIndex || 0) * 2))
      var x = clamp01(s.nx) * w
      var y = clamp01(s.ny) * h
      var cur = { nx: clamp01(s.nx), ny: clamp01(s.ny), toNx: s.toNx, toNy: s.toNy, kind: s.kind }
      var cls = classifySegment(prev, cur)
      if (cls === 'stamp') {
        if (prev && o.trail !== false) {
          var dist = normDist(prev.nx, prev.ny, cur.nx, cur.ny)
          if (dist > LONG_JUMP) {
            flush()
            drawLiftOff(ctx, { x: clamp01(prev.nx) * w, y: clamp01(prev.ny) * h }, { x: x, y: y }, lw, prof, color, i)
          } else {
            if (path.length === 0) path.push({ x: clamp01(prev.nx) * w, y: clamp01(prev.ny) * h, color: color, seq: i })
            path.push({ x: x, y: y, color: color, seq: i })
            flush()
          }
        } else {
          flush()
        }
        drawBlot(ctx, x, y, lw, color, prof, i + (Number(s.seq) || 0))
        prev = cur
      } else if (cls === 'longjump') {
        flush()
        if (o.trail !== false && prev) {
          drawLiftOff(ctx, { x: clamp01(prev.nx) * w, y: clamp01(prev.ny) * h }, { x: x, y: y }, lw, prof, color, i)
        }
        path.push({ x: x, y: y, color: color, seq: i })
        prev = cur
      } else if (cls === 'drag') {
        flush()
        var endNx = cur.toNx != null ? clamp01(cur.toNx) : cur.nx
        var endNy = cur.toNy != null ? clamp01(cur.toNy) : cur.ny
        var tx = endNx * w
        var ty = endNy * h
        drawHandPath(ctx, [{ x: x, y: y, color: color, seq: i }, { x: tx, y: ty, color: color, seq: i }], lw * 2.1, prof, color, 0.3, i)
        prev = { nx: endNx, ny: endNy, toNx: null, toNy: null, kind: 'drag' }
      } else {
        if (path.length === 0 && prev) {
          path.push({ x: clamp01(prev.nx) * w, y: clamp01(prev.ny) * h, color: color, seq: i })
        }
        path.push({ x: x, y: y, color: color, seq: i })
        prev = cur
      }
      if (o.seq) {
        ctx.save()
        ctx.globalAlpha = 0.85
        ctx.fillStyle = theme.ink
        ctx.font = Math.max(9, Math.round(lw * 2.2)) + 'px sans-serif'
        ctx.fillText(String(s.seq == null ? i + 1 : s.seq), x + lw, y - lw)
        ctx.restore()
      }
    }
    flush()
    ctx.restore()
  }

  function drawHeat(ctx, w, h, strokes, theme) {
    var list = Array.isArray(strokes) ? strokes : []
    ctx.save()
    for (var i = 0; i < list.length; i++) {
      var s = list[i] || {}
      if (s.hasCoord === false || s.nx === null || s.ny === null || s.nx === undefined || s.ny === undefined) continue
      if (s.kind !== 'click' && !s.isError) continue
      var x = clamp01(s.nx) * w
      var y = clamp01(s.ny) * h
      var r = Math.max(8, Math.min(w, h) / 14)
      var grad = ctx.createRadialGradient(x, y, 1, x, y, r)
      grad.addColorStop(0, s.isError ? 'rgba(255,77,79,.34)' : 'rgba(255,180,0,.30)')
      grad.addColorStop(1, 'rgba(255,180,0,0)')
      ctx.fillStyle = grad
      ctx.beginPath()
      ctx.arc(x, y, r, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
  }

  /** 完整全身可动的大肥鱼小画家：躯干 + 条纹肚皮 + 摆尾 + 双胸鳍（一只握笔）+ 贝雷帽 + 喷水泡泡。 */
  function drawWhale(ctx, x, y, size, mood, t, theme) {
    var m = MOODS[mood] ? mood : 'swimming'
    var th = theme || THEMES.crayon
    var s = Math.max(0.25, (size || 120) / 160)
    var wag = Math.sin(t * 5) * (m === 'proud' ? 0.55 : 0.35)
    var bob = Math.sin(t * 2.4) * 3
    var squash = m === 'poking' ? 1 + Math.sin(t * 14) * 0.08 : 1
    ctx.save()
    ctx.translate(x, y + bob)
    ctx.scale(s * squash, s * (2 - squash))
    ctx.save()
    ctx.translate(-56, 8)
    ctx.rotate(wag)
    ctx.fillStyle = '#2f6fd6'
    ctx.beginPath()
    ctx.moveTo(0, -8)
    ctx.quadraticCurveTo(-30, -12, -54, -36)
    ctx.quadraticCurveTo(-40, -6, -58, 24)
    ctx.quadraticCurveTo(-28, 12, 0, 12)
    ctx.closePath()
    ctx.fill()
    ctx.restore()
    var grad = ctx.createLinearGradient(0, -60, 0, 60)
    grad.addColorStop(0, '#6db5ff')
    grad.addColorStop(1, '#1f56b8')
    ctx.fillStyle = grad
    ctx.beginPath()
    ctx.ellipse(0, 0, 72, 52, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#fff7e6'
    ctx.beginPath()
    ctx.ellipse(8, 16, 52, 30, 0, 0, Math.PI)
    ctx.fill()
    ctx.strokeStyle = 'rgba(31,86,184,.32)'
    ctx.lineWidth = 2
    for (var i = 0; i < 4; i++) {
      ctx.beginPath()
      ctx.moveTo(-24 + i * 16, 30)
      ctx.quadraticCurveTo(-18 + i * 16, 40, -10 + i * 16, 44)
      ctx.stroke()
    }
    ctx.fillStyle = '#2f6fd6'
    ctx.beginPath()
    ctx.ellipse(-22, 34, 16, 9, 0.5, 0, Math.PI * 2)
    ctx.fill()
    ctx.save()
    ctx.translate(34, 30)
    ctx.rotate(m === 'dragging' ? -0.9 : -0.45 + Math.sin(t * 4) * 0.12)
    ctx.fillStyle = '#2f6fd6'
    ctx.beginPath()
    ctx.ellipse(0, 0, 17, 9, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = th.accent
    ctx.fillRect(4, -34, 9, 30)
    ctx.fillStyle = '#ffe08a'
    ctx.beginPath()
    ctx.moveTo(4, -34)
    ctx.lineTo(13, -34)
    ctx.lineTo(8.5, -46)
    ctx.closePath()
    ctx.fill()
    ctx.restore()
    ctx.save()
    ctx.translate(-6, -48)
    ctx.rotate(-0.22)
    ctx.fillStyle = '#e5484d'
    ctx.beginPath()
    ctx.ellipse(0, 0, 34, 13, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#c62f35'
    ctx.fillRect(-22, 6, 44, 6)
    ctx.fillStyle = '#ffd166'
    ctx.beginPath()
    ctx.arc(0, -12, 4, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
    ctx.strokeStyle = '#12233f'
    ctx.fillStyle = '#12233f'
    ctx.lineWidth = 3
    if (m === 'bonked') {
      for (var e = 0; e < 2; e++) {
        var ex = 18 + e * 22
        ctx.beginPath()
        for (var a = 0; a < Math.PI * 4; a += 0.4) {
          var rr = 1 + a * 1.1
          var px = ex + Math.cos(a + t * 6) * rr
          var py = -12 + Math.sin(a + t * 6) * rr
          if (a === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py)
        }
        ctx.stroke()
      }
      ctx.fillStyle = '#ffe08a'
      ctx.fillRect(26, -44, 22, 9)
      ctx.strokeStyle = '#e5484d'
      ctx.lineWidth = 1.5
      ctx.strokeRect(26, -44, 22, 9)
    } else if (m === 'proud') {
      ctx.beginPath()
      ctx.arc(18, -12, 7, Math.PI, 0)
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(40, -12, 7, Math.PI, 0)
      ctx.stroke()
    } else {
      ctx.beginPath()
      ctx.arc(18, -12, 5, 0, Math.PI * 2)
      ctx.fill()
      ctx.beginPath()
      ctx.arc(40, -12, 5, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#fff'
      ctx.beginPath()
      ctx.arc(20, -14, 1.8, 0, Math.PI * 2)
      ctx.arc(42, -14, 1.8, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.strokeStyle = '#12233f'
    ctx.lineWidth = 2.5
    if (m === 'dragging' || m === 'bonked') {
      ctx.fillStyle = 'rgba(255,120,150,.55)'
      ctx.beginPath()
      ctx.arc(8, 6, 7, 0, Math.PI * 2)
      ctx.arc(50, 6, 7, 0, Math.PI * 2)
      ctx.fill()
      ctx.beginPath()
      ctx.arc(29, 8, 5, Math.PI, 0)
      ctx.stroke()
    } else {
      ctx.beginPath()
      ctx.arc(29, 4, 8, 0.15 * Math.PI, 0.85 * Math.PI)
      ctx.stroke()
    }
    ctx.globalAlpha = 1
    if (m === 'poking') {
      ctx.strokeStyle = th.accent
      ctx.lineWidth = 2
      for (var k = 0; k < 5; k++) {
        var ang = (k / 5) * Math.PI * 2 + t * 3
        ctx.beginPath()
        ctx.moveTo(48 + Math.cos(ang) * 10, 34 + Math.sin(ang) * 10)
        ctx.lineTo(48 + Math.cos(ang) * 18, 34 + Math.sin(ang) * 18)
        ctx.stroke()
      }
    } else if (m === 'scrolling') {
      ctx.strokeStyle = 'rgba(77,124,255,.55)'
      ctx.lineWidth = 2
      for (var r2 = 0; r2 < 2; r2++) {
        ctx.beginPath()
        ctx.ellipse(0, 54, 40 + r2 * 18 + ((t * 20) % 14), 8 + r2 * 3, 0, 0, Math.PI * 2)
        ctx.stroke()
      }
    } else if (m === 'typing') {
      ctx.fillStyle = th.accent
      ctx.font = '16px sans-serif'
      ctx.fillText('♪', 30 + Math.sin(t * 4) * 6, -66 - ((t * 18) % 20))
      ctx.fillText('♫', 48 + Math.cos(t * 3) * 6, -58 - ((t * 14) % 18))
    } else if (m === 'proud') {
      for (var c = 0; c < 10; c++) {
        ctx.fillStyle = th.palette[c % th.palette.length]
        var cx = -50 + c * 11
        var cy = -70 - ((t * 30 + c * 9) % 40)
        ctx.fillRect(cx, cy, 4, 6)
      }
    }
    ctx.restore()
  }

  // ===================== 皮肤立绘：有上限内存缓存 + 就绪回调 + 优雅矢量兜底 =====================
  var SPRITE_CACHE = new Map()
  var SPRITE_CACHE_MAX = 32
  function preloadSprite(url, onReady) {
    if (!url) return null
    if (SPRITE_CACHE.has(url)) {
      var existing = SPRITE_CACHE.get(url)
      if (typeof onReady === 'function' && !existing.ready && !existing.failed && Array.isArray(existing.listeners)) {
        if (existing.listeners.indexOf(onReady) < 0) existing.listeners.push(onReady)
      }
      return existing
    }
    if (SPRITE_CACHE.size >= SPRITE_CACHE_MAX) {
      var oldestKey = SPRITE_CACHE.keys().next().value
      if (oldestKey !== undefined) SPRITE_CACHE.delete(oldestKey)
    }
    var entry = { img: null, ready: false, failed: false, listeners: typeof onReady === 'function' ? [onReady] : [] }
    SPRITE_CACHE.set(url, entry)
    try {
      if (typeof Image !== 'function') { entry.failed = true; entry.listeners = []; return entry }
      var img = new Image()
      img.onload = function () {
        entry.img = img
        entry.ready = true
        var cbs = entry.listeners.splice(0)
        for (var i = 0; i < cbs.length; i++) { try { cbs[i](entry) } catch (_) {} }
      }
      img.onerror = function () { entry.failed = true; entry.listeners.length = 0 }
      img.src = url
      entry.img = img
    } catch (_) { entry.failed = true; entry.listeners = [] }
    return entry
  }
  /** 取指定槽位的立绘地址（URL）。 */
  function spriteFor(skin, slot) {
    if (!skin || !skin.sprites) return ''
    return skin.sprites[slot] || skin.sprites.happy || ''
  }
  /** 取已加载完成的立绘图片对象；未就绪返回 null（由 drawSprite 回退矢量小画家）。 */
  function spriteImageFor(skin, slot, onReady) {
    var url = spriteFor(skin, slot)
    if (!url) return null
    var e = preloadSprite(url, onReady)
    return e && e.ready && e.img ? e.img : null
  }
  /** 画立绘：图片已就绪则贴图，否则无缝回退矢量小画家（加载前不闪屏）。 */
  function drawSprite(ctx, x, y, size, slot, t, theme, skin, onReady) {
    var mo = spriteMotion(slot, t)
    var img = spriteImageFor(skin, slot, onReady)
    ctx.save()
    ctx.translate(x + mo.shake, y + mo.bob)
    ctx.rotate(mo.tilt)
    ctx.scale(mo.sx, mo.sy)
    if (img) {
      var iw = img.naturalWidth || img.width || 1
      var ih = img.naturalHeight || img.height || 1
      var k = (size || 120) / Math.max(iw, ih)
      try { ctx.drawImage(img, -iw * k / 2, -ih * k / 2, iw * k, ih * k) } catch (_) { drawWhale(ctx, 0, 0, size, SLOT_MOOD[slot] || 'swimming', t, theme) }
    } else {
      drawWhale(ctx, 0, 0, size, SLOT_MOOD[slot] || 'swimming', t, theme)
    }
    ctx.restore()
  }

  function drawThumb(canvas, strokes, themeId, seed, skin, onReady) {
    if (!canvas || typeof canvas.getContext !== 'function') return
    var dpr = typeof window !== 'undefined' && window.devicePixelRatio ? Math.min(2, window.devicePixelRatio) : 1
    var w = 320
    var h = 200
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
    }
    var ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.save()
    ctx.scale(dpr, dpr)
    var theme = themeOf(themeId)
    drawPaper(ctx, w, h, theme, false)
    drawStrokes(ctx, w, h, strokes, theme, { lineWidth: 2.4 })
    drawSprite(ctx, w * 0.16, h * 0.74, 72, spriteSlotForMood(seed), 1.3, theme, skin || null, onReady)
    ctx.restore()
  }

  function drawStage(canvas, model) {
    if (!canvas || typeof canvas.getContext !== 'function') return
    var dpr = typeof window !== 'undefined' && window.devicePixelRatio ? Math.min(2, window.devicePixelRatio) : 1
    var w = 960
    var h = 600
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
    }
    var ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.save()
    ctx.scale(dpr, dpr)
    var m = model || {}
    var theme = themeOf(m.themeId)
    var strokes = Array.isArray(m.strokes) ? m.strokes : []
    var count = Math.max(0, Math.min(strokes.length, Math.ceil((m.progress == null ? 1 : clamp01(m.progress)) * strokes.length)))
    drawPaper(ctx, w, h, theme, !!m.dark)
    if (m.heat) drawHeat(ctx, w, h, strokes.slice(0, count), theme)
    drawStrokes(ctx, w, h, strokes, theme, { count: count, trail: m.trail, seq: m.seq })
    if (m.whale) {
      var cur = count > 0 ? strokes[count - 1] : null
      var anchor = null
      for (var k = count - 1; k >= 0; k--) {
        if (strokes[k] && strokes[k].hasCoord !== false && strokes[k].nx != null && strokes[k].ny != null) {
          anchor = strokes[k]
          break
        }
      }
      var wx = anchor ? clamp01(anchor.nx) * w : w * 0.5
      var wy = anchor ? clamp01(anchor.ny) * h : h * 0.5
      var whaleMood = m.progress >= 1 && count === strokes.length && count > 0 ? 'proud' : moodForEvent(cur)
      drawSprite(ctx, Math.min(w - 76, Math.max(76, wx)), Math.min(h - 64, Math.max(64, wy)), Math.min(150, h * 0.36), spriteSlotForMood(whaleMood), m.t || 0, theme, m.skin || null)
    }
    ctx.restore()
  }

  /** CJK 友好的自动换行绘制辅助，支持显式换行符，溢出加省略号防裁切。 */
  function fillWrappedText(ctx, text, x, y, maxWidth, lineHeight, maxLines) {
    var paragraphs = String(text || '').replace(/\r\n/g, '\n').split('\n')
    var lines = []
    var overflow = false
    for (var p = 0; p < paragraphs.length && lines.length < maxLines; p++) {
      var str = paragraphs[p]
      var cur = ''
      for (var i = 0; i < str.length; i++) {
        var ch = str.charAt(i)
        if (ctx.measureText(cur + ch).width > maxWidth && cur.length > 0) {
          lines.push(cur)
          cur = ch
          if (lines.length >= maxLines) { overflow = true; break }
        } else {
          cur += ch
        }
      }
      if (lines.length >= maxLines) {
        if (p < paragraphs.length - 1 || cur.length > 0) overflow = true
        break
      }
      lines.push(cur)
      if (lines.length >= maxLines && p < paragraphs.length - 1) overflow = true
    }
    if (overflow && lines.length === maxLines) {
      var last = lines[maxLines - 1]
      lines[maxLines - 1] = last.slice(0, Math.max(1, last.length - 1)) + '…'
    }
    for (var j = 0; j < lines.length; j++) ctx.fillText(lines[j], x, y + j * lineHeight)
    return lines.length
  }

  /** 预判自动换行后的实际行数（与 fillWrappedText 同算法），用于动态排版。 */
  function countWrappedLines(ctx, text, maxWidth, maxLines) {
    var paragraphs = String(text || '').replace(/\r\n/g, '\n').split('\n')
    var lines = 0
    for (var p = 0; p < paragraphs.length && lines < maxLines; p++) {
      var str = paragraphs[p]
      var cur = ''
      for (var i = 0; i < str.length; i++) {
        var ch = str.charAt(i)
        if (ctx.measureText(cur + ch).width > maxWidth && cur.length > 0) {
          lines += 1
          cur = ch
          if (lines >= maxLines) break
        } else {
          cur += ch
        }
      }
      if (lines >= maxLines) break
      lines += 1
    }
    return Math.max(1, Math.min(maxLines, lines))
  }

  /** 纯前端离屏 Canvas 导出「美术馆藏品战报卡」高清 PNG。 */
  function drawBattleCard(canvas, painting, themeId, strokes, extra) {
    if (!canvas || typeof canvas.getContext !== 'function') return ''
    var ctx = canvas.getContext('2d')
    if (!ctx) return ''
    var W = canvas.width
    var H = canvas.height
    var theme = themeOf(themeId)
    var model = battleCardModel(painting, extra && extra.critique)
    function fillRoundRect(x, y, w, h, r) {
      var rad = Math.max(0, Math.min(r, w / 2, h / 2))
      ctx.beginPath()
      ctx.moveTo(x + rad, y)
      ctx.lineTo(x + w - rad, y)
      ctx.quadraticCurveTo(x + w, y, x + w, y + rad)
      ctx.lineTo(x + w, y + h - rad)
      ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h)
      ctx.lineTo(x + rad, y + h)
      ctx.quadraticCurveTo(x, y + h, x, y + h - rad)
      ctx.lineTo(x, y + rad)
      ctx.quadraticCurveTo(x, y, x + rad, y)
      ctx.closePath()
      ctx.fill()
    }
    ctx.fillStyle = '#f6f1e6'
    ctx.fillRect(0, 0, W, H)
    ctx.strokeStyle = '#3b2c1a'
    ctx.lineWidth = Math.round(W / 110)
    ctx.strokeRect(W * 0.04, W * 0.04, W * 0.92, H - W * 0.08)
    ctx.strokeStyle = 'rgba(166,138,88,.55)'
    ctx.lineWidth = Math.max(1, Math.round(W / 420))
    ctx.strokeRect(W * 0.052, W * 0.052, W * 0.896, H - W * 0.104)
    ctx.fillStyle = '#3b2c1a'
    ctx.font = 'bold ' + Math.round(W / 24) + 'px sans-serif'
    ctx.fillText('肥鱼美术馆 · 藏品战报卡', W * 0.08, H * 0.082)
    ctx.font = Math.round(W / 40) + 'px sans-serif'
    ctx.fillStyle = '#7a6a52'
    ctx.fillText(model.no + ' · ' + model.subtitle, W * 0.08, H * 0.112)
    var ax = W * 0.08
    var ay = H * 0.128
    var aw = W * 0.84
    var ah = H * 0.390
    ctx.fillStyle = 'rgba(59,44,26,.10)'
    fillRoundRect(ax + W / 90, ay + W / 70, aw, ah, Math.round(W / 60))
    ctx.save()
    ctx.translate(ax, ay)
    drawPaper(ctx, aw, ah, theme, false)
    drawStrokes(ctx, aw, ah, strokes, theme, { lineWidth: Math.max(3, Math.round(aw / 120)) })
    drawSprite(ctx, aw * 0.16, ah * 0.74, aw * 0.25, 'proud', 1.6, theme, extra && extra.skin, extra && extra.onReady)
    ctx.restore()
    ctx.strokeStyle = 'rgba(59,44,26,.75)'
    ctx.lineWidth = Math.round(W / 240)
    ctx.strokeRect(ax, ay, aw, ah)
    ctx.fillStyle = '#3b2c1a'
    ctx.font = 'bold ' + Math.round(W / 26) + 'px sans-serif'
    var titleY = H * 0.560
    var titleLineH = Math.round(W / 22)
    var titleLines = fillWrappedText(ctx, model.title, W * 0.08, titleY, W * 0.84, titleLineH, 2)
    var titleBottom = titleY + (titleLines - 1) * titleLineH + Math.round(W / 40)
    var boxPad = 16
    var labelH = model.aiPersonaLabel ? Math.round(W / 30) : 0
    var critLineH = Math.round(W / 28)
    var critMax = model.aiPersonaLabel ? 2 : 3
    ctx.font = Math.round(W / 40) + 'px sans-serif'
    var critLines = countWrappedLines(ctx, model.critique, W * 0.78, critMax)
    var boxH = boxPad * 2 + labelH + critLines * critLineH
    var critY = titleBottom + 14
    ctx.fillStyle = 'rgba(53,75,146,.07)'
    fillRoundRect(W * 0.08, critY, W * 0.84, boxH, Math.round(W / 60))
    ctx.fillStyle = '#354b92'
    fillRoundRect(W * 0.08, critY, Math.round(W / 150), boxH, Math.round(W / 300))
    var innerY = critY + boxPad + (model.aiPersonaLabel ? Math.round(W / 46) : Math.round(W / 40))
    if (model.aiPersonaLabel) {
      ctx.fillStyle = '#354b92'
      ctx.font = Math.round(W / 46) + 'px sans-serif'
      ctx.fillText('🤖 AI 锐评 · ' + model.aiPersonaLabel + (model.aiRank ? ' · 摸鱼评级：' + model.aiRank : ''), W * 0.11, innerY)
      innerY += labelH
    }
    ctx.font = Math.round(W / 40) + 'px sans-serif'
    ctx.fillStyle = '#5d5140'
    fillWrappedText(ctx, model.critique, W * 0.11, innerY, W * 0.78, critLineH, critMax)
    var trackH = 11
    var badgeTop = H * 0.858
    var statsTop = Math.max(H * 0.735, critY + boxH + 26)
    var statStep = H * 0.049
    var needStep = (badgeTop - 18 - (10 + trackH) - statsTop) / Math.max(1, model.stats.length - 1)
    if (needStep < statStep) statStep = Math.max(H * 0.040, needStep)
    for (var i = 0; i < model.stats.length; i++) {
      var st = model.stats[i]
      var by = statsTop + i * statStep
      ctx.fillStyle = '#3b2c1a'
      ctx.font = Math.round(W / 40) + 'px sans-serif'
      ctx.textAlign = 'left'
      ctx.fillText(st.label, W * 0.08, by)
      ctx.textAlign = 'right'
      ctx.fillText(st.value, W * 0.92, by)
      ctx.textAlign = 'left'
      var trackY = by + 10
      ctx.fillStyle = 'rgba(59,44,26,.13)'
      fillRoundRect(W * 0.08, trackY, W * 0.84, trackH, trackH / 2)
      ctx.fillStyle = theme.accent
      fillRoundRect(W * 0.08, trackY, Math.max(trackH, W * 0.84 * clamp01(st.pct)), trackH, trackH / 2)
    }
    var bx = W * 0.08
    var maxBadgeX = W * 0.70
    var badgeY = Math.max(badgeTop, statsTop + (model.stats.length - 1) * statStep + 10 + trackH + 18)
    var badgeH = Math.round(W / 24)
    ctx.font = Math.round(W / 42) + 'px sans-serif'
    for (var j = 0; j < model.badges.length; j++) {
      var badge = model.badges[j]
      if (!badge || !badge.label) continue
      var label = '🏅 ' + String(badge.label)
      var bw = ctx.measureText(label).width + W / 30
      if (bx + bw > maxBadgeX) break
      ctx.fillStyle = 'rgba(53,75,146,.12)'
      fillRoundRect(bx, badgeY, bw, badgeH, badgeH / 2)
      ctx.fillStyle = '#354b92'
      ctx.fillText(label, bx + W / 60, badgeY + badgeH * 0.72)
      bx += bw + W / 70
    }
    ctx.save()
    ctx.translate(W * 0.835, H * 0.877)
    ctx.rotate(-3 * Math.PI / 180)
    var sealW = W * 0.165
    var sealH = W * 0.048
    ctx.fillStyle = '#c2371f'
    fillRoundRect(-sealW / 2, -sealH / 2, sealW, sealH, Math.round(W / 70))
    ctx.strokeStyle = 'rgba(255,255,255,.85)'
    ctx.lineWidth = Math.max(1, Math.round(W / 300))
    ctx.strokeRect(-sealW / 2 + W / 110, -sealH / 2 + W / 110, sealW - W / 55, sealH - W / 55)
    ctx.fillStyle = '#fff'
    ctx.font = 'bold ' + Math.round(W / 38) + 'px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(model.seal, 0, 0)
    ctx.restore()
    ctx.textAlign = 'left'
    ctx.textBaseline = 'alphabetic'
    ctx.strokeStyle = 'rgba(166,138,88,.45)'
    ctx.lineWidth = Math.max(1, Math.round(W / 540))
    ctx.beginPath()
    ctx.moveTo(W * 0.08, H * 0.906)
    ctx.lineTo(W * 0.92, H * 0.906)
    ctx.stroke()
    ctx.textAlign = 'left'
    ctx.textBaseline = 'alphabetic'
    ctx.fillStyle = '#7a6a52'
    ctx.font = Math.round(W / 46) + 'px sans-serif'
    fillWrappedText(ctx, model.signature, W * 0.08, H * 0.922, W * 0.84, Math.round(W / 40), 1)
    ctx.fillStyle = '#9a8a70'
    ctx.font = Math.round(W / 52) + 'px sans-serif'
    fillWrappedText(ctx, model.footer, W * 0.08, H * 0.946, W * 0.84, Math.round(W / 44), 1)
    try { return canvas.toDataURL('image/png') } catch (_) { return '' }
  }

  // ===================== React 视图（纯 createElement） =====================
  function createViews(React) {
    var h = React.createElement
    var useState = React.useState
    var useEffect = React.useEffect
    var useRef = React.useRef
    var useMemo = React.useMemo

    function ThumbCanvas(props) {
      var ref = useRef(null)
      useEffect(function () {
        var alive = true
        function paint() {
          if (!alive) return
          drawThumb(ref.current, props.strokes, props.themeId, props.mood, props.skin, paint)
        }
        paint()
        return function () { alive = false }
      }, [props.strokes, props.themeId, props.mood, props.skin])
      return h('canvas', { ref: ref, className: 'wd-thumb-canvas', width: 320, height: 200, 'aria-hidden': 'true' })
    }

    function StageCanvas(props) {
      var ref = useRef(null)
      var bgRef = useRef(null)
      var propsRef = useRef(props)
      propsRef.current = props
      var tick = useRef(0)
      useEffect(function () {
        var bg = bgRef.current
        if (!bg && typeof document !== 'undefined' && typeof document.createElement === 'function') {
          bg = document.createElement('canvas')
          bgRef.current = bg
        }
        if (bg) {
          drawStage(bg, {
            strokes: props.strokes, themeId: props.themeId, progress: props.progress, heat: props.heat,
            trail: props.trail, seq: props.seq, whale: false, t: 0, dark: props.dark, skin: null
          })
        }
      }, [props.strokes, props.themeId, props.progress, props.heat, props.trail, props.seq, props.dark])
      useEffect(function () {
        var raf = 0
        var alive = true
        function loop() {
          if (!alive) return
          tick.current = tick.current + 1 / 60
          var p = propsRef.current || {}
          var canvas = ref.current
          var bg = bgRef.current
          if (canvas && bg && typeof canvas.getContext === 'function') {
            var dpr = typeof window !== 'undefined' && window.devicePixelRatio ? Math.min(2, window.devicePixelRatio) : 1
            var w = 960
            var h = 600
            if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
              canvas.width = Math.round(w * dpr)
              canvas.height = Math.round(h * dpr)
            }
            var ctx = canvas.getContext('2d')
            if (ctx) {
              ctx.save()
              ctx.setTransform(1, 0, 0, 1, 0, 0)
              ctx.drawImage(bg, 0, 0)
              ctx.scale(dpr, dpr)
              if (p.whale) {
                var strokes = Array.isArray(p.strokes) ? p.strokes : []
                var count = Math.max(0, Math.min(strokes.length, Math.ceil((p.progress == null ? 1 : clamp01(p.progress)) * strokes.length)))
                var cur = count > 0 ? strokes[count - 1] : null
                var anchor = null
                for (var k = count - 1; k >= 0; k--) {
                  if (strokes[k] && strokes[k].hasCoord !== false && strokes[k].nx != null && strokes[k].ny != null) {
                    anchor = strokes[k]
                    break
                  }
                }
                var wx = anchor ? clamp01(anchor.nx) * w : w * 0.5
                var wy = anchor ? clamp01(anchor.ny) * h : h * 0.5
                var whaleMood = p.progress >= 1 && count === strokes.length && count > 0 ? 'proud' : moodForEvent(cur)
                drawSprite(ctx, Math.min(w - 76, Math.max(76, wx)), Math.min(h - 64, Math.max(64, wy)), Math.min(150, h * 0.36), spriteSlotForMood(whaleMood), tick.current, themeOf(p.themeId), p.skin || null)
              }
              ctx.restore()
            }
          } else {
            drawStage(canvas, {
              strokes: p.strokes, themeId: p.themeId, progress: p.progress, heat: p.heat,
              trail: p.trail, seq: p.seq, whale: p.whale, t: tick.current, dark: p.dark, skin: p.skin
            })
          }
          raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(loop) : 0
        }
        loop()
        return function () { alive = false; if (raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf) }
      }, [])
      return h('canvas', { ref: ref, className: 'wd-stage-canvas', width: 960, height: 600 })
    }

    function BattleCardCanvas(props) {
      var ref = useRef(null)
      var [url, setUrl] = useState('')
      useEffect(function () {
        var alive = true
        function paint() {
          if (!alive) return
          var data = drawBattleCard(ref.current, props.painting, props.themeId, props.strokes, { critique: props.ai || null, skin: props.skin || null, onReady: paint })
          setUrl(data || '')
        }
        paint()
        return function () { alive = false }
      }, [props.painting, props.themeId, props.strokes, props.ai, props.skin])
      return h('div', null,
        h('canvas', { ref: ref, width: 1080, height: 1350, className: 'wd-card-canvas' }),
        h('div', { className: 'wd-row', style: { marginTop: '10px' } },
          h('a', { className: 'wd-btn wd-primary', href: url || '#', download: 'whale-doodle-card.png' }, '下载 PNG 战报卡'),
          h('button', { className: 'wd-btn wd-ghost', onClick: props.onClose }, '关闭')))
    }

    function ThemeBar(props) {
      return h('div', { className: 'wd-toolgroup' },
        h('span', { className: 'wd-toolgroup-label' }, '画纸与笔触'),
        h('div', { className: 'wd-row' },
          THEME_ORDER.map(function (id) {
            return h('button', {
              key: id, className: 'wd-pill', 'aria-pressed': props.themeId === id ? 'true' : 'false',
              onClick: function () { props.onTheme(id) }
            },
              h('span', { className: 'wd-swatch', style: { background: THEMES[id].paper, borderColor: THEMES[id].accent } }),
              THEMES[id].label)
          })))
    }

    /** 换装栏：内置 / 本机社区皮肤下拉 + 本地自选上传（仅存浏览器本地存储，绝不上传服务器）。 */
    function SkinBar(props) {
      var skins = Array.isArray(props.skins) ? props.skins : []
      var fileRef = useRef(null)
      var current = null
      for (var si = 0; si < skins.length; si++) { if (skins[si] && String(skins[si].id) === String(props.skinId)) current = skins[si] }
      if (!current && props.custom && String(props.skinId) === 'custom-local') current = { id: 'custom-local', dataUrl: props.custom.dataUrl }
      var avatar = ''
      try {
        if (current) avatar = spriteFor(current, 'happy') || spriteFor(current, 'proud') || String(current.dataUrl || '') || ''
      } catch (_) { avatar = '' }
      var [avatarFailed, setAvatarFailed] = useState(false)
      useEffect(function () { setAvatarFailed(false) }, [avatar])
      return h('div', { className: 'wd-card wd-skinbar' },
        h('div', { className: 'wd-row' },
          h('span', { className: 'wd-panel-title' }, '🎀 换装栏'),
          avatar && !avatarFailed ? h('img', {
            key: avatar, className: 'wd-skin-avatar', src: avatar, alt: '当前皮肤', width: 36, height: 36,
            onError: function () { setAvatarFailed(true) }
          }) : null,
          h('select', {
            className: 'wd-select', value: props.skinId || DEFAULT_SKIN_ID,
            onChange: function (e) { if (props.onSkin) props.onSkin(e.target.value) }
          },
            skins.map(function (s) {
              return h('option', { key: s.id, value: s.id }, (s.source === 'community' ? '社区 · ' : '内置 · ') + String(s.name || s.id))
            }),
            props.custom ? h('option', { key: 'custom-local', value: 'custom-local' }, '本地上传 · ' + String(props.custom.name || '本地表情包')) : null),
          h('button', { className: 'wd-btn', onClick: function () { if (fileRef.current && fileRef.current.click) fileRef.current.click() } }, '📤 上传本地表情包'),
          h('button', { className: 'wd-btn', onClick: props.onReset }, '↺ 恢复默认'),
          h('input', {
            ref: fileRef, type: 'file', accept: 'image/png,image/webp,image/gif', style: { display: 'none' },
            onChange: function (e) { if (props.onUpload) props.onUpload(e) }
          })),
        h('div', { className: 'wd-dim', style: { marginTop: '6px' } }, '本地上传图片仅在浏览器内缩放至 ≤256px 存入本地存储（wd_skin_v2），绝不上传服务器。'))
    }

    /** AI 看图锐评卡片：5 人设胶囊 + 可选指导 + 手动触发按钮（绝不自动触发）。 */
    function CritiquePanel(props) {
      var entry = props.entry || null
      return h('div', { className: 'wd-card wd-critique' },
        h('div', { className: 'wd-row' },
          h('span', { className: 'wd-panel-title' }, '🤖 AI 看图锐评'),
          h('div', { className: 'wd-seg' }, PERSONA_ORDER.map(function (id) {
            return h('button', {
              key: id, className: 'wd-pill', 'aria-pressed': props.persona === id ? 'true' : 'false',
              onClick: function () { if (props.onPersona) props.onPersona(id) }
            }, PERSONAS[id].emoji + ' ' + PERSONAS[id].label)
          }))),
        h('div', { className: 'wd-row', style: { marginTop: '8px' } },
          h('input', {
            className: 'wd-bar wd-input', type: 'text', maxLength: 120, value: props.instruction || '',
            placeholder: '可选：加一句锐评要求，例如“用鲁迅口吻点评”',
            onChange: function (e) { if (props.onInstruction) props.onInstruction(e.target.value) }
          }),
          h('button', { className: 'wd-btn wd-primary', disabled: !!props.busy, onClick: props.onRun },
            props.busy ? '本地模型看图中…' : '✨ 让本地模型看图锐评')),
        h('div', { className: 'wd-dim', style: { marginTop: '6px' } }, '只有你点按钮才会请求本机已选模型；只上传当前涂鸦画布图，绝不读取桌面截图。'),
        props.error ? h('div', { className: 'wd-critique-error' }, props.error) : null,
        entry ? h('div', { className: 'wd-critique-body' },
          h('div', { className: 'wd-tags' },
            h('span', { className: 'wd-chip' }, personaOf(entry.persona).emoji + ' ' + String(entry.personaLabel || personaOf(entry.persona).label)),
            entry.slackingRank ? h('span', { className: 'wd-chip wd-chip-rank' }, '🐟 摸鱼评级：' + entry.slackingRank) : null,
            h('span', { className: 'wd-chip' }, critiqueModeLabel(entry.mode))),
          h('div', { className: 'wd-critique-text' }, String(entry.text || ''))) : null)
    }

    /** 锐评状态：按 paintingId:persona 缓存，切换回看 / 刷新不重复消耗 token。 */
    function useCritique(painting, strokes, themeId) {
      var id = String((painting && painting.id) || 'unknown')
      var [persona, setPersona] = useState('slacker')
      var [instruction, setInstruction] = useState('')
      var [busy, setBusy] = useState(false)
      var [error, setError] = useState('')
      var [cache, setCache] = useState(function () { return loadCritiqueCache() })
      var aliveRef = useRef(true)
      useEffect(function () {
        aliveRef.current = true
        return function () { aliveRef.current = false }
      }, [])
      var key = critiqueKey(id, persona)
      var entry = cache[key] || null
      function run() {
        if (busy) return
        setBusy(true)
        setError('')
        var body = { paintingId: id, persona: personaOf(persona).id }
        var ins = String(instruction || '').trim().slice(0, 120)
        if (ins) body.customInstruction = ins
        var img = exportDoodleDataUrl(strokes, themeId)
        if (img) body.imageDataUrl = img
        if (id === 'mosaic' || id.indexOf('demo-') === 0) {
          body.summary = {
            stats: (painting && painting.stats) || {},
            geometry: (painting && painting.geometry) || {},
            durationMs: Number(painting && painting.durationMs) || 0,
            engineLabel: String((painting && painting.engineLabel) || (id === 'mosaic' ? '合体大作' : '桌面 CUA'))
          }
        }
        postCritique(body).then(function (data) {
          if (!aliveRef.current) return
          var record = {
            text: String(data.text || ''),
            persona: personaOf(data.persona || persona).id,
            personaLabel: String(data.personaLabel || personaOf(persona).label),
            mode: data.usedVision ? 'vision' : (data.mode === 'preview-mock' ? 'preview-mock' : 'text'),
            slackingRank: data.slackingRank ? String(data.slackingRank) : '',
            slackingScore: Number.isFinite(Number(data.slackingScore)) ? Number(data.slackingScore) : null,
            savedAt: Date.now()
          }
          setCache(function (prev) {
            var next = Object.assign({}, prev)
            next[key] = record
            saveCritiqueCache(next)
            return next
          })
        }).catch(function (e) {
          if (!aliveRef.current) return
          setError('锐评失败：' + String((e && e.message) || e))
        }).then(function () { if (aliveRef.current) setBusy(false) })
      }
      return {
        persona: persona, onPersona: setPersona, instruction: instruction, onInstruction: setInstruction,
        busy: busy, error: error, entry: entry, onRun: run
      }
    }

    /** 画廊视图（纯渲染，可在 Node 下断言）。 */
    function renderGallery(props) {
      var gallery = props.gallery || {}
      var paintings = Array.isArray(gallery.paintings) ? gallery.paintings : []
      var empty = emptyStateModel(props.reason)
      var totalDistance = 0
      var totalClicks = 0
      for (var ti = 0; ti < paintings.length; ti++) {
        totalDistance += Number((paintings[ti].stats || {}).distancePx) || 0
        totalClicks += Number((paintings[ti].stats || {}).clicks) || 0
      }
      return h('div', { className: 'wd-grid' },
        h('div', { className: 'wd-card wd-mosaic', key: 'mosaic' },
          h('div', { style: { flex: '1 1 220px' } },
            h('span', { className: 'wd-mosaic-badge' }, '馆藏特展'),
            h('div', { style: { fontWeight: 700, fontSize: '15px', marginTop: '6px' } }, '✨ 合体大作'),
            h('div', { className: 'wd-dim' }, '把最近所有涂鸦叠在一张大画纸上，史诗级抽象画。'),
            h('div', { className: 'wd-mosaic-stats' },
              h('span', { className: 'wd-kpi' }, '画作 ', h('b', null, fmtInt(paintings.length)), ' 幅'),
              h('span', { className: 'wd-kpi' }, '总里程 ', h('b', null, fmtInt(totalDistance)), ' px'),
              h('span', { className: 'wd-kpi' }, '总戳屏 ', h('b', null, fmtInt(totalClicks)), ' 次'))),
          h('button', { className: 'wd-btn wd-primary', onClick: props.onMosaic }, '进画室看合体大作')),
        paintings.map(function (p) {
          var stats = p.stats || {}
          return h('div', { className: 'wd-card wd-painting-card', key: p.id },
            h('div', { className: 'wd-thumb-wrap' },
              h('span', { className: 'wd-tape' }),
              h('div', { className: 'wd-thumb', onClick: function () { if (props.onOpen) props.onOpen(p) } },
                h(ThumbCanvas, { strokes: normalizeStrokes(p.previewStrokes, 120), themeId: p.paletteHint === 'ocean' ? 'abyss' : (p.paletteHint === 'berry' ? 'sakura' : 'crayon'), mood: p.mood, skin: props.skin || null }),
                h('span', { className: 'wd-thumb-hint' }, '进入画室 ▶'))),
            h('div', { className: 'wd-title wd-card-title' }, String(p.title || '无题涂鸦')),
            h('div', { className: 'wd-tags' },
              h('span', { className: 'wd-chip' }, moodMeta(p.mood).emoji + ' ' + moodMeta(p.mood).label),
              h('span', { className: 'wd-chip' }, String(p.engineLabel || '未知引擎')),
              p.geometry && p.geometry.slackingRank ? h('span', { className: 'wd-chip wd-chip-rank' }, '🐟 ' + p.geometry.slackingRank) : null,
              p.geometry && p.geometry.patternLabel ? h('span', { className: 'wd-chip wd-geo' }, p.geometry.patternLabel) : null),
            h('div', { className: 'wd-metrics' }, '里程 ' + fmtInt(stats.distancePx) + ' px · 戳屏 ' + fmtInt(stats.clicks) + ' 次'),
            h('div', { className: 'wd-row wd-card-actions' },
              h('button', { className: 'wd-btn wd-primary', onClick: function () { props.onOpen(p) } }, '进画室回放'),
              h('button', { className: 'wd-btn wd-ghost', onClick: function () { props.onExport(p) } }, '战报卡')))
        }),
        paintings.length === 0 ? h('div', { className: 'wd-card wd-empty', key: 'empty' },
          h(BubbleAvatar, { url: spriteFor(props.skin, 'happy'), emoji: '🐳', size: 68, className: 'wd-empty-avatar' }),
          h('div', { style: { fontWeight: 700 } }, empty.title),
          h('div', { className: 'wd-dim' }, empty.hint),
          h('button', { className: 'wd-btn wd-primary', onClick: props.onDemo }, empty.cta)) : null)
    }

    /** 互动台词 / 品牌小头像：使用当前皮肤立绘，加载失败自动回退 emoji。 */
    function BubbleAvatar(props) {
      var [failed, setFailed] = useState(false)
      useEffect(function () { setFailed(false) }, [props.url])
      var sz = props.size || 38
      if (!props.url || failed) return h('span', { style: { fontSize: Math.round(sz * 0.72) + 'px', lineHeight: 1 } }, props.emoji || '🐳')
      return h('img', {
        key: props.url,
        className: props.className || 'wd-bubble-avatar',
        src: props.url,
        alt: props.alt || '',
        width: sz,
        height: sz,
        style: props.style || undefined,
        onError: function () { setFailed(true) }
      })
    }

    /** 画室回放视图（纯渲染）。 */
    function renderStudio(props) {
      var p = props.painting || {}
      var safeMood = resolveMoodKey(props.liveMood || p.mood)
      var lines = Array.isArray(p.whaleLines) && p.whaleLines.length ? p.whaleLines : MOODS[safeMood].lines
      var liveCaption = props.liveCaption ? ('当前笔触：' + props.liveCaption + ' · ') : ''
      var stageStrokes = (props.stage && props.stage.strokes) || []
      var totalSteps = stageStrokes.length
      var doneSteps = Math.round(clamp01(props.progress) * totalSteps)
      var barPct = Math.round(clamp01(props.progress) * 100)
      var bubbleSprite = spriteFor(props.skin || props.activeSkin || null, spriteSlotForMood(safeMood))
      var badgeText = totalSteps === 0 ? '暂无笔触' : (props.progress >= 1 ? '已画完 · ' + totalSteps + ' 步' : doneSteps + ' / ' + totalSteps + ' 步 · ' + Math.round(clamp01(props.progress) * 100) + '%')
      return h('div', { className: 'wd-card wd-studio' },
        h('div', { className: 'wd-row' },
          h('button', { className: 'wd-btn wd-ghost', onClick: props.onBack }, '← 回画展墙'),
          h('div', { className: 'wd-title', style: { marginTop: 0 } }, String(props.title || p.title || '无题涂鸦')),
          h('span', { className: 'wd-chip' }, String(p.engineLabel || '未知引擎')),
          p.durationMs ? h('span', { className: 'wd-chip' }, '⏱ ' + fmtDuration(p.durationMs)) : null,
          p.geometry && p.geometry.slackingRank ? h('span', { className: 'wd-chip wd-chip-rank' }, '🐟 ' + p.geometry.slackingRank) : null,
          props.onExportCard ? h('button', { className: 'wd-btn wd-primary', style: { marginLeft: 'auto' }, onClick: props.onExportCard }, '🖼️ 导出战报卡') : null),
        h('div', { className: 'wd-stage', style: { marginTop: '10px' } },
          h('span', { className: 'wd-stage-badge' }, badgeText),
          h(StageCanvas, props.stage || {})),
        h('div', { className: 'wd-dock' },
          h('button', { className: 'wd-btn wd-primary', onClick: props.onToggle }, props.playing ? '暂停' : '播放'),
          h('button', { className: 'wd-btn', onClick: props.onRestart }, '重画'),
          h('button', { className: 'wd-btn', onClick: props.onStep }, '单步'),
          h('div', { className: 'wd-seg' }, [0.5, 1, 2, 4].map(function (sp) {
            return h('button', { key: sp, className: 'wd-pill', 'aria-pressed': props.speed === sp ? 'true' : 'false', onClick: function () { props.onSpeed(sp) } }, sp + 'x')
          })),
          h('input', {
            className: 'wd-bar', type: 'range', min: 0, max: 1000, value: Math.round(clamp01(props.progress) * 1000),
            style: { background: 'linear-gradient(to right, var(--wd-accent-btn) 0%, var(--wd-accent-btn) ' + barPct + '%, var(--wd-track) ' + barPct + '%, var(--wd-track) 100%)' },
            onChange: function (e) { props.onSeek(Number(e.target.value) / 1000) }
          })),
        h('div', { className: 'wd-toolstrip' },
          h('div', { className: 'wd-toolgroup' },
            h('span', { className: 'wd-toolgroup-label' }, '图层开关'),
            h('div', { className: 'wd-row' },
              h('button', { className: 'wd-pill', 'aria-pressed': props.stage && props.stage.heat ? 'true' : 'false', onClick: props.onFlag.bind(null, 'heat') }, '热力晕染'),
              h('button', { className: 'wd-pill', 'aria-pressed': props.stage && props.stage.trail ? 'true' : 'false', onClick: props.onFlag.bind(null, 'trail') }, '轨迹连线'),
              h('button', { className: 'wd-pill', 'aria-pressed': props.stage && props.stage.seq ? 'true' : 'false', onClick: props.onFlag.bind(null, 'seq') }, '序号印章'),
              h('button', { className: 'wd-pill', 'aria-pressed': props.stage && props.stage.whale ? 'true' : 'false', onClick: props.onFlag.bind(null, 'whale') }, '肥鱼小画家'))),
          h(ThemeBar, { themeId: props.themeId, onTheme: props.onTheme })),
        h('div', { style: { marginTop: '10px' } }, h(SkinBar, {
          skins: props.skins, skinId: props.skinId, custom: props.customSkin,
          onSkin: props.onSkin, onUpload: props.onUpload, onReset: props.onSkinReset
        })),
        h('div', { style: { marginTop: '10px' } }, h(CritiquePanel, Object.assign({ painting: p }, props.critique || {}))),
        h('div', { className: 'wd-bubble', style: { marginTop: '10px' } },
          h(BubbleAvatar, { url: bubbleSprite, emoji: MOODS[safeMood].emoji }),
          h('div', { className: 'wd-bubble-text', onClick: props.onNextLine }, liveCaption + pickLine(lines, props.lineIdx)),
          h('span', { className: 'wd-bubble-tip' }, '点我换一句 ↻')))
    }

    function Studio(props) {
      var painting = props.painting || {}
      var strokes = useMemo(function () { return normalizeStrokes(props.strokes, 600) }, [props.strokes])
      var [playing, setPlaying] = useState(true)
      var [speed, setSpeed] = useState(1)
      var [progress, setProgress] = useState(0)
      var [flags, setFlags] = useState({ heat: true, trail: true, seq: false, whale: true })
      var [lineIdx, setLineIdx] = useState(0)
      useEffect(function () {
        if (!playing || typeof requestAnimationFrame !== 'function') return undefined
        var raf = 0
        var last = 0
        function tick(now) {
          if (!last) last = now
          var dt = Math.min(64, now - last)
          last = now
          setProgress(function (v) { return clamp01(v + dt / (12000 / speed)) })
          raf = requestAnimationFrame(tick)
        }
        raf = requestAnimationFrame(tick)
        return function () { cancelAnimationFrame(raf) }
      }, [playing, speed])
      useEffect(function () { if (progress >= 1 && playing) setPlaying(false) }, [progress, playing])
      var cur = strokes.length ? strokes[Math.min(strokes.length - 1, Math.max(0, Math.ceil(progress * strokes.length) - 1))] : null
      var stage = {
        strokes: strokes, themeId: props.themeId, progress: progress, heat: flags.heat, trail: flags.trail,
        seq: flags.seq, whale: flags.whale, dark: props.dark, skin: props.skin || null
      }
      var crit = useCritique(painting, strokes, props.themeId)
      useEffect(function () { if (props.onEntry) props.onEntry(crit.entry) }, [crit.entry])
      return renderStudio({
        painting: painting, title: props.title, themeId: props.themeId, onTheme: props.onTheme, onBack: props.onBack,
        onExportCard: props.onExportCard,
        skins: props.skins, skinId: props.skinId, customSkin: props.customSkin, onSkin: props.onSkin, skin: props.skin || null,
        onUpload: props.onUpload, onSkinReset: props.onSkinReset, critique: crit,
        liveMood: cur ? moodForEvent(cur) : painting.mood,
        liveCaption: cur && cur.caption ? cur.caption : '',
        playing: playing, onToggle: function () { setPlaying(function (v) { return !v }) },
        onRestart: function () { setProgress(0); setPlaying(true) },
        onStep: function () { setPlaying(false); setProgress(function (v) { return clamp01(v + 1 / Math.max(1, strokes.length)) }) },
        speed: speed, onSpeed: setSpeed, progress: progress,
        onSeek: function (v) { setPlaying(false); setProgress(clamp01(v)) },
        onFlag: function (k) { setFlags(function (f) { var n = Object.assign({}, f); n[k] = !n[k]; return n }) },
        stage: stage, lineIdx: lineIdx, onNextLine: function () { setLineIdx(function (i) { return i + 1 }) }
      })
    }

    function Page() {
      var [view, setView] = useState('gallery')
      var [engine, setEngine] = useState('all')
      var [gallery, setGallery] = useState(null)
      var [loading, setLoading] = useState(true)
      var [reason, setReason] = useState('')
      var [themeId, setThemeId] = useState('crayon')
      var [detail, setDetail] = useState(null)
      var [mosaic, setMosaic] = useState(null)
      var [cardFor, setCardFor] = useState(null)
      var [lineIdx, setLineIdx] = useState(0)
      var [dark, setDark] = useState(readIsDark)
      var [skins, setSkins] = useState([])
      var [skinState, setSkinState] = useState(function () { return loadSkinState() })
      var [cardCritique, setCardCritique] = useState(null)
      var activeSkin = resolveActiveSkin(skins, skinState)
      function onSkin(id) {
        var next = { version: 2, skinId: String(id || DEFAULT_SKIN_ID), custom: skinState.custom }
        setSkinState(next)
        saveSkinState(next)
      }
      function onSkinReset() {
        safeRemoveItem(SKIN_STORE_KEY)
        setSkinState({ version: 2, skinId: DEFAULT_SKIN_ID, custom: null })
      }
      function onUpload(e) {
        var inputEl = e && e.target
        var file = inputEl && inputEl.files && inputEl.files[0]
        if (inputEl) { try { inputEl.value = '' } catch (_) {} }
        if (!file) return
        if (typeof file.size === 'number' && file.size > 8 * 1024 * 1024) return
        readImageFileToDataUrl(file).then(function (url) {
          if (!url || url.length >= 900000) return
          var next = { version: 2, skinId: 'custom-local', custom: { name: String(file.name || '本地表情包').slice(0, 40), dataUrl: url } }
          setSkinState(next)
          saveSkinState(next)
        })
      }
      useEffect(function () {
        if (!activeSkin || !activeSkin.sprites) return
        for (var i = 0; i < SPRITE_SLOTS.length; i++) {
          var u = spriteFor(activeSkin, SPRITE_SLOTS[i])
          if (u) preloadSprite(u)
        }
      }, [activeSkin])
      function findCachedCritiqueFor(paintingId) {
        var pid = String(paintingId || '')
        if (!pid) return null
        if (cardCritique && cardCritique.id === pid && cardCritique.entry) return cardCritique.entry
        var cached = loadCritiqueCache()
        var best = null
        for (var i = 0; i < PERSONA_ORDER.length; i++) {
          var hit = cached[critiqueKey(pid, PERSONA_ORDER[i])]
          if (hit && (!best || (hit.savedAt || 0) >= (best.savedAt || 0))) best = hit
        }
        return best
      }

      useEffect(function () {
        ensureStyle()
        setDark(readIsDark())
        if (typeof document === 'undefined') return undefined
        var sync = function () { setDark(readIsDark()) }
        var observers = []
        var mql = null
        if (typeof MutationObserver === 'function') {
          var mo = new MutationObserver(sync)
          if (document.documentElement) mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-ds-theme-source', 'class', 'style'] })
          if (document.body) mo.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme', 'class'] })
          observers.push(mo)
        }
        if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
          try { mql = window.matchMedia('(prefers-color-scheme: dark)') } catch (_) { mql = null }
          if (mql) {
            if (typeof mql.addEventListener === 'function') mql.addEventListener('change', sync)
            else if (typeof mql.addListener === 'function') mql.addListener(sync)
          }
        }
        return function () {
          for (var i = 0; i < observers.length; i++) { try { observers[i].disconnect() } catch (_) { /* 宿主清理隔离 */ } }
          observers.length = 0
          if (mql) {
            if (typeof mql.removeEventListener === 'function') mql.removeEventListener('change', sync)
            else if (typeof mql.removeListener === 'function') mql.removeListener(sync)
          }
        }
      }, [])

      function load(eng, forceRefresh) {
        setLoading(true)
        var params = { engine: eng, limit: 60 }
        if (forceRefresh) params.refresh = '1'
        return fetchJson('gallery', params).then(function (data) {
          if (!data || !data.ok || !Array.isArray(data.paintings)) throw new Error('bad payload')
          setGallery(data)
          setReason('')
        }).catch(function () {
          setGallery(demoGallery())
          setReason('offline')
        }).then(function () { setLoading(false) })
      }
      useEffect(function () {
        fetchJson('skins').then(function (data) {
          if (data && data.ok && Array.isArray(data.skins) && data.skins.length) setSkins(data.skins)
          else setSkins([builtinSkin()])
        }).catch(function () { setSkins([builtinSkin()]) })
      }, [])
      useEffect(function () { load(engine, false) }, [engine])

      function open(p) {
        setMosaic(null)
        setDetail(Object.assign({}, p, { strokes: p.previewStrokes }))
        setView('studio')
        fetchJson('painting', { id: p.id, window: 'all' }).then(function (data) {
          if (data && data.ok && data.painting) setDetail(data.painting)
        }).catch(function () { /* keep preview fallback */ })
      }
      function openMosaic() {
        fetchJson('mosaic', { engine: engine, limit: 20 }).then(function (data) {
          if (data && data.ok && Array.isArray(data.layers)) { setMosaic(data); setDetail(null); setView('studio') }
        }).catch(function () {
          var layers = ((gallery && gallery.paintings) || []).slice(0, 20).map(function (p) {
            return { id: p.id, title: p.title, engine: p.engine, paletteHint: p.paletteHint, strokes: normalizeStrokes(p.previewStrokes, 120) }
          })
          setMosaic({ title: '合体大作', critique: '策展人：这是把所有下午都叠在一起的史诗。', layers: layers })
          setDetail(null)
          setView('studio')
        })
      }
      function studioStrokes() {
        if (mosaic) {
          var all = []
          for (var i = 0; i < mosaic.layers.length; i++) {
            var layer = normalizeStrokes(mosaic.layers[i].strokes, 120)
            for (var j = 0; j < layer.length; j++) {
              layer[j].layerIndex = i
              if (j === 0) layer[j].layerBreak = true
              all.push(layer[j])
            }
          }
          return all
        }
        var d = detail || {}
        return d.events && d.events.length ? d.events : (d.strokes || d.previewStrokes || [])
      }
      var studioPainting = mosaic
        ? { id: 'mosaic', title: mosaic.title, critique: mosaic.critique, engineLabel: '合体大作', mood: 'proud', whaleLines: ['所有涂鸦叠一起，肥鱼自己都看不懂了～'], stats: { distancePx: mosaic.totalDistancePx || 0, clicks: mosaic.totalStrokes || 0, bonks: mosaic.totalBonks || 0 } }
        : (detail || {})
      var lines = (studioPainting.whaleLines && studioPainting.whaleLines.length) ? studioPainting.whaleLines : ['本鱼今天也在认真涂鸦。']

      return h('div', { className: 'wd-root', style: ROOT_STYLE },
        h('div', { className: 'wd-top' },
          h('div', { className: 'wd-brand' },
            h(BubbleAvatar, { url: spriteFor(activeSkin, 'happy') || (API_BASE + 'asset?name=whale-happy.png'), emoji: '🐳', size: 24, className: 'wd-brand-icon' }),
            '肥鱼涂鸦本',
            h('span', { className: 'wd-ver' }, 'v' + VERSION)),
          h('div', { className: 'wd-seg' }, ['all', 'desktop', 'browser'].map(function (e) {
            return h('button', { key: e, className: 'wd-pill', 'aria-pressed': engine === e ? 'true' : 'false', onClick: function () { setEngine(e) } },
              e === 'all' ? '全部' : (e === 'desktop' ? '桌面 CUA' : '浏览器'))
          })),
          h('div', { className: 'wd-top-right' },
            h('button', { className: 'wd-btn', onClick: function () { load(engine, true) } }, loading ? '加载中…' : '刷新'),
            h('span', { className: 'wd-dim' }, gallery ? ('数据源：' + String(gallery.source || 'unknown')) : ''))),
        view === 'gallery'
          ? renderGallery({
            gallery: gallery, reason: reason, skin: activeSkin, onOpen: open, onMosaic: openMosaic,
            onExport: function (p) { setCardFor(p) },
            onDemo: function () { setGallery(demoGallery()); setReason('') }
          })
          : h(Studio, {
            key: studioPainting.id || 'studio',
            painting: studioPainting, title: studioPainting.title, strokes: studioStrokes(), themeId: themeId,
            onTheme: setThemeId, onBack: function () { setView('gallery') },
            onExportCard: function () { setCardFor(Object.assign({}, studioPainting, { previewStrokes: studioStrokes() })) },
            dark: dark,
            skin: activeSkin, skins: skins, skinId: activeSkin.id, customSkin: skinState.custom,
            onSkin: onSkin, onUpload: onUpload, onSkinReset: onSkinReset,
            onEntry: function (entry) { setCardCritique({ id: String(studioPainting.id || ''), entry: entry || null }) }
          }),
        view === 'gallery' ? h('div', { className: 'wd-card wd-bubble' },
          h(BubbleAvatar, { url: spriteFor(activeSkin, 'happy'), emoji: '🎨', size: 38 }),
          h('div', { className: 'wd-bubble-text', onClick: function () { setLineIdx(function (i) { return i + 1 }) } },
            '大肥鱼小剧场：' + pickLine(lines, lineIdx)),
          h('span', { className: 'wd-bubble-tip' }, '点我换一句 ↻')) : null,
        cardFor ? h('div', { className: 'wd-modal' },
          h('div', { className: 'wd-modal-box' },
            h(BattleCardCanvas, {
              painting: cardFor, themeId: themeId, strokes: normalizeStrokes(cardFor.previewStrokes, 120),
              ai: findCachedCritiqueFor(cardFor.id),
              skin: activeSkin,
              onClose: function () { setCardFor(null) }
            }))) : null)
    }

    /** DSH 0.4 侧边栏图标槽位：接收 { size, active }（展开 16 / 收起 18），无参调用安全兜底。 */
    function Icon(props) {
      var p = props && typeof props === 'object' ? props : {}
      var raw = Number(p.size)
      var size = isFinite(raw) && raw > 0 ? Math.round(raw) : 18
      if (size < 14) size = 14
      if (size > 28) size = 28
      var active = !!p.active
      var px = size + 'px'
      var style = {
        width: px, height: px, borderRadius: '6px', objectFit: 'contain', background: '#faf5ea',
        border: active ? '1px solid rgba(53,75,146,.62)' : '1px solid rgba(53,75,146,.22)',
        display: 'block'
      }
      if (active) style.boxShadow = '0 0 0 2px rgba(53,75,146,.20)'
      return h(BubbleAvatar, {
        url: API_BASE + 'asset?name=whale-happy.png',
        emoji: '🐳',
        size: size,
        className: active ? 'wd-nav-icon wd-nav-icon-active' : 'wd-nav-icon',
        style: style
      })
    }
    return { Page: Page, Icon: Icon, renderGallery: renderGallery, renderStudio: renderStudio }
  }

  /** 只读 GET：相对路径，兼容子路径部署；预览台可注入 window.__WHALE_DEMO__。 */
  function fetchJson(path, params) {
    var url = apiUrl(path, params)
    var demo = g.__WHALE_DEMO__
    if (typeof demo === 'function') {
      try { return Promise.resolve(demo(path, params || {})) } catch (e) { return Promise.reject(e) }
    }
    if (typeof fetch !== 'function') return Promise.reject(new Error('no fetch'))
    return fetch(url, { method: 'GET', headers: { accept: 'application/json' } }).then(function (res) {
      if (!res || !res.ok) throw new Error('HTTP ' + (res && res.status))
      return res.json()
    })
  }

  /** 唯一写操作：用户手动点击后 POST critique（application/json，仅纯画布图）。 */
  function postCritique(body) {
    var demo = g.__WHALE_DEMO__
    if (typeof demo === 'function') {
      try { return Promise.resolve(demo('critique', body || {})) } catch (e) { return Promise.reject(e) }
    }
    if (typeof fetch !== 'function') return Promise.reject(new Error('no fetch'))
    return fetch(API_BASE + 'critique', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body || {})
    }).then(function (res) {
      return res.json().catch(function () { return null }).then(function (data) {
        if (!res || !res.ok || !data || !data.ok) {
          throw new Error((data && (data.error || data.code)) || ('HTTP ' + (res && res.status)))
        }
        return data
      })
    })
  }

  // ===================== 宿主注册 =====================
  function createPanelPlugin(React) {
    var ctxRef = { current: null }
    var views = createViews(React)
    return {
      name: 'dsh-whale-doodle',
      inject: ['slots'],
      apply: function (ctx) {
        if (!ctx || !ctx.slots || typeof ctx.slots.inject !== 'function') { console.warn('[whale-doodle] slots service missing'); return }
        ctxRef.current = ctx
        ensureStyle()
        var disposers = []
        try {
          disposers.push(ctx.slots.inject(SLOT_PANEL_LIST, function () {
            return ctx.slots.register({ name: SLOT_PANEL_LIST, id: PANEL_ID, order: 42, label: function () { return '肥鱼涂鸦' } }, views.Icon)
          }))
          disposers.push(ctx.slots.inject(SLOT_MAIN, function () {
            return ctx.slots.register({ name: SLOT_MAIN, key: PANEL_ID }, views.Page)
          }))
        } catch (error) { console.warn('[whale-doodle] panel registration failed', error) }
        if (typeof ctx.effect === 'function') {
          ctx.effect(function () {
            return function () {
              disposers.forEach(function (d) { if (typeof d === 'function') { try { d() } catch (_) { /* 宿主清理隔离 */ } } })
              disposers.length = 0
            }
          })
        }
      }
    }
  }

  var TEST_EXPORTS = {
    version: VERSION,
    readIsDark: readIsDark,
    PANEL_ID: PANEL_ID,
    SLOT_PANEL_LIST: SLOT_PANEL_LIST,
    SLOT_MAIN: SLOT_MAIN,
    API_BASE: API_BASE,
    THEMES: THEMES,
    THEME_ORDER: THEME_ORDER,
    MOODS: MOODS,
    MOOD_KEYS: MOOD_KEYS,
    STYLE_GUARD: STYLE_GUARD,
    STYLE_TEXT: STYLE_TEXT,
    ROOT_STYLE: ROOT_STYLE,
    clamp01: clamp01,
    safeNorm: safeNorm,
    fmtInt: fmtInt,
    fmtDuration: fmtDuration,
    apiUrl: apiUrl,
    hashStr: hashStr,
    moodForEvent: moodForEvent,
    normalizeStrokes: normalizeStrokes,
    pickLine: pickLine,
    battleCardModel: battleCardModel,
    emptyStateModel: emptyStateModel,
    demoGallery: demoGallery,
    createViews: createViews,
    createPanelPlugin: createPanelPlugin,
    drawWhale: drawWhale,
    drawStrokes: drawStrokes,
    drawBattleCard: drawBattleCard,
    drawStage: drawStage,
    LONG_JUMP: LONG_JUMP,
    BRUSH_PROFILE: BRUSH_PROFILE,
    brushProfile: brushProfile,
    normDist: normDist,
    classifySegment: classifySegment,
    catmullRom: catmullRom,
    catmullRomPoints: catmullRomPoints,
    paceOf: paceOf,
    liftOffAlpha: liftOffAlpha,
    drawHandPath: drawHandPath,
    drawLiftOff: drawLiftOff,
    drawBlot: drawBlot,
    drawPaper: drawPaper,
    PERSONA_ORDER: PERSONA_ORDER,
    PERSONAS: PERSONAS,
    personaOf: personaOf,
    critiqueKey: critiqueKey,
    critiqueModeLabel: critiqueModeLabel,
    SPRITE_SLOTS: SPRITE_SLOTS,
    MOOD_SLOT: MOOD_SLOT,
    spriteSlotForMood: spriteSlotForMood,
    spriteMotion: spriteMotion,
    preloadSprite: preloadSprite,
    spriteFor: spriteFor,
    spriteImageFor: spriteImageFor,
    drawSprite: drawSprite,
    SKIN_STORE_KEY: SKIN_STORE_KEY,
    CRITIQUE_STORE_KEY: CRITIQUE_STORE_KEY,
    CRITIQUE_CACHE_MAX: CRITIQUE_CACHE_MAX,
    DEFAULT_SKIN_ID: DEFAULT_SKIN_ID,
    safeGetItem: safeGetItem,
    safeSetItem: safeSetItem,
    safeRemoveItem: safeRemoveItem,
    parseSkinState: parseSkinState,
    loadSkinState: loadSkinState,
    saveSkinState: saveSkinState,
    resolveSkinId: resolveSkinId,
    resolveActiveSkin: resolveActiveSkin,
    builtinSkin: builtinSkin,
    parseCritiqueCache: parseCritiqueCache,
    trimCritiqueCache: trimCritiqueCache,
    loadCritiqueCache: loadCritiqueCache,
    saveCritiqueCache: saveCritiqueCache,
    fitWithin: fitWithin,
    exportDoodleDataUrl: exportDoodleDataUrl,
    readImageFileToDataUrl: readImageFileToDataUrl,
    postCritique: postCritique
  }
  try { g.__whaleDoodleTestExports = TEST_EXPORTS } catch (_) { /* 只读宿主窗口：忽略 */ }

  if (g.__ModuleLoader__ && typeof g.__ModuleLoader__.load === 'function') {
    g.__ModuleLoader__.load({
      id: 'dsh-whale-doodle',
      factory: function (require) { return createPanelPlugin(require('react')) }
    })
  }
})()
