'use strict'

const { createArchive } = require('./history')
const { label, num, page, time, resources } = require('./game')

const list = v => Array.isArray(v) ? v : []
const kinds = ['attack', 'mission', 'resource', 'createitem', 'createship', 'retirement']
const cap = 300
const port = '/kcsapi/api_port/port'
const taskList = '/kcsapi/api_get_member/questlist'
const operation = '/kcsapi/api_req_'

// Never keep API objects, account identifiers, request bodies or arbitrary text.
function project(rows) {
  if (!Array.isArray(rows) || rows.length > cap * kinds.length) throw Error('format')
  return rows.map(row => {
    const { type, at } = row
    if (!kinds.includes(type) || !Number.isSafeInteger(at) || !time(at)) throw Error('format')
    const entry = { type, at }
    for (const key of ['map', 'result', 'name', 'drop', 'equipment', 'ship', 'method']) {
      const value = label(row[key])
      if (value) entry[key] = value
    }
    for (const key of ['node', 'count', 'masterId']) {
      if (Number.isInteger(row[key])) entry[key] = row[key]
    }
    for (const key of ['amounts', 'gained', 'recipe']) {
      if (Array.isArray(row[key])) entry[key] = row[key].slice(0, key === 'amounts' ? 8 : 4).map(num)
    }
    return entry
  })
}

function taskPage(body, at) {
  return { at, list: list(body.api_list).slice(0, 20).flatMap(q => num(q?.api_no) > 0 ? [{
    api_no: num(q.api_no), api_state: num(q.api_state), api_type: num(q.api_type),
    api_title: label(q.api_title, 160), api_detail: label(q.api_detail, 450),
    api_progress_flag: num(q.api_progress_flag), api_get_material: list(q.api_get_material).slice(0, 4).map(num),
  }] : []) }
}

function extract(state, route, body, post) {
  const master = state.const || {}
  if (route === operation + 'sortie/battleresult' || route === operation + 'combined_battle/battleresult') {
    const id = num(state.sortie?.sortieMapId)
    const map = master.$maps?.[id]
    const area = num(map?.api_maparea_id), number = num(map?.api_no)
    const drop = num(body.api_get_ship?.api_ship_id)
    return [{ type: 'attack', map: area && number ? area + '-' + number : id > 0 ? '#' + id : undefined,
      node: num(state.sortie?.currentNode), result: label(body.api_win_rank, 4),
      drop: drop > 0 ? label(master.$ships?.[drop]?.api_name) || label(body.api_get_ship.api_ship_name) : undefined }]
  }
  if (route === operation + 'mission/result') {
    return [{ type: 'mission', name: label(body.api_quest_name),
      result: ['失败', '成功', '大成功'][num(body.api_clear_result)], gained: list(body.api_get_material) }]
  }
  if (route === operation + 'kousyou/createitem') {
    const recipe = [1, 2, 3, 4].map(i => num(post['api_item' + i]))
    const slots = list(body.api_get_items).length ? body.api_get_items : [body.api_slot_item]
    return slots.slice(0, 10).map(slot => {
      const masterId = num(slot?.api_slotitem_id)
      return { type: 'createitem', masterId, recipe, equipment: label(master.$equips?.[masterId]?.api_name),
        result: masterId > 0 ? '成功' : body.api_create_flag === 0 ? '失败' : '未确认' }
    })
  }
  if (route === operation + 'kousyou/getship') {
    const masterId = num(body.api_ship?.api_ship_id)
    return [{ type: 'createship', masterId, ship: label(master.$ships?.[masterId]?.api_name), method: '建造领取' }]
  }
  const power = route === operation + 'kaisou/powerup'
  if (power || route === operation + 'kousyou/destroyship') {
    const ids = post[power ? 'api_id_items' : 'api_ship_id']
    const count = typeof ids === 'string' ? ids.split(',').filter(x => num(x) > 0).length : num(ids) > 0 ? 1 : undefined
    return [{ type: 'retirement', method: power ? '近代化改修' : '解体', count }]
  }
  return []
}

function createVoyage(directory, safeStorage) {
  const disk = createArchive(directory, safeStorage, 'voyage', project)
  let owner = '', lastPage, saved = false, loaded = false, error = ''
  let rows = []
  try { saved = disk.enabled() } catch (err) { error = err.message }

  function forget() {
    owner = ''
    lastPage = undefined
    rows = []
    loaded = false
    error = ''
    disk.forget()
  }
  function bind(account) {
    if (!/^[1-9]\d{0,19}$/.test(account) || owner === account) return
    if (owner) forget()
    owner = account
    try {
      rows = disk.load(owner)
      loaded = true
    } catch (err) { error = err.message }
  }
  function persist() {
    if (!saved || !loaded || !owner) return
    try { disk.save(owner, rows); error = '' } catch (err) { error = err.message }
  }
  function enable(next) {
    try {
      disk.setEnabled(next)
      saved = next
      if (loaded || !owner) error = ''
      if (saved) persist()
    } catch (err) { error = err.message }
  }
  function clear() {
    if (!owner || !loaded) return
    try {
      disk.clear(owner)
      rows = []
      error = ''
    } catch (err) { error = err.message }
  }
  function observe(state, detail) {
    const { path: route, body, postBody } = detail
    if (!body || typeof body !== 'object' || !owner || String(state.info?.basic?.api_member_id) !== owner) return
    const at = Date.now()
    if (route === taskList && Array.isArray(body.api_list)) lastPage = taskPage(body, at)
    if (route === operation + 'quest/clearitemget' || route === operation + 'quest/start' ||
        route === operation + 'quest/stop') lastPage = undefined
    const added = extract(state, route, body, postBody || {})
    if (route === port || route === '/kcsapi/api_get_member/material' || added.length) {
      const amounts = list(state.info?.resources).slice(0, 8).map(num)
      const previous = rows.find(r => r.type === 'resource')?.amounts
      if (amounts.length >= 4 && amounts.every(Number.isFinite) &&
          amounts.some((n, i) => n !== previous?.[i])) added.push({ type: 'resource', amounts })
    }
    if (!added.length) return
    const counts = new Map()
    rows = [...project(added.map(r => ({ ...r, at }))), ...rows].filter(r => {
      counts.set(r.type, (counts.get(r.type) || 0) + 1)
      return counts.get(r.type) <= cap
    })
    persist()
  }
  function read(args) {
    const historyType = args.historyType || 'attack'
    return { historyType, source: 'poi GPT · 独立航海日志 · JST',
      note: (error ? error + ' ' : '') + '仅记录本插件运行后实际观察到的事件，无法补录更早的战果。资源为采样快照。每类保留最近 300 条。',
      ...page(rows.filter(r => r.type === historyType), ({ type, amounts, at, ...row }) => ({
        ...row, at: time(at), ...(amounts && resources(amounts)),
      }), args) }
  }
  return {
    bind, forget, enable, clear, observe, read, lastPage: () => lastPage,
    status: () => ({ saveVoyage: saved, voyageCount: rows.length, voyageError: error, voyageReady: loaded }),
  }
}

module.exports = { createVoyage }
