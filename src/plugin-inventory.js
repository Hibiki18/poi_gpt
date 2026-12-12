'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { page, label, num, queryGame } = require('./game')

const values = data => Object.values(data ?? {}).filter(row => row && typeof row === 'object')
const list = value => Array.isArray(value) ? value : []
const pairs = ['locked', 'expedition', 'inFleet', 'sparkle', 'exSlot', 'modernization']
const special = { daihatsu: 68, tankLandingCraft: 166, amphibiousTank: 167, transportDrum: 75, midgetSub: -22, seaplaneFighter: -45, fleetCommand: 107 }

function fleetOf(state, id) {
  return values(state.info?.fleets).find(f => list(f.api_ship).includes(id))
}

function shipRow(state, ship) {
  const id = num(ship.api_id)
  const masterId = num(ship.api_ship_id)
  const master = state.const?.$ships?.[masterId] ?? {}
  const fleet = fleetOf(state, id)
  const tag = num(ship.api_sally_area) || 0
  const remaining = ['houg', 'raig', 'tyku', 'souk'].map((field, i) => {
    const base = num(master['api_' + field]?.[0])
    const gain = num(ship.api_kyouka?.[i])
    const cap = num(ship['api_' + ['karyoku', 'raisou', 'taiku', 'soukou'][i]]?.[1])
    if ([base, gain, cap].every(Number.isFinite)) return Math.max(0, cap - base - gain)
  })
  const known = remaining.every(Number.isFinite)
  return {
    id, masterId, name: label(master.api_name), type: label(state.const?.$shipTypes?.[master.api_stype]?.api_name),
    level: num(ship.api_lv), morale: num(ship.api_cond), locked: ship.api_locked === 1,
    inFleet: !!fleet, fleet: num(fleet?.api_id), expedition: num(fleet?.api_mission?.[0]) > 0,
    sparkle: num(ship.api_cond) >= 50, exSlot: num(ship.api_slot_ex) !== 0 && ship.api_slot_ex != null,
    eventTag: tag, eventArea: label(state.fcd?.shiptag?.mapname?.[tag - 1]),
    modernization: known ? remaining.every(n => n === 0) : undefined,
    remaining: known ? remaining : undefined, remodelLevel: num(master.api_afterlv),
    hp: num(ship.api_nowhp), maxHp: num(ship.api_maxhp), repairMs: num(ship.api_ndock_time),
    inDock: values(state.info?.repairs).some(d => d.api_ship_id === id),
  }
}

function shipInfo(state, args) {
  const cfg = state.config?.plugin?.ShipInfo ?? {}
  const ext = state.ext?.['poi-plugin-ship-info']?._
  if (args.section === 'filters') {
    const filters = {}
    for (const key of [...pairs, ...Object.keys(special), 'remodel', 'sallyAreaChecked']) {
      const bits = list(cfg[key]).slice(0, 64)
      if (bits.length && bits.every(v => typeof v === 'boolean')) filters[key] = bits
    }
    return {
      ready: !!ext?.ready, bookmarkCount: values(ext?.bookmark).length, minLevel: num(cfg.filters?.minLevel) ?? 0,
      maxLevel: cfg.filters?.maxLevel === 450 ? undefined : num(cfg.filters?.maxLevel),
      shipTypeMask: num(cfg.shipTypes), filters, note: '双选项依次为是、否。仅返回筛选条件和书签数量，不含自定义名称。',
    }
  }
  const ships = values(state.info?.ships)
  return {
    note: '按舰娘信息插件的规则从全体舰娘计算，未套用面板筛选。remaining 顺序为火力、雷装、对空、装甲。',
    ...page(ships, s => shipRow(state, s), args),
  }
}

function inventory(state, args) {
  const cfg = state.config?.plugin?.ItemInfo ?? {}
  if (args.section === 'filters') {
    const unchecked = object => Object.entries(object ?? {}).filter(([k, v]) => /^\d+$/.test(k) && v === false)
      .slice(0, 100).map(([k]) => Number(k))
    return {
      lockMask: num(cfg.lock) ?? 7, uncheckedCategories: unchecked(cfg.detailCategories),
      uncheckedShipTypes: unchecked(cfg.shipTypes), compact: cfg.compact !== false,
    }
  }
  return {
    note: '按舰娘、补强增设与基地航空队占用规则汇总全库存，未套用界面筛选。levels 键为改修星数/熟练度。',
    ...page([...inventoryGroups(state).values()], item => item, args),
  }
}

function inventoryGroups(state) {
  const active = new Set()
  for (const s of values(state.info?.ships)) for (const id of [...list(s.api_slot), s.api_slot_ex]) active.add(id)
  for (const b of values(state.info?.airbase)) for (const plane of values(b.api_plane_info)) active.add(plane.api_slotid)
  const groups = new Map()
  for (const item of values(state.info?.equips)) {
    const id = num(item.api_slotitem_id)
    if (!(id > 0)) continue
    if (!groups.has(id)) {
      const master = state.const?.$equips?.[id]
      groups.set(id, { id, name: label(master?.api_name),
        type: label(state.const?.$equipTypes?.[master?.api_type?.[2]]?.api_name),
        total: 0, active: 0, free: 0, locked: 0, levels: {} })
    }
    const group = groups.get(id)
    group.total++
    if (item.api_locked === 1) group.locked++
    if (active.has(item.api_id)) group.active++
    else group.free++
    const key = (num(item.api_level) ?? 0) + '/' + (num(item.api_alv) ?? 0)
    group.levels[key] = (group.levels[key] ?? 0) + 1
  }
  return groups
}

function morale(state, args, context) {
  const data = state.ext?.['poi-plugin-mo2']?._
  if (args.section === 'airbases') return queryGame(state, { ...args, section: 'airbases' })
  if (args.section === 'watchlist') {
    if (!data?.ready || context.changedAccount) return { note: '士气监视列表还未载入，切换账号后请重启 poi。' }
    return page(values(data.fleets?.watchlist), row => {
      const type = ['fleet', 'preset', 'custom', 'lbas'].includes(row.type) ? row.type : undefined
      const ids = type === 'fleet' ? fleetOfNumber(state, row.fleetId)?.api_ship
        : type === 'custom' ? row.ships : type === 'preset' ? state.info?.presets?.api_deck?.[row.presetNo]?.api_ship : []
      return {
        type, fleet: num(row.fleetId), preset: num(row.presetNo), world: num(row.world),
        ships: list(ids).filter(id => num(id) > 0).slice(0, 30).map(id => {
          const s = state.info?.ships?.[id]
          return { id: num(id), name: label(state.const?.$ships?.[s?.api_ship_id]?.api_name), morale: num(s?.api_cond) }
        }),
      }
    }, args)
  }
  const ships = values(state.info?.ships).sort((a, b) => a.api_cond - b.api_cond)
  return {
    note: '使用士气监视的舰娘数据，按疲劳值从低到高。监视列表中的自定义名称已省略。',
    ...page(ships, s => {
      const { id, masterId, name, type, fleet, level, morale, sparkle, locked } = shipRow(state, s)
      return { id, masterId, name, type, fleet, level, morale, sparkle, locked }
    }, args),
  }
}

function fleetOfNumber(state, id) {
  return values(state.info?.fleets).find(f => f.api_id === id)
}

function extraCosts(dir) {
  try {
    if (!dir || path.basename(dir) !== 'poi-plugin-navy-album') return new Map()
    const file = path.join(fs.realpathSync(dir), 'assets', 'remodel-info-useitem.json')
    const stat = fs.lstatSync(file)
    if (!stat.isFile() || stat.size > 1024 * 1024 || fs.realpathSync(file) !== file) return new Map()
    return new Map(list(JSON.parse(fs.readFileSync(file, 'utf8'))).map(r => [r.mstIdBefore, r]))
  } catch { return new Map() }
}
function album(state, args, { pluginDir }) {
  const data = state.ext?.['poi-plugin-navy-album']?._?.master
  const equipment = args.section === 'equipment'
  const raw = equipment ? data?.api_mst_slotitem : data?.api_mst_ship
  const table = raw || (equipment ? state.const?.$equips : state.const?.$ships)
  const note = (raw ? '图鉴主数据' : '图鉴未加载，使用 poi 主数据') + '，含未持有条目。改造额外消耗仅显示插件已列出的数据。'
  if (equipment) return { note, ...page(values(table), e => ({
    id: num(e.api_id), name: label(e.api_name), typeId: num(e.api_type?.[2]), firepower: num(e.api_houg),
    torpedo: num(e.api_raig), antiAir: num(e.api_tyku), asw: num(e.api_tais), los: num(e.api_saku),
    accuracy: num(e.api_houm), radius: num(e.api_distance), rarity: num(e.api_rare),
  }), args) }
  const upgrades = new Map(values(data?.api_mst_shipupgrade || state.const?.$shipUpgrades).map(r => [r.api_current_ship_id, r]))
  const costs = extraCosts(pluginDir)
  const ships = new Map(values(table).map(s => [num(s.api_id), s]))
  return { note, ...page([...ships.values()], s => {
    const id = num(s.api_id)
    const next = num(s.api_aftershipid)
    const cost = costs.get(id)
    const up = upgrades.get(id)
    return {
      id, name: label(s.api_name), reading: label(s.api_yomi), type: label(state.const?.$shipTypes?.[s.api_stype]?.api_name),
      maxFuel: num(s.api_fuel_max), maxAmmo: num(s.api_bull_max), slots: list(s.api_maxeq).slice(0, 5).map(num),
      remodel: next > 0 ? {
        id: next, name: label(ships.get(next)?.api_name), level: num(s.api_afterlv), ammo: num(s.api_afterbull), steel: num(s.api_afterfuel),
        blueprint: num(up?.api_drawing_count), catapult: num(up?.api_catapult_count), report: num(up?.api_report_count),
        aviation: num(up?.api_aviation_mat_count), arms: num(up?.api_arms_mat_count), boiler: num(up?.api_boiler_count),
        tech: num(up?.api_tech_count), devMat: num(cost?.devMatCost), screws: num(cost?.screwCost),
        instantBuild: num(cost?.instantBuildCost), gunMat: num(cost?.gunMatCost),
      } : null,
    }
  }, args) }
}

const adapters = [
  { id: 'poi-plugin-ship-info', label: '舰娘信息', description: '舰娘状态、近代化改修缺口及当前筛选条件',
    sections: { roster: '舰娘表', filters: '筛选条件' }, query: shipInfo },
  { id: 'poi-plugin-item-info', label: '装备信息', description: '各型号装备总数、空闲数、使用数及改修和熟练度分布',
    sections: { inventory: '库存汇总', filters: '筛选条件' }, query: inventory },
  { id: 'poi-plugin-mo2', label: '士气监视', description: '舰娘士气、监视列表与陆航疲劳',
    sections: { morale: '士气排名', watchlist: '监视列表', airbases: '基地航空队' }, query: morale },
  { id: 'poi-plugin-navy-album', label: '海军图鉴', description: '图鉴主数据和插件内置改造消耗表，含未持有条目',
    sections: { ships: '舰娘与改造', equipment: '装备图鉴' }, query: album },
]

module.exports = { adapters, inventory, inventoryGroups, shipInfo }
