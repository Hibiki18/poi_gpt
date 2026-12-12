'use strict'

// Explicit release-time refresh only. The running plugin never contacts GitHub
// or executes upstream code. Generate one data-only module for the poi loader.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { JSDOM } = require('jsdom')
const { label } = require('../src/game-fields')

const github = 'https://raw.githubusercontent.com/'
const kc3 = github + 'KC3Kai/kc3-translations/master/'
const wctf = github + 'TeamFleet/WhoCallsTheFleet-DB/master/'
const urls = {
  jp: kc3 + 'data/jp/quests.json', cn: kc3 + 'data/scn/quests.json', en: kc3 + 'data/en/quests.json',
  pre: github + 'kcwikizh/kcQuests/master/quests-scn.json',
  items: wctf + 'db/items.nedb', kc3License: kc3 + 'LICENSE', wctfLicense: wctf + 'LICENSE',
  missions: 'https://wikiwiki.jp/kancolle/遠征',
}
const clean = (s, n = 900) => label(s?.replace(/<[^>]*>/g, ' ').replace(/¶|➣/g, '').replace(/\s+/g, ' '), n) || undefined
const valid = s => typeof s === 'string' && /^[a-z0-9]{1,14}$/i.test(s)
function makeQuests(data) {
  const [jp, cn, en, pre] = ['jp', 'cn', 'en', 'pre'].map(k => JSON.parse(data[k]))
  const quests = {}
  for (const id of new Set([...Object.keys(jp), ...Object.keys(en)])) {
    if (!/^[1-9]\d{1,5}$/.test(id)) continue
    const wikiId = jp[id]?.code || en[id]?.code
    if (!valid(wikiId)) continue
    const [condition, rewards] = (cn[id]?.memo || '').split(/(?:➣|¶)?奖励[：:]/)
    const [conditionJa, rewardsJa] = (jp[id]?.memo || '').split('[獲]')
    const list = pre[id]?.code?.toLowerCase() === wikiId.toLowerCase() ? pre[id].pre : undefined
    const maps = [...new Set([...(en[id]?.desc || '').matchAll(/\[W([1-7]-[1-7])(?:-\d)?\]/g)].map(m => m[1]))]
    quests[id] = {
      id: Number(id), wikiId, name: clean(jp[id]?.name, 160), nameZh: clean(cn[id]?.name, 160),
      condition: clean(condition) || clean(cn[id]?.desc) || clean(en[id]?.desc),
      conditionJa: clean(conditionJa) || clean(jp[id]?.desc),
      prerequisites: Array.isArray(list) ? list.filter(valid).slice(0, 24) : undefined,
      rewards: clean(rewards) || clean(rewardsJa) || clean(en[id]?.memo),
      maps: maps.length ? maps : undefined,
    }
  }
  assert.ok(Object.keys(quests).length >= 700)
  assert.equal(quests[1042].wikiId, 'B214')
  assert.ok(quests[1042].maps.includes('6-4') && quests[1042].prerequisites.includes('F135'))
  assert.ok(quests[201].wikiId === 'Bd1')
  return quests
}

function makeMissions(html) {
  const doc = new JSDOM(html).window.document
  const table = [...doc.querySelectorAll('table')].find(t => {
    const keys = [...t.rows[0]?.cells || []].map(c => c.textContent)
    return keys[4] === '最低数' && keys[9] === '燃料' && keys[12] === 'ボーキ' && !keys.includes('時間効率')
  })
  const missions = {}
  for (const row of table.rows) {
    const cells = [...row.cells]
    const v = cells.map(c => c.textContent.replace(/\*\d+/g, '').trim())
    if (!/^[A-Z]?\d+$/.test(v[0]) || !/^\d+:\d+$/.test(v[2])) continue
    const [hour, minute] = v[2].split(':').map(Number)
    const code = v[0].replace(/^0/, '')
    const notes = [...cells[6].querySelectorAll('[data-tooltip-content]')].map(a =>
      clean(a.dataset.tooltipContent.split('</p>')[0], 140)).filter(Boolean)
    const levels = v[3].match(/\d+/g)?.map(Number)
    const amounts = v.slice(9, 13).map(s => /^\d*$/.test(s) ? Number(s) : undefined)
    missions[code] = {
      number: code, name: clean(v[1]), minutes: hour * 60 + minute,
      flagshipLevel: levels?.[0], totalLevel: levels?.[1], minShips: parseInt(v[4], 10) || undefined,
      requiredTypes: clean(v[5]), special: clean(notes.join(' · ') || v[6]),
      base: amounts.every(Number.isFinite) ? amounts : undefined,
    }
  }
  assert.ok(Object.keys(missions).length >= 50)
  assert.deepEqual(missions[5].base, [200, 200, 20, 20])
  return missions
}

function makeItems(text) {
  const items = {}
  for (const row of text.trim().split(/\r?\n/)) {
    const { id, improvement } = JSON.parse(row)
    if (Number.isInteger(id) && id > 0 && Array.isArray(improvement) && improvement.length) {
      items[id] = { improvement: improvement.map(({ req, resource, upgrade }) => ({ req, resource, upgrade })) }
    }
  }
  assert.ok(Object.keys(items).length >= 200)
  return items
}

async function main() {
  const data = {}, sources = {}
  await Promise.all(Object.entries(urls).map(async ([key, url]) => {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(30000) })
    assert.ok(response.ok, key + ' HTTP ' + response.status)
    const bytes = Buffer.from(await response.arrayBuffer())
    assert.ok(bytes.length < 6 * 1024 * 1024)
    sources[key] = { url, sha256: createHash('sha256').update(bytes).digest('hex') }
    data[key] = bytes.toString('utf8')
  }))
  const quests = makeQuests(data)
  const missions = makeMissions(data.missions)
  const items = makeItems(data.items)
  const licenses = [data.kc3License, data.wctfLicense]
  for (const license of licenses) assert.match(license, /Permission is hereby granted/)
  const manifest = { date: new Date().toISOString().slice(0, 10),
    sources: Object.keys(urls).map(key => sources[key]), licenses }
  const lines = ["'use strict'", '// Generated by tools/refresh-data.cjs. See manifest for sources and MIT notices.',
    'exports.manifest = ' + JSON.stringify(manifest)]
  for (const [key, rows] of Object.entries({ quests, missions, items })) {
    lines.push('exports.' + key + ' = {')
    for (const [id, row] of Object.entries(rows)) lines.push('  ' + JSON.stringify(id) + ': ' + JSON.stringify(row) + ',')
    lines.push('}')
    console.log(key, Object.keys(rows).length)
  }
  const target = path.resolve(__dirname, '../src/reference-data.js')
  const temp = target + '.tmp'
  fs.writeFileSync(temp, lines.join('\n') + '\n', { flag: 'wx' })
  fs.renameSync(temp, target)
}
main().catch(err => { console.error(err.message); process.exitCode = 1 })
