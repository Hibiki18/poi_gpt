'use strict'

const https = require('node:https')
const { gunzip } = require('node:zlib')
const { promisify } = require('node:util')
const { setImmediate: yieldToUI } = require('node:timers/promises')
const unzip = promisify(gunzip)

// Every quest uses the same public table. The quest code never leaves the
// process, even in the URL. Fragments are added to citations after lookup.
const sites = [
  { name: '舰娘百科', page: 'https://zh.kcwiki.cn/wiki/%E4%BB%BB%E5%8A%A1', anchor: '#', zh: true },
  { name: '艦これ攻略 Wiki', page: 'https://wikiwiki.jp/kancolle/%E4%BB%BB%E5%8B%99', anchor: '#id-' },
]
const maxBytes = 4 * 1024 * 1024
const ttl = 10 * 60 * 1000
const cache = new Map()
const areas = ['', '鎮守府海域', '南西諸島海域', '北方海域', '西方海域', '南方海域', '中部海域', '南西海域']
const areasByCode = new Map()
for (const [i, count] of [0, 6, 5, 5, 5, 6, 5, 5].entries()) {
  for (let n = 1; n <= count; n++) {
    const code = i + '-' + n
    areasByCode.set(code, 'https://wikiwiki.jp/kancolle/' + encodeURIComponent(areas[i]) + '/' + code)
  }
}
const mapPage = code => areasByCode.get(code)
const pattern = /^(?:\d{4})?[A-Za-z]{1,4}\d{1,4}$/

function normalizeCode(value) {
  if (typeof value !== 'string' || value.length > 20) return ''
  const code = value.normalize('NFKC').trim()
  return pattern.test(code) ? code.toUpperCase() : ''
}

function isWikiUrl(value) {
  if (typeof value === 'string' && mapPage(value.slice(-3)) === value) return true
  return typeof value === 'string' && sites.some(site => {
    const prefix = site.page + site.anchor
    return value.startsWith(prefix) && pattern.test(value.slice(prefix.length))
  })
}

// Only plain text from a recognized row is returned. Never render external
// HTML, resolve its links or load its resources in the poi renderer.
function plain(html) {
  return html.replace(/<br\b[^<>]*>/gi, '\n').replace(/<[^<>]*>/g, '')
    .replace(/&(?:nbsp|amp|quot|#39);/g, entity => ({
      '&nbsp;': ' ', '&amp;': '&', '&quot;': '"', '&#39;': "'",
    })[entity])
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/https?:\/\/[^\s]+/gi, '').replace(/ +/g, ' ')
    .split('\n').map(line => line.trim()).filter(Boolean).join('\n')
}

async function parseTable(html, site, signal) {
  const rows = new Map()
  const parts = html.split(/<tr\b/i, 4096)
  for (let i = 1; i < parts.length; i++) {
    // Yield while indexing the table in poi's renderer. The user may cancel
    // after the network response but before the final rows are available.
    if (i % 32 === 0) await yieldToUI()
    if (signal.aborted) throw new Error('cancelled')
    const part = parts[i]
    const end = part.indexOf('</tr>')
    if (end < 0 || end > 64000) continue
    const row = part.slice(0, end)
    if (/<(?:script|style|iframe|object)\b|<!--/i.test(row)) continue
    const cells = row.split(/<td\b/i, 14).slice(1)
    if (cells.length < (site.zh ? 10 : 9) || cells.length > 12) continue
    const text = i => {
      const start = cells[i].indexOf('>')
      const stop = cells[i].indexOf('</td>')
      return start >= 0 && stop > start ? plain(cells[i].slice(start + 1, stop)) : ''
    }
    const code = text(0).replace(/\s/g, '')
    if (!pattern.test(code)) continue
    const anchor = site.anchor.slice(1) + code
    if (![...row.matchAll(/\s(?:id|name)\s*=\s*["']([\w-]+)["']/gi)].some(m => m[1] === anchor)) continue
    const [name, nameZh] = text(site.zh ? 2 : 1).split('\n')
    const condition = site.zh ? (text(9) || text(3)) : text(2)
    if (!name || name.length > 160 || !condition) continue
    rows.set(code.toUpperCase(), {
      code, name, nameZh: site.zh && nameZh ? nameZh.slice(0, 160) : undefined,
      condition: condition.slice(0, 1300), prerequisites: text(site.zh ? 1 : 8).slice(0, 360),
      rewards: text(site.zh ? 8 : 7).slice(0, 600),
    })
  }
  if (!rows.size) throw new Error('format')
  return rows
}

async function download(site, signal) {
  const controller = new AbortController()
  const cancel = () => controller.abort()
  signal?.addEventListener('abort', cancel, { once: true })
  const timer = setTimeout(cancel, 7000)
  try {
    if (signal?.aborted) throw new Error('cancelled')
    const res = await new Promise((resolve, reject) => {
      https.get(site.page, {
        agent: false, signal: controller.signal, rejectUnauthorized: true,
        headers: { 'User-Agent': 'poi-GPT (KanColle quest lookup)', 'Accept-Encoding': 'gzip', Accept: 'text/html' },
      }, resolve).on('error', reject)
    })
    const encoding = res.headers['content-encoding'] || 'identity'
    if (res.statusCode !== 200 || !/^text\/html(?:;|$)/i.test(res.headers['content-type']) ||
        !['identity', 'gzip'].includes(encoding) || Number(res.headers['content-length']) > maxBytes) {
      res.destroy()
      throw new Error('response')
    }
    const chunks = []
    let length = 0
    for await (const chunk of res) {
      length += chunk.length
      if (length > maxBytes) throw new Error('size')
      chunks.push(chunk)
    }
    const raw = Buffer.concat(chunks)
    const data = encoding === 'gzip' ? await unzip(raw, { maxOutputLength: maxBytes }) : raw
    if (controller.signal.aborted) throw new Error('cancelled')
    return site.map ? parseRoutes(data.toString('utf8')) : await parseTable(data.toString('utf8'), site, controller.signal)
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
  }
}

async function queryWiki(args, { signal, onLookup } = {}) {
  const code = normalizeCode(args?.code)
  if (!code) return { error: '请提供单个任务编号，例如 B214、Bm1。' }
  let failures = 0
  for (const site of sites) {
    if (signal?.aborted) return { error: '已取消 Wiki 查询。' }
    let entry = cache.get(site)
    const cached = !!entry && Date.now() - entry.time < ttl
    if (!cached) {
      onLookup?.(code, site.name)
      try {
        const rows = await download(site, signal)
        entry = { rows, time: Date.now() }
        cache.set(site, entry)
      } catch {
        if (signal?.aborted) return { error: '已取消 Wiki 查询。' }
        failures++
        continue
      }
    }
    const found = entry.rows.get(code)
    if (found) {
      return { ...found, source: site.name, url: site.page + site.anchor + found.code,
        cached, fetchedAt: new Date(entry.time).toISOString() }
    }
  }
  if (failures === sites.length) return { error: '无法读取公开 Wiki 任务表，请改查本地任务资料库。' }
  return { error: '当前可读取的 Wiki 任务表未找到该编号，请核对编号或查本地任务资料库。' }
}

// Japanese route tables use vertical rowspans for the origin and conditions.
// Preserve grouped rows in display order. Never follow embedded links.
function parseRoutes(html) {
  const branches = []
  for (const part of html.split(/<table\b/i, 200)) {
    const end = part.indexOf('</table>')
    if (end < 0 || end > 100000) continue
    const table = part.slice(0, end)
    if (!/分岐点<\/th>\s*<th[^>]*>ルート<\/th>\s*<th[^>]*>移動条件/.test(table) ||
        /<(?:script|style|iframe|object)\b/i.test(table)) continue
    let origin, group
    for (const row of table.split(/<tr\b/i, 150)) {
      const cells = Array.from(row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi), c => plain(c[1]))
      if (cells.length === 3) origin = cells.shift()
      if (cells.length === 2 && origin) {
        group = { from: origin.slice(0, 15), to: [], condition: cells.pop().slice(0, 1250) }
        branches.push(group)
      }
      if (cells.length === 1 && group && group.to.length < 12) group.to.push(cells[0].slice(0, 15))
    }
  }
  if (!branches.length || JSON.stringify(branches).length > 16000) throw Error('format')
  return branches
}

async function queryRoute(map, { signal, onLookup } = {}) {
  const url = mapPage(map)
  if (!url) return { error: '仅支持常规海域编号，例如 6-4。' }
  const source = '艦これ攻略 Wiki · ルート分岐'
  const prior = cache.get(url)
  const cached = !!prior && Date.now() - prior.time < ttl
  try {
    if (signal?.aborted) throw Error('cancelled')
    if (!cached) {
      onLookup?.(map, source)
      const branches = await download({ page: url, map }, signal)
      if (signal?.aborted) throw Error('cancelled')
      cache.set(url, { time: Date.now(), branches })
    }
    const current = cache.get(url)
    return { map, url, source, cached, fetchedAt: new Date(current.time).toISOString(), branches: current.branches,
      note: '按原表顺序判断，可能有随机分歧和未验证条件。' }
  } catch { return { error: signal?.aborted ? '已取消海域查询。' : '未取得 Wiki 分歧表，请查本地 routes 并标明未核实条件。' } }
}

module.exports = { queryWiki, queryRoute, mapPage, mapCodes: [...areasByCode.keys()], normalizeCode, isWikiUrl }
