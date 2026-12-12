import React, { useState, useRef, useSyncExternalStore, useLayoutEffect, useEffect } from 'react'
import { Answer, ChatGPTIcon, Icon, IconButton } from './Presentation'
import { ModelPicker } from './ModelPicker'
import { Preview } from './Preview'
import { History } from './History'
import styles from './panel.css'
import pickerStyles from './picker.css'
import historyStyles from './history.css'

const suggestions = [
  ['clipboard', '哪些任务可以一起做？', '请根据已接任务和本地计数，按海域归类可同时推进的任务，标明日文原名和编号。'],
  ['anchor', '检查第一舰队的状态', '帮我检查第一舰队的舰娘、装备、补给和入渠需求，列出需要注意的地方。'],
  ['bell', '调整远征通知', '查看我的 poi 远征通知设置，帮我开启远征通知并提前 60 秒提醒。'],
]
const permissions = [
  ['game', '读取游戏和插件资料', '提督等级、资源、舰队、任务及已启用插件的资料'],
  ['wiki', '联网核对任务 Wiki', '新会话默认开启。按需下载舰娘百科或日文攻略 Wiki 的公开任务表，不向网站发送问题、任务编号或游戏资料。'],
  ['guides', '联网查询海域攻略', '新会话默认开启。按需读取日文攻略 Wiki 的分歧表。网站能看到海域号和连接 IP，不发送账号或编成。'],
  ['cache', '允许上次母港和跨账号缓存', '包括战斗详报等全局记录，可能包含其他提督的数据'],
  ['identity', '包含昵称和会员 ID', '仅限本次会话，且需已收到母港数据'],
  ['browser', '读取 poi 并建议修改', '插件列表、界面状态与部分设置。每次更改都需确认'],
]
const statuses = { ready: '已连接', connecting: '连接中', offline: '未连接' }
const valueLabel = value => value === true ? '开启' : value === false ? '关闭' : String(value)

function Options({ session, state, open, focusStorage }) {
  const [confirmLog, askClear] = useState(false)
  useLayoutEffect(() => { askClear(false) }, [state.generation, state.voyageCount])
  const busy = state.busy || state.applying || !!state.proposal
  const persistence = useRef(null)
  useLayoutEffect(() => {
    if (focusStorage) persistence.current?.scrollIntoView({ block: 'center' })
  }, [focusStorage])
  return <div className="pg-page">
    <h3>连接与权限</h3>
    <div className="pg-row">
      <div><b>本机 Codex {state.cli}</b><div className="pg-hint">{state.selectedModel || state.model || '自动查找本机 CLI'} · poi {state.version}</div></div>
      <button className="pg-btn" disabled={state.busy || state.applying || !!state.proposal || state.status === 'connecting'}
        onClick={state.status === 'offline' ? session.connect : session.reset}>
        {state.status === 'offline' ? '测试连接' : state.status === 'connecting' ? '连接中' : '断开连接'}
      </button>
    </div>
    <p className="pg-hint">打开插件和新建对话时会自动测试连接。只有发送消息后，模型服务才会收到问题和按需查询的资料。请勿输入登录凭据。</p>
    <h4>模型和思考强度</h4>
    <div className="pg-row pg-model-row">
      <ModelPicker session={session} state={state} />
      <IconButton name="reload" label="刷新模型列表" onClick={session.refreshModels}
        disabled={state.status !== 'ready' || state.loadingModels || state.busy} />
    </div>
    <p className="pg-hint">{state.loadingModels ? '正在读取本机 Codex 的模型列表…' :
      state.modelHint || '切换后从下一条消息生效。每个模型单独记住思考强度。'}</p>
    <h4>会话与历史</h4>
    <button type="button" ref={persistence} className="pg-perm" role="switch" aria-label="会话持久化" aria-checked={state.persistent}
      disabled={state.busy || state.applying || !!state.proposal} onClick={() => session.setPersistent(!state.persistent)}>
      <span><b>会话持久化</b><span className="pg-hint">开启后按提督加密保存当前及后续对话，重启后恢复最近更新的会话。关闭后新增内容只留在内存中，已保存的记录仍可查看和删除。</span></span>
      <span className="pg-track" aria-hidden="true"><span /></span>
    </button>
    <div className="pg-row">
      <span className="pg-hint">{state.historyReady ? '每位提督最多保存 50 个会话，每个保留最近 100 条消息。' : '等待母港确认提督，暂时只保留在内存中。'}</span>
      <button className="pg-btn" type="button" onClick={() => open('history')}><Icon name="history" size={16}/>管理历史会话</button>
    </div>
    <h4>游戏记录</h4>
    <button type="button" className="pg-perm" role="switch" aria-label="保存航海日志" aria-checked={state.saveVoyage}
      disabled={busy} onClick={() => session.setVoyage(!state.saveVoyage)}>
      <span><b>保存航海日志</b><span className="pg-hint">记录战果、远征、资源、开发、建造和解体等。开启后按提督加密保存已有及后续记录，每类最近 300 条。关闭后只在内存中新增，旧记录保留。</span></span>
      <span className="pg-track" aria-hidden="true"><span /></span>
    </button>
    {state.voyageError && <p className="pg-hint" role="alert">{state.voyageError}</p>}
    <div className="pg-row">
      <span className="pg-hint">{confirmLog ? '确定清空当前提督的内置日志？此操作无法撤销。' :
        state.voyageReady ? '内置日志 · ' + state.voyageCount + ' 条' : '等待母港确认提督或加载日志。'}</span>
      {confirmLog && <button className="pg-btn" onClick={() => askClear(false)}>取消</button>}
      <button className="pg-btn" disabled={busy || !state.voyageReady || !state.voyageCount}
        onClick={() => { if (confirmLog) session.clearVoyage(); askClear(!confirmLog) }}>{confirmLog ? '确认清空日志' : '清空内置日志'}</button>
    </div>
    <h4>本次会话权限</h4>
    <p className="pg-hint">更改权限会新建对话并重新连接。恢复历史会话时，昵称、会员 ID 和跨账号缓存的读取权限默认关闭。</p>
    {permissions.map(([key, title, hint]) => <button type="button" className="pg-perm" key={key}
      role="switch" aria-label={title} aria-checked={state.access[key]}
      disabled={state.busy || state.applying || !!state.proposal || (['identity', 'cache', 'wiki', 'guides'].includes(key) && !state.access.game)}
      onClick={() => session.changeAccess(key, !state.access[key])}>
      <span><b>{title}</b><span className="pg-hint">{hint}</span></span>
      <span className="pg-track" aria-hidden="true"><span /></span>
    </button>)}
    <h4>设置备份</h4>
    <button className="pg-btn" disabled={state.busy || state.applying} onClick={session.previewUndo}>
      <Icon name="undo" size={16} />撤销上次设置修改
    </button>
    <p className="pg-hint">可预览并恢复最近一次通过本插件调整的设置。游戏资料只读。</p>
  </div>
}

function Approval({ session, state }) {
  const { kind, changes } = state.proposal
  return <div className="pg-confirm" role="region" aria-label="确认修改">
    <b>{kind === 'panel' ? '切换 poi 标签页' : kind === 'undo' ? '撤销上次修改' : '确认修改 poi 设置'}</b>
    <div className="pg-hint">90 秒内有效{kind === 'panel' ? '，仅切换浏览器视图' : '，写入前会先备份'}</div>
    <div className="pg-changes">
      {changes.map(c => <div key={c.key}>
        <span>{c.label}</span><span>{valueLabel(c.before)} → <strong>{valueLabel(c.after)}</strong></span>
      </div>)}
    </div>
    <div className="pg-row">
      <button className="pg-btn" onClick={() => session.decide(false)}>拒绝</button>
      <button className="pg-btn pg-primary" onClick={() => session.decide(true)}>确认{kind === 'undo' ? '撤销' : '应用'}</button>
    </div>
  </div>
}

function Copy({ text, label = '复制回复' }) {
  const [status, setStatus] = useState('')
  useEffect(() => {
    if (status) {
      const timer = setTimeout(() => setStatus(''), 1800)
      return () => clearTimeout(timer)
    }
  }, [status])
  return <button className="pg-icon" aria-label={label} title={label} onClick={async event => {
    try { await event.currentTarget.ownerDocument.defaultView.navigator.clipboard.writeText(text); setStatus('已复制') }
    catch { setStatus('请手动复制') }
  }}>{status || <Icon name="copy" size={15} />}</button>
}

function Elapsed({ startedAt, endedAt }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (endedAt) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [endedAt])
  const seconds = Math.max(0, Math.floor(((endedAt || now) - startedAt) / 1000))
  return <span className="pg-time">{seconds >= 60 ? Math.floor(seconds / 60) + ' 分 ' : ''}
    {!seconds && endedAt ? '不到 1' : seconds % 60} 秒</span>
}

const Progress = React.memo(function Progress({ progress }) {
  const { phase, startedAt, endedAt, steps } = progress
  const [expanded, toggle] = useState(null)
  const issues = steps.filter(s => s.status === 'error' || s.status === 'notice').length
  const open = expanded ?? (!endedAt || issues > 0)
  const title = !endedAt ? phase + '…' :
    phase === '已完成' && steps.length ? '查询记录 · ' + steps.length + ' 项' : phase
  const header = <>
    {!endedAt && <span className="pg-dot" aria-hidden="true" />}
    <span className="pg-phase" key={phase} role="status">{title}</span>
    {!!issues && <span className="pg-issues">{issues} 项需留意</span>}
    <Elapsed startedAt={startedAt} endedAt={endedAt} />
  </>
  return <div className="pg-work" data-working={!endedAt}>
    {steps.length ? <button className="pg-progress-head" type="button"
      aria-label={title + (issues ? '，' + issues + ' 项需留意' : '')}
      aria-expanded={open} onClick={() => toggle(!open)}>{header}<Icon name="right" size={14}/></button> :
      <div className="pg-progress-head">{header}</div>}
    {open && !!steps.length && <div className="pg-trace" aria-label="查询明细">
      {steps.map(step => <div key={step.id} className="pg-step" data-state={step.status}>
        <span className="pg-trace-mark">{step.status === 'running' ? <span className="pg-dot" /> :
          <Icon name={step.status === 'ok' ? 'check' : 'info'} size={14} />}</span>
        <span><b>{step.name}</b>{step.detail && <span className="pg-detail">{step.detail}</span>}</span>
        {step.url && <Copy label="复制 Wiki 来源链接" text={step.url} />}
      </div>)}
    </div>}
  </div>
})

function Conversation({ state, fill, visible }) {
  const scroller = useRef(null)
  const follow = useRef(true)
  useLayoutEffect(() => {
    const box = scroller.current
    if (visible && box && (follow.current || state.messages.at(-1)?.role === 'user')) box.scrollTop = box.scrollHeight
  }, [state.messages, state.busy, visible])

  if (!state.messages.length) return <div className="pg-start">
    <div>
      <h3>有什么可以帮忙的？</h3>
      <div className="pg-choices">
        {suggestions.map(([icon, title, prompt]) =>
          <button key={title} onClick={() => fill(prompt)}><Icon name={icon} size={17} /><span>{title}</span></button>)}
      </div>
    </div>
  </div>
  return <div className="pg-chat" ref={scroller} role="log" aria-label="对话记录" onScroll={e => {
    const el = e.currentTarget
    follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 55
  }}>
    {state.messages.map(({ role, text, progress, interrupted }, i) => <React.Fragment key={i}>
      <div className={'pg-message pg-' + role}>
        {role === 'assistant' ? <><div className="pg-byline"><ChatGPTIcon size={16}/>Codex<Copy text={text} /></div><Answer text={text}/></> : text}
      </div>
      {progress && <Progress progress={progress} />}
      {interrupted && role === 'user' && !progress && <div className="pg-notice">这次回复已中断</div>}
    </React.Fragment>)}
    {state.restored && !state.busy && <div className="pg-notice">继续发送时，Codex 会收到近期的完整问答。</div>}
  </div>
}

function Chat({ session, state, open, visible }) {
  const draft = useRef(null)
  const [text, setValue] = useState(() => session.getDraft())
  function setText(value) {
    setValue(value)
    session.setDraft(value)
  }
  const disabled = state.busy || state.applying || !!state.proposal
  function submit() {
    if (!text.trim() || disabled) return
    setText('')
    void session.send(text)
  }
  useLayoutEffect(() => {
    const field = draft.current
    if (visible && field) {
      field.style.height = 'auto'
      field.style.height = Math.min(field.scrollHeight, 112) + 'px'
    }
  }, [text, state.proposal, visible])
  const scope = [state.access.game && '游戏与插件', state.access.identity && '昵称与 ID', state.access.browser && 'poi 信息'].filter(Boolean)
  const port = state.fresh ? '母港已更新' : state.hasCache ? '上次缓存' : '等待母港'
  const level = Number.isFinite(state.level) ? ' · Lv. ' + state.level : ''
  return <>
    <Conversation state={state} visible={visible} fill={prompt => { setText(prompt); draft.current?.focus() }} />
    {!state.proposal && !state.applying && <div className="pg-composer">
      <div className="pg-input">
        <textarea aria-label="消息" rows={1} placeholder="询问任何问题" ref={draft} value={text} maxLength={12000}
          onChange={e => setText(e.target.value)} onKeyDown={e => {
            e.stopPropagation()
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
              e.preventDefault()
              submit()
            }
          }} />
        <div className="pg-row">
          <button className="pg-source" type="button" onClick={() => open('preview')} aria-label={port + level}
            title={port + level + ' · 查看本地资料'}>
            <Icon name="data" size={17} />
            <span>{port}<span>{level}</span></span>
          </button>
          {state.status === 'ready' && <ModelPicker session={session} state={state} compact />}
          {state.busy ? <IconButton name="stop" label="停止回复" className="pg-send" onClick={session.stop} /> :
            <IconButton name="send" label="发送" className="pg-send" disabled={!text.trim()} onClick={submit} />}
        </div>
      </div>
      <button className="pg-disclosure" onClick={() => open('options')}><Icon name="lock" size={12} />
        {scope.length ? '发送后模型可按需读取' + scope.join('、') : '仅发送对话内容'} · 权限</button>
    </div>}
  </>
}

export function Panel({ session }) {
  const state = useSyncExternalStore(session.subscribe, session.snapshot)
  const root = useRef(null)
  useLayoutEffect(() => {
    session.windowMode.mount(root.current.ownerDocument.defaultView.isWindowMode === true)
  }, [session])
  useEffect(() => {
    const el = root.current
    const doc = el.ownerDocument
    const Observer = doc.defaultView.IntersectionObserver
    let inView = !Observer
    const sync = () => session.setVisible(inView && !doc.hidden)
    const observer = Observer && new Observer(([entry]) => {
      inView = entry.isIntersecting && entry.intersectionRatio >= 0.01
      sync()
    }, { threshold: 0.01 })
    observer?.observe(el)
    doc.addEventListener('visibilitychange', sync)
    sync()
    return () => {
      observer?.disconnect()
      doc.removeEventListener('visibilitychange', sync)
      session.setVisible(false)
    }
  }, [session])
  const page = state.page
  const open = session.openPage
  const busy = state.busy || state.applying || !!state.proposal
  function newChat() {
    if (busy) return
    session.newChat()
    open('chat')
  }
  return <section className="poi-gpt" aria-label="poi GPT" ref={root} data-window={state.detached} data-pin={state.floatingPin}>
    <style>{styles}{pickerStyles}{historyStyles}</style>
    <header className="pg-header">
      {page === 'chat' ? <ChatGPTIcon /> : <IconButton name="back" label="返回对话" onClick={() => open('chat')} />}
      <b>poi GPT</b>
      <button onClick={() => open('options')} aria-label={statuses[state.status]} title={state.selectedModel || state.model || '连接与权限'} className={'pg-status pg-' + state.status}>{statuses[state.status]}</button>
      <div className="pg-actions">
        <IconButton name="history" label="历史会话" aria-pressed={page === 'history'} onClick={() => open(page === 'history' ? 'chat' : 'history')} />
        <IconButton name="data" label="插件资料" onClick={() => open(page === 'plugins' ? 'chat' : 'plugins')} />
        <IconButton name="compose" label="新对话" disabled={busy} onClick={newChat} />
        <IconButton name="sliders" label="连接与权限" onClick={() => open(['options', 'storage'].includes(page) ? 'chat' : 'options')} />
        <IconButton name={state.detached ? 'dock' : 'detach'} label={state.detached ? '收回到标签页' : '拆出独立窗口'}
          disabled={state.switchingWindow} onClick={session.windowMode.toggle} />
      </div>
    </header>
    {state.windowError && <div className="pg-error" role="alert"><span>{state.windowError}</span>
      <IconButton name="close" label="关闭窗口提示" onClick={session.clearWindowError} /></div>}
    {state.error && <div className="pg-error" role="alert"><span>{state.error}</span><IconButton name="close" label="关闭提示" onClick={session.clearError} /></div>}
    {state.historyError && <div className="pg-error" role="alert"><span>{state.historyError}</span>
      {state.historyRetry && <IconButton name="reload" label={state.historyRetry} disabled={busy} onClick={session.retryHistory} />}
      <IconButton name="close" label="关闭历史提示" onClick={session.clearHistoryError} />
    </div>}
    <div className="pg-thread" hidden={page !== 'chat'}>
      <Chat key={state.generation} session={session} state={state} open={open} visible={page === 'chat'} />
    </div>
    {page === 'history' && <History key={state.generation} state={state} onNew={newChat}
      onSettings={() => open('storage')} onDelete={session.deleteHistory} onClear={session.clearHistory}
      onOpen={id => { if (session.openHistory(id)) open('chat') }} />}
    {['options', 'storage'].includes(page) && <Options session={session} state={state} open={open} focusStorage={page === 'storage'}/>}
    {['preview', 'plugins'].includes(page) && <Preview key={state.generation + page} plugins={page === 'plugins'} session={session} state={state}/>}
    {state.proposal && <Approval session={session} state={state} />}
    {state.applying && <div role="status" className="pg-wait">正在应用更改…</div>}
  </section>
}
