'use strict'

// Render the real panel with an in-memory session. No browser profile,
// external site, actual Codex account or running poi instance is used.
const { chromium } = require('playwright-core')
const { buildSync } = require('esbuild')
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { pluginCatalog, queryPlugin } = require('../src/plugins')
const { queryGame } = require('../src/game')
const { read } = require('./asar.cjs')

const bundle = buildSync({
  stdin: {
    contents: [
      "import React from 'react'",
      "import {createRoot} from 'react-dom/client'",
      "import {Panel} from './ui/Panel'",
      "import {createConversations} from './src/conversations'",
      'window.createConversations = createConversations',
      'window.mount = session => createRoot(document.querySelector("main")).render(<Panel session={session} />)',
    ].join('\n'), loader: 'jsx', resolveDir: process.cwd(),
  },
  define: { 'process.env.NODE_ENV': '"production"' },
  // The offline fixture needs only a fresh in-memory ID, even on about:blank.
  alias: { 'node:crypto': 'data:text/javascript,let seq=0;export const randomUUID=()=>"mock-"+(++seq)' },
  platform: 'browser', bundle: true, write: false, loader: { '.css': 'text' },
}).outputFiles[0].text
const sample = {
  plugins: [{ packageName: 'poi-plugin-item-info', version: '6.0.0', enabled: true }],
  misc: { canNotify: true },
  info: {
    basic: { api_level: 87 }, resources: [22150, 18150, 25300, 9274, 36, 175, 120, 28],
    equips: { 78: { api_id: 78, api_slotitem_id: 1, api_level: 4 } },
  },
  const: { $equips: { 1: { api_name: '試作装備' } } },
}

function mountFixture({ plugins, inventory, overview, planning, demo }) {
  const choices = new Map()
  const defaults = { game: true, wiki: true, guides: true, browser: true, cache: false, identity: false }
  // Exercise real history and draft logic without writing to disk or browser storage.
  let enabled = false
  let saved = [
    [1, '哪些任务可以一起做？', '本周有两项演习任务可以同时推进。'],
    [4, '检查第一舰队的状态', '第一舰队已完成补给，另有两艘舰娘正在入渠。'],
    [14, '查看母港资源', '燃料 22,150，弹药 18,150，钢材 25,300，铝土 9,274。'],
  ].map(([days, title, text], i) => {
    const date = new Date()
    date.setDate(date.getDate() - days)
    date.setHours(19, 23, 0, 0)
    return {
      id: 'seed-' + i, title, model: 'sample-1', effort: 'low', createdAt: +date, updatedAt: +date,
      messages: [{ role: 'user', text: title }, { role: 'assistant', text }],
    }
  })
  const chats = window.createConversations({
    enabled: () => enabled, setEnabled(value) { enabled = value },
    load: () => saved, save(owner, rows) { saved = rows },
    remove(owner, id) { saved = saved.filter(row => row.id !== id) },
    clear() { saved = [] }, forget() {},
  })
  chats.bind('1')
  let state = {
    page: 'chat', detached: false,
    ...chats.state(), restored: false, plugins, version: '12.0.1', model: '', generation: 0, status: 'offline', access: defaults,
    level: 87, fresh: true, messages: [], busy: false, revision: 0, selectedModel: '',
    saveVoyage: false, voyageReady: true, voyageCount: 3,
    defaultEffort: 'ultra', selectedEffort: '',
    models: ['GPT-6.3 Astra', 'GPT-6.2 Sol', 'GPT-6.2 Astra', 'GPT-6.1 Terra', 'GPT-6.1 Sol',
      'GPT-6 Astra', 'GPT-6 Sol', 'GPT-6 Luna', 'GPT-5.6 Luna'].map((name, i) => ({
        id: 'sample-' + i, name, defaultEffort: i === 1 ? 'low' : 'medium',
        efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'].slice(0, i === 0 ? 7 : i < 7 ? 6 : 5),
      })),
  }
  const listeners = new Set()
  const update = patch => { state = { ...state, ...patch }; listeners.forEach(fn => fn()) }
  let timer
  function switchChat(id = '', access = defaults, status = 'ready') {
    clearTimeout(timer)
    const row = chats.open(id)
    update({
      ...chats.state(), access, status, generation: state.generation + 1, messages: row?.messages || [],
      restored: !!row, busy: false, proposal: null, error: '',
      ...(row && { selectedModel: row.model, selectedEffort: row.effort }),
    })
  }
  function transcript(patch) {
    chats.capture({ ...state, ...patch }, !patch.busy)
    update({ ...patch, ...chats.state(), restored: state.restored && patch.busy })
  }
  function simulate(text) {
    const startedAt = Date.now()
    const previous = state.messages
    const steps = [
      { id: 1, name: '任务资料库 B214', status: 'ok', detail: '匹配 1 条' },
      { id: 2, name: 'Wiki · B214', status: 'ok', detail: '舰娘百科 · 在线', url: 'https://zh.kcwiki.cn/wiki/%E4%BB%BB%E5%8A%A1#B214' },
      { id: 3, name: '舰娘', status: 'ok', detail: '匹配 2 条' },
      { id: 4, name: '装备库存', status: 'notice', detail: '当前范围无匹配。请核对日文原名。' },
    ]
    const phases = ['正在查询 Wiki · 舰娘百科 · B214', '正在思考', '正在撰写回复', '已完成']
    function show(i) {
      const progress = { startedAt, phase: phases[i], steps: steps.slice(0, i === 0 ? 2 : 4).map(s =>
        i === 0 && s.id === 2 ? { id: 2, name: s.name, status: 'running' } : s) }
      const messages = [...previous, { role: 'user', text, progress }]
      if (i === 3) {
        progress.endedAt = Date.now()
        messages.push({ role: 'assistant', text: '离线演示已完成。以上状态和数据均为模拟，未发送问题或访问网站。' })
      }
      transcript({ messages, busy: i !== 3 })
      if (demo && i !== 3) timer = setTimeout(() => show(i + 1), 1400)
    }
    if (!demo) window.progressFixture = show
    show(0)
  }
  window.mount({
    snapshot: () => state, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    openPage: page => update({ page }),
    windowMode: {
      mount() {},
      toggle() { update({ detached: !state.detached, floatingPin: !state.detached }) },
    },
    setVisible(visible) { if (visible) update({ status: 'ready', cli: '0.177.3', model: 'sample-0' }) },
    newChat: () => switchChat(),
    getDraft: chats.draft, setDraft: chats.setDraft,
    setPersistent(value) { chats.setPersistent(value); update(chats.state()) },
    setVoyage(value) { update({ saveVoyage: value }) },
    clearVoyage() { update({ voyageCount: 0 }) },
    openHistory(id) {
      if (!chats.has(id) || state.busy) return false
      if (id !== state.activeId) switchChat(id, { ...state.access, identity: false, cache: false })
      return true
    },
    deleteHistory(id) {
      if (chats.remove(id) && id === state.activeId) switchChat()
      else update(chats.state())
    },
    clearHistory() {
      if (chats.clear() && state.activeId) switchChat()
      else update(chats.state())
    },
    selectModel(selectedModel) { update({ selectedModel, selectedEffort: choices.get(selectedModel) || '' }) },
    selectEffort(selectedEffort) { choices.set(state.selectedModel, selectedEffort); update({ selectedEffort }) },
    connect: () => update({ status: 'ready' }),
    refreshModels: () => update({ modelHint: '预览使用示例模型。' }),
    previewUndo: () => update({ error: '预览中没有可撤销的设置。' }),
    clearError: () => update({ error: '' }),
    readLocal: args => args.plugin ? inventory : ['catalog', 'questPlan'].includes(args.section) ? planning : overview,
    changeAccess(key, value) {
      const access = { ...state.access, [key]: value }
      if (!access.game) access.identity = access.cache = access.wiki = access.guides = false
      switchChat('', access)
    },
    reset: () => switchChat('', defaults, 'offline'),
    stop() {
      clearTimeout(timer)
      const last = state.messages.at(-1)
      const progress = { ...last.progress, phase: '已停止', endedAt: Date.now(), steps: [] }
      transcript({ busy: false, messages: [...state.messages.slice(0, -1), { ...last, progress, interrupted: true }] })
    },
    send(text) {
      chats.setDraft('')
      if (demo || /B214/.test(text)) return simulate(text)
      transcript({
        status: 'ready', busy: true, messages: [...state.messages, { role: 'user', text }],
        proposal: { kind: 'settings', changes: [{ label: '远征通知提前秒数', key: 'remind', before: 30, after: 60 }] },
      })
    },
    decide: ok => transcript({
      proposal: null, busy: false, messages: [...state.messages, {
        role: 'assistant', text: ok ? '**已应用**设置。\n|项目|值|\n|---|---|\n|提前提醒|60 秒|\n<img src=x onerror=alert(1)>' : '已拒绝',
      }],
    }),
  })
}

const fixture = {
  planning: queryGame({ ...sample, plugins: [], info: { ...sample.info,
    quests: { activeQuests: { 1042: { detail: { api_state: 2 } }, 1004: { detail: { api_state: 2 } } } },
  } }, { section: 'questPlan' }),
  plugins: pluginCatalog(sample), overview: queryGame(sample, { section: 'overview' }),
  inventory: queryPlugin(sample, { plugin: 'poi-plugin-item-info', section: 'inventory' }),
}

// Reuse the isolated fixture and the actual panel. The offline preview
// cannot load network resources, send prompts, or read the user's profile.
function writePreview(output) {
  const script = bundle + '\n;(' + mountFixture.toString() + ')(' + JSON.stringify({ ...fixture, demo: true }) + ')'
  const html = [
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'">',
    '<title>poi GPT · 历史会话与模型切换预览</title>',
    '<style>body{margin:0;background:#f5f5f5;color:#555;font:13px "Microsoft Yahei",sans-serif}',
    'body.bp6-dark{background:#141414;color:#ddd}article{max-width:440px;margin:auto;padding:0 8px}',
    'aside{display:flex;align-items:center;justify-content:space-between;height:52px}aside button{border:1px solid #8886;background:none;border-radius:20px;color:inherit;font:inherit;padding:6px 12px;cursor:pointer}',
    'main{height:clamp(260px,100dvh - 110px,660px);border:1px solid #8883;border-radius:17px;overflow:hidden;box-shadow:0 6px 24px #0001}',
    'article:has([data-window=true]){max-width:600px}article:has([data-window=true]) main{box-shadow:0 14px 32px #0003}',
    '.poi-gpt{box-sizing:border-box}footer{text-align:center;margin:12px auto}</style>',
    '<body class="bp6-dark"><article><aside>离线预览 · 使用模拟数据<button onclick="document.body.classList.toggle(\'bp6-dark\')">切换主题</button></aside>',
    '<main></main><footer>点「历史会话」可继续对话，发送任意问题可体验 B214 模拟查询。预览中的窗口切换和保存均为模拟，刷新后重置。</footer></article>',
    '<script>', script.replace(/<\/script/gi, '<\\/script'), '</script></body></html>',
  ].join('\n')
  const file = path.join(output, 'poi-gpt-preview.html')
  fs.writeFileSync(file, html)
  return html
}

async function check() {
  const output = path.resolve('artifacts', require('../package.json').version)
  fs.mkdirSync(output, { recursive: true })
  const browser = await chromium.launch({ channel: 'msedge', headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 398, height: 620 } })
    page.setDefaultTimeout(4000)
    const errors = []
    page.on('pageerror', error => { errors.push(error.message); console.error(error.message) })
    await page.route('**/*', route => route.abort())
    await page.setContent('<style id="theme"></style><style>body{margin:0}main{height:100vh}</style><main style="transform:translateX(-100%)"></main>')
    async function theme(dark) {
      const name = dark ? 'darklykai' : 'cosmo'
      const css = read('node_modules/poi-asset-themes/dist/bootstrap/' + name + '-normal.css')
      await page.evaluate(({ css, dark }) => {
        document.getElementById('theme').textContent = css
        document.body.classList.toggle('bp6-dark', dark)
      }, { css, dark })
    }
    await theme(false)
    await page.addStyleTag({ content: read('assets/css/app.css') + '\n' + read('assets/css/global.css') })
    await page.addScriptTag({ content: bundle })
    await page.evaluate(mountFixture, fixture)
    const byName = label => page.getByRole('button', { name: label, exact: true })
    const click = label => byName(label).click({ timeout: 3000 })
    const picker = page.getByRole('button', { name: /^模型和思考强度，/ })
    const menu = page.getByRole('dialog', { name: '模型和思考强度' })
    const slider = page.getByRole('slider', { name: '思考强度' })
    const persistence = page.getByRole('switch', { name: '会话持久化' })
    const input = page.getByLabel('消息', { exact: true })
    const search = page.getByRole('searchbox', { name: '搜索历史会话' })
    const records = page.getByRole('button', { name: /^打开会话 / })
    const previewNotice = page.getByText('此页面仅在本地预览。发送消息后，GPT 可根据你的授权按需查询相关资料。', { exact: true })
    const example = '哪些任务可以一起做？'
    const question = '帮我设计一个完成任务B214的6-4海域编队'
    const original = byName('打开会话 ' + question)
    const stable = () => page.evaluate(() => Promise.all(document.getAnimations()
      .filter(a => a.effect.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {}))))
    async function capture(name) {
      await stable()
      const overflow = await page.locator('.poi-gpt').evaluate(el => el.scrollWidth - el.clientWidth)
      assert.ok(overflow <= 1, 'Horizontal overflow in ' + name)
      if (await menu.count()) {
        const rect = await menu.boundingBox()
        const { width, height } = page.viewportSize()
        assert.ok(rect && rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= width && rect.y + rect.height <= height, name)
      }
      await page.screenshot({ path: path.join(output, name + '.png') })
    }
    await byName('未连接').waitFor({ timeout: 3000 })
    await page.locator('main').evaluate(main => main.style.transform = '')
    await byName('已连接').waitFor({ timeout: 3000 })
    assert.equal(await page.locator('.pg-header [data-icon=openai]').count(), 1)
    await capture('panel')
    await input.fill('窗口切换草稿')
    await click('拆出独立窗口')
    for (const [width, height] of [[600, 500], [398, 620], [325, 400], [290, 340], [235, 240], [200, 180]]) {
      await page.setViewportSize({ width, height })
      await capture('window-' + width)
      const dock = await byName('收回到标签页').boundingBox()
      assert.ok(dock && dock.x + dock.width <= width - 32, 'Keep the floating pin clear at ' + width)
      assert.ok((await input.boundingBox()).y > dock.y + dock.height)
    }
    await click('收回到标签页')
    assert.equal(await input.inputValue(), '窗口切换草稿')
    await input.fill('')
    await page.setViewportSize({ width: 398, height: 620 })
    await byName('拆出独立窗口').waitFor()
    await picker.click()
    await capture('effort-light')
    assert.equal(await slider.getAttribute('aria-valuetext'), 'Ultra')
    assert.equal(await slider.getAttribute('aria-valuemax'), '7')
    await slider.press('ArrowLeft')
    assert.equal(await slider.getAttribute('aria-valuetext'), 'Max')
    await slider.press('End')
    assert.equal(await slider.getAttribute('aria-valuetext'), '持续')
    const rail = await page.locator('.pg-rail').boundingBox()
    await page.mouse.move(rail.x + rail.width, rail.y)
    await page.mouse.down()
    await page.mouse.move(rail.x + rail.width / 3, rail.y, { steps: 6 })
    await page.mouse.up()
    assert.equal(await slider.getAttribute('aria-valuetext'), '高')
    await click('恢复默认')
    assert.equal(await slider.getAttribute('aria-valuetext'), 'Ultra')
    await click('选择模型')
    await capture('models-light')
    assert.equal(await page.getByRole('option').count(), 9)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    assert.equal(await slider.getAttribute('aria-valuetext'), '低')
    assert.equal(await slider.getAttribute('aria-valuemax'), '6')
    await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'hidden' })
    assert.ok(await picker.evaluate(el => el === document.activeElement))
    await click('插件资料')
    await previewNotice.waitFor()
    await page.getByText(/試作装備/).first().waitFor({ timeout: 3000 })
    await page.locator('summary').first().click()
    await capture('plugins')
    await page.getByLabel('资料来源').selectOption('')
    await page.getByLabel('资料类型').selectOption('questPlan')
    await page.locator('summary').filter({ hasText: 'B214' }).click()
    await page.getByText(/风云、玉波/).first().waitFor()
    await capture('planning')
    await click('返回对话')
    await click('连接与权限')
    const switches = page.getByRole('switch')
    const game = page.getByRole('switch', { name: '读取游戏和插件资料' })
    assert.equal(await switches.count(), 8)
    for (const name of ['联网核对任务 Wiki', '联网查询海域攻略']) {
      assert.equal(await page.getByRole('switch', { name }).getAttribute('aria-checked'), 'true')
    }
    const voyage = page.getByRole('switch', { name: '保存航海日志' })
    await voyage.click()
    assert.equal(await voyage.getAttribute('aria-checked'), 'true')
    await click('清空内置日志')
    await click('取消')
    await click('清空内置日志')
    await click('确认清空日志')
    assert.ok(await byName('清空内置日志').isDisabled())
    await voyage.click()
    assert.equal(await persistence.getAttribute('aria-checked'), 'false')
    assert.equal(await page.locator('input[type=checkbox]').count(), 0)
    await page.setViewportSize({ width: 680, height: 1060 })
    for (const dark of [false, true]) {
      await theme(dark)
      assert.ok(await switches.evaluateAll(rows => rows.every(row =>
        row.querySelectorAll('.pg-track>span').length === 1 &&
        getComputedStyle(row, '::after').content === 'none' &&
        row.scrollWidth <= row.clientWidth + 1)))
      await capture(dark ? 'options-dark' : 'options-light')
    }
    await game.click()
    assert.equal(await game.getAttribute('aria-checked'), 'false')
    assert.ok(await page.getByRole('switch', { name: '包含昵称和会员 ID' }).isDisabled())
    assert.ok(await page.getByRole('switch', { name: '联网核对任务 Wiki' }).isDisabled())
    assert.ok(await page.getByRole('switch', { name: '联网查询海域攻略' }).isDisabled())
    await game.press('Space')
    assert.equal(await game.getAttribute('aria-checked'), 'true')
    await picker.click()
    await click('选择模型')
    await page.getByRole('option', { name: /GPT-6.3/ }).click()
    await slider.press('Home')
    await slider.press('ArrowRight')
    await slider.press('ArrowRight')
    await page.getByRole('heading', { name: '连接与权限' }).click()
    await menu.waitFor({ state: 'hidden' })
    await click('返回对话')
    await page.setViewportSize({ width: 398, height: 620 })
    assert.match(await picker.getAttribute('aria-label'), /GPT-6\.3 Astra · 高/)
    await picker.click()
    await capture('effort-dark')
    await click('选择模型')
    await capture('models-dark')
    await page.keyboard.press('Escape')
    await slider.waitFor()
    await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'hidden' })
    await theme(false)
    await input.fill(question)
    await click('发送')
    await page.getByText(/正在查询 Wiki/).waitFor()
    await capture('wiki-light')
    await theme(true)
    await capture('wiki-dark')
    assert.ok(await byName('新对话').isDisabled())
    await click('历史会话')
    assert.ok(await original.isDisabled())
    assert.ok(await byName('清空历史').isDisabled())
    await click('返回对话')
    await page.evaluate(() => window.progressFixture(1))
    await page.getByText(/正在思考/).waitFor()
    await capture('thinking-dark')
    await page.evaluate(() => window.progressFixture(2))
    await page.getByText(/正在撰写回复/).waitFor()
    await page.evaluate(() => window.progressFixture(3))
    await byName('复制 Wiki 来源链接').waitFor()
    const history = page.getByRole('button', { name: /查询记录/ })
    assert.equal(await history.getAttribute('aria-expanded'), 'true')
    await history.click()
    assert.equal(await page.locator('.pg-step').count(), 0)
    await history.click()
    assert.equal(await page.locator('.pg-step').count(), 4)

    // A draft follows its own conversation across page and model changes.
    await input.fill('还需要哪些舰娘？')
    await click('历史会话')
    assert.equal(await records.count(), 4)
    assert.equal(await original.getAttribute('aria-current'), 'true')
    assert.match(await original.innerText(), /2 条消息 · 仅本次/)
    await click('会话存储设置')
    await persistence.press('Space')
    assert.equal(await persistence.getAttribute('aria-checked'), 'true')
    await click('管理历史会话')
    assert.match(await original.innerText(), /2 条消息 · 已保存/)
    assert.equal(await page.locator('.pg-hist-row .pg-icon path[d]').count(), 4)
    await page.getByRole('heading', { name: '昨天' }).waitFor()
    await page.setViewportSize({ width: 398, height: 720 })
    await page.mouse.move(0, 0)
    await capture('history-dark')
    await page.setViewportSize({ width: 290, height: 400 })
    await capture('history-small')
    await page.setViewportSize({ width: 480, height: 720 })
    await theme(false)
    await capture('history-light')
    await search.fill('  ｂ２１４  ')
    assert.equal(await records.count(), 1)
    assert.ok(await original.isVisible())
    assert.equal(await byName('清空历史').count(), 0)
    await search.fill('演习')
    assert.equal(await records.count(), 1)
    assert.ok(await byName('打开会话 ' + example).isVisible())
    await search.fill('毫无匹配的关键词')
    await page.getByText('没有匹配的会话').waitFor()
    await click('会话存储设置')
    await persistence.click()
    assert.equal(await persistence.getAttribute('aria-checked'), 'false')
    await click('管理历史会话')
    assert.match(await original.innerText(), /已保存/)
    await click('打开会话 ' + example)
    assert.equal(await input.inputValue(), '')
    assert.match(await picker.getAttribute('aria-label'), /GPT-6\.2 Sol · 低/)
    await page.getByText(/两项演习任务/).waitFor()
    await input.fill('第二条草稿')
    await click('历史会话')
    await original.click()
    assert.equal(await input.inputValue(), '还需要哪些舰娘？')
    assert.match(await picker.getAttribute('aria-label'), /GPT-6\.3 Astra · 高/)
    await page.getByText(/继续发送时/).waitFor()
    await click('历史会话')
    await click('打开会话 ' + example)
    assert.equal(await input.inputValue(), '第二条草稿')
    await input.fill('再查一次 B214')
    await click('发送')
    await page.evaluate(() => window.progressFixture(3))
    assert.equal(await page.locator('.pg-message').count(), 4)
    await click('历史会话')
    assert.match(await records.first().innerText(), /4 条消息 · 有临时消息/)
    await click('新对话')
    assert.equal(await input.inputValue(), '')
    await page.setViewportSize({ width: 398, height: 620 })
    await click('调整远征通知')
    assert.ok((await input.inputValue()).includes('60 秒'))
    await click('发送')
    await capture('approval')
    assert.ok(await byName('确认应用').evaluate(el => {
      const style = getComputedStyle(el)
      return style.color !== style.backgroundColor
    }), 'Invisible approval label')
    await click('确认应用')
    assert.equal(await page.locator('.pg-chat img').count(), 0)
    assert.equal(await page.locator('.pg-chat table').count(), 1)

    // Deletion and clearing require separate confirmation and support cancellation.
    await click('历史会话')
    assert.equal(await records.count(), 5)
    const remove = byName('删除会话 ' + question)
    await remove.click()
    assert.ok(await byName('取消').evaluate(el => el === document.activeElement))
    await page.keyboard.press('Escape')
    assert.ok(await remove.evaluate(el => el === document.activeElement))
    assert.equal(await records.count(), 5)
    await remove.click()
    await click('确认删除')
    assert.equal(await records.count(), 4)
    assert.equal(await original.count(), 0)
    await click('清空历史')
    await click('取消')
    assert.equal(await records.count(), 4)
    await click('清空历史')
    await click('确认清空')
    await page.getByText('还没有会话').waitFor()
    assert.equal(await records.count(), 0)
    await click('新建会话')
    assert.equal(await input.inputValue(), '')
    assert.equal(await page.locator('.pg-message').count(), 0)
    await theme(true)
    await page.setViewportSize({ width: 290, height: 400 })
    await capture('panel-small')
    await click('连接与权限')
    await persistence.scrollIntoViewIfNeeded()
    assert.ok(await persistence.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    assert.ok(await byName('管理历史会话').evaluate(el =>
      el.parentElement.scrollWidth <= el.parentElement.clientWidth + 1))
    await click('返回对话')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await picker.click()
    await capture('effort-small')
    assert.equal(await menu.evaluate(el => el.getAnimations({ subtree: true }).length), 0)
    await click('选择模型')
    await capture('models-small')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    assert.equal(await slider.getAttribute('aria-valuemax'), '5')
    await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'hidden' })
    await click('母港已更新 · Lv. 87')
    await previewNotice.waitFor()
    await capture('overview-small')
    await page.setViewportSize({ width: 500, height: 800 })
    await page.setContent(writePreview(output))
    await picker.click()
    await slider.press('Home')
    assert.equal(await slider.getAttribute('aria-valuetext'), '低')
    await click('选择模型')
    await page.getByRole('option', { name: /GPT-6\.2 Sol/ }).click()
    await click('选择模型')
    await page.getByRole('option', { name: /GPT-6\.3/ }).click()
    assert.equal(await slider.getAttribute('aria-valuetext'), '低')
    await click('切换主题')
    await menu.waitFor({ state: 'hidden' })
    await click('历史会话')
    assert.equal(await records.count(), 3)
    await click('打开会话 ' + example)
    await input.fill('预览消息')
    await click('发送')
    await page.getByText(/正在查询 Wiki/).waitFor()
    await click('停止回复')
    await page.getByText('已停止').waitFor()
    await click('历史会话')
    assert.match(await records.first().innerText(), /3 条消息 · 有临时消息/)
    assert.deepEqual(errors, [])
    console.log('Edge · poi themes, live progress, query history, conversation history, persistence controls, drafts, errors, switches, model picker, keyboard, reduced motion, approval, offline preview and compact layout: OK')
  } finally { await browser.close() }
}
check().catch(error => { console.error(error); process.exitCode = 1 })
