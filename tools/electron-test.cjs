'use strict'

// Run an isolated local fixture in a disposable copy of poi's Electron runtime.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { archivePath, runtimePath } = require('./poi-paths.cjs')

function main() {
  const { app, BrowserWindow, ipcMain, session } = require('electron')
  const remote = require('@electron/remote/main')
  const profile = path.resolve(__dirname, '../../profile')
  app.setPath('userData', profile)
  app.disableHardwareAcceleration()
  remote.initialize()
  const finish = value => {
    fs.writeFileSync(path.join(profile, 'result.json'), JSON.stringify(value))
    app.exit(value.ok ? 0 : 1)
  }
  setTimeout(() => finish({ error: 'fixture timeout' }), 15000)
  app.whenReady().then(async () => {
    session.defaultSession.webRequest.onBeforeRequest((request, done) => done({ cancel: !request.url.startsWith('file:') }))
    const win = new BrowserWindow({
      show: false, webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false },
    })
    const popup = require('node:url').pathToFileURL(path.join(__dirname, 'index-plugin.html')).href
    win.webContents.setWindowOpenHandler(({ url }) =>
      process.env.POI_TEST_PHASE === 'window' && url === popup + '?poi-plugin-gpt'
        ? { action: 'allow', overrideBrowserWindowOptions: {
          show: false, webPreferences: { nodeIntegration: false, backgroundThrottling: false },
        } } : { action: 'deny' })
    remote.enable(win.webContents)
    ipcMain.once('fixture:result', (event, result) => {
      if (event.sender === win.webContents) finish({ ...result, version: process.versions.electron })
    })
    await win.loadFile(path.join(__dirname, 'test.html'))
  }).catch(error => finish({ error: error.message }))
}

function run(dir, { renderer, phases, prepare, label }) {
  const archive = archivePath()
  const source = runtimePath(archive)
  const app = path.join(dir, 'resources', 'app')
  const profile = path.join(dir, 'profile')
  fs.mkdirSync(app, { recursive: true })
  fs.mkdirSync(profile)
  // A private runtime copy keeps the packaged poi application and updater out
  // of this test. No changes to the installed executable or its resources.
  for (const file of fs.readdirSync(source)) {
    if (/\.(dll|pak|dat|bin)$/.test(file)) fs.copyFileSync(path.join(source, file), path.join(dir, file))
  }
  const runtime = path.join(dir, 'history-check.exe')
  fs.copyFileSync(path.join(source, 'poi.exe'), runtime)
  fs.mkdirSync(path.join(dir, 'locales'))
  for (const file of ['en-US.pak', 'zh-CN.pak']) {
    fs.copyFileSync(path.join(source, 'locales', file), path.join(dir, 'locales', file))
  }
  const remote = path.join(app, 'node_modules', '@electron', 'remote')
  const installed = path.join(archive, 'node_modules', '@electron', 'remote')
  fs.mkdirSync(remote, { recursive: true })
  for (const key of ['index', 'main']) {
    fs.writeFileSync(path.join(remote, key + '.js'),
      'module.exports = require(' + JSON.stringify(key === 'main' ? path.join(installed, 'main') : installed) + ')')
  }
  fs.cpSync(path.resolve(__dirname, '../src'), path.join(app, 'src'), { recursive: true })
  fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ name: 'poi-gpt-history-test', main: 'main.js' }))
  const prefix = "const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');\n"
  fs.writeFileSync(path.join(app, 'main.js'), prefix + '(' + main.toString() + ')()')
  fs.writeFileSync(path.join(app, 'renderer.js'), prefix + '(' + renderer.toString() + ')()')
  fs.writeFileSync(path.join(app, 'test.html'), '<!doctype html><meta charset="utf-8"><body><script>require("./renderer")</script>')
  prepare?.(app, archive)
  for (const phase of phases) {
    const env = { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, TEMP: profile, TMP: profile, POI_TEST_PHASE: phase }
    delete env.ELECTRON_RUN_AS_NODE
    const status = path.join(profile, 'result.json')
    if (fs.existsSync(status)) fs.unlinkSync(status)
    const child = spawnSync(runtime, ['--user-data-dir=' + profile, '--disable-background-networking', '--lang=en-US'],
      { cwd: dir, env, timeout: 25000, windowsHide: true, encoding: 'utf8' })
    if (child.error) throw child.error
    assert.ok(fs.existsSync(status), 'No result ' + child.status + ' ' + child.stderr.slice(-600))
    const result = JSON.parse(fs.readFileSync(status, 'utf8'))
    assert.equal(result.ok, true, result.error)
    assert.equal(child.status, 0)
    console.log('Electron ' + result.version + ' · ' + label + ' · ' + phase + ' OK')
  }
}

module.exports = function fixture(options) {
  const artifacts = path.resolve(__dirname, '..', 'artifacts')
  fs.mkdirSync(artifacts, { recursive: true })
  const dir = fs.mkdtempSync(path.join(artifacts, '.history-'))
  try { run(dir, options) } finally {
    assert.equal(path.dirname(fs.realpathSync(dir)), fs.realpathSync(artifacts))
    assert.match(path.basename(dir), /^\.history-[a-z0-9]{6}$/i)
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  }
}
