/**
 * 型號進倉／到貨判斷：單一型號
 * 由上往下：型號・通路 → 答案框（已進倉／還沒進倉／還沒出廠＋最快到貨日）→ 流程（海上 → LG 倉庫 → 集雅社）
 * → 進度條（上次說會來的貨現在到哪了）→ 兩格數字（表上說會拿到 vs 實際可能拿到）→ 補充（灰色小字）→ 訂單明細（收起來）
 * 用語：不用「期」、百分比、英文欄名；數字標明「全台」或通路名稱
 */
import { useMemo } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useUserId } from '../auth/AuthProvider'
import { Icon, IconButton, TopBar } from '../components/ui'
import { todayTw, useRisk, useShipFiles } from '../stock/risk'
import { approxQty, computeModel, DEFAULT_CHANNEL, md, STAGE_TEXT, type ModelRisk, type Stage } from '../stock/riskCalc'

const BOX = {
  red: 'border-[#f87171]/50 bg-[#f87171]/[0.12]',
  yellow: 'border-[#f5b04a]/50 bg-[#f5b04a]/[0.10]',
  green: 'border-[#4ade80]/45 bg-[#4ade80]/[0.09]',
}
const LIGHT_WORD = { red: '紅燈', yellow: '黃燈', green: '綠燈' }

/** 答案框的小字：最快到貨日（有延過才加「可能再延」） */
function etaText(r: ModelRisk, today: string): string {
  if (!r.eta) return r.short > 0 ? '還沒有預計到貨日' : `${r.channel}目前沒有等貨的訂單`
  if (r.eta < today) return `原訂 ${md(r.eta)} 到，已經過了${r.etaMayDelay ? '，可能再延' : ''}`
  return `最快 ${md(r.eta)}${r.etaMayDelay ? '，可能再延' : ''}`
}

/** 流程：海上 → LG 倉庫 → 集雅社，目前所在站上色 */
function Flow({ r }: { r: ModelRisk }) {
  const at: Stage | 'store' = r.stage === 'warehouse' && r.short === 0 ? 'store' : r.stage
  const steps: { key: Stage | 'store'; label: string }[] = [
    { key: 'sea', label: '海上' }, { key: 'warehouse', label: 'LG 倉庫' }, { key: 'store', label: r.channel },
  ]
  const where =
    r.stage === 'warehouse' ? `貨已經在 LG 倉庫（全台可用 ${r.avail} 台）`
      : r.stage === 'sea' ? `貨現在在海上（全台共 ${r.sea} 台）`
        : `還沒出廠${r.po ? `（全台已下單 ${r.po} 台）` : ''}`
  return (
    <section className="mt-4" aria-label="貨在哪裡" data-testid="risk-flow" data-stage={r.stage}>
      <ol className="flex items-center gap-1.5">
        {steps.map((s, i) => (
          <li key={s.key} className="flex min-w-0 flex-1 items-center gap-1.5">
            <span
              className={`flex h-10 min-w-0 flex-1 items-center justify-center truncate rounded-full border px-2 text-[14px] ${at === s.key ? 'border-accent/70 bg-accent/20 text-ink' : 'border-white/10 text-sub'}`}
              aria-current={at === s.key ? 'step' : undefined}
            >{s.label}</span>
            {i < steps.length - 1 && <span className="shrink-0 text-sub" aria-hidden>→</span>}
          </li>
        ))}
      </ol>
      <p className="mt-2 text-[14px] text-ink/80">{where}</p>
    </section>
  )
}

/** 進度條：比較那一期說會來的貨，現在到哪了 */
const SEGS = [
  { key: 'delivered', label: '已送到', color: '#4ade80' },
  { key: 'waiting', label: '在倉庫等出貨', color: '#67e8f9' },
  { key: 'remaining', label: '還沒到', color: 'rgba(255,255,255,0.28)' },
  { key: 'cut', label: '少掉', color: '#f87171' },
] as const
function TrackBar({ t }: { t: NonNullable<ModelRisk['track']> }) {
  const total = Math.max(t.promised, t.delivered + t.waiting + t.remaining + t.cut)
  const arrived = t.delivered + t.waiting
  const summary = t.cut === 0 || t.cut < t.promised * 0.1
    ? `${arrived > 0 ? `已經到了 ${arrived} 台，` : ''}${t.cut > 0 ? `只少了 ${t.cut} 台` : '沒有少'}`
    : `少了 ${t.cut} 台，可能延到更後面或分給別的通路`
  return (
    <section className="mt-5 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3.5" aria-label="上次說會來的貨" data-testid="risk-track">
      <div className="text-[13px] text-sub">{md(t.from)} 時說會來 <span className="text-ink">{t.promised}</span> 台，現在：</div>
      <div className="mt-2.5 flex h-4 overflow-hidden rounded-full bg-white/[0.06]" role="img"
        aria-label={SEGS.map((g) => `${g.label} ${t[g.key]} 台`).join('，')}>
        {SEGS.map((g) => t[g.key] > 0 && (
          <span key={g.key} data-seg={g.key} data-value={t[g.key]} style={{ width: `${(t[g.key] / total) * 100}%`, background: g.color }} className="h-full border-r border-canvas/60 last:border-r-0" />
        ))}
      </div>
      <ul className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1 text-[13px]" aria-hidden>
        {SEGS.map((g) => (
          <li key={g.key} className={`flex items-center gap-1.5 ${t[g.key] > 0 ? 'text-ink/85' : 'text-sub/60'}`}>
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: g.color }} />{g.label} <span className="tabular-nums">{t[g.key]}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[14px] text-ink/80" data-testid="risk-track-summary">{summary}</p>
    </section>
  )
}

/** 倉庫保留給集雅社 vs 客人在等：兩條長條比長短 */
function ReservedBar({ r }: { r: ModelRisk }) {
  const max = Math.max(r.reserved, r.short, 1)
  const enough = r.reserved >= r.short
  const rows = [
    { key: 'reserved', label: r.reservedTotal > r.reserved ? `倉庫保留給集雅社（另 ${r.reservedTotal - r.reserved} 台已排出貨）` : '倉庫保留給集雅社', v: r.reserved, color: enough ? '#4ade80' : '#f5b04a' },
    { key: 'short', label: '客人在等', v: r.short, color: 'rgba(255,255,255,0.4)' },
  ]
  return (
    <section className="mt-5 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3.5" aria-label="倉庫保留給集雅社" data-testid="risk-reserved" data-enough={enough}>
      <ul className="space-y-2">
        {rows.map((x) => (
          <li key={x.key}>
            <div className="flex items-baseline justify-between text-[13px]"><span className="text-sub">{x.label}</span><span className="tabular-nums text-ink">{x.v} 台</span></div>
            <div className="mt-1 h-3 overflow-hidden rounded-full bg-white/[0.06]">
              <span data-bar={x.key} className="block h-full rounded-full" style={{ width: `${(x.v / max) * 100}%`, background: x.color }} />
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[14px] text-ink/80" data-testid="risk-reserved-summary">
        {r.short === 0 ? `倉庫已保留 ${r.reserved} 台給集雅社` : enough ? `夠補缺貨，還多 ${r.reserved - r.short} 台` : `還差 ${r.short - r.reserved} 台`}
      </p>
    </section>
  )
}

export function RiskModelPage() {
  const { model = '' } = useParams()
  const [sp] = useSearchParams()
  const channel = sp.get('ch') || DEFAULT_CHANNEL
  const userId = useUserId()
  const nav = useNavigate()
  const { state, data } = useRisk(userId)
  const ships = useShipFiles(userId)
  const today = todayTw()
  const exists = !!data?.cur?.models.some((m) => m.model === model)
  const r = useMemo(
    () => (data?.cur && exists ? computeModel(model, { cur: data.cur, prev: data.prev, orders: data.orders, ships, channel, today }) : null),
    [data, ships, channel, model, exists, today],
  )
  const isJys = channel === DEFAULT_CHANNEL

  // 「實際可能拿到」的原因
  let reason = ''
  if (r && isJys && r.plan > 0) {
    const later = r.plan - r.reserved, laterLikely = r.likely - r.reserved
    if (r.reserved > 0) reason = `其中 ${r.reserved} 台已經保留在倉庫${later > 0 ? `；之後排到的 ${later} 台${laterLikely < later ? (laterLikely > 0 ? `，照過去的情況可能只來 ${laterLikely} 台` : '，照過去的情況可能拿不到') : ''}` : ''}`
    else if (!r.prevDate) reason = '沒有上次資料可參考，先照表上的數字'
    else if (!r.accuracy && r.track && r.likely < r.plan) reason = `因為上次說會來的貨少了 ${r.track.cut} 台，照比例估`
    else if (!r.accuracy && r.track) reason = '上次說會來的貨大多到了或還在路上，表上的數字大致可信'
    else if (!r.accuracy) reason = `${md(r.prevDate)} 時表上沒排到集雅社的貨，先照表上的數字`
    else if (r.likely < r.plan) reason = `因為上次表上說 ${r.accuracy.predicted} 台，實際只來 ${r.accuracy.actual} 台`
    else reason = `上次表上說 ${r.accuracy.predicted} 台，實際來了 ${r.accuracy.actual} 台，表上的數字可信`
  }

  return (
    <div className="min-h-dvh pb-16">
      <TopBar left={<IconButton label="返回到貨判斷" onClick={() => (window.history.length > 1 ? nav(-1) : nav('/stock/risk'))}>{Icon.back}到貨判斷</IconButton>} />
      <main className="mx-auto max-w-2xl px-6">
        <p className="mt-1 text-[14px] text-sub">{model}・{channel}</p>
        <h1 className="sr-only">{model}</h1>
        {state === 'loading' && <p className="py-10 text-center text-sub">載入中…</p>}
        {state === 'denied' && <p className="glass-card mt-3 p-5 text-[15px] text-ink/80">這個帳號沒有到貨資料的查看權限。</p>}
        {state === 'ready' && !r && <p className="glass-card mt-3 p-5 text-[15px] text-ink/80" data-testid="risk-model-missing">最新的 LG 庫存表裡沒有 {model}。</p>}
        {r && (
          <>
            {/* 答案框：只看這裡就懂 */}
            <section className={`mt-3 rounded-3xl border px-5 py-5 ${BOX[r.overall]}`} data-testid="risk-answer" data-level={r.overall}>
              <p className="text-[30px] font-light leading-tight text-ink">{STAGE_TEXT[r.stage]}</p>
              <p className="mt-1.5 text-[16px] text-ink/85" data-testid="risk-eta">{etaText(r, today)}</p>
              <p className="mt-3 text-[13px] text-ink/70"><span className="sr-only">{LIGHT_WORD[r.overall]}：</span>{r.why.join('・')}</p>
            </section>

            <Flow r={r} />

            {isJys && r.reservedTotal > 0 && <ReservedBar r={r} />}
            {isJys && r.track && <TrackBar t={r.track} />}

            {/* 兩格數字 */}
            {isJys && r.plan > 0 ? (
              <section className="mt-5" aria-label="集雅社會拿到多少">
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3.5" data-testid="card-plan">
                    <div className="text-[13px] text-sub">表上說集雅社會拿到</div>
                    <div className="mt-1 text-[26px] font-light tabular-nums text-ink">{r.plan}<span className="ml-1 text-[14px] text-sub">台</span></div>
                  </div>
                  <div className={`rounded-2xl border px-4 py-3.5 ${r.likely < r.short ? 'border-[#f87171]/40 bg-[#f87171]/[0.07]' : 'border-white/10 bg-white/[0.04]'}`} data-testid="card-likely">
                    <div className="text-[13px] text-sub">實際可能拿到</div>
                    <div className="mt-1 text-[26px] font-light text-ink">{r.likely !== r.plan ? approxQty(r.likely) : `${r.likely} 台`}</div>
                  </div>
                </div>
                {reason && <p className="mt-2 text-[14px] text-ink/75" data-testid="card-reason">{reason}</p>}
                {r.short > 0 && <p className="mt-1 text-[14px] text-ink/75">集雅社還缺 {r.short} 台{r.likely < r.short ? '，可能不夠' : ''}</p>}
              </section>
            ) : (
              <section className="mt-5 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3.5" data-testid="card-short">
                <div className="text-[13px] text-sub">{channel}還缺</div>
                <div className="mt-1 text-[26px] font-light tabular-nums text-ink">{r.short}<span className="ml-1 text-[14px] text-sub">台</span></div>
                {isJys && r.short > 0 && <p className="mt-1 text-[13px] text-sub">表上還沒排到集雅社的貨</p>}
              </section>
            )}

            {/* 補充 */}
            {r.notes.length > 0 && (
              <section className="mt-6" aria-label="補充">
                <h2 className="text-[13px] text-sub">補充</h2>
                <ul className="mt-1.5 space-y-1.5 text-[14px] leading-relaxed text-sub" data-testid="risk-notes">
                  {r.notes.map((n) => <li key={n} className="flex gap-2"><span aria-hidden>·</span><span>{n}</span></li>)}
                </ul>
              </section>
            )}

            {/* 訂單明細：需要時再看 */}
            {r.delayed.length > 0 && (
              <details className="group mt-6 rounded-2xl border border-white/10 bg-white/[0.02]">
                <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between px-4 text-[15px] text-ink/85">
                  {channel}還沒到貨的訂單（{r.delayed.length} 張）
                  <span className="text-sub transition group-open:rotate-180" aria-hidden>⌄</span>
                </summary>
                <ul className="divide-y divide-white/[0.06] border-t border-white/10 px-4" data-testid="risk-orders">
                  {r.delayed.map((o) => (
                    <li key={o.key} className="py-2.5">
                      <div className="flex items-baseline justify-between gap-3 text-[14px]">
                        <span className="tabular-nums text-ink/90">訂單 {o.key}</span>
                        <span className="text-ink">{o.qty} 台</span>
                      </div>
                      <div className="mt-0.5 text-[13px] text-sub">
                        預計到貨 {o.history.map((h) => md(h.date)).join(' → ') || '還沒有日期'}{o.postponed ? `（改過 ${o.postponed} 次）` : ''}・{o.appointment ? `約定 ${md(o.appointment)}` : '還沒約定到貨日'}
                      </div>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <p className="mt-6 text-[12px] text-sub">資料：{md(data!.cur!.reportDate)} LG 庫存表{data!.prev ? `，和 ${md(data!.prev.reportDate)} 的比較` : '（沒有上次資料可參考）'}{r.shortSource.includes('出貨狀況') ? `；缺貨用 ${r.shortSource}` : ''}</p>
          </>
        )}
      </main>
    </div>
  )
}
