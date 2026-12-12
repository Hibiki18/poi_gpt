'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { GAME_SCHEMA, queryGame } = require('../src/game')

const allSections = GAME_SCHEMA.properties.section.enum
const timestamp = Date.UTC(2026, 0, 1, 0, 5)
const end = '2026-01-01T09:05:00.000+09:00'
function fixture() {
  return {
    misc: { canNotify: true },
    config: { plugin: { Akashic: { nickNameId: '880001' } }, proxy: { password: 'secret' } },
    const: {
      $ships: { 11: { api_name: '吹雪', api_stype: 2, api_maxeq: [0, 0] }, 12: { api_name: '白雪' } },
      $shipTypes: { 2: { api_name: '駆逐艦' } },
      $equips: { 1: { api_name: 'テスト装備', api_type: [0, 0, 3] } },
      $equipTypes: { 3: { api_name: 'テスト種別' } },
      $missions: { 5: { api_name: '海上護衛任務', api_disp_no: '05' } },
      $maps: { 11: { api_name: '鎮守府正面海域', api_maparea_id: 1, api_no: 1 } },
      $useitems: { 31: { api_name: '高速修復材' } },
    },
    info: {
      basic: {
        api_member_id: '990001', api_nickname: '演示提督', api_nickname_id: 880001,
        api_level: 50, api_rank: 3, api_max_chara: 100, api_max_slotitem: 400,
        api_token: 'secret', api_comment: 'secret',
      },
      server: { ip: 'secret', id: 3 },
      ships: {
        21: { api_id: 21, api_ship_id: 11, api_lv: 63, api_nowhp: 15, api_maxhp: 15, api_cond: 49,
          api_slotnum: 2, api_slot: [71, -1, -1, -1, -1], api_slot_ex: 72, api_sally_area: 2, api_member_id: '990001' },
        22: { api_id: 22, api_ship_id: 12, api_lv: 1, api_slot_ex: 0, api_slot: [-1, -1] },
      },
      equips: {
        71: { api_id: 71, api_slotitem_id: 1, api_level: 3, api_locked: 1 },
        72: { api_id: 72, api_slotitem_id: 42 },
        73: { api_id: 73, api_slotitem_id: 1, api_alv: 5 },
      },
      resources: [500, 200, 400, 150, 12, 14, 25, 0],
      fleets: [
        { api_id: 1, api_name: 'secret', api_ship: [21, -1], api_mission: [0, 0, 0, 0] },
        { api_id: 2, api_ship: [22, -1], api_mission: [1, 5, timestamp, 0] },
      ],
      repairs: [{ api_id: 1, api_ship_id: 22, api_state: 1, api_complete_time: timestamp }],
      constructions: [{ api_id: 1, api_created_ship_id: 11, api_state: 2, api_complete_time: timestamp }],
      airbase: [{ api_rid: 1, api_area_id: 6, api_plane_info: [{ api_squadron_id: 1, api_slotid: 73, api_count: 18 }] }],
      maps: { 11: { api_id: 11, api_cleared: 1, api_eventmap: { api_selected_rank: 4, api_now_maphp: 0 } } },
      useitems: { 31: { api_count: 14 } },
      quests: {
        activeNum: 1, activeCapacity: 5,
        activeQuests: { 201: { time: timestamp, detail: { api_no: 201, api_title: '敵艦隊を撃破せよ！', api_state: 3 } } },
        records: { 201: { id: 201, battle_win: { description: '勝利', count: 1, required: 1 } }, 210: { id: 210 } },
      },
    },
    battle: { result: { valid: true, rank: 'S', dropShipId: 11, packet: 'secret',
      deckShipId: [21, -1], deckInitHp: [15, -1], deckHp: [12, -1] } },
    sortie: { sortieMapId: '11', sortieStatus: [true, false], spotHistory: [0, 1, 2] },
    ext: {
      'poi-plugin-quest-info': { _: { quests: { 201: { wiki_id: 'Bd1' } } } },
      'poi-plugin-quest-info-2': { _: { questList: [-1, { api_no: 215, api_state: 1 }] } },
      'poi-plugin-akashic-records': { _: {
        attack: { data: [[timestamp, '1-1', 'Boss', '出撃', '勝利S', 'secret', '吹雪']] },
        resource: { data: [[timestamp, '10', '20', '30', '40', '2', '3', '4', '5', 'secret']] },
      } },
    },
  }
}

const read = (section, args = {}) => queryGame(fixture(), { section, ...args })

test('all game projections are read only, tolerate startup, and exclude credentials and identity', () => {
  const state = fixture()
  const before = structuredClone(state)
  for (const section of allSections) {
    const result = queryGame(state, { section })
    assert.doesNotMatch(JSON.stringify(result), /secret|880001|990001|演示提督/)
    assert.match(queryGame(undefined, { section }).source, /尚未确认/)
  }
  assert.deepEqual(state, before)
  const user = queryGame(state, { section: 'account' }, { includeIdentity: true })
  assert.equal(user.memberId, '990001')
  assert.equal(user.nickname, '演示提督')
  assert.doesNotMatch(JSON.stringify(user), /secret|880001/)
  assert.throws(() => read('account', { includeIdentity: true }), TypeError)
  assert.throws(() => read('config'), TypeError)
})

test('each call projects the supplied snapshot and follows poi equipment capacity rules', () => {
  const state = fixture()
  const overview = queryGame(state, { section: 'overview' })
  assert.equal(overview.ships, 2)
  assert.equal(overview.equipment, 2)
  assert.equal(overview.equipmentIncludingExempt, 3)
  assert.equal(overview.resources.buckets, 14)
  assert.equal(overview.resources.improvement, 0)
  state.info.resources[5] = 15
  assert.equal(queryGame(state, { section: 'resources' }).buckets, 15)
  assert.equal(read('items').items[0].name, '高速修復材')
})

test('joins roster IDs to master records, fleet, normal and expansion slots, and airbases', () => {
  const fleet = read('fleets', { fleetId: 1 }).items[0]
  assert.equal(fleet.ships.length, 1)
  assert.equal(fleet.ships[0].name, '吹雪')
  assert.equal(fleet.inSortie, true)
  const ship = read('ships', { search: '駆逐艦' }).items[0]
  assert.equal(ship.slots[0].equipment.stars, 3)
  assert.equal(ship.slots.length, 2)
  assert.equal(ship.extraSlot.id, 72)
  assert.equal(ship.eventTag, 2)
  assert.equal(read('ships', { fleetId: 2 }).items[0].extraSlot, '未开放')
  assert.equal(read('equipment', { search: 'テスト装備' }).total, 2)
  assert.equal(read('equipment', { search: '72' }).items[0].assignedTo.shipId, 21)
  assert.equal(read('equipment', { search: '73' }).items[0].assignedTo.areaId, 6)
  assert.equal(read('airbases').items[0].squadrons[0].equipment.proficiency, 5)
})

test('separates active quests, saved estimates, and optional last quest page', () => {
  const active = read('quests', { search: 'bd1' })
  assert.equal(active.total, 1)
  assert.equal(active.items[0].status, '达成')
  assert.equal(active.items[0].observedAt, end)
  assert.equal(active.items[0].estimatedGoals[0].count, 1)
  assert.equal(read('questRecords').total, 2)
  assert.equal(read('questRecords', { search: '210' }).items[0].status, undefined)
  assert.equal(read('questPage').items[0].status, '未接')
})

test('inventory searches distinguish missing data and a missed Japanese-name filter', () => {
  const state = fixture()
  state.const.$ships[11].api_name = '飛龍改三'
  state.const.$ships[12].api_name = '風雲改二'
  state.const.$equips[1].api_name = '大発動艇'
  const find = (section, search) => queryGame(state, { section, search })
  assert.equal(find('ships', '飛龍改三').items[0].name, '飛龍改三')
  assert.equal(find('ships', '風雲').items[0].name, '風雲改二')
  assert.equal(find('equipment', '大発動艇').total, 2)
  assert.match(find('ships', '飛龍，風雲').note, /分开查/)
  delete state.const.$equips
  assert.match(find('equipment', '大発動艇').note, /名称主数据/)
  delete state.info.ships
  assert.match(find('ships', '飛龍改三').note, /暂无库存数据/)
})

test('projects sortie result, maps, and dock and expedition times with explicit JST offset', () => {
  assert.equal(read('expeditions').items[0].returnsAt, end)
  assert.equal(read('repairs').items[0].ship.name, '白雪')
  assert.equal(read('constructions').items[0].endsAt, end)
  assert.equal(read('sortie').lastBattle.drop, '吹雪')
  assert.deepEqual(read('sortie').lastBattle.estimatedHp, [{ shipId: 21, before: 15, after: 12 }])
  assert.equal(read('sortie').map.currentHp, 0)
  assert.equal(read('maps', { search: '1-1' }).items[0].difficulty, 4)
})

test('Akashic logs require matching owner and handle serialized numbers', () => {
  assert.equal(read('history').items[0].drop, '吹雪')
  const log = read('history', { historyType: 'resource' }).items[0]
  assert.equal(log.fuel, 10)
  assert.equal(log.improvement, 5)
  assert.doesNotMatch(JSON.stringify(log), /secret/)
  const state = fixture()
  state.info.basic.api_nickname_id++
  assert.equal(queryGame(state, { section: 'history' }).total, 0)
  assert.throws(() => read('history', { historyType: '__proto__' }), TypeError)
})

test('partial or malformed caches cannot inject raw objects or URLs through projected fields', () => {
  const state = fixture()
  state.const.$ships[11].api_name = 'https://host.invalid/?api_token=secret'
  state.info.basic.api_level = { token: 'secret' }
  state.info.resources[0] = { nested: 'secret' }
  state.info.quests.activeQuests[201].detail.api_title = 'Cookie: secret'
  state.info.quests.activeQuests[201].detail.api_get_material = [1, { nested: 'secret' }]
  for (const section of allSections) assert.doesNotMatch(JSON.stringify(queryGame(state, { section })), /secret/)
})

test('paginates after filtering, respects budget, and rejects invalid bounds', () => {
  const state = fixture()
  state.const.$equips[1].api_name = '装備'.repeat(40)
  for (let id = 100; id < 160; id++) state.info.ships[id] = { ...state.info.ships[21], api_id: id }
  const args = { section: 'ships', search: '吹雪', limit: 40 }
  const first = queryGame(state, args)
  assert.equal(first.total, 61)
  assert.ok(first.items.length > 0 && first.items.length < 40)
  assert.equal(first.nextOffset, first.items.length)
  const next = queryGame(state, { ...args, offset: first.nextOffset })
  assert.equal(next.items[0].id, first.items.at(-1).id + 1)
  assert.equal(read('ships', { offset: 2 }).nextOffset, null)
  for (const args of [{ offset: -1 }, { limit: 41 }, { search: {} }, { fleetId: 0 }, { limit: 0 }]) {
    assert.throws(() => read('ships', args), TypeError)
  }
})
