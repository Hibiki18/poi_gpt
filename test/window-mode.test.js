'use strict'

const assert = require('node:assert/strict')
const test = require('node:test')
const { createWindowMode } = require('../src/window-mode')

const id = 'poi-plugin-gpt'
const key = 'poi.plugin.windowmode.' + id

function setup(t, { pinned = false, secondary = false } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const mode = {}
  const data = {
    ui: { activeMainTab: id },
    config: { poi: { plugin: { windowmode: mode, pin: pinned ? { [id]: {} } : {} }, appearance: { customtitlebar: false } } },
    plugins: [{ id, enabled: true, reactClass() {} }],
  }
  if (secondary) data.plugins.push({ id: 'other', enabled: true, reactClass() {} })
  const subscriptions = new Set()
  const changes = [], tabs = [], focus = [], state = {}
  const host = { ipcFocusPlugin: plugin => focus.push(plugin) }
  const ipc = { access: name => name === 'MainWindow' ? host : undefined }
  const control = createWindowMode({
    store: { getState: () => data, subscribe(fn) { subscriptions.add(fn); return () => subscriptions.delete(fn) } },
    ipc, switchTab: tab => tabs.push(tab),
    config: { set: (...args) => changes.push(args), delete: name => changes.push([name]) },
    update: patch => Object.assign(state, patch),
  })
  const emit = value => { mode[id] = value; for (const fn of subscriptions) fn() }
  t.after(() => control.dispose())
  return { control, host, emit, state, changes, focus, tabs, subscriptions, advance: ms => t.mock.timers.tick(ms) }
}

test('wait for the host mode before opening, and the actual remounted tab before focusing', t => {
  const { control, emit, state, changes, focus, tabs, subscriptions, advance } = setup(t)
  control.mount(false)
  control.toggle()
  control.toggle()
  advance(500)
  assert.deepEqual(changes, [[key, true]])
  assert.deepEqual(focus, [])
  emit(true)
  emit(true)
  assert.deepEqual(focus, [])
  advance(100)
  assert.deepEqual(focus, [id])
  assert.deepEqual(tabs, [{ activeMainTab: 'main-view' }])
  assert.equal(state.switchingWindow, true)
  control.mount(true)
  assert.equal(state.detached, true)
  assert.equal(state.floatingPin, true)
  assert.equal(state.switchingWindow, false)
  assert.equal(subscriptions.size, 0)
  control.toggle()
  emit(false)
  advance(100)
  assert.deepEqual(focus, [id])
  control.mount(false)
  advance(100)
  assert.deepEqual(focus, [id, id])
  assert.deepEqual(changes, [[key, true], [key, false]])
  assert.equal(state.detached, false)
  assert.equal(state.switchingWindow, false)
  assert.equal(subscriptions.size, 0)
})

test('pinned or already opened windows do not receive a duplicate open request', t => {
  const a = setup(t, { pinned: true, secondary: true })
  a.control.toggle()
  a.emit(true)
  a.advance(100)
  assert.deepEqual(a.focus, [])
  a.control.mount(true)
  assert.equal(a.state.switchingWindow, false)
  assert.deepEqual(a.tabs, [])
  assert.deepEqual(a.changes, [[key, true]])
  a.control.mount(false)
  a.control.toggle()
  a.emit(true)
  a.control.mount(true)
  a.advance(100)
  assert.deepEqual(a.focus, [])
  assert.equal(a.state.switchingWindow, false)
})

test('when IPC is missing, keep the tab and show a built-in menu fallback', t => {
  const m = setup(t)
  delete m.host.ipcFocusPlugin
  m.control.toggle()
  assert.match(m.state.windowError, /插件列表/)
  assert.equal(m.state.switchingWindow, false)
  assert.deepEqual(m.changes, [])
  assert.equal(m.subscriptions.size, 0)
})

test('a window that never mounts restores the prior setting and releases listeners', t => {
  const m = setup(t)
  m.control.toggle()
  m.emit(true)
  m.advance(100)
  m.advance(6000)
  assert.deepEqual(m.changes, [[key, true], [key]])
  assert.equal(m.state.switchingWindow, false)
  assert.ok(m.state.windowError)
  assert.equal(m.subscriptions.size, 0)
})

test('host changes win races and plugin unload cancels delayed focus', t => {
  const m = setup(t)
  m.control.toggle()
  m.emit(true)
  m.emit(false)
  m.advance(100)
  assert.deepEqual(m.changes, [[key, true]])
  assert.deepEqual(m.focus, [])
  m.control.toggle()
  m.emit(true)
  m.control.dispose()
  m.advance(8000)
  assert.deepEqual(m.focus, [])
  assert.equal(m.subscriptions.size, 0)
})
