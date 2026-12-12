'use strict'

// Exercise the installed CLI against an in-memory Responses fixture.
// No login, external model or running game is needed.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const zlib = require('node:zlib')
const { createCodex, findCodex } = require('../src/codex')
const { capabilities, instructions, panelPlan } = require('../src/capabilities')
const { queryGame } = require('../src/game')
const { queryPlugin } = require('../src/plugins')
const { createSettings } = require('../src/settings')

const state = {
  misc: { canNotify: true },
  const: { $ships: { 1: { api_name: '飛龍改三' } }, $equips: { 2: { api_name: '試作装備' } } },
  info: {
    resources: [54723, 5, 4, 3, 2, 1, 0, 0],
    ships: { 15: { api_id: 15, api_ship_id: 1, api_lv: 87, api_slot: [23] } },
    equips: { 23: { api_id: 23, api_slotitem_id: 2, api_level: 4 } },
  },
}
const reply = '测试燃料 54723'
const history = [
  { role: 'user', text: '历史问题 POI_HIST_Q_2753' },
  { role: 'assistant', text: '历史回复 POI_HIST_A_2753' },
]
const activeTools = capabilities({ game: true, wiki: true, guides: true, browser: true })
const astraSteps = [
  ['poi_game', { section: 'catalog', search: 'B214' }, 'F135'],
  ['poi_game', { section: 'questPlan', search: 'B214' }, '未确认接取'],
  ['poi_route', { map: '6-4' }, '模拟分歧表'],
  ['poi_wiki', { code: 'B214' }, '6-4 S胜'],
  ['poi_game', { section: 'ships', search: '飛龍' }, '飛龍改三'],
  ['poi_game', { section: 'equipment', search: '試作' }, '試作装備'],
  ['poi_plugins', { plugin: 'list' }, 'poi-plugin-item-info'],
  ['poi_browser', { section: 'settings' }, 'poi.content.muted'],
  ['poi_change_settings', { changes: [{ key: 'poi.content.muted', value: true }] }, 'rejected'],
  ['poi_show_panel', { tab: 'settings' }, 'rejected'],
]
// Each null completes one response. Exercise both model-specific tool
// layouts and confirm the ordinary model can also call poi after switching.
const steps = [...astraSteps, null, ['poi_game', { section: 'resources' }, '54723'], null, null]
const callsExpected = steps.filter(Boolean)

function setup(home, port) {
  // Keep the test process independent of the user's provider and credentials.
  const keep = ['PATH', 'APPDATA', 'SYSTEMROOT', 'LOCALAPPDATA', 'USERPROFILE',
    'TEMP', 'TMP', 'WINDIR', 'PROGRAMDATA', 'COMSPEC', 'HOME']
  for (const name of Object.keys(process.env)) {
    if (!keep.includes(name.toUpperCase())) delete process.env[name]
  }
  process.env.CODEX_HOME = home
  process.env.NO_PROXY = 'localhost,127.0.0.1'
  const skill = path.join(home, 'skills', 'poi-disabled-fixture')
  fs.mkdirSync(skill, { recursive: true })
  fs.writeFileSync(path.join(skill, 'SKILL.md'),
    '---\nname: poi-disabled-fixture\ndescription: test fixture\n---\nShould be disabled.')
  fs.writeFileSync(path.join(home, 'config.toml'), [
    'model_provider = "fixture"',
    'model = "poi-fixture-model"',
    'model_reasoning_effort = "medium"',
    '[model_providers.fixture]',
    'name = "Local test fixture"',
    'base_url = "http://127.0.0.1:' + port + '/v1"',
    'requires_openai_auth = false',
    'wire_api = "responses"',
    'request_max_retries = 0',
    'stream_max_retries = 0',
    'supports_websockets = false',
    '[mcp_servers.unavailable]',
    'command = "poi-disabled-fixture"',
    'required = true',
    '[features]',
    'hooks = true',
  ].join('\n'))
}

function respond(res, index) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  const emit = (type, value) => res.write('event: ' + type + '\ndata: ' + JSON.stringify({ type, ...value }) + '\n\n')
  const id = 'response_' + index
  emit('response.created', { response: { id, status: 'in_progress' } })
  const step = steps[index - 1]
  const item = step
    ? { type: 'function_call', id: 'fc_' + index, call_id: 'call_' + index, status: 'completed',
      namespace: 'poi', name: step[0], arguments: JSON.stringify(step[1]) }
    : { type: 'message', role: 'assistant', id: 'msg_' + index, phase: 'final_answer',
      status: 'completed', content: [{ type: 'output_text', text: reply }] }
  emit('response.output_item.added', { output_index: 0, item: { ...item, status: 'in_progress',
    ...(step ? { arguments: '' } : { content: [] }) } })
  if (!step) {
    emit('response.output_text.delta', { item_id: item.id, output_index: 0, content_index: 0, delta: reply })
  }
  emit('response.output_item.done', { output_index: 0, item })
  emit('response.completed', { response: { id, status: 'completed', output: [],
    usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 } } })
  res.end()
}

async function main() {
  const executable = findCodex(process.argv[2])
  const tmp = fs.realpathSync(os.tmpdir())
  const home = fs.mkdtempSync(path.join(tmp, 'poi-codex-test-'))
  let requests = 0
  let calls = 0
  let delta = ''
  const activity = []
  const finished = []
  let fixtureError
  const server = http.createServer(async (req, res) => {
    try {
      if (req.url !== '/v1/responses') return res.writeHead(404).end()
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const raw = Buffer.concat(chunks)
      const data = req.headers['content-encoding'] === 'zstd' ? zlib.zstdDecompressSync(raw) : raw
      const { tools, input, model, reasoning } = JSON.parse(data.toString())
      // Read the actual Responses payload, not just the stdio exchange.
      // Model changes and multiple tool rounds must not duplicate history.
      let previous = -1
      for (const { role, text } of history) {
        const rows = input.filter(row => row.type === 'message' && row.role === role &&
          row.content?.some(item => item.text === text))
        assert.equal(rows.length, 1, 'Expected one historical ' + role + ' message')
        assert.ok(input.indexOf(rows[0]) > previous)
        previous = input.indexOf(rows[0])
      }
      assert.ok(input.findIndex(row => row.role === 'user' && row.content?.some(item =>
        item.text?.includes('完成任务B214'))) > previous, 'Missing current question after restored messages')
      const first = requests <= astraSteps.length
      const last = requests === steps.length - 1
      assert.equal(model, first ? 'gpt-6.3-astra' : last ? 'poi-fixture-model' : 'poi-fixture-alt')
      assert.equal(reasoning?.effort, first ? 'high' : last ? 'medium' : 'low')
      assert.ok(!req.headers.authorization, 'Unexpected authorization header')
      assert.ok(!data.includes('poi-disabled-fixture'), 'Unexpected custom skill')
      // Code-mode models put function namespaces in additional_tools.
      // Matching only the name in a description is insufficient: with the
      // code-mode host disabled those nested calls never reach poi.
      const available = tools ?? input.findLast(row => row.type === 'additional_tools')?.tools
      const names = available.map(t => t.name || t.type)
      const direct = available.find(t => t.type === 'namespace' && t.name === 'poi')?.tools
      assert.ok(direct?.length, 'Missing direct poi namespace')
      assert.deepEqual(direct.map(t => t.name).sort(), activeTools.map(t => t.name).sort())
      const exec = available.find(t => t.name === 'functions')?.tools?.find(t => t.name === 'exec')
      if (exec) assert.ok(!/^### .(?:poi_\w+|exec_command|write_stdin)\b/m.test(exec.description),
        'Unexpected wrapped tool declaration')
      const game = direct.find(t => t.name === 'poi_game')
      assert.match(game.parameters.properties.limit.description, /40/)
      const edit = direct.find(t => t.name === 'poi_change_settings')
      const types = edit.parameters.properties.changes.items.properties.value.anyOf
      assert.deepEqual(types.map(t => t.type), ['boolean', 'number', 'string'])
      const allowed = new Set(['request_user_input', 'message_user', 'skills', 'functions', 'collaboration', 'list_agent_models', 'poi'])
      assert.ok(names.every(name => allowed.has(name)), 'Unexpected additional tools')
      for (let i = 0; i < Math.min(requests, steps.length); i++) {
        if (!steps[i]) continue
        assert.ok(input.some(item => item.type === 'function_call_output' &&
          item.call_id === 'call_' + (i + 1) && JSON.stringify(item).includes(steps[i][2])), 'Missing prior tool result')
      }
      respond(res, ++requests)
    } catch (error) {
      fixtureError = error
      res.writeHead(400).end()
    }
  })
  let client, timer
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    setup(home, server.address().port)
    const settings = createSettings({ get: key => key === 'poi.content.muted' ? false : null }, home)
    client = createCodex({
      cwd: path.join(home, 'empty'), executable, instructions, tools: activeTools,
      onEvent(event) {
        if (event.type === 'delta') delta += event.text
        if (event.type === 'activity') activity.push(event.phase)
        if (event.type === 'toolDone') finished.push(event)
      },
      onTool(name, args) {
        const [tool, input] = callsExpected[calls++]
        assert.equal(name, tool)
        assert.deepEqual(args, input)
        if (name === 'poi_wiki') return { code: 'B214', name: '最新鋭改装空母「飛龍改三」、疾風怒涛！', condition: '飛龍改三 旗舰，6-4 S胜' }
        if (name === 'poi_route') return { map: '6-4', source: '模拟分歧表' }
        if (name === 'poi_game') return queryGame(state, args)
        if (name === 'poi_plugins') return queryPlugin({ ...state, plugins: [{ packageName: 'poi-plugin-item-info', version: '6.0.0', enabled: true }] }, args)
        if (name === 'poi_browser') return settings.read()
        const plan = name === 'poi_show_panel' ? panelPlan(state, args) : settings.preview(args.changes)
        assert.equal(plan.changes.length, 1)
        return { status: 'rejected' }
      },
    })
    timer = setTimeout(() => client.close(), 30000)
    const { model, version } = await client.connect()
    assert.ok(model === 'poi-fixture-model', 'Unexpected provider model, stopping before first turn')
    assert.ok(Array.isArray(await client.listModels()))
    assert.equal(requests, 0)
    assert.equal(await client.send('帮我设计一个完成任务B214的6-4海域编队', 'gpt-6.3-astra', 'high', history), reply)
    assert.equal(await client.send('切换模型后查询模拟燃料', 'poi-fixture-alt', 'low', history), reply)
    assert.equal(await client.send('恢复默认模型'), reply)
    assert.equal(calls, callsExpected.length)
    assert.equal(requests, steps.length)
    assert.deepEqual(finished.map(e => e.name), callsExpected.map(step => step[0]))
    assert.ok(finished.every(e => e.success))
    assert.ok(activity.includes('thinking') && activity.includes('responding'))
    assert.equal(delta, reply.repeat(3))
    client.close()
    // Inspect only the disposable CODEX_HOME, including logs and SQLite files.
    for (const name of fs.readdirSync(home, { recursive: true })) {
      const file = path.join(home, name)
      if (!fs.lstatSync(file).isFile()) continue
      assert.doesNotMatch(path.basename(name), /^(?:rollout-.*|history)\.jsonl$/i, 'Unexpected Codex transcript')
      assert.ok(!fs.readFileSync(file).includes('POI_HIST_'), 'Unexpected history content on disk')
    }
    console.log('Codex ' + version + ' OK · 续聊、临时线程、两种模型、内置 B214、海域分歧、模拟舰娘与装备、7 个工具、工作状态、强度与多轮对话')
  } catch (error) {
    throw fixtureError || error
  } finally {
    clearTimeout(timer)
    client?.close()
    server.close()
    server.closeAllConnections()
    // Allow Windows to release the child process working directory.
    if (process.platform === 'win32') await new Promise(resolve => setTimeout(resolve, 500))
    if (path.dirname(home) === tmp && /^poi-codex-test-[a-z0-9]{6}$/i.test(path.basename(home))) {
      fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 })
    }
  }
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
