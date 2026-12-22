/**
 * 型號到貨風險判斷：計算（純函式，不連網、不存檔）
 *
 * 輸入：本期與上期的 LG 庫存表（型號層級數字）、未出貨訂單的交期歷程、（選填）本機上傳的集雅社出貨狀況
 * 輸出：每個型號 × 所選通路的數字、6 個紅黃綠燈、修正後預估、白話說明
 *
 * 型號一律「完全相等」比對（WT-SD250HB 與 WT-SD250HW 是不同型號）
 */

// ---- 雲端資料（Apps Script 整理後的型號層級數字） ----------------------------
export interface RiskMain {
  status: string | null; stock: number | null; dept: number | null; next_ship: string | null
  pending: number | null; ordered: number | null; ratio_m: number | null; ratio_n: number | null
  weekly: number | null; resupply: number | null; alloc: number[]
}
export interface RiskInv { avail: number; cy: number; sea: number; w: number[]; noeta: number; po: number }
export interface RiskPlan { oh: number | null; cy: number | null; sea: number | null; po: number | null; wh: number | null; w: number[] }
export interface RiskJys { total: number; stock: number; display: number; transit: number; orders: number; deduct: number; overdue: number; months: [string, number][] }
export interface RiskModelData {
  model: string
  m: RiskMain | null
  inv: RiskInv | null
  plan: RiskPlan | null
  /** 分配量：各通路保留量 */
  res: Record<string, number>
  jys: RiskJys | null
  /** 訂單狀況：各通路未出貨量（short＝已有訂單／缺貨，pending＝待出貨） */
  ch: Record<string, { short: number; pending: number }>
  /** 訂單狀況：各通路 × 發票日 已開發票數量 */
  invd: Record<string, Record<string, number>>
}
export interface RiskSnapshot { reportDate: string; sheetDate: string | null; weekDates: string[]; models: RiskModelData[] }
export interface RiskOrder {
  key: string; model: string; channel: string; qty: number
  subStatus: string | null; state: string | null; orderDate: string | null; appointment: string | null
  /** 每期的預計到貨日（有變動才記），與 reports 對應 */
  promised: string[]; reports: string[]
}

// ---- 本機上傳：集雅社出貨狀況 --------------------------------------------------
export interface ShipRow {
  store: string; model: string; shipNo: string; seq: string; status: string; back: string
  qty: number; orderNo: string; invoiceDate: string | null; eta: string | null; appointment: string | null
}
export interface ShipFile { date: string; name: string; rows: ShipRow[]; closed: { model: string; qty: number; date: string | null }[] }
export const isCancelled = (r: { orderNo: string }) => /^\s*(取消|延期過久)/.test(r.orderNo)

// ---- 結果 --------------------------------------------------------------------
export type Level = 'red' | 'yellow' | 'green' | 'na'
export type Stage = 'warehouse' | 'sea' | 'factory'
export const STAGE_TEXT: Record<Stage, string> = { warehouse: '已進倉', sea: '還沒進倉', factory: '還沒出廠' }
export type LightKey = 'stuck' | 'forecast' | 'grab' | 'delay' | 'gap' | 'slower'
export interface Light {
  key: LightKey; level: Level; title: string; detail: string
  /** 卡片上的關鍵數字（例如「32%」「288→210」），有警示時才有 */
  figure?: string
  /** 一句話白話說明（卡片用） */
  note?: string
}
export const LIGHT_TITLES: Record<LightKey, string> = {
  stuck: '貨卡住', forecast: '預估不準', grab: '搶貨', delay: '交期一直延', gap: '客訂缺口', slower: '新單變慢',
}
export interface DelayedOrder {
  key: string; model: string; channel: string; qty: number; orderDate: string | null
  history: { date: string; at: string; source: string }[]; appointment: string | null; postponed: number; overdue: boolean; state: string | null
}
export interface ModelRisk {
  model: string
  status: string | null
  channel: string
  // 供貨
  avail: number | null; sea: number | null; seaW: number[]; seaNoEta: number | null; po: number | null
  // 需求
  short: number; pending: number; shortSource: string; deptShort: number | null
  allocTotal: number; allocBy: [string, number][]
  // 集雅社自身
  jys: { stock: number; overdue: number; month: number; monthLabel: string | null; transit: number; gap: number } | null
  // 預估
  weeks: { date: string; qty: number; adjusted: number | null }[]
  accuracy: { predicted: number; actual: number; rate: number; from: string; to: string } | null
  nextShip: string | null; prevNextShip: string | null
  /** 比較基準那一期的日期 */
  prevDate: string | null
  /** LG 可用庫存＋海運中 */
  supply: number
  /** 比較期的第 1 週海運量 */
  prevW1: number | null
  /** 一句話結論 */
  headline: string
  // ---- 進倉／到貨判斷（給使用者看的白話版） ----
  /** 進倉狀態：已進倉（LG 有可用庫存）／還在海上／還沒出廠 */
  stage: Stage
  /** 總燈號：紅 > 黃 > 綠 */
  overall: Exclude<Level, 'na'>
  /** 為什麼是這個燈（白話，一條一句） */
  why: string[]
  /** 這個通路未出貨訂單最快的預計到貨日（今天以後最早的；都過了就是最晚的那天） */
  eta: string | null
  /** 有延過 → 可能再延 */
  etaMayDelay: boolean
  /** 比較那一期說會給這個通路的貨，現在到哪了（已送到／在倉庫等出貨／還沒到／少掉） */
  track: { from: string; promised: number; delivered: number; waiting: number; remaining: number; cut: number } | null
  /** 已進倉時，LG 倉庫保留給集雅社（分配量的「百貨」）、扣掉已排出貨的單之後，還能補缺貨的台數；還沒進倉是 0 */
  reserved: number
  /** 保留給集雅社的總台數（含已排出貨的單） */
  reservedTotal: number
  /** 表上有排給集雅社，但全台海上、工廠下單都是 0，看不到貨從哪裡來 */
  noSource: boolean
  /** 表上說會拿到（集雅社，各週合計） */
  plan: number
  /** 實際可能拿到（沒有上次資料就等於 plan） */
  likely: number
  /** 補充（灰色小字） */
  notes: string[]
  lights: Light[]
  reds: number; yellows: number
  delayed: DelayedOrder[]
  text: string
}

export const DEFAULT_CHANNEL = '集雅社'
const DAY = 86400000
const t = (iso: string) => Date.parse(iso + 'T00:00:00Z')
export const md = (iso: string | null | undefined) => (iso ? `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}` : '')
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
/** LG 分配量（ReservedQty）裡的「百貨」通路就是集雅社 */
const JYS_RES = '百貨'
const pct = (x: number) => `${Math.round(x * 100)}%`
/** 約略台數：33 → 30 多台、8 → 不到 10 台；不出現小數或百分比 */
export function approxQty(n: number): string {
  if (n <= 0) return '可能拿不到'
  if (n < 10) return '不到 10 台'
  if (n % 10 === 0) return `${n} 台左右`
  return `${Math.floor(n / 10) * 10} 多台`
}
const CN_MONTH = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二']

/** 集雅社「本月受訂」：欄名有「本月」優先，否則找與快照同月份的「十二月受訂量」，都沒有取第一個月份欄 */
export function monthOrders(jys: RiskJys, reportDate: string): { label: string | null; qty: number } {
  const m = Number(reportDate.slice(5, 7))
  const hit = jys.months.find(([l]) => l.includes('本月')) ?? jys.months.find(([l]) => l.startsWith(CN_MONTH[m - 1] + '月')) ?? jys.months[0]
  return hit ? { label: hit[0], qty: hit[1] } : { label: null, qty: 0 }
}

/** 所有出現過的通路（訂單、分配量），集雅社排第一 */
export function listChannels(snap: RiskSnapshot | null): string[] {
  const s = new Set<string>([DEFAULT_CHANNEL])
  for (const m of snap?.models ?? []) for (const k of [...Object.keys(m.ch), ...Object.keys(m.invd)]) s.add(k)
  return [...s]
}

/** 出貨狀況檔：缺貨＝還沒開發票、沒有被取消的單（負數一併加總抵銷） */
export function shipShort(file: ShipFile, model: string) {
  let short = 0
  for (const r of file.rows) if (r.model === model && !r.invoiceDate && !isCancelled(r)) short += r.qty
  return short
}

/**
 * 交期歷程：雲端每期的預計到貨日 + 本機出貨狀況的預計到貨日（同一張單：LG 訂單編號-項次 ＝ 出貨單號-順序）
 * 往後延一次算一次；約定到貨日空白且已經超過最早的預計日 → 也算延誤
 */
export function delayedOrders(orders: RiskOrder[], ships: ShipFile[], model: string, channel: string, today: string): DelayedOrder[] {
  const out: DelayedOrder[] = []
  const useShips = channel === DEFAULT_CHANNEL
  for (const o of orders) {
    if (o.model !== model || o.channel !== channel) continue
    // 所有觀察（LG 各期 + 出貨狀況各檔）依日期排序，連續相同的預計日只留第一次
    const seen = o.promised.map((d, i) => ({ date: d, at: o.reports[i] ?? '', source: 'LG 庫存表', appointment: undefined as string | null | undefined }))
    if (useShips) {
      for (const f of ships) {
        const r = f.rows.find((x) => `${x.shipNo}-${x.seq}` === o.key && x.model === model)
        if (r?.eta) seen.push({ date: r.eta, at: f.date, source: '出貨狀況', appointment: r.appointment })
      }
    }
    seen.sort((a, b) => a.at.localeCompare(b.at))
    const history: DelayedOrder['history'] = []
    // 約定到貨日：出貨狀況比 LG 最新一期還新時，以出貨狀況為準
    const lgLatest = o.reports[o.reports.length - 1] ?? ''
    let appointment = o.appointment
    // 只記「往後延」：比之前看過的日期都晚才算一次（LG 偶爾把日期改回較早的值，不當成新的一次）
    for (const s of seen) {
      const last = history[history.length - 1]?.date
      if (!last || t(s.date) > t(last)) history.push({ date: s.date, at: s.at, source: s.source })
      if (s.appointment !== undefined && s.at > lgLatest) appointment = s.appointment
    }
    let postponed = 0
    for (let i = 1; i < history.length; i++) if (t(history[i].date) > t(history[i - 1].date)) postponed++
    const first = history[0]?.date
    const overdue = !appointment && !!first && t(first) < t(today)
    out.push({ key: o.key, model, channel, qty: o.qty, orderDate: o.orderDate, history, appointment, postponed, overdue, state: o.state })
  }
  return out.sort((a, b) => b.postponed - a.postponed || Number(b.overdue) - Number(a.overdue) || b.qty - a.qty)
}

export interface RiskInput {
  cur: RiskSnapshot
  prev: RiskSnapshot | null
  orders: RiskOrder[]
  ships: ShipFile[]
  channel: string
  /** yyyy-mm-dd（台灣日期） */
  today: string
}

export function computeModel(model: string, inp: RiskInput, idx?: { cur: Map<string, RiskModelData>; prev: Map<string, RiskModelData> }): ModelRisk {
  const { cur, prev, channel } = inp
  const c = idx ? idx.cur.get(model) : cur.models.find((x) => x.model === model)
  const p = prev ? (idx ? idx.prev.get(model) : prev.models.find((x) => x.model === model)) : undefined
  /** 比較基準那一期（約兩週前）的名稱，例如「11/28 那期」 */
  const pl = prev ? `${md(prev.reportDate)} 那期` : '上期'
  const isJys = channel === DEFAULT_CHANNEL
  const lights: Light[] = []
  const say: string[] = []

  // ---- 供貨 ----
  const inv = c?.inv ?? null
  const avail = inv ? inv.avail : null
  const sea = inv ? inv.sea : null

  // ---- 需求 ----
  let short = c?.ch[channel]?.short ?? 0
  const pending = c?.ch[channel]?.pending ?? 0
  let shortSource = `${md(cur.reportDate)} LG 訂單狀況`
  const latestShip = isJys ? [...inp.ships].filter((f) => f.date > cur.reportDate).sort((a, b) => b.date.localeCompare(a.date))[0] : undefined
  if (latestShip) { short = shipShort(latestShip, model); shortSource = `${md(latestShip.date)} 集雅社出貨狀況` }
  const allocBy = Object.entries(c?.res ?? {}).sort((a, b) => b[1] - a[1])
  const allocTotal = sum(allocBy.map((x) => x[1]))

  // ---- 預估 ----
  const alloc = c?.m?.alloc ?? []
  let accuracy: ModelRisk['accuracy'] = null
  if (isJys && prev && p?.m) {
    const from = prev.reportDate, to = cur.reportDate
    const predicted = sum(prev.weekDates.map((d, i) => (t(d) >= t(from) && t(d) < t(to) ? p.m!.alloc[i] ?? 0 : 0)))
    const actual = sum(Object.entries(c?.invd[channel] ?? {}).filter(([d]) => t(d) >= t(from) && t(d) < t(to)).map(([, q]) => q))
    if (predicted > 0) accuracy = { predicted, actual, rate: actual / predicted, from, to }
  }
  const weeks = cur.weekDates.map((d, i) => ({ date: d, qty: isJys ? alloc[i] ?? 0 : 0, adjusted: isJys && accuracy ? Math.round((alloc[i] ?? 0) * accuracy.rate) : null }))

  // 1. 預估不準
  if (!isJys) lights.push({ key: 'forecast', level: 'na', title: LIGHT_TITLES.forecast, detail: '庫存表的預估分配量只有集雅社' })
  else if (!prev) lights.push({ key: 'forecast', level: 'na', title: LIGHT_TITLES.forecast, detail: '還沒有上一期庫存表可以比對' })
  else if (!accuracy) lights.push({ key: 'forecast', level: 'na', title: LIGHT_TITLES.forecast, detail: `${pl}沒有預估 ${md(prev.reportDate)}～${md(cur.reportDate)} 之間到貨` })
  else {
    const r = accuracy.rate
    const level: Level = r < 0.5 ? 'red' : r < 0.8 ? 'yellow' : 'green'
    lights.push({ key: 'forecast', level, title: LIGHT_TITLES.forecast, detail: `${pl}預估 ${accuracy.predicted} 台，${md(accuracy.from)}～${md(accuracy.to)} 實際開發票 ${accuracy.actual} 台（達成 ${pct(r)}）`,
      figure: `只到 ${pct(r)}`, note: `說會到 ${accuracy.predicted} 台，實際到 ${accuracy.actual} 台` })
  }

  // 2. 貨卡住：兩期都在海運中、第 1 週都有量、減少不到 30%
  const pw1 = p?.inv?.w[0] ?? 0, cw1 = inv?.w[0] ?? 0
  if (!inv || !p?.inv || (!(p.inv.sea > 0) && !(inv.sea > 0))) {
    lights.push({ key: 'stuck', level: 'na', title: LIGHT_TITLES.stuck, detail: !p?.inv ? '沒有上一期的海運資料' : '兩期都沒有海運中的貨' })
  } else if (pw1 > 0 && cw1 > 0 && (pw1 - cw1) / pw1 < 0.3) {
    lights.push({ key: 'stuck', level: 'red', title: LIGHT_TITLES.stuck, detail: `第 1 週到港：${pl} ${pw1} 台 → 本期 ${cw1} 台（只少 ${pct((pw1 - cw1) / pw1)}），兩期都說下週到`,
      figure: `${pw1}→${cw1}`, note: `兩週前就說下週到，現在還在海上` })
  } else if (p.inv.sea > 0 && inv.sea > 0 && (p.inv.sea - inv.sea) / p.inv.sea < 0.3) {
    lights.push({ key: 'stuck', level: 'yellow', title: LIGHT_TITLES.stuck, detail: `海運中：${pl} ${p.inv.sea} 台 → 本期 ${inv.sea} 台，減少不多`,
      figure: `${p.inv.sea}→${inv.sea}`, note: '海運中的貨減少不多，到港可能延後' })
  } else {
    lights.push({ key: 'stuck', level: 'green', title: LIGHT_TITLES.stuck, detail: `海運中：${pl} ${p.inv.sea} 台 → 本期 ${inv.sea} 台` })
  }

  // 3. 搶貨：各通路分配合計 > 可用庫存 + 海運中
  const supply = (avail ?? 0) + (sea ?? 0)
  if (!allocTotal) lights.push({ key: 'grab', level: 'na', title: LIGHT_TITLES.grab, detail: '沒有通路分配量' })
  else if (allocTotal > supply) lights.push({ key: 'grab', level: 'red', title: LIGHT_TITLES.grab, detail: `各通路分配合計 ${allocTotal} 台 > 可用庫存＋海運中 ${supply} 台`, figure: `${allocTotal}>${supply}`, note: `各通路要 ${allocTotal} 台，LG 只有 ${supply} 台` })
  else if (allocTotal > (avail ?? 0)) lights.push({ key: 'grab', level: 'yellow', title: LIGHT_TITLES.grab, detail: `分配合計 ${allocTotal} 台，要等海運中的貨才夠（可用庫存 ${avail ?? 0} 台）`, figure: `${allocTotal}>${avail ?? 0}`, note: '要等海運到港才夠分' })
  else lights.push({ key: 'grab', level: 'green', title: LIGHT_TITLES.grab, detail: `分配合計 ${allocTotal} 台，可用庫存 ${avail ?? 0} 台足夠` })

  // 4. 交期一直延
  const delayed = delayedOrders(inp.orders, inp.ships, model, channel, inp.today)
  const worst = delayed[0]
  const hard = delayed.filter((o) => o.postponed >= 2 || o.overdue)
  if (!delayed.length) lights.push({ key: 'delay', level: 'na', title: LIGHT_TITLES.delay, detail: '沒有未出貨的訂單' })
  else if (hard.length) {
    const o = hard[0]
    lights.push({ key: 'delay', level: 'red', title: LIGHT_TITLES.delay, detail: `${hard.length} 張單：預計到貨 ${o.history.map((h) => md(h.date)).join(' → ')}${o.appointment ? '' : '，約定到貨日空白'}${o.overdue ? '、已超過原預計日' : ''}`,
      figure: o.postponed ? `延 ${o.postponed} 次` : `${hard.length} 張`, note: `${hard.length} 張單 ${sum(hard.map((x) => x.qty))} 台${o.appointment ? '' : '，沒有約定到貨日'}` })
  } else if (worst.postponed === 1) lights.push({ key: 'delay', level: 'yellow', title: LIGHT_TITLES.delay, detail: `${delayed.filter((o) => o.postponed === 1).length} 張單延後過 1 次`, figure: '延 1 次', note: `${delayed.filter((o) => o.postponed === 1).length} 張單延後過一次` })
  else lights.push({ key: 'delay', level: 'green', title: LIGHT_TITLES.delay, detail: `${delayed.length} 張未出貨訂單，交期沒有延後` })

  // 5. 客訂缺口（集雅社自身）
  let jys: ModelRisk['jys'] = null
  if (c?.jys) {
    const mo = monthOrders(c.jys, cur.reportDate)
    const gap = c.jys.overdue + mo.qty - (c.jys.stock + c.jys.transit)
    jys = { stock: c.jys.stock, overdue: c.jys.overdue, month: mo.qty, monthLabel: mo.label, transit: c.jys.transit, gap }
  }
  if (!isJys || !jys) lights.push({ key: 'gap', level: 'na', title: LIGHT_TITLES.gap, detail: isJys ? '集雅社庫存沒有這個型號' : '只計算集雅社' })
  else lights.push({ key: 'gap', level: jys.gap > 0 ? 'red' : 'green', title: LIGHT_TITLES.gap, detail: `（逾期受訂 ${jys.overdue}＋本月受訂 ${jys.month}）−（備貨 ${jys.stock}＋採購在途 ${jys.transit}）＝ ${jys.gap}`,
    ...(jys.gap > 0 ? { figure: `差 ${jys.gap}`, note: `客人訂了 ${jys.overdue + jys.month} 台，手上加在途只有 ${jys.stock + jys.transit} 台` } : {}) })

  // 6. 新單變慢
  const nextShip = c?.m?.next_ship ?? null, prevNextShip = p?.m?.next_ship ?? null
  if (!nextShip || !prevNextShip) lights.push({ key: 'slower', level: 'na', title: LIGHT_TITLES.slower, detail: nextShip ? `${pl}沒有新下單預計可出貨日` : '沒有新下單預計可出貨日' })
  else {
    const diff = (t(nextShip) - t(prevNextShip)) / DAY
    const level: Level = diff >= 7 ? 'red' : diff > 0 ? 'yellow' : 'green'
    lights.push({ key: 'slower', level, title: LIGHT_TITLES.slower, detail: `新下單預計可出貨日：${md(prevNextShip)} → ${md(nextShip)}${diff > 0 ? `（晚 ${diff} 天）` : ''}`,
      ...(diff > 0 ? { figure: `晚 ${diff} 天`, note: `現在下單 ${md(nextShip)} 才出貨（原本 ${md(prevNextShip)}）` } : {}) })
  }

  // ---- 白話說明 ----
  const L = Object.fromEntries(lights.map((l) => [l.key, l])) as Record<LightKey, Light>
  const firstWeek = weeks.findIndex((w) => w.qty > 0)
  if (isJys && firstWeek >= 0) {
    const w = weeks[firstWeek]
    let s = `庫存表預估 ${md(w.date)} 那週分給集雅社 ${w.qty} 台`
    if (accuracy && accuracy.rate < 0.8) s += `，但${pl}預估 ${accuracy.predicted} 台只到 ${accuracy.actual} 台（約 ${pct(accuracy.rate)}），實際可能只到約 ${w.adjusted} 台`
    else if (accuracy) s += `，${pl}預估 ${accuracy.predicted} 台到了 ${accuracy.actual} 台（約 ${pct(accuracy.rate)}），預估大致可信`
    say.push(s + '。')
  } else if (isJys && accuracy && accuracy.rate < 0.8) {
    say.push(`${pl}預估 ${accuracy.predicted} 台只到 ${accuracy.actual} 台（約 ${pct(accuracy.rate)}）。`)
  } else if (isJys && c?.m) say.push('庫存表目前沒有預估集雅社的到貨。')
  if (L.stuck.level === 'red') say.push(`海運中還有 ${sea} 台，兩期都顯示第 1 週到，可能卡住。`)
  else if (L.stuck.level === 'yellow') say.push(`海運中還有 ${sea} 台，比${pl}減少不多，到港可能延後。`)
  if (L.grab.level === 'red') say.push(`各通路分配合計 ${allocTotal} 台，大於 ${supply} 台，會搶貨。`)
  if (short > 0) say.push(`${channel}目前缺貨 ${short} 台${pending > 0 ? `（另有 ${pending} 台已配貨待出貨）` : ''}。`)
  if (L.delay.level === 'red') say.push(`有 ${hard.length} 張單交期一直延（${hard[0].history.map((h) => md(h.date)).join(' → ')}）${hard[0].appointment ? '' : '，還沒有約定到貨日'}。`)
  if (isJys && jys && jys.gap > 0) say.push(`集雅社客訂缺口約 ${jys.gap} 台：逾期受訂 ${jys.overdue}＋本月受訂 ${jys.month}，扣掉備貨 ${jys.stock}、採購在途 ${jys.transit} 還不夠。`)
  if (L.slower.level === 'red' || L.slower.level === 'yellow') say.push(`現在下新單要等到 ${md(nextShip)} 才能出貨（${pl}是 ${md(prevNextShip)}）。`)
  if (!say.length) say.push('目前沒有明顯風險。')

  // 一句話結論：缺多少、近期會到多少
  const nearQty = sum(weeks.map((w) => w.qty))
  const nearAdj = accuracy ? sum(weeks.map((w) => w.adjusted ?? 0)) : null
  const parts: string[] = []
  parts.push(short > 0 ? `${channel}缺 ${short} 台` : `${channel}目前不缺貨`)
  if (isJys && nearQty > 0) parts.push(nearAdj !== null && nearAdj < nearQty * 0.8 ? `庫存表說會分到 ${nearQty} 台，實際可能只到約 ${nearAdj} 台` : `庫存表說會分到 ${nearQty} 台`)
  else if (isJys && short > 0) parts.push('庫存表還沒排到貨')
  else if (!isJys && short > 0) parts.push(`LG 可用＋海運共 ${supply} 台，各通路要 ${allocTotal} 台`)
  const headline = parts.join('，') + '。'

  // ---- 進倉／到貨判斷 ----
  const stage: Stage = (avail ?? 0) > 0 ? 'warehouse' : (sea ?? 0) > 0 ? 'sea' : 'factory'
  const prevSea = p?.inv?.sea ?? 0
  // 卡住：兩期都在海上（本期還沒進倉）、海運中減少不到 3 成
  const stuck = stage === 'sea' && prevSea > 0 && (sea ?? 0) > 0 && (prevSea - (sea ?? 0)) / prevSea < 0.3
  // 分配量的「百貨」就是集雅社：已進倉時，這些是倉庫裡已經保留給集雅社的貨（還沒進倉時只是對海上貨的預留，不算）
  const reservedTotal = isJys && stage === 'warehouse' ? sum(Object.entries(c?.res ?? {}).filter(([k]) => k === JYS_RES || k.includes(DEFAULT_CHANNEL)).map(([, q]) => q)) : 0
  // 已排出貨（待出貨）的單先用掉保留量，剩下的才能補缺貨
  const reserved = Math.max(0, reservedTotal - pending)
  const plan = isJys ? reserved + nearQty : 0
  // 比較那一期說會來的貨，現在到哪了：已開發票＋新增待出貨（已進倉）＋還排在原本期間內的，剩下的就是少掉的
  let track: ModelRisk['track'] = null
  if (isJys && prev && p?.m) {
    const from = prev.reportDate, last = prev.weekDates[prev.weekDates.length - 1]
    const promised = sum(prev.weekDates.map((d, i) => (t(d) >= t(from) ? p.m!.alloc[i] ?? 0 : 0)))
    if (promised > 0 && last) {
      const delivered = sum(Object.entries(c?.invd[channel] ?? {}).filter(([d]) => t(d) >= t(from) && t(d) < t(cur.reportDate)).map(([, q]) => q))
      const waiting = Math.max(reservedTotal, (c?.ch[channel]?.pending ?? 0) - (p.ch[channel]?.pending ?? 0), 0)
      const remaining = sum(cur.weekDates.map((d, i) => (t(d) <= t(last) ? alloc[i] ?? 0 : 0)))
      track = { from, promised, delivered, waiting, remaining, cut: Math.max(0, promised - delivered - waiting - remaining) }
    }
  }
  const keptRate = track ? (track.promised - track.cut) / track.promised : 1
  // 有「預估 vs 實際」就用它打折；沒有時（那段期間預估 0 台）看上次說的貨少了多少，少超過 2 成才打折
  // 過去到得比表上多時不加碼，最多就是表上的量
  // 倉庫已保留的不打折；之後每週排到的照過去的情況打折
  const likely = isJys ? reserved + Math.min(nearQty, nearAdj ?? (keptRate < 0.8 ? Math.round(nearQty * keptRate) : nearQty)) : 0
  const noSource = isJys && nearQty > 0 && !!inv && inv.sea === 0 && inv.po === 0 && inv.noeta === 0 && inv.cy === 0 && inv.avail + reserved < plan
  const maxPost = Math.max(0, ...delayed.map((o) => o.postponed))
  const lastDates = delayed.map((o) => o.history[o.history.length - 1]?.date).filter((d): d is string => !!d).sort()
  // 最快到貨日：各張單目前的預計到貨日中，今天以後最早的一天；都已經過了就用最晚的那天
  const future = lastDates.filter((d) => d >= inp.today)
  const eta = future.length ? future[0] : lastDates.length ? lastDates[lastDates.length - 1] : null
  // 燈號：紅 > 黃 > 綠。已進倉（LG 倉庫有貨）時，到貨日改期只是排送貨，最多黃燈
  const why: string[] = []
  const inWh = stage === 'warehouse'
  if (stuck) why.push('貨卡在海上')
  if (!inWh && maxPost >= 2) why.push(`到貨日改了 ${maxPost} 次`)
  if (!inWh && isJys && short > 0 && plan > 0 && likely < short) why.push('可能拿到的比缺的少')
  if (!inWh && isJys && short > 0 && plan === 0) why.push('表上還沒排到集雅社')
  if (inWh && isJys && short > 0 && likely < short) why.push('倉庫有貨，但保留給集雅社的不夠')
  let overall: ModelRisk['overall']
  if (why.length) overall = 'red'
  else if (stage === 'sea' || maxPost >= 1 || (stage === 'factory' && short > 0)) {
    overall = 'yellow'
    if (stage === 'sea') why.push(prev && p?.inv ? '還在海上，有在減少' : '還在海上')
    if (maxPost >= 1) why.push(inWh ? `貨已進倉，但到貨日改過 ${maxPost} 次` : '到貨日改過 1 次')
    if (stage === 'factory' && short > 0) why.push('還沒出廠')
  } else if (noSource) {
    overall = 'yellow'
    why.push('後面的貨還沒著落')
  } else overall = 'green'
  if (overall === 'green') why.push(stage === 'warehouse' ? 'LG 倉庫有貨' : `${channel}沒有缺貨`)

  const notes: string[] = []
  if (stuck && prev) notes.push(`${md(prev.reportDate)} 到 ${md(cur.reportDate)}，貨一直在海上沒進倉（全台 ${prevSea} 台 → ${sea} 台）`)
  const worstOrder = delayed[0]
  if (worstOrder && worstOrder.postponed > 0) notes.push(`到貨日已經改了 ${worstOrder.postponed} 次：${worstOrder.history.map((h) => md(h.date)).join(' → ')}${worstOrder.appointment ? '' : '，還沒約定到貨日'}`)
  if (short > 0) notes.push(`${channel}客人已下單、還沒出貨 ${short} 台${pending > 0 ? `（另 ${pending} 台已排出貨）` : ''}`)
  if (allocTotal > supply && !(isJys && reserved > 0 && reserved >= short)) notes.push(`各通路總共要 ${allocTotal} 台，全台只有 ${supply} 台，${channel}不一定拿得到`)
  if (noSource) notes.push(reserved > 0 ? `表上說會給集雅社 ${plan} 台（含倉庫已保留 ${reserved} 台），後面的 ${nearQty} 台：海上和工廠下單都是 0，看不到從哪裡來，可能會再延` : `表上說會給集雅社 ${plan} 台，但全台只剩倉庫 ${inv!.avail} 台，海上和工廠下單都是 0，看不到後面的貨從哪裡來，可能會再延`)
  if (isJys && jys && jys.gap > 0) notes.push(`集雅社客訂還差 ${jys.gap} 台：逾期 ${jys.overdue} 台＋本月 ${jys.month} 台，扣掉備貨 ${jys.stock} 台、在途 ${jys.transit} 台`)
  if (nextShip && prevNextShip && t(nextShip) > t(prevNextShip)) notes.push(`現在下新單，最快 ${md(nextShip)} 才能出貨（${md(prev!.reportDate)} 時是 ${md(prevNextShip)}）`)
  else if (nextShip) notes.push(`現在下新單，最快 ${md(nextShip)} 能出貨`)

  const reds = lights.filter((l) => l.level === 'red').length
  const yellows = lights.filter((l) => l.level === 'yellow').length
  return {
    model, status: c?.m?.status ?? null, channel,
    avail, sea, seaW: inv?.w ?? [], seaNoEta: inv ? inv.noeta : null, po: inv ? inv.po : null,
    short, pending, shortSource, deptShort: c?.m?.ordered ?? null, allocTotal, allocBy,
    jys: isJys ? jys : null, weeks: isJys ? weeks : [], accuracy, nextShip, prevNextShip, prevDate: prev?.reportDate ?? null, supply, prevW1: p?.inv ? pw1 : null, headline,
    stage, overall, why, eta, etaMayDelay: maxPost > 0, track, reserved, reservedTotal, noSource, plan, likely, notes,
    lights, reds, yellows, delayed, text: say.join(''),
  }
}

/** 全部型號：只列出有缺貨或有警示的，依風險排序（紅燈多 → 黃燈多 → 缺貨多） */
export function computeAll(inp: RiskInput): ModelRisk[] {
  const idx = { cur: new Map(inp.cur.models.map((m) => [m.model, m])), prev: new Map((inp.prev?.models ?? []).map((m) => [m.model, m])) }
  const out: ModelRisk[] = []
  for (const m of inp.cur.models) {
    const r = computeModel(m.model, inp, idx)
    if (r.short > 0 || r.reds > 0 || r.yellows > 0) out.push(r)
  }
  const rank = { red: 0, yellow: 1, green: 2 } as const
  // 紅燈排最前面；同燈號依缺貨多 → 舊的燈號數
  return out.sort((a, b) => rank[a.overall] - rank[b.overall] || b.short - a.short || b.reds - a.reds || a.model.localeCompare(b.model))
}

/** 交期延後清單（延後 1 次以上或逾期未約定）：全部型號 */
export function delayList(inp: RiskInput): DelayedOrder[] {
  const models = [...new Set(inp.orders.filter((o) => o.channel === inp.channel).map((o) => o.model))]
  return models.flatMap((m) => delayedOrders(inp.orders, inp.ships, m, inp.channel, inp.today)).filter((o) => o.postponed > 0 || o.overdue)
    .sort((a, b) => b.postponed - a.postponed || Number(b.overdue) - Number(a.overdue) || a.model.localeCompare(b.model))
}

/** 已取消清單（出貨狀況訂單編號開頭「取消」「延期過久」）：同一張單只列最新一份檔案 */
export function cancelledList(ships: ShipFile[]): (ShipRow & { file: string })[] {
  const seen = new Set<string>()
  const out: (ShipRow & { file: string })[] = []
  for (const f of [...ships].sort((a, b) => b.date.localeCompare(a.date))) {
    for (const r of f.rows) {
      if (!isCancelled(r)) continue
      const k = `${r.shipNo}-${r.seq}`
      if (seen.has(k)) continue
      seen.add(k)
      out.push({ ...r, file: f.date })
    }
  }
  return out
}
