import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createSkinsRoutes, discoverCommunitySkins, BUILTIN_SKIN_ID, MAX_COMMUNITY_SKINS } from '../lib/skins.js'

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02])
const WEBP_BYTES = Buffer.from('RIFFxxxxWEBP', 'utf8')
const GIF_BYTES = Buffer.from('GIF89a', 'utf8')

function makeTempRoot() {
  return mkdtempSync(join(tmpdir(), 'dsh-wd-skins-'))
}
function writeAt(file, buf) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, buf)
}
function routeOf(routes, path) { return routes.find((r) => r.path === path) }

test('内置立绘 asset：白名单、PNG 魔数、缓存与安全头', async () => {
  const home = makeTempRoot()
  try {
    const routes = createSkinsRoutes({ dshHome: home })
    const asset = routeOf(routes, '/api/whale-doodle/asset')
    for (const name of ['whale-happy.png', 'whale-busy.png', 'whale-caught.png', 'whale-proud.png']) {
      const res = await asset.handler({ name })
      assert.equal(res.status, 200)
      assert.ok(Buffer.isBuffer(res.body))
      assert.deepEqual([...res.body.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
      assert.equal(res.headers['content-type'], 'image/png')
      assert.equal(res.headers['cache-control'], 'public, max-age=86400')
      assert.equal(res.headers['x-content-type-options'], 'nosniff')
      assert.equal(res.headers['referrer-policy'], 'no-referrer')
    }
    for (const bad of ['', '../package.json', 'whale-happy.png/../x', 'other.png', 'WHALE-HAPPY.PNG', 'assets/whale-happy.png']) {
      const res = await asset.handler({ name: bad })
      assert.equal(res.status, 400)
      assert.equal(res.json.code, 'INVALID_ASSET')
    }
    const missing = await asset.handler({ name: undefined })
    assert.equal(missing.status, 400)
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('skins / skin-asset：只读发现本机社区皮肤并安全返回二进制', async () => {
  const home = makeTempRoot()
  try {
    const nm = join(home, 'profiles', 'profile-1', 'node_modules')
    writeAt(join(nm, 'dsh-whale-widget', 'assets', 'DSniang1.png'), PNG_BYTES)
    writeAt(join(nm, 'dsh-whale-widget', 'assets', 'extra.webp'), WEBP_BYTES)
    writeAt(join(nm, 'dsh-whale-widget', 'assets', 'anim.gif'), GIF_BYTES)
    writeAt(join(nm, 'dsh-whale-widget', 'assets', 'note.txt'), Buffer.from('not image'))
    writeAt(join(nm, 'dsh-whale-widget', 'assets', 'too-big.png'), Buffer.alloc(2 * 1024 * 1024 + 1))
    writeAt(join(nm, 'dsh-whale-doodle', 'assets', 'self.png'), PNG_BYTES)
    writeAt(join(nm, 'other-plugin', 'assets', 'ignored.png'), PNG_BYTES)
    writeAt(join(home, 'plugins', 'dsh-whalebuddy', 'assets', 'friend.webp'), WEBP_BYTES)
    writeAt(join(home, 'profiles', 'profile-2', 'node_modules', 'dsh-whale-extra', 'assets', 'pic.png'), PNG_BYTES)

    const routes = createSkinsRoutes({ dshHome: home })
    const skinsRes = await routeOf(routes, '/api/whale-doodle/skins').handler({})
    assert.equal(skinsRes.status, 200)
    assert.equal(skinsRes.json.ok, true)
    assert.ok(Array.isArray(skinsRes.json.warnings))
    const skins = skinsRes.json.skins
    const builtin = skins.find((s) => s.id === BUILTIN_SKIN_ID)
    assert.ok(builtin)
    assert.equal(builtin.source, 'builtin')
    assert.equal(builtin.plugin, 'dsh-whale-doodle')
    assert.deepEqual(builtin.sprites, {
      happy: 'api/whale-doodle/asset?name=whale-happy.png',
      busy: 'api/whale-doodle/asset?name=whale-busy.png',
      caught: 'api/whale-doodle/asset?name=whale-caught.png',
      proud: 'api/whale-doodle/asset?name=whale-proud.png',
    })
    const ids = skins.map((s) => s.id)
    assert.ok(ids.includes('community:dsh-whale-widget:DSniang1.png'))
    assert.ok(ids.includes('community:dsh-whale-widget:extra.webp'))
    assert.ok(ids.includes('community:dsh-whale-widget:anim.gif'))
    assert.ok(ids.includes('community:dsh-whalebuddy:friend.webp'))
    assert.ok(ids.includes('community:dsh-whale-extra:pic.png'))
    assert.equal(ids.some((id) => id.includes('dsh-whale-doodle')), false)
    assert.equal(ids.some((id) => id.includes('other-plugin')), false)
    assert.equal(ids.some((id) => id.includes('too-big')), false)
    assert.equal(ids.some((id) => id.includes('note')), false)

    const comm = skins.find((s) => s.id === 'community:dsh-whale-widget:DSniang1.png')
    assert.equal(comm.source, 'community')
    assert.equal(comm.plugin, 'dsh-whale-widget')
    const encoded = encodeURIComponent(comm.id)
    for (const key of ['happy', 'busy', 'caught', 'proud']) {
      assert.equal(comm.sprites[key], 'api/whale-doodle/skin-asset?id=' + encoded)
    }

    const skinAsset = routeOf(routes, '/api/whale-doodle/skin-asset')
    const pngRes = await skinAsset.handler({ id: 'community:dsh-whale-widget:DSniang1.png' })
    assert.equal(pngRes.status, 200)
    assert.deepEqual([...pngRes.body], [...PNG_BYTES])
    assert.equal(pngRes.headers['content-type'], 'image/png')
    assert.equal(pngRes.headers['cache-control'], 'no-store')
    assert.equal(pngRes.headers['x-content-type-options'], 'nosniff')
    assert.equal(pngRes.headers['referrer-policy'], 'no-referrer')
    const webpRes = await skinAsset.handler({ id: 'community:dsh-whale-widget:extra.webp' })
    assert.equal(webpRes.headers['content-type'], 'image/webp')
    const gifRes = await skinAsset.handler({ id: 'community:dsh-whale-widget:anim.gif' })
    assert.equal(gifRes.headers['content-type'], 'image/gif')

    const missing = await skinAsset.handler({ id: 'community:no-such:none.png' })
    assert.equal(missing.status, 404)
    assert.equal(missing.json.code, 'NOT_FOUND')
    assert.equal((await skinAsset.handler({ id: '../../package.json' })).status, 404)
    assert.equal((await skinAsset.handler({})).status, 400)
    assert.equal((await skinAsset.handler({ id: BUILTIN_SKIN_ID })).status, 404)
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('skins：最多 12 个社区皮肤且超限带 warning；symlink 文件/目录被拒绝', async () => {
  const home = makeTempRoot()
  try {
    const many = join(home, 'plugins', 'dsh-whale-many', 'assets')
    for (let i = 0; i < 14; i += 1) writeAt(join(many, 'skin-' + String(i).padStart(2, '0') + '.png'), PNG_BYTES)
    let symlinkWorks = true
    try {
      writeAt(join(home, 'plugins', 'dsh-whale-link', 'assets', 'real.png'), PNG_BYTES)
      symlinkSync(join(home, 'plugins', 'dsh-whale-link', 'assets', 'real.png'), join(home, 'plugins', 'dsh-whale-link', 'assets', 'link.png'))
    } catch { symlinkWorks = false }
    const result = discoverCommunitySkins({ dshHome: home })
    assert.equal(result.skins.length, MAX_COMMUNITY_SKINS)
    assert.ok(result.warnings.some((w) => w.includes('12')))
    if (symlinkWorks) {
      assert.equal(result.skins.some((s) => s.id === 'community:dsh-whale-link:link.png'), false)
    }
    const routes = createSkinsRoutes({ dshHome: home })
    const res = await routeOf(routes, '/api/whale-doodle/skins').handler({})
    assert.equal(res.json.skins.length, MAX_COMMUNITY_SKINS + 1)
    assert.equal(res.json.skins[0].id, BUILTIN_SKIN_ID)
  } finally { rmSync(home, { recursive: true, force: true }) }
})
