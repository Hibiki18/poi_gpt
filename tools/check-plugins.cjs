'use strict'

// Read installed manifests and packaged static tables only. Do not execute
// third-party plugin code or use a real profile for local data lookups.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { pluginPath } = require('./poi-paths.cjs')
const { pluginCatalog, queryPlugin, versions } = require('../src/plugins')

const marker = 'PRIVATE_FIXTURE'
const memberId = '987654321012'
const nicknameId = '876543210123'
const prefix = 'poi-plugin-'
const known = new Set(Object.keys(versions).map(key => prefix + key))
const problems = []

function readRegistry(root) {
  const plugins = []
  for (const name of fs.readdirSync(root).sort()) {
    if (!name.startsWith(prefix) || name === 'poi-plugin-gpt') continue
    if (!/^poi-plugin-[\w-]{1,80}$/.test(name)) {
      problems.push('发现格式异常的插件目录名，已跳过')
      continue
    }
    const dir = path.join(root, name)
    try {
      if (!fs.lstatSync(dir).isDirectory()) throw Error()
      const file = path.join(dir, 'package.json')
      const stat = fs.lstatSync(file)
      if (!stat.isFile() || stat.size > 1024 * 1024) throw Error()
      const pkg = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (pkg.name !== name || !/^[0-9][.\w+-]{0,32}$/.test(pkg.version) || !pkg.poiPlugin) throw Error()
      // Some published plugins retain a .cjsx/.es main and ship index.js.
      // Match Node's directory fallback without evaluating the module.
      const entry = path.resolve(dir, pkg.main || 'index.js')
      if (!entry.startsWith(dir + path.sep) || ![entry, path.join(dir, 'index.js')].some(p =>
        fs.existsSync(p) && fs.lstatSync(p).isFile())) throw Error()
      plugins.push({
        id: pkg.poiPlugin.id || name, packageName: name, version: pkg.version,
        pluginPath: dir, isExtra: true, isRead: true, isInstalled: true, enabled: true, isBroken: false,
        packageData: { privateValue: marker },
      })
    } catch {
      problems.push(name + ' 元信息或入口无效')
    }
  }
  return plugins
}

function sample(plugins) {
  const at = Date.UTC(2026, 1, 9)
  const battle = { map: '1-1', time_: at, route_: 1, route: 'A (1)', rank: 'S', raw: marker }
  const logs = {}
  for (const type of ['attack', 'mission', 'createitem', 'createship', 'resource', 'retirement']) {
    logs[type] = { data: [[at, '1-1', '成功', 1, 2, 3, 4, 5, 6, 7, 8, 9]], description: marker }
  }
  const ext = {}
  const set = (key, payload) => { ext[prefix + key] = { _: { ...payload, cookie: marker } } }
  set('akashic-records', logs)
  set('battle-detail', {
    indexes: [battle], sortieIndexes: [{ indexes: [battle] }],
    ui: { battle: { map: [1, 1, 1], time: at, fleet: { main: [{ api_ship_id: 1, api_member_id: memberId }] } } },
  })
  set('ezexped', { ready: true, selectedExpeds: { 2: 2 }, fleetId: 2 })
  set('hensei-nikki', { initStatus: { init: true }, henseiData: { data: {
    [marker]: { note: marker, fleets: [[{ id: 1, lv: 15, slots: [{ id: 1, lv: 1 }] }]] },
  } } })
  set('mo2', { ready: true, fleets: { watchlist: [{ type: 'fleet', fleetId: 2, name: marker }] } })
  set('prophet', { battle: { sortieState: 2, mainFleet: [{ id: 1, nowHP: 10, raw: marker }] } })
  set('quest-info-2', { tabId: '2', questList: [{ api_no: 201, api_title: '任務', api_state: 2 }] })
  set('quest-info', { quests: { 201: { wiki_id: 'Bd1', condition: '出击获胜' } } })
  set('ship-info', { ready: true, bookmark: { [marker]: { comment: marker } } })
  set('wheres-my-fuel-gone', { records: [{ time: at, map: { id: '1-1' }, fleet: [{ consumption: [1, 2, 3] }] }] })
  return {
    plugins, ext, misc: { canNotify: true },
    config: {
      poi: { misc: { language: 'zh-CN' } }, proxy: { password: marker },
      plugin: {
        Akashic: { nickNameId: nicknameId, dataPath: marker },
        'poi-plugin-starcraft': { plans: { 1: { 3: 1 } } },
        'poi-plugin-lock-reminder': { selectedShips: [2], customNotifyCategory: 'will' },
      },
    },
    const: {
      $ships: {
        1: { api_id: 1, api_name: '吹雪', api_yomi: 'ふぶき', api_fuel_max: 15, api_bull_max: 20 },
        2: { api_id: 2, api_name: '白雪', api_yomi: 'しらゆき' },
      },
      $equips: { 1: { api_id: 1, api_name: '試作装備', api_type: [0, 0, 1] } },
      $missions: { 2: { api_id: 2, api_name: '長距離練習航海', api_time: 30, api_use_fuel: 0.5, api_use_bull: 0 } },
      $maps: { 11: { api_id: 11, api_name: '鎮守府正面海域' } },
    },
    info: {
      basic: { api_member_id: memberId, api_nickname_id: nicknameId, api_nickname: marker, api_token: marker },
      ships: { 101: { api_id: 101, api_ship_id: 1, api_lv: 15, api_cond: 49, api_fuel: 15, api_bull: 20,
        api_locked: 0, api_slot: [202], api_member_id: memberId } },
      equips: { 202: { api_id: 202, api_slotitem_id: 1, api_level: 1 } },
      fleets: [{ api_id: 2, api_ship: [101], api_name: marker }],
      maps: { 11: { api_id: 11, api_required_defeat_count: 4, api_defeat_count: 2 } },
      airbase: [{ api_area_id: 6, api_rid: 1, api_name: marker, api_plane_info: [] }],
    },
    wctf: {
      arsenal_all: { 1: {} }, arsenal_weekday: Array.from({ length: 7 }, () => ({ improvements: [[1]] })),
      items: { 1: { improvement: [{ req: [[Array(7).fill(true), [1]]], resource: [[1, 2, 3, 4], [2, 3, 4, 5]] }] } },
    },
  }
}

function inspect(value) {
  const json = JSON.stringify(value)
  if (!json || json.includes(marker) || json.includes(memberId) || json.includes(nicknameId) ||
      /"(?:[a-z_]*(?:token|cookie|authorization|password|secret)|api_member_id|api_nickname(?:_id)?|memberId|nickname|pluginPath|packageData|dataPath|raw|packet)"\s*:/i.test(json) ||
      /[A-Za-z]:\\\\|https?:\/\//i.test(json)) throw Error()
  return JSON.parse(json)
}

function check(root, appData) {
  const plugins = readRegistry(root)
  const state = sample(plugins)
  const context = { appData, changedAccount: false, refreshed: new Set(), cache: true }
  const catalog = inspect(pluginCatalog(state))
  const listed = inspect(queryPlugin(state, { plugin: 'list' }, context)).plugins
  if (JSON.stringify(catalog) !== JSON.stringify(listed)) problems.push('插件列表与工具输出不符')
  const seen = new Set()
  let count = 0
  for (const pkg of plugins) {
    const id = pkg.packageName
    const entry = catalog.find(p => p.id === id)
    if (!entry?.enabled || entry.version !== pkg.version || !entry.label) {
      problems.push(id + ' 插件汇总缺少包信息')
      continue
    }
    seen.add(id)
    const sections = Object.keys(entry.sections || {})
    if (!known.has(id) || !sections.length) {
      problems.push(id + ' ' + pkg.version + ' 尚未适配')
      continue
    }
    const expected = versions[id.slice(prefix.length)]
    if (expected !== pkg.version) problems.push(id + ' 版本变化 ' + expected + ' → ' + pkg.version)
    const before = count
    for (const section of sections) {
      try {
        const result = inspect(queryPlugin(state, { plugin: id, section, search: '', offset: 0, limit: 10 }, context))
        if (result.error || result.plugin !== id || result.section !== section || result.version !== pkg.version ||
            !result.source || (result.items && (!Array.isArray(result.items) || !result.items.length || result.items.length > 10))) {
          throw Error()
        }
        if (id === 'poi-plugin-ezexped' && section === 'missions' && !result.items?.[0].base) throw Error()
        count++
      } catch {
        problems.push(id + ' / ' + section + ' 返回数据未通过校验')
      }
    }
    console.log(id, pkg.version, (count - before) + '/' + sections.length)
  }
  for (const id of known) if (!seen.has(id)) problems.push(id + ' 本机未检测到')
  console.log('安装包 ' + seen.size + ' 个，已通过样例查询 ' + count + ' 项。模拟启用，不读取用户游戏记录。')
}

try {
  const root = fs.realpathSync(pluginPath())
  const appData = fs.mkdtempSync(path.join(os.tmpdir(), 'poi-gpt-check-'))
  try { check(root, appData) } finally { fs.rmdirSync(appData) }
} catch {
  problems.push('插件目录或样例校验失败。可将 POI_PLUGIN_DIR 设为 poi 第三方插件的 node_modules 目录。')
}
if (problems.length) {
  for (const problem of problems) console.error(problem)
  process.exitCode = 1
}
