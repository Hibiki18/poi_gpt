'use strict'

// Exercise poi 12's original PluginWindowWrap and the built plugin inside
// a separate Electron process. All profiles, Codex replies and host config
// are local fixtures. The real child window stays hidden throughout.
const path = require('node:path')
const fs = require('node:fs')
const fixture = require('./electron-test.cjs')
const { read } = require('./asar.cjs')

function prepare(app, archive) {
  const project = path.resolve(__dirname, '..')
  fs.mkdirSync(path.join(app, 'lib'))
  for (const file of ['index.js', 'lib/panel.js']) fs.copyFileSync(path.join(project, file), path.join(app, file))
  fs.writeFileSync(path.join(app, 'index-plugin.html'), '<!doctype html><body></body>')
  fs.writeFileSync(path.join(app, 'empty.css'), '')
  fs.writeFileSync(path.join(app, 'wrapper.js'), read('views/components/tab-area/plugin-window-wrapper.js'))
  for (const name of ['react', 'react-dom', 'react-dom/client', '@fortawesome/free-brands-svg-icons/faOpenai']) {
    const file = path.join(app, 'node_modules', name + '.js')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const installed = path.join(archive, 'node_modules', name)
    fs.writeFileSync(file, 'module.exports=require(' + JSON.stringify(installed) + ')')
  }
  for (const name of ['views/env', 'views/create-store', 'views/redux/actions/ui']) {
    const file = path.join(app, 'node_modules', name + '.js')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, 'module.exports=window.views[' + JSON.stringify(name) + ']')
  }
}

async function renderer() {
  const { ipcRenderer } = require('electron')
  function fail(error) { ipcRenderer.send('fixture:result', { error: String(error.stack || error) }) }
  window.addEventListener('error', e => fail(e.error))
  try {
    const React = require('react')
    const { createRoot } = require('react-dom/client')
    const { flushSync } = require('react-dom')
    const { BrowserWindow, screen } = require('@electron/remote')
    const id = 'poi-plugin-gpt'
    const key = 'poi.plugin.windowmode.' + id
    const state = { config: { poi: { plugin: { windowmode: {} }, appearance: { customtitlebar: false } } },
      info: {}, misc: {}, plugins: [{ id, enabled: true }] }
    const listeners = new Set()
    const store = {
      getState: () => state,
      subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    }
    let opened = false, child, done, sends = 0, closed = 0
    const config = Object.assign(new (require('node:events').EventEmitter)(), {
      get: (path, fallback) => path === key ? state.config.poi.plugin.windowmode[id]
        : path === 'poi.appearance.customtitlebar' ? false : fallback,
      set(path, next) {
        assert.equal(path, key)
        setTimeout(() => {
          state.config.poi.plugin.windowmode[id] = next
          for (const notify of listeners) notify()
          render()
        }, 20)
      },
    })
    const host = {
      ipcFocusPlugin(target) {
        assert.equal(target, id)
        opened = !!config.get(key)
        render()
      },
    }
    const ipc = { access: name => name === 'MainWindow' ? host : undefined }
    const env = { ROOT: __dirname, APPDATA_PATH: path.join(__dirname, '../../profile'), config, ipc, POI_VERSION: '12.0.1' }
    window.views = { 'views/env': env, 'views/create-store': { store }, 'views/redux/actions/ui': {} }
    require('./src/codex').createCodex = ({ onEvent }) => ({
      connect: async () => onEvent({ type: 'ready', model: 'mock' }),
      listModels: async () => [],
      send: () => new Promise(resolve => { sends++; done = resolve }),
      close: () => { closed++ },
    })
    const plugin = { ...require('./index.js'), id, name: 'poi GPT' }
    const passthrough = ({ children }) => children
    const deps = {
      '@blueprintjs/core': { BlueprintProvider: passthrough },
      '@electron/remote': {
        screen, require: () => ({ stopFileNavigate() {} }),
        BrowserWindow: {
          fromId: n => BrowserWindow.fromId(n),
          getAllWindows: () => BrowserWindow.getAllWindows().map(win => ({
            id: win.id, webContents: win.webContents, once: (...args) => win.once(...args),
            isDestroyed: () => win.isDestroyed(), setClosable(value) { win.setClosable(value) },
            show() {}, setMenu() {}, setAutoHideMenuBar() {}, setMenuBarVisibility() {},
          })),
        },
      },
      'electron-react-titlebar/renderer': {}, 'views/components/etc/menu': { appMenu: null },
      'lib/window-bounds': { restoreWindowState() {}, watchWindowBounds() {} },
      'views/env-parts/theme': { loadStyle: doc => { child = doc.defaultView } },
      'views/utils/tools': { fileUrl: file => require('node:url').pathToFileURL(file).href },
      'styled-components': { styled: { div: { withConfig: () => () => 'div' } }, StyleSheetManager: passthrough },
      '../etc/window-env': { WindowEnv: React.createContext(null) }, './plugin-wrapper': { PluginWrap: plugin.reactClass },
    }
    const resolve = name => deps[name] || require(name)
    resolve.resolve = () => path.join(__dirname, 'empty.css')
    const wrapper = {}
    require('node:vm').compileFunction(fs.readFileSync(path.join(__dirname, 'wrapper.js'), 'utf8'),
      ['require', 'exports'])(resolve, wrapper)
    const root = createRoot(document.body.appendChild(document.createElement('main')))
    function render() {
      const content = !config.get(key) ? React.createElement(plugin.reactClass) : opened ?
        React.createElement(wrapper.PluginWindowWrap, {
          plugin, closeWindowPortal() { opened = false; render() },
        }) : null
      flushSync(() => root.render(content))
    }
    async function wait(label, check) {
      for (let i = 0; i < 160; i++) {
        const value = check()
        if (value) return value
        await new Promise(resolve => setTimeout(resolve, 20))
      }
      throw Error('Timeout: ' + label)
    }
    const detach = () => document.querySelector('[aria-label="拆出独立窗口"]:enabled')
    const dock = () => !child?.closed && child?.document.querySelector('[aria-label="收回到标签页"]:enabled')
    plugin.pluginDidLoad()
    render()
    const chat = plugin.reactClass().props.session
    const pending = chat.send('模拟提问')
    await wait('mock send', () => done)
    chat.setDraft('下一条草稿')
    const initial = await wait('initial tab', detach)
    initial.click()
    await wait('child window', dock)
    assert.ok(child.isWindowMode && !detach())
    assert.equal(child.document.querySelector('textarea').value, '下一条草稿')
    assert.equal(child.document.querySelector('.pg-user').textContent, '模拟提问')
    assert.ok(child.document.querySelector('[aria-label="停止回复"]'))
    assert.equal(closed, 0)
    child.close()
    await wait('closed', () => child.closed && !opened)
    assert.equal(closed, 0)
    host.ipcFocusPlugin(id)
    await wait('reopened', dock)
    assert.equal(child.document.querySelector('textarea').value, '下一条草稿')
    done('完整回复')
    await pending
    await wait('response in child', () => child.document.body.textContent.includes('完整回复'))
    dock().click()
    await wait('tab restored', () => detach() && child.closed)
    assert.equal(document.querySelector('textarea').value, '下一条草稿')
    assert.ok(document.body.textContent.includes('完整回复'))
    detach().click()
    await wait('second detach', dock)
    const input = child.document.querySelector('textarea')
    Object.getOwnPropertyDescriptor(child.HTMLTextAreaElement.prototype, 'value').set.call(input, '来自独立窗口')
    input.dispatchEvent(new child.Event('input', { bubbles: true }))
    await wait('draft from child', () => chat.getDraft() === '来自独立窗口')
    dock().click()
    await wait('second dock', () => detach() && child.closed)
    assert.equal(document.querySelector('textarea').value, '来自独立窗口')
    assert.equal(plugin.reactClass().props.session, chat)
    assert.equal(sends, 1)
    assert.equal(closed, 0)
    root.unmount()
    plugin.pluginWillUnload()
    assert.equal(listeners.size, 0)
    assert.equal(closed, 1)
    ipcRenderer.send('fixture:result', { ok: true })
  } catch (error) { fail(error) }
}

fixture({ prepare, renderer, phases: ['window'], label: 'poi PluginWindowWrap · detach, close, reopen, dock, draft, pending reply' })
