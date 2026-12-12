'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { deploy } = require('../tools/deploy.cjs')

function fixture(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'poi-deploy-'))
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }))
  const appData = path.join(tmp, '模拟配置')
  const poi = path.join(appData, 'poi')
  const parent = path.join(poi, 'plugins-extra', 'node_modules')
  const target = path.join(parent, 'poi-plugin-gpt')
  const backups = path.join(poi, 'poi-plugin-gpt', 'deploy-backups')
  const source = path.join(tmp, '工作区')
  for (const dir of [poi, path.join(source, 'src'), path.join(source, 'lib')]) fs.mkdirSync(dir, { recursive: true })
  for (const file of ['index.js', 'package.json']) fs.copyFileSync(path.join(__dirname, '..', file), path.join(source, file))
  fs.writeFileSync(path.join(source, 'lib/panel.js'), 'exports.Panel = () => null')
  fs.writeFileSync(path.join(source, 'src/session.js'), 'exports.version = 1')
  fs.writeFileSync(path.join(source, '.env'), 'private')
  fs.writeFileSync(path.join(source, 'src/fixture.json'), 'private')
  const run = (action, backup) => deploy({ appData, source, action, backup })
  const version = dir => fs.readFileSync(path.join(dir, 'src/session.js'), 'utf8')
  const update = () => fs.writeFileSync(path.join(source, 'src/session.js'), 'exports.version = 2')
  return { run, version, update, appData, poi, parent, target, backups, source }
}

test('deployment copies only runtime files, keeps one release per change, and restores after update and removal', t => {
  const { run, update, version, parent, target, backups } = fixture(t)
  assert.equal(run('remove').status, 'absent')
  assert.equal(run().status, 'installed')
  assert.deepEqual(fs.readdirSync(target).sort(), ['index.js', 'lib', 'package.json', 'src'])
  assert.deepEqual(fs.readdirSync(path.join(target, 'src')), ['session.js'])
  assert.equal(run().status, 'unchanged')
  assert.equal(fs.existsSync(backups), false)
  update()
  const changed = run()
  assert.equal(changed.status, 'updated')
  assert.equal(version(path.join(backups, changed.backup)), 'exports.version = 1')
  assert.equal(version(target), 'exports.version = 2')
  const restored = run('restore', changed.backup)
  assert.equal(restored.status, 'restored')
  assert.equal(version(path.join(backups, restored.backup)), 'exports.version = 2')
  assert.equal(version(target), 'exports.version = 1')
  const archived = run('remove')
  assert.equal(archived.status, 'removed')
  assert.deepEqual(fs.readdirSync(parent), [])
  assert.equal(version(path.join(backups, archived.backup)), 'exports.version = 1')
  assert.equal(run('restore', archived.backup).status, 'restored')
  assert.equal(version(target), 'exports.version = 1')
  assert.equal(fs.readdirSync(backups).length, 3)
})

test('upgrades and restores the original author format without accepting a different project', t => {
  const { run, target } = fixture(t)
  run()
  const file = path.join(target, 'package.json')
  const meta = JSON.parse(fs.readFileSync(file, 'utf8'))
  fs.writeFileSync(file, JSON.stringify({ ...meta, author: { ...meta.author, url: 'https://example.invalid' } }))
  assert.throws(() => run(), /不属于/)
  fs.writeFileSync(file, JSON.stringify({ ...meta, author: 'poi_gpt' }))
  const upgraded = run()
  assert.equal(upgraded.status, 'updated')
  assert.equal(run('restore', upgraded.backup).status, 'restored')
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).author, 'poi_gpt')
})

test('deployment rejects unsupported commands, foreign packages, extra contents and regular plugin conflicts', t => {
  const { run, poi, target } = fixture(t)
  assert.throws(() => deploy({ appData: '.' }), /绝对目录/)
  assert.throws(() => run('force'), /无效/)
  assert.throws(() => run('restore', '../../unrelated'), /无效/)
  run()
  const conflict = path.join(poi, 'plugins/node_modules/poi-plugin-gpt')
  fs.mkdirSync(conflict, { recursive: true })
  assert.throws(() => run(), /同名/)
  fs.rmdirSync(conflict)
  fs.writeFileSync(path.join(target, 'other.txt'), 'private')
  assert.throws(() => run('remove'), /未知内容/)
  assert.equal(fs.readFileSync(path.join(target, 'other.txt'), 'utf8'), 'private')
  fs.unlinkSync(path.join(target, 'other.txt'))
  fs.writeFileSync(path.join(target, 'package.json'), JSON.stringify({ name: 'poi-plugin-gpt', author: 'someone' }))
  assert.throws(() => run(), /不属于/)
  assert.throws(() => run('remove'), /不属于/)
})

test('deployment refuses a directory junction or hard-linked runtime file', t => {
  const { run, poi, source, target } = fixture(t)
  const link = path.join(poi, 'plugins-extra')
  const lstat = fs.lstatSync
  // Restricted Windows containers can deny link creation even inside TEMP.
  // In that environment simulate only the stat fields returned for the link.
  try {
    fs.symlinkSync(source, link, process.platform === 'win32' ? 'junction' : 'dir')
  } catch (err) {
    if (err.code !== 'EPERM') throw err
    t.mock.method(fs, 'lstatSync', (file, opts) => file === link
      ? { isDirectory: () => false, isSymbolicLink: () => true } : lstat(file, opts))
  }
  assert.throws(() => run(), /链接/)
  assert.equal(fs.existsSync(path.join(source, 'node_modules')), false)
  t.mock.restoreAll()
  if (lstat(link, { throwIfNoEntry: false })) fs.unlinkSync(link)
  run()
  const index = path.join(target, 'index.js')
  try {
    fs.linkSync(index, path.join(poi, 'unrelated.js'))
  } catch (err) {
    if (err.code !== 'EPERM') throw err
    t.mock.method(fs, 'lstatSync', (file, opts) => {
      const info = lstat(file, opts)
      if (file === index) info.nlink = 2
      return info
    })
  }
  assert.throws(() => run('remove'), /链接/)
  assert.ok(fs.existsSync(index))
})

test('failed final rename restores the previous package and cleans only staging files', t => {
  const { run, update, parent, target, version } = fixture(t)
  run()
  update()
  const rename = fs.renameSync
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (path.basename(from).startsWith('.poi-gpt-stage-')) throw Error('simulated failure')
    return rename(from, to)
  })
  assert.throws(() => run(), /simulated failure/)
  assert.equal(version(target), 'exports.version = 1')
  assert.deepEqual(fs.readdirSync(parent), ['poi-plugin-gpt'])
})
