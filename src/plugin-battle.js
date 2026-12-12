'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { num, label, page } = require('./game')

const PROPHET = 'poi-plugin-prophet'
const DETAIL = 'poi-plugin-battle-detail'
const SUBTITLE = 'poi-plugin-subtitle'
const list = value => Array.isArray(value) ? value : []
const empty = note => ({ note, total: 0, items: [], nextOffset: null })
const rank = value => ['SS', 'S', 'A', 'B', 'C', 'D', 'E'].includes(value) ? value : undefined
const shipName = (state, id) => label(state.const?.$ships?.[id]?.api_name)

// Prophet 9.3.3 publishes simulator objects. The raw property contains a full
// game record. Use the simulator's master id and a few display fields only.
const formations = [
  'Line Ahead', 'Double Line', 'Diamond', 'Echelon', 'Line Abreast', 'Vanguard',
  'Cruising Formation 1 (anti-sub)', 'Cruising Formation 2 (forward)',
  'Cruising Formation 3 (diamond)', 'Cruising Formation 4 (battle)',
]
const airStates = ['Air Supremacy', 'Air Superiority', 'Air Parity', 'Air Denial', 'Air Incapability']
const engagements = ['Parallel Engagement', 'Head-on Engagement',
  'Crossing the T (Advantage)', 'Crossing the T (Disadvantage)']
const oneOf = (values, value) => values.includes(value) ? value : undefined

function prophet(state, args, context = {}) {
  const ext = state.ext?.[PROPHET]?._
  const b = ext?.battle
  const phase = num(b?.sortieState)
  if (!b || ![0, 1, 2, 3].includes(phase)) return empty('出击预报还没有战斗状态。')
  if (context.changedAccount && !context.refreshed?.has('/kcsapi/api_port/port')) {
    return empty('提督已切换，请先返回母港。')
  }
  const battle = phase === 2 || phase === 3
  const defense = phase === 1 && b.isBaseDefense === true
  const stage = ['母港', '航行', '战斗', '演习'][phase]
  if (args.section === 'fleets') {
    const groups = [['mainFleet', '主力'], ['escortFleet', '护卫']]
    if (battle || defense) groups.push(['enemyFleet', '敌主力'], ['enemyEscort', '敌护卫'])
    const ships = groups.flatMap(([key, fleet]) => list(b[key]).slice(0, 7).flatMap((s, i) => {
      const masterId = num(s?.id)
      if (!(masterId > 0)) return []
      return [{ fleet, position: i + 1, masterId, name: shipName(state, masterId),
        hp: s.hpUnknown ? undefined : num(s.nowHP), maxHp: num(s.maxHP),
        damageDealt: battle ? num(s.damage) : undefined, mvp: battle ? s.isMvp === true : undefined }]
    }))
    return { stage, note: '预报插件的模拟值，可能与实际结算不同。', ...page(ships, x => x, args) }
  }
  // Some fields survive navigation/return to port. Hide them outside battle.
  const result = { stage, note: '战斗中为预报值，最终结果以游戏为准。' }
  if (phase === 1 || phase === 2) {
    result.area = num(b.mapAreaId)
    result.eventId = num(b.eventId)
    result.eventKind = num(b.eventKind)
  }
  if (battle || defense) {
    const [friendly, friendlyLost, enemy, enemyLost] = list(b.airForce).slice(0, 4).map(num)
    result.air = { control: oneOf(airStates, b.airControl), friendly, friendlyLost, enemy, enemyLost }
    result.baseDefense = defense
    result.enemyFormation = oneOf(formations, b.eFormation)
    result.engagement = oneOf(engagements, b.battleForm)
  }
  if (battle) {
    result.friendlyFormation = oneOf(formations, b.fFormation)
    result.rank = rank(b.result?.rank)
    result.night = b.hasEnteredNightBattle === true
    result.ended = b.isBattleEnded === true
    result.smoke = num(b.smokeType)
  }
  return result
}

// Battle Detail 6.0.7 uses a shared index11.csv.gz with no account key.
// Only consume the already-loaded, reduced indexes, never saved packets,
// practice names, free-form descriptions or user file paths.
function battleRow(item) {
  const map = item?.map
  const ms = num(item?.time_)
  const route = item?.route
  return {
    map: map === '' ? '演习' : typeof map === 'string' && /^\d{1,3}-\d{1,2}$/.test(map) ? map : undefined,
    routeId: num(item?.route_),
    route: typeof route === 'string' && /^[A-Z0-9-]{1,12} \(\d{1,4}\)$/.test(route) ? route : undefined,
    rank: rank(item?.rank),
    timeJST: ms > 0 && ms < 8e15 ? new Date(ms + 32400000).toISOString().replace('Z', '+09:00') : undefined,
  }
}

function selectedBattle(state, battle, args) {
  if (!battle?.fleet) return empty('请先在战斗详报中打开一场战斗。')
  const [area, number, node] = list(battle.map).slice(0, 3).map(num)
  const practice = battle.type === 'Pratice' // poi-lib-battle keeps this historic spelling
  const summary = battleRow({ map: practice ? '' : area + '-' + number, route_: node, time_: battle.time })
  const ships = [['main', '主力'], ['escort', '护卫'], ['support', '支援']].flatMap(([key, fleet]) =>
    list(battle.fleet[key]).slice(0, 7).flatMap((ship, i) => {
      const masterId = num(ship?.api_ship_id)
      if (!(masterId > 0)) return []
      const equips = [...list(ship.poi_slot).slice(0, 5), ship.poi_slot_ex].flatMap(e => {
        const id = num(e?.api_slotitem_id)
        if (!(id > 0)) return []
        return [{ id, name: label(state.const?.$equips?.[id]?.api_name), stars: num(e.api_level),
          extra: e === ship.poi_slot_ex }]
      })
      return [{ fleet, position: i + 1, masterId, name: shipName(state, masterId), level: num(ship.api_lv),
        hp: num(ship.api_nowhp), maxHp: num(ship.api_maxhp), equips }]
    }))
  return { ...summary, note: '战斗详报当前选中记录的战前快照，可能属于其他提督。', ...page(ships, x => x, args) }
}

function details(state, args, context = {}) {
  if (context.changedAccount) return empty('提督已切换，已停用不区分提督的战斗详报索引。')
  if (!context.cache) return empty('战斗详报的全局索引可能含其他提督的战斗，请先允许读取缓存。')
  const ext = state.ext?.[DETAIL]?._
  if (args.section === 'selected') return selectedBattle(state, ext?.ui?.battle, args)
  const grouped = args.section === 'sorties'
  const groups = ext?.sortieIndexes
  // sortieIndexes is an Immutable.List in the plugin.
  const rows = grouped ? list(groups?.toArray?.() ?? groups) : list(ext?.indexes)
  if (!rows.length) return empty('战斗详报尚未载入对应的索引。')
  const project = grouped ? group => {
    const battles = list(group?.indexes)
    const first = battleRow(battles[0])
    const shown = battles.slice(0, 32).map(battleRow)
    return { map: first.map, timeJST: first.timeJST, count: battles.length,
      ranks: shown.map(b => b.rank ?? '?').join(' → '),
      routeIds: shown.map(b => b.routeId ?? '?').join(' → ') }
  } : battleRow
  return {
    note: '战斗详报全局索引可能混合多个提督。出击分组由插件推算，每组最多显示前 32 战。',
    ...page(rows, project, args),
  }
}

// Map HP 6.3.0 derives its bars from info.maps + const.$maps and maphp
// preferences. Map debuff toasts are transient and have no Redux history.
function gauges(state, args, context = {}) {
  if (context.changedAccount && !context.refreshed?.has('/kcsapi/api_get_member/mapinfo')) {
    return empty('提督已切换，请打开出击海域画面刷新血条。')
  }
  const config = state.config?.plugin?.maphp
  const showCleared = config?.clearedVisible === true
  const rows = Object.values(state.info?.maps ?? {}).flatMap(map => {
    const id = num(map?.api_id)
    if (!(id > 0)) return []
    const master = state.const?.$maps?.[id]
    const gauge = map.api_eventmap
    const required = num(map.api_required_defeat_count) ?? num(master?.api_required_defeat_count)
    if (!gauge && !required) return []
    const type = id > 200 ? 'Event' : id % 10 > 4 ? 'Extra' : [72, 73, 74].includes(id) ? 'SP Normal' : 'Normal'
    const cleared = num(map.api_cleared) === 1
    const defeated = num(map.api_defeat_count)
    const visible = !(cleared && (type === 'Normal' || (defeated === undefined && !showCleared && type !== 'Event')))
    if (!visible && args.section === 'visible') return []
    const max = gauge ? num(gauge.api_max_maphp) ?? num(map.api_max_maphp) ?? num(master?.api_max_maphp) : required
    const now = gauge ? num(gauge.api_now_maphp) : defeated === undefined ? undefined : required - defeated
    const remaining = now ?? (cleared ? 0 : undefined)
    const threshold = num(config?.limits?.[id])
    return [{
      id, map: Math.floor(id / 10) + '-' + id % 10, type, name: label(master?.api_name ?? map.api_name),
      cleared, visible, difficulty: [undefined, '丁', '丙', '乙', '甲'][num(gauge?.api_selected_rank)],
      unit: gauge ? '海域计量条' : '剩余击破次数', remaining, max,
      percent: max > 0 && remaining !== undefined ? Math.floor(remaining / max * 100) : undefined,
      threshold: threshold > 0 ? threshold : undefined,
      atOrBelowThreshold: threshold > 0 && now !== undefined ? now <= threshold : undefined,
    }]
  })
  return { showCleared, note: '请打开出击画面刷新。阈值来自插件设置，无法据此确认斩杀或解谜完成。',
    ...page(rows, x => x, args) }
}

const locales = ['zh-CN', 'zh-TW', 'ja-JP', 'en-US']
// The preview updates on every keystroke and game response. Keep only the
// last public dictionary projection, without any player or Redux references.
let lastDictionary
function subtitleData(root, dir, locale) {
  if (typeof root !== 'string' || !path.isAbsolute(root) || !locales.includes(locale)) return
  try {
    const base = fs.realpathSync(root)
    const file = path.join(base, dir, locale + '.json')
    if (fs.realpathSync(file) !== file) return
    const stat = fs.statSync(file)
    if (!stat.isFile() || stat.size > 8 * 1024 * 1024) return
    if (lastDictionary?.file === file && lastDictionary.mtime === stat.mtimeMs &&
      lastDictionary.size === stat.size) return lastDictionary
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (!/^\d{1,16}$/.test(data?.version)) return
    const rows = []
    for (const key of Object.keys(data)) {
      const masterId = num(key)
      if (!Number.isInteger(masterId) || masterId < 1 || masterId > 1500 ||
        !data[key] || typeof data[key] !== 'object') continue
      for (const [voiceKey, quote] of Object.entries(data[key])) {
        const voice = num(voiceKey)
        if (!Number.isInteger(voice) || !((voice > 0 && voice <= 53) || voice === 141 || voice === 241)) continue
        const text = label(quote, 320)
        if (text) rows.push({ masterId, voice, text })
      }
    }
    lastDictionary = { file, mtime: stat.mtimeMs, size: stat.size, rows, version: num(data.version) }
    return lastDictionary
  } catch {
    // The subtitle plugin can be updating this file. Try its bundled copy.
  }
}

// Subtitle 1.6.0 owns its notifier privately. Query the four translation
// dictionaries only. Do not hook resource requests or cache voice history.
function subtitles(state, args, context = {}) {
  const active = oneOf(locales, state.config?.plugin?.subtitle?.locale) ??
    oneOf(locales, state.config?.poi?.misc?.language) ?? 'ja-JP'
  const locale = oneOf(locales, args.section) ?? active
  const updated = subtitleData(context.appData, path.join(SUBTITLE, 'i18n'), locale)
  const data = updated ?? subtitleData(context.pluginDir, 'data', locale)
  if (!data) return empty('未找到有效的字幕词库。请检查字幕插件安装情况。')
  const names = new Map()
  const project = row => {
    if (!names.has(row.masterId)) names.set(row.masterId, shipName(state, row.masterId))
    return { ...row, name: names.get(row.masterId) }
  }
  const rows = /^\d+$/.test(args.search?.trim())
    ? data.rows.filter(r => r.masterId === Number(args.search)) : data.rows
  return { activeLocale: active, locale, dictionaryVersion: data.version,
    note: (updated ? '本地更新词库' : '安装包词库') + '。按舰娘 masterId、日文舰名或台词查询，不代表正在播放。',
    ...page(rows, project, args) }
}

const adapters = [
  {
    id: PROPHET, label: '出击预报', description: '当前航行、交战、制空、战损与预报战果',
    sections: { status: '当前状态和战果预报', fleets: '双方舰队、耐久、伤害和 MVP' }, query: prophet,
  },
  {
    id: DETAIL, label: '战斗详报', description: '读取已载入的全局索引，需允许缓存，可能混合多个提督',
    sections: { battles: '单场海域、战评与时间', sorties: '按出击分组的路线和战评', selected: '当前选中战斗的舰队与装备' },
    query: details,
  },
  {
    id: 'poi-plugin-map-hp', label: '海域血条', description: '常规和活动海域计量条、难度及提示阈值',
    sections: { visible: '按插件当前显示规则', all: '含隐藏及已通关海域' }, query: gauges,
  },
  {
    id: SUBTITLE, label: '舰娘字幕', description: '检索舰娘语音台词，支持日文原名、masterId 和台词片段',
    sections: { quotes: '当前语言', 'zh-CN': '简体中文', 'zh-TW': '繁体中文', 'ja-JP': '日文', 'en-US': '英文' },
    query: subtitles,
  },
]

module.exports = { adapters }
