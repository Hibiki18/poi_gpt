'use strict'

const { normalizeCode, isWikiUrl } = require('./wiki')
const questPlugin = 'poi-plugin-quest-info-2'
const labels = {
  overview: '母港总览', account: '提督资料', resources: '资源', fleets: '舰队', ships: '舰娘',
  equipment: '装备库存', quests: '已接任务', questPage: '最近任务页', questRecords: '任务计数',
  repairs: '入渠', constructions: '建造', expeditions: '远征', maps: '海域', sortie: '出击',
  airbases: '基地航空队', items: '道具', history: '航海日志',
  catalog: '任务资料库', questPlan: '任务规划', fleetAnalysis: '舰队分析', inventory: '装备汇总',
  shipStatus: '舰娘状态', improvements: '全周改修', improvementToday: '今日改修', missions: '远征条件', routes: '海域路线',
}

function isCatalog(args) {
  return args.plugin === questPlugin && args.section === 'catalog'
}

function readLabel(name, args, plugins) {
  if (name === 'poi_browser') return args.section === 'status' ? 'poi 状态' : 'poi 设置'
  if (name === 'poi_game' && args.section === 'catalog') return ('任务资料库 ' + normalizeCode(args.search)).trim()
  if (name === 'poi_game') return Object.hasOwn(labels, args.section) ? labels[args.section] : '游戏资料'
  if (args.plugin === 'list') return '插件目录'
  if (isCatalog(args)) return ('任务资料库 ' + normalizeCode(args.search)).trim()
  const plugin = plugins.find(p => p.id === args.plugin)
  return plugin?.label || '插件资料'
}

// Only prefetch a public record for a specific task, never incidental
// alphanumeric strings in a chat message or a pasted URL.
function questInQuestion(text) {
  const plain = text.normalize('NFKC').replace(/https?:\/\/\S+/gi, '')
  if (!/任务|任務|编成|编队|配队|配装|攻略|海域|wiki|百科|出击|出撃|前置|奖励/i.test(plain)) return ''
  const match = plain.match(/(?<![a-z0-9_])(?:\d{4})?[abcfdegsw][a-z]{0,2}\d{1,4}(?![a-z0-9_])/i)
  return normalizeCode(match?.[0])
}

// Only names from our own lookup tables, counts and user-facing messages
// belong in the timeline. Do not keep tool arguments, raw data or reasoning.
function outcome(result) {
  if (result?.error) return { status: 'error', detail: result.error }
  if (result?.url && isWikiUrl(result.url)) return {
    status: 'ok', detail: result.source + (result.cached ? ' · 缓存' : ' · 在线'), url: result.url,
  }
  if (result?.note && (result.total === 0 || !result.items)) return {
    status: 'notice', detail: (result.total === 0 ? '未匹配到记录。' : '') + result.note,
  }
  const count = result?.total ?? result?.plugins?.length
  if (count === 0) return { status: 'notice', detail: '没有匹配的记录' }
  return { status: 'ok', detail: Number.isSafeInteger(count) ? '匹配 ' + count + ' 条' : '已读取' }
}

function createWork(publish) {
  const controller = new AbortController()
  const startedAt = Date.now()
  let phase = '正在思考'
  let finished = false
  let steps = []
  let serial = 0
  function render(end) {
    const current = steps.findLast(s => s.status === 'running')
    publish({ startedAt, endedAt: end && Date.now(), phase: end || current?.activity || phase, steps })
  }
  function change(next) {
    if (finished || phase === next) return
    phase = next
    render()
  }
  function start(name, activity = '正在读取' + name) {
    const id = ++serial
    if (!finished) {
      steps = [...steps.slice(-59), { id, name, activity, status: 'running' }]
      render()
    }
    return {
      activity(next) {
        if (finished) return
        steps = steps.map(s => s.id === id ? { ...s, activity: next } : s)
        render()
      },
      done(result) {
        if (finished) return
        steps = steps.map(s => s.id === id ? { ...s, ...outcome(result) } : s)
        phase = '正在思考'
        render()
      },
    }
  }
  function finish(end = '已完成') {
    if (finished) return
    finished = true
    controller.abort()
    steps = steps.map(s => s.status === 'running' ? { ...s, status: 'notice', detail: '已中断' } : s)
    render(end)
  }
  return { start, change, finish, signal: controller.signal, wiki: new Map() }
}

module.exports = { createWork, readLabel, isCatalog, questInQuestion, questPlugin }
