'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { randomBytes } = require('node:crypto')
const { Script } = require('node:vm')
const { wrap } = require('node:module')

const name = 'poi-plugin-gpt'
const backupPattern = /^\d{8}T\d{6}Z-[0-9a-f]{12}$/
const stat = file => fs.lstatSync(file, { throwIfNoEntry: false })
const fail = message => { throw Error(message) }

// Validate each existing component, including Windows junctions and broken
// links. Create missing directories only below the known poi profile.
function folder(dir, mode = 'required') {
  if (!dir || !path.isAbsolute(dir) || /^\\\\/.test(dir)) fail('需要本机绝对目录。')
  const root = path.parse(dir).root
  if (root === dir || dir !== path.resolve(dir)) fail('不接受根目录或含相对路径的目录。')
  let current = root
  for (const part of dir.slice(root.length).split(path.sep)) {
    current = path.join(current, part)
    let info = stat(current)
    if (!info) {
      if (mode === 'optional') return false
      if (mode !== 'create') fail('找不到所需目录，请确认 poi 已完成初始化。')
      fs.mkdirSync(current)
      info = stat(current)
    }
    if (!info?.isDirectory() || info.isSymbolicLink() || path.relative(current, fs.realpathSync.native(current))) {
      fail('路径包含链接、目录联接或非目录项，已停止。')
    }
  }
  return true
}

function inspect(dir, workspace = false) {
  folder(dir)
  for (const sub of ['src', 'lib']) folder(path.join(dir, sub))
  const inSrc = fs.readdirSync(path.join(dir, 'src'))
  const js = inSrc.filter(file => /^[A-Za-z0-9_-]+\.js$/.test(file))
  if (!js.length) fail('找不到插件源码。')
  if (!workspace && (inSrc.length !== js.length || fs.readdirSync(dir).length !== 4 ||
      fs.readdirSync(path.join(dir, 'lib')).length !== 1)) {
    fail('插件目录包含未知内容，拒绝覆盖或移动。')
  }
  const files = new Map()
  for (const file of ['package.json', 'index.js', 'lib/panel.js', ...js.map(x => 'src/' + x)]) {
    const full = path.join(dir, file)
    const entry = stat(full)
    if (!entry?.isFile() || entry.isSymbolicLink() || entry.nlink !== 1 || entry.size > 8 * 1024 * 1024) {
      fail('插件文件缺失、含链接或大小异常，请先检查构建输出。')
    }
    const bytes = fs.readFileSync(full)
    if (file.endsWith('.js')) new Script(wrap(bytes.toString('utf8')), { filename: file })
    files.set(file, bytes)
  }
  const pkg = JSON.parse(files.get('package.json').toString('utf8'))
  const entry = files.get('index.js').toString('utf8')
  // Early builds used a string author. Accept them for upgrades and restores.
  const ours = pkg?.author === 'poi_gpt' || (pkg?.author?.name === 'Hibiki18' &&
    pkg.author.url === 'https://github.com/Hibiki18/poi_gpt')
  if (pkg?.name !== name || !ours || pkg.main !== 'index.js' ||
      pkg.poiPlugin?.name !== 'poi GPT' || !['reactClass', 'pluginDidLoad', 'pluginWillUnload']
        .every(key => entry.includes('exports.' + key))) {
    fail('同名目录不属于本项目，拒绝操作。')
  }
  return files
}

function equal(left, right) {
  return left.size === right.size && [...left].every(([file, bytes]) => right.get(file)?.equals(bytes))
}

function reserveBackup(base) {
  folder(base, 'create')
  const stamp = new Date().toISOString().slice(0, 19).replace(/[-:]/g, '') + 'Z'
  const id = stamp + '-' + randomBytes(6).toString('hex')
  if (stat(path.join(base, id))) fail('备份编号冲突。')
  return id
}

// Only this module's temporary files may be deleted. Existing installations
// and archived releases are always preserved, including on --remove.
function cleanup(stage, parent, files) {
  if (!stat(stage)) return
  folder(stage)
  if (path.dirname(stage) !== parent || !path.basename(stage).startsWith('.poi-gpt-stage-')) fail('临时目录路径异常。')
  for (const part of ['src', 'lib']) folder(path.join(stage, part), 'optional')
  for (const file of files.keys()) {
    const dest = path.join(stage, file)
    if (stat(dest)?.isFile()) fs.unlinkSync(dest)
  }
  for (const sub of ['src', 'lib']) {
    const dir = path.join(stage, sub)
    if (stat(dir)) fs.rmdirSync(dir)
  }
  fs.rmdirSync(stage)
}

function deploy({ appData, source = path.resolve(__dirname, '..'), action = 'deploy', backup } = {}) {
  if (!['deploy', 'restore', 'remove'].includes(action) ||
      (action === 'restore' && (typeof backup !== 'string' || !backupPattern.test(backup)))) {
    fail('无效的部署操作或备份编号。')
  }
  folder(appData)
  const poi = path.join(appData, 'poi')
  folder(poi)
  const standard = path.join(poi, 'plugins', 'node_modules')
  const parent = path.join(poi, 'plugins-extra', 'node_modules')
  const target = path.join(parent, name)
  const backups = path.join(poi, name, 'deploy-backups')
  if (folder(standard, 'optional') && fs.readdirSync(standard).some(key => key.toLowerCase() === name)) {
    fail('常规插件目录已存在同名插件，拒绝冲突。')
  }
  const existing = folder(parent, 'optional')
  if (existing && fs.readdirSync(parent).some(key => key.toLowerCase() === name && key !== name)) {
    fail('扩展目录中存在名称大小写冲突。')
  }
  if (action === 'remove' && !stat(target)) return { status: 'absent' }
  const files = action === 'remove' ? null : action === 'restore'
    ? inspect(path.join(backups, backup)) : inspect(source, true)
  if (!existing) folder(parent, 'create')
  const lock = path.join(parent, '.poi-gpt-deploy-lock')
  if (stat(lock)) fail('另一次部署尚未完成，请检查部署锁。')
  fs.mkdirSync(lock)
  try {
    const installed = stat(target) && inspect(target)
    if (files && installed && equal(files, installed)) return { status: 'unchanged' }
    const saved = installed ? reserveBackup(backups) : undefined
    if (action === 'remove') {
      fs.renameSync(target, path.join(backups, saved))
      return { status: 'removed', backup: saved }
    }
    const stage = fs.mkdtempSync(path.join(parent, '.poi-gpt-stage-'))
    try {
      for (const sub of ['src', 'lib']) fs.mkdirSync(path.join(stage, sub))
      for (const [file, bytes] of files) fs.writeFileSync(path.join(stage, file), bytes, { flag: 'wx' })
      if (!equal(files, inspect(stage))) fail('临时副本校验失败。')
      if (installed) {
        if (!equal(installed, inspect(target))) fail('部署过程中已安装文件发生变化。')
        fs.renameSync(target, path.join(backups, saved))
      }
      try {
        if (stat(target)) fail('目标位置被占用。')
        fs.renameSync(stage, target)
      } catch (error) {
        if (saved && !stat(target)) fs.renameSync(path.join(backups, saved), target)
        throw error
      }
      return { status: action === 'restore' ? 'restored' : installed ? 'updated' : 'installed', backup: saved }
    } finally {
      cleanup(stage, parent, files)
    }
  } finally {
    fs.rmdirSync(lock)
  }
}

if (require.main === module) {
  try {
    const args = process.argv.slice(2)
    const action = !args.length ? 'deploy' : args.length === 1 && args[0] === '--remove' ? 'remove' :
      args.length === 2 && args[0] === '--restore' ? 'restore' : 'invalid'
    const { status, backup } = deploy({ appData: process.env.APPDATA, action, backup: args[1] })
    const message = { installed: '已安装', updated: '已更新', restored: '已恢复', removed: '已移至备份目录',
      unchanged: '已是相同版本，无需更改', absent: '未安装' }
    console.log('poi GPT ' + message[status] + '。重新启动 poi 后生效。')
    if (backup) console.log('恢复原版本请运行 node tools/deploy.cjs --restore ' + backup)
  } catch (error) {
    console.error(error.code || error instanceof SyntaxError ? '部署失败，请检查文件格式、占用和目录权限。' : error.message)
    process.exitCode = 1
  }
}

module.exports = { deploy }
