'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { adapters } = require('../src/plugin-records')
const byId = Object.fromEntries(adapters.map(adapter => [adapter.id, adapter]))
const questId = 'poi-plugin-quest-info-2'
const logId = 'poi-plugin-akashic-records'
const diaryId = 'poi-plugin-hensei-nikki'
const itemId = 'poi-plugin-item-improvement'
const query = (state, id, section, args, context) => byId[id].query(state, { section, ...args }, context)

function example() {
  const timestamp = Date.UTC(2026, 1, 14)
  const logs = Object.fromEntries(Object.keys(byId[logId].sections).map(name => [
    name, { data: [[timestamp, '測試', '成功', 1, 2, 3, 4, 5, 6, 7, 8, 9, 'secret']], note: 'secret' },
  ]))
  const item = {
    req: [[[true, true, true, true, true, true, true], [1]]],
    resource: [[1, 2, 3, 4], [2, 3, 4, 5, 2, 1], [3, 4, 5, 6, [['useitem_42', 1], [2, 2]]], [4, 4, 5, 5]],
    upgrade: [3, 1], note: 'secret',
  }
  return {
    config: { plugin: {
      Akashic: { nickNameId: '7391130', dataPath: 'secret' },
      'poi-plugin-starcraft': { plans: { 1: { 0: 3, 5: 1, 9: 2, secret: 2 } } },
    } },
    const: {
      $ships: { 1: { api_name: '吹雪' } },
      $equips: { 1: { api_name: '試作装備' }, 2: { api_name: '消費装備' }, 3: { api_name: '更新先' } },
      $useitems: { 42: { api_name: '道具' } },
    },
    info: {
      basic: { api_nickname_id: 7391130, api_member_id: '5812201', api_token: 'secret' },
      equips: { 6: { api_slotitem_id: 1, api_level: 7 }, 10: { api_slotitem_id: 1, api_level: 3 } },
    },
    ext: {
      [questId]: { _: { tabId: '2', questList: [{ api_no: 201, api_title: '任務', api_state: 2, api_member_id: 'secret' }] } },
      'poi-plugin-quest-info': { _: { quests: { 201: { wiki_id: 'Bd1', condition: '出击获胜', notes: 'secret' } } } },
      [logId]: { _: logs },
      [diaryId]: { _: { initStatus: { init: true }, henseiData: { data: {
        secret: { note: 'secret', fleets: [[{ id: '1', lv: 12, saku: 9, slots: [{ id: 1, lv: 6, alv: 1 }] }]] },
      } } } },
    },
    wctf: {
      version: '20240308.0.1',
      items: { 1: { improvement: [item] } },
      arsenal_all: { 1: {} },
      arsenal_weekday: Array.from({ length: 7 }, () => ({ improvements: [[1]] })),
    },
  }
}

test('each adapter tolerates missing sources, reads loaded sections and only returns projected fields', () => {
  const state = example()
  const before = structuredClone(state)
  for (const { id, sections } of adapters) {
    for (const section of Object.keys(sections)) {
      const result = query(state, id, section)
      assert.equal(result.total, 1, id + '/' + section)
      assert.doesNotMatch(JSON.stringify(result), /7391130|5812201|secret/)
      assert.equal(query({}, id, section).total, 0)
    }
  }
  assert.deepEqual(state, before)
})

test('quest-info page remains blocked after account change until a new quest list arrives', () => {
  const state = example()
  const context = { changedAccount: true, refreshed: new Set(['/kcsapi/api_port/port']) }
  assert.equal(query(state, questId, 'page', {}, context).total, 0)
  context.refreshed.add('/kcsapi/api_get_member/questlist')
  const result = query(state, questId, 'page', {}, context)
  assert.equal(result.items[0].wikiId, 'Bd1')
  assert.equal(result.tabId, 2)
  assert.equal(query(state, questId, 'catalog', { search: 'bd1' }).items[0].condition, '出击获胜')
  assert.equal(query(state, questId, 'catalog', { search: 'secret' }).total, 0)
})

test('journal and Akashic snapshots cannot be shared across accounts', () => {
  const state = example()
  const context = { changedAccount: true, refreshed: new Set(['/kcsapi/api_port/port']) }
  assert.equal(query(state, logId, 'mission', {}, context).total, 0)
  assert.equal(query(state, diaryId, 'fleets', {}, context).total, 0)
  assert.deepEqual(query(state, logId, 'mission').items[0].gained, [1, 2, 3, 4])
  state.info.basic.api_nickname_id++
  assert.equal(query(state, logId, 'mission').total, 0)
})

test('journal joins saved master IDs to game data and omits custom titles and notes', () => {
  const state = example()
  const row = query(state, diaryId, 'fleets', { search: '試作' }).items[0]
  assert.equal(row.ships[0].name, '吹雪')
  assert.equal(row.ships[0].slots[0].stars, 6)
  assert.equal(query(state, diaryId, 'fleets', { search: 'secret' }).total, 0)
})

test('item-improvement projects WCTF costs, inclusive star thresholds and the JST schedule', () => {
  const state = example()
  const row = query(state, itemId, 'schedule', { search: '吹雪' }).items[0]
  assert.equal(row.toSix.materials[0].name, '消費装備')
  assert.equal(row.toMax.guaranteedScrews, 6)
  assert.equal(row.toMax.materials[0].name, '道具')
  assert.equal(row.upgrade.name, '更新先')
  const plans = query(state, itemId, 'plans').items[0]
  assert.deepEqual(plans.goals.map(g => g.missing), [1, 0, 2])
  state.wctf.items[1].improvement[0].req[0][1] = false
  assert.equal(query(state, itemId, 'today').items[0].assistants, '无需指定辅助舰')
  assert.equal(query(state, itemId, 'today').databaseVersion, '20240308.0.1')
  state.wctf.items[1].improvement[0].req[0][0].fill(false)
  assert.equal(query(state, itemId, 'today').total, 0)
})
