'use strict'

// Exercise the installed poi loader, including its real import() and cache
// eviction, without opening Electron or using the player's profile.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { Module } = require('node:module')
const path = require('node:path')
const { JSDOM } = require('jsdom')
const React = require('react')
const { read } = require('./asar.cjs')
const { deploy } = require('./deploy.cjs')

const project = path.resolve(__dirname, '..')
const modules = path.join(project, 'node_modules')
const pkg = require('../package.json')
const version = JSON.parse(read('package.json')).version
const manager = 'views/services/plugin-manager/'
const fromNpm = process.argv[2] === '--npm'

// Use a separate package folder. poi clears all require.cache entries whose
// names contain the plugin directory's basename, which must exclude React.
function stage(dir, views) {
  const root = path.join(dir, 'node_modules')
  fs.mkdirSync(path.join(dir, 'poi'))
  const plugin = path.join(dir, 'poi', fromNpm ? 'plugins' : 'plugins-extra', 'node_modules', pkg.name)
  if (fromNpm) {
    // Exercise the installed package as-is, without the offline deploy file filter.
    assert.ok(process.argv[3], 'Expected path to the installed npm package')
    fs.cpSync(process.argv[3], plugin, { recursive: true })
  } else {
    assert.equal(deploy({ appData: dir, source: process.argv[2] || project }).status, 'installed')
  }
  // Let the plugin's own CommonJS requires resolve like poi's views/*.
  window.views = views
  for (const name of Object.keys(views)) {
    const file = path.join(root, name + '.js')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, 'module.exports = window.views[' + JSON.stringify(name) + ']')
  }
  return plugin
}

function loadManager(stubs) {
  // Compile unmodified CommonJS files. A require(resolved) fallback here
  // is an error: it could hide missing named exports on the import() path.
  const deps = new Map(Object.entries(stubs))
  for (const name of ['types', 'read-plugin', 'lifecycle']) {
    const file = manager + name + '.js'
    const mod = new Module(file)
    mod.filename = path.join(__dirname, file)
    mod.require = key => {
      assert.ok(deps.has(key), 'Unexpected dependency or import fallback: ' + key)
      return deps.get(key)
    }
    mod._compile(read(file), mod.filename)
    deps.set('./' + name, mod.exports)
  }
  return { ...deps.get('./read-plugin'), ...deps.get('./lifecycle') }
}

function fleetFixture() {
  // Run the installed formula implementation with synthetic selector inputs.
  const mod = new Module('views/utils/game-utils.js')
  mod.require = id => ({
    '@blueprintjs/core': { Intent: {} }, './color': { shipAvatarColor: {} }, './tools': {}, lodash: {},
  })[id]
  mod._compile(read('views/utils/game-utils.js'), mod.id)
  const ships = (state, i) => state.info.fleets[i].api_ship.filter(x => x > 0).map(id => state.info.ships[id])
  return {
    'views/utils/game-utils': mod.exports,
    'views/utils/selectors': {
      fleetSlotCountSelectorFactory: i => s => s.info.fleets[i].api_ship.length,
      fleetShipsDataWithEscapeSelectorFactory: i => s => ships(s, i).map(ship => [ship]),
      fleetShipsEquipDataWithEscapeSelectorFactory: i => s => ships(s, i).map(ship => ship.api_slot.map((id, j) => [
        s.info.equips[id], s.const.$equips[s.info.equips[id].api_slotitem_id], ship.api_onslot[j],
      ])),
    },
  }
}

async function check(dir) {
  const { createRoot } = require('react-dom/client')
  const { flushSync } = require('react-dom')
  const events = new Map([['game.start', new Set()], ['game.response', new Set()], ['unload', new Set()]])
  for (const method of ['addEventListener', 'removeEventListener']) {
    const native = window[method].bind(window)
    window[method] = (key, listener, options) => {
      events.get(key)?.[method === 'addEventListener' ? 'add' : 'delete'](listener)
      native(key, listener, options)
    }
  }
  const appData = path.join(dir, 'empty-user-data')
  const state = { info: {}, plugins: [], misc: {}, ui: {} }
  const subscriptions = new Set()
  const store = {
    getState: () => state,
    subscribe(fn) { subscriptions.add(fn); return () => subscriptions.delete(fn) },
    dispatch() { assert.fail('Unexpected action during plugin startup') },
  }
  const config = { get: (_, fallback) => fallback, set: () => assert.fail('Unexpected setting change') }
  const views = {
    ...fleetFixture(),
    'views/env': { ROOT: dir, APPDATA_PATH: appData, POI_VERSION: version, config },
    'views/create-store': { store, extendReducer() {} },
    'views/redux/actions/ui': { createTabSwitchAction: payload => ({ payload }) },
  }
  const pluginDir = stage(dir, views)
  const entry = require.resolve(pluginDir)
  const { readPlugin, enablePlugin, disablePlugin } = loadManager({
    ...views, module: Module, path, url: require('node:url'), react: React,
    '@electron/remote': { require(key) {
      if (key === './lib/window') return {}
      assert.equal(key, './lib/utils')
      return { error(error) { throw error } }
    } },
    'fs-extra': {
      realpathSync: fs.realpathSync, lstatSync: fs.lstatSync,
      async readJson(file) {
        if (file === path.join(dir, 'assets/data/plugin.json')) return JSON.parse(read('assets/data/plugin.json'))
        assert.equal(file, path.join(pluginDir, 'package.json'))
        return JSON.parse(fs.readFileSync(file, 'utf8'))
      },
    },
    lodash: { omit(obj, key) { const result = { ...obj }; delete result[key]; return result } },
    '@skagami/react-fontawesome': () => null,
    'react-i18next': {}, 'react-remarkable': () => null, semver: {},
    'views/env-parts/i18next': {}, 'views/utils/tools': {},
    './plugin-i18n': { updateI18n: plugin => plugin }, './npm-utils': {},
  })
  function checkListeners(count) {
    assert.equal(subscriptions.size, count, 'Redux subscriptions')
    for (const [key, handlers] of events) assert.equal(handlers.size, count, key + ' listeners')
  }

  let plugin = await readPlugin(pluginDir, !fromNpm)
  assert.equal(plugin.packageName, pkg.name)
  if (fromNpm) assert.equal(plugin.version, pkg.version)
  assert.equal(plugin.name, pkg.poiPlugin.name)
  assert.equal(plugin.id, pkg.name)
  if (plugin.packageData?.author?.url) {
    assert.equal(plugin.link, pkg.author.url)
    assert.equal(plugin.description, pkg.poiPlugin.description)
  }
  assert.deepEqual(plugin.displayIcon.props.icon, ['fab', 'openai'])
  const brand = require('@fortawesome/free-brands-svg-icons/faOpenai').faOpenai
  assert.ok(read('node_modules/@fortawesome/free-brands-svg-icons/faOpenai.js').includes(brand.icon[4]))
  assert.equal(plugin.isExtra, !fromNpm)
  assert.ok(plugin.enabled && !plugin.needRollback)
  checkListeners(0)
  let previous
  for (let cycle = 1; cycle <= 2; cycle++) {
    plugin = await enablePlugin(plugin)
    assert.ok(plugin.enabled && plugin.isRead && !plugin.isBroken, 'poi failed to import the plugin')
    for (const key of ['reactClass', 'pluginDidLoad', 'pluginWillUnload']) {
      assert.equal(typeof plugin[key], 'function', 'Missing named export ' + key)
    }
    checkListeners(1)
    plugin.pluginDidLoad()
    checkListeners(1)
    const element = plugin.reactClass()
    assert.ok(React.isValidElement(element) && element.type)
    const session = element.props.session
    assert.notEqual(session, previous)
    assert.equal(session.snapshot().status, 'offline')
    assert.equal(session.snapshot().revision, 0)
    const panel = createRoot(document.body.firstElementChild)
    flushSync(() => panel.render(React.createElement(plugin.reactClass)))
    assert.ok(document.querySelector('.poi-gpt textarea'))
    assert.equal(document.querySelector('.pg-header svg[data-icon="openai"] path').getAttribute('d'), brand.icon[4])
    flushSync(() => {
      state.info = { basic: { api_member_id: 'sample', api_level: cycle + 10 } }
      for (const notify of subscriptions) notify()
      window.dispatchEvent(new window.CustomEvent('game.response', { detail: { path: '/kcsapi/api_port/port' } }))
    })
    assert.ok(document.querySelector('.pg-source').textContent.includes('Lv. ' + (cycle + 10)))
    assert.equal(session.snapshot().level, cycle + 10)
    assert.equal(session.snapshot().revision, 1)
    assert.equal(session.snapshot().fresh, true)
    if (typeof session.setVoyage === 'function') {
      const master = { api_id: 1, api_type: [0, 0, 6], api_tyku: 10, api_saku: 1 }
      state.const = { $equips: { 1: master } }
      state.info.ships = { 25: { api_id: 25, api_slot: [81], api_onslot: [16], api_sakuteki: [31] } }
      state.info.equips = { 81: { api_level: 0, api_slotitem_id: 1 } }
      state.info.fleets = [{ api_id: 1, api_ship: [25, -1, -1, -1, -1, -1] }]
      const actual = session.readLocal({ section: 'fleetAnalysis', fleetId: 1 }).items[0]
      const preview = session.readLocal({ section: 'fleetAnalysis', shipIds: [25] }).items[0]
      assert.deepEqual(actual.airPower, { min: 40, max: 40, basic: 40 })
      assert.deepEqual(preview.airPower, actual.airPower)
      assert.deepEqual(actual.los33, [1, 2, 3, 4].map(n =>
        Number((Math.sqrt(30) + 0.6 * n - Math.ceil((cycle + 10) * 0.4) + 10).toFixed(2))))
      assert.deepEqual(preview.los33, actual.los33)
      assert.equal(session.readLocal({ section: 'catalog', search: 'B214' }).items[0].id, 1042)
    }
    panel.unmount()
    plugin = await disablePlugin(plugin)
    assert.equal(plugin.enabled, false)
    checkListeners(0)
    assert.equal(require.cache[entry], undefined)
    window.dispatchEvent(new window.Event('game.response'))
    assert.equal(session.snapshot().revision, 1)
    previous = session
  }
  assert.ok(!fs.existsSync(appData), 'The loader should not create profile data')
  const mode = fromNpm ? 'npm' : 'plugins-extra'
  console.log('poi ' + version + ' · ' + pkg.name + ' (' + mode + ') · readPlugin, import(), enable, render, refresh, disable, re-enable: OK')
}

async function main() {
  const dom = new JSDOM('<!doctype html><body><div></div></body>')
  global.window = Object.assign(dom.window, { POI_VERSION: version, language: 'zh-CN' })
  global.document = window.document
  const dir = fs.mkdtempSync(path.join(modules, '.poi-check-'))
  const cp = require('node:child_process')
  const spawn = cp.spawn
  cp.spawn = () => assert.fail('Plugin startup attempted to launch a subprocess')
  try {
    await check(dir)
  } finally {
    cp.spawn = spawn
    dom.window.close()
    delete global.document
    delete global.window
    assert.equal(path.dirname(fs.realpathSync(dir)), fs.realpathSync(modules))
    assert.match(path.basename(dir), /^\.poi-check-[a-zA-Z0-9]+$/)
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
