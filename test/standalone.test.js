'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createSession } = require('../src/session')
const { createVoyage } = require('../src/voyage')
const { queryGame } = require('../src/game')
const { capabilities } = require('../src/capabilities')

function sample() {
  return {
    plugins: [], misc: { canNotify: true }, sortie: { sortieMapId: 64, currentNode: 3 },
    fcd: { map: { '6-4': { route: { 1: ['M', 'K'], 2: ['K', 'J'] } } } },
    const: {
      $ships: { 41: { api_name: '飛龍改三', api_fuel_max: 50, api_bull_max: 40 }, 42: { api_name: '玉波' } },
      $equips: { 1: { api_name: '試作装備' } }, $maps: { 64: { api_maparea_id: 6, api_no: 4 } },
      $missions: { 5: { api_id: 5, api_disp_no: '05', api_use_fuel: 0.5, api_use_bull: 0 } },
    },
    info: {
      basic: { api_member_id: '33333', api_level: 68, api_nickname: 'SECRET' },
      quests: { activeQuests: { 1042: { detail: { api_state: 2 } }, 1004: { detail: { api_state: 2 } } },
        records: { 1042: { goal: { description: 'S', count: 1, required: 2 } } } },
      ships: { 10: { api_id: 10, api_ship_id: 41, api_slot: [28], api_slot_ex: 29, api_cond: 35,
        api_nowhp: 10, api_maxhp: 50, api_lv: 99, api_fuel: 30, api_bull: 40 } },
      fleets: [{ api_id: 1, api_ship: [10, -1, -1, -1, -1, -1] }],
      equips: Object.fromEntries([28, 29, 30, 31].map(api_id => [api_id, { api_id, api_slotitem_id: 1 }])),
      airbase: [{ api_plane_info: [{ api_slotid: 30 }] }], resources: [300, 200, 100, 50],
    },
  }
}

function setup(t, config = {}) {
  const directory = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'poi-independent-'))
  const state = sample()
  const events = new EventTarget()
  const test = { state, directory, events, sent: [], calls: 0 }
  const session = createSession({
    store: { getState: () => state, subscribe(fn) { test.notify = fn; return () => {} } },
    config: new Map(), directory, version: '12.0.1', events,
    bridge(api) {
      test.api = api
      return { connect() {}, close() {}, async send(s) { test.sent.push(s); await test.onSend?.(api); return 'ok' } }
    },
    lookup: async () => { test.calls++; throw Error('offline') }, ...config,
  })
  test.session = session
  test.fire = (route, body, postBody) => events.dispatchEvent(new CustomEvent('game.response',
    { detail: { path: '/kcsapi/' + route, body, postBody } }))
  t.after(() => {
    session.dispose()
    fs.rmSync(directory, { recursive: true, force: true })
  })
  return test
}

test('zero plugins: offline B214 resolves independently and overlaps only active unfinished quests', async t => {
  const ctx = setup(t)
  const { session, state } = ctx
  assert.equal(session.snapshot().plugins.length, 0)
  const run = []
  ctx.onSend = ({ onTool }) => {
    for (const section of ['catalog', 'questPlan', 'quests', 'routes']) {
      run.push(onTool('poi_game', { section, search: section === 'routes' ? '6-4' : 'Ｂ２１４' }))
    }
  }
  await session.send('离线，任务 B214 的 6-4 如何组队？')
  assert.equal(ctx.calls, 0)
  assert.match(ctx.sent[0], /飛龍改三/)
  assert.doesNotMatch(ctx.sent[0], /SECRET|33333|插件未安装|接口异常/)
  assert.equal(run[0].items[0].id, 1042)
  assert.ok(run[0].items[0].prerequisites.includes('F139'))
  assert.match(run[0].items[0].rewards, /勋章/)
  const plan = run[1].items[0]
  assert.equal(plan.status, '进行中')
  assert.equal(plan.progress[0].missing, 1)
  assert.ok(plan.together.some(row => row.includes('B196') && row.includes('6-4')))
  assert.equal(run[2].items[0].wikiId, 'B214')
  assert.deepEqual(run[3].items[0].edges, ['M→K', 'K→J'])
  assert.match(run[3].items[0].special, /空母/)
  state.info.quests.activeQuests[1004].detail.api_state = 3
  assert.deepEqual(session.readLocal({ section: 'questPlan', search: '1042' }).items[0].together, [])
  await session.send('核对任务B214')
  assert.equal(ctx.calls, 1)
  assert.match(ctx.sent.at(-1), /飛龍改三/)
  assert.doesNotMatch(ctx.sent.at(-1), /插件未安装/)
  assert.ok(!session.snapshot().messages.at(-2).progress.steps.some(s => /插件未安装/.test(s.detail)))
})

test('official page projection ignores raw bodies, refreshes, and forgets on game start or account change', t => {
  const { state, fire, session, notify, events } = setup(t)
  const read = () => session.readLocal({ section: 'questPage' })
  assert.equal(read().total, 0)
  const quest = { api_no: 1042, api_state: 1, api_token: 'SECRET', api_title: 'テスト', api_detail: 'Cookie: SECRET' }
  const show = () => fire('api_get_member/questlist', { api_list: [quest, -1, null], other: 'SECRET' })
  show()
  assert.equal(read().items[0].wikiId, 'B214')
  assert.equal(read().items[0].status, '未接')
  assert.doesNotMatch(JSON.stringify(read()), /SECRET|api_token/)
  fire('api_req_quest/start', {})
  assert.equal(read().total, 0)
  show()
  state.info.basic.api_member_id = '44444'
  notify()
  fire('api_port/port', { api_basic: { api_member_id: 44444 } })
  assert.equal(read().total, 0)
  assert.match(session.readLocal({ section: 'questPlan' }).note, /切换/)
  show()
  assert.equal(read().total, 1)
  events.dispatchEvent(new Event('game.start'))
  assert.equal(read().total, 0)
})

test('game events populate six bounded local logs with no disk writes by default', t => {
  const { session, fire, directory } = setup(t)
  const read = historyType => session.readLocal({ section: 'history', historyType }).items
  fire('api_req_sortie/battleresult', { api_win_rank: 'S', api_get_ship: { api_ship_id: 42 }, payload: 'SECRET' })
  fire('api_req_mission/result', { api_quest_name: '海上護衛任務', api_clear_result: 2, api_get_material: [1, 2, 3, 4, 'SECRET'] })
  fire('api_req_kousyou/createitem', { api_create_flag: 1, api_get_items: [{ api_slotitem_id: 1 }] },
    { api_item1: '10', api_item2: '20', api_item3: '30', api_item4: '40', api_token: 'SECRET' })
  fire('api_req_kousyou/getship', { api_ship: { api_ship_id: 41 } })
  fire('api_req_kousyou/destroyship', {}, { api_ship_id: '12,25' })
  assert.equal(read('attack')[0].map, '6-4')
  assert.equal(read('attack')[0].drop, '玉波')
  assert.equal(read('resource')[0].fuel, 300)
  assert.deepEqual(read('mission')[0].gained, [1, 2, 3, 4])
  assert.equal(read('createship')[0].ship, '飛龍改三')
  assert.deepEqual(read('createitem')[0].recipe, [10, 20, 30, 40])
  assert.equal(read('retirement')[0].count, 2)
  assert.doesNotMatch(JSON.stringify([read('mission'), read('attack'), read('createitem')]), /SECRET/)
  for (let i = 0; i < 310; i++) fire('api_req_combined_battle/battleresult', { api_win_rank: 'A' })
  assert.equal(session.readLocal({ section: 'history' }).total, 300)
  assert.equal(read('resource').length, 1)
  assert.deepEqual(fs.readdirSync(directory), [])
  session.clearVoyage()
  assert.equal(read('attack').length, 0)
})

test('voyage storage uses an independent account key and preference, encrypted at rest, no cross-account replay', t => {
  const ctx = setup(t)
  const keys = new Map()
  const safe = { isEncryptionAvailable: () => true,
    encryptString(key) { const id = randomUUID(); keys.set(id, key); return Buffer.from(id) },
    decryptString(value) { return keys.get(value.toString()) },
  }
  const { directory, state } = ctx
  const start = id => {
    const log = createVoyage(directory, safe)
    log.bind(id)
    return log
  }
  let log = start('33333')
  const detail = { path: '/kcsapi/api_req_sortie/battleresult', body: { api_win_rank: 'S', api_get_ship: { api_ship_id: 42 } } }
  log.observe(state, detail)
  log.enable(true)
  log.forget()
  assert.equal(start('44444').read({}).total, 0)
  assert.equal(start('33333').read({}).total, 1)
  const dir = path.join(directory, 'voyage')
  for (const name of fs.readdirSync(dir)) assert.doesNotMatch(fs.readFileSync(path.join(dir, name), 'utf8'), /玉波|win_rank|6-4/)
  assert.ok(!fs.existsSync(path.join(directory, 'history')))
  log = start('33333')
  log.enable(false)
  log.observe(state, detail)
  assert.equal(log.read({}).total, 2)
  assert.equal(start('33333').read({}).total, 1)
  log.clear()
  assert.equal(start('33333').read({}).total, 0)
})

test('inventory occupancy, readiness, trial fleets, requirements, daily and weekly improvements use no plugins', () => {
  const state = sample()
  const before = structuredClone(state)
  const read = (section, args = {}) => queryGame(state, { section, ...args })
  assert.equal(read('inventory').items[0].free, 1)
  assert.equal(read('shipStatus').items[0].fleet, 1)
  const calc = queryGame(state, { section: 'fleetAnalysis', shipIds: [10] }, {
    calculate(s, id) {
      assert.deepEqual(s.info.fleets[id - 1].api_ship, [10, -1, -1, -1, -1, -1])
      return { min: 25, max: 30, basic: 20, los: [4, 5, 6, 7] }
    },
  })
  assert.deepEqual(calc.items[0].critical, ['飛龍改三'])
  assert.deepEqual(calc.items[0].los33, [4, 5, 6, 7])
  assert.equal(calc.items[0].airPower.min, 25)
  for (const shipIds of [[10, 10], [], ['10'], Array(7).fill(1)]) assert.throws(() => read('fleetAnalysis', { shipIds }))
  assert.match(read('fleetAnalysis', { shipIds: [999] }).items[0].note, /不完整/)
  const mission = read('missions', { fleetId: 1, search: '5' }).items[0]
  assert.equal(mission.flagshipLevel, 3)
  assert.deepEqual(mission.base, [200, 200, 20, 20])
  assert.equal(mission.estimate.cost.fuel, 25)
  assert.ok(read('improvementToday').total > 0)
  const improvement = read('improvements', { search: '試作装備' })
  assert.equal(improvement.items[0].free, 1)
  assert.match(improvement.source, /备用表/)
  assert.deepEqual(state, before)
})

test('optional records remain available when the built-in log is empty and via explicit plugin queries', t => {
  const { session, state, notify, fire } = setup(t)
  const plugin = 'poi-plugin-akashic-records'
  state.plugins = [{ packageName: plugin, enabled: true, version: '8.3.2' }]
  state.info.basic.api_nickname_id = 11
  state.config = { plugin: { Akashic: { nickNameId: '11' } } }
  state.ext = { [plugin]: { _: { attack: { data: [[Date.now(), '1-1', 'A']] } } } }
  notify()
  assert.equal(session.readLocal({ section: 'history' }).items[0].map, '1-1')
  fire('api_req_sortie/battleresult', { api_win_rank: 'S' })
  assert.equal(session.readLocal({ section: 'history' }).items[0].map, '6-4')
  assert.equal(session.readLocal({ plugin, section: 'attack' }).items[0].map, '1-1')
  state.plugins = []
  notify()
  assert.equal(session.readLocal({ plugin, section: 'attack' }).items, undefined)
})

test('both Wiki lookups default on, respect explicit opt-outs across history and reset in a new chat', async t => {
  let calls = 0
  const ctx = setup(t, { routeLookup: async map => { calls++; return { map } } })
  const { session } = ctx
  const tools = () => capabilities(session.snapshot().access).map(x => x.name)
  assert.ok(tools().includes('poi_wiki') && tools().includes('poi_route'))
  assert.equal(calls, 0)
  let results
  ctx.onSend = async ({ onTool }) => {
    results = await Promise.all(['6-4', '6-4', '6-4?secret', '9-9'].map(map => onTool('poi_route', { map })))
  }
  await session.send('6-4')
  const id = session.snapshot().activeId
  assert.equal(calls, 1)
  assert.ok(results[2].error && results[3].error)
  await session.send('仅本地，不要联网')
  assert.equal(calls, 1)
  assert.ok(results[0].error)
  session.changeAccess('guides', false)
  assert.ok(session.openHistory(id))
  assert.ok(tools().includes('poi_wiki') && !tools().includes('poi_route'))
  await session.send('6-4')
  assert.equal(calls, 1)
  assert.match(results[0].error, /未开放/)
  await session.newChat()
  assert.ok(tools().includes('poi_wiki') && tools().includes('poi_route'))
  assert.ok(session.openHistory(id))
  assert.ok(tools().includes('poi_route'))
  await session.send('再查一次 6-4')
  assert.equal(calls, 2)
  session.changeAccess('game', false)
  assert.ok(!tools().includes('poi_wiki') && !tools().includes('poi_route'))
})
