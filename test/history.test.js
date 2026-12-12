'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createHistory } = require('../src/history')

const owner = 'private-admiral'
function fixture(t) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'poi-history-test-'))
  t.after(() => {
    t.mock.restoreAll()
    fs.rmSync(root, { recursive: true, force: true })
  })
  const directory = path.join(root, 'poi-plugin-gpt')
  const dir = path.join(directory, 'history')
  const prefs = path.join(dir, 'preferences.json')
  const ids = new Map()
  const storage = {
    available: true, checks: 0, wraps: 0, unwraps: 0,
    isEncryptionAvailable() { this.checks++; return this.available },
    encryptString(key) {
      assert.match(key, /^[a-zA-Z0-9+/]{43}=$/)
      const id = randomUUID()
      ids.set(id, key)
      this.wraps++
      // Include unrelated bytes to verify correct offset handling over IPC.
      return new Uint8Array(Buffer.from('XX' + id + 'YY')).subarray(2, 38)
    },
    decryptString(bytes) {
      assert.ok(Buffer.isBuffer(bytes))
      this.unwraps++
      const key = ids.get(bytes.toString())
      if (!key) throw new Error('PRIVATE failed key unwrap')
      return key
    },
  }
  const start = () => createHistory(directory, storage)
  const files = () => fs.readdirSync(dir).filter(name => name !== 'preferences.json').map(name => path.join(dir, name))
  return { root, directory, dir, prefs, start, files, storage, h: start() }
}

function record(changes = {}) {
  return {
    id: randomUUID(), title: '公开任务条件', model: 'sample', effort: 'high', createdAt: 50, updatedAt: 55,
    messages: [{ role: 'user', text: '示例私密问句' }, { role: 'assistant', text: '示例回答', interrupted: true }],
    ...changes,
  }
}

test('no account history or preference is created by default, even if the crypto provider is absent', t => {
  const { h, directory, storage } = fixture(t)
  storage.available = false
  assert.equal(h.enabled(), false)
  assert.deepEqual(h.load(owner), [])
  assert.throws(() => h.save(owner, [record()]), /未开启/)
  h.setEnabled(false)
  h.remove(owner, randomUUID())
  h.clear(owner)
  assert.equal(storage.checks, 0)
  assert.throws(() => h.setEnabled(true), /系统安全存储/)
  assert.ok(!fs.existsSync(directory))
})

test('encrypted history restarts intact and exposes only projected fields, never raw account IDs', t => {
  const { h, files, dir, prefs, start, storage } = fixture(t)
  h.setEnabled(true)
  assert.equal(start().enabled(), true)
  const first = record(), second = record({ model: '', effort: '' })
  h.save(owner, [{ ...first, access: { identity: true }, proposal: 'PRIVATE',
    messages: first.messages.map(m => ({ ...m, progress: { tool: 'PRIVATE' } })) }])
  const [file] = files()
  const original = fs.readFileSync(file, 'utf8')
  h.save(owner, [second, first])
  const raw = fs.readFileSync(file, 'utf8')
  assert.notEqual(JSON.parse(raw).nonce, JSON.parse(original).nonce)
  assert.equal(storage.wraps, 1)
  assert.equal(storage.unwraps, 0)
  assert.doesNotMatch(raw + fs.readFileSync(prefs, 'utf8') + fs.readdirSync(dir).join(),
    /private-admiral|公开任务|示例私密|示例回答|PRIVATE|sample/)
  assert.deepEqual(start().load(owner), [second, first])
  assert.equal(storage.unwraps, 1)
  assert.throws(() => createHistory(path.dirname(dir), { ...storage, available: false }).load(owner), /系统安全存储/)
  assert.equal(fs.readFileSync(file, 'utf8'), raw)
  h.forget()
  assert.throws(() => h.save(owner, [record()]), /未加载/)
})

test('disabling stops saves but permits reading and removing individual conversations or all for one owner', t => {
  const { h, files, start } = fixture(t)
  const first = record(), second = record(), other = record()
  h.setEnabled(true)
  h.save(owner, [first, second])
  h.save('other', [other])
  h.setEnabled(false)
  assert.equal(start().enabled(), false)
  assert.throws(() => h.save('other', [record()]), /未开启/)
  assert.equal(files().length, 2)
  assert.deepEqual(h.load(owner), [first, second])
  h.remove(owner, second.id)
  assert.deepEqual(h.load(owner), [first])
  h.remove(owner, first.id)
  assert.deepEqual(h.load(owner), [])
  assert.equal(files().length, 1)
  assert.deepEqual(h.load('other'), [other])
  h.clear('other')
  assert.deepEqual(files(), [])
})

test('a damaged, renamed or unauthenticated archive never overwrites another account or exposes input', t => {
  const { h, files, storage } = fixture(t)
  h.setEnabled(true)
  h.save(owner, [record()])
  const [first] = files()
  h.save('other', [record()])
  const second = files().find(p => p !== first)
  const raw = fs.readFileSync(first, 'utf8')
  const good = JSON.parse(raw)
  for (const invalid of ['{"PRIVATE"', JSON.stringify({ ...good, tag: Buffer.alloc(16).toString('base64') }),
    JSON.stringify({ ...good, version: 99 }), fs.readFileSync(second, 'utf8')]) {
    fs.writeFileSync(first, invalid)
    for (const operation of [() => h.load(owner), () => h.clear(owner), () => h.save(owner, [])]) {
      assert.throws(operation, err => !err.message.includes('PRIVATE') && !err.message.includes(first))
    }
    assert.equal(fs.readFileSync(first, 'utf8'), invalid)
  }
  fs.writeFileSync(first, raw)
  storage.decryptString = () => { throw new Error('PRIVATE failed key unwrap') }
  assert.throws(() => h.load(owner), err => /解密/.test(err.message) && !err.message.includes('PRIVATE'))
})

test('bad preferences, invalid records, unknown account and size limits are rejected without data loss', t => {
  const { h, files, prefs } = fixture(t)
  const original = record()
  h.setEnabled(true)
  h.save(owner, [original])
  const [file] = files()
  const raw = fs.readFileSync(file)
  for (const invalid of ['', null, undefined, ' ']) assert.throws(() => h.load(invalid), /当前提督/)
  for (const records of [[record({ id: '../escape' })], [record({ messages: [{ role: 'system', text: 'bad' }] })],
    [record({ messages: [{ role: 'user', text: 'a'.repeat(12001) }] })],
    [record({ messages: [{ role: 'assistant', text: 'a'.repeat(120001) }] })],
    [original, original], Array.from({ length: 51 }, () => record()),
    [record({ messages: Array(100).fill({ role: 'assistant', text: 'a'.repeat(100000) }) })]]) {
    assert.throws(() => h.save(owner, records))
    assert.deepEqual(fs.readFileSync(file), raw)
  }
  fs.writeFileSync(prefs, 'PRIVATE')
  assert.throws(() => h.enabled(), e => !e.message.includes('PRIVATE'))
  assert.throws(() => h.setEnabled(true))
  assert.throws(() => h.save(owner, []))
  assert.equal(fs.readFileSync(prefs, 'utf8'), 'PRIVATE')
  assert.deepEqual(h.load(owner), [original])
})

test('rename failure and stale writers cannot destroy a previous archive', t => {
  const { h, files, start } = fixture(t)
  const original = record(), second = record()
  h.setEnabled(true)
  h.save(owner, [original])
  const [file] = files()
  const rename = fs.renameSync
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === file) throw Error('PRIVATE permission denied')
    return rename(from, to)
  })
  assert.throws(() => h.save(owner, [second]), e => /权限/.test(e.message) && !e.message.includes('PRIVATE'))
  assert.deepEqual(files(), [file])
  assert.deepEqual(h.load(owner), [original])
  t.mock.restoreAll()
  const other = start()
  other.load(owner)
  other.save(owner, [second])
  assert.throws(() => h.save(owner, [original]), /其他窗口/)
  assert.throws(() => h.remove(owner, second.id), /其他窗口/)
  assert.throws(() => h.clear(owner), /其他窗口/)
  assert.deepEqual(h.load(owner), [second])
  other.clear(owner)
  assert.throws(() => h.save(owner, [original]), /其他窗口/)
  assert.deepEqual(h.load(owner), [])
})

test('directory links and hard-linked history files are refused', t => {
  const { h, dir, files } = fixture(t)
  h.setEnabled(true)
  h.save(owner, [record()])
  const [file] = files()
  const stat = fs.lstatSync
  t.mock.method(fs, 'lstatSync', (name, opts) =>
    name === dir ? { isSymbolicLink: () => true, isDirectory: () => true } : stat(name, opts))
  assert.throws(() => h.load(owner), /链接/)
  assert.throws(() => h.setEnabled(false), /链接/)
  t.mock.restoreAll()
  t.mock.method(fs, 'lstatSync', (name, opts) => {
    const info = stat(name, opts)
    if (name === file) info.nlink = 2
    return info
  })
  assert.throws(() => h.save(owner, [record()]), /链接/)
  assert.throws(() => h.clear(owner), /链接/)
})
