'use strict'

const { num, label, page, queryGame } = require('./game')
const { references } = require('./quest-catalog')
const { manifest, missions, items } = require('./reference-data')
const { inventory, inventoryGroups, shipInfo } = require('./plugin-inventory')
const { readImprovements } = require('./plugin-records')
const { estimate } = require('./plugin-fleet')
const { mapPage, mapCodes } = require('./wiki')

const list = x => Array.isArray(x) ? x : []
const values = x => Object.values(x ?? {}).filter(v => v && typeof v === 'object')
const source = '内置任务库 · KC3改 / kcQuests · 快照 ' + manifest.date

// Public data is intentionally independent of the account and its drafts,
// progress, unlocked maps, etc. This query can run before the first port.
function catalog(state, args) {
  return { source, note: '收录不代表已开放或已接取。限时任务、前置与奖励请再核对 Wiki。',
    ...page(values(references(state)), q => ({ ...q, maps: q.maps?.slice(), prerequisites: q.prerequisites?.slice() }), args) }
}

function questPlan(state, args, lastPage) {
  const table = references(state)
  const active = []
  let offset = 0
  do {
    const result = queryGame(state, { section: 'quests', limit: 40, offset })
    active.push(...result.items)
    offset = result.nextOffset
  } while (offset !== null && active.length < 40)
  const current = new Map(active.map(q => [q.id, q]))
  const seen = new Map(list(lastPage?.list).map(q => [q.api_no, q.api_state]))
  const searching = !!args.search?.trim()
  const candidates = searching ? values(table).concat(active.filter(q => !table[q.id])) : active
  const result = page(candidates, candidate => {
    const id = candidate.id
    const q = table[id]
    const live = current.get(id)
    const maps = q?.maps || []
    const together = active.flatMap(other => {
      if (other.id === id || other.status === '达成') return []
      const shared = maps.filter(m => table[other.id]?.maps?.includes(m))
      return shared.length ? [(other.wikiId || other.name || other.id) + ' · ' + shared.join('、')] : []
    })
    return {
      ...q, ...live, id, maps: maps.slice(), prerequisites: q?.prerequisites?.slice(),
      status: live?.status || (seen.get(id) === 1 ? '上次查看时未接' : '未确认接取'),
      together, progress: live?.estimatedGoals?.filter(g => g.required > 0).map(g => ({
        description: g.description, missing: g.count == null ? undefined : Math.max(0, g.required - g.count),
      })),
    }
  }, args)
  return { ...result, note: source + '。留空查看已接任务。海域重叠时仍需核对编成、胜利等级和次数。游戏内翻阅任务页可刷新，计数仅为估算。' }
}

// These are the selectors and calculations that drive poi 12's fleet panel.
// Resolve them lazily so a changed host cannot prevent plugin initialization.
function hostStats(state, id) {
  const selectors = require('views/utils/selectors')
  const { getTyku, getSaku33 } = require('views/utils/game-utils')
  const ships = selectors.fleetShipsDataWithEscapeSelectorFactory(id - 1)(state)
  const equips = selectors.fleetShipsEquipDataWithEscapeSelectorFactory(id - 1)(state)
  const slots = selectors.fleetSlotCountSelectorFactory(id - 1)(state)
  const level = num(state.info?.basic?.api_level)
  if (!ships?.length || ships.length !== equips?.length || !slots) throw Error('incomplete')
  const { min, max, basic } = getTyku(equips)
  const los = level && [1, 2, 3, 4].map(c => getSaku33(ships, equips, level, c, slots).total)
  return { min, max, basic, los }
}

function fleetAnalysis(state, args, fleets, calculate = hostStats) {
  const preview = args.shipIds
  if (preview) {
    const ids = [...preview, ...Array(6 - preview.length).fill(-1)]
    fleets = [{ api_id: 1, api_ship: ids }]
    state = { ...state, info: { ...state.info, fleets } }
  }
  const { info = {} } = state
  return { note: (preview ? '假设编成，保留各舰现有装备与搭载数，未改动游戏。' : '单支现有舰队。') +
    '按 poi 舰队面板计算。33 式依次为分歧系数 1 至 4。出击中注意退避与数据滞后。',
    ...page(fleets, f => {
      const id = num(f.api_id)
      const ids = list(f.api_ship).map(num).filter(v => v > 0).slice(0, 7)
      const members = ids.map(i => info.ships?.[i])
      const names = values => values.map(s => label(state.const?.$ships?.[s.api_ship_id]?.api_name) || '#' + num(s.api_id))
      const ships = members.filter(Boolean)
      const supply = ships.filter(s => {
        const m = state.const?.$ships?.[s.api_ship_id]
        return s.api_fuel < m?.api_fuel_max || s.api_bull < m?.api_bull_max
      })
      const row = {
        id: preview ? undefined : id, name: preview ? '试算编成' : '第 ' + id + ' 舰队', members: names(ships), needSupply: names(supply),
        repair: names(ships.filter(s => values(info.repairs).some(d => d.api_ship_id === s.api_id))),
        critical: names(ships.filter(s => s.api_maxhp > 0 && s.api_nowhp * 4 <= s.api_maxhp)),
        fatigue: names(ships.filter(s => s.api_cond < 40)), expedition: preview ? undefined : num(f.api_mission?.[0]) > 0,
      }
      if (!ids.length) return { ...row, note: '空舰队' }
      if (ships.length !== ids.length || ships.some(s => !Array.isArray(s.api_slot) ||
        [...s.api_slot, s.api_slot_ex].some(i => num(i) > 0 && !state.const?.$equips?.[info.equips?.[i]?.api_slotitem_id]))) {
        return { ...row, note: '舰娘或装备数据不完整，暂不估算。' }
      }
      try {
        const { min, max, basic, los } = calculate(state, id)
        if ([min, max, basic].every(Number.isFinite)) row.airPower = { min, max, basic }
        if (Array.isArray(los) && los.length === 4 && los.every(Number.isFinite)) row.los33 = los
      } catch { /* Keep the readiness report if host selectors are unavailable. */ }
      if (!row.airPower || !row.los33) row.note = '制空或索敌资料不足，请刷新母港或核对 poi 版本。'
      return row
    }, args) }
}

function improvements(state, args) {
  const db = state.wctf
  const live = db?.items && Object.keys(db.arsenal_all || {}).length &&
    Object.keys(db.arsenal_all).some(id => db.items[id]?.improvement?.length)
  const table = live ? db.items : items
  const today = args.section === 'improvementToday'
  const data = { items: table, arsenal_all: live ? db.arsenal_all : table, version: live ? db.version : '2024.03' }
  // Use the same assistant/day requirements for the daily and weekly views.
  const day = new Date(Date.now() + 9 * 3600000).getUTCDay()
  if (today) data.arsenal_weekday = { [day]: { improvements: Object.keys(data.arsenal_all).map(id => [Number(id)]) } }
  const result = readImprovements({ ...state, wctf: data }, { ...args, section: today ? 'today' : 'all' })
  const owned = inventoryGroups(state)
  for (const row of result.items) {
    if (owned.size) {
      row.owned = owned.get(row.id)?.total ?? 0
      row.free = owned.get(row.id)?.free ?? 0
    }
  }
  return { ...result, source: live ? 'poi · WCTF ' + (result.databaseVersion || '版本未知') : '内置 WCTF 备用表 · 2024-03 · 资料较旧',
    note: '按日服时间，每行一种辅助舰条件。资源依次为燃料、弹药、钢材、铝土。请在工厂核实当日可改修项目。' }
}

function missionTable(state, args, fleets) {
  const masters = values(state.const?.$missions)
  return { source: '艦これ攻略 Wiki · 遠征 · 快照 ' + manifest.date,
    note: '列出基本门槛和普通成功收益，特殊条件为日文简表。可指定 fleetId 估算净收益，不保证成功。资源依次为燃料、弹药、钢材、铝土。',
    ...page(values(missions), m => {
      const master = masters.find(r => String(r.api_disp_no).replace(/^0/, '') === m.number)
      const row = { ...m, id: num(m.number), masterId: num(master?.api_id), base: m.base?.slice() }
      if (args.fleetId && fleets.length && master && m.base) {
        const [fuel, ammo, steel, bauxite] = m.base
        row.estimate = estimate(state, fleets[0], { base: { fuel, ammo, steel, bauxite },
          fuelRate: num(master.api_use_fuel), ammoRate: num(master.api_use_bull) })
      }
      return row
    }, args) }
}

function routes(state, args) {
  const maps = state.fcd?.map || {}
  return { source: 'poi · FCD 海域图与公开攻略索引',
    note: '连接关系不代表能够固定路线。请用海域攻略核实分歧条件、制空和索敌门槛。',
    ...page(mapCodes, code => {
      const edges = Object.values(maps[code]?.route || {}).slice(0, 100).flatMap(edge =>
        Array.isArray(edge) && edge.length === 2 && edge.every(n => typeof n === 'string' && /^[a-z0-9]{1,5}$/i.test(n))
          ? [edge.join('→')] : [])
      const special = code === '6-4' ? '含空母系从右侧 M 出发。任务要求空母时不能套用左路秋津洲编成。' : undefined
      return { code, name: code, edges, special, url: mapPage(code) }
    }, args) }
}

function plan(state, args, options, fleets) {
  switch (args.section) {
    case 'catalog': return catalog(state, args)
    case 'questPlan': return questPlan(state, args, options.lastPage)
    case 'shipStatus': return { ...shipInfo(state, args), note: '按 poi 舰娘、舰队、入渠状态汇总。近代化改修剩余量依次为火力、雷装、对空、装甲。' }
    case 'inventory': return inventory(state, args)
    case 'fleetAnalysis': return fleetAnalysis(state, args, fleets, options.calculate)
    case 'improvements':
    case 'improvementToday': return improvements(state, args)
    case 'missions': return missionTable(state, args, fleets)
    case 'routes': return routes(state, args)
  }
}
module.exports = { plan }
