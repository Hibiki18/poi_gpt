'use strict'

// poi's tab area owns the Electron window. A mode change unmounts just the
// React panel; the plugin and its one Codex session stay in the main renderer.
const id = 'poi-plugin-gpt'
const key = 'poi.plugin.windowmode.' + id
const problem = '未能切换窗口。可在 poi 插件列表右键 poi GPT，选择在新窗口或标签页中打开。'

function createWindowMode({ store, config, ipc, switchTab, update }) {
  let detached = false
  let pending
  let disposed = false
  const mode = () => store.getState().config?.poi?.plugin?.windowmode?.[id]
  function stop() {
    const job = pending
    if (!job) return
    pending = undefined
    clearTimeout(job.timeout)
    clearTimeout(job.focus)
    job.unsubscribe?.()
  }
  function fail(job) {
    if (job !== pending) return
    stop()
    // If the new view failed to mount, make the original view reachable
    // again. Don't undo a subsequent choice in poi's own plugin menu.
    if (detached !== job.target && mode() === job.target) {
      try {
        if (job.before == null) config.delete(key)
        else config.set(key, job.before)
      } catch { /* The native plugin menu remains available. */ }
    }
    update({ switchingWindow: false, windowError: problem })
  }

  function changed(job) {
    if (pending !== job || mode() !== job.target || job.focus != null) return
    if (!job.target && detached) return // the tab must exist before poi can select it
    // MainWindow reads its latest handlers from a React layout effect.
    // Wait for Redux to reflect config.set AND for the tab area to commit.
    job.focus = setTimeout(() => {
      if (pending !== job) return
      if (mode() !== job.target) return fail(job)
      try {
        const { ui, config: settings, plugins } = store.getState()
        if (job.target && ui?.activeMainTab === id) {
          // poi selects a fallback plugin itself unless this was the last tab.
          const modes = settings.poi.plugin.windowmode
          const otherTab = plugins?.some(p => p.id !== id && p.enabled && p.reactClass &&
            !p.handleClick && !p.windowURL && !(modes[p.id] ?? p.windowMode))
          if (!otherTab) switchTab({ activeMainTab: 'main-view' })
        }
        // Pinned windows open automatically. Focusing one before its
        // DOMContentLoaded event would make poi dismiss the new portal.
        const autoOpen = job.target && (detached || settings?.poi?.plugin?.pin?.[id])
        if (!autoOpen) ipc.access('MainWindow').ipcFocusPlugin(id)
        job.focused = true
        if (pending === job && detached === job.target) {
          stop()
          update({ switchingWindow: false })
        }
      } catch { fail(job) }
    }, 32)
  }

  function toggle() {
    if (disposed || pending) return
    const job = { target: !detached, before: mode() }
    pending = job
    update({ switchingWindow: true, windowError: '' })
    try {
      if (typeof ipc?.access('MainWindow')?.ipcFocusPlugin !== 'function') return fail(job)
      job.timeout = setTimeout(() => fail(job), 6000)
      job.unsubscribe = store.subscribe(() => changed(job))
      config.set(key, job.target)
      changed(job)
    } catch { fail(job) }
  }

  function mount(inWindow) {
    if (disposed) return
    detached = inWindow
    if (pending?.target === detached) {
      if (pending.focused) stop()
      else changed(pending)
    }
    update({
      detached, switchingWindow: !!pending,
      floatingPin: detached && store.getState().config?.poi?.appearance?.customtitlebar === false,
    })
  }

  return { toggle, mount, dispose() { disposed = true; stop() } }
}

module.exports = { createWindowMode }
