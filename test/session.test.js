'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createSession } = require('../src/session')

function setup(t, fresh = true, lookup = async () => { throw Error('unexpected lookup') }) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'poi-chat-test-'))
  const data = {
    info: { basic: { api_member_id: '42', api_nickname: 'PRIVATE', api_level: 80 }, fleets: [{ api_id: 1 }], resources: [132] },
    misc: { canNotify: fresh }, ui: {}, plugins: [{ packageName: 'poi-plugin-item-info', enabled: true, version: '6.0.0', pluginPath: 'PRIVATE' }],
  }
  const events = new EventTarget()
  const config = new Map([['poi.content.muted', false]])
  const mock = { data, events, config, count: 0, closed: 0, checks: 0, sent: [] }
  const chat = createSession({
    events, config, directory, version: '12.0.1', lookup,
    store: { getState: () => data, subscribe(fn) { mock.notify = fn; return () => { mock.notify = null } } },
    switchTab: tabInfo => { mock.tab = tabInfo },
    bridge(options) {
      mock.count++
      mock.api = options
      const connect = async () => options.onEvent({ type: 'ready', model: 'fixture', version: '1.0', defaultEffort: mock.defaultEffort })
      return {
        connect,
        async listModels() {
          mock.checks++
          if (mock.noCatalog) throw Error('private provider details')
          return mock.catalog || [{ id: 'fixture', name: 'Default' }, { id: 'alt', name: 'Alt' }]
        },
        send: (text, model, effort) => new Promise((resolve, reject) => {
          mock.sent.push({ text, model, effort })
          connect()
          mock.resolve = resolve
          mock.reject = reject
        }),
        stop: () => mock.reject(Object.assign(Error('stop'), { name: 'AbortError' })),
        close: () => { mock.closed++; mock.reject?.(Error('closed')) },
      }
    },
  })
  mock.chat = chat
  mock.call = (name, args) => mock.api.onTool(name, args)
  t.after(() => {
    chat.dispose()
    fs.rmSync(directory, { recursive: true, force: true })
  })
  return mock
}

function addCatalog(m) {
  const plugin = 'poi-plugin-quest-info-2'
  m.data.plugins = [...m.data.plugins, { packageName: plugin, enabled: true, version: '0.15.17' }]
  m.data.ext = { 'poi-plugin-quest-info': { _: { quests: { 1042: { wiki_id: 'B214', condition: '飛龍改三旗舰' } } } } }
  m.notify()
}
const tick = () => new Promise(resolve => setImmediate(resolve))
const question = '帮我设计一个完成任务B214的6-4海域编队'
const progressOf = m => m.chat.snapshot().messages.findLast(row => row.role === 'user').progress
const wikiResult = {
  code: 'B214', name: '最新鋭改装空母「飛龍改三」、疾風怒涛！', condition: '6-4 S胜',
  source: '舰娘百科', url: 'https://zh.kcwiki.cn/wiki/%E4%BB%BB%E5%8A%A1#B214', cached: false,
}

test('B214 resolves from public tables before port, without granting access to cached ships', async t => {
  let calls = 0
  const m = setup(t, false, async (args, { onLookup }) => {
    calls++
    assert.deepEqual(args, { code: 'B214' })
    onLookup(args.code, wikiResult.source)
    return wikiResult
  })
  addCatalog(m)
  const phases = new Set()
  m.chat.subscribe(() => phases.add(m.chat.snapshot().messages[0]?.progress?.phase))
  const run = m.chat.send(question)
  await tick()
  assert.equal(m.sent.length, 1)
  assert.match(m.sent[0].text, /飛龍改三旗舰/)
  assert.match(m.sent[0].text, /6-4 S胜/)
  assert.doesNotMatch(m.sent[0].text, /PRIVATE|api_member_id|api_nickname/)
  assert.equal(m.chat.snapshot().messages[0].text, question)
  assert.ok([...phases].some(p => p?.startsWith('正在查询 Wiki')))
  assert.equal(progressOf(m).phase, '正在思考')
  assert.deepEqual(await m.call('poi_wiki', { code: 'b214' }), wikiResult)
  assert.equal(calls, 1)
  assert.match(m.call('poi_game', { section: 'ships' }).error, /母港/)
  m.api.onEvent({ type: 'activity', phase: 'thinking', text: 'private reasoning' })
  m.api.onEvent({ type: 'delta', text: 'reply' })
  assert.equal(progressOf(m).phase, '正在撰写回复')
  m.resolve('reply')
  await run
  const progress = progressOf(m)
  assert.equal(progress.phase, '已完成')
  assert.ok(progress.endedAt >= progress.startedAt)
  assert.deepEqual(progress.steps.map(s => s.status), ['ok', 'ok', 'error'])
  assert.equal(progress.steps[1].url, wikiResult.url)
  assert.doesNotMatch(JSON.stringify(progress), /private reasoning|PRIVATE|6-4 S胜/)
})

test('query results distinguish cache, invalid arguments, missing records, and tool failures', async t => {
  const m = setup(t, true, async () => ({ ...wikiResult, cached: true }))
  addCatalog(m)
  let online = false
  m.chat.subscribe(() => { online ||= !!m.chat.snapshot().messages[0]?.progress?.phase.startsWith('正在查询 Wiki') })
  const run = m.chat.send(question)
  await tick()
  assert.ok(!online)
  assert.match(progressOf(m).steps[1].detail, /缓存/)
  assert.match(m.call('poi_game', { section: 'ships', limit: -99 }).error, /参数/)
  assert.equal(m.call('poi_game', { section: 'equipment' }).total, 0)
  m.api.onEvent({ type: 'toolDone', success: false, reason: '工具请求无效。' })
  m.resolve('ok')
  await run
  const prev = progressOf(m)
  assert.deepEqual(prev.steps.slice(-3).map(s => s.status), ['error', 'notice', 'error'])
  const next = m.chat.send('继续')
  assert.deepEqual(progressOf(m).steps, [])
  assert.equal(m.chat.snapshot().messages[0].progress, prev)
  m.resolve('done')
  await next
})

test('Wiki failure is recoverable, denied lookups and unrelated messages send no network requests', async t => {
  let calls = 0
  const m = setup(t, false, async () => { calls++; throw Error('PRIVATE') })
  addCatalog(m)
  for (const [index, text] of [question, '不要联网，查任务Ｂ２１４', '你好', '查看装备', question].entries()) {
    if (index === 4) m.chat.changeAccess('wiki', false)
    const run = m.chat.send(text)
    await tick()
    assert.equal(calls, 1)
    assert.doesNotMatch(m.sent.at(-1).text, /PRIVATE/)
    if (index === 0) {
      assert.match(m.sent.at(-1).text, /飛龍改三旗舰/)
      assert.equal(progressOf(m).steps[1].status, 'error')
    }
    if (index === 1 || index === 4) assert.match((await m.call('poi_wiki', { code: 'B214' })).error, /未开放/)
    if (index === 4) assert.ok(!m.api.tools.some(x => x.name === 'poi_wiki'))
    m.resolve('ok')
    await run
  }
  assert.equal(calls, 1)
})

test('stopping a pending Wiki download prevents model submission and stale updates', async t => {
  for (const reset of [false, true]) {
    let cancelled = false
    const m = setup(t, true, (args, { signal, onLookup }) => new Promise(resolve => {
      onLookup(args.code, wikiResult.source)
      signal.addEventListener('abort', () => { cancelled = true; resolve(wikiResult) })
    }))
    const run = m.chat.send(question)
    await tick()
    assert.match(progressOf(m).phase, /Wiki/)
    if (reset) m.chat.reset()
    else m.chat.stop()
    await run
    assert.ok(cancelled)
    assert.equal(m.sent.length, 0)
    assert.equal(m.chat.snapshot().busy, false)
    if (reset) assert.equal(m.chat.snapshot().messages.length, 0)
    else assert.equal(progressOf(m).phase, '已停止')
  }
})

test('visible panels and new chats test the connection without sending a message', async t => {
  const m = setup(t)
  m.chat.setVisible(false)
  assert.equal(m.count, 0)
  m.chat.setVisible(true)
  m.chat.setVisible(true)
  await Promise.resolve()
  assert.equal(m.count, 1)
  assert.equal(m.checks, 1)
  assert.equal(m.chat.snapshot().status, 'ready')
  assert.deepEqual(m.chat.snapshot().models, [{ id: 'fixture', name: 'Default' }, { id: 'alt', name: 'Alt' }])
  m.chat.setVisible(false)
  m.chat.setVisible(true)
  assert.equal(m.checks, 2)
  assert.equal(m.count, 1)
  m.chat.reset()
  assert.equal(m.chat.snapshot().status, 'offline')
  assert.equal(m.closed, 1)
  await m.chat.newChat()
  assert.equal(m.count, 2)
  assert.equal(m.chat.snapshot().status, 'ready')
  assert.deepEqual(m.sent, [])
})

test('model selection survives new chats without changing current permissions or losing history', async t => {
  const m = setup(t)
  await m.chat.connect()
  m.chat.selectModel('unlisted')
  assert.equal(m.chat.snapshot().selectedModel, '')
  const a = m.chat.send('first')
  m.resolve('original')
  await a
  m.chat.selectModel('alt')
  assert.equal(m.chat.snapshot().messages.at(-1).text, 'original')
  const b = m.chat.send('second')
  m.chat.selectModel('')
  assert.equal(m.chat.snapshot().selectedModel, 'alt')
  m.resolve('alternative')
  await b
  assert.equal(m.count, 1)
  await m.chat.newChat()
  assert.equal(m.chat.snapshot().messages.length, 0)
  assert.equal(m.chat.snapshot().selectedModel, 'alt')
  m.chat.selectModel('')
  const c = m.chat.send('third')
  m.resolve('default')
  await c
  assert.deepEqual(m.sent.map(r => r.model), ['', 'alt', ''])
})

test('effort is validated and remembered separately for each model across new chats', async t => {
  const m = setup(t)
  m.defaultEffort = 'ultra'
  m.catalog = [
    { id: 'fixture', defaultEffort: 'medium', efforts: ['medium', 'ultra', 'persistent'] },
    { id: 'alt', defaultEffort: 'low', efforts: ['low', 'high'] },
    { id: 'fixed', defaultEffort: '', efforts: [] },
  ]
  const ask = async level => {
    const done = m.chat.send('test')
    assert.equal(m.sent.at(-1).effort, level)
    m.chat.selectEffort('low')
    m.resolve('ok')
    await done
  }
  await m.chat.connect()
  await ask('ultra')
  m.chat.selectEffort('persistent')
  await ask('persistent')
  m.chat.selectModel('alt')
  m.chat.selectEffort('ultra')
  await ask('low')
  m.chat.selectEffort('high')
  await ask('high')
  await m.chat.newChat()
  await ask('high')
  m.chat.selectModel('fixed')
  await ask('')
  m.chat.selectModel('fixture')
  await ask('persistent')
  m.chat.selectEffort('')
  await ask('ultra')
  m.chat.selectModel('alt')
  await ask('high')
  m.catalog[1].efforts = ['low']
  await m.chat.refreshModels()
  await ask('low')
  assert.equal(m.chat.snapshot().selectedEffort, '')
})

test('remembered startup effort is resolved even if a message reconnects the plugin', async t => {
  const m = setup(t)
  m.defaultEffort = 'high'
  m.catalog = [{ id: 'fixture', efforts: ['low', 'high'], defaultEffort: 'high' }]
  await m.chat.connect()
  m.chat.selectEffort('low')
  m.chat.reset()
  const done = m.chat.send('reconnect')
  await Promise.resolve()
  assert.equal(m.sent.at(-1).effort, 'low')
  m.resolve('ok')
  await done
})

test('missing catalog leaves a working connection, retry does not start another thread', async t => {
  const m = setup(t)
  m.noCatalog = true
  await m.chat.connect()
  assert.equal(m.chat.snapshot().status, 'ready')
  assert.match(m.chat.snapshot().modelHint, /重试/)
  m.noCatalog = false
  await m.chat.refreshModels()
  assert.equal(m.chat.snapshot().modelHint, '')
  assert.equal(m.count, 1)
})

test('cache access and identity are independent, changing grants discards the thread', async t => {
  const m = setup(t, false)
  assert.equal(m.count, 0)
  assert.equal(m.chat.readLocal({ section: 'account' }).level, 80)
  const first = m.chat.send('test')
  const args = { section: 'account' }
  assert.match(m.call('poi_game', args).error, /母港/)
  assert.doesNotMatch(JSON.stringify(m.call('poi_plugins', { plugin: 'list' })), /PRIVATE/)
  m.resolve('ok')
  await first
  m.chat.changeAccess('cache', true)
  assert.equal(m.closed, 1)
  assert.deepEqual(m.chat.snapshot().messages, [])
  m.chat.changeAccess('identity', true)
  const second = m.chat.send('test 2')
  assert.equal(m.call('poi_game', args).nickname, undefined)
  m.data.misc.canNotify = true
  m.events.dispatchEvent(new CustomEvent('game.response', { detail: { path: '/kcsapi/api_port/port' } }))
  assert.equal(m.call('poi_game', args).nickname, 'PRIVATE')
  m.resolve('second')
  await second
  m.chat.reset()
  assert.equal(m.chat.snapshot().access.identity, false)
})

test('each tool sees the latest state and account switching invalidates the previous client', async t => {
  const m = setup(t)
  const run = m.chat.send('test')
  const previous = m.api
  const read = () => previous.onTool('poi_game', { section: 'resources' })
  assert.equal(read().fuel, 132)
  m.data.info.resources[0] = 121
  assert.equal(read().fuel, 121)
  previous.onEvent({ type: 'delta', text: 'hello' })
  assert.equal(m.chat.snapshot().messages.at(-1).text, 'hello')
  const change = previous.onTool('poi_change_settings', { changes: [{ key: 'poi.content.muted', value: true }] })
  m.data.info.basic.api_member_id = '43'
  m.notify()
  await run
  assert.equal((await change).status, 'rejected')
  assert.equal(m.chat.snapshot().proposal, null)
  assert.equal(m.closed, 1)
  assert.ok(!JSON.stringify(m.chat.snapshot()).includes('hello'))
  assert.equal(read().status, 'expired')
  assert.throws(() => m.chat.readLocal({ section: 'account' }), /切换/)
  m.events.dispatchEvent(new CustomEvent('game.response', { detail: { path: '/kcsapi/api_port/port' } }))
  assert.equal(m.chat.readLocal({ section: 'account' }).nickname, undefined)
})

test('settings and navigation require local approval, allow rejection and support undo', async t => {
  const m = setup(t)
  const run = m.chat.send('change')
  const key = 'poi.content.muted'
  const ask = () => m.call('poi_change_settings', { changes: [{ key, value: true }] })
  const first = ask()
  assert.equal((await ask()).status, 'busy')
  assert.equal(m.config.get(key), false)
  await m.chat.decide(false)
  assert.equal((await first).status, 'rejected')
  assert.equal(m.config.get(key), false)
  const second = ask()
  await m.chat.decide(true)
  assert.equal((await second).status, 'applied')
  assert.equal(m.config.get(key), true)
  assert.equal((await m.call('poi_show_panel', { tab: 'ship-view', fleet: 3 })).status, 'invalid')
  const show = m.call('poi_show_panel', { tab: 'ship-view', fleet: 1 })
  assert.equal(m.tab, undefined)
  await m.chat.decide(true)
  assert.equal((await show).status, 'applied')
  assert.deepEqual(m.tab, { activeMainTab: 'ship-view', activeFleetId: 0 })
  m.resolve('ok')
  await run
  m.chat.previewUndo()
  assert.equal(m.chat.snapshot().proposal.kind, 'undo')
  await m.chat.decide(true)
  assert.equal(m.config.get(key), false)
})

test('stop, disabled data grants, plugin refresh, and unload leave no live authorization', async t => {
  const m = setup(t)
  m.chat.changeAccess('game', false)
  const run = m.chat.send('first')
  assert.deepEqual(m.api.tools.map(x => x.name), ['poi_browser', 'poi_change_settings', 'poi_show_panel'])
  assert.ok(m.call('poi_plugins', { plugin: 'list' }).error)
  const proposal = m.call('poi_show_panel', { tab: 'settings' })
  m.chat.stop()
  await run
  assert.equal((await proposal).status, 'rejected')
  m.chat.changeAccess('browser', false)
  await m.chat.connect()
  assert.equal(m.api.tools.length, 0)
  m.data.plugins = []
  m.notify()
  assert.equal(m.chat.snapshot().plugins.length, 0)
  m.chat.dispose()
  m.chat.dispose()
  assert.equal(m.notify, null)
  assert.equal(m.closed, 2)
  assert.throws(() => m.chat.readLocal({ section: 'account' }))
})
