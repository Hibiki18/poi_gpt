import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { selection } from '../src/models'
import { ChatGPTIcon, Icon } from './Presentation'

const levels = new Map([
  ['none', '即时'], ['minimal', '极低'], ['low', '低'], ['medium', '中'],
  ['high', '高'], ['xhigh', '特高'], ['max', 'Max'], ['ultra', 'Ultra'], ['persistent', '持续'],
])
const label = value => levels.get(value) || value || '默认'
const modelName = name => name?.replace(/^gpt-(\d+(?:\.\d+)?)-([a-z]+)$/i,
  (_, version, family) => 'GPT-' + version + ' ' + family[0].toUpperCase() + family.slice(1))
  .replace(/^gpt-/i, 'GPT-') || 'Codex 默认模型'

function EffortSlider({ model, select }) {
  const { effort, efforts, fallback } = model
  const last = efforts.length - 1
  const index = efforts.indexOf(effort)
  const rail = useRef(null)
  function choose(next) {
    const level = efforts[Math.max(0, Math.min(last, next))]
    if (level && level !== effort) select(level)
  }
  function point(e) {
    const box = rail.current.getBoundingClientRect()
    if (box.width) choose(Math.round((e.clientX - box.left) * last / box.width))
  }
  function keyboard(e) {
    const steps = { Home: 0, End: last, ArrowUp: index + 1, ArrowRight: index + 1,
      ArrowDown: index - 1, ArrowLeft: index - 1, PageUp: index + 2, PageDown: index - 2 }
    if (!Object.hasOwn(steps, e.key)) return
    e.preventDefault()
    choose(steps[e.key])
  }
  return <div className="pg-level">
    <div className="pg-level-title">思考强度<strong key={effort}>{label(effort)}</strong></div>
    {last > 0 ? <>
      <div role="slider" tabIndex={0} aria-label="思考强度" className="pg-slider"
        aria-valuemin={index < 0 ? 0 : 1} aria-valuemax={last + 1} aria-valuenow={index + 1}
        aria-valuetext={label(effort)} onKeyDown={keyboard}
        onPointerDown={e => {
          if (e.button !== 0 || !e.isPrimary) return
          e.currentTarget.focus({ preventScroll: true })
          e.currentTarget.setPointerCapture(e.pointerId)
          point(e)
        }}
        onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) point(e) }}>
        <div className="pg-rail" ref={rail} style={{ '--position': Math.max(0, index) * 100 / last + '%' }}>
          <div className="pg-progress" />
          {efforts.map((value, i) => <span className="pg-tick" key={value} title={value}
            data-active={i === index} data-filled={i < index} style={{ left: i * 100 / last + '%' }}>
            <span>{label(value)}</span>
          </span>)}
          {index >= 0 && <div className="pg-thumb" />}
        </div>
      </div>
      <div className="pg-level-foot">
        <span>{index < 0 ? '由 Codex 选择强度' : '强度越高，通常用时越长'}</span>
        {fallback && <button type="button" onClick={() => select('')}
          disabled={effort === fallback} title={'恢复为' + label(fallback)}>恢复默认</button>}
      </div>
    </> : <div className="pg-hint">{last === 0 ? '该模型只提供一个档位。' : 'Codex 未提供可调档位，将使用模型默认设置。'}</div>}
  </div>
}

function ModelList({ model, state, choose, back }) {
  const list = useRef(null)
  const entries = [{ id: state.model, name: state.models.find(m => m.id === state.model)?.name || state.model },
    ...state.models.filter(m => m.id !== state.model)]
  const selected = Math.max(0, entries.findIndex(m => m.id === model.id))
  const [focus, setFocus] = useState(selected)
  useLayoutEffect(() => {
    const item = list.current.children[Math.min(focus, entries.length - 1)]
    item?.focus({ preventScroll: true })
    item?.scrollIntoView({ block: 'nearest' })
  }, [focus, entries.length])
  function move(e) {
    const last = entries.length - 1
    const steps = { ArrowUp: focus ? focus - 1 : last, ArrowDown: focus === last ? 0 : focus + 1, Home: 0, End: last }
    if (!Object.hasOwn(steps, e.key)) return
    e.preventDefault()
    setFocus(steps[e.key])
  }
  return <div className="pg-list-pane">
    <button type="button" className="pg-menu-row pg-back" onClick={back} aria-label="返回思考强度">
      <Icon name="left" size={17} />选择模型</button>
    <div className="pg-models" role="listbox" aria-label="对话模型" ref={list} onKeyDown={move}>
      {entries.map((item, i) => <button key={item.id} type="button" className="pg-menu-row" title={item.id}
        role="option" aria-selected={item.id === model.id} tabIndex={i === focus ? 0 : -1}
        onClick={() => choose(item.id === state.model ? '' : item.id)}>
        <span>{modelName(item.name)}</span>
        {item.id === state.model && <small>默认</small>}
        {item.id === model.id && <Icon name="check" size={17} />}
      </button>)}
    </div>
  </div>
}

// The host can transform a tab or move it into its own window. Position
// relative to this panel rather than Electron's top-level viewport.
function Popover({ anchor, id, compact, model, state, session, dismiss, closing, startClose }) {
  const box = useRef(null)
  const previousHeight = useRef(0)
  const openList = useRef(null)
  const [page, setPage] = useState('main')
  const showList = page === 'list'
  const root = anchor.closest('.poi-gpt')
  const doc = anchor.ownerDocument
  const win = doc.defaultView
  useEffect(() => {
    if (closing) {
      const timer = win.setTimeout(dismiss, win.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 120)
      return () => win.clearTimeout(timer)
    }
    function outside(e) {
      if (!box.current?.contains(e.target) && !anchor.contains(e.target)) startClose()
    }
    function hide() { if (doc.hidden) dismiss() }
    doc.addEventListener('pointerdown', outside, true)
    doc.addEventListener('focusin', outside, true)
    doc.addEventListener('visibilitychange', hide)
    return () => {
      doc.removeEventListener('pointerdown', outside, true)
      doc.removeEventListener('focusin', outside, true)
      doc.removeEventListener('visibilitychange', hide)
    }
  }, [anchor, closing, doc, win, dismiss, startClose])

  useLayoutEffect(() => {
    const el = box.current
    function position() {
      const panel = root.getBoundingClientRect()
      const trigger = anchor.getBoundingClientRect()
      if (!trigger.width || !panel.width || trigger.bottom < panel.top || trigger.top > panel.bottom) return dismiss()
      const scale = panel.width / root.offsetWidth
      const upper = (trigger.top - panel.top) / scale - 8
      const lower = (panel.bottom - trigger.bottom) / scale - 8
      const up = compact || upper > lower
      const height = root.clientHeight
      const room = Math.min(height - 8, Math.max(Math.min(208, height - 8), up ? upper : lower))
      const right = (panel.right - trigger.right) / scale
      el.style.right = Math.max(8, Math.min(right, root.clientWidth - el.offsetWidth - 8)) + 'px'
      el.style.maxHeight = (room - 8) + 'px'
      el.style.bottom = up ? (height - room - root.scrollTop) + 'px' : 'auto'
      el.style.top = up ? 'auto' : (height - room + root.scrollTop) + 'px'
      el.style.transformOrigin = up ? 'bottom right' : 'top center'
    }
    position()
    const height = el.offsetHeight
    const previous = previousHeight.current
    previousHeight.current = height
    // Let the panel grow towards the free edge. Use measured heights since
    // the list depends on both provider availability and the poi window.
    let resize
    if (previous && previous !== height && !win.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      resize = el.animate([{ height: previous + 'px' }, { height: height + 'px' }],
        { duration: 210, easing: 'cubic-bezier(.2,.8,.25,1)' })
    }
    const observer = new win.ResizeObserver(position)
    observer.observe(root)
    observer.observe(anchor)
    const scroll = e => { if (!el.contains(e.target)) position() }
    root.addEventListener('scroll', scroll, true)
    if (!showList) openList.current?.focus({ preventScroll: true })
    return () => { resize?.cancel(); observer.disconnect(); root.removeEventListener('scroll', scroll, true) }
  }, [anchor, compact, dismiss, root, showList, win, state.loadingModels])

  function back() { setPage('back') }
  return createPortal(<div className="pg-pop" role="dialog" aria-label="模型和思考强度"
    id={id} ref={box} data-closing={closing} onKeyDown={e => {
      e.stopPropagation()
      if (e.key === 'Escape' || (showList && e.key === 'ArrowLeft')) {
        e.preventDefault()
        if (showList) back()
        else { anchor.focus({ preventScroll: true }); startClose() }
      }
    }}>
    {showList ? <ModelList model={model} state={state} back={back}
      choose={value => { session.selectModel(value); back() }} /> :
      <div className="pg-level-pane" data-back={page === 'back'}>
        <button type="button" ref={openList} className="pg-menu-row pg-open-list" aria-label="选择模型"
          aria-haspopup="listbox" onClick={() => setPage('list')} onKeyDown={e => {
            if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); setPage('list') }
          }}>
          <ChatGPTIcon size={19} /><span title={model.id}>{modelName(model.name)}</span><Icon name="right" size={16} />
        </button>
        {state.loadingModels ? <div className="pg-menu-note" role="status">正在读取模型…</div> :
          <EffortSlider model={model} select={session.selectEffort} />}
        {state.modelHint && <div className="pg-menu-note">{state.modelHint}</div>}
      </div>}
  </div>, root)
}

export function ModelPicker({ session, state, compact = false }) {
  const model = selection(state)
  const name = modelName(model.name)
  const busy = state.status !== 'ready' || state.busy || state.applying || !!state.proposal
  const button = useRef(null)
  const id = useId()
  const [phase, setPhase] = useState('closed')
  const open = phase === 'open'
  const startClose = React.useCallback(() => setPhase('closing'), [])
  const dismiss = React.useCallback(() => setPhase('closed'), [])
  useEffect(() => { if (busy) dismiss() }, [busy, dismiss])
  const level = model.effort ? label(model.effort) : ''
  const hint = name + (level ? ' · ' + level : '')
  return <>
    <button type="button" ref={button} className={compact ? 'pg-picker pg-compact' : 'pg-picker'}
      aria-expanded={open} aria-controls={open ? id : undefined} aria-haspopup="dialog"
      title={hint} aria-label={'模型和思考强度，' + hint} disabled={busy}
      onClick={() => setPhase(open ? 'closing' : 'open')} onKeyDown={e => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setPhase('open') }
      }}>
      <span key={model.id}>{name}</span>
      {level && <strong key={level}>{level}</strong>}
      <Icon name="down" size={14} />
    </button>
    {phase !== 'closed' && !busy && <Popover anchor={button.current} id={id} compact={compact}
      closing={phase === 'closing'} startClose={startClose}
      state={state} model={model} session={session} dismiss={dismiss} />}
  </>
}
