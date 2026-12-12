'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const https = require('node:https')
const { Readable } = require('node:stream')
const { EventEmitter } = require('node:events')
const { gzipSync } = require('node:zlib')
const { normalizeCode, isWikiUrl } = require('../src/wiki')

const zh = 'https://zh.kcwiki.cn/wiki/%E4%BB%BB%E5%8A%A1'
const jp = 'https://wikiwiki.jp/kancolle/%E4%BB%BB%E5%8B%99'
const row = (...values) => '<tr>' + values.map((s, i) => i || values.length !== 10 ? '<td>' + s + '</td>' :
  '<td id="' + s + '">' + s + '</td>').join('') + '</tr>'
const chinese = row('B214', '<a href="https://invalid.invalid/private">F135</a><br/>F139',
  '<span lang="ja">飛龍改三</span><br/>飞龙改三', '模拟任务', 0, 0, 0, 0, '模拟奖励', '6-4 <b>S胜</b> 1 次') +
  row('Bm1', 'A35', '第五戦隊<br>第五战队', '2-5', 0, 0, 0, 0, '', '')
const japanese = row('B214', '飛龍改三', '<a name ="id-B214"></a>6-4<br>S勝利', 0, 0, 0, 0, '選択報酬', '(F135)', '2026', '')

function fixture(t, respond) {
  // No shared network or cache across tests.
  delete require.cache[require.resolve('../src/wiki')]
  const requests = []
  t.mock.method(https, 'get', (url, options, receive) => {
    const req = new EventEmitter()
    requests.push({ url, options })
    const input = respond(url)
    if (input === 'wait') {
      options.signal.addEventListener('abort', () => req.emit('error', Error('private path')))
      return req
    }
    const { data = '', statusCode = 200, headers = {} } = input
    queueMicrotask(() => receive(Object.assign(Readable.from([Buffer.from(data)]), {
      statusCode, headers: { 'content-type': 'text/html; charset=UTF-8', ...headers },
    })))
    return req
  })
  return { requests, ...require('../src/wiki') }
}

test('only exact quest identifiers and links to whitelisted quest tables are allowed', async t => {
  const { queryWiki, requests } = fixture(t, () => ({}))
  assert.equal(normalizeCode(' ｂ２１４ '), 'B214')
  assert.equal(normalizeCode('Bm1'), 'BM1')
  assert.equal(normalizeCode('2611B1'), '2611B1')
  for (const code of ['', 'B', 'B214#', 'B214&token=x', 'B214/B215', 'B214\nB215',
    'https://example.invalid/', '1042', null, { code: 'B214' }]) {
    assert.equal(normalizeCode(code), '')
    assert.ok((await queryWiki({ code })).error)
  }
  assert.equal(requests.length, 0)
  assert.ok(isWikiUrl(zh + '#Bm1'))
  assert.ok(isWikiUrl(jp + '#id-B214'))
  for (const bad of [zh, zh + '/#B214', jp + '#B214', jp + '#id-B214?x', zh + '#B214\n',
    'https://zh.kcwiki.cn.example.invalid/wiki/任务#B214', null]) assert.equal(isWikiUrl(bad), false)
})

test('public table is fetched without a query, credentials or private data and reused by exact code', async t => {
  const { queryWiki, requests } = fixture(t, () => ({
    data: gzipSync(chinese), headers: { 'content-encoding': 'gzip' },
  }))
  const activity = []
  const onLookup = (...args) => activity.push(args)
  const result = await queryWiki({ code: 'b214', ignored: 'PRIVATE' }, { onLookup })
  assert.equal(result.code, 'B214')
  assert.equal(result.name, '飛龍改三')
  assert.equal(result.nameZh, '飞龙改三')
  assert.equal(result.condition, '6-4 S胜 1 次')
  assert.equal(result.prerequisites, 'F135\nF139')
  assert.equal(result.url, zh + '#B214')
  assert.equal(result.cached, false)
  assert.doesNotMatch(JSON.stringify(result), /invalid|<|>|PRIVATE/)
  const second = await queryWiki({ code: 'BM1' }, { onLookup })
  assert.equal(second.url, zh + '#Bm1')
  assert.equal(second.condition, '2-5')
  assert.equal(second.cached, true)
  assert.deepEqual(activity, [['B214', '舰娘百科']])
  assert.equal(requests.length, 1)
  assert.equal(requests[0].url, zh)
  assert.equal(requests[0].options.rejectUnauthorized, true)
  assert.deepEqual(Object.keys(requests[0].options.headers).sort(), ['Accept', 'Accept-Encoding', 'User-Agent'])
  assert.doesNotMatch(JSON.stringify(requests), /214|PRIVATE/)
})

test('Japanese fallback after redirect, malformed row or oversized response never follows arbitrary links', async t => {
  const cases = [
    { statusCode: 302, headers: { location: 'https://example.invalid/private' } },
    { data: chinese.replace('6-4', '<script>alert(1)</script>') },
    { data: chinese.replace('B214', 'B2140') },
    { data: chinese.replaceAll('B214', 'B2140') },
    { data: chinese, headers: { 'content-length': '99999999' } },
    { data: Buffer.alloc(4194305) },
    { data: gzipSync(Buffer.alloc(4194305)), headers: { 'content-encoding': 'gzip' } },
  ]
  for (const [i, invalid] of cases.entries()) {
    await t.test('case ' + i, async t => {
      const { queryWiki, requests } = fixture(t, url => url === zh ? invalid : { data: japanese })
      const result = await queryWiki({ code: 'B214' })
      assert.equal(result.url, jp + '#id-B214')
      assert.equal(result.condition, '6-4\nS勝利')
      assert.equal(result.rewards, '選択報酬')
      assert.deepEqual(requests.map(r => r.url), [zh, jp])
    })
  }
})

test('cancellation before or during a request prevents further reads', async t => {
  const { queryWiki, requests } = fixture(t, () => 'wait')
  const controller = new AbortController()
  const pending = queryWiki({ code: 'B214' }, { signal: controller.signal })
  controller.abort()
  assert.match((await pending).error, /取消/)
  assert.match((await queryWiki({ code: 'B214' }, { signal: controller.signal })).error, /取消/)
  assert.equal(requests.length, 1)
})

test('cancellation during indexing does not publish a partial cache or fall through to another site', async t => {
  const { queryWiki, requests } = fixture(t, () => ({ data: chinese.repeat(80) }))
  const controller = new AbortController()
  const pending = queryWiki({ code: 'B214' }, { signal: controller.signal })
  setImmediate(() => controller.abort())
  assert.match((await pending).error, /取消/)
  assert.equal(requests.length, 1)
  assert.equal((await queryWiki({ code: 'B214' })).cached, false)
  assert.equal(requests.length, 2)
})

test('interrupted HTTP bodies never publish partial results', async t => {
  const { queryWiki, requests } = fixture(t, url => {
    if (url === zh) return { data: 'temporary' }
    return { data: japanese }
  })
  const get = https.get
  t.mock.method(https, 'get', (url, options, receive) => get(url, options, res => {
    if (url === zh) res.destroy(Error('private network details'))
    receive(res)
  }))
  const answer = await queryWiki({ code: 'B214' })
  assert.equal(answer.url, jp + '#id-B214')
  assert.equal(requests.length, 2)
})

test('missing quest does not imply a transport error', async t => {
  const { queryWiki } = fixture(t, url => ({ data: url === zh ? chinese : japanese }))
  assert.match((await queryWiki({ code: 'B21' })).error, /未找到/)
})

test('normal map lookup permits only fixed pages, preserves rowspans, caches and rejects unsafe links', async t => {
  const data = '<table><tr><th>分岐点</th><th>ルート</th><th>移動条件</th></tr>' +
    '<tr><td rowspan="2">出撃</td><td>A</td><td rowspan="2">空母系<br>含むとM</td></tr>' +
    '<tr><td>M</td></tr></table>'
  const { queryRoute, requests, mapPage, isWikiUrl } = fixture(t, () => ({ data }))
  for (const bad of ['6-4?a=1', 'https://example.invalid', '2-6', '6-4/..', null]) {
    assert.ok((await queryRoute(bad)).error)
  }
  assert.equal(requests.length, 0)
  const result = await queryRoute('6-4')
  assert.deepEqual(result.branches, [{ from: '出撃', to: ['A', 'M'], condition: '空母系\n含むとM' }])
  assert.equal(requests[0].url, mapPage('6-4'))
  assert.ok(isWikiUrl(result.url))
  assert.ok(!isWikiUrl('https://example.invalid/6-4'))
  assert.equal((await queryRoute('6-4')).cached, true)
  assert.equal(requests.length, 1)
})

test('transport and format failures suggest offline fallback without leaking network details', async t => {
  const { queryWiki } = fixture(t, url => {
    if (url === zh) throw Error('https://example.invalid/?token=PRIVATE')
    return { data: '<html>challenge</html>' }
  })
  const result = await queryWiki({ code: 'B214' })
  assert.match(result.error, /无法读取.*本地/)
  assert.doesNotMatch(result.error, /PRIVATE|https?:/)
})
