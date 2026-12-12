import React, { useMemo, useState } from 'react'
import { IconButton } from './Presentation'

export const labels = {
  overview: '母港总览', account: '提督资料', resources: '资源', fleets: '舰队', ships: '舰娘',
  equipment: '装备', quests: '已接任务', questPage: '最近任务页', questRecords: '任务计数',
  repairs: '入渠', constructions: '建造', expeditions: '远征', maps: '海域', sortie: '出击',
  airbases: '基地航空队', items: '道具', history: '航海日志',
  catalog: '任务资料库', questPlan: '任务规划', fleetAnalysis: '舰队分析', inventory: '装备汇总',
  shipStatus: '舰娘状态', improvements: '全周改修', improvementToday: '今日改修', missions: '远征条件', routes: '海域路线',
}
const logs = { attack: '战斗', mission: '远征', createitem: '开发', createship: '建造', resource: '资源', retirement: '解体' }
const names = {
  ...labels, level: '等级', maxShips: '舰位上限', maxEquipment: '装备上限', equipmentIncludingExempt: '全部装备',
  questCapacity: '可接任务', activeQuests: '已接任务', fuel: '燃料', ammo: '弹药', bauxite: '铝土', steel: '钢材',
  buckets: '高速修复材', instantConstruction: '高速建造材', development: '开发资材', improvement: '改修资材',
  rank: '军衔编号', experience: '经验', sortieWins: '出击胜', sortieLosses: '出击败', practiceWins: '演习胜',
  practiceLosses: '演习败', successfulExpeditions: '远征成功', serverId: '服务器编号', nickname: '昵称', memberId: '会员 ID',
  id: '编号', masterId: '图鉴主数据 ID', name: '名称', type: '类型', hp: '耐久', maxHp: '最大耐久', locked: '锁定',
  active: '已装备', total: '总数', free: '空闲', levels: '改修 / 熟练度', fleet: '舰队', fleetId: '舰队编号',
  morale: '士气', assignedTo: '装备位置', proficiency: '熟练度', stars: '改修星数', slots: '装备栏', extraSlot: '补强增设',
  speed: '速力', luck: '运', asw: '对潜', los: '索敌', firepower: '火力', torpedo: '雷装', antiAir: '对空', armor: '装甲',
  repairMs: '入渠时长（毫秒）', eventTag: '活动札', eventArea: '海域', maxFuel: '燃料上限', maxAmmo: '弹药上限',
  condition: '达成条件', description: '说明', status: '状态', wikiId: '任务编号', estimatedGoals: '估计进度',
  nameZh: '中文名', conditionJa: '日文条件', prerequisites: '前置任务', rewards: '奖励',
  progressFlag: '进度标记', rewardMaterials: '资源奖励', observedAt: '记录时间', at: '时间', endsAt: '结束时间',
  gained: '收益', expedition: '远征', returnsAt: '返回时间', inSortie: '出击中', position: '位置', count: '数量',
  map: '海域', rankText: '评价', cleared: '已通关', difficulty: '难度', remaining: '剩余', note: '说明',
  remodelLevel: '改造等级', remodel: '改造', ship: '舰娘', inFleet: '编队中', inDock: '入渠中', sparkle: '闪',
  supplemental: '补充来源', together: '同海域候选', progress: '进度估算', missing: '还差',
  code: '海域编号', edges: '节点连线', special: '特殊条件', url: '攻略链接', members: '成员', critical: '大破',
  needSupply: '需补给', fatigue: '疲劳', repair: '入渠中', airPower: '制空值', min: '最低', max: '最高',
  basic: '基础', los33: '33 式索敌', number: '远征编号', flagshipLevel: '旗舰等级', totalLevel: '合计等级',
  requiredTypes: '必需舰种', minShips: '最少舰数', base: '基本收益', minutes: '耗时（分）',
  variant: '改修分支', weekdays: '开放日期', assistants: '辅助舰', assistantCount: '辅助舰数量', owned: '持有数',
  toSix: '改修至 ★6', toMax: '改修至 ★MAX', upgrade: '更新', cost: '消耗', materials: '材料',
  guaranteedDevelopment: '确保开发资材', screws: '改修资材', guaranteedScrews: '确保改修资材',
  result: '结果', node: '节点', drop: '掉落', method: '类型', recipe: '配方', modernization: '基础改造完成',
}

function Fields({ data }) {
  const entries = Object.entries(data).filter(([, v]) => v != null)
  return <div className="pg-fields">{entries.map(([key, v]) => {
    const title = Array.isArray(data) ? '#' + (Number(key) + 1) : names[key] || key
    if (typeof v === 'object' && !(Array.isArray(v) && v.every(item => typeof item !== 'object'))) {
      return <details key={key}><summary>{title}{v.name && typeof v.name === 'string' ? ' · ' + v.name : ''}</summary>
        <Fields data={v} /></details>
    }
    return <div key={key}><span>{title}</span><span>{Array.isArray(v) ? v.join(' / ') || '—' : v === true ? '是' : v === false ? '否' : String(v)}</span></div>
  })}</div>
}
function Summary({ data }) {
  const fields = Object.entries(data).filter(([key, value]) => !['source', 'section', 'note'].includes(key) && value != null)
  return <div className="pg-tiles">{fields.map(([key, value]) =>
    typeof value === 'object' ? <Summary key={key} data={value} /> :
      <div key={key}><span>{names[key] || key}</span><b>{String(value)}</b></div>)}</div>
}

function shortTitle(row, index, section) {
  const name = row.name ?? row.map ?? row.ship?.name ?? row.ship ?? row.wikiId ?? row.condition?.slice(0, 25) ?? row.at?.slice(11, 19) ??
    (section === 'fleets' ? '第 ' + row.id + ' 舰队' : labels[section] || row.type || row.result)
  return [row.wikiId || (row.id != null ? '#' + row.id : index + 1), typeof name === 'string' ? name : labels[section],
    row.level ? 'Lv. ' + row.level : '', row.status != null ? String(row.status) : '', row.at?.slice(0, 10)].filter(Boolean).join('  ')
}

export function Preview({ session, state, plugins }) {
  const [selectPlugin, setPlugin] = useState(plugins ? state.plugins.find(p => p.enabled && Object.keys(p.sections).length)?.id : '')
  const plugin = state.plugins.find(p => p.id === selectPlugin)
  const sections = plugin?.sections ?? labels
  const [section, setSection] = useState(Object.keys(sections)[0])
  const [search, setSearch] = useState('')
  const [historyType, setHistory] = useState('attack')
  const [refresh, setRefresh] = useState(0)
  const [pages, setPages] = useState([0])
  const offset = pages.at(-1)
  const result = useMemo(() => {
    try {
      if (selectPlugin && !plugin) return { note: '插件已卸载，请重新选择资料来源。' }
      const source = plugin ? { plugin: plugin.id } : { historyType }
      return session.readLocal({ section, search, offset, ...source, limit: 10 })
    }
    catch { return { note: '数据暂不可用，请先返回母港。' } }
  }, [session, selectPlugin, plugin, section, search, historyType, offset, state.revision, state.generation, refresh])
  const list = Array.isArray(result.items)
  const { note, error, source, plugin: id, label, version, section: category, items, nextOffset, total, offset: start, ...extra } = result
  return <div className="pg-page">
    <div className="pg-row"><h3>本地资料</h3><IconButton name="reload" label="重新读取" onClick={() => setRefresh(refresh + 1)} /></div>
    <div className="pg-hint">此页面仅在本地预览。发送消息后，GPT 可根据你的授权按需查询相关资料。</div>
    {source && <div className="pg-hint">{source}</div>}
    <select className="pg-origin" aria-label="资料来源" value={selectPlugin || ''} onChange={e => {
      const id = e.target.value
      setPlugin(id)
      setSection(Object.keys(state.plugins.find(p => p.id === id)?.sections || labels)[0])
      setSearch('')
      setPages([0])
    }}>
      <option value="">poi · 游戏资料</option>
      <optgroup label="第三方插件">
        {state.plugins.map(p => <option key={p.id} value={p.id} disabled={!Object.keys(p.sections).length}>
          {p.label} · {p.version}{p.enabled ? '' : '（未启用）'}
        </option>)}
      </optgroup>
    </select>
    {plugin && <div className="pg-hint">{plugin.description}</div>}
    {!plugin && <div className="pg-hint">无需安装其他插件。可在资料类型中查看任务规划、舰队分析和内置日志。</div>}
    <div className="pg-filters">
      <select aria-label="资料类型" value={section} onChange={e => { setSection(e.target.value); setSearch(''); setPages([0]) }}>
        {Object.entries(sections).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </select>
      {!plugin && section === 'history' && <select aria-label="日志类型" value={historyType} onChange={e => { setHistory(e.target.value); setPages([0]) }}>
        {Object.entries(logs).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </select>}
      {(list || plugin) && <input type="search" maxLength={80} aria-label="搜索资料" placeholder="日文原名或编号" value={search}
        onChange={e => { setSearch(e.target.value); setPages([0]) }} />}
    </div>
    {(note || error) && <p className="pg-hint">{note || error}</p>}
    {plugin && Object.keys(extra).length > 0 && <Fields data={extra}/>}
    {list ? <>
      <div className="pg-row">
        <span>{result.total ? (offset + 1) + '–' + (offset + result.items.length) + ' / ' + result.total : '暂无记录'}</span>
        <IconButton name="back" label="上一页" disabled={pages.length <= 1} onClick={() => setPages(pages.slice(0, -1))} />
        <IconButton name="arrow" label="下一页" disabled={result.nextOffset == null} onClick={() => setPages([...pages, result.nextOffset])} />
      </div>
      {result.items.map((row, i) => <details key={[section, historyType, search, offset, row.id, i].join(':')}>
        <summary>{shortTitle(row, offset + i, section) || plugin?.label}</summary>
        <Fields data={row} />
      </details>)}
    </> : plugin ? null : section === 'sortie' ? <Fields data={extra}/> : <Summary data={extra} />}
  </div>
}
