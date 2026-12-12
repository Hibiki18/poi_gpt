'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')

// poi 12.0.1: lib/default-config and views/components/settings. Never read
// whole config branches: even non-secret fields may be next to credentials.
const flag = label => ({ label, type: 'boolean' })
const range = (label, min, max, step = 1) => ({ label, type: 'number', min, max, step })
const choice = (label, ...values) => ({ label, type: 'string', enum: Object.freeze(values) })
const fixed = rule => ({ ...rule, readOnly: true })
const rules = new Map(Object.entries({
  'poi.content.muted': flag('游戏静音'),
  'poi.notify.enabled': flag('通知总开关'),
  'poi.notify.volume': range('通知音量（1 为 100%）', 0, 1, 0.05),
  'poi.notify.expedition.enabled': flag('远征通知'),
  'poi.notify.expedition.value': range('远征通知提前秒数', 0, 7200),
  'poi.notify.construction.enabled': flag('建造通知'),
  'poi.notify.repair.enabled': flag('入渠通知'),
  'poi.notify.morale.enabled': flag('疲劳回复通知'),
  'poi.notify.morale.value': range('疲劳回复通知阈值', 0, 49),
  'poi.notify.battleEnd.enabled': flag('战斗结束通知'),
  'poi.notify.battleEnd.onlyBackground': flag('仅在后台通知战斗结束'),
  'poi.notify.battleEnd.onlyMuted': flag('仅在静音时通知战斗结束'),
  'poi.notify.others.enabled': flag('其他通知'),
  'poi.appearance.theme': choice('主题', 'dark', 'light'),
  'poi.appearance.zoom': range('界面缩放（1 为 100%）', 0.5, 4, 0.05),
  'poi.appearance.svgicon': flag('高清图标'),
  'poi.appearance.avatar': flag('舰娘头像'),
  'poi.appearance.avatarType': choice('头像背景色', 'none', 'shiptype', 'range', 'tag', 'speed', 'rarity'),
  'poi.appearance.colorblindFilter': choice('色盲模式', 'none', 'null', 'protanopia', 'protanomaly',
    'deuteranopia', 'deuteranomaly', 'tritanopia', 'tritanomaly', 'achromatopsia', 'achromatomaly'),
  'poi.transition.enable': flag('平滑切换动画'),
  'poi.layout.mode': choice('面板布局（部分插件可能需刷新）', 'horizontal', 'vertical'),
  'poi.layout.reverse': flag('交换游戏与面板位置'),
  'poi.tabarea.double': flag('双标签区（部分插件可能需刷新）'),
  'poi.tabarea.vertical': flag('双标签区上下排列'),
  'poi.autoswitch.enabled': flag('自动切换至插件'),
  'poi.autoswitch.main': flag('允许自动切换至主面板'),
  'poi.misc.screenshot.format': choice('截图格式', 'jpg', 'png'),
  'poi.misc.screenshot.usecanvas': flag('通过 Canvas 直接截图'),
  'poi.confirm.quit': flag('关闭前确认'),
  'poi.mapStartCheck.ship.enable': flag('出击前检查空船位'),
  'poi.mapStartCheck.ship.minFreeSlots': range('空船位警告阈值', 0, 1000),
  'poi.mapStartCheck.item.enable': flag('出击前检查空装备位'),
  'poi.mapStartCheck.item.minFreeSlots': range('空装备位警告阈值', 0, 1000),
  'poi.eventSortieCheck.enable': flag('活动锁船提示'),
  'poi.expeditionResupplyCheck.enable': flag('远征补给提示'),
  'poi.unusedEquipmentSlotCheck.enable': flag('空装备栏提示'),
  'poi.unusedEquipmentSlotCheck.ignoreUnlocked': flag('空装备栏检查忽略未上锁舰娘'),
  'poi.layout.isolate': fixed(flag('游戏独立窗口')),
  'poi.layout.overlay': fixed(flag('悬浮面板')),
  'poi.content.alwaysOnTop': fixed(flag('窗口置顶')),
  'poi.content.resizable': fixed(flag('窗口可调整大小')),
  'poi.webview.useFixedResolution': fixed(flag('固定游戏分辨率')),
  'poi.webview.width': fixed(range('游戏固定宽度（像素）', 0, 65535)),
  'poi.webview.windowUseFixedResolution': fixed(flag('独立窗口固定游戏分辨率')),
  'poi.webview.windowWidth': fixed(range('独立窗口固定宽度（像素）', 0, 65535)),
  'poi.misc.language': fixed(choice('已设置的界面语言', 'zh-CN', 'zh-TW', 'ja-JP', 'ko-KR', 'en-US')),
  'poi.misc.disablehwaccel': fixed(flag('禁用硬件加速')),
  'proxy.use': fixed(choice('代理类型', 'none', 'http', 'socks5', 'pac')),
}))

function valid(rule, value) {
  if (typeof value !== rule.type) return false
  if (rule.enum) return rule.enum.includes(value)
  if (rule.type === 'boolean') return true
  if (!Number.isFinite(value) || value < rule.min || value > rule.max) return false
  if (rule.step === 1) return Number.isInteger(value)
  const steps = (value - rule.min) / rule.step
  return Math.abs(steps - Math.round(steps)) < 1e-12
}

function createSettings(config, backupDir) {
  const last = path.join(backupDir, 'settings-last.json')
  const plans = new WeakMap()
  let busy = false

  function current(key) {
    try {
      const value = config.get(key)
      if (valid(rules.get(key), value)) return value
    } catch {
      // A remote error can contain local paths, tokens or config values.
    }
    return null
  }

  function read() {
    const output = {}
    for (const [key, rule] of rules) {
      const value = current(key)
      output[key] = value === null ? { ...rule, value, readOnly: true } : { ...rule, value }
    }
    return output
  }

  function checkLayout(key) {
    if ((key === 'poi.layout.mode' || key === 'poi.layout.reverse') &&
        (current('poi.layout.isolate') !== false || current('poi.layout.overlay') !== false)) {
      throw Error('请先在 poi 的显示设置中退出独立窗口或悬浮面板，再调整布局。')
    }
  }

  function preview(request, undoId = null) {
    if (!Array.isArray(request) || !request.length || request.length > 12) {
      throw Error('一次请选择 1 至 12 项设置。')
    }
    const seen = new Set()
    const changes = []
    for (const item of request) {
      const key = item?.key
      const rule = rules.get(key)
      if (!rule || rule.readOnly) throw Error('含未开放修改的设置。')
      if (seen.has(key)) throw Error('同一项设置不能重复提交。')
      seen.add(key)
      const after = item.value
      if (!valid(rule, after)) throw Error(rule.label + '的类型、范围或步长不正确。')
      const before = current(key)
      if (before === null) throw Error('无法核实当前设置，请在 poi 设置页检查。')
      if (undoId && before !== item.expected) throw Error('设置已更改，无法覆盖后续修改。')
      if (before === after) continue
      checkLayout(key)
      changes.push(Object.freeze({ key, label: rule.label, before, after }))
    }
    if (!changes.length) throw Error('当前设置已经符合要求。')
    const plan = Object.freeze({ changes: Object.freeze(changes) })
    plans.set(plan, undoId)
    return plan
  }

  function loadBackup() {
    try {
      const stat = fs.lstatSync(last)
      if (!stat.isFile() || stat.size > 16384) throw Error()
      const data = JSON.parse(fs.readFileSync(last, 'utf8'))
      if (!data.undone && typeof data.id === 'string' && data.id && Array.isArray(data.changes)) {
        return data
      }
    } catch {
      // Never show raw file names or parser output in a model tool response.
    }
    throw Error('没有可撤销的设置备份。')
  }

  function previewUndo() {
    const { id, changes } = loadBackup()
    // Revalidate even our own backup. Only known keys and current labels
    // enter the UI, and later manual changes must survive an undo attempt.
    return preview(changes.map(item => ({
      key: item?.key, value: item?.before, expected: item?.after,
    })), id)
  }

  async function write(key, value) {
    config.set(key, value)
    // views/redux/create-store replaces config.get with the renderer's
    // Redux view. config.set runs in main; allow the IPC event to arrive.
    for (let i = 0; i < 80; i++) {
      if (current(key) === value) return
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    if (current(key) !== value) throw Error('poi 未确认更新。')
  }

  async function apply(plan) {
    if (busy) throw Error('另一批设置正在应用中。')
    const undoId = plans.get(plan)
    if (!plans.delete(plan)) throw Error('预览已失效，请重新确认。')
    if (undoId && loadBackup().id !== undoId) throw Error('备份已更新，请重新确认撤销。')
    const { changes } = plan
    for (const { key, before } of changes) {
      checkLayout(key)
      if (current(key) !== before) throw Error('预览后设置已更改，请重新确认。')
    }
    const id = randomUUID()
    const pending = path.join(backupDir, 'settings-' + id + '.json')
    try {
      fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 })
      const data = JSON.stringify({ id, undone: !!undoId, changes }, null, 2)
      fs.writeFileSync(pending, data, { mode: 0o600, flag: 'wx', flush: true })
    } catch {
      throw Error('无法备份设置，未进行修改。')
    }
    busy = true
    const attempted = []
    try {
      for (const change of changes) {
        const { key, before, after } = change
        checkLayout(key)
        if (current(key) !== before) throw Error()
        attempted.push(change)
        await write(key, after)
      }
      if (changes.some(({ key, after }) => current(key) !== after)) throw Error()
      fs.renameSync(pending, last)
      return { changes }
    } catch {
      let restored = true
      for (const { key, before, after } of attempted.reverse()) {
        try {
          const value = current(key)
          if (value !== after && value !== before) restored = false
          else await write(key, before)
        } catch {
          restored = false
        }
      }
      if (!restored) throw Error('未能完整回退，请根据插件备份目录中的 settings-*.json 手动核对。')
      try { fs.unlinkSync(pending) } catch { /* Keep a redundant backup. */ }
      throw Error('设置更新失败，已回退本次修改。')
    } finally {
      busy = false
    }
  }

  return { read, preview: changes => preview(changes), apply, previewUndo, undo: async () => apply(previewUndo()) }
}

module.exports = { createSettings }
