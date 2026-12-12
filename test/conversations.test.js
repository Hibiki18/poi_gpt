'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { setImmediate: tick } = require('node:timers/promises')
const { createSession } = require('../src/session')
const { createHistory } = require('../src/history')
const { contextMessages } = require('../src/conversations')

const pair = (q, a) => [{ role: 'user', text: q }, { role: 'assistant', text: a }]
const texts = chat => chat.snapshot().messages.map(m => m.text)

// Restart with a fresh session, CLI bridge and history reader each time.
// Only the synthetic key service and the temporary directory survive.
function fixture(t) {
  const directory = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'poi-conversations-test-'))
  const keys = new Map()
  const safeStorage = {
    available: true,
    isEncryptionAvailable() { return this.available },
    encryptString(value) {
      const token = randomUUID()
      keys.set(token, value)
      return Buffer.from(token)
    },
    decryptString: bytes => keys.get(bytes.toString()),
  }
  let current
  function start(owner = '42', fresh = true) {
    current?.dispose()
    const events = new EventTarget()
    const data = {
      info: { basic: { api_member_id: owner, api_nickname: 'SAMPLE_NICK' } },
      misc: { canNotify: fresh }, plugins: [], ui: {},
    }
    const m = { events, requests: [], clients: [] }
    const chat = createSession({
      directory, events, config: new Map(), version: '12.0.1',
      history: createHistory(directory, safeStorage),
      store: { getState: () => data, subscribe(fn) { m.notify = fn; return () => { m.notify = null } } },
      lookup: async () => ({ condition: 'SAMPLE_WIKI' }),
      switchTab() {},
      bridge(api) {
        let rejectTurn
        m.clients.push(api)
        m.api = api
        const connect = async () => api.onEvent({ type: 'ready', model: 'basic', defaultEffort: 'low' })
        return {
          connect,
          listModels: async () => [
            { id: 'basic', efforts: ['low', 'high'] }, { id: 'alt', efforts: ['medium', 'high'] },
          ],
          send(text, model, effort, history) {
            return new Promise((resolve, reject) => {
              m.requests.push({ text, model, effort, history })
              m.resolve = resolve
              m.reject = rejectTurn = reject
              connect()
            })
          },
          stop: () => rejectTurn?.(Object.assign(Error('stopped'), { name: 'AbortError' })),
          close: () => { api.closed = true; rejectTurn?.(Error('closed')) },
        }
      },
    })
    current = m.chat = chat
    m.ask = async (q, a) => {
      const before = m.requests.length
      const pending = chat.send(q)
      await tick()
      assert.equal(m.requests.length, before + 1)
      m.resolve(a)
      await pending
      assert.equal(chat.snapshot().error, '')
      return m.requests.at(-1)
    }
    m.changeAccount = id => { data.info.basic.api_member_id = id; m.notify() }
    m.port = (id = data.info.basic.api_member_id) => events.dispatchEvent(new CustomEvent('game.response', {
      detail: { path: '/kcsapi/api_port/port', body: { api_basic: { api_member_id: id } } },
    }))
    return m
  }
  t.after(() => {
    current?.dispose()
    fs.rmSync(directory, { recursive: true, force: true })
  })
  return { directory, safeStorage, start }
}

test('temporary conversations switch with independent drafts and never write history by default', async t => {
  const { start, directory, safeStorage } = fixture(t)
  safeStorage.available = false
  const { chat, ask, requests } = start()
  assert.equal(chat.snapshot().persistent, false)
  assert.equal(chat.snapshot().historyReady, true)
  chat.setDraft('第一问')
  await ask('第一问', '一')
  assert.equal(chat.getDraft(), '')
  const first = chat.snapshot().activeId
  chat.setDraft('草稿一')
  await chat.newChat()
  assert.equal(chat.getDraft(), '')
  assert.equal(chat.snapshot().history.length, 1)
  await ask('第二问', '二')
  const second = chat.snapshot().activeId
  chat.setDraft('草稿二')
  assert.equal(chat.openHistory('invalid'), false)
  assert.ok(chat.openHistory(first))
  assert.deepEqual(texts(chat), ['第一问', '一'])
  assert.equal(chat.getDraft(), '草稿一')
  assert.ok(chat.openHistory(second))
  assert.equal(chat.getDraft(), '草稿二')
  assert.equal(requests.length, 2)
  assert.ok(chat.snapshot().history.every(r => !r.saved && !r.partial))
  assert.deepEqual(start().chat.snapshot().history, [])
  assert.ok(!fs.existsSync(path.join(directory, 'history')))
})

test('enabling saves only the active conversation, disabling preserves its last saved snapshot', async t => {
  const { start } = fixture(t)
  const { chat, ask } = start()
  await ask('旧的临时会话', '临时')
  await chat.newChat()
  await ask('保存这次', '已保存')
  const active = chat.snapshot().activeId
  chat.setPersistent(true)
  assert.deepEqual(chat.snapshot().history.filter(r => r.saved).map(r => r.id), [active])
  chat.setPersistent(false)
  await ask('不再写入', '仅内存')
  assert.ok(chat.snapshot().history.find(r => r.id === active).partial)
  await chat.newChat()
  await ask('新的临时会话', '临时')
  const reopened = start().chat
  assert.equal(reopened.snapshot().persistent, false)
  assert.equal(reopened.snapshot().activeId, '')
  assert.deepEqual(reopened.snapshot().history.map(r => r.id), [active])
  assert.ok(reopened.openHistory(active))
  assert.deepEqual(texts(reopened), ['保存这次', '已保存'])
  reopened.setPersistent(true)
  assert.equal(start().chat.snapshot().activeId, active)
})

test('a restart opens the latest chat even on a coarse clock and restores per-chat model choices', async t => {
  t.mock.method(Date, 'now', () => 1700000000000)
  const { start } = fixture(t)
  const { chat, ask } = start()
  chat.setPersistent(true)
  await chat.connect()
  chat.selectModel('alt')
  chat.selectEffort('high')
  await ask('甲', '第一答')
  const first = chat.snapshot().activeId
  chat.setDraft('不落盘')
  await chat.newChat()
  chat.selectEffort('medium')
  await ask('乙', '第二答')
  const second = chat.snapshot().activeId
  const m = start()
  assert.deepEqual(m.chat.snapshot().history.map(r => r.id), [second, first])
  assert.ok(m.chat.snapshot().restored)
  assert.equal(m.chat.snapshot().activeId, second)
  assert.equal(m.clients.length, 0)
  await m.chat.connect()
  assert.equal(m.chat.snapshot().selectedModel, 'alt')
  assert.equal(m.chat.snapshot().selectedEffort, 'medium')
  assert.ok(m.chat.openHistory(first))
  assert.equal(m.chat.getDraft(), '')
  assert.equal(m.requests.length, 0)
  assert.ok(m.clients[0].closed)
  assert.deepEqual(await m.ask('再说说', '后续'), {
    text: '再说说', model: 'alt', effort: 'high', history: pair('甲', '第一答'),
  })
  assert.equal(m.chat.snapshot().restored, false)
  assert.equal(start().chat.snapshot().activeId, first)
})

test('a cached account and a mismatched port cannot open saved chats or replace an unsent draft', async t => {
  const { start } = fixture(t)
  const initial = start()
  initial.chat.setPersistent(true)
  await initial.ask('已保存', 'ok')
  const id = initial.chat.snapshot().activeId
  const { chat, port } = start('42', false)
  assert.equal(chat.snapshot().historyReady, false)
  assert.equal(chat.openHistory(id), false)
  port('43')
  assert.equal(chat.snapshot().historyReady, false)
  assert.deepEqual(chat.snapshot().history, [])
  chat.setDraft('还没发送')
  port()
  assert.equal(chat.snapshot().historyReady, true)
  assert.equal(chat.snapshot().activeId, '')
  assert.equal(chat.getDraft(), '还没发送')
  assert.ok(chat.openHistory(id))
  await chat.newChat()
  assert.equal(chat.getDraft(), '还没发送')
})

test('game restart and account changes drop stale data, drafts, tools and in-flight replies', async t => {
  const { start } = fixture(t)
  const m = start()
  const { chat, ask, port, changeAccount, events } = m
  chat.setPersistent(true)
  await ask('甲的记录', '甲的回复')
  const id = chat.snapshot().activeId
  chat.setDraft('甲的草稿')
  events.dispatchEvent(new Event('game.start'))
  events.dispatchEvent(new Event('game.start'))
  assert.equal(chat.snapshot().historyReady, false)
  assert.deepEqual(chat.snapshot().history, [])
  assert.deepEqual(texts(chat), [])
  assert.equal(chat.getDraft(), '')
  port()
  assert.equal(chat.snapshot().activeId, id)
  const pending = chat.send('甲的未完成请求')
  const stale = m.api
  stale.onEvent({ type: 'delta', text: '甲的片段' })
  changeAccount('43')
  await pending
  assert.ok(stale.closed)
  assert.equal(chat.openHistory(id), false)
  assert.equal(chat.snapshot().historyReady, false)
  port('42')
  assert.deepEqual(chat.snapshot().history, [])
  port()
  assert.equal(chat.snapshot().historyReady, true)
  const request = await ask('乙的问题', '乙的回复')
  assert.deepEqual(request.history, [])
  stale.onEvent({ type: 'delta', text: '甲的迟到回复' })
  assert.equal(stale.onTool('poi_game', { section: 'account' }).status, 'expired')
  assert.doesNotMatch(JSON.stringify(chat.snapshot()), /甲的/)
  chat.clearHistory()
  changeAccount('42')
  port()
  assert.deepEqual(texts(chat), ['甲的记录', '甲的回复'])
  assert.deepEqual(start('43').chat.snapshot().history, [])
})

test('history contains visible dialogue only and never restores identity, cache or tool grants', async t => {
  const { start } = fixture(t)
  const m = start()
  const { chat } = m
  chat.setPersistent(true)
  chat.changeAccess('identity', true)
  chat.changeAccess('cache', true)
  const question = '查询任务B214'
  const pending = chat.send(question)
  await tick()
  assert.match(m.requests[0].text, /SAMPLE_WIKI/)
  assert.equal(m.api.onTool('poi_game', { section: 'account' }).nickname, 'SAMPLE_NICK')
  const show = m.api.onTool('poi_show_panel', { tab: 'settings' })
  await chat.decide(true)
  assert.equal((await show).status, 'applied')
  m.resolve('公开答复')
  await pending
  const id = chat.snapshot().activeId
  chat.changeAccess('browser', false)
  assert.ok(chat.openHistory(id))
  assert.equal(chat.snapshot().access.identity, false)
  assert.equal(chat.snapshot().access.cache, false)
  assert.equal(chat.snapshot().access.browser, false)
  assert.equal(chat.snapshot().proposal, null)
  const next = chat.send('继续')
  assert.equal(m.api.onTool('poi_game', { section: 'account' }).nickname, undefined)
  assert.ok(!m.api.tools.some(tool => tool.name === 'poi_show_panel'))
  assert.deepEqual(m.requests.at(-1).history, pair(question, '公开答复'))
  m.resolve('第二答')
  await next
  const restarted = start().chat
  assert.deepEqual(restarted.snapshot().messages, [...pair(question, '公开答复'), ...pair('继续', '第二答')])
  assert.doesNotMatch(JSON.stringify(restarted.snapshot()), /SAMPLE_WIKI|SAMPLE_NICK|自动附加/)
})

test('busy and pending turns block history management, stopping rejects the proposal and excludes partial output', async t => {
  const { start } = fixture(t)
  const m = start()
  const { chat, ask } = m
  chat.setPersistent(true)
  await ask('另一会话', '另一答')
  const other = chat.snapshot().activeId
  await chat.newChat()
  await ask('已完成', '完整回答')
  const id = chat.snapshot().activeId
  const pending = chat.send('需中止')
  m.api.onEvent({ type: 'delta', text: '仅有片段' })
  const show = m.api.onTool('poi_show_panel', { tab: 'settings' })
  assert.equal(chat.snapshot().proposal.kind, 'panel')
  assert.equal(chat.openHistory(other), false)
  chat.newChat()
  chat.deleteHistory(id)
  chat.clearHistory()
  chat.setPersistent(false)
  assert.equal(chat.snapshot().activeId, id)
  assert.equal(chat.snapshot().history.length, 2)
  assert.equal(chat.snapshot().persistent, true)
  chat.stop()
  await pending
  assert.equal((await show).status, 'rejected')
  assert.ok(chat.snapshot().messages.slice(-2).every(row => row.interrupted))
  const failed = chat.send('失败请求')
  m.reject(Error('SIMULATED_FAILURE'))
  await failed
  const reopened = start()
  assert.equal(reopened.chat.snapshot().activeId, id)
  assert.equal(reopened.chat.snapshot().proposal, null)
  assert.deepEqual(texts(reopened.chat), ['已完成', '完整回答', '需中止', '仅有片段', '失败请求'])
  assert.ok(reopened.chat.snapshot().messages.slice(2).every(row => row.interrupted))
  const resumed = await reopened.ask('继续', '恢复')
  assert.deepEqual(resumed.history, pair('已完成', '完整回答'))
})

test('unloading mid-reply retains an interrupted transcript without replaying its user request', async t => {
  const { start } = fixture(t)
  const m = start()
  m.chat.setPersistent(true)
  const pending = m.chat.send('发送中')
  m.api.onEvent({ type: 'delta', text: '未完成' })
  m.events.dispatchEvent(new Event('unload'))
  await pending
  assert.deepEqual(m.chat.snapshot().history, [])
  assert.deepEqual(texts(m.chat), [])
  const next = start()
  assert.deepEqual(texts(next.chat), ['发送中', '未完成'])
  assert.ok(next.chat.snapshot().messages.every(row => row.interrupted))
  assert.deepEqual((await next.ask('再来', '好')).history, [])
})

test('deleting inactive and active chats and clearing while saving is off update the stored archive', async t => {
  const { start } = fixture(t)
  const { chat, ask } = start()
  chat.setPersistent(true)
  await ask('甲', 'a')
  const first = chat.snapshot().activeId
  await chat.newChat()
  await ask('乙', 'b')
  const second = chat.snapshot().activeId
  chat.setDraft('乙草稿')
  chat.deleteHistory(first)
  assert.equal(chat.snapshot().activeId, second)
  assert.equal(chat.getDraft(), '乙草稿')
  assert.ok(!chat.openHistory(first))
  assert.deepEqual(chat.snapshot().history.map(r => r.id), [second])
  await chat.deleteHistory(second)
  assert.equal(chat.snapshot().activeId, '')
  assert.equal(chat.getDraft(), '')
  assert.deepEqual(texts(chat), [])
  const reopened = start()
  assert.deepEqual(reopened.chat.snapshot().history, [])
  await reopened.ask('丙', 'c')
  reopened.chat.setPersistent(false)
  await reopened.chat.newChat()
  await reopened.ask('丁', 'd')
  await reopened.chat.clearHistory()
  assert.deepEqual(reopened.chat.snapshot().history, [])
  assert.deepEqual(texts(reopened.chat), [])
  assert.deepEqual(start().chat.snapshot().history, [])
})

test('clearing previous history does not erase an unsent draft in a new chat', async t => {
  const { start } = fixture(t)
  const { chat, ask } = start()
  await ask('已有', '会话')
  await chat.newChat()
  chat.setDraft('未发送')
  chat.clearHistory()
  assert.equal(chat.getDraft(), '未发送')
  assert.deepEqual(chat.snapshot().history, [])
})

test('a failed save leaves a temporary chat that can be retried after encryption recovers', async t => {
  const { start, safeStorage } = fixture(t)
  const { chat, ask } = start()
  chat.setPersistent(true)
  safeStorage.available = false
  await ask('暂存', '答复')
  assert.match(chat.snapshot().historyError, /安全存储/)
  assert.match(chat.snapshot().historyRetry, /保存/)
  assert.equal(chat.snapshot().history[0].saved, false)
  safeStorage.available = true
  chat.retryHistory()
  assert.equal(chat.snapshot().historyError, '')
  assert.equal(chat.snapshot().history[0].saved, true)
  assert.deepEqual(texts(start().chat), ['暂存', '答复'])
})

test('retrying an unavailable store restores the archive without losing a new temporary chat', async t => {
  const { start, safeStorage } = fixture(t)
  const initial = start()
  initial.chat.setPersistent(true)
  await initial.ask('原会话', '原回复')
  const oldId = initial.chat.snapshot().activeId
  safeStorage.available = false
  const { chat, ask } = start()
  assert.match(chat.snapshot().historyRetry, /读取/)
  assert.deepEqual(chat.snapshot().history, [])
  await ask('临时会话', '临时回复')
  const currentId = chat.snapshot().activeId
  assert.equal(chat.snapshot().history[0].saved, false)
  safeStorage.available = true
  chat.retryHistory()
  assert.equal(chat.snapshot().historyError, '')
  assert.equal(chat.snapshot().activeId, currentId)
  assert.deepEqual(texts(chat), ['临时会话', '临时回复'])
  const restarted = start().chat
  assert.ok(restarted.openHistory(oldId))
  assert.deepEqual(texts(restarted), ['原会话', '原回复'])
  assert.ok(restarted.openHistory(currentId))
  assert.deepEqual(texts(restarted), ['临时会话', '临时回复'])
})

test('a full archive never silently evicts saved chats and a freed slot permits an explicit retry', async t => {
  const { start, directory, safeStorage } = fixture(t)
  const store = createHistory(directory, safeStorage)
  const records = Array.from({ length: 50 }, (_, i) => ({
    id: randomUUID(), title: '会话' + i, model: '', effort: '', createdAt: i, updatedAt: i,
    messages: pair('问' + i, '答' + i),
  }))
  store.setEnabled(true)
  store.save('42', records)
  store.forget()
  const { chat, ask } = start()
  await chat.newChat()
  await ask('新会话', '新回复')
  const id = chat.snapshot().activeId
  assert.match(chat.snapshot().historyError, /50/)
  assert.equal(chat.snapshot().history.filter(r => r.saved).length, 50)
  assert.equal(chat.snapshot().history.find(r => r.id === id).saved, false)
  chat.deleteHistory(records[0].id)
  assert.match(chat.snapshot().historyRetry, /保存/)
  chat.retryHistory()
  assert.equal(chat.snapshot().historyError, '')
  const reopened = start().chat
  assert.equal(reopened.snapshot().history.length, 50)
  assert.equal(reopened.openHistory(records[0].id), false)
  assert.ok(reopened.openHistory(id))
  assert.deepEqual(texts(reopened), ['新会话', '新回复'])
})

test('context selects only recent complete pairs within the message and text budgets', () => {
  const pairs = Array.from({ length: 22 }, (_, i) => pair('问' + i, '答' + i))
  const rows = [
    ...pairs.flat(), { role: 'user', text: '没有回复' },
    { role: 'notice', text: '不发送' }, { role: 'user', text: '中断', interrupted: true },
    { role: 'assistant', text: '片段' }, ...pair('空回复', '  '),
  ]
  assert.deepEqual(contextMessages(rows), pairs.slice(-20).flat())
  const latest = pair('问', 'a'.repeat(30000))
  assert.deepEqual(contextMessages([...pair('较早', 'a'.repeat(20000)), ...latest]), latest)
  const oversized = contextMessages([...latest, ...pair('问'.repeat(12000), 'b'.repeat(60000))])
  assert.equal(oversized.length, 2)
  assert.equal(oversized[0].text.length, 12000)
  assert.match(oversized[1].text, /^b+…\[截断\]$/)
  assert.ok(oversized[0].text.length + oversized[1].text.length <= 48000)
})
