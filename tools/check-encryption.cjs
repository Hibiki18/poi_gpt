'use strict'

// Exercise the installed Electron and @electron/remote, including the IPC
// Buffer handoff. Run only our local fixture, with a disposable userData.
// Never start poi's own app, connect to a model, or open the game profile.
const fixture = require('./electron-test.cjs')

async function renderer() {
  const { ipcRenderer } = require('electron')
  try {
    const { createSession } = require('./src/session')
    const directory = path.resolve(__dirname, '../../profile/plugin')
    const store = {
      getState: () => ({ info: { basic: { api_member_id: '123' } }, misc: { canNotify: true }, plugins: [] }),
      subscribe: () => () => {},
    }
    const chat = createSession({
      config: new Map(), directory, store, events: window, version: '12.0.1',
      bridge: () => ({ connect: async () => {}, send: async () => '工作区模拟回复', close() {} }),
    })
    assert.equal(chat.snapshot().historyError, '')
    if (process.env.POI_TEST_PHASE === 'save') {
      assert.equal(chat.snapshot().persistent, false)
      chat.setVoyage(true)
      window.dispatchEvent(new CustomEvent('game.response', { detail: {
        path: '/kcsapi/api_req_mission/result', body: { api_quest_name: '模拟远征', api_clear_result: 1 },
      } }))
      assert.equal(chat.snapshot().voyageError, '')
      assert.equal(chat.snapshot().voyageCount, 1)
      assert.equal(chat.snapshot().persistent, false)
      chat.setPersistent(true)
      assert.equal(chat.snapshot().historyError, '')
      await chat.send('模拟问句')
      assert.equal(chat.snapshot().historyError, '')
      assert.equal(chat.snapshot().history[0].saved, true)
      for (const name of ['history', 'voyage']) {
        const folder = path.join(directory, name)
        for (const file of fs.readdirSync(folder)) {
          assert.doesNotMatch(fs.readFileSync(path.join(folder, file), 'utf8'), /模拟/)
        }
      }
    } else {
      assert.equal(chat.snapshot().restored, true)
      assert.equal(chat.readLocal({ section: 'history', historyType: 'mission' }).items[0].name, '模拟远征')
      chat.setVoyage(false)
      chat.clearVoyage()
      assert.equal(chat.snapshot().voyageCount, 0)
      assert.equal(chat.snapshot().persistent, true)
      assert.deepEqual(chat.snapshot().messages.map(m => m.text), ['模拟问句', '工作区模拟回复'])
      chat.setPersistent(false)
      chat.clearHistory()
      assert.equal(chat.snapshot().historyError, '')
      assert.equal(chat.snapshot().history.length, 0)
    }
    chat.dispose()
    ipcRenderer.send('fixture:result', { ok: true })
  } catch (error) { ipcRenderer.send('fixture:result', { error: error.message }) }
}

fixture({ renderer, phases: ['save', 'restore'], label: '@electron/remote · Windows safeStorage' })
