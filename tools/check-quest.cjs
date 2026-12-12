'use strict'

// Opt-in smoke test with zero plugins and two public Wiki pages.
// No real player data or external model requests are involved.
const assert = require('node:assert/strict')
const path = require('node:path')
const root = process.argv[2] ? path.resolve(process.argv[2]) : path.resolve(__dirname, '..')
const { createSession } = require(path.join(root, 'src/session.js'))
const { isWikiUrl } = require(path.join(root, 'src/wiki.js'))
const data = {
  misc: { canNotify: true },
  plugins: [],
  const: { $ships: { 1: { api_name: '飛龍改三' } }, $equips: { 2: { api_name: '試作装備' } } },
  info: {
    basic: { api_member_id: 'fixture-only' },
    quests: { activeQuests: { 1042: { detail: { api_state: 2 } } } },
    ships: { 10: { api_id: 10, api_ship_id: 1, api_lv: 88, api_slot: [20] } },
    equips: { 20: { api_id: 20, api_slotitem_id: 2, api_level: 2 } },
  },
}
async function check() {
  let failure
  const phases = new Set()
  const session = createSession({
    store: { getState: () => data, subscribe: () => () => {} },
    events: new EventTarget(), config: new Map(), version: '12.0.1', directory: root,
    bridge({ tools, onTool, onEvent }) {
      for (const name of ['poi_wiki', 'poi_route']) {
        assert.ok(tools.some(tool => tool.name === name), 'Missing default tool: ' + name)
      }
      return {
        connect: () => onEvent({ type: 'ready', model: 'fixture' }), close() {}, listModels: async () => [],
        async send(input) {
          try {
            const ref = JSON.parse(input.substring(input.lastIndexOf('\n') + 1))
            assert.equal(ref.local.id, 1042)
            assert.equal(ref.local.wikiId, ref.wiki.code)
            assert.match(ref.local.name, /飛龍改三/)
            assert.match(ref.wiki.name, /飛龍改三/)
            assert.match(ref.wiki.condition, /6-4/)
            assert.ok(isWikiUrl(ref.wiki.url))
            assert.doesNotMatch(input, /fixture-only|試作装備/)
            assert.equal((await onTool('poi_wiki', { code: 'B214' })).url, ref.wiki.url)
            const guide = await onTool('poi_route', { map: '6-4' })
            assert.ok(isWikiUrl(guide.url) && guide.branches.some(b => b.from === '出撃' && b.condition.includes('空母系')))
            assert.equal(onTool('poi_game', { section: 'quests', search: 'B214' }).items[0].status, '进行中')
            assert.equal(onTool('poi_game', { section: 'ships', search: '飛龍' }).total, 1)
            assert.equal(onTool('poi_game', { section: 'equipment', search: '試作' }).total, 1)
            onEvent({ type: 'delta', text: 'ok' })
            return 'ok'
          } catch (err) { failure = err; return 'error' }
        },
      }
    },
  })
  try {
    session.subscribe(() => phases.add(session.snapshot().messages[0]?.progress?.phase))
    await session.connect()
    await session.send('帮我设计一个完成任务B214的6-4海域编队')
    if (failure) throw failure
    const { steps, phase } = session.snapshot().messages[0].progress
    assert.equal(phase, '已完成')
    assert.ok([...phases].some(p => p?.startsWith('正在查询 Wiki')))
    assert.ok(phases.has('正在思考') && phases.has('正在撰写回复'))
    assert.equal(steps.length, 6)
    assert.ok(steps.some(s => s.name === 'Wiki · 6-4'))
    assert.ok(steps.every(s => s.status === 'ok'))
    console.log('B214 = 1042 · 无插件环境下核对内置任务库、在线 Wiki、6-4 分歧表、模拟已接任务、舰娘与装备')
  } finally { session.dispose() }
}
check().catch(e => { console.error(e.name, e.code || 'quest lookup failed', e.message); process.exitCode = 1 })
