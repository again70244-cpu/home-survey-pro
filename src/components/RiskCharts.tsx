/**
 * 到貨風險圖表：只用幾種簡單的圖，每條都直接標數字與名稱（不只靠顏色）
 * - 長條：同一把尺比較「缺多少」與「會到多少」
 * - 搶貨：各通路要的量 vs LG 有的量，不夠的部分用斜線標出
 * - 交期：同一張單的預計到貨日一路往後移
 */
import type { DelayedOrder, Light } from '../stock/riskCalc'
import { md } from '../stock/riskCalc'
import { Dot } from './RiskParts'

const NEED = 'bg-[#8b93a3]'
const SHORT_STRIPES = { backgroundImage: 'repeating-linear-gradient(135deg, rgb(248 113 113 / 0.85) 0 3px, rgb(248 113 113 / 0.25) 3px 7px)' }

export interface BarRow { label: string; value: number; kind: 'need' | 'plan' | 'likely'; hint?: string }

/** 同一把尺的橫條（缺貨 vs 會到） */
export function CompareBars({ rows, label, testId, unit = '台' }: { rows: BarRow[]; label: string; testId?: string; unit?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value))
  return (
    <figure aria-label={label} data-testid={testId}>
      <div className="space-y-3">
        {rows.map((r) => (
          <div key={r.label} data-bar={r.kind} data-value={r.value}>
            <div className="flex items-baseline justify-between gap-3 text-[14px]">
              <span className="text-ink/85">{r.label}</span>
              <span className="tabular-nums text-ink">{r.value}<span className="ml-0.5 text-[12px] text-sub">{unit}</span></span>
            </div>
            <div className="mt-1 h-3 rounded-[4px] bg-white/[0.05]">
              <div
                className={`h-full rounded-[4px] ${r.kind === 'need' ? NEED : r.kind === 'likely' ? 'bg-accent' : 'border border-accent/70 bg-accent/15'}`}
                style={{ width: r.value > 0 ? `${Math.max(2, (r.value / max) * 100)}%` : 0 }}
              />
            </div>
            {r.hint && <div className="mt-0.5 text-[12px] text-sub">{r.hint}</div>}
          </div>
        ))}
      </div>
      <figcaption className="sr-only">{rows.map((r) => `${r.label} ${r.value} ${unit}`).join('，')}</figcaption>
    </figure>
  )
}

/** 搶貨：各通路要的合計 vs LG 有的量（可用＋海運），不夠的部分用斜線 */
export function GrabBars({ need, have, by }: { need: number; have: number; by: [string, number][] }) {
  const max = Math.max(1, need, have)
  const over = Math.max(0, need - have)
  const top = by.slice(0, 3)
  const rest = by.slice(3).reduce((s, x) => s + x[1], 0)
  return (
    <figure aria-label="各通路搶貨" data-testid="chart-grab">
      <div className="space-y-3">
        <div>
          <div className="flex items-baseline justify-between text-[14px]"><span className="text-ink/85">LG 有（可用＋海運）</span><span className="tabular-nums text-ink">{have}<span className="ml-0.5 text-[12px] text-sub">台</span></span></div>
          <div className="mt-1 h-3 rounded-[4px] bg-white/[0.05]"><div className="h-full rounded-[4px] bg-accent" style={{ width: have > 0 ? `${Math.max(2, (have / max) * 100)}%` : 0 }} /></div>
        </div>
        <div>
          <div className="flex items-baseline justify-between text-[14px]"><span className="text-ink/85">各通路要</span><span className="tabular-nums text-ink">{need}<span className="ml-0.5 text-[12px] text-sub">台</span></span></div>
          <div className="mt-1 flex h-3 gap-[2px] rounded-[4px] bg-white/[0.05]">
            <div className={`h-full rounded-l-[4px] ${over ? '' : 'rounded-r-[4px]'} ${NEED}`} style={{ width: `${(Math.min(need, have) / max) * 100}%` }} />
            {over > 0 && <div className="h-full rounded-r-[4px]" style={{ width: `${(over / max) * 100}%`, ...SHORT_STRIPES }} />}
          </div>
          {over > 0 && <div className="mt-1 text-right text-[13px] text-[#fca5a5]">不夠 {over} 台</div>}
        </div>
      </div>
      <p className="mt-2 text-[13px] text-sub">{top.map(([c, q]) => `${c} ${q}`).join('・')}{rest ? `・其他 ${rest}` : ''}</p>
      <figcaption className="sr-only">各通路要 {need} 台，LG 有 {have} 台{over ? `，不夠 ${over} 台` : ''}</figcaption>
    </figure>
  )
}

/** 交期：同一張單每次看到的預計到貨日，在時間軸上一路往後移 */
export function DelayTimeline({ order, today }: { order: DelayedOrder; today: string }) {
  const pts = order.history.map((h) => h.date)
  if (!pts.length) return null
  const ts = (d: string) => Date.parse(d + 'T00:00:00Z')
  const lo = Math.min(ts(pts[0]), ts(today)), hi = Math.max(ts(pts[pts.length - 1]), ts(today))
  const W = 320, PAD = 22, span = Math.max(1, hi - lo)
  const x = (d: string) => PAD + ((ts(d) - lo) / span) * (W - PAD * 2)
  const y = 40
  return (
    <figure aria-label="交期延後" data-testid="chart-delay">
      <svg viewBox={`0 0 ${W} 78`} className="w-full" role="img" aria-label={`預計到貨 ${pts.map(md).join(' → ')}，今天 ${md(today)}`}>
        <line x1={PAD} x2={W - PAD} y1={y} y2={y} stroke="rgb(255 255 255 / 0.15)" strokeWidth="1" />
        <line x1={x(today)} x2={x(today)} y1={14} y2={66} stroke="rgb(255 255 255 / 0.45)" strokeDasharray="3 3" />
        {/* 「今天」標籤靠邊時改成靠右／靠左對齊，避免被切掉 */}
        <text x={x(today) > W - 50 ? W - 2 : x(today) < 50 ? 2 : x(today)} y={76} textAnchor={x(today) > W - 50 ? 'end' : x(today) < 50 ? 'start' : 'middle'} fontSize="11" fill="var(--color-sub)">今天 {md(today)}</text>
        {pts.slice(1).map((d, i) => (
          <line key={d} x1={x(pts[i]) + 5} x2={x(d) - 5} y1={y} y2={y} stroke="#f87171" strokeWidth="2" />
        ))}
        {pts.map((d, i) => {
          const last = i === pts.length - 1
          // 相鄰標籤太近時上下交錯，避免重疊
          const up = i % 2 === 0 || pts.length < 3
          return (
            <g key={d}>
              <circle cx={x(d)} cy={y} r="5" fill={last ? '#f87171' : 'var(--color-canvas)'} stroke={last ? 'var(--color-canvas)' : '#f87171'} strokeWidth="2" />
              <text x={x(d)} y={up ? y - 11 : y + 20} textAnchor="middle" fontSize="12" fill="var(--color-ink)">{md(d)}</text>
            </g>
          )
        })}
      </svg>
      <figcaption className="mt-1 text-[13px] text-sub">
        {order.key}・{order.qty} 台・約定到貨 {order.appointment ? md(order.appointment) : '空白'}
      </figcaption>
    </figure>
  )
}

/** 警示卡：只放亮燈的項目，一個關鍵數字＋一句話 */
export function SignalTiles({ lights }: { lights: Light[] }) {
  const hot = lights.filter((l) => l.level === 'red' || l.level === 'yellow').sort((a, b) => (a.level === b.level ? 0 : a.level === 'red' ? -1 : 1))
  const ok = lights.filter((l) => l.level === 'green').map((l) => l.title)
  const na = lights.filter((l) => l.level === 'na').map((l) => l.title)
  return (
    <div>
      {hot.length > 0 && (
        <ul className="grid grid-cols-2 gap-2" aria-label="警示">
          {hot.map((l) => (
            <li key={l.key} data-light={l.key} data-level={l.level}
              className={`rounded-2xl border px-3.5 py-3 ${l.level === 'red' ? 'border-[#f87171]/40 bg-[#f87171]/[0.07]' : 'border-[#f5b04a]/40 bg-[#f5b04a]/[0.06]'}`}>
              <div className="flex items-center gap-1.5 text-[13px] text-ink/85"><Dot level={l.level} />{l.title}<span className="sr-only">（{l.level === 'red' ? '紅燈' : '黃燈'}）</span></div>
              <div className="mt-1 text-[20px] font-light tabular-nums leading-tight text-ink">{l.figure ?? (l.level === 'red' ? '紅燈' : '黃燈')}</div>
              {l.note && <div className="mt-0.5 text-[12px] leading-snug text-sub">{l.note}</div>}
            </li>
          ))}
        </ul>
      )}
      {(ok.length > 0 || na.length > 0) && (
        <p className="mt-2 text-[13px] text-sub">
          {ok.length > 0 && <span><Dot level="green" /> 正常：{ok.join('、')}</span>}
          {ok.length > 0 && na.length > 0 && <span className="mx-1.5">・</span>}
          {na.length > 0 && <span>無資料：{na.join('、')}</span>}
        </p>
      )}
    </div>
  )
}
