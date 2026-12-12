'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { pluginCatalog, queryPlugin, versions } = require('../src/plugins')
const { adapters } = require('../src/plugin-inventory')

function setup() {
  const state = {
    plugins: adapters.map(({ id }) => ({
      packageName: id, enabled: true, version: versions[id.slice(11)], pluginPath: 'PRIVATE',
    })),
    ext: {
      'poi-plugin-mo2': { _: { ready: true, fleets: { watchlist: [{ type: 'fleet', fleetId: 1, name: 'PRIVATE' }] } } },
      'poi-plugin-ship-info': { _: { ready: true, bookmark: { PRIVATE: {} } } },
      'poi-plugin-navy-album': { _: { master: { api_mst_ship: [
        { api_id: 7, api_name: 'テスト', api_aftershipid: '8', api_afterfuel: 150, raw: 'PRIVATE' },
        { api_id: 8, api_name: 'テスト改' },
      ], api_mst_shipupgrade: [{ api_current_ship_id: 7, api_drawing_count: 1 }] } } },
    },
    config: { plugin: { ShipInfo: { filters: { minLevel: 15, maxLevel: 450 }, sparkle: [true, false], invalid: 'PRIVATE' } } },
    const: { $ships: { 7: { api_name: 'テスト', api_houg: [1], api_raig: [2], api_tyku: [3], api_souk: [4] } },
      $equips: { 20: { api_name: '試作装備' } } },
    info: {
      ships: { 1: { api_ship_id: 7, api_id: 1, api_cond: 52, api_slot_ex: 9, api_kyouka: [2, 2, 2, 2],
        api_karyoku: [10, 3], api_raisou: [10, 4], api_taiku: [10, 6], api_soukou: [10, 6] } },
      equips: { 9: { api_id: 9, api_slotitem_id: 20, api_level: 3 }, 10: { api_id: 10, api_slotitem_id: 20, api_alv: 6 },
        11: { api_id: 11, api_slotitem_id: 20, api_locked: 1 } },
      airbase: [{ api_plane_info: [{ api_slotid: 10 }] }],
      fleets: [{ api_id: 1, api_ship: [1, -1] }],
    },
  }
  const read = (id, section, args, ctx) => {
    const result = queryPlugin(state, { plugin: 'poi-plugin-' + id, section, ...args }, ctx)
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE/)
    return result
  }
  return { state, read }
}

test('inventory combines expansions, airbases, improvement and proficiency by master ID', () => {
  const { read } = setup()
  const [row] = read('item-info', 'inventory', { search: '試作' }).items
  assert.deepEqual([row.total, row.locked, row.active, row.free], [3, 1, 2, 1])
  assert.deepEqual(row.levels, { '3/0': 1, '0/6': 1, '0/0': 1 })
})

test('ship overview derives modernization and reports saved filters without user labels', () => {
  const { read } = setup()
  const [row] = read('ship-info', 'roster').items
  assert.equal(row.modernization, false)
  assert.deepEqual(row.remaining, [0, 0, 1, 0])
  const filters = read('ship-info', 'filters')
  assert.equal(filters.bookmarkCount, 1)
  assert.equal(filters.minLevel, 15)
  assert.equal(filters.maxLevel, undefined)
  assert.deepEqual(filters.filters.sparkle, [true, false])
})

test('album uses master data and morale watch list excludes custom names and stale accounts', () => {
  const { read } = setup()
  const [row] = read('navy-album', 'ships', { search: '7' }).items
  assert.equal(row.remodel.name, 'テスト改')
  assert.equal(row.remodel.steel, 150)
  assert.equal(row.remodel.blueprint, 1)
  const data = read('mo2', 'watchlist')
  assert.equal(data.items[0].ships[0].morale, 52)
  assert.equal(read('mo2', 'watchlist', {}, { changedAccount: true }).items, undefined)
})

test('only installed, enabled adapters can answer and no unlisted path can be supplied', () => {
  const { state, read } = setup()
  state.plugins[0].enabled = false
  state.plugins[1].version = '0.0.0'
  assert.equal(pluginCatalog(state)[1].versionMismatch, true)
  assert.match(read('ship-info', 'roster').note, /启用/)
  assert.ok(read('mo2', 'watchlist', { pluginDir: 'x' }).error)
  assert.ok(read('mo2', '__proto__').error)
  assert.ok(read('navy-album', 'ships', { limit: 500 }).error)
  assert.ok(read('unknown', 'dump').error)
})
