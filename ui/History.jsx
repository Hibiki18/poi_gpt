import React, { useId, useLayoutEffect, useRef, useState } from 'react'
import { Icon } from './Presentation'

const normalize = text => (text || '').normalize('NFKC').toLowerCase().trim()
const digits = n => String(n).padStart(2, '0')

function groupHistory(history, query) {
  const now = new Date()
  const since = days => new Date(now.getFullYear(), now.getMonth(), now.getDate() - days).getTime()
  const periods = [[since(0), '今天'], [since(1), '昨天'], [since(6), '过去 7 天'], [since(29), '过去 30 天']]
  const groups = new Map()
  for (const item of history) {
    if (query && !normalize(item.title).includes(query) && !normalize(item.summary).includes(query)) continue
    const date = new Date(item.updatedAt)
    const group = periods.find(([start]) => item.updatedAt >= start)?.[1] || '更早'
    const clock = digits(date.getHours()) + ':' + digits(date.getMinutes())
    const day = digits(date.getMonth() + 1) + '/' + digits(date.getDate())
    const time = item.updatedAt >= periods[1][0] ? clock :
      (date.getFullYear() === now.getFullYear() ? '' : date.getFullYear() + '/') + day
    if (!groups.has(group)) groups.set(group, [])
    groups.get(group).push({ ...item, time, timestamp: date.toLocaleString('zh-CN') })
  }
  return [...groups]
}

function ConfirmRemoval({ prompt, clearing, onCancel, onConfirm, disabled }) {
  const label = useId()
  const cancel = useRef(null)
  useLayoutEffect(() => {
    cancel.current.focus({ preventScroll: true })
    cancel.current.closest('.pg-hist-confirm').scrollIntoView?.({ block: 'nearest' })
  }, [])
  return <div className="pg-hist-confirm" role="group" aria-labelledby={label}>
    <p id={label}>{prompt}会话和草稿删除后无法恢复。</p>
    <div>
      <button type="button" className="pg-btn" onClick={onCancel} ref={cancel}>取消</button>
      <button type="button" className="pg-btn pg-hist-danger" disabled={disabled}
        onClick={onConfirm}>{clearing ? '确认清空' : '确认删除'}</button>
    </div>
  </div>
}

export function History({ state, onOpen, onNew, onSettings, onDelete, onClear }) {
  const { history, activeId, persistent, historyReady } = state
  const [search, setSearch] = useState('')
  const [pending, setPending] = useState(null)
  const input = useRef(null)
  const previous = useRef(null)
  const query = normalize(search)
  const groups = groupHistory(history, query)
  const busy = state.busy || state.applying || !!state.proposal
  const disabled = busy || !!pending
  const storage = !historyReady ? '仅本次 · 等待母港' : persistent ? '已开启本地保存' : '本地保存已关闭'

  // A port response can bring saved records into a temporary list while
  // "clear" is on screen. Never carry a confirmation into that new list.
  useLayoutEffect(() => {
    setPending(null)
  }, [historyReady, state.generation, history.length, busy])
  useLayoutEffect(() => {
    if (!pending && previous.current) {
      const origin = previous.current
      previous.current = null
      const target = origin.isConnected && !origin.disabled ? origin : input.current
      target?.focus({ preventScroll: true })
    }
  }, [pending])
  function ask(event, id = null) {
    previous.current = event.currentTarget
    setPending({ id })
  }
  function confirm(prompt) {
    const clearing = pending.id === null
    return <ConfirmRemoval prompt={prompt} clearing={clearing} disabled={busy}
      onCancel={() => setPending(null)} onConfirm={() => {
        if (clearing) onClear()
        else onDelete(pending.id)
        setPending(null)
      }} />
  }
  return <div className="pg-page pg-history" onKeyDown={e => {
    if (e.key === 'Escape' && pending) {
      e.stopPropagation()
      setPending(null)
    }
  }}>
    <div className="pg-hist-heading">
      <h3>历史会话</h3>
      <button type="button" className="pg-btn" disabled={disabled} onClick={() => onNew()}>
        <Icon name="compose" size={16} />新建会话</button>
    </div>
    <div className="pg-hist-search">
      <Icon name="search" size={17} />
      <input type="search" aria-label="搜索历史会话" placeholder="搜索标题或摘要" autoComplete="off"
        value={search} ref={input} disabled={disabled} onChange={e => setSearch(e.target.value)}
        onKeyDown={e => e.stopPropagation()} />
    </div>
    <div className="pg-hist-tools">
      <button type="button" aria-label="会话存储设置" title="会话存储设置" disabled={disabled}
        onClick={() => onSettings()}><Icon name="sliders" size={15} />{storage}</button>
      {history.length > 0 && !query && <button type="button" disabled={disabled} onClick={e => ask(e)}>清空历史</button>}
    </div>
    {pending?.id === null && confirm('清空' + (historyReady ? '当前提督的' : '本次的') + history.length + ' 个会话？')}
    {groups.length === 0 && <div className="pg-hist-empty" role="status">
      <Icon name={query ? 'search' : 'history'} size={30} />
      <b>{query ? '没有匹配的会话' : '还没有会话'}</b>
      <p className="pg-hint">{query ? '换个关键词试试。' : '发送第一条消息后，会话会出现在这里。'}</p>
    </div>}
    {groups.map(([group, items]) => <section key={group} aria-label={group}>
      <h4>{group}</h4>
      {items.map(item => <React.Fragment key={item.id}>
        <div className="pg-hist-row" data-active={item.id === activeId}>
          <button type="button" className="pg-hist-open" title={item.title}
            aria-label={'打开会话 ' + item.title} aria-current={item.id === activeId}
            onClick={() => onOpen(item.id)} disabled={disabled}>
            <span className="pg-hist-title"><b>{item.title}</b>{item.id === activeId && <small>当前</small>}</span>
            {item.summary && item.summary !== item.title && <span className="pg-hist-preview">{item.summary}</span>}
            <span className="pg-hist-meta"><time title={item.timestamp}>{item.time}</time> · {item.count} 条消息 · {item.saved ? '已保存' : item.partial ? '有临时消息' : '仅本次'}</span>
          </button>
          <button type="button" className="pg-icon" title="删除会话" aria-label={'删除会话 ' + item.title}
            disabled={disabled} onClick={e => ask(e, item.id)}><Icon name="trash" size={16} /></button>
        </div>
        {pending?.id === item.id && confirm('删除「' + item.title + '」？')}
      </React.Fragment>)}
    </section>)}
  </div>
}
