'use strict'

const { queryGame, label, num, page } = require('./game')
const { questCatalog } = require('./quest-catalog')
const QUEST = 'poi-plugin-quest-info-2'
const LOG = 'poi-plugin-akashic-records'
const DIARY = 'poi-plugin-hensei-nikki'
const list = value => Array.isArray(value) ? value : []
const keys = value => Object.keys(value ?? {}).map(num).filter(id => Number.isInteger(id) && id > 0)
const empty = note => ({ note, total: 0, offset: 0, items: [], nextOffset: null })
const options = ({ search, offset, limit }) => ({ search, offset, limit })
const shipName = (state, id) => label(state.const?.$ships?.[id]?.api_name)
const equipName = (state, id) => label(state.const?.$equips?.[id]?.api_name)

// 0.15.17 exposes the most recent game page under its own id and publishes
// translated data through the legacy quest plugin's compatible reducer.
function readQuests(state, args, context = {}) {
  if (args.section === 'catalog') {
    const catalog = questCatalog(state)
    const ids = keys(catalog)
    if (!ids.length) return empty('未载入兼容任务资料库或随包任务表，请检查任务插件版本或语言设置。')
    return {
      note: '任务资料库由任务插件提供，可能与当前游戏版本不同。收录不代表当前账号已解锁。',
      ...page(ids, id => catalog[id], args),
    }
  }
  if (context.changedAccount && !context.refreshed?.has('/kcsapi/api_get_member/questlist')) {
    return empty('已切换提督，请先在新账号中打开任务页。')
  }
  const { tabId, questList } = state.ext?.[QUEST]?._ ?? {}
  if (!Array.isArray(questList)) return empty('尚未收到任务列表，请启用任务插件后打开游戏内任务页。')
  const result = queryGame(state, { section: 'questPage', ...options(args) })
  return { ...result, section: args.section, tabId: num(tabId) }
}

const logTypes = {
  attack: '出击战果与掉落', mission: '远征收益', resource: '资源变化',
  createitem: '开发记录', createship: '建造记录', retirement: '解体与近代化改修记录',
}

function readLogs(state, args, context = {}) {
  // 8.3.2 updates the configured owner BEFORE asynchronously loading all logs.
  // A port response alone cannot prove the old rows have been replaced.
  if (context.changedAccount) return empty('已切换提督，无法确认异步日志是否已更新。请重启 poi 后查询。')
  const result = queryGame(state, { section: 'history', historyType: args.section, ...options(args) })
  return { ...result, section: args.section }
}

function savedShip(state, ship) {
  const id = num(ship?.id)
  if (!(id > 0)) return []
  const slots = list(ship.slots).slice(0, 5).flatMap(slot => {
    const item = num(slot?.id)
    return item > 0 ? [{ masterId: item, name: equipName(state, item), stars: num(slot.lv), proficiency: num(slot.alv) }] : []
  })
  return [{
    masterId: id, name: shipName(state, id), level: num(ship.lv), los: num(ship.saku),
    speed: num(ship.soku), slots,
  }]
}

function readDiary(state, args, context = {}) {
  // 5.0.5 resolves its account-specific DATA_PATH once at module import.
  if (context.changedAccount) return empty('编成日记在加载时绑定提督，切号后请重启 poi 再查询。')
  const diary = state.ext?.[DIARY]?._
  if (!diary?.henseiData?.data || diary.initStatus?.init === false) {
    return empty('编成日记尚未载入，请启用插件并等待初始化。')
  }
  // Keys are private user-written titles. Preserve only ordinal positions.
  const fleets = Object.values(diary.henseiData.data).flatMap((entry, i) =>
    list(entry?.fleets).slice(0, 4).flatMap((fleet, j) =>
      list(fleet).length ? [{ id: i + 1, fleetNumber: j + 1, fleet }] : []))
  return {
    note: '按存档顺序临时编号，每行一支舰队。存档可能来自导入，不代表当前持有。标题、备注及无法可靠还原的增设槽已省略。',
    ...page(fleets, ({ id, fleetNumber, fleet }) => {
      const ships = fleet.slice(0, 7).flatMap(ship => savedShip(state, ship))
      const names = ships.flatMap(s => [s.name, ...s.slots.map(e => e.name)]).filter(Boolean).join(' / ')
      return { id, fleetNumber, names, ships }
    }, args),
  }
}

// 7.1.3 reads the shared WCTF tables and StarCraft's *global* plan settings.
// Each star threshold counts all owned equipment at or above that level.
function readPlans(state, args) {
  const plans = state.config?.plugin?.['poi-plugin-starcraft']?.plans
  const levels = new Map()
  for (const item of Object.values(state.info?.equips ?? {})) {
    const id = num(item?.api_slotitem_id)
    if (!levels.has(id)) levels.set(id, [])
    levels.get(id).push(num(item?.api_level) ?? 0)
  }
  return {
    note: '改修计划是插件全局设置，持有数来自当前提督。各档统计达到该星级及以上的件数，不能相加。',
    ...page(keys(plans), id => {
      const stars = levels.get(id) ?? []
      const goals = []
      for (let star = 0; star <= 10; star++) {
        const target = num(plans[id]?.[star])
        if (target === undefined || target < 0) continue
        const owned = stars.filter(level => level >= star).length
        goals.push({ star, target, owned, missing: Math.max(0, target - owned) })
      }
      return { id, name: equipName(state, id), owned: stars.length, goals }
    }, args),
  }
}

function stageCost(state, cost) {
  if (!Array.isArray(cost)) return undefined
  const [dev, devSafe, screws, screwsSafe, extra, count] = cost
  const materials = (Array.isArray(extra) ? extra : [[extra, count]]).slice(0, 8).flatMap(pair => {
    const [item, amount] = list(pair)
    // The plugin treats string ids as useitems and numeric ids as equipment.
    const useItem = typeof item === 'string'
    const id = num(useItem ? item.replace(/\D/g, '') : item)
    if (!(id > 0)) return []
    const name = useItem ? label(state.const?.$useitems?.[id]?.api_name) : equipName(state, id)
    return [{ type: useItem ? '道具' : '装备', id, name, count: num(amount) }]
  })
  return { development: num(dev), guaranteedDevelopment: num(devSafe), screws: num(screws), guaranteedScrews: num(screwsSafe), materials }
}

const weekdays = ['日', '一', '二', '三', '四', '五', '六']
function readImprovements(state, args) {
  if (args.section === 'plans') return readPlans(state, args)
  const db = state.wctf
  const today = args.section === 'today'
  const jst = new Date(Date.now() + 9 * 3600000)
  const day = jst.getUTCDay()
  const ids = today
    ? [...new Set(list(db?.arsenal_weekday?.[day]?.improvements).map(r => num(r?.[0])).filter(id => id > 0))]
    : keys(db?.arsenal_all)
  if (!ids.length || !db?.items) return empty('poi 的 WhoCallsTheFleet 改修表尚无对应数据，请等待资料更新。')
  const entries = ids.flatMap(id => list(db.items[id]?.improvement).flatMap((entry, i) =>
    list(entry?.req).flatMap(req => {
      const [days, ships] = list(req)
      if (!Array.isArray(days) || (today && !days[day])) return []
      return [{ id, variant: i + 1, entry, days, ships }]
    })))
  if (!entries.length) return empty('已载入改修项目，未找到相符的星期和秘书舰条件。')
  return {
    dateJST: jst.toISOString().slice(0, 10), weekdayJST: '周' + weekdays[day],
    databaseVersion: typeof db.version === 'string' && /^[0-9.]{1,32}$/.test(db.version) ? db.version : undefined,
    note: '按插件的 WCTF 数据列出，每行一种秘书舰条件，非实时游戏保证。资源顺序为燃料、弹药、钢材、铝土。消耗分为通常与确保成功。',
    ...page(entries, ({ id, variant, entry, days, ships }) => {
      const assistants = list(ships).map(num).filter(x => x > 0)
      const target = num(entry.upgrade?.[0])
      const costs = list(entry.resource)
      return {
        id, name: equipName(state, id), variant,
        weekdays: weekdays.flatMap((text, i) => days[i] ? ['周' + text] : []).join('、'),
        assistants: ships === false ? '无需指定辅助舰' : assistants.slice(0, 40).map(s => shipName(state, s) ?? String(s)).join(' / '),
        assistantCount: assistants.length, resources: list(costs[0]).slice(0, 4).map(num),
        toSix: stageCost(state, costs[1]), toMax: stageCost(state, costs[2]),
        upgrade: target > 0 ? {
          id: target, name: equipName(state, target), stars: num(entry.upgrade[1]), cost: stageCost(state, costs[3]),
        } : null,
      }
    }, args),
  }
}

const adapters = [
  {
    id: QUEST, label: '任务信息', description: '最近任务页、任务编号和插件翻译的达成条件',
    sections: { page: '最近载入的任务页', catalog: '任务资料库（可按编号或条件查找）' }, query: readQuests,
  },
  {
    id: LOG, label: '航海日志', description: '当前提督已加载的六类日志，时间为 JST',
    sections: logTypes, query: readLogs,
  },
  {
    id: DIARY, label: '编成日记', description: '已保存的舰队与装备快照，隐藏标题和备注',
    sections: { fleets: '按存档编号、舰名或装备名查编成' }, query: readDiary,
  },
  {
    id: 'poi-plugin-item-improvement', label: '装备改修', description: '改修星期、秘书舰、消耗、更新目标与计划进度',
    sections: { today: '今日可改修（JST）', schedule: '全周改修条件和消耗', plans: '全局改修计划与持有量' }, query: readImprovements,
  },
]

module.exports = { adapters, readImprovements }
