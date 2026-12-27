/**
 * 貨況：到貨與到貨判斷合在一頁
 * - 每週庫存表的「預計到店日（集雅社分配量）」：分類按鈕 → 各週到貨總量 → 依分類分組的型號清單
 * - 到貨判斷（LG 庫存表雲端同步）：每個型號前面的紅黃綠燈；「缺貨／紅燈／黃燈」篩選
 * - 點開型號：同一張卡片先看各週到貨，接著看判斷（答案框、流程、進度條、兩格數字、補充）
 * - 兩份資料不是同一期時，在頁首提醒
 */
import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import { useUserId } from '../auth/AuthProvider'
import { Icon, SettingsButton, STICKY_SEARCH_H, StickySearch, TabHeader } from '../components/ui'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { HeatCell, NewEolChip, StatusChip, WeekBars } from '../components/StockCharts'
import { CATEGORY_LABEL, CATEGORY_ORDER, stockCategory, type StockCategory } from '../stock/categories'
import { StaleNotice } from '../components/StaleNotice'
import { RiskDetail, statusLine } from '../components/RiskDetail'
import { RiskTools } from '../components/RiskTools'
import { refreshRisk, todayTw, useRisk, useShipFiles, type RiskData } from '../stock/risk'
import { computeAll, DEFAULT_CHANNEL, listChannels, md, type ModelRisk, type RiskInput } from '../stock/riskCalc'
import { becameDiscontinued, firstArrival, modelKey, refreshStock, shortDate, total, useStock, useStockPhase, type StockRow } from '../stock/stock'

export function StockPage() {
  const userId = useUserId()
  const nav = useNavigate()
  const { state, data } = useStock(userId)
  const phase = useStockPhase()
  const [sp, setSp] = useSearchParams()
  // 舊的到貨判斷網址會轉到這裡：?m=型號 直接打開那一張
  const [q, setQ] = useState(() => sp.get('m') ?? '')
  const [all, setAll] = useState(false)
  const [open, setOpen] = useState<string | null>(() => sp.get('m'))
  const channel = sp.get('ch') || DEFAULT_CHANNEL
  const fParam = sp.get('f')
  const light: Light | null = fParam === 'short' || fParam === 'red' || fParam === 'yellow' ? fParam : null
  const setParams = (f: Light | null, ch: string) => {
    const n: Record<string, string> = {}
    if (f) n.f = f
    if (ch !== DEFAULT_CHANNEL) n.ch = ch
    setSp(n, { replace: true })
  }

  // 到貨判斷（沒有權限或還沒資料時，頁面照樣只顯示到貨）
  const risk = useRisk(userId)
  const ships = useShipFiles(userId)
  const today = todayTw()
  const rd = risk.state === 'ready' ? risk.data : null
  const input: RiskInput | null = useMemo(
    () => (rd?.cur ? { cur: rd.cur, prev: rd.prev, orders: rd.orders, ships, channel, today } : null),
    [rd, ships, channel, today],
  )
  const riskAll = useMemo(() => (input ? computeAll(input) : []), [input])
  const riskOf = useMemo(() => new Map(riskAll.map((r) => [modelKey(r.model), r])), [riskAll])
  const channels = useMemo(() => listChannels(rd?.cur ?? null), [rd])
  const [cat, setCat] = useState<StockCategory | 'all'>('all')
  // 分類分組：預設收合，點標題才展開
  const [eolOpen, setEolOpen] = useState(false)
  const [expanded, setExpanded] = useState<Set<StockCategory>>(new Set())
  const toggleGroup = (c: StockCategory) => setExpanded((x) => { const n = new Set(x); if (n.has(c)) n.delete(c); else n.add(c); return n })

  // 產品知識庫的名稱與分類（冷氣「室外機/室內機」拆開對應）
  const catalog = useLiveQuery(async () => {
    const m = new Map<string, { name: string | null; category: string | null }>()
    for (const p of await db.catalog_products.toArray()) {
      if (!p.is_active) continue
      for (const part of p.model_code.split('/')) m.set(modelKey(part), { name: p.display_name ?? null, category: p.category ?? null })
    }
    return m
  }, [])

  const weeks = data?.weekDates ?? []
  // 到貨表沒有、但到貨判斷有的型號也列進來（各週到貨都是 0）
  const items = useMemo(() => {
    const xs = data?.items ?? []
    if (!riskAll.length) return xs
    const have = new Set(xs.map((r) => modelKey(r.model)))
    const extra: StockRow[] = riskAll.filter((r) => !have.has(modelKey(r.model)) && (r.short > 0 || r.overall !== 'green'))
      .map((r) => ({ model: r.model, status: null, next_ship: null, arrivals: weeks.map(() => 0) }))
    return extra.length ? [...xs, ...extra] : xs
  }, [data, riskAll, weeks])
  const matchLight = (r: StockRow, f: Light) => {
    const x = riskOf.get(modelKey(r.model))
    return !!x && (f === 'short' ? x.short > 0 : x.overall === f)
  }
  const shortList = useMemo(() => riskAll.filter((r) => r.short > 0), [riskAll])
  const lightCounts = { short: shortList.length, red: riskAll.filter((r) => r.overall === 'red').length, yellow: riskAll.filter((r) => r.overall === 'yellow').length }
  const incoming = useMemo(() => items.filter((r) => total(r) > 0), [items])
  const key = modelKey(q)
  const catOf = useMemo(() => {
    const m = new Map<string, StockCategory>()
    for (const r of items) m.set(r.model, stockCategory(r.model, catalog?.get(modelKey(r.model))?.category))
    return m
  }, [items, catalog])
  // 先依搜尋／範圍篩選，再算各分類數量；選了分類只看該分類
  const base = useMemo(
    () => (key ? items.filter((r) => modelKey(r.model).includes(key)) : light ? items.filter((r) => matchLight(r, light)) : all ? items : incoming),
    [items, incoming, key, all, light, riskOf],
  )
  const counts = useMemo(() => {
    const c = new Map<StockCategory, number>()
    for (const r of base) c.set(catOf.get(r.model)!, (c.get(catOf.get(r.model)!) ?? 0) + 1)
    return c
  }, [base, catOf])
  const activeCat = cat !== 'all' && counts.has(cat) ? cat : 'all'
  const list = useMemo(() => {
    const xs = activeCat === 'all' ? base : base.filter((r) => catOf.get(r.model) === activeCat)
    return [...xs].sort((a, b) => {
      if (light) {
        const la = LEVEL[riskOf.get(modelKey(a.model))?.overall ?? 'green'], lb = LEVEL[riskOf.get(modelKey(b.model))?.overall ?? 'green']
        if (la !== lb) return la - lb
      }
      const fa = firstArrival(a), fb = firstArrival(b)
      if ((fa < 0) !== (fb < 0)) return fa < 0 ? 1 : -1
      return fa - fb || (b.arrivals[fa] ?? 0) - (a.arrivals[fb] ?? 0) || a.model.localeCompare(b.model)
    })
  }, [base, activeCat, catOf, light, riskOf])
  // 「所有分類」且沒有搜尋時：分組並可收合；搜尋或選了某分類時直接列出
  const grouped = activeCat === 'all' && !key && !light
  // 「全部」時依分類分組（分類順序固定）
  const groups = useMemo(
    () => CATEGORY_ORDER.map((c) => ({ cat: c, rows: list.filter((r) => catOf.get(r.model) === c) })).filter((g) => g.rows.length),
    [list, catOf],
  )
  const allOpen = groups.length > 0 && groups.every((g) => expanded.has(g.cat))
  const weekTotals = weeks.map((_, i) => list.reduce((s, r) => s + (r.arrivals[i] ?? 0), 0))
  const max = Math.max(1, ...list.flatMap((r) => r.arrivals))
  const newEol = useMemo(() => items.filter(becameDiscontinued), [items])

  return (
    <div className="min-h-dvh pb-28">
      <TabHeader
        title="貨況"
        meta={data?.reportDate ? <span data-testid="stock-source">{shortDate(data.reportDate)} 庫存表</span> : undefined}
        right={
          <>
            <SettingsButton onClick={() => nav('/settings')} />
          </>
        }
      />
      {state === 'ready' && data?.reportDate && (
        <StickySearch value={q} onChange={setQ} placeholder="輸入型號，例如 S2220" label="搜尋型號" upper testId="stock-search-bar" />
      )}

      <main className="mx-auto max-w-2xl px-6 pt-2">
        {state === 'loading' && <p className="py-10 text-center text-sub">{phase === 'error' ? '目前無法連線，請稍後再試' : '載入中…'}</p>}
        {state === 'denied' && (
          <p className="glass-card p-5 text-[15px] text-ink/80" data-testid="stock-denied">這個帳號沒有到貨資料的查看權限。</p>
        )}

        {state === 'ready' && data && (
          <>
            {data.reportDate && <StaleNotice reportDate={data.reportDate} testId="stock-stale" />}
            {rd?.cur && data.reportDate && rd.cur.reportDate < data.reportDate && (
              <p className="mb-2 rounded-2xl border border-[#f5b04a]/40 bg-[#f5b04a]/10 px-4 py-2.5 text-[14px] leading-relaxed text-[#fcd9a0]" data-testid="risk-lag">
                到貨已是 {shortDate(data.reportDate)}，但燈號判斷還停在 {md(rd.cur.reportDate)} 的庫存表。新的一期同步好後會自動更新。
              </p>
            )}
            {rd?.cur && data.reportDate && rd.cur.reportDate > data.reportDate && (
              <p className="mb-2 rounded-2xl border border-[#f5b04a]/40 bg-[#f5b04a]/10 px-4 py-2.5 text-[14px] leading-relaxed text-[#fcd9a0]" data-testid="risk-lag">
                燈號判斷已是 {md(rd.cur.reportDate)}，但各週到貨還停在 {shortDate(data.reportDate)} 的庫存表。
              </p>
            )}
            {/* 本週變停產：平常一行，點開才列出型號 */}
            {!key && newEol.length > 0 && (
              <section className="mb-2 rounded-2xl border border-[#f87171]/40 bg-[#f87171]/10" aria-label="本週變停產" data-testid="stock-new-eol">
                <button type="button" onClick={() => setEolOpen((v) => !v)} aria-expanded={eolOpen} className="flex w-full items-center gap-2 px-4 py-2.5 text-left">
                  <span className="text-[15px] text-[#fca5a5]">⚠ 本週變停產 {newEol.length} 款</span>
                  {data.prevReportDate && <span className="text-[12px] text-sub">與 {shortDate(data.prevReportDate)} 相比</span>}
                  <span className={`ml-auto text-sub transition-transform duration-300 ${eolOpen ? 'rotate-90' : ''}`} aria-hidden>{Icon.chevron}</span>
                </button>
                {eolOpen && (
                  <ul className="hsp-reveal flex flex-wrap gap-2 px-4 pb-3">
                    {newEol.map((r) => {
                      const name = catalog?.get(modelKey(r.model))?.name
                      return (
                        <li key={r.model}>
                          <button type="button" onClick={() => { setQ(r.model); setOpen(r.model) }} className="rounded-xl border border-white/10 bg-white/[0.06] px-3 py-1.5 text-left active:bg-white/[0.1]" aria-label={`${r.model}，上週${r.prev_status}，本週停產`}>
                            <span className="block text-[14px] text-ink">{r.model}</span>
                            <span className="block text-[12px] text-sub">{name ? `${name}・` : ''}上週{r.prev_status}</span>
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </section>
            )}
            {!data.reportDate ? (
              <p className="glass-card p-5 text-[15px] text-ink/80">還沒有收到庫存表。每週收到後會自動更新。</p>
            ) : (
              <>
                {input && rd && <RiskOverview rd={rd} channel={channel} shortList={shortList} counts={lightCounts} light={light} onLight={(f) => { setParams(f === light ? null : f, channel); setOpen(null) }} />}

                {/* 分類（可左右滑）＋ 右側「有到貨／全部」切換，合成一排 */}
                <div className="flex items-center gap-2">
                  <div className="-ml-6 flex min-w-0 flex-1 gap-2 overflow-x-auto pb-1 pl-6 pr-6 [mask-image:linear-gradient(to_right,black_82%,transparent)]" role="group" aria-label="產品分類">
                    {([['all', `所有分類 ${base.length}`], ...CATEGORY_ORDER.filter((c) => counts.has(c)).map((c) => [c, `${CATEGORY_LABEL[c]} ${counts.get(c)}`])] as [StockCategory | 'all', string][]).map(([c, label]) => (
                      <button key={c} type="button" data-cat={c} aria-pressed={activeCat === c} onClick={() => { setCat(c); setOpen(null) }} className={`h-10 shrink-0 rounded-full px-4 text-[14px] transition-colors duration-500 ${activeCat === c ? 'glass-dark' : 'glass text-ink'}`}>{label}</button>
                    ))}
                  </div>
                  {!key && !light && (
                    <div className="mb-1 flex shrink-0 rounded-full border border-white/15 bg-white/[0.05] p-0.5" role="group" aria-label="顯示範圍">
                      {([[false, '有到貨', incoming.length], [true, '全部', items.length]] as const).map(([v, label, n]) => (
                        <button key={label} type="button" aria-pressed={all === v} aria-label={`${label} ${n}`} onClick={() => setAll(v)} className={`h-9 rounded-full px-3 text-[13px] transition-colors duration-500 ${all === v ? 'bg-accent text-[#06232a]' : 'text-sub'}`}>{label}</button>
                      ))}
                    </div>
                  )}
                </div>

                <section className="glass-card mt-3 p-5" aria-label="各週到貨總量">
                  <div className="flex items-baseline justify-between">
                    <h2 className="text-[13px] text-sub">{activeCat !== 'all' ? CATEGORY_LABEL[activeCat] : key ? '搜尋結果' : light ? LIGHT_LABEL[light] : all ? '全部型號' : '有到貨的型號'}・各週預計到店（台）</h2>
                    <span className="text-[13px] tabular-nums text-ink" data-testid="stock-total">共 {weekTotals.reduce((a, b) => a + b, 0)} 台</span>
                  </div>
                  <WeekBars weekDates={weeks} values={weekTotals} label="各週到貨總量" />
                </section>

                {/* 週別表頭（下方每列格子對齊） */}
                <div style={{ top: `calc(env(safe-area-inset-top) + ${STICKY_SEARCH_H}px)` }} className="sticky z-10 -mx-2 mt-3 bg-canvas/90 px-2 pb-2 pt-2 backdrop-blur" aria-hidden>
                  <span className="text-[12px] text-sub">型號（{list.length}）・各週預計到店</span>
                  <div className="mt-1 grid gap-1.5 px-3" style={{ gridTemplateColumns: `repeat(${weeks.length}, minmax(0,1fr))` }}>
                    {weeks.map((d) => <span key={d} className="text-center text-[12px] tabular-nums text-sub">{shortDate(d)}</span>)}
                  </div>
                </div>

                {grouped && groups.length > 1 && (
                  <div className="mb-2 flex justify-end">
                    <button type="button" onClick={() => setExpanded(allOpen ? new Set() : new Set(groups.map((g) => g.cat)))} className="h-9 px-2 text-[13px] text-sub active:text-ink">
                      {allOpen ? '全部收合' : '全部展開'}
                    </button>
                  </div>
                )}
                <div data-testid="stock-list">
                  {groups.map((g) => {
                    const isOpen = !grouped || expanded.has(g.cat)
                    const sums = weeks.map((_, i) => g.rows.reduce((n, r) => n + (r.arrivals[i] ?? 0), 0))
                    const reds = g.rows.filter((r) => riskOf.get(modelKey(r.model))?.overall === 'red').length
                    return (
                      <section key={g.cat} className="mb-2" aria-label={`${CATEGORY_LABEL[g.cat]}到貨`} data-group={g.cat} data-open={isOpen ? 1 : 0}>
                        {grouped && (
                          <button
                            type="button"
                            onClick={() => toggleGroup(g.cat)}
                            aria-expanded={isOpen}
                            aria-label={`${CATEGORY_LABEL[g.cat]}，${g.rows.length} 款，共 ${sums.reduce((a, b) => a + b, 0)} 台`}
                            className={`block w-full rounded-2xl border px-3 py-2.5 text-left transition-colors duration-500 ${isOpen ? 'border-accent/30 bg-white/[0.07]' : 'border-white/[0.1] bg-white/[0.05] active:bg-white/[0.08]'}`}
                          >
                            <span className="flex items-center gap-2">
                              <span className="text-[16px] text-ink">{CATEGORY_LABEL[g.cat]}</span>
                              <span className="text-[12px] tabular-nums text-sub" data-testid="group-summary">{g.rows.length} 款・共 {sums.reduce((a, b) => a + b, 0)} 台</span>
                              {reds > 0 && <span className="inline-flex items-center gap-1 text-[12px] text-[#fca5a5]" data-testid="group-red"><span className={`h-2 w-2 rounded-full ${DOT.red}`} aria-hidden />紅燈 {reds}</span>}
                              <span className={`ml-auto text-sub transition-transform duration-500 ${isOpen ? 'rotate-90' : ''}`} aria-hidden>{Icon.chevron}</span>
                            </span>
                            <span className="mt-2 grid gap-1.5" style={{ gridTemplateColumns: `repeat(${weeks.length}, minmax(0,1fr))` }}>
                              {sums.map((q, i) => <HeatCell key={weeks[i]} q={q} max={Math.max(1, ...sums)} date={weeks[i]} />)}
                            </span>
                          </button>
                        )}
                        {isOpen && (
                          <ul className={`space-y-1.5 ${grouped ? 'hsp-reveal mt-1.5 border-l-2 border-accent/25 pl-2' : ''}`}>
                            {g.rows.map((r) => <Row key={r.model} r={r} weeks={weeks} max={max} name={catalog?.get(modelKey(r.model))?.name ?? null} open={open === r.model} onToggle={() => setOpen(open === r.model ? null : r.model)} risk={riskOf.get(modelKey(r.model)) ?? null} rd={rd} channel={channel} today={today} />)}
                          </ul>
                        )}
                      </section>
                    )
                  })}
                </div>
                {list.length === 0 && <p className="py-10 text-center text-sub">{key ? `庫存表中沒有「${q.trim()}」` : light ? `目前沒有${LIGHT_LABEL[light]}的型號` : '未來幾週沒有預計到貨'}</p>}

                {input && <div className="mt-6"><RiskTools userId={userId} input={input} ships={ships} channel={channel} channels={channels} onChannel={(c) => setParams(light, c)} /></div>}

                <p className="mt-6 text-center text-[12px] leading-relaxed text-sub">
                  數字為庫存表的「預計到店日（預計集雅社分配量）」，屬於預估值，實際以出貨為準。
                  <br />
                  <button type="button" onClick={() => { void refreshStock(userId); void refreshRisk(userId) }} className="mt-2 underline-offset-4 active:underline" disabled={phase === 'loading'}>{phase === 'loading' ? '更新中…' : '重新整理'}</button>
                </p>
              </>
            )}
          </>
        )}
      </main>
    </div>
  )
}

function Row({ r, weeks, max, name, open, onToggle, risk, rd, channel, today }: {
  r: StockRow; weeks: string[]; max: number; name: string | null; open: boolean; onToggle: () => void
  risk: ModelRisk | null; rd: RiskData | null; channel: string; today: string
}) {
  const fi = firstArrival(r)
  const summary = fi >= 0 ? `最快 ${shortDate(weeks[fi])} 到 ${r.arrivals[fi]} 台` : '未來幾週沒有預計到貨'
  return (
    <li className={`rounded-2xl border transition-colors duration-500 ${open ? 'border-accent/40 bg-white/[0.06]' : 'border-white/[0.08] bg-white/[0.03]'}`} data-model={r.model} data-level={risk?.overall}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-label={`${r.model}，${risk ? `${LIGHT_WORD[risk.overall]}，` : ''}${r.status ?? ''}${becameDiscontinued(r) ? `（本週變停產，上週${r.prev_status}）` : ''}，${summary}`}
        className="block w-full px-3 py-2.5 text-left"
      >
        <span className="flex items-center gap-2">
          {risk && <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${DOT[risk.overall]}`} data-testid="row-light" aria-hidden />}
          <span className="min-w-0 break-all text-[16px] text-ink">{r.model}</span>
          <StatusChip status={r.status} />
          {becameDiscontinued(r) && <NewEolChip />}
          <span className={`ml-auto shrink-0 text-[13px] ${fi >= 0 ? 'text-accent' : 'text-sub'}`}>{fi >= 0 ? `最快 ${shortDate(weeks[fi])}` : '無到貨'}</span>
        </span>
        {risk && (risk.short > 0 || risk.overall !== 'green') && (
          <span className="mt-1 block truncate text-[13px] text-sub" data-testid="row-status">{statusLine(risk)}{risk.short > 0 ? `・${risk.channel}缺 ${risk.short} 台` : ''}{risk.short > 0 && risk.eta ? `・預計 ${md(risk.eta)}` : ''}</span>
        )}
        <span className="mt-2 grid gap-1.5" style={{ gridTemplateColumns: `repeat(${weeks.length}, minmax(0,1fr))` }}>
          {r.arrivals.map((q, i) => <HeatCell key={weeks[i]} q={q} max={max} date={weeks[i]} />)}
        </span>
      </button>
      {open && (
        <div className="hsp-reveal border-t border-white/10 px-4 pb-4 pt-2" data-testid="stock-detail">
          {name && <p className="text-[13px] text-ink/75">{name}</p>}
          {becameDiscontinued(r) && <p className="mt-1 text-[13px] text-[#fca5a5]">本週起停產（上週還是{r.prev_status}）</p>}
          <WeekBars weekDates={weeks} values={r.arrivals} label={`${r.model} 各週預計到店`} />
          <dl className="mt-3 grid grid-cols-2 gap-2 text-[13px]">
            <div className="rounded-xl bg-white/[0.05] px-3 py-2"><dt className="text-sub">未來 {weeks.length} 週合計</dt><dd className="mt-0.5 text-[17px] tabular-nums text-ink">{total(r)} 台</dd></div>
            <div className="rounded-xl bg-white/[0.05] px-3 py-2"><dt className="text-sub">新下單預計可出貨</dt><dd className="mt-0.5 text-[17px] tabular-nums text-ink">{r.next_ship ? shortDate(r.next_ship) : '—'}</dd></div>
          </dl>
          {risk && rd?.cur && (
            <section className="mt-5 border-t border-white/10 pt-3" aria-label={`${r.model} 到貨判斷`}>
              <h3 className="text-[13px] text-sub">到貨判斷・{channel}</h3>
              <RiskDetail r={risk} data={rd} channel={channel} today={today} />
            </section>
          )}
        </div>
      )}
    </li>
  )
}

type Light = 'short' | 'red' | 'yellow'
const LIGHT_LABEL: Record<Light, string> = { short: '集雅社缺貨', red: '紅燈', yellow: '黃燈' }
const LIGHT_WORD = { red: '紅燈', yellow: '黃燈', green: '綠燈' }
const LEVEL = { red: 0, yellow: 1, green: 2 }
const DOT = { red: 'bg-[#f87171] shadow-[0_0_8px_rgb(248_113_113/0.6)]', yellow: 'bg-[#f5b04a]', green: 'bg-[#4ade80]/80' }

/** 到貨判斷概況：缺幾款、紅黃綠長條；下面三個篩選（再按一次取消） */
function RiskOverview({ rd, channel, shortList, counts, light, onLight }: {
  rd: RiskData; channel: string; shortList: ModelRisk[]; counts: Record<Light, number>; light: Light | null; onLight: (f: Light) => void
}) {
  const shortQty = shortList.reduce((s, r) => s + r.short, 0)
  const bars = { red: shortList.filter((r) => r.overall === 'red').length, yellow: shortList.filter((r) => r.overall === 'yellow').length, green: shortList.filter((r) => r.overall === 'green').length }
  const chips: [Light, string][] = [['short', `${channel}缺貨 ${counts.short}`], ['red', `紅燈 ${counts.red}`], ['yellow', `黃燈 ${counts.yellow}`]]
  return (
    <section className="glass-card mb-3 p-4" data-testid="risk-overview">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[16px] leading-relaxed text-ink" data-testid="risk-summary">
          {shortList.length ? <>{channel}有 {shortList.length} 款缺貨，共 {shortQty} 台</> : `${channel}目前沒有缺貨`}
        </p>
        <span className="shrink-0 text-[12px] text-sub" data-testid="risk-source">判斷：{md(rd.cur!.reportDate)}{rd.prev ? ` 比 ${md(rd.prev.reportDate)}` : ''}</span>
      </div>
      {shortList.length > 0 && (
        <figure className="mt-2" aria-label="缺貨型號紅黃綠燈各幾款" data-testid="chart-lights">
          <div className="flex h-3 gap-[2px] overflow-hidden rounded-[4px]">
            {(['red', 'yellow', 'green'] as const).map((k) => bars[k] > 0 && <span key={k} className={DOT[k].split(' ')[0]} style={{ width: `${(bars[k] / shortList.length) * 100}%` }} data-bar={k} data-value={bars[k]} />)}
          </div>
          <figcaption className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-ink/85">
            {(['red', 'yellow', 'green'] as const).map((k) => (
              <span key={k} className="inline-flex items-center gap-1.5"><span className={`inline-block h-2.5 w-2.5 rounded-full ${DOT[k]}`} aria-hidden />{LIGHT_WORD[k]} {bars[k]} 款</span>
            ))}
          </figcaption>
        </figure>
      )}
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="到貨判斷篩選">
        {chips.map(([k, label]) => (
          <button key={k} type="button" aria-pressed={light === k} onClick={() => onLight(k)} data-light={k}
            className={`h-9 rounded-full px-3.5 text-[13px] transition-colors duration-300 ${light === k ? (k === 'red' ? 'border border-[#f87171]/60 bg-[#f87171]/20 text-[#fecaca]' : 'bg-accent text-[#06232a]') : 'glass text-ink'}`}>{label}</button>
        ))}
      </div>
    </section>
  )
}
