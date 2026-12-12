'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { createSettings } = require('../src/settings')

const volume = 'poi.notify.volume'
const theme = 'poi.appearance.theme'
const muted = 'poi.content.muted'

function fixture(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'poi-gpt-settings-'))
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }))
  const dir = path.join(tmp, 'backup')
  const values = {
    [volume]: 0.8,
    [theme]: 'dark',
    [muted]: false,
    'poi.notify.expedition.value': 60,
    'poi.layout.isolate': false,
    'poi.layout.overlay': false,
    'poi.layout.mode': 'horizontal',
    'poi.appearance.zoom': 1,
    'proxy.use': 'http',
    'proxy.http.password': 'sensitive',
    'poi.misc.homepage': 'https://example.invalid/?token=sensitive',
  }
  const reads = []
  const config = {
    get(key) {
      reads.push(key)
      return values[key]
    },
    set(key, value) { values[key] = value },
  }
  return {
    config, values, reads, tmp, dir,
    last: path.join(dir, 'settings-last.json'),
    settings: createSettings(config, dir),
  }
}

test('settings expose only validated scalar fields and never fetch secret paths', t => {
  const { reads, values, settings } = fixture(t)
  values[theme] = 'sensitive'
  values[volume] = { unexpected: 'sensitive' }
  const snapshot = settings.read()
  assert.equal(snapshot['proxy.use'].value, 'http')
  assert.equal(snapshot['proxy.use'].readOnly, true)
  assert.equal(snapshot[theme].value, null)
  assert.equal(snapshot[volume].readOnly, true)
  assert.equal(snapshot[muted].value, false)
  assert.doesNotMatch(JSON.stringify(snapshot), /sensitive/)
  for (const key of ['', 'poi', 'proxy.http.password', 'poi.misc.homepage']) {
    assert.ok(!reads.includes(key))
  }
  assert.throws(() => settings.preview([{ key: theme, value: 'light' }]), /核实/)
})

test('preview rejects unsupported fields, duplicates, untrusted values and out-of-range sliders', t => {
  const { settings, dir } = fixture(t)
  const change = { key: volume, value: 0.3 }
  for (const input of [
    undefined, [], [null], [change, change], Array(13).fill(change),
    [{ key: 'proxy.use', value: 'none' }],
    [{ key: 'proxy.http.password', value: 'other' }],
    [{ key: '__proto__', value: {} }],
    [{ key: ['poi', 'content', 'muted'], value: true }],
    [{ key: theme, value: 'arbitrary' }],
    [{ key: muted, value: 'true' }],
    [{ key: volume, value: 1.1 }],
    [{ key: volume, value: 0.03 }],
    [{ key: volume, value: NaN }],
    [{ key: 'poi.notify.expedition.value', value: 10.5 }],
    [{ key: 'poi.notify.expedition.value', value: 10.000000001 }],
    [{ key: 'poi.appearance.zoom', value: 0.45 }],
    [{ key: 'poi.appearance.zoom', value: 4.05 }],
  ]) assert.throws(() => settings.preview(input))
  assert.throws(() => settings.preview([{ key: volume, value: 0.8 }]), /已经/)
  assert.equal(fs.existsSync(dir), false)
})

test('settings require a live, immutable, single-use preview and reject stale values', async t => {
  const { values, dir, settings } = fixture(t)
  const request = [{ key: volume, value: 0.3 }, { key: muted, value: true }]
  const plan = settings.preview(request)
  request[0].value = 1
  assert.equal(plan.changes[0].after, 0.3)
  assert.throws(() => { plan.changes[0].after = 1 })
  await assert.rejects(settings.apply(JSON.parse(JSON.stringify(plan))), /失效/)
  values[muted] = true
  await assert.rejects(settings.apply(plan), /更改/)
  values[muted] = false
  await assert.rejects(settings.apply(plan), /失效/)
  assert.equal(values[volume], 0.8)
  assert.equal(fs.existsSync(dir), false)
})

test('backup precedes each write, includes only changed keys and supports undo after restart', async t => {
  const { values, config, dir, last, settings } = fixture(t)
  const original = config.set
  let backupsSeen = 0
  config.set = (key, value) => {
    const pending = fs.readdirSync(dir).find(file => file !== 'settings-last.json')
    const text = fs.readFileSync(path.join(dir, pending), 'utf8')
    assert.doesNotMatch(text, /sensitive|proxy|homepage|theme/)
    assert.equal(JSON.parse(text).changes.length, 2)
    backupsSeen++
    original(key, value)
  }
  const plan = settings.preview([
    { key: volume, value: 0 }, { key: muted, value: true }, { key: theme, value: 'dark' },
  ])
  assert.equal(values[volume], 0.8)
  assert.equal(plan.changes.length, 2)
  await settings.apply(plan)
  assert.equal(values[volume], 0)
  assert.equal(values[muted], true)
  assert.deepEqual(fs.readdirSync(dir), ['settings-last.json'])
  assert.ok(fs.existsSync(last))
  const restored = createSettings(config, dir)
  const undo = restored.previewUndo()
  assert.equal(undo.changes[0].before, 0)
  assert.equal(undo.changes[0].after, 0.8)
  await restored.apply(undo)
  assert.equal(values[volume], 0.8)
  assert.equal(values[muted], false)
  assert.equal(backupsSeen, 4)
  assert.throws(() => restored.previewUndo(), /没有/)
})

test('async Redux events are awaited, concurrent writes rejected and manual edits preserved', async t => {
  const { config, values, settings } = fixture(t)
  config.set = (key, value) => setTimeout(() => { values[key] = value }, 5)
  const pending = settings.apply(settings.preview([{ key: muted, value: true }]))
  await assert.rejects(settings.apply(settings.preview([{ key: volume, value: 0.45 }])), /正在/)
  await pending
  assert.equal(values[muted], true)
  values[muted] = false
  assert.throws(() => settings.previewUndo(), /后续修改/)
})

test('partial failures restore the original values and preserve the previous backup', async t => {
  const { config, values, settings, last } = fixture(t)
  await settings.apply(settings.preview([{ key: theme, value: 'light' }]))
  const priorBackup = fs.readFileSync(last, 'utf8')
  config.set = (key, value) => {
    values[key] = value
    if (key === muted && value === true) throw Error('sensitive')
  }
  const plan = settings.preview([{ key: volume, value: 0.25 }, { key: muted, value: true }])
  await assert.rejects(settings.apply(plan), /已回退/)
  assert.equal(values[volume], 0.8)
  assert.equal(values[muted], false)
  assert.equal(fs.readFileSync(last, 'utf8'), priorBackup)
  await settings.undo()
  assert.equal(values[theme], 'dark')
})

test('no write on backup failure, damaged backup or unrelated newer backup', async t => {
  const { values, dir, last, settings } = fixture(t)
  fs.writeFileSync(dir, '')
  const request = [{ key: muted, value: true }]
  await assert.rejects(settings.apply(settings.preview(request)), /无法备份/)
  assert.equal(values[muted], false)
  fs.unlinkSync(dir)
  await settings.apply(settings.preview(request))
  const priorUndo = settings.previewUndo()
  await settings.apply(settings.preview([{ key: theme, value: 'light' }]))
  await assert.rejects(settings.apply(priorUndo), /已更新/)
  fs.writeFileSync(last, JSON.stringify({
    id: 'corrupt', changes: [{ key: 'proxy.http.password', before: 'malicious', after: 'sensitive' }],
  }))
  assert.throws(() => settings.previewUndo(), /未开放/)
  assert.equal(values['proxy.http.password'], 'sensitive')
  assert.equal(values[muted], true)
})

test('layout changes respect isolated game and floating panel modes', async t => {
  const { values, settings } = fixture(t)
  const request = [{ key: 'poi.layout.mode', value: 'vertical' }]
  const plan = settings.preview(request)
  values['poi.layout.overlay'] = true
  await assert.rejects(settings.apply(plan), /悬浮面板/)
  values['poi.layout.isolate'] = true
  assert.throws(() => settings.preview(request), /独立窗口/)
})
