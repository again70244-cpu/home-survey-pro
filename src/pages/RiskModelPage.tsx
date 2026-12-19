/**
 * 型號到貨風險：單一型號詳細（數字卡片 → 紅黃綠燈 → 白話說明 → 交期延後的訂單）
 */
import { useMemo } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useUserId } from '../auth/AuthProvider'
import { Icon, IconButton, PageTitle, TopBar } from '../components/ui'
import { LightRow, Stat } from '../components/RiskParts'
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

  return (
    <div className="min-h-dvh pb-16">
      <TopBar left={<IconButton label="返回到貨風險" onClick={() => (window.history.length > 1 ? nav(-1) : nav('/stock/risk'))}>{Icon.back}到貨風險</IconButton>} />
      <main className="mx-auto max-w-2xl px-6">
        <PageTitle
          eyebrow={channel}
          title={model}
          meta={r ? <><StatusChip status={r.status} /><span>{md(data!.cur!.reportDate)} 庫存表{data!.prev ? `・比對 ${md(data!.prev.reportDate)}` : ''}</span></> : undefined}
        />
        {state === 'loading' && <p className="py-10 text-center text-sub">載入中…</p>}
        {state === 'denied' && <p className="glass-card p-5 text-[15px] text-ink/80">這個帳號沒有到貨資料的查看權限。</p>}
        {state === 'ready' && !r && <p className="glass-card p-5 text-[15px] text-ink/80" data-testid="risk-model-missing">最新的 LG 庫存表裡沒有 {model}。</p>}
        {r && (
          <>
            <p className="rounded-3xl border border-accent/30 bg-accent/[0.06] p-5 text-[16px] leading-relaxed text-ink" data-testid="risk-text">{r.text}</p>

            <h2 className="mt-7 text-[15px] text-sub">供貨（LG）</h2>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Stat label="LG 可用庫存" value={r.avail} testId="stat-avail" />
              <Stat label="海運中" value={r.sea} testId="stat-sea" hint={r.sea ? `${r.seaW.map((q, i) => (q ? `W${i + 1} ${q}` : '')).filter(Boolean).join('、')}${r.seaNoEta ? `、未定 ${r.seaNoEta}` : ''}` : undefined} />
              <Stat label="已下單未出貨（PO）" value={r.po} />
              <Stat label="新下單預計可出貨日" value={md(r.nextShip) || null} unit="" hint={r.prevNextShip ? `${md(r.prevDate)} 那期 ${md(r.prevNextShip)}` : undefined} />
            </div>

            <h2 className="mt-7 text-[15px] text-sub">需求</h2>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Stat label={`${channel}缺貨`} value={r.short} tone={r.short > 0 ? 'warn' : undefined} hint={`${r.shortSource}${r.pending > 0 ? `・另 ${r.pending} 台待出貨` : ''}`} testId="stat-short" />
              <Stat label="全百貨缺貨（已有訂單）" value={r.deptShort} />
              <Stat label="各通路分配合計" value={r.allocTotal} testId="stat-alloc" hint={r.allocBy.slice(0, 4).map(([c, q]) => `${c} ${q}`).join('、') + (r.allocBy.length > 4 ? `、其他 ${r.allocBy.slice(4).reduce((s, x) => s + x[1], 0)}` : '')} />
            </div>

            {isJys && r.jys && (
              <>
                <h2 className="mt-7 text-[15px] text-sub">集雅社庫存</h2>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <Stat label="能賣的備貨" value={r.jys.stock} />
                  <Stat label="逾期受訂" value={r.jys.overdue} />
                  <Stat label="本月受訂" value={r.jys.month} hint={r.jys.monthLabel ?? undefined} />
                  <Stat label="採購在途" value={r.jys.transit} />
                  <Stat label="客訂缺口" value={r.jys.gap} tone={r.jys.gap > 0 ? 'warn' : undefined} testId="stat-gap" hint="（逾期＋本月受訂）−（備貨＋在途）" />
                </div>
              </>
            )}

            {isJys && r.weeks.length > 0 && (
              <>
                <h2 className="mt-7 text-[15px] text-sub">預估分配給集雅社</h2>
                <div className="mt-2 overflow-hidden rounded-2xl border border-white/10" data-testid="risk-weeks">
                  <table className="w-full text-[14px] tabular-nums">
                    <thead className="bg-white/[0.04] text-[12px] text-sub">
                      <tr><th className="px-3 py-2 text-left font-normal">到店週</th><th className="px-3 py-2 text-right font-normal">庫存表預估</th><th className="px-3 py-2 text-right font-normal">實際可能到貨</th></tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06]">
                      {r.weeks.map((w) => (
                        <tr key={w.date}><td className="px-3 py-2 text-ink">{md(w.date)}</td><td className="px-3 py-2 text-right text-ink">{w.qty || '–'}</td><td className="px-3 py-2 text-right text-ink/80">{w.adjusted === null ? '–' : w.qty ? w.adjusted : '–'}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="mt-1.5 text-[12px] text-sub">{r.accuracy ? `實際可能到貨＝庫存表預估 × ${md(r.prevDate)} 那期的達成率 ${Math.round(r.accuracy.rate * 100)}%` : '還沒有可比對的達成率，暫不修正'}</p>
              </>
            )}

            <h2 className="mt-7 text-[15px] text-sub">警示</h2>
            <ul className="mt-1 divide-y divide-white/[0.07]" aria-label="警示">
              {r.lights.map((l) => <LightRow key={l.key} light={l} />)}
            </ul>

            {r.delayed.length > 0 && (
              <>
                <h2 className="mt-7 text-[15px] text-sub">未出貨訂單交期（{r.delayed.length} 張）</h2>
                <ul className="mt-2 space-y-2" data-testid="risk-orders">
                  {r.delayed.map((o) => (
                    <li key={o.key} className={`rounded-2xl border px-4 py-3 ${o.postponed >= 2 || o.overdue ? 'border-[#f87171]/35' : 'border-white/10'} bg-white/[0.03]`}>
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-[14px] tabular-nums text-ink">{o.key}</span>
                        <span className="text-[14px] text-ink">{o.qty} 台</span>
                      </div>
                      <div className="mt-1 text-[14px] text-ink/80">預計到貨 {o.history.map((h) => md(h.date)).join(' → ') || '未定'}{o.postponed ? `（延後 ${o.postponed} 次）` : ''}</div>
                      <div className="mt-0.5 text-[12px] text-sub">下單 {md(o.orderDate)}・約定到貨 {o.appointment ? md(o.appointment) : '空白'}{o.overdue ? '・已超過原預計日' : ''}{o.state ? `・${o.state}` : ''}</div>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </>
        )}
      </main>
    </div>
  )
}
