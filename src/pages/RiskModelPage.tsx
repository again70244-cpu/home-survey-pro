/**
 * 型號到貨風險：單一型號詳細
 * 一句話結論 → 亮燈的警示 → 圖表（缺多少／會到多少、搶貨、交期）→ 其他數字收在「看詳細」
 */
import { useMemo } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useUserId } from '../auth/AuthProvider'
import { Icon, IconButton, PageTitle, TopBar } from '../components/ui'
import { Dot, LightRow, Stat } from '../components/RiskParts'
import { CompareBars, DelayTimeline, GrabBars, SignalTiles, type BarRow } from '../components/RiskCharts'
import { StatusChip } from '../components/StockCharts'
import { todayTw, useRisk, useShipFiles } from '../stock/risk'
import { computeModel, DEFAULT_CHANNEL, md } from '../stock/riskCalc'

export function RiskModelPage() {
  const { model = '' } = useParams()
  const [sp] = useSearchParams()
  const channel = sp.get('ch') || DEFAULT_CHANNEL
  const userId = useUserId()
  const nav = useNavigate()
  const { state, data } = useRisk(userId)
  const ships = useShipFiles(userId)
  const exists = !!data?.cur?.models.some((m) => m.model === model)
  const r = useMemo(
    () => (data?.cur && exists ? computeModel(model, { cur: data.cur, prev: data.prev, orders: data.orders, ships, channel, today: todayTw() }) : null),
    [data, ships, channel, model, exists],
  )
  const isJys = channel === DEFAULT_CHANNEL
  const today = todayTw()
  const grab = r?.lights.find((l) => l.key === 'grab')
  const hard = (r?.delayed ?? []).filter((o) => o.postponed >= 1 || o.overdue)
  const worst = hard[0]
  // 圖表資料：缺多少（灰）vs 會到多少（青）
  const supplyRows: BarRow[] = []
  let gapText = ''
  if (r) {
    const plan = r.weeks.reduce((s, w) => s + w.qty, 0)
    const likely = r.accuracy ? r.weeks.reduce((s, w) => s + (w.adjusted ?? 0), 0) : null
    if (r.short > 0) supplyRows.push({ label: `${channel}缺貨`, value: r.short, kind: 'need', hint: r.pending > 0 ? `另 ${r.pending} 台已配貨待出貨` : undefined })
    if (isJys && plan > 0) {
      supplyRows.push({ label: '庫存表說會分到', value: plan, kind: 'plan', hint: r.weeks.filter((w) => w.qty > 0).map((w) => `${md(w.date)} 那週 ${w.qty}`).join('・') })
      if (likely !== null) supplyRows.push({ label: '實際可能到', value: likely, kind: 'likely', hint: `照過去達成率 ${Math.round(r.accuracy!.rate * 100)}% 估算` })
      const expect = likely ?? plan
      if (r.short > expect) gapText = `照這樣算，還差約 ${r.short - expect} 台。`
    } else if (!isJys && r.short > 0) {
      supplyRows.push({ label: 'LG 可用庫存', value: r.avail ?? 0, kind: 'likely' }, { label: '海運中', value: r.sea ?? 0, kind: 'plan', hint: '所有通路共用' })
    } else if (isJys && r.short > 0) gapText = '庫存表還沒有排到集雅社的貨。'
    if (supplyRows.length === 1 && !gapText) supplyRows.length = 0
  }

  return (
    <div className="min-h-dvh pb-16">
      <TopBar left={<IconButton label="返回到貨風險" onClick={() => (window.history.length > 1 ? nav(-1) : nav('/stock/risk'))}>{Icon.back}到貨風險</IconButton>} />
      <main className="mx-auto max-w-2xl px-6">
        <PageTitle
          eyebrow={channel}
          title={model}
          meta={r ? <><StatusChip status={r.status} /><span>{md(data!.cur!.reportDate)} 庫存表</span></> : undefined}
        />
        {state === 'loading' && <p className="py-10 text-center text-sub">載入中…</p>}
        {state === 'denied' && <p className="glass-card p-5 text-[15px] text-ink/80">這個帳號沒有到貨資料的查看權限。</p>}
        {state === 'ready' && !r && <p className="glass-card p-5 text-[15px] text-ink/80" data-testid="risk-model-missing">最新的 LG 庫存表裡沒有 {model}。</p>}
        {r && (
          <>
            {/* 1. 一句話結論 */}
            <div className={`rounded-3xl border p-5 ${r.reds ? 'border-[#f87171]/40 bg-[#f87171]/[0.06]' : r.yellows ? 'border-[#f5b04a]/40 bg-[#f5b04a]/[0.05]' : 'border-white/10 bg-white/[0.04]'}`}>
              <div className="flex items-center gap-2 text-[13px] text-sub">
                <Dot level={r.reds ? 'red' : r.yellows ? 'yellow' : 'green'} />
                {r.reds ? `到貨有風險・${r.reds} 個紅燈` : r.yellows ? `需要留意・${r.yellows} 個黃燈` : '目前沒有警示'}
              </div>
              <p className="mt-2 text-[18px] leading-relaxed text-ink" data-testid="risk-headline">{r.headline}</p>
            </div>

            {/* 2. 只列出亮燈的警示 */}
            <div className="mt-3"><SignalTiles lights={r.lights} /></div>

            {/* 3. 圖：缺多少 vs 會到多少 */}
            {supplyRows.length > 0 && (
              <section className="glass-card mt-6 p-4">
                <h2 className="text-[16px] text-ink">缺多少、會到多少</h2>
                <div className="mt-3"><CompareBars rows={supplyRows} label="缺貨與到貨比較" testId="chart-supply" /></div>
                {gapText && <p className="mt-3 text-[14px] text-[#fca5a5]">{gapText}</p>}
              </section>
            )}

            {/* 4. 圖：各通路搶貨 */}
            {(grab?.level === 'red' || grab?.level === 'yellow') && (
              <section className="glass-card mt-3 p-4">
                <h2 className="text-[16px] text-ink">各通路搶同一批貨</h2>
                <div className="mt-3"><GrabBars need={r.allocTotal} have={r.supply} by={r.allocBy} /></div>
              </section>
            )}

            {/* 5. 圖：交期一路往後延 */}
            {worst && (
              <section className="glass-card mt-3 p-4">
                <h2 className="text-[16px] text-ink">交期一直往後延{hard.length > 1 ? `（共 ${hard.length} 張，${hard.reduce((s, o) => s + o.qty, 0)} 台）` : ''}</h2>
                <p className="mt-0.5 text-[13px] text-sub">延最多次的一張：</p>
                <div className="mt-2"><DelayTimeline order={worst} today={today} /></div>
              </section>
            )}

            {/* 6. 其他數字：收起來，需要時再看 */}
            <details className="group mt-6 rounded-2xl border border-white/10 bg-white/[0.02]" data-testid="risk-more">
              <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between px-4 text-[15px] text-ink/85">
                看詳細數字與訂單
                <span className="text-sub transition group-open:rotate-180" aria-hidden>⌄</span>
              </summary>
              <div className="border-t border-white/10 px-4 pb-5 pt-4">
                <p className="text-[14px] leading-relaxed text-ink/80" data-testid="risk-text">{r.text}</p>
                <p className="mt-2 text-[12px] text-sub">{md(data!.cur!.reportDate)} 庫存表{data!.prev ? `，與 ${md(data!.prev.reportDate)} 那期比較` : ''}・缺貨來源：{r.shortSource}</p>

                <div className="mt-4 grid grid-cols-2 gap-2">
                  <Stat label={`${channel}缺貨`} value={r.short} hint={r.pending > 0 ? `另 ${r.pending} 台待出貨` : undefined} testId="stat-short" />
                  <Stat label="LG 可用庫存" value={r.avail} testId="stat-avail" />
                  <Stat label="海運中" value={r.sea} testId="stat-sea" />
                  <Stat label="各通路分配合計" value={r.allocTotal} testId="stat-alloc" />
                  {isJys && r.jys && <Stat label="客訂缺口" value={r.jys.gap} testId="stat-gap" hint={`逾期 ${r.jys.overdue}＋本月 ${r.jys.month}−備貨 ${r.jys.stock}−在途 ${r.jys.transit}`} />}
                  <Stat label="新下單可出貨" value={md(r.nextShip) || null} unit="" hint={r.prevNextShip ? `${md(r.prevDate)} 那期 ${md(r.prevNextShip)}` : undefined} />
                </div>

                {isJys && r.weeks.some((w) => w.qty > 0) && (
                  <div className="mt-4 overflow-hidden rounded-xl border border-white/10" data-testid="risk-weeks">
                    <table className="w-full text-[14px] tabular-nums">
                      <thead className="bg-white/[0.04] text-[12px] text-sub">
                        <tr><th className="px-3 py-2 text-left font-normal">到店週</th><th className="px-3 py-2 text-right font-normal">庫存表說</th><th className="px-3 py-2 text-right font-normal">實際可能</th></tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06]">
                        {r.weeks.filter((w) => w.qty > 0).map((w) => (
                          <tr key={w.date}><td className="px-3 py-2 text-ink">{md(w.date)}</td><td className="px-3 py-2 text-right text-ink">{w.qty}</td><td className="px-3 py-2 text-right text-ink/80">{w.adjusted ?? '–'}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <ul className="mt-4 divide-y divide-white/[0.07]" aria-label="警示說明">
                  {r.lights.map((l) => <LightRow key={l.key} light={l} />)}
                </ul>

                {r.delayed.length > 0 && (
                  <>
                    <h3 className="mt-4 text-[14px] text-sub">未出貨訂單（{r.delayed.length} 張）</h3>
                    <ul className="mt-2 divide-y divide-white/[0.06]" data-testid="risk-orders">
                      {r.delayed.map((o) => (
                        <li key={o.key} className="py-2.5">
                          <div className="flex items-baseline justify-between gap-3 text-[14px]">
                            <span className="tabular-nums text-ink/90">{o.key}</span>
                            <span className="text-ink">{o.qty} 台</span>
                          </div>
                          <div className="mt-0.5 text-[13px] text-sub">
                            預計 {o.history.map((h) => md(h.date)).join(' → ') || '未定'}{o.postponed ? `・延 ${o.postponed} 次` : ''}{o.appointment ? `・約定 ${md(o.appointment)}` : '・無約定日'}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            </details>
          </>
        )}
      </main>
    </div>
  )
}
