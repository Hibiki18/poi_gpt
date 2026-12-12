'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { adapters } = require('../src/plugin-fleet')

const ez = adapters.find(a => a.id === 'poi-plugin-ezexped')
const lock = adapters.find(a => a.id === 'poi-plugin-lock-reminder')
const fuel = adapters.find(a => a.id === 'poi-plugin-wheres-my-fuel-gone')

function sample() {
  return {
    config: { plugin: { [lock.id]: { selectedShips: [3, 9001], comment: 'sensitive' } } },
    const: {
      $ships: {
        1: { api_id: 1, api_name: '吹雪', api_yomi: 'ふぶき', api_aftershipid: '2' },
        2: { api_id: 2, api_name: '吹雪改', api_yomi: 'ふぶき', api_fuel_max: 20, api_bull_max: 20 },
        3: { api_id: 3, api_name: '白雪', api_yomi: 'しらゆき' },
        4: { api_id: 4, api_name: '初雪', api_yomi: 'はつゆき' },
        9001: { api_id: 9001, api_name: 'sensitive' },
      },
      $missions: {
        2: { api_id: 2, api_disp_no: '02', api_name: '長距離練習航海', api_time: 30, api_use_fuel: 0.5, api_use_bull: 0 },
        3: { api_id: 3, api_name: '警備任務', api_time: 20 },
      },
    },
    info: {
      basic: { api_member_id: 'sensitive', api_nickname: 'sensitive' },
      fleets: [{ api_id: 2, api_name: 'sensitive', api_mission: [1, 3], api_ship: [12, -1] }],
      ships: {
        12: { api_id: 12, api_ship_id: 2, api_locked: 0, api_lv: 101, api_cond: 50, api_fuel: 20,
          api_bull: 15, api_slot: [21, 22], api_slot_ex: 0, api_name: 'sensitive' },
      },
      equips: { 21: { api_slotitem_id: 193, api_level: 0 }, 22: { api_slotitem_id: 75 } },
    },
    ext: {
      [ez.id]: { _: { ready: true, fleetId: 2, selectedExpeds: { 2: 2 }, gsFlags: { 2: true }, custom: 'sensitive' } },
      [lock.id]: { _: { picture: { list: [3] } } },
      [fuel.id]: { _: { records: [], filters: { title: 'sensitive' } } },
    },
  }
}

test('EZ Exped separates planned and running missions and estimates per-fleet costs and gains', t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'poi-fleet-'))
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }))
  const pluginDir = path.join(tmp, ez.id)
  fs.mkdirSync(path.join(pluginDir, 'assets'), { recursive: true })
  fs.writeFileSync(path.join(pluginDir, 'assets', 'exped-extra-info.json'), JSON.stringify({
    2: { resources: [0, 100, 30, 0], secret: 'sensitive' }, 3: { resources: [0, 'sensitive', 0, 0] },
  }))
  const state = sample()
  const plan = ez.query(state, { section: 'plans', search: '長距離' }, { pluginDir }).items[0]
  assert.equal(plan.id, 2)
  assert.equal(plan.masterId, 2)
  assert.equal(plan.running, 3)
  assert.equal(plan.needResupply, 1)
  assert.equal(plan.drums, 1)
  assert.equal(plan.drumCarriers, 1)
  assert.equal(plan.sparkled, 1)
  assert.deepEqual(plan.cost, { fuel: 8, ammo: 0 })
  assert.deepEqual(plan.estimatedNet, { fuel: -8, ammo: 160, steel: 47, bauxite: 0 })
  assert.doesNotMatch(JSON.stringify(plan), /sensitive/)
  assert.equal(ez.query(state, { section: 'missions', limit: 1 }, { pluginDir }).nextOffset, 1)
  assert.equal(ez.query(state, { section: 'missions', offset: 1 }, { pluginDir }).items[0].base, undefined)
  assert.equal(ez.query(state, { section: 'plans' }, { pluginDir: tmp }).items[0].estimatedNet, undefined)
  state.ext[ez.id]._.ready = false
  assert.match(ez.query(state, { section: 'plans' }).note, /初始化/)
})

test('lock reminder uses remodel families, custom modes and current lock flags', () => {
  const state = sample()
  const candidates = () => lock.query(state, { section: 'candidates' }).items.map(row => row.name)
  assert.deepEqual(candidates(), ['初雪'])
  assert.equal(lock.query(state, { section: 'selected' }).total, 1)
  state.config.plugin[lock.id].customNotifyCategory = 'will'
  assert.deepEqual(candidates(), ['白雪'])
  state.info.ships[13] = { api_id: 13, api_ship_id: 1, api_locked: 1 }
  const unlocked = lock.query(state, { section: 'unlocked', search: '吹雪' })
  assert.equal(unlocked.total, 1)
  assert.equal(unlocked.items[0].copies, 2)
  assert.doesNotMatch(JSON.stringify(unlocked), /sensitive/)
})

test('lock reminder supports Redux and cached album shapes and withholds shared data on account change', () => {
  const state = sample()
  state.config.plugin[lock.id].mode = 'picture'
  const query = ctx => lock.query(state, { section: 'candidates' }, { cache: true, ...ctx })
  assert.equal(query().items[0].masterId, 4)
  state.ext[lock.id]._.picture.list = { 1: [{ api_table_id: [4], comment: 'sensitive' }] }
  assert.equal(query().items[0].masterId, 3)
  assert.equal(query({ changedAccount: true }).items, undefined)
  assert.equal(query({ cache: false }).items, undefined)
  assert.doesNotMatch(JSON.stringify(query()), /sensitive/)
})

test('fuel records preserve FASB order, isolate map ranks and never return annotations or account IDs', () => {
  const state = sample()
  const record = {
    time: 1700000000000, map: { id: '7-3', name: 'sensitive' },
    fleet: [{ id: 12, consumption: [1, 2, 3, 4, 5, 6], bucket: true }],
    supports: [{ consumption: [7, 8, 0, 9] }], title: 'sensitive',
    airbase: { sortie: [10, 11, 0, 0], resupply: [3, 0, 0, 5], destruction: [0, 0, 0, 4], jetAssault: [0, 0, 2, 0] },
  }
  state.ext[fuel.id]._.records = [record, { ...record, time: record.time + 1000 },
    { ...record, map: { id: '7-3', rank: 4 } }, { ...record, map: { id: 'sensitive' } }]
  const results = fuel.query(state, { section: 'records', search: '7-3', offset: 1, limit: 1 })
  assert.equal(results.total, 3)
  assert.equal(results.nextOffset, 2)
  assert.equal(results.items[0].at, '2023-11-15T07:13:21.000+09:00')
  const maps = fuel.query(state, { section: 'maps' })
  assert.deepEqual(maps.items[1], { map: '7-3', rank: undefined, sorties: 2, fuel: 50, ammo: 42, steel: 26, bauxite: 42, buckets: 2 })
  assert.equal(maps.items[0].sorties, 1)
  assert.doesNotMatch(JSON.stringify([results, maps]), /sensitive/)
  assert.equal(fuel.query(state, { section: 'maps' }, { changedAccount: true }).items, undefined)
  state.info.basic = {}
  assert.equal(fuel.query(state, { section: 'maps' }).items, undefined)
})
