/**
 * 肥鱼美术馆策展人（纯函数、确定性、零第三方依赖）。
 * v0.2：新增 3×3 构图几何、摸鱼指数与按构图类型/评级差异化生成的离线文案。
 * @module dsh-whale-doodle/curator
 */

const MAX_PREVIEW_STROKES = 120
const CANVAS_PX = 1000
const PALETTES = Object.freeze(['ocean', 'coral', 'berry', 'sunbeam'])
const PALETTE_LABEL = Object.freeze({ ocean: '深海蓝', coral: '珊瑚橘', berry: '莓果紫', sunbeam: '暖阳黄' })

export const PATTERN_VALUES = Object.freeze([
  'top-bar-hopper', 'corner-camper', 'full-screen-zoomies', 'center-spinner', 'vertical-scroller', 'minimalist',
])
export const PATTERN_LABELS = Object.freeze({
  'top-bar-hopper': '顶栏横跳派',
  'corner-camper': '死磕角落派',
  'full-screen-zoomies': '满屏乱飞派',
  'center-spinner': '原地打转派',
  'vertical-scroller': '上下狂刷派',
  'minimalist': '极简摸鱼派',
})
const ZONE_LABELS = Object.freeze(['左上角', '顶部中央', '右上角', '左侧中部', '画布中央', '右侧中部', '左下角', '底部中央', '右下角'])
const CORNER_INDICES = new Set([0, 2, 6, 8])
const PATTERN_BASE_SCORE = Object.freeze({
  'top-bar-hopper': 80,
  'corner-camper': 64,
  'full-screen-zoomies': 74,
  'center-spinner': 60,
  'vertical-scroller': 70,
  'minimalist': 88,
})

function fnv1a(text) {
  let hash = 0x811c9dc5
  const s = String(text)
  for (let i = 0; i < s.length; i += 1) {
    hash ^= s.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash >>> 0
}
function pick(list, seed) { return list[seed % list.length] }
function isObject(v) { return typeof v === 'object' && v !== null && !Array.isArray(v) }
function round4(v) { return Math.round(Number(v) * 10000) / 10000 }
function num(v, fallback) { const n = Number(v); return Number.isFinite(n) ? n : fallback }

export function zoneLabelForIndex(index) {
  if (!Number.isInteger(index) || index < 0 || index > 8) return '画布留白'
  return ZONE_LABELS[index]
}

export function slackingRankForScore(score) {
  const n = Number(score)
  const s = Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : 0
  if (s >= 85) return '带薪逛街宗师'
  if (s >= 70) return '假装很忙模范'
  if (s >= 55) return '带薪逛街常客'
  if (s >= 40) return '摸鱼抓包边缘户'
  if (s >= 25) return '偶尔摸鱼学徒'
  return '老实干活模范'
}

function computeSlackingScore(pattern, stats) {
  const s = isObject(stats) ? stats : {}
  let score = PATTERN_BASE_SCORE[pattern] ?? 60
  const totalActions = num(s.totalActions, 0)
  const clicks = num(s.clicks, 0)
  const drags = num(s.drags, 0)
  const scrolls = num(s.scrolls, 0)
  const keyActions = num(s.keyActions, 0)
  const a11yActions = num(s.a11yActions, 0)
  const bonks = num(s.bonks, 0)
  const userInterrupts = num(s.userInterrupts, 0)
  const coordActions = num(s.coordActions, 0)
  if (totalActions >= 60) score += 6
  else if (totalActions >= 25) score += 3
  if (clicks >= 25) score += 5
  else if (clicks >= 8) score += 2
  if (drags >= 5) score += 4
  else if (drags >= 2) score += 2
  if (scrolls >= 5) score += 5
  else if (scrolls >= 2) score += 2
  if (keyActions + a11yActions >= 5) score += 2
  if (userInterrupts > 0) score += 4
  if (bonks >= 3) score -= 6
  else if (bonks >= 1) score -= 2
  if (coordActions === 0) score += 4
  return Math.max(0, Math.min(100, Math.round(score)))
}

/**
 * 由事件落点计算 3×3 构图几何与摸鱼指数（确定性纯函数）。
 * grid3x3 按从左到右、从上到下排列：0-2 顶行，3-5 中行，6-8 底行。
 */
export function computeGeometry(events, stats = {}) {
  const grid3x3 = new Array(9).fill(0)
  let totalPoints = 0
  let topRow = 0
  let bottomRow = 0
  let middleCol = 0
  let corners = 0
  let center = 0
  const addPoint = (nxRaw, nyRaw) => {
    const nx = Number(nxRaw)
    const ny = Number(nyRaw)
    if (!Number.isFinite(nx) || !Number.isFinite(ny)) return
    const x = Math.min(1, Math.max(0, nx))
    const y = Math.min(1, Math.max(0, ny))
    const gx = Math.min(2, Math.max(0, Math.floor(x * 3)))
    const gy = Math.min(2, Math.max(0, Math.floor(y * 3)))
    const idx = gy * 3 + gx
    grid3x3[idx] += 1
    totalPoints += 1
    if (gy === 0) topRow += 1
    if (gy === 2) bottomRow += 1
    if (gx === 1) middleCol += 1
    if ((gy === 0 || gy === 2) && (gx === 0 || gx === 2)) corners += 1
    if (idx === 4) center += 1
  }
  const list = Array.isArray(events) ? events : []
  for (const ev of list) {
    if (!isObject(ev)) continue
    const hasPoint = ev.hasCoord === true || (ev.hasCoord === undefined && Number.isFinite(Number(ev.nx)) && Number.isFinite(Number(ev.ny)))
    if (!hasPoint) continue
    addPoint(ev.nx, ev.ny)
    if (ev.kind === 'drag' && Number.isFinite(Number(ev.toNx)) && Number.isFinite(Number(ev.toNy))) addPoint(ev.toNx, ev.toNy)
  }

  let dominantIndex = -1
  let dominantCount = 0
  let occupied = 0
  for (let i = 0; i < 9; i += 1) {
    if (grid3x3[i] > 0) occupied += 1
    if (grid3x3[i] > dominantCount) { dominantCount = grid3x3[i]; dominantIndex = i }
  }
  const totalActions = num(stats.totalActions, list.length)
  const clicks = num(stats.clicks, 0)
  const drags = num(stats.drags, 0)
  const scrolls = num(stats.scrolls, 0)
  const share = (v) => (totalPoints > 0 ? v / totalPoints : 0)
  const maxShare = share(dominantCount)
  const topShare = share(topRow)
  const bottomShare = share(bottomRow)
  const cornerShare = share(corners)
  const centerShare = share(center)
  const middleColShare = share(middleCol)

  let pattern
  if (totalPoints === 0 || totalActions <= 1 || (totalPoints <= 2 && totalActions <= 2)) {
    pattern = 'minimalist'
  } else if (scrolls >= 3 && scrolls >= clicks + drags) {
    pattern = 'vertical-scroller'
  } else if (topShare >= 0.5) {
    pattern = 'top-bar-hopper'
  } else if (cornerShare >= 0.55 || (dominantIndex >= 0 && CORNER_INDICES.has(dominantIndex) && maxShare >= 0.35)) {
    pattern = 'corner-camper'
  } else if (centerShare >= 0.4) {
    pattern = 'center-spinner'
  } else if (middleColShare >= 0.5 && topShare + bottomShare >= 0.5) {
    pattern = 'vertical-scroller'
  } else if (occupied >= 5 || (maxShare <= 0.34 && totalPoints >= 6)) {
    pattern = 'full-screen-zoomies'
  } else if (dominantIndex >= 0 && dominantIndex <= 2) {
    pattern = 'top-bar-hopper'
  } else if (dominantIndex >= 0 && CORNER_INDICES.has(dominantIndex)) {
    pattern = 'corner-camper'
  } else if (dominantIndex === 4) {
    pattern = 'center-spinner'
  } else if (dominantIndex === 1 || dominantIndex === 7) {
    pattern = 'vertical-scroller'
  } else {
    pattern = occupied >= 4 ? 'full-screen-zoomies' : 'center-spinner'
  }

  const slackingScore = computeSlackingScore(pattern, stats)
  return {
    pattern,
    patternLabel: PATTERN_LABELS[pattern],
    dominantZone: zoneLabelForIndex(dominantIndex),
    slackingScore,
    slackingRank: slackingRankForScore(slackingScore),
    grid3x3,
  }
}

const PATTERN_TITLE_A = Object.freeze({
  'top-bar-hopper': ['把顶栏当跳板的', '在标题栏来回横跳的', '不肯离开屏幕上沿的'],
  'corner-camper': ['死磕屏幕角落的', '缩在边角不肯挪窝的', '跟角落较上劲的'],
  'full-screen-zoomies': ['满屏乱飞的', '把桌面当跑道的', '横冲直撞的'],
  'center-spinner': ['在画布中央转圈的', '原地打转的', '跟光标玩陀螺的'],
  'vertical-scroller': ['上下狂刷的', '把滚轮搓热的', '顺着一条道刷到底的'],
  'minimalist': ['只画两笔就收工的', '极简摸鱼的', '惜墨如金的'],
})
const TITLE_A_GENERAL = ['爱在窗口间串门的', '把桌面当画布的', '深夜偷偷练字的', '认真画圈圈的', '把快捷键当琴键的', '歪戴贝雷帽的', '把鼠标当鱼食的']
const TITLE_B = ['大肥鱼狂想曲', '鲸鱼涂鸦练习册', '屏幕漫游小记', '蜡笔探险日志', '肥鱼印象派', '摸鱼行为艺术', '桌面游泳锦标赛', '深海采风录', '工位摸鱼实录', '周报素材图', '值班摸鱼图鉴', '抽象派工位日志']
const TITLE_C = ['（未完成版）', '（得意之作）', '（被自己帅到）', '（尾巴甩歪了）', '（老师看了直摇头）', '（妈妈说是抽象派）', '（假装很忙版）', '（带薪逛街中）']

const MOOD_TEXT = Object.freeze({ proud: '骄傲收工', dizzy: '晕头转向', obsessed: '戳到上头', chill: '悠闲摸鱼', hyper: '精力过剩' })
const MOOD_LABEL = Object.freeze({ proud: '得意收工', dizzy: '晕乎乎', obsessed: '戳屏上头', chill: '悠闲摸鱼', hyper: '超兴奋' })

const CRITIQUE_OPENERS = Object.freeze({
  'top-bar-hopper': [
    (c) => '整张画纸最上沿被大肥鱼承包了：' + c.topRowPct + '% 的落点都在顶栏一带横跳，' + c.dominantZone + '成了主战场，',
    (c) => '这位选手几乎不肯往屏幕下方挪窝，' + c.steps + ' 步里有 ' + c.topRowPct + '% 都在顶栏和窗口按钮附近试探，',
    (c) => '大肥鱼把顶栏当成了私人画框，' + c.dominantZone + '一人独揽最多落点，',
  ],
  'corner-camper': [
    (c) => '大肥鱼把画布缩进了' + c.dominantZone + '，像躲在角落里偷偷赶工，' + c.steps + ' 步动作只肯围着那一小块打转，',
    (c) => '整幅画的重心死死压在' + c.dominantZone + '，边角成了它的秘密基地，',
    (c) => '落点几乎全挤在' + c.dominantZone + '，其余格子干净得像刚擦过的桌面，',
  ],
  'full-screen-zoomies': [
    (c) => '笔触撒得满屏都是：' + c.steps + ' 步动作铺开在 ' + c.occupied + ' 个九宫格区域，' + c.distancePx + ' 像素的路线像刚拆完家，',
    (c) => '大肥鱼在画布上横冲直撞，连' + c.dominantZone + '都没能拦住它，' + c.steps + ' 步动作把整张纸搅得热闹非凡，',
    (c) => '从' + c.firstApp + '一路冲到' + c.lastApp + '，' + c.windowCount + ' 个窗口都留下了它满屏乱飞的痕迹，',
  ],
  'center-spinner': [
    (c) => '落点高度集中在' + c.dominantZone + '，' + c.steps + ' 步动作像在原地画陀螺，' + c.dominantZone + '的墨迹越叠越厚，',
    (c) => '大肥鱼围着' + c.dominantZone + '反复打转，' + c.clicks + ' 下点击里大半都落在这块小圈圈里，',
    (c) => '整幅画几乎以' + c.dominantZone + '为圆心转圈，周围格子只能分到零星几笔，',
  ],
  'vertical-scroller': [
    (c) => '大肥鱼把画布当成长卷轴：' + c.scrolls + ' 次滚动配上 ' + c.steps + ' 步动作一路上下狂刷，' + c.dominantZone + '成了最常经过的驿站，',
    (c) => '笔触沿着纵向铺开，像在屏幕里坐电梯上上下下，' + c.dominantZone + '记录了最多落点，',
    (c) => '这位选手不爱横着走，' + c.scrolls + ' 次翻滚让它从顶到底刷出一条纵向轨迹，',
  ],
  'minimalist': [
    (c) => '画纸大部分时间都在留白，只有 ' + c.steps + ' 个动作轻轻点了 ' + c.occupied + ' 个区域，' + c.dominantZone + '也只留下浅浅几笔，',
    (c) => '这位选手惜墨如金：' + c.steps + ' 步动作、' + c.clicks + ' 次点击就打算交卷，' + c.dominantZone + '写着大大的「摸鱼」二字，',
    (c) => '整幅画走的是极简路线，' + c.dominantZone + '孤零零地接住了为数不多的落点，',
  ],
})
const CRITIQUE_RANKS = [
  (c) => '摸鱼指数 ' + c.slackingScore + ' 分，认证为「' + c.slackingRank + '」',
  (c) => '经工位监控估算，摸鱼指数 ' + c.slackingScore + '/100，评级「' + c.slackingRank + '」',
  (c) => '结合 ' + c.clicks + ' 次点击与 ' + c.drags + ' 次拖拽，摸鱼指数给到 ' + c.slackingScore + '，属于「' + c.slackingRank + '」',
]
const CRITIQUE_TAILS = [
  (c) => '整体是一幅标准的' + c.patternLabel + '抽象大作',
  (c) => (c.bonks > 0 ? '中途碰壁 ' + c.bonks + ' 次也没放下蜡笔，' : '全程顺滑得像抹了黄油，') + '气质完全对上' + c.patternLabel,
  (c) => '配上' + c.engineLabel + '的作画环境与 ' + c.durationText + '的创作时长，这幅' + c.patternLabel + '作品值得一张工位警示贴',
]
const CRITIQUE_EXTRAS = [
  (c) => '从「' + c.firstApp + '」到「' + c.lastApp + '」，' + c.windowCount + ' 个窗口见证了这场表演。',
  (c) => '热区最浓处落在' + c.hotLabel + '，策展人建议挂在摸鱼专区。',
  (c) => (c.userInterrupts > 0 ? '其间还被主人抢走鼠标 ' + c.userInterrupts + ' 次，委屈但没停笔。' : '全程没被抢鼠标，算它运气好。'),
]

const PATTERN_WHALE_LINES = Object.freeze({
  'top-bar-hopper': [
    '我宣布顶栏是我的私人画框，谁也别想把我往下赶！',
    '在顶栏横跳怎么啦？这叫居高临下地观察工位！',
    '只要我不离开屏幕最上沿，组长就抓不到我在摸鱼！',
  ],
  'corner-camper': [
    '角落最安静，适合本肥鱼偷偷完成伟大的摸鱼事业！',
    '死磕角落怎么了？这叫把有限的画布用在刀刃上！',
    '缩在边角画画，谁能想到我其实在躲会议？',
  ],
  'full-screen-zoomies': [
    '满屏乱飞才叫艺术，每一格都雨露均沾！',
    '桌面就是我的跑道，蜡笔跟着我一起横冲直撞！',
    '别问我为什么满屏跑，问就是灵感遍布全屏！',
  ],
  'center-spinner': [
    '原地打转是在蓄力，转着转着就转出大师笔触了！',
    '画布中央是我的舞台，转圈圈也能转出气势！',
    '同一个地方多戳几下，这叫自然的叠色！',
  ],
  'vertical-scroller': [
    '上下狂刷怎么啦？我是在给屏幕做纵向按摩！',
    '滚轮一响，黄金万两，本肥鱼的笔触一路向下！',
    '别拦我，我要从页面顶端一路刷到底端！',
  ],
  'minimalist': [
    '惜墨如金懂不懂？留白才是最高级的摸鱼！',
    '只画三两笔就收工，效率高到组长都挑不出毛病！',
    '今天走极简风，画纸空着的地方都是我的休息区！',
  ],
})

function buildWhaleLines(context, id) {
  const patternLines = PATTERN_WHALE_LINES[context.pattern] || PATTERN_WHALE_LINES['minimalist']
  const candidates = [
    ...patternLines,
    '摸鱼指数 ' + context.slackingScore + '，本鱼被评为「' + context.slackingRank + '」，谁有意见？',
    '主战场在' + context.dominantZone + '，' + context.steps + ' 步动作全是我的杰作！',
    context.clicks > 0
      ? '戳了 ' + context.clicks + ' 下、拖了 ' + context.drags + ' 笔，蜡笔都磨短一截啦！'
      : '这次主要在「' + context.primaryApp + '」里东张西望，下一幅一定多画几笔！',
    context.bonks > 0 ? '碰壁 ' + context.bonks + ' 次也不认输，贴上创可贴继续画！' : '今天一次壁都没碰，莫非本肥鱼是天才小画家？',
    context.userInterrupts > 0
      ? '被主人抢走鼠标 ' + context.userInterrupts + ' 次，哼，这幅画有你的一半笔迹！'
      : '主人今天没来抢鼠标，大肥鱼画得可安心啦～',
    '这构图叫「' + context.patternLabel + '」，' + context.slackingRank + '亲笔认证！',
    '别小看画纸上的 ' + context.occupied + ' 个格子，每一格都藏着大肥鱼的小心思！',
    '在「' + context.primaryApp + '」里留下 ' + context.distancePx + ' 像素的足迹，' + context.patternLabel + '名不虚传！',
    '从「' + context.firstApp + '」逛到「' + context.lastApp + '」，' + context.windowCount + ' 个窗口都留下了我的蜡笔印！',
    '本肥鱼今天在「' + context.primaryApp + '」忙活 ' + context.steps + ' 步，快投喂小鱼干！',
    '画完才发现：' + context.patternLabel + '配「' + context.slackingRank + '」，简直是工位绝配！',
  ]
  const lines = []
  const seen = new Set()
  const start = candidates.length > 0 ? fnv1a(id + ':line') % candidates.length : 0
  for (let i = 0; i < candidates.length && lines.length < 4; i += 1) {
    const line = candidates[(start + i) % candidates.length]
    if (typeof line !== 'string' || line === '' || seen.has(line)) continue
    seen.add(line)
    lines.push(line)
  }
  const fallbacks = ['大肥鱼甩了甩尾巴，又画下一笔啦～', '画纸上的每一道线，都是大肥鱼认真摸鱼的证据！']
  for (const line of fallbacks) {
    if (lines.length >= 2) break
    if (seen.has(line)) continue
    seen.add(line)
    lines.push(line)
  }
  return lines
}

function deriveEngine(events, adapters) {
  const engines = new Set(events.map((e) => e.engine).filter(Boolean))
  if (engines.size > 1) return 'mixed'
  if (engines.has('browser')) return 'browser'
  if (engines.has('desktop')) return 'desktop'
  if (Array.isArray(adapters)) {
    if (adapters.some((a) => a === 'browser-ego')) return 'browser'
  }
  return 'desktop'
}
function engineLabel(engine, adapters) {
  if (engine === 'mixed') return '桌面 + 浏览器混合双打'
  if (engine === 'browser') return '浏览器涂鸦手'
  if (Array.isArray(adapters) && adapters.includes('official-cua')) return '官方桌面 CUA'
  if (Array.isArray(adapters) && adapters.includes('community-cua')) return '社区桌面 CUA'
  return '桌面 CUA'
}

function buildHotspots(events) {
  const cells = new Map()
  for (const ev of events) {
    if (!ev.hasCoord || !Number.isFinite(ev.nx) || !Number.isFinite(ev.ny)) continue
    const points = [{ nx: ev.nx, ny: ev.ny }]
    if (Number.isFinite(ev.toNx) && Number.isFinite(ev.toNy)) points.push({ nx: ev.toNx, ny: ev.toNy })
    for (const p of points) {
      const gx = Math.min(9, Math.max(0, Math.floor(p.nx * 10)))
      const gy = Math.min(9, Math.max(0, Math.floor(p.ny * 10)))
      const key = gx + ':' + gy
      const cell = cells.get(key) || { gx, gy, count: 0, appName: ev.appName || '' }
      cell.count += 1
      if (ev.appName) cell.appName = ev.appName
      cells.set(key, cell)
    }
  }
  const list = [...cells.values()].sort((a, b) => b.count - a.count || a.gy - b.gy || a.gx - b.gx)
  return list.slice(0, 8).map((c, i) => ({
    nx: round4((c.gx + 0.5) / 10),
    ny: round4((c.gy + 0.5) / 10),
    count: c.count,
    label: (c.appName ? c.appName + ' · ' : '') + '热区 #' + (i + 1),
  }))
}

function computeMood(stats, seed) {
  if (stats.bonks >= 3 || (stats.bonks >= 1 && stats.clicks < 3)) return 'dizzy'
  if (stats.clicks >= 25 || stats.hotspotMaxClicks >= 10) return 'obsessed'
  if (stats.totalActions >= 60) return 'hyper'
  if (stats.drags + stats.scrolls > stats.clicks) return 'chill'
  if (stats.clicks === 0 && stats.drags === 0 && stats.totalActions < 5) return seed % 2 === 0 ? 'chill' : 'proud'
  return seed % 5 === 0 ? 'hyper' : 'proud'
}
function computePalette(seed) { return PALETTES[seed % PALETTES.length] }

function buildBadges(stats, seed) {
  const badges = []
  if (stats.clicks >= 20) badges.push({ id: 'tap-master', label: '戳屏狂魔', tone: 'coral' })
  else if (stats.clicks >= 5) badges.push({ id: 'tap-lover', label: '戳戳小能手', tone: 'coral' })
  if (stats.drags >= 3) badges.push({ id: 'drag-artist', label: '拖拽涂鸦师', tone: 'berry' })
  if (stats.scrolls >= 5) badges.push({ id: 'scroll-whale', label: '滚轮冲浪鱼', tone: 'ocean' })
  if (stats.keyActions >= 5 || stats.a11yActions >= 5) badges.push({ id: 'keyboard-whale', label: '键盘钢琴家', tone: 'sun' })
  if (stats.bonks >= 1) badges.push({ id: 'bonk-hero', label: stats.bonks >= 3 ? '碰壁小铁头' : '碰壁小勇士', tone: 'sun' })
  if (stats.userInterrupts >= 1) badges.push({ id: 'user-active', label: '被主人抢鼠 ×' + stats.userInterrupts, tone: 'berry' })
  if (stats.distancePx >= 20000) badges.push({ id: 'marathon', label: '长途游泳健将', tone: 'ocean' })
  else if (stats.distancePx >= 3000) badges.push({ id: 'stroller', label: '画布散步鱼', tone: 'ocean' })
  if (stats.apps.length >= 3) badges.push({ id: 'app-hopper', label: '应用串门王', tone: 'coral' })
  if (stats.windowCount >= 3) badges.push({ id: 'window-master', label: '多窗口杂技演员', tone: 'berry' })
  if (badges.length === 0) {
    badges.push({ id: 'tiny-doodle', label: pick(['小小试笔', '初来乍到的小肥鱼', '害羞涂鸦'], seed), tone: pick(['ocean', 'coral', 'sun'], seed) })
  }
  return badges.slice(0, 5)
}

function moodForEvent(ev) {
  if (ev.isError) return 'bonked'
  switch (ev.kind) {
    case 'click': return 'poking'
    case 'drag': return 'dragging'
    case 'scroll': return 'scrolling'
    case 'type': case 'key': case 'a11y': return 'typing'
    case 'move': case 'screenshot': case 'app': case 'window': case 'wait': return 'swimming'
    default: return 'swimming'
  }
}

function sampleStrokes(coordEvents, max) {
  if (coordEvents.length <= max) return coordEvents.map(strokeOf)
  const out = []
  const step = coordEvents.length / max
  for (let i = 0; i < max; i += 1) {
    const index = Math.min(coordEvents.length - 1, Math.floor(i * step))
    out.push(strokeOf(coordEvents[index]))
  }
  return out
}
function strokeOf(ev) {
  return {
    kind: ev.kind, nx: round4(num(ev.nx, 0)), ny: round4(num(ev.ny, 0)),
    toNx: Number.isFinite(ev.toNx) ? round4(ev.toNx) : null,
    toNy: Number.isFinite(ev.toNy) ? round4(ev.toNy) : null,
    isError: ev.isError === true,
  }
}

/**
 * 策展一幅画。
 * @param {object} extracted extractDoodleSession 产物
 * @param {object} [options] { window, maxPreview }
 */
export function curatePainting(extracted, options = {}) {
  const data = isObject(extracted) ? extracted : {}
  const opts = isObject(options) ? options : {}
  const id = String(data.id || opts.id || 'session')
  const allEvents = Array.isArray(data.events) ? data.events : []
  const windowOption = typeof opts.window === 'string' && opts.window !== '' ? opts.window : 'all'

  // 窗口清单基于全部事件
  const windowMap = new Map()
  for (const w of Array.isArray(data.windows) ? data.windows : []) {
    if (!isObject(w) || !w.id) continue
    windowMap.set(String(w.id), { id: String(w.id), app: w.app || '', label: w.title || w.app || String(w.id), width: num(w.width, 0), height: num(w.height, 0), actionCount: 0, coordCount: 0 })
  }
  for (const ev of allEvents) {
    const wid = ev.windowId ? String(ev.windowId) : 'desktop'
    let entry = windowMap.get(wid)
    if (!entry) {
      entry = { id: wid, app: ev.appName || '', label: ev.appName || wid, width: 0, height: 0, actionCount: 0, coordCount: 0 }
      windowMap.set(wid, entry)
    }
    entry.actionCount += 1
    if (ev.hasCoord && Number.isFinite(ev.nx) && Number.isFinite(ev.ny)) entry.coordCount += 1
    if (!entry.app && ev.appName) entry.app = ev.appName
  }
  const windows = [...windowMap.values()].sort((a, b) => b.actionCount - a.actionCount || a.id.localeCompare(b.id))
  const selectedWindow = windowOption === 'all' ? 'all' : windowOption
  const events = selectedWindow === 'all'
    ? allEvents
    : allEvents.filter((ev) => (ev.windowId ? String(ev.windowId) : 'desktop') === selectedWindow)

  const stats = {
    totalActions: events.length, coordActions: 0, clicks: 0, drags: 0, scrolls: 0, keyActions: 0,
    a11yActions: 0, bonks: 0, userInterrupts: 0, distancePx: 0, apps: [], windowCount: windows.length, hotspotMaxClicks: 0,
  }
  let prev = null
  let distance = 0
  const appSet = new Set()
  for (const ev of events) {
    if (ev.appName) appSet.add(ev.appName)
    switch (ev.kind) {
      case 'click': stats.clicks += 1; break
      case 'drag': stats.drags += 1; break
      case 'scroll': stats.scrolls += 1; break
      case 'key': stats.keyActions += 1; break
      case 'a11y': stats.a11yActions += 1; break
      default: break
    }
    if (ev.isError) {
      stats.bonks += 1
      if (ev.errorCode === 'USER_ACTIVE') stats.userInterrupts += 1
    }
    if (ev.hasCoord && Number.isFinite(ev.nx) && Number.isFinite(ev.ny)) {
      stats.coordActions += 1
      const cur = { x: ev.nx, y: ev.ny }
      if (prev) distance += Math.hypot(cur.x - prev.x, cur.y - prev.y) * CANVAS_PX
      if (Number.isFinite(ev.toNx) && Number.isFinite(ev.toNy)) {
        distance += Math.hypot(ev.toNx - cur.x, ev.toNy - cur.y) * CANVAS_PX
        prev = { x: ev.toNx, y: ev.toNy }
      } else {
        prev = cur
      }
    }
  }
  stats.distancePx = Math.round(distance)
  stats.apps = [...appSet]
  const hotspots = buildHotspots(events)
  stats.hotspotMaxClicks = hotspots.length > 0 ? hotspots[0].count : 0
  const geometry = computeGeometry(events, stats)

  const adapters = Array.isArray(data.adapters) ? data.adapters.filter((a) => typeof a === 'string') : [...new Set(events.map((e) => e.adapter).filter(Boolean))]
  const engine = deriveEngine(events, adapters)
  const engineLabelText = engineLabel(engine, adapters)
  const seed = fnv1a(id + '|' + stats.totalActions + '|' + stats.clicks + '|' + stats.distancePx)
  const mood = computeMood(stats, seed)
  const paletteHint = computePalette(seed)
  const primaryApp = stats.apps[0] || (events[0]?.appName) || '桌面画布'
  const firstApp = events[0]?.appName || primaryApp
  const lastApp = events[events.length - 1]?.appName || primaryApp
  const totalPoints = geometry.grid3x3.reduce((sum, n) => sum + n, 0)
  const occupied = geometry.grid3x3.filter((n) => n > 0).length
  const topRowPct = totalPoints > 0
    ? Math.round(((geometry.grid3x3[0] + geometry.grid3x3[1] + geometry.grid3x3[2]) / totalPoints) * 100)
    : 0
  const durationMs = Math.max(0, Math.round(num(data.durationMs, 0)))
  const context = {
    steps: stats.totalActions, clicks: stats.clicks, drags: stats.drags, scrolls: stats.scrolls,
    keyActions: stats.keyActions, a11yActions: stats.a11yActions, bonks: stats.bonks,
    userInterrupts: stats.userInterrupts, distancePx: stats.distancePx, windowCount: stats.windowCount,
    primaryApp, firstApp, lastApp, hotLabel: hotspots[0]?.label || '画布中央',
    moodText: MOOD_TEXT[mood], engineLabel: engineLabelText,
    durationText: Math.max(1, Math.round(durationMs / 1000)) + ' 秒',
    pattern: geometry.pattern, patternLabel: geometry.patternLabel, dominantZone: geometry.dominantZone,
    slackingScore: geometry.slackingScore, slackingRank: geometry.slackingRank,
    grid3x3: geometry.grid3x3, topRowPct, occupied,
  }
  const titlePrefix = stats.userInterrupts > 0
    ? '被主人抢走鼠标的'
    : pick(PATTERN_TITLE_A[geometry.pattern] || TITLE_A_GENERAL, fnv1a(id + ':a'))
  const title = titlePrefix + pick(TITLE_B, fnv1a(id + ':b')) + pick(TITLE_C, fnv1a(id + ':c'))
  const openers = CRITIQUE_OPENERS[geometry.pattern] || CRITIQUE_OPENERS['minimalist']
  const critique = pick(openers, fnv1a(id + ':open'))(context)
    + pick(CRITIQUE_RANKS, fnv1a(id + ':rank'))(context)
    + '，' + pick(CRITIQUE_TAILS, fnv1a(id + ':tail'))(context) + '。'
    + pick(CRITIQUE_EXTRAS, fnv1a(id + ':extra'))(context)
  const badges = buildBadges(stats, seed)
  const whaleLines = buildWhaleLines(context, id)
  const previewStrokes = sampleStrokes(events.filter((ev) => ev.hasCoord && Number.isFinite(ev.nx) && Number.isFinite(ev.ny)), Number.isInteger(opts.maxPreview) ? Math.max(1, Math.min(MAX_PREVIEW_STROKES, opts.maxPreview)) : MAX_PREVIEW_STROKES)

  const detailEvents = events.map((ev, index) => ({
    seq: index + 1,
    t: num(ev.t, 0),
    durationMs: num(ev.durationMs, 0),
    adapter: ev.adapter || 'unknown',
    engine: ev.engine || 'desktop',
    kind: ev.kind || 'other',
    rawMethod: ev.rawMethod || 'unknown',
    windowId: ev.windowId || '',
    appName: ev.appName || '',
    hasCoord: ev.hasCoord === true,
    nx: ev.hasCoord && Number.isFinite(ev.nx) ? round4(ev.nx) : null,
    ny: ev.hasCoord && Number.isFinite(ev.ny) ? round4(ev.ny) : null,
    toNx: Number.isFinite(ev.toNx) ? round4(ev.toNx) : null,
    toNy: Number.isFinite(ev.toNy) ? round4(ev.toNy) : null,
    deltaX: num(ev.deltaX, 0),
    deltaY: num(ev.deltaY, 0),
    charCount: num(ev.charCount, 0),
    isError: ev.isError === true,
    errorCode: ev.errorCode || '',
    whaleMood: moodForEvent(ev),
    caption: typeof ev.caption === 'string' && ev.caption !== '' ? ev.caption : '大肥鱼做了个小动作',
  }))

  const selectedMeta = selectedWindow === 'all' ? null : windowMap.get(selectedWindow)
  let aspectRatio = 16 / 9
  if (selectedMeta && selectedMeta.width > 0 && selectedMeta.height > 0) {
    aspectRatio = selectedMeta.width / selectedMeta.height
  } else if (windows.length > 0 && windows[0].width > 0 && windows[0].height > 0) {
    aspectRatio = windows[0].width / windows[0].height
  }
  aspectRatio = Math.min(3, Math.max(0.3, round4(aspectRatio)))

  return {
    id,
    sessionTitle: data.sessionTitle || '未命名的大肥鱼画室',
    title, critique, engine, engineLabel: engineLabelText, adapters,
    createdAt: num(data.createdAt, Date.now()), durationMs,
    paletteHint, mood, badges, stats, previewStrokes, geometry,
    windows, selectedWindow, aspectRatio, hotspots, whaleLines, events: detailEvents,
    paletteLabel: PALETTE_LABEL[paletteHint], moodLabel: MOOD_LABEL[mood],
    warnings: Array.isArray(data.warnings) ? data.warnings : [],
  }
}

/** 从完整策展结果生成画廊摘要（严格白名单字段）。 */
export function toPaintingSummary(painting) {
  const p = isObject(painting) ? painting : {}
  return {
    id: p.id, title: p.title, sessionTitle: p.sessionTitle, critique: p.critique,
    engine: p.engine, engineLabel: p.engineLabel, adapters: Array.isArray(p.adapters) ? p.adapters : [],
    createdAt: p.createdAt, durationMs: p.durationMs, paletteHint: p.paletteHint, mood: p.mood,
    badges: Array.isArray(p.badges) ? p.badges : [],
    stats: isObject(p.stats) ? p.stats : {},
    geometry: isObject(p.geometry) ? p.geometry : computeGeometry([], { totalActions: 0 }),
    previewStrokes: Array.isArray(p.previewStrokes) ? p.previewStrokes : [],
  }
}

/**
 * 合并多幅作品为「合体大作」。
 * @param {object[]} paintings
 * @param {object} [options] { maxLayers, maxStrokesPerLayer }
 */
export function curateMosaic(paintings, options = {}) {
  const opts = isObject(options) ? options : {}
  const list = Array.isArray(paintings) ? paintings.filter(isObject) : []
  const maxLayers = Number.isInteger(opts.maxLayers) ? Math.max(1, Math.min(40, opts.maxLayers)) : 20
  const maxStrokesPerLayer = Number.isInteger(opts.maxStrokesPerLayer) ? Math.max(1, Math.min(60, opts.maxStrokesPerLayer)) : 36
  const selected = list.slice(0, maxLayers)
  let totalStrokes = 0
  let totalDistancePx = 0
  let totalBonks = 0
  const cells = new Map()
  const layers = selected.map((p) => {
    const sourceStrokes = Array.isArray(p.previewStrokes) ? p.previewStrokes.filter((s) => isObject(s) && Number.isFinite(Number(s.nx)) && Number.isFinite(Number(s.ny))) : []
    let strokes = sourceStrokes.map((s) => ({
      kind: s.kind || 'move', nx: round4(Math.min(1, Math.max(0, Number(s.nx)))), ny: round4(Math.min(1, Math.max(0, Number(s.ny)))),
      toNx: s.toNx === null || s.toNx === undefined || !Number.isFinite(Number(s.toNx)) ? null : round4(Number(s.toNx)),
      toNy: s.toNy === null || s.toNy === undefined || !Number.isFinite(Number(s.toNy)) ? null : round4(Number(s.toNy)),
      isError: s.isError === true,
    }))
    if (strokes.length > maxStrokesPerLayer) {
      const sampled = []
      const step = strokes.length / maxStrokesPerLayer
      for (let i = 0; i < maxStrokesPerLayer; i += 1) sampled.push(strokes[Math.min(strokes.length - 1, Math.floor(i * step))])
      strokes = sampled
    }
    totalStrokes += strokes.length
    const stats = isObject(p.stats) ? p.stats : {}
    totalDistancePx += num(stats.distancePx, 0)
    totalBonks += num(stats.bonks, 0)
    for (const s of strokes) {
      const gx = Math.min(9, Math.max(0, Math.floor(s.nx * 10)))
      const gy = Math.min(9, Math.max(0, Math.floor(s.ny * 10)))
      const key = gx + ':' + gy
      cells.set(key, (cells.get(key) || 0) + 1)
    }
    return {
      id: p.id || 'layer', title: p.title || '无名画作', engine: p.engine || 'desktop',
      paletteHint: p.paletteHint || 'ocean', strokes,
    }
  })
  const hotspots = [...cells.entries()].map(([key, count]) => {
    const [gx, gy] = key.split(':').map(Number)
    return { nx: round4((gx + 0.5) / 10), ny: round4((gy + 0.5) / 10), count }
  }).sort((a, b) => b.count - a.count || a.ny - b.ny || a.nx - b.nx).slice(0, 10)
  const seed = fnv1a('mosaic|' + selected.map((p) => p.id || '').join(',') + '|' + totalStrokes)
  const title = selected.length === 0
    ? '一张还没落笔的空白合体画纸'
    : '《' + pick(['亿万笔触的', '群鱼乱舞的', '史诗级抽象', '跨会话联名的', '肥鱼全家福式'], seed) + '合体大作》'
  const critique = selected.length === 0
    ? '大肥鱼把 ' + list.length + ' 幅画叠在一起，结果发现画纸还是空的——快先去操控电脑让它涂两笔吧！'
    : '大肥鱼把最近 ' + selected.length + ' 幅画作叠成一张合体大作：共 ' + totalStrokes + ' 道精选笔触、游动 ' + Math.round(totalDistancePx) + ' 像素、碰壁 ' + totalBonks + ' 次，' + pick(['抽象得让美术馆馆长沉默', '乱中有序，颇有大师风范', '每一笔都写着「我很努力」', '远看像星空，近看像猫抓板'], seed) + '。'
  return {
    title, critique, sessionCount: layers.length, totalStrokes,
    totalDistancePx: Math.round(totalDistancePx), totalBonks, layers, hotspots,
  }
}

export { fnv1a, PALETTES, MAX_PREVIEW_STROKES }
