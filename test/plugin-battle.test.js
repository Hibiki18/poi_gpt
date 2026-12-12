'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { adapters } = require('../src/plugin-battle')

const adapter = suffix => adapters.find(a => a.id === 'poi-plugin-' + suffix)
const query = (id, state, section, args = {}, context = {}) =>
  adapter(id).query(state, { section, offset: 0, limit: 10, ...args }, context)
const secretFree = data => assert.doesNotMatch(JSON.stringify(data), /SECRET|api_token|accountId/)

test('all battle and subtitle sections handle absent data', () => {
  for (const a of adapters) {
    for (const section of Object.keys(a.sections)) {
      const result = a.query({}, { section }, {})
      assert.equal(result.total, 0)
      secretFree(result)
    }
  }
})

test('Prophet 9.3.3 displays safe projections, never raw ship data or stale port results', () => {
  const battle = {
    sortieState: 2, isBattleEnded: false, hasEnteredNightBattle: true,
    mainFleet: [null, { id: 11, maxHP: 15, nowHP: 6, damage: 80, isMvp: true,
      raw: { api_token: 'SECRET' }, items: ['SECRET'] }],
    enemyFleet: [{ id: 1510, hpUnknown: true, nowHP: 999, maxHP: 12 }],
    fFormation: 'Line Ahead', eFormation: 'SECRET', airControl: 'Air Supremacy', airForce: [52, 8, 40, 38],
    result: { rank: 'S', details: 'SECRET' },
  }
  const state = {
    const: { $ships: { 11: { api_name: '吹雪' } } },
    ext: { 'poi-plugin-prophet': { _: { battle, history: { practice: { title: 'SECRET' } } } } },
  }
  const status = query('prophet', state, 'status')
  assert.equal(status.rank, 'S')
  assert.equal(status.air.friendlyLost, 8)
  assert.equal(status.friendlyFormation, 'Line Ahead')
  const rows = query('prophet', state, 'fleets')
  assert.equal(rows.total, 2)
  assert.equal(rows.items[0].name, '吹雪')
  assert.equal(rows.items[0].position, 2)
  assert.equal(rows.items[0].mvp, true)
  assert.equal(rows.items[1].hp, undefined)
  secretFree([status, rows])
  assert.equal(query('prophet', state, 'fleets', {}, { changedAccount: true }).total, 0)
  battle.sortieState = 0
  assert.equal(query('prophet', state, 'status').rank, undefined)
  assert.equal(query('prophet', state, 'fleets').total, 1)
})

test('Battle Detail 6.0.7 requires cache permission and blocks cross-account reads', () => {
  const indexes = [
    { id: 'SECRET', time_: Date.UTC(2026, 0, 1), map: '1-1', route_: 2, route: 'A-B (2)', rank: 'SS', desc: 'SECRET' },
    { map: '', desc: 'SECRET', rank: 'A' },
    { map: 'SECRET', route: 'SECRET', rank: 'SECRET', time_: 'SECRET' },
  ]
  const ext = { indexes, sortieIndexes: { toArray: () => [{ indexes: indexes.slice(0, 1) }] } }
  const state = { ext: { 'poi-plugin-battle-detail': { _: ext } } }
  const read = (section, context, args) => query('battle-detail', state, section, args, context)
  assert.equal(read('battles', {}).total, 0)
  assert.equal(read('battles', { cache: true, changedAccount: true }).total, 0)
  const battles = read('battles', { cache: true })
  const sorties = read('sorties', { cache: true })
  assert.equal(battles.items[0].timeJST, '2026-01-01T09:00:00.000+09:00')
  assert.equal(battles.items[0].route, 'A-B (2)')
  assert.equal(battles.items[1].map, '演习')
  assert.equal(sorties.items[0].routeIds, '2')
  assert.equal(sorties.items[0].ranks, 'SS')
  assert.equal(read('battles', { cache: true }, { search: '1-1' }).total, 1)
  ext.ui = { battle: {
    type: 'Pratice', map: [], desc: 'SECRET', packet: [{ api_token: 'SECRET' }],
    fleet: { main: [{ api_ship_id: 11, api_lv: 29, api_member_id: 'SECRET',
      poi_slot_ex: { api_slotitem_id: 42, api_level: 2, api_name: 'SECRET' } }] },
  } }
  const selected = read('selected', { cache: true })
  assert.equal(selected.map, '演习')
  assert.equal(selected.items[0].equips[0].extra, true)
  assert.equal(selected.items[0].equips[0].id, 42)
  secretFree([battles, sorties, selected])
})

test('Map HP 6.3.0 accounts for EO visibility, gauge fallbacks, rank and threshold', () => {
  const state = {
    const: { $maps: { 11: { api_required_defeat_count: 3 }, 15: { api_required_defeat_count: 5 },
      991: { api_max_maphp: 600 }, 992: { api_max_maphp: 500 } } },
    info: { maps: {
      11: { api_id: 11, api_defeat_count: 1 },
      12: { api_id: 12 },
      15: { api_id: 15, api_cleared: 1 },
      991: { api_id: 991, api_eventmap: { api_now_maphp: 300, api_selected_rank: 4, data: 'SECRET' } },
      992: { api_id: 992, api_eventmap: {}, api_cleared: 1 },
    } },
    config: { plugin: { maphp: { limits: { 991: 300, 992: 'SECRET' }, ignored: 'SECRET' } } },
  }
  const shown = query('map-hp', state, 'visible')
  assert.equal(shown.total, 3)
  assert.equal(shown.items[0].remaining, 2)
  assert.equal(shown.items[1].atOrBelowThreshold, true)
  assert.equal(shown.items[1].percent, 50)
  assert.equal(shown.items[1].difficulty, '甲')
  assert.equal(shown.items[2].remaining, 0)
  assert.equal(query('map-hp', state, 'all').total, 4)
  const context = { changedAccount: true, refreshed: new Set() }
  assert.equal(query('map-hp', state, 'visible', {}, context).total, 0)
  context.refreshed.add('/kcsapi/api_get_member/mapinfo')
  assert.equal(query('map-hp', state, 'visible', {}, context).total, 3)
  secretFree(shown)
})

test('Subtitle 1.6.0 reads only supported locale dictionaries and projects numeric voice keys', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'poi-quote-'))
  const bundled = path.join(root, 'data')
  const update = path.join(root, 'poi-plugin-subtitle', 'i18n')
  const dirs = [root, bundled, path.dirname(update), update]
  const files = []
  for (const dir of dirs.slice(1)) fs.mkdirSync(dir)
  t.after(() => {
    for (const file of files) fs.unlinkSync(file)
    for (const dir of dirs.reverse()) fs.rmdirSync(dir)
  })
  const put = (dir, name, text) => {
    const file = path.join(dir, name + '.json')
    files.push(file)
    fs.writeFileSync(file, JSON.stringify({ version: '12345', 11: {
      1: text, 2: 'api_token=SECRET', 3: { token: 'SECRET' }, 4: '第二行', 141: '联合舰队', memo: 'SECRET',
    }, other: { 1: 'SECRET' } }))
  }
  put(bundled, 'zh-CN', '安装包')
  put(update, 'zh-CN', '已更新')
  put(root, 'private', 'SECRET')
  const state = { const: { $ships: { 11: { api_name: '吹雪' } } }, config: { plugin: { subtitle: { locale: 'zh-CN' } } } }
  const read = (section, args, appData = root) =>
    query('subtitle', state, section, args, { appData, pluginDir: root })
  const items = read('quotes', { search: '吹雪' })
  assert.equal(items.total, 3)
  assert.equal(items.items[0].text, '已更新')
  assert.equal(read('quotes', { search: '11', limit: 1 }).nextOffset, 1)
  assert.equal(read('zh-CN', { search: '联合舰队' }).items[0].voice, 141)
  assert.equal(read('zh-CN', {}, null).items[0].text, '安装包')
  assert.equal(read('en-US').total, 0)
  secretFree([items, read('../private'), read('../../private')])
})
