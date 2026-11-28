/**
 * 集雅社到貨：每週庫存表的「預計到店日（集雅社分配量）」
 * 上方：未來幾週的到貨總量；下方：每個型號一列，格子越亮代表到貨越多；點一列看直條圖
 */
import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import { useUserId } from '../auth/AuthProvider'
import { PageTitle, TextButton, TextInput, TopBar, Icon } from '../components/ui'
import { useNavigate } from 'react-router-dom'
import { HeatCell, StatusChip, WeekBars } from '../components/StockCharts'
import { daysSince, firstArrival, modelKey, refreshStock, shortDate, STALE_DAYS, total, useStock, useStockPhase, type StockRow } from '../stock/stock'

export function StockPage() {
  const userId = useUserId()
  const nav = useNavigate()
  const { state, data } = useStock(userId)
  const phase = useStockPhase()
  const [q, setQ] = useState('')
  const [all, setAll] = useState(false)
  const [open, setOpen] = useState<string | null>(null)

  // 產品知識庫的名稱（冷氣「室外機/室內機」拆開對應）
  const names = useLiveQuery(async () => {
    const m = new Map<string, string>()
    for (const p of await db.catalog_products.toArray()) {
      if (!p.is_active || !p.display_name) continue
      for (const part of p.model_code.split('/')) m.set(modelKey(part), p.display_name)
    }
    return m
  }, [])

  const items = data?.items ?? []
  const weeks = data?.weekDates ?? []
  const incoming = useMemo(() => items.filter((r) => total(r) > 0), [items])
  const key = modelKey(q)
  const list = useMemo(() => {
    const base = key ? items.filter((r) => modelKey(r.model).includes(key)) : all ? items : incoming
    return [...base].sort((a, b) => {
      const fa = firstArrival(a), fb = firstArrival(b)
      if ((fa < 0) !== (fb < 0)) return fa < 0 ? 1 : -1
      return fa - fb || (b.arrivals[fa] ?? 0) - (a.arrivals[fb] ?? 0) || a.model.localeCompare(b.model)
    })
  }, [items, incoming, key, all])
  const weekTotals = weeks.map((_, i) => list.reduce((s, r) => s + (r.arrivals[i] ?? 0), 0))
  const max = Math.max(1, ...list.flatMap((r) => r.arrivals))
  const stale = data?.reportDate ? daysSince(data.reportDate) > STALE_DAYS : false

  return (
    <div className="min-h-dvh pb-28">
      <TopBar right={<TextButton onClick={() => nav('/settings')} aria-label="設定">{Icon.settings}設定</TextButton>} />
      <main className="mx-auto max-w-2xl px-6">
        <PageTitle
          eyebrow="ARRIVALS"
          title="集雅社到貨"
          meta={data?.reportDate ? <span data-testid="stock-source">{shortDate(data.reportDate)} 庫存表・預計分配量</span> : undefined}
        />

        {state === 'loading' && <p className="py-10 text-center text-sub">{phase === 'error' ? '目前無法連線，請稍後再試' : '載入中…'}</p>}
        {state === 'denied' && (
          <p className="glass-card p-5 text-[15px] text-ink/80" data-testid="stock-denied">這個帳號沒有到貨資料的查看權限。</p>
        )}

        {state === 'ready' && data && (
          <>
            {stale && (
              <p className="mb-3 rounded-2xl border border-[#f5b04a]/40 bg-[#f5b04a]/10 px-4 py-3 text-[14px] text-[#f6c27a]" data-testid="stock-stale">
                已經 {daysSince(data.reportDate)} 天沒有新的庫存表，資料可能不是最新的
              </p>
            )}
            {!data.reportDate ? (
              <p className="glass-card p-5 text-[15px] text-ink/80">還沒有收到庫存表。每週收到後會自動更新。</p>
            ) : (
              <>
                <div className="relative">
                  <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-sub">{Icon.search}</span>
                  <TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="輸入型號，例如 S2220" aria-label="搜尋到貨型號" className="pl-11" autoCapitalize="characters" autoCorrect="off" />
                </div>

                <section className="glass-card mt-3 p-5" aria-label="各週到貨總量">
                  <div className="flex items-baseline justify-between">
                    <h2 className="text-[13px] tracking-[0.12em] text-sub">{key ? '搜尋結果' : all ? '全部型號' : '有到貨的型號'}・各週預計到店（台）</h2>
                    <span className="text-[13px] tabular-nums text-ink" data-testid="stock-total">共 {weekTotals.reduce((a, b) => a + b, 0)} 台</span>
                  </div>
                  <WeekBars weekDates={weeks} values={weekTotals} label="各週到貨總量" />
                </section>

                {!key && (
                  <div className="mt-4 flex gap-2" role="group" aria-label="顯示範圍">
                    {([[false, `有到貨 ${incoming.length}`], [true, `全部 ${items.length}`]] as const).map(([v, label]) => (
                      <button key={label} type="button" aria-pressed={all === v} onClick={() => setAll(v)} className={`h-10 rounded-full px-4 text-[14px] transition-colors duration-500 ${all === v ? 'glass-dark' : 'glass text-ink'}`}>{label}</button>
                    ))}
                  </div>
                )}

                {/* 週別表頭（下方每列格子對齊） */}
                <div className="sticky top-0 z-10 -mx-2 mt-3 bg-canvas/90 px-2 pb-2 pt-2 backdrop-blur" aria-hidden>
                  <span className="text-[12px] text-sub">型號（{list.length}）・各週預計到店</span>
                  <div className="mt-1 grid gap-1.5 px-3" style={{ gridTemplateColumns: `repeat(${weeks.length}, minmax(0,1fr))` }}>
                    {weeks.map((d) => <span key={d} className="text-center text-[12px] tabular-nums text-sub">{shortDate(d)}</span>)}
                  </div>
                </div>

                <ul className="space-y-1.5" aria-label="型號到貨清單" data-testid="stock-list">
                  {list.map((r) => <Row key={r.model} r={r} weeks={weeks} max={max} name={names?.get(modelKey(r.model)) ?? null} open={open === r.model} onToggle={() => setOpen(open === r.model ? null : r.model)} />)}
                </ul>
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
        aria-label={`${r.model}，${r.status ?? ''}，${summary}`}
        className="block w-full px-3 py-2.5 text-left"
      >
        <span className="flex items-center gap-2">
          <span className="min-w-0 break-all text-[16px] text-ink">{r.model}</span>
          <StatusChip status={r.status} />
          <span className={`ml-auto shrink-0 text-[13px] ${fi >= 0 ? 'text-accent' : 'text-sub'}`}>{fi >= 0 ? `最快 ${shortDate(weeks[fi])}` : '無到貨'}</span>
        </span>
        <span className="mt-2 grid gap-1.5" style={{ gridTemplateColumns: `repeat(${weeks.length}, minmax(0,1fr))` }}>
          {r.arrivals.map((q, i) => <HeatCell key={weeks[i]} q={q} max={max} date={weeks[i]} />)}
        </span>
      </button>
      {open && (
        <div className="hsp-reveal border-t border-white/10 px-4 pb-4 pt-2" data-testid="stock-detail">
          {name && <p className="text-[13px] text-ink/75">{name}</p>}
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
