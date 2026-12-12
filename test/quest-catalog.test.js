'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { queryGame } = require('../src/game')
const { queryPlugin } = require('../src/plugins')

const plugin = 'poi-plugin-quest-info-2'
function sample(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'poi-quest-test-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const pluginPath = path.join(root, 'plugins', 'node_modules', plugin)
  fs.mkdirSync(path.join(pluginPath, 'dist'), { recursive: true })
  const file = path.join(pluginPath, 'dist', 'index.js.map')
  const map = {
    sources: ['../build/kcanotifyGamedata/quests-jp.json', '../build/kcQuestsData/quests-scn.json', 'unknown.ts'],
    sourcesContent: [
      JSON.stringify({
        1: { code: 'B2', name: '例' },
        1042: { code: 'B214', name: '飛龍改三', memo: '風雲・玉波などから二隻', private: 'secret' },
        1043: { code: 'B2140', name: 'Cookie: secret' },
      }),
      JSON.stringify({
        1042: { code: 'B214', name: '飞龙改三', memo2: '6-4 S胜', pre: ['F135', 'F139', 'secret=1'], rewards: '样例奖励' },
        1043: { code: 'B2140', desc: 'https://example.invalid/secret', rewards: { raw: 'secret' } },
      }),
      'throw new Error("secret")',
    ],
  }
  fs.writeFileSync(file, JSON.stringify(map))
  const state = {
    plugins: [{ packageName: plugin, version: '0.15.17', enabled: true, isRead: true, pluginPath }],
    info: { quests: { activeQuests: { 1042: { detail: { api_state: 2, api_member_id: 'secret' } } }, records: { 1042: {} } } },
    ext: { [plugin]: { _: { questList: [{ api_no: 1042, api_state: 1 }] } } },
  }
  const find = search => queryPlugin(state, { plugin, section: 'catalog', search })
  return { state, file, find }
}

test('bundled quest table resolves B214 when the compatibility reducer is absent', t => {
  const { state, find } = sample(t)
  const result = find('Ｂ２１４')
  assert.equal(result.total, 1)
  assert.match(result.source, /公共任务表/)
  const entry = find('b214').items[0]
  assert.deepEqual(result.items[0], entry)
  assert.deepEqual(entry, {
    id: 1042, wikiId: 'B214', name: '飛龍改三', nameZh: '飞龙改三',
    condition: '6-4 S胜', conditionJa: '風雲・玉波などから二隻', prerequisites: ['F135', 'F139'], rewards: '样例奖励',
  })
  assert.equal(find('B2').total, 1)
  assert.equal(find('1042').total, 1)
  assert.equal(find('風雲').items[0].wikiId, 'B214')
  assert.doesNotMatch(JSON.stringify(find('')), /secret|api_member_id|api_state/)
  for (const [section, status] of [['quests', '进行中'], ['questPage', '未接'], ['questRecords', '进行中']]) {
    const record = queryGame(state, { section, search: 'B214' }).items[0]
    assert.equal(record.id, 1042)
    assert.equal(record.wikiId, 'B214')
    assert.equal(record.status, status)
    assert.equal(record.name, '飛龍改三')
  }
  state.info.quests.activeQuests = {}
  assert.equal(queryGame(state, { section: 'quests', search: 'B214' }).total, 0)
  assert.equal(find('B214').total, 1)
})

test('stale or unusable plugin assets fall back to the active compatible table', t => {
  const { state, file, find } = sample(t)
  assert.equal(find('B214').total, 1)
  state.plugins[0].enabled = false
  assert.equal(queryGame(state, { section: 'quests', search: 'B214' }).total, 1)
  assert.equal(queryGame(state, { section: 'catalog', search: 'B214' }).items[0].supplemental, undefined)
  assert.match(find('B214').note, /启用/)
  state.plugins[0].enabled = true
  fs.writeFileSync(file, 'not JSON')
  assert.equal(find('B214').total, 0)
  state.ext['poi-plugin-quest-info'] = { _: { quests: { 1042: { wiki_id: 'B214', condition: '来源于已加载资料' } } } }
  assert.equal(find('B214').items[0].condition, '来源于已加载资料')
})
