'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const childProcess = require('node:child_process')
const { EventEmitter } = require('node:events')
const { PassThrough } = require('node:stream')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { setImmediate: tick } = require('node:timers/promises')
const { createCodex, findCodex } = require('../src/codex')

function fixture(t, overrides = {}) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'poi-cli-test-'))
  const executable = path.join(cwd, process.platform === 'win32' ? 'codex.exe' : 'codex')
  fs.writeFileSync(executable, '')
  const calls = [], events = [], messages = []
  const startChild = () => Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), kill() { this.killed = true },
  })
  let child = startChild()
  const emit = msg => child.stdout.write(JSON.stringify(msg) + '\r\n')
  const notify = (method, params) => emit({ method, params: { threadId: 'thread', ...params } })
  const complete = (id, status = 'completed', error) =>
    notify('turn/completed', { turn: { id, status, error } })
  let turn = 0
  let flags
  const mock = t.mock.method(childProcess, 'spawn', (_file, args) => {
    if (child.killed) child = startChild()
    child.stdin.on('data', respond)
    flags = Object.fromEntries(args.filter(a => a.startsWith('features.')).map(a => {
      const [key, value] = a.slice(9).split('=')
      return [key, value === 'true']
    }))
    flags.code_mode = {
      enabled: !args.includes('features.code_mode.enabled=false'),
      direct_only_tool_namespaces: JSON.parse(args.find(a => a.startsWith('features.code_mode.direct_only_tool_namespaces=')).split('=')[1]),
    }
    return child
  })
  function respond(chunk) {
    const msg = JSON.parse(chunk)
    messages.push(msg)
    const { id, method } = msg
    if (!method || !id || method === overrides.hold) return
    const result = {
      initialize: { userAgent: 'Codex/0.153.4 (Windows)' },
      'config/read': { config: { features: { ...flags, ...overrides.flags },
        web_search: 'disabled', mcp_servers: { example: { command: 'SECRET' } } } },
      'skills/list': { data: [{ skills: [{ path: 'sample', description: 'SECRET' }] }] },
      'model/list': paramsPage(msg.params),
      'thread/start': { thread: { id: 'thread', ephemeral: true }, sandbox: { type: 'readOnly' },
        approvalPolicy: 'never', model: 'fixture', ...overrides.thread },
      'thread/inject_items': {},
      'turn/start': { turn: { id: 'turn-' + (turn + 1) } },
      'turn/interrupt': {},
    }[method]
    function paramsPage(params) {
      if (params?.cursor) return { data: [{ model: 'alt', displayName: 'Alt' }, { id: 'catalog-id' }] }
      return { data: [{ model: 'fixture', defaultReasoningEffort: 'medium', supportedReasoningEfforts: [
        { reasoningEffort: 'medium' }, { reasoningEffort: 'xhigh' }, { reasoningEffort: 'medium' },
        { reasoningEffort: 'ultra' }, { reasoningEffort: 'persistent' }, { reasoningEffort: 'bad value' }, null,
      ] }, { model: 'alt', displayName: 'Alt' },
        { model: 'hidden', hidden: true }, {}], nextCursor: 'page2' }
    }
    if (method === 'turn/start') turn++
    queueMicrotask(() => {
      emit({ id, result })
      if (method === 'turn/interrupt') complete('turn-' + turn, 'interrupted')
    })
  }
  const client = createCodex({
    cwd, executable, instructions: 'test instructions',
    tools: [{ name: 'poi_game', description: 'test', inputSchema: { type: 'object' } }],
    onEvent: e => events.push(e),
    onTool: async (...args) => { calls.push(args); return { fuel: 42 } },
    ...overrides.options,
  })
  t.after(() => {
    client.close()
    fs.unlinkSync(executable)
    fs.rmdirSync(cwd)
  })
  return { client, child, mock, calls, messages, events, emit, notify, complete }
}

test('only native Codex paths are accepted, no wrappers or commands', () => {
  for (const path of ['codex', 'codex.cmd', 'C:\\test\\codex.cmd', '/usr/bin/bash', 'cmd.exe & calc']) {
    assert.throws(() => findCodex(path), /找不到/)
  }
})

test('stdio handshake isolates the thread, keeps messages off argv, and reuses context', async t => {
  const { client, mock, messages, events, notify, complete } = fixture(t)
  const ready = await Promise.all([client.connect(), client.connect()])
  assert.deepEqual(ready[0], { model: 'fixture', version: '0.153.4', defaultEffort: '' })
  const text = '模拟\n查询 & $(test)'
  const first = client.send(text)
  await assert.rejects(client.send('overlap'), /等待/)
  await tick()
  const [, args, opts] = mock.mock.calls[0].arguments
  assert.equal(opts.shell, false)
  assert.equal(opts.windowsHide, true)
  assert.deepEqual(args.slice(0, 2), ['app-server', '--stdio'])
  assert.ok(!args.includes(text))
  const start = messages.find(m => m.method === 'thread/start').params
  assert.equal(start.developerInstructions, 'test instructions')
  assert.equal(start.ephemeral, true)
  assert.ok(args.includes('history.persistence="none"'))
  assert.equal(start.dynamicTools[0].type, 'namespace')
  assert.equal(start.dynamicTools[0].name, 'poi')
  assert.equal(start.dynamicTools[0].tools[0].type, 'function')
  assert.equal(start.dynamicTools[0].tools[0].name, 'poi_game')
  assert.ok(args.includes('features.code_mode_host=false'))
  assert.deepEqual(start.environments, [])
  assert.equal(start.config.mcp_servers.example.enabled, false)
  assert.equal(start.config.skills.config[0].enabled, false)
  assert.ok(!JSON.stringify(messages).includes('SECRET'))
  assert.equal(messages.at(-1).params.input[0].text, text)
  notify('item/agentMessage/delta', { turnId: 'ignored', delta: 'wrong' })
  notify('item/agentMessage/delta', { turnId: 'turn-1', delta: '查询中' })
  notify('item/completed', { turnId: 'turn-1', item: { type: 'agentMessage', text: '回答' } })
  complete('turn-1')
  assert.equal(await first, '回答')
  const second = client.send('继续', '', '', [{ role: 'user', text }, { role: 'assistant', text: '回答' }])
  await tick()
  notify('item/agentMessage/delta', { turnId: 'turn-2', delta: '第二次' })
  complete('turn-2')
  assert.equal(await second, '第二次')
  assert.equal(mock.mock.callCount(), 1)
  assert.ok(!messages.some(m => m.method === 'thread/inject_items'))
  assert.deepEqual(events.filter(e => e.type === 'delta').map(e => e.text), ['查询中', '第二次'])
})

const history = [{ role: 'user', text: '上次问题' }, { role: 'assistant', text: '上次回答' }]

test('history is restored lazily once, with text-only roles before the next question', async t => {
  const { client, messages, complete, events } = fixture(t)
  await client.connect()
  await client.listModels()
  assert.ok(!messages.some(m => m.method === 'thread/inject_items'))
  const restore = client.send('接着说', '', '', history.map(m => ({ ...m, progress: 'SECRET' })))
  await tick()
  assert.deepEqual(messages.at(-2).params, {
    threadId: 'thread', items: [
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: history[0].text }] },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: history[1].text }] },
    ],
  })
  assert.equal(messages.at(-1).method, 'turn/start')
  assert.equal(messages.at(-1).params.input[0].text, '接着说')
  complete('turn-1')
  await restore
  const next = client.send('继续', 'alternate', 'low', history)
  await tick()
  assert.equal(messages.filter(m => m.method === 'thread/inject_items').length, 1)
  assert.ok(!JSON.stringify(messages).includes('SECRET'))
  assert.ok(!JSON.stringify(events).includes('上次'))
  complete('turn-2')
  await next
})

test('a fresh thread after an unexpected disconnect gets exactly one new history snapshot', async t => {
  const { client, child, messages, complete, mock } = fixture(t)
  const first = client.send('first', '', '', history)
  await tick()
  complete('turn-1')
  await first
  child.emit('close')
  const latest = [...history, { role: 'user', text: 'first' }, { role: 'assistant', text: 'answer' }]
  const second = client.send('second', '', '', latest)
  await tick()
  assert.equal(mock.mock.callCount(), 2)
  const restored = messages.filter(m => m.method === 'thread/inject_items')
  assert.deepEqual(restored.map(m => m.params.items.length), [2, 4])
  assert.ok(messages.filter(m => m.method === 'thread/start').every(m => m.params.ephemeral))
  complete('turn-2')
  await second
})

test('malformed or privileged history never reaches the CLI', async t => {
  const { client, messages } = fixture(t)
  for (const invalid of [null, [null], Array(1), [{ role: 'tool', text: 'SECRET' }], [{ role: 'system', text: 'SECRET' }],
    [{ role: 'user', text: '  ' }], [{ role: 'assistant', text: {} }]]) {
    await assert.rejects(client.send('question', '', '', invalid), /未能恢复历史/)
  }
  assert.ok(!messages.some(m => ['thread/inject_items', 'turn/start'].includes(m.method)))
})

test('an injection error aborts the question and drops uncertain state without leaking CLI details', async t => {
  const { client, child, emit, messages } = fixture(t, { hold: 'thread/inject_items' })
  const reply = client.send('question', '', '', history)
  await tick()
  const rpc = messages.at(-1)
  assert.equal(rpc.method, 'thread/inject_items')
  emit({ id: rpc.id, error: { message: 'SECRET' } })
  await assert.rejects(reply, err => /未能恢复历史/.test(err.message) && !err.message.includes('SECRET'))
  assert.ok(child.killed)
  assert.ok(!messages.some(m => m.method === 'turn/start'))
})

test('missing history acknowledgement fails closed and a retry uses a new thread', async t => {
  const { client, emit, messages, complete, mock } = fixture(t, { hold: 'thread/inject_items' })
  const reply = client.send('question', '', '', history)
  await tick()
  emit({ id: messages.at(-1).id, result: null })
  await assert.rejects(reply, /未能恢复历史/)
  assert.ok(!messages.some(m => m.method === 'turn/start'))
  const retry = client.send('retry', '', '', history)
  await tick()
  assert.equal(mock.mock.callCount(), 2)
  assert.equal(messages.at(-1).method, 'thread/inject_items')
  emit({ id: messages.at(-1).id, result: {} })
  await tick()
  assert.equal(messages.at(-1).params.input[0].text, 'retry')
  complete('turn-1')
  await retry
})

test('stopping history injection discards even a racing successful acknowledgement', async t => {
  const { client, emit, messages } = fixture(t, { hold: 'thread/inject_items' })
  const reply = client.send('question', '', '', history)
  await tick()
  assert.equal(messages.at(-1).method, 'thread/inject_items')
  emit({ id: messages.at(-1).id, result: {} })
  client.stop()
  await assert.rejects(reply, { name: 'AbortError' })
  await tick()
  assert.ok(!messages.some(m => m.method === 'turn/start'))
})

test('model picker paginates, skips hidden models and preserves the thread when switching back', async t => {
  const { client, messages, complete } = fixture(t)
  await client.connect()
  assert.deepEqual(await client.listModels(), [
    { id: 'fixture', name: 'fixture', efforts: ['medium', 'xhigh', 'ultra', 'persistent'], defaultEffort: 'medium' },
    { id: 'alt', name: 'Alt', efforts: [], defaultEffort: '' },
    { id: 'catalog-id', name: 'catalog-id', efforts: [], defaultEffort: '' },
  ])
  assert.equal(messages.filter(x => x.method === 'model/list').length, 2)
  assert.equal(messages.at(-1).params.cursor, 'page2')
  assert.ok(!messages.some(x => x.method === 'turn/start'))
  for (const [i, model] of ['alt', ''].entries()) {
    const reply = client.send('question', model)
    await tick()
    assert.equal(messages.at(-1).params.model, model || 'fixture')
    assert.ok(!Object.hasOwn(messages.at(-1).params, 'effort'))
    assert.equal(messages.at(-1).params.threadId, 'thread')
    complete('turn-' + (i + 1))
    await reply
  }
  assert.equal(messages.filter(x => x.method === 'thread/start').length, 1)
  client.close()
})

test('effort overrides are per turn and switching back restores the configured level', async t => {
  const { client, messages, complete } = fixture(t, { thread: { reasoningEffort: 'ultra' } })
  assert.equal((await client.connect()).defaultEffort, 'ultra')
  const cases = [['', 'low', 'low'], ['alt', 'medium', 'medium'], ['alt', '', undefined],
    ['', '', undefined], ['', undefined, 'ultra']]
  for (const [i, [model, level, expected]] of cases.entries()) {
    const reply = client.send('test', model, level)
    await tick()
    assert.equal(messages.at(-1).params.effort, expected)
    complete('turn-' + (i + 1))
    await reply
  }
})

test('only tools in this thread and turn can query poi, all approvals fail closed', async t => {
  const { client, calls, emit, messages, complete } = fixture(t)
  const answer = client.send('query')
  await tick()
  const params = { threadId: 'thread', turnId: 'turn-1', namespace: 'poi', tool: 'poi_game', arguments: { section: 'resources' } }
  for (const [i, patch] of [{ threadId: 'other' }, { turnId: 'old' }, { tool: 'unknown' },
    { namespace: 'remote' }, { arguments: [] }, {}].entries()) {
    emit({ id: 100 + i, method: 'item/tool/call', params: { ...params, ...patch } })
  }
  emit({ id: 106, method: 'item/commandExecution/requestApproval', params: {} })
  emit({ id: 107, method: 'item/tool/call', params: { ...params, namespace: null } })
  await tick()
  assert.deepEqual(calls, [['poi_game', params.arguments]])
  for (let i = 100; i < 105; i++) assert.equal(messages.find(m => m.id === i).result.success, false)
  assert.equal(messages.find(m => m.id === 105).result.contentItems[0].text, '{"fuel":42}')
  assert.equal(messages.find(m => m.id === 106).error.code, -32601)
  assert.equal(messages.find(m => m.id === 107).result.success, false)
  complete('turn-1')
  await answer
})

test('turn activity describes actual events, without reasoning, search strings or failed payloads', async t => {
  const { client, events, emit, notify, complete } = fixture(t, {
    options: { onTool() { throw new Error('private-token') } },
  })
  const done = client.send('question')
  await tick()
  const turnId = 'turn-1'
  notify('turn/started', { turn: { id: turnId } })
  notify('item/started', { turnId: 'other', item: { type: 'webSearch' } })
  notify('item/started', { turnId, item: { type: 'reasoning', summary: ['private-token'] } })
  notify('item/reasoning/textDelta', { turnId, delta: 'private-token' })
  notify('item/started', { turnId, item: { type: 'webSearch', query: 'private-token' } })
  notify('item/completed', { turnId, item: { type: 'webSearch', query: 'private-token' } })
  const params = { threadId: 'thread', turnId, namespace: 'poi', tool: 'poi_game', arguments: { search: 'private-token' } }
  emit({ id: 25, method: 'item/tool/call', params })
  await tick()
  notify('item/started', { turnId, item: { type: 'agentMessage' } })
  assert.deepEqual(events.filter(e => e.type === 'activity').map(e => e.phase),
    ['thinking', 'thinking', 'searching', 'thinking', 'responding'])
  assert.equal(events.find(e => e.type === 'tool').name, 'poi_game')
  const finish = events.find(e => e.type === 'toolDone')
  assert.equal(finish.success, false)
  assert.match(finish.reason, /调用失败/)
  assert.ok(!JSON.stringify(events).includes('private-token'))
  complete(turnId)
  await done
})

test('only read-only pagination and optional nulls are normalized; a business error is a delivered result', async t => {
  const { capabilities } = require('../src/capabilities')
  const input = []
  const { client, emit, events, complete, messages } = fixture(t, { options: {
    tools: capabilities({ game: true, browser: true }),
    onTool(name, args) { input.push(args); return { error: 'private-token' } },
  } })
  const done = client.send('question')
  await tick()
  const params = { threadId: 'thread', turnId: 'turn-1', namespace: 'poi' }
  const call = (id, tool, args) => emit({ id, method: 'item/tool/call', params: { ...params, tool, arguments: args } })
  call(201, 'poi_game', { section: 'ships', limit: 100, offset: 0, fleetId: null, search: null })
  call(202, 'poi_plugins', { plugin: 'list', section: null, limit: 50, search: null })
  call(203, 'poi_game', { section: null, unknown: null, limit: -1 })
  call(204, 'poi_show_panel', { tab: 'ship-view', fleet: null })
  await tick()
  assert.deepEqual(input, [
    { section: 'ships', limit: 40, offset: 0 }, { plugin: 'list', limit: 40 },
    { section: null, unknown: null, limit: -1 }, { tab: 'ship-view', fleet: null },
  ])
  const spec = messages.find(m => m.method === 'thread/start').params.dynamicTools[0].tools.find(t => t.name === 'poi_game')
  assert.match(spec.inputSchema.properties.limit.description, /40/)
  assert.equal(events.filter(e => e.type === 'toolDone' && e.success).length, 4)
  assert.ok(!JSON.stringify(events).includes('private-token'))
  complete('turn-1')
  await done
})

test('stop interrupts one turn and close terminates the process exactly once', async t => {
  const { client, child, messages, events } = fixture(t)
  const answer = client.send('question')
  await tick()
  client.stop()
  await assert.rejects(answer, { name: 'AbortError' })
  assert.equal(messages.at(-1).method, 'turn/interrupt')
  assert.equal(child.killed, undefined)
  client.close()
  client.close()
  assert.equal(child.killed, true)
  assert.equal(events.filter(e => e.type === 'disconnected').length, 1)
})

test('a turn response and first deltas can arrive in the same stdout batch', async t => {
  const { client, messages, child } = fixture(t, { hold: 'turn/start' })
  const answer = client.send('question')
  await tick()
  const id = messages.at(-1).id
  const turn = { id: 't', status: 'completed' }
  child.stdout.write([
    { id, result: { turn: { id: 't' } } },
    { method: 'item/agentMessage/delta', params: { threadId: 'thread', turnId: 't', delta: '收到' } },
    { method: 'turn/completed', params: { threadId: 'thread', turn } },
  ].map(x => JSON.stringify(x)).join('\n') + '\n')
  assert.equal(await answer, '收到')
})

test('stop while connecting rejects pending work without sending a turn', async t => {
  const { client, messages } = fixture(t, { hold: 'initialize' })
  const answer = client.send('question')
  client.stop()
  await assert.rejects(answer, { name: 'AbortError' })
  assert.equal(messages.length, 1)
})

for (const unsafe of [{ flags: { shell_tool: true } }, { flags: { code_mode_host: true } },
  { flags: { code_mode: { enabled: false, direct_only_tool_namespaces: [] } } },
  { thread: { sandbox: { type: 'workspaceWrite' } } }]) {
  test('unsafe CLI overrides close the connection before the first message ' + Object.keys(unsafe.flags || unsafe.thread)[0], async t => {
    const { client, child, messages } = fixture(t, unsafe)
    await assert.rejects(client.send('query'), /隔离/)
    assert.equal(child.killed, true)
    assert.ok(!messages.some(m => m.method === 'turn/start'))
  })
}

test('raw CLI errors with private data are not displayed', async t => {
  const { client, complete, events } = fixture(t)
  const answer = client.send('query')
  await tick()
  complete('turn-1', 'failed', { message: '401 https://example.invalid/?token=SECRET' })
  await assert.rejects(answer, error => /登录|认证/.test(error.message) && !error.message.includes('SECRET'))
  assert.ok(!JSON.stringify(events).includes('SECRET'))
})
