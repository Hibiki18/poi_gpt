'use strict'

const path = require('node:path')
const suites = [
  require('./plugin-records'), require('./plugin-inventory'),
  require('./plugin-fleet'), require('./plugin-battle'),
]
const registry = new Map(suites.flatMap(s => s.adapters).map(a => [a.id, a]))
// Inventory taken from installed packages, not from poi's recommended list.
const versions = {
  'akashic-records': '8.3.2', 'battle-detail': '6.0.7', ezexped: '1.9.2', 'hensei-nikki': '5.0.5',
  'item-improvement': '7.1.3', 'item-info': '6.0.0', 'lock-reminder': '1.0.6', 'map-hp': '6.3.0',
  mo2: '0.8.3', 'navy-album': '1.7.21', prophet: '9.3.3', 'quest-info-2': '0.15.17',
  'ship-info': '10.1.0', subtitle: '1.6.0', 'wheres-my-fuel-gone': '0.7.4',
}
const PLUGIN_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    plugin: { type: 'string', enum: ['list', ...registry.keys()], description: '先用 list 查已安装的插件及其各自可用的 section。' },
    section: { type: 'string', description: '取自插件目录的 sections 键名，默认第一个。' },
    search: { type: 'string', maxLength: 80, description: '日文原名、编号或插件支持的文本' },
    offset: { type: 'integer', minimum: 0 },
    limit: { type: 'integer', minimum: 1, maximum: 40 },
  },
  required: ['plugin'],
}

function records(state) {
  return Array.isArray(state.plugins) ? state.plugins : []
}
function pluginCatalog(state) {
  return records(state).filter(p => p?.packageName !== 'poi-plugin-gpt' && /^poi-plugin-[a-z0-9_-]{1,80}$/i.test(p?.packageName))
    .slice(0, 100).map(p => {
      const id = p.packageName
      const adapter = registry.get(id)
      const version = /^[\d][.\w+-]{0,32}$/.test(p.version) ? p.version : undefined
      const tested = versions[id.slice(11)]
      return {
        id, version, checkedVersion: tested, versionMismatch: version !== tested,
        enabled: !!p.enabled && !p.isBroken && p.isRead !== false,
        label: adapter?.label || id, description: adapter?.description || '只显示插件状态，尚未接入数据',
        sections: adapter?.sections || {},
      }
    })
}

function queryPlugin(state, args, context = {}) {
  const catalog = pluginCatalog(state)
  if (args?.plugin === 'list') return { plugins: catalog }
  const adapter = registry.get(args?.plugin)
  const record = catalog.find(p => p.id === args?.plugin)
  if (!adapter || !record) return { error: '插件未安装或尚未适配，请先查看插件目录。' }
  const { id, version, label } = record
  const { search = '', offset = 0, limit = 12, section = Object.keys(adapter.sections)[0] } = args
  if (typeof section !== 'string' || !Object.hasOwn(adapter.sections, section) ||
      typeof search !== 'string' || search.length > 80 || !Number.isSafeInteger(offset) || offset < 0 ||
      !Number.isInteger(limit) || limit < 1 || limit > 40 ||
      Object.keys(args).some(key => !Object.hasOwn(PLUGIN_SCHEMA.properties, key))) {
    return { error: '查询参数无效，请按插件目录中的栏目查询。' }
  }
  const meta = { plugin: id, version, section, label }
  if (!record.enabled) return { ...meta, note: '请先在 poi 插件管理中启用此插件并等待加载。' }
  const dir = records(state).find(p => p.packageName === id)?.pluginPath
  const pluginDir = typeof dir === 'string' && path.isAbsolute(dir) && path.basename(dir) === id ? dir : undefined
  try {
    const result = adapter.query(state, { section, search, offset, limit }, { ...context, pluginDir })
    const source = [
      label + ' ' + (version ?? ''), record.versionMismatch ? '与核对版本不同，请复核' : '',
      id === 'poi-plugin-quest-info-2' && section === 'catalog' ? '本地公共任务表，不含账号进度' :
        state.misc?.canNotify ? '本次已到达母港，插件可能仍有缓存' : '本次尚未到达母港，可能是上次缓存',
    ].filter(Boolean).join(' · ')
    return { ...result, ...meta, source }
  } catch {
    return { ...meta, error: '插件资料暂不可用，请核对插件版本和加载状态。' }
  }
}
module.exports = { PLUGIN_SCHEMA, pluginCatalog, queryPlugin, versions }
