'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomBytes, randomUUID, createCipheriv, createDecipheriv } = require('node:crypto')

const version = 1
const maxPlain = 8 * 1024 * 1024
const maxFile = 12 * 1024 * 1024
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
class HistoryError extends Error {}
function check(ok, message = '历史记录格式无效，已保留原文件。') {
  if (!ok) throw new HistoryError(message)
}

// The plugin displays these exceptions. Filesystem, JSON and IPC errors can
// include account data, local paths or snippets of the conversation.
function protect(fn) {
  return (...args) => {
    try { return fn(...args) }
    catch (err) {
      if (err instanceof HistoryError) throw err
      throw new HistoryError('无法读写历史记录，请检查目录权限、磁盘空间和本机加密服务。')
    }
  }
}

function accountKey(account, namespace) {
  check(typeof account === 'string' && account.length > 0 && account.length <= 128 && account.trim() === account,
    '尚未确认当前提督，无法访问历史记录。')
  return digest('poi-gpt/' + namespace + '/v1/' + account)
}

function validString(value, max) {
  return typeof value === 'string' && value.length <= max
}

// Project both directions. Keep no authorization, tool results, raw
// notifications, CLI thread IDs or hidden prompts in persistent history.
function project(records) {
  check(Array.isArray(records) && records.length <= 50, '每位提督最多保留 50 个会话。')
  const ids = new Set()
  let bytes = 0
  return records.map(record => {
    const { id, title, createdAt, updatedAt, model, effort, messages } = record ?? {}
    check(typeof id === 'string' && uuid.test(id) && !ids.has(id))
    ids.add(id)
    check(validString(title, 256) && validString(model, 160) && validString(effort, 24))
    check(Number.isSafeInteger(createdAt) && createdAt >= 0 &&
      Number.isSafeInteger(updatedAt) && updatedAt >= createdAt && updatedAt <= 8640000000000000)
    check(Array.isArray(messages) && messages.length > 0 && messages.length <= 100)
    const clean = messages.map(message => {
      const { role, text, interrupted } = message ?? {}
      check((role === 'user' || role === 'assistant') && (interrupted === undefined || typeof interrupted === 'boolean'))
      check(validString(text, role === 'user' ? 12000 : 120000), '消息过长，未保存本次更改。')
      bytes += Buffer.byteLength(text)
      check(bytes <= maxPlain, '当前提督的会话历史已超过 8 MiB，请删除部分历史后重试。')
      return interrupted === undefined ? { role, text } : { role, text, interrupted }
    })
    return { id, title, createdAt, updatedAt, model, effort, messages: clean }
  })
}

function stat(file) {
  try { return fs.lstatSync(file) }
  catch (err) { if (err.code !== 'ENOENT') throw err }
}

function folder(dir, create) {
  check(typeof dir === 'string' && path.isAbsolute(dir) && !/^\\\\/.test(dir) &&
    path.resolve(dir) === dir && path.parse(dir).root !== dir, '历史目录路径无效。')
  let current = path.parse(dir).root
  for (const part of dir.slice(current.length).split(path.sep)) {
    current = path.join(current, part)
    let info = stat(current)
    if (!info && !create) return false
    if (!info) {
      fs.mkdirSync(current, { mode: 0o700 })
      info = stat(current)
    }
    check(info?.isDirectory() && !info.isSymbolicLink() && !path.relative(current, fs.realpathSync.native(current)),
      '历史目录含链接或无效路径，已停止访问。')
  }
  return true
}

function read(file, limit) {
  const info = stat(file)
  if (!info) return null
  check(info.isFile() && !info.isSymbolicLink() && info.nlink === 1, '历史文件含链接或类型无效。')
  const fd = fs.openSync(file, 'r')
  try {
    const actual = fs.fstatSync(fd)
    check(actual.ino === info.ino && actual.dev === info.dev && actual.nlink === 1 &&
      actual.isFile() && actual.size > 0 && actual.size <= limit)
    const data = fs.readFileSync(fd)
    check(data.length === actual.size)
    return data
  } finally { fs.closeSync(fd) }
}

function replace(file, data, previous, limit) {
  const tmp = path.join(path.dirname(file), '.' + randomUUID() + '.tmp')
  let staged = false
  try {
    if (data) {
      check(data.length <= limit)
      const fd = fs.openSync(tmp, 'wx', 0o600)
      staged = true
      try {
        fs.writeFileSync(fd, data)
        fs.fsyncSync(fd)
      } finally { fs.closeSync(fd) }
    }
    const current = read(file, limit)
    check(current ? current.equals(previous ?? Buffer.alloc(0)) : !previous, '历史记录已被其他窗口更新，请重新加载后重试。')
    if (data) {
      fs.renameSync(tmp, file)
      staged = false
    } else if (current) fs.unlinkSync(file)
  } finally {
    if (staged) {
      try { fs.unlinkSync(tmp) } catch { /* Only the encrypted staging file may remain. */ }
    }
  }
}

function base64(value, max) {
  check(validString(value, max) && value.length > 0)
  const bytes = Buffer.from(value, 'base64')
  check(bytes.toString('base64') === value)
  return bytes
}

function createArchive(directory, safeStorage, namespace, project) {
  check(['history', 'voyage'].includes(namespace))
  const dir = path.join(directory, namespace)
  const prefs = path.join(dir, 'preferences.json')
  const file = owner => path.join(dir, owner + '.json')
  let last
  function forget() {
    last?.key?.fill(0)
    last = undefined
  }

  // poi 12 exposes Electron safeStorage via @electron/remote. Only a random
  // per-account key crosses synchronous IPC, never a complete conversation.
  function storage() {
    try {
      const service = safeStorage ?? require('@electron/remote').safeStorage
      if (service?.isEncryptionAvailable() && typeof service.encryptString === 'function' &&
          typeof service.decryptString === 'function') return service
    } catch { /* Do not fall back to plain text. */ }
    throw new HistoryError('系统安全存储不可用，无法开启或解密本地记录。')
  }
  function preference() {
    const data = folder(dir, false) && read(prefs, 1024)
    if (!data) return { enabled: false, data: null }
    const saved = JSON.parse(data.toString('utf8'))
    check(saved?.version === version && typeof saved.enabled === 'boolean', '历史偏好文件格式无效。')
    return { enabled: saved.enabled, data }
  }
  function setEnabled(enabled) {
    check(typeof enabled === 'boolean')
    const before = preference()
    if (enabled) storage()
    if (enabled === before.enabled) return
    folder(dir, true)
    replace(prefs, Buffer.from(JSON.stringify({ version, enabled })), before.data, 1024)
  }

  function load(account, deleting = false) {
    const owner = accountKey(account, namespace)
    const data = folder(dir, false) && read(file(owner), maxFile)
    if (deleting && owner === last?.owner) {
      check((data ? digest(data) : null) === last.stamp, '历史记录已被其他窗口更新，未删除。请重新加载后重试。')
    }
    forget()
    if (!data) {
      last = { owner, stamp: null }
      return []
    }
    const envelope = JSON.parse(data.toString('utf8'))
    check(envelope?.version === version)
    const { wrapped } = envelope
    const encrypted = base64(wrapped, 65536)
    const nonce = base64(envelope.nonce, 16)
    const tag = base64(envelope.tag, 24)
    const body = base64(envelope.body, maxFile)
    check(nonce.length === 12 && tag.length === 16 && body.length <= maxPlain)
    const service = storage()
    try {
      const key = base64(service.decryptString(encrypted), 44)
      check(key.length === 32)
      const cipher = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 })
      cipher.setAAD(Buffer.from(owner))
      cipher.setAuthTag(tag)
      const plain = Buffer.concat([cipher.update(body), cipher.final()])
      const records = project(JSON.parse(plain.toString('utf8')))
      last = { owner, stamp: digest(data), key, wrapped }
      return records
    } catch { throw new HistoryError('历史记录无法解密或校验，已保留原文件。请使用原 Windows 用户和 poi 配置。') }
  }

  function write(account, records) {
    const owner = accountKey(account, namespace)
    const plain = Buffer.from(JSON.stringify(project(records)))
    check(plain.length <= maxPlain, '当前提督的会话历史已超过 8 MiB，请删除部分历史后重试。')
    const target = file(owner)
    const before = folder(dir, false) ? read(target, maxFile) : null
    // Do not overwrite unreadable archives or another renderer's edits.
    const cached = last?.owner === owner ? last : undefined
    check((before ? digest(before) : null) === (cached?.stamp ?? null),
      '历史记录未加载或已被其他窗口更新，未写入更改。')
    if (!records.length) {
      if (before) replace(target, null, before, maxFile)
      forget()
      return
    }
    const key = cached?.key ?? randomBytes(32)
    let wrapped = cached?.wrapped
    if (!wrapped) {
      const encrypted = storage().encryptString(key.toString('base64'))
      check(ArrayBuffer.isView(encrypted) && encrypted.byteLength > 0 && encrypted.byteLength <= 49152)
      wrapped = Buffer.from(encrypted.buffer, encrypted.byteOffset, encrypted.byteLength).toString('base64')
    }
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, nonce)
    cipher.setAAD(Buffer.from(owner))
    const body = Buffer.concat([cipher.update(plain), cipher.final()])
    const data = Buffer.from(JSON.stringify({ version, wrapped, nonce: nonce.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'), body: body.toString('base64') }))
    folder(dir, true)
    replace(target, data, before, maxFile)
    if (!cached) forget()
    last = { owner, stamp: digest(data), key, wrapped }
  }
  function save(account, records) {
    check(preference().enabled, '当前未开启本地保存。')
    write(account, records)
  }
  function remove(account, id) {
    check(typeof id === 'string' && uuid.test(id))
    const records = load(account, true)
    const remaining = records.filter(record => record.id !== id)
    if (remaining.length !== records.length) write(account, remaining)
  }
  function clear(account) {
    if (load(account, true).length) write(account, [])
  }
  return { enabled: protect(() => preference().enabled), setEnabled: protect(setEnabled),
    load: protect(load), save: protect(save), remove: protect(remove), clear: protect(clear), forget }
}

function createHistory(directory, safeStorage) {
  return createArchive(directory, safeStorage, 'history', project)
}
module.exports = { createHistory, createArchive }
