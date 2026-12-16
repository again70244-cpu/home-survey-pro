/**
 * 集雅社到貨：每週庫存表的「預計到店日（集雅社分配量）」
 * 分類按鈕（電視、冷氣、除濕機…）→ 該分類各週到貨總量 → 依分類分組的型號清單（格子越亮到貨越多；點一列看直條圖）
 */
import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import { useUserId } from '../auth/AuthProvider'
import { Icon } from '../components/ui'
import { useNavigate } from 'react-router-dom'
import { HeatCell, NewEolChip, StatusChip, WeekBars } from '../components/StockCharts'
import { CATEGORY_LABEL, CATEGORY_ORDER, stockCategory, type StockCategory } from '../stock/categories'
import { becameDiscontinued, daysSince, firstArrival, modelKey, refreshStock, shortDate, STALE_DAYS, total, useStock, useStockPhase, type StockRow } from '../stock/stock'

export function StockPage() {
  const userId = useUserId()
  const nav = useNavigate()
  const { state, data } = useStock(userId)
  const phase = useStockPhase()
  const [q, setQ] = useState('')
  const [all, setAll] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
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

  const items = data?.items ?? []
  const weeks = data?.weekDates ?? []
  const incoming = useMemo(() => items.filter((r) => total(r) > 0), [items])
  const key = modelKey(q)
  const catOf = useMemo(() => {
    const m = new Map<string, StockCategory>()
    for (const r of items) m.set(r.model, stockCategory(r.model, catalog?.get(modelKey(r.model))?.category))
    return m
  }, [items, catalog])
  // 先依搜尋／範圍篩選，再算各分類數量；選了分類只看該分類
  const base = useMemo(() => (key ? items.filter((r) => modelKey(r.model).includes(key)) : all ? items : incoming), [items, incoming, key, all])
  const counts = useMemo(() => {
    const c = new Map<StockCategory, number>()
    for (const r of base) c.set(catOf.get(r.model)!, (c.get(catOf.get(r.model)!) ?? 0) + 1)
    return c
  }, [base, catOf])
  const activeCat = cat !== 'all' && counts.has(cat) ? cat : 'all'
  const list = useMemo(() => {
    const xs = activeCat === 'all' ? base : base.filter((r) => catOf.get(r.model) === activeCat)
    return [...xs].sort((a, b) => {
      const fa = firstArrival(a), fb = firstArrival(b)
      if ((fa < 0) !== (fb < 0)) return fa < 0 ? 1 : -1
      return fa - fb || (b.arrivals[fa] ?? 0) - (a.arrivals[fb] ?? 0) || a.model.localeCompare(b.model)
    })
  }, [base, activeCat, catOf])
  // 「所有分類」且沒有搜尋時：分組並可收合；搜尋或選了某分類時直接列出
  const grouped = activeCat === 'all' && !key
  // 「全部」時依分類分組（分類順序固定）
  const groups = useMemo(
    () => CATEGORY_ORDER.map((c) => ({ cat: c, rows: list.filter((r) => catOf.get(r.model) === c) })).filter((g) => g.rows.length),
    [list, catOf],
  )
  const allOpen = groups.length > 0 && groups.every((g) => expanded.has(g.cat))
  const weekTotals = weeks.map((_, i) => list.reduce((s, r) => s + (r.arrivals[i] ?? 0), 0))
  const max = Math.max(1, ...list.flatMap((r) => r.arrivals))
  const newEol = useMemo(() => items.filter(becameDiscontinued), [items])
  const stale = data?.reportDate ? daysSince(data.reportDate) > STALE_DAYS : false

  return (
    <div className="min-h-dvh pb-28">
      {/* 瀏海／狀態列區域：捲動時內容不從底下透出 */}
      <div className="fixed inset-x-0 top-0 z-30 h-[env(safe-area-inset-top)] bg-canvas" aria-hidden />
      <header className="mx-auto max-w-2xl px-6 pt-[calc(env(safe-area-inset-top)+0.75rem)]">
        <div className="flex items-center gap-3">
          <h1 className="text-[22px] font-light tracking-tight text-ink">集雅社到貨</h1>
          {data?.reportDate && <span className="text-[13px] text-sub" data-testid="stock-source">{shortDate(data.reportDate)} 庫存表</span>}
          <button type="button" onClick={() => nav('/settings')} aria-label="設定" title="設定" className="glass ml-auto flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink">{Icon.settings}</button>
        </div>
      </header>

      {/* 搜尋框：固定在頂端，捲動時也看得到 */}
      {state === 'ready' && data?.reportDate && (
        <div className="sticky top-[env(safe-area-inset-top)] z-20 bg-canvas/90 backdrop-blur" data-testid="stock-search-bar">
          <div className="mx-auto max-w-2xl px-6 py-2">
            <div className="relative">
              <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-accent">{Icon.search}</span>
              <input
                type="search"
                enterKeyHint="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="輸入型號，例如 S2220"
                aria-label="搜尋到貨型號"
                autoCapitalize="characters"
                autoCorrect="off"
                className="h-12 w-full appearance-none rounded-2xl border border-accent/45 bg-white/[0.09] pl-12 pr-12 text-[17px] text-ink shadow-[0_0_14px_rgb(103_232_249/0.12)] outline-none transition-colors duration-300 placeholder:text-ink/55 focus:border-accent focus:bg-white/[0.13] focus:ring-2 focus:ring-accent/30 [&::-webkit-search-cancel-button]:hidden"
              />
              {q && (
                <button type="button" onClick={() => setQ('')} aria-label="清除搜尋" className="absolute right-1.5 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full text-[20px] leading-none text-sub active:text-ink">×</button>
              )}
            </div>
          </div>
        </div>
      )}

      <main className="mx-auto max-w-2xl px-6 pt-2">
        {state === 'loading' && <p className="py-10 text-center text-sub">{phase === 'error' ? '目前無法連線，請稍後再試' : '載入中…'}</p>}
        {state === 'denied' && (
          <p className="glass-card p-5 text-[15px] text-ink/80" data-testid="stock-denied">這個帳號沒有到貨資料的查看權限。</p>
        )}

        {state === 'ready' && data && (
          <>
            {stale && (
              <p className="mb-2 rounded-2xl border border-[#f5b04a]/40 bg-[#f5b04a]/10 px-4 py-2.5 text-[14px] text-[#f6c27a]" data-testid="stock-stale">
                已經 {daysSince(data.reportDate)} 天沒有新的庫存表，資料可能不是最新的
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
                {/* 分類（可左右滑）＋ 右側「有到貨／全部」切換，合成一排 */}
                <div className="flex items-center gap-2">
                  <div className="-ml-6 flex min-w-0 flex-1 gap-2 overflow-x-auto pb-1 pl-6 pr-6 [mask-image:linear-gradient(to_right,black_82%,transparent)]" role="group" aria-label="產品分類">
                    {([['all', `所有分類 ${base.length}`], ...CATEGORY_ORDER.filter((c) => counts.has(c)).map((c) => [c, `${CATEGORY_LABEL[c]} ${counts.get(c)}`])] as [StockCategory | 'all', string][]).map(([c, label]) => (
                      <button key={c} type="button" data-cat={c} aria-pressed={activeCat === c} onClick={() => { setCat(c); setOpen(null) }} className={`h-10 shrink-0 rounded-full px-4 text-[14px] transition-colors duration-500 ${activeCat === c ? 'glass-dark' : 'glass text-ink'}`}>{label}</button>
                    ))}
                  </div>
                  {!key && (
                    <div className="mb-1 flex shrink-0 rounded-full border border-white/15 bg-white/[0.05] p-0.5" role="group" aria-label="顯示範圍">
                      {([[false, '有到貨', incoming.length], [true, '全部', items.length]] as const).map(([v, label, n]) => (
                        <button key={label} type="button" aria-pressed={all === v} aria-label={`${label} ${n}`} onClick={() => setAll(v)} className={`h-9 rounded-full px-3 text-[13px] transition-colors duration-500 ${all === v ? 'bg-accent text-[#06232a]' : 'text-sub'}`}>{label}</button>
                      ))}
                    </div>
                  )}
                </div>

                <section className="glass-card mt-3 p-5" aria-label="各週到貨總量">
                  <div className="flex items-baseline justify-between">
                    <h2 className="text-[13px] tracking-[0.12em] text-sub">{activeCat !== 'all' ? CATEGORY_LABEL[activeCat] : key ? '搜尋結果' : all ? '全部型號' : '有到貨的型號'}・各週預計到店（台）</h2>
                    <span className="text-[13px] tabular-nums text-ink" data-testid="stock-total">共 {weekTotals.reduce((a, b) => a + b, 0)} 台</span>
                  </div>
                  <WeekBars weekDates={weeks} values={weekTotals} label="各週到貨總量" />
                </section>

                {/* 週別表頭（下方每列格子對齊） */}
                <div className="sticky top-[calc(env(safe-area-inset-top)+64px)] z-10 -mx-2 mt-3 bg-canvas/90 px-2 pb-2 pt-2 backdrop-blur" aria-hidden>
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
                              <span className={`ml-auto text-sub transition-transform duration-500 ${isOpen ? 'rotate-90' : ''}`} aria-hidden>{Icon.chevron}</span>
                            </span>
                            <span className="mt-2 grid gap-1.5" style={{ gridTemplateColumns: `repeat(${weeks.length}, minmax(0,1fr))` }}>
                              {sums.map((q, i) => <HeatCell key={weeks[i]} q={q} max={Math.max(1, ...sums)} date={weeks[i]} />)}
                            </span>
                          </button>
                        )}
                        {isOpen && (
                          <ul className={`space-y-1.5 ${grouped ? 'hsp-reveal mt-1.5 border-l-2 border-accent/25 pl-2' : ''}`}>
                            {g.rows.map((r) => <Row key={r.model} r={r} weeks={weeks} max={max} name={catalog?.get(modelKey(r.model))?.name ?? null} open={open === r.model} onToggle={() => setOpen(open === r.model ? null : r.model)} />)}
                          </ul>
                        )}
                      </section>
                    )
                  })}
                </div>
                {list.length === 0 && <p className="py-10 text-center text-sub">{key ? `庫存表中沒有「${q.trim()}」` : '未來幾週沒有預計到貨'}</p>}

                <p className="mt-6 text-center text-[12px] leading-relaxed text-sub">
                  數字為庫存表的「預計到店日（預計集雅社分配量）」，屬於預估值，實際以出貨為準。
                  <br />
                  <button type="button" onClick={() => void refreshStock(userId)} className="mt-2 underline-offset-4 active:underline" disabled={phase === 'loading'}>{phase === 'loading' ? '更新中…' : '重新整理'}</button>
                </p>
              </>
            )}
          </>
        )}
      </main>
    </div>
  )
}

function Row({ r, weeks, max, name, open, onToggle }: { r: StockRow; weeks: string[]; max: number; name: string | null; open: boolean; onToggle: () => void }) {
  const fi = firstArrival(r)
  const summary = fi >= 0 ? `最快 ${shortDate(weeks[fi])} 到 ${r.arrivals[fi]} 台` : '未來幾週沒有預計到貨'
  return (
    <li className={`rounded-2xl border transition-colors duration-500 ${open ? 'border-accent/40 bg-white/[0.06]' : 'border-white/[0.08] bg-white/[0.03]'}`} data-model={r.model}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-label={`${r.model}，${r.status ?? ''}${becameDiscontinued(r) ? `（本週變停產，上週${r.prev_status}）` : ''}，${summary}`}
        className="block w-full px-3 py-2.5 text-left"
      >
        <span className="flex items-center gap-2">
          <span className="min-w-0 break-all text-[16px] text-ink">{r.model}</span>
          <StatusChip status={r.status} />
          {becameDiscontinued(r) && <NewEolChip />}
          <span className={`ml-auto shrink-0 text-[13px] ${fi >= 0 ? 'text-accent' : 'text-sub'}`}>{fi >= 0 ? `最快 ${shortDate(weeks[fi])}` : '無到貨'}</span>
        </span>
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
        </div>
      )}
    </li>
  )
}
