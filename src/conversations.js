'use strict'

const { randomUUID } = require('node:crypto')

const short = (text, limit) => Array.from(text.replace(/\s+/g, ' ').trim().slice(0, limit * 2)).slice(0, limit).join('')
const byDate = (a, b) => b.updatedAt - a.updatedAt

// Only complete text exchanges are eligible for a new ephemeral thread.
// In particular, never replay a stopped request, a permission card, raw
// game data, or a previous model's tool invocations.
function contextMessages(messages) {
  let remaining = 48000
  const result = []
  let reply
  for (let i = messages.length - 1; i >= 0 && result.length < 40; i--) {
    const m = messages[i]
    if (m.role === 'assistant') {
      reply = !m.interrupted && m.text.trim() ? m.text : undefined
    } else if (m.role === 'user') {
      if (!m.interrupted && m.text.trim() && reply) {
        const length = m.text.length + reply.length
        if (length > remaining && result.length) break
        const text = length > remaining ? reply.slice(0, remaining - m.text.length - 6) + '…[截断]' : reply
        result.unshift({ role: 'user', text: m.text }, { role: 'assistant', text })
        remaining -= length
      }
      reply = undefined
    }
  }
  return result
}

function createConversations(storage) {
  let persistent = false
  let historyError = ''
  let failedSave = ''
  let owner = ''
  let loaded = false
  let activeId = ''
  const drafts = new Map()
  // Never write all in-memory chats just because persistence was turned on.
  // Only update the chosen record and keep other saved snapshots unchanged.
  const records = new Map()
  const saved = new Map()
  try { persistent = storage.enabled() } catch (err) { historyError = err.message }

  function state() {
    const history = Array.from(records.values()).sort(byDate).map(record => ({
      id: record.id, title: record.title, createdAt: record.createdAt, updatedAt: record.updatedAt,
      summary: short(record.messages.at(-1).text, 110), count: record.messages.length,
      saved: saved.get(record.id) === record, partial: saved.has(record.id) && saved.get(record.id) !== record,
    }))
    const historyRetry = !loaded && owner ? '重新读取历史' :
      failedSave && failedSave === activeId && persistent ? '重试保存当前会话' : ''
    return { persistent, historyError, historyRetry, historyReady: !!owner, history, activeId }
  }

  function forget() {
    storage.forget()
    drafts.clear()
    records.clear()
    saved.clear()
    activeId = owner = ''
    loaded = false
    historyError = failedSave = ''
  }

  function bind(account) {
    if (!/^[1-9]\d{0,19}$/.test(account) || owner === account) return
    if (owner) forget()
    owner = account
    return load()
  }

  function load() {
    try {
      const rows = storage.load(owner)
      for (const item of rows) {
        saved.set(item.id, item)
        records.set(item.id, item)
      }
      loaded = true
      if (persistent && !activeId && !drafts.get('')) return rows.sort(byDate)[0]?.id
    } catch (err) { historyError = err.message }
  }

  function persist(record) {
    if (!record || !owner || !persistent || saved.get(record.id) === record) return
    failedSave = record.id
    if (!loaded) {
      historyError ||= '历史记录未加载，当前会话只在内存中。请重试读取。'
      return
    }
    try {
      const next = new Map(saved)
      next.set(record.id, record)
      if (next.size > 50) {
        historyError = '已保存 50 个会话。当前会话仅在内存中，请删除部分历史后重试保存。'
        return
      }
      storage.save(owner, Array.from(next.values()).sort(byDate))
      saved.set(record.id, record)
      historyError = failedSave = ''
    } catch (err) { historyError = err.message }
  }

  function capture(state, save = true) {
    const messages = state.messages.filter(m => m.role === 'user' || m.role === 'assistant')
    const first = messages.find(m => m.role === 'user')
    if (!first) return
    const original = records.get(activeId)
    const now = Math.max(Date.now(), ...Array.from(records.values(), r => r.updatedAt + 1))
    activeId ||= randomUUID()
    const record = {
      id: activeId, title: original?.title || short(first.text, 64), messages,
      model: state.selectedModel, effort: state.selectedEffort,
      createdAt: original?.createdAt ?? now, updatedAt: now,
    }
    records.set(activeId, record)
    if (save) persist(record)
    const temporary = Array.from(records.values()).filter(r => !saved.has(r.id) && r.id !== activeId).sort(byDate)
    for (const old of temporary.slice(saved.has(activeId) ? 50 : 49)) {
      records.delete(old.id)
      drafts.delete(old.id)
    }
  }

  function setPersistent(next) {
    try {
      storage.setEnabled(next)
      persistent = next
      if (!owner || loaded) historyError = failedSave = ''
      if (next) persist(records.get(activeId))
    } catch (err) { historyError = err.message }
  }

  function open(id) {
    if (id && !records.has(id)) return
    activeId = id
    return records.get(id)
  }
  function remove(id) {
    if (!records.has(id)) return false
    try {
      if (saved.has(id)) storage.remove(owner, id)
      saved.delete(id)
      records.delete(id)
      drafts.delete(id)
      if (activeId === id) activeId = ''
      if (loaded && (!failedSave || failedSave === id)) historyError = failedSave = ''
      return true
    } catch (err) { historyError = err.message; return false }
  }
  function clear() {
    try {
      if (saved.size) storage.clear(owner)
      saved.clear()
      // The unsent draft for a blank chat is not part of the list.
      for (const id of records.keys()) drafts.delete(id)
      records.clear()
      activeId = ''
      if (loaded) historyError = failedSave = ''
      return true
    } catch (err) { historyError = err.message; return false }
  }
  return {
    state, bind, capture, setPersistent, open, remove, clear, forget,
    has: id => records.has(id),
    retry() {
      if (owner && !loaded) {
        historyError = ''
        const latest = load()
        if (loaded && failedSave && failedSave === activeId) persist(records.get(activeId))
        return latest
      }
      if (failedSave === activeId) persist(records.get(activeId))
    },
    dismissError: () => { historyError = '' },
    draft: () => drafts.get(activeId) || '',
    setDraft: text => text ? drafts.set(activeId, text) : drafts.delete(activeId),
  }
}
module.exports = { createConversations, contextMessages }
