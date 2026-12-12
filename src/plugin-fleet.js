'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { page, num, label } = require('./game')

const EZ = 'poi-plugin-ezexped'
const LOCK = 'poi-plugin-lock-reminder'
const FUEL = 'poi-plugin-wheres-my-fuel-gone'
const list = x => Array.isArray(x) ? x : []
const rows = x => x && typeof x === 'object' ? Object.values(x).filter(v => v && typeof v === 'object') : []
const ext = (state, id) => state.ext?.[id]?._
const bool = x => typeof x === 'boolean' ? x : undefined
const keys = ['fuel', 'ammo', 'steel', 'bauxite']
const resources = amounts => Object.fromEntries(keys.map((k, i) => [k, amounts[i]]))

// EZ Exped 1.9.2, selectors/exped-info.es. Only the installed package's
// numeric reward table is needed. Never load its code or failure reports.
function rewardTable(dir) {
  try {
    if (!dir || !path.isAbsolute(dir) || path.basename(dir) !== EZ) return {}
    const file = path.join(fs.realpathSync(dir), 'assets', 'exped-extra-info.json')
    const stat = fs.lstatSync(file)
    if (!stat.isFile() || stat.size > 65536 || fs.realpathSync(file) !== file) return {}
    return JSON.parse(fs.readFileSync(file, 'utf8')) ?? {}
  } catch { return {} }
}

function mission(state, id, rewards) {
  const m = state.const?.$missions?.[id]
  const amounts = list(rewards[id]?.resources)
  return {
    masterId: id, number: label(m?.api_disp_no, 6), name: label(m?.api_name),
    minutes: num(m?.api_time), fuelRate: num(m?.api_use_fuel), ammoRate: num(m?.api_use_bull),
    base: amounts.length === 4 && amounts.every(n => Number.isInteger(n) && n >= 0 && n <= 100000)
      ? resources(amounts) : undefined,
  }
}

// Reproduce the plugin's income-calc.es and expedition-viewer rounding.
// Great success is a user-selected scenario, never an assertion of success.
function estimate(state, fleet, plan) {
  const ids = list(fleet.api_ship).slice(0, 7).map(num).filter(x => x > 0)
  const summary = { ships: ids.length, levels: 0, sparkled: 0, needResupply: 0, drums: 0, drumCarriers: 0 }
  const cost = [0, 0, 0, 0]
  let points = 0, craft = 0, basic = 0, special = 0, stars = 0
  const bonus = new Map([[68, 5], [193, 5], [409, 3], [166, 2], [408, 2], [436, 2], [449, 2], [167, 1]])
  if (!ids.length) return { ships: 0 }
  for (const id of ids) {
    const ship = state.info.ships?.[id]
    const master = state.const?.$ships?.[num(ship?.api_ship_id)]
    if (!ship || !master || ![ship.api_lv, ship.api_cond, ship.api_fuel, ship.api_bull,
      master.api_fuel_max, master.api_bull_max].every(Number.isFinite)) return { incomplete: true }
    summary.levels += ship.api_lv
    if (ship.api_cond >= 50) summary.sparkled++
    if (ship.api_fuel !== master.api_fuel_max || ship.api_bull !== master.api_bull_max) summary.needResupply++
    if (ship.api_ship_id === 487) points += 5
    let drums = 0
    for (const slot of [...list(ship.api_slot).slice(0, 6), ship.api_slot_ex]) {
      if (!(num(slot) > 0)) continue
      const equip = state.info.equips?.[slot]
      const mst = num(equip?.api_slotitem_id)
      if (!mst) return { incomplete: true }
      if (mst === 75) drums++
      if (!bonus.has(mst)) continue
      craft++
      stars += num(equip.api_level) ?? 0
      points += bonus.get(mst)
      if (mst === 68) basic++
      if (mst === 193) special++
    }
    summary.drums += drums
    if (drums) summary.drumCarriers++
    for (const [index, rate, max] of [[0, plan.fuelRate, master.api_fuel_max], [1, plan.ammoRate, master.api_bull_max]]) {
      const amount = Math.floor(max * (Math.round(rate * 100) / 100))
      cost[index] += ship.api_lv >= 100 && amount ? Math.max(1, Math.floor(amount * 0.85)) : amount
    }
  }
  if (!cost.every(Number.isFinite)) return summary
  summary.cost = { fuel: cost[0], ammo: cost[1] }
  if (!plan.base) return summary
  const normal = Math.min(20, points) / 100
  const improved = normal + normal * (craft ? stars / craft : 0) / 100
  const extra = special <= 2 ? special * 0.02 : special === 3
    ? [0.05, 0.05, 0.052, 0.054][Math.min(basic, 3)]
    : [0.054, 0.056, 0.058, 0.059, 0.06][Math.min(basic, 4)]
  summary.estimatedNet = resources(keys.map((key, i) => {
    const value = Math.floor(plan.base[key] * (plan.greatSuccessAssumed ? 1.5 : 1))
    return value + Math.floor(value * improved) + Math.floor(value * extra) - cost[i]
  }))
  return summary
}

function exped(state, args, { pluginDir } = {}) {
  const data = ext(state, EZ)
  const rewards = rewardTable(pluginDir)
  if (args.section === 'missions') return {
    note: '远征主数据及插件内置基础收益，可能包含未解锁远征，缺表时省略收益。',
    ...page(rows(state.const?.$missions), m => mission(state, num(m.api_id), rewards), args),
  }
  if (!data?.ready) return { note: 'EZ Exped 尚未完成初始化。' }
  return {
    note: '选项由 EZ Exped 全局保存。预估净收益按插件公式和当前编成计算，不判定成功条件。',
    focusedFleet: num(data.fleetId), targetGreatSuccessPercent: num(data.gsRateCustom),
    autoSwitch: bool(data.fleetAutoSwitch), hideMainFleet: bool(data.hideMainFleet),
    ...page(rows(state.info?.fleets).slice(0, 4), fleet => {
      const id = num(fleet.api_id)
      const selected = num(data.selectedExpeds?.[id])
      const plan = {
        id, ...mission(state, selected, rewards),
        running: num(fleet.api_mission?.[0]) === 1 ? num(fleet.api_mission[1]) : undefined,
        greatSuccessAssumed: bool(data.gsFlags?.[selected]) ?? false,
        checkLandingCraft: bool(data.dlcFlags?.[selected]) ?? true,
      }
      return { ...plan, ...estimate(state, fleet, plan) }
    }, args),
  }
}

// Lock Reminder 1.0.6 uses subtender 0.15: group by reading, then pick
// the form without an incoming remodel edge. Circular remodels use sort ID.
function origins(table) {
  const groups = new Map(), after = new Set(), byId = new Map()
  for (const ship of rows(table)) {
    const id = num(ship.api_id)
    if (!(id > 0 && id <= 1500)) continue
    const key = ship.api_yomi || id
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(id)
    after.add(num(ship.api_aftershipid))
  }
  const order = (a, b) => table[a].api_sort_id % 10 - table[b].api_sort_id % 10 ||
    table[a].api_sortno - table[b].api_sortno || a - b
  for (const group of groups.values()) {
    const origin = group.find(id => !after.has(id)) ?? group.sort(order)[0]
    for (const id of group) byId.set(id, origin)
  }
  return byId
}

function reminder(state, args, { changedAccount, cache } = {}) {
  const cfg = state.config?.plugin?.[LOCK]
  const table = state.const?.$ships
  const ships = rows(state.info?.ships)
  if (!ships.length || !table) return { note: '尚未获取当前舰娘及图鉴主数据。' }
  const origin = origins(table)
  const owned = new Map()
  for (const ship of ships) {
    const id = origin.get(num(ship.api_ship_id))
    if (id) owned.set(id, (owned.get(id) || 0) + 1)
  }
  const details = masterId => ({
    masterId, name: label(table[masterId]?.api_name), copies: owned.get(origin.get(masterId)) ?? 0,
  })
  if (args.section === 'unlocked') return {
    note: '当前未锁舰娘，copies 按改造系合计。仅供核对，未执行锁定操作。',
    ...page(ships.filter(ship => num(ship.api_locked) === 0), ship => ({
      id: num(ship.api_id), level: num(ship.api_lv), ...details(num(ship.api_ship_id)),
    }), args),
  }
  const mode = cfg?.mode === 'picture' ? 'picture' : 'custom'
  const category = cfg?.customNotifyCategory === 'will' ? 'will' : 'willnot'
  const selected = new Set(list(cfg?.selectedShips).map(num).filter(id => origin.has(id)))
  const all = [...new Set(origin.values())]
  if (args.section === 'selected') return {
    mode, category, note: '自定义选择为全局配置。will 为提醒，willnot 为从未持有列表排除。',
    ...page([...selected], details, args),
  }
  if (mode === 'custom') return {
    mode, category, note: '按插件的自定义规则计算的新舰提醒范围，不是实际掉落记录。',
    ...page(category === 'will' ? [...selected] : all.filter(id => !owned.has(id) && !selected.has(id)), details, args),
  }
  // Redux can start from raw page data and then switch to a list of IDs.
  // The picture cache has no account field. Never carry it across a switch.
  if (changedAccount) return { mode, note: '切换提督后无法核实共享图鉴缓存，已停止读取。' }
  if (!cache) return { mode, note: '图鉴缓存可能包含其他提督的数据，请先允许读取缓存。' }
  const picture = ext(state, LOCK)?.picture?.list
  const seen = new Set()
  const entries = Array.isArray(picture) ? picture : rows(picture).flatMap(list)
  for (const item of entries) {
    const id = origin.get(num(item?.api_table_id?.[0] ?? item))
    if (id) seen.add(id)
  }
  if (!seen.size) return { mode, note: '请先浏览游戏中的艦娘図鑑各页。' }
  return {
    mode, cachedFamilies: seen.size,
    note: '按未持有且未出现在共享图鉴缓存中估计。图鉴可能不完整或属于其他账号，结果可能与插件弹窗不同。',
    ...page(all.filter(id => !owned.has(id) && !seen.has(id)), details, args),
  }
}

// Where's My Fuel Gone 0.7.4 stores fleet costs in a different order from
// support/airbase costs. Keep repair, resupply and jet steel separate.
function costOf(record) {
  const cost = [0, 0, 0, 0]
  let buckets = 0
  for (const ship of list(record.fleet).slice(0, 14)) {
    const c = list(ship?.consumption).map(num)
    cost[0] += (c[0] ?? 0) + (c[3] ?? 0)
    cost[1] += c[1] ?? 0
    cost[2] += (c[4] ?? 0) + (c[5] ?? 0)
    cost[3] += c[2] ?? 0
    if (ship?.bucket === true) buckets++
  }
  const base = record.airbase
  for (const row of [...list(record.supports).slice(0, 4).map(s => s?.consumption),
    base?.sortie, base?.destruction, base?.jetAssault, base?.resupply]) {
    if (Array.isArray(row)) for (let i = 0; i < 4; i++) cost[i] += num(row[i]) ?? 0
  }
  return { ...resources(cost), buckets }
}

function fuel(state, args, { changedAccount } = {}) {
  if (!state.info?.basic?.api_member_id || changedAccount) {
    return { note: '插件记录没有账号标记。请确认当前账号后重启 poi。' }
  }
  const records = ext(state, FUEL)?.records
  if (!Array.isArray(records)) return { note: '尚未加载出击消耗记录。' }
  const valid = records.filter(r => typeof r?.map?.id === 'string' && /^\d{1,3}-\d{1,2}$/.test(r.map.id) &&
    Number.isSafeInteger(r.time) && r.time > 0 && r.time < 8e15 && Array.isArray(r.fleet)).reverse()
  const note = '按插件记录估算，含补给、入渠、喷气机、支援和陆航。最近一次补给和用桶可能尚未更新。'
  if (args.section === 'records') return {
    note, ...page(valid, r => ({
      map: r.map.id, rank: num(r.map.rank), at: new Date(r.time + 9 * 3600000).toISOString().replace('Z', '+09:00'),
      ...costOf(r),
    }), args),
  }
  const grouped = new Map()
  for (const record of valid) {
    const map = record.map.id, rank = num(record.map.rank)
    const key = map + '/' + rank
    if (!grouped.has(key)) grouped.set(key, { map, rank, sorties: 0, fuel: 0, ammo: 0, steel: 0, bauxite: 0, buckets: 0 })
    const total = grouped.get(key)
    total.sorties++
    for (const [field, value] of Object.entries(costOf(record))) total[field] += value
  }
  return { note, ...page([...grouped.values()], row => row, args) }
}

const adapters = [
  { id: EZ, label: '远征助手', description: 'EZ Exped 的远征选择、补给与收益估算',
    sections: { plans: '各舰队选择、状态和预计净收益', missions: '远征时间和基础收益' }, query: exped },
  { id: LOCK, label: '锁舰提醒', description: '新舰提醒范围与当前未锁定舰娘',
    sections: { candidates: '新舰提醒候选（图鉴模式需允许缓存）', selected: '自定义选中舰娘与规则', unlocked: '未锁舰娘及同系持有数' }, query: reminder },
  { id: FUEL, label: '出击消耗', description: '燃料去哪了插件的资源消耗与高速修复材记录',
    sections: { maps: '按海域和难度汇总', records: '逐次出击记录，按时间倒序，支持海域检索' }, query: fuel },
]
module.exports = { adapters, estimate }
