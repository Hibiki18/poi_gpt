'use strict'

const path = require('node:path')
const React = require('react')
const { Panel } = require('./lib/panel')
const { createSession } = require('./src/session')

let session

// poi 12 loads compiled JS through dynamic import and spreads the module
// namespace. Use static named exports so import() and require() both work.
exports.pluginDidLoad = function pluginDidLoad() {
  if (session) return
  const { config, ipc, APPDATA_PATH, POI_VERSION } = require('views/env')
  const { store } = require('views/create-store')
  const { createTabSwitchAction } = require('views/redux/actions/ui')
  session = createSession({
    store, config, ipc, version: POI_VERSION, events: window,
    directory: path.join(APPDATA_PATH, 'poi-plugin-gpt'),
    switchTab: tabInfo => store.dispatch(createTabSwitchAction({ tabInfo })),
  })
}

exports.reactClass = function PoiGPT() {
  if (!session) return React.createElement('div', null, 'poi GPT 未启动，请在插件管理中重新启用。')
  return React.createElement(Panel, { session })
}

exports.pluginWillUnload = function pluginWillUnload() {
  session?.dispose()
  session = undefined
}
