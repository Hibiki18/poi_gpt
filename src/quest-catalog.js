'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { label } = require('./game-fields')

const QUEST = 'poi-plugin-quest-info-2'
const codeOf = code => typeof code === 'string' && /^[a-z][a-z0-9_-]{0,19}$/i.test(code) ? code : undefined
let cache

// 0.15.17 embeds the JSON assets in its source map. Only consume fixed JSON
// entries. Do not import the plugin bundle or resolve any paths from the map.
function readTable(dir) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir) || path.basename(dir) !== QUEST || /^\\\\/.test(dir)) return {}
  try {
    const file = path.join(dir, 'dist', 'index.js.map')
    const stat = fs.lstatSync(file)
    if (!stat.isFile() || stat.size > 16 * 1024 * 1024 || path.relative(file, fs.realpathSync(file))) return {}
    const key = [file, stat.size, stat.mtimeMs, stat.ino].join('|')
    if (cache?.key === key) return cache.table
    const map = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (!Array.isArray(map.sources) || !Array.isArray(map.sourcesContent)) return {}
    function json(name) {
      const index = map.sources.indexOf('../build/' + name + '.json')
      if (index < 0 || typeof map.sourcesContent[index] !== 'string') return {}
      try { return JSON.parse(map.sourcesContent[index]) || {} } catch { return {} }
    }
    const jp = json('kcanotifyGamedata/quests-jp')
    const cn = json('kcanotifyGamedata/quests-scn')
    const wiki = json('kcQuestsData/quests-scn')
    const table = {}
    for (const id of new Set([...Object.keys(jp), ...Object.keys(cn), ...Object.keys(wiki)])) {
      if (!/^[1-9]\d{0,6}$/.test(id)) continue
      const entry = wiki[id]
      const wikiId = codeOf(entry?.code) || codeOf(jp[id]?.code) || codeOf(cn[id]?.code)
      if (!wikiId) continue
      table[id] = {
        id: Number(id), wikiId, name: label(jp[id]?.name, 160),
        nameZh: label(entry?.name, 160) || label(cn[id]?.name, 160),
        condition: label(entry?.memo2, 850) || label(cn[id]?.memo, 850) || label(entry?.desc, 850) || label(cn[id]?.desc, 850),
        conditionJa: label(jp[id]?.memo, 850) || label(jp[id]?.desc, 850),
        prerequisites: Array.isArray(entry?.pre) ? entry.pre.slice(0, 24).map(codeOf).filter(Boolean) : undefined,
        rewards: label(entry?.rewards, 650) || label(cn[id]?.rewards, 650),
      }
    }
    cache = { key, table }
    return table
  } catch { return {} }
}

function questCatalog(state) {
  // The compatibility reducer is asynchronous and may be empty for some
  // languages. Keep its entries even when the static data isn't packaged.
  const plugin = Array.isArray(state.plugins) && state.plugins.find(p => p?.packageName === QUEST)
  const bundled = plugin?.enabled && !plugin.isBroken && plugin.isRead !== false ? readTable(plugin.pluginPath) : {}
  const live = state.ext?.['poi-plugin-quest-info']?._?.quests
  const catalog = { ...bundled }
  for (const [id, entry] of Object.entries(live ?? {})) {
    if (!/^[1-9]\d{0,6}$/.test(id)) continue
    catalog[id] = {
      ...bundled[id], id: Number(id), wikiId: codeOf(entry?.wiki_id) || bundled[id]?.wikiId,
      condition: bundled[id]?.condition || label(entry?.condition, 850),
    }
  }
  return catalog
}

// Keep the optional plugin view separate. Public lookups must also work on
// a clean poi profile and may never contain personal progress or access flags.
function references(state) {
  const { quests } = require('./reference-data')
  const enabled = Array.isArray(state.plugins) && state.plugins.some(p =>
    p?.packageName === QUEST && p.enabled && !p.isBroken && p.isRead !== false)
  if (!enabled) return quests
  const table = { ...quests }
  for (const [id, extra] of Object.entries(questCatalog(state))) {
    const base = quests[id]
    if (base && extra.wikiId && base.wikiId.toUpperCase() !== extra.wikiId.toUpperCase()) continue
    const present = Object.entries(extra).filter(([, v]) => v != null && v !== '')
    table[id] = { ...base, ...Object.fromEntries(present), supplemental: '任务信息插件' }
  }
  return table
}

module.exports = { questCatalog, references }
