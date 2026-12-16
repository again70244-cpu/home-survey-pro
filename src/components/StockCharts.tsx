/**
 * 到貨圖表（單一數列：各週預計到店量，只用一種顏色；深淺代表數量）
 * - WeekBars：直條圖，數字直接標在條上（只標有到貨的週）
 * - HeatCell：清單用的小格子，數量越多越亮
 * - StatusChip：停產／暫停／正常，一律有文字，不只靠顏色
 */
import { shortDate } from '../stock/stock'

export function StatusChip({ status }: { status: string | null }) {
  if (!status) return null
  const tone = status === '正常' ? 'border-[#4ade80]/40 text-[#86efac]' : status === '暫停' ? 'border-[#f5b04a]/45 text-[#f6c27a]' : 'border-white/20 text-sub'
  return <span className={`inline-flex h-6 shrink-0 items-center rounded-full border px-2 text-[12px] ${tone}`} data-status={status}>{status}</span>
}

/** 本週變停產（上一份庫存表還不是停產）：紅色醒目標示 */
export function NewEolChip() {
  return <span className="inline-flex h-6 shrink-0 items-center rounded-full border border-[#f87171]/50 bg-[#f87171]/15 px-2 text-[12px] text-[#fca5a5]" data-testid="new-eol">本週停產</span>
}

/** 依當週最大值分 4 階（單一色相，由淡到亮） */
export function heatStep(q: number, max: number): 0 | 1 | 2 | 3 | 4 {
  if (q <= 0 || max <= 0) return 0
  const r = q / max
  return r > 0.75 ? 4 : r > 0.45 ? 3 : r > 0.2 ? 2 : 1
}
const HEAT = ['bg-white/[0.04] text-ink/25', 'bg-[#67e8f9]/20 text-ink', 'bg-[#67e8f9]/40 text-ink', 'bg-[#67e8f9]/70 text-[#06232a]', 'bg-[#67e8f9] text-[#06232a] shadow-[0_0_12px_rgb(103_232_249/0.55)]']

export function HeatCell({ q, max, date }: { q: number; max: number; date: string }) {
  const s = heatStep(q, max)
  return (
    <span title={`${shortDate(date)}：${q} 台`} data-q={q} className={`flex h-9 items-center justify-center rounded-[10px] text-[14px] tabular-nums transition-colors duration-700 ${HEAT[s]} ${s ? 'font-medium' : ''}`}>
      {q > 0 ? q : '–'}
    </span>
  )
}

export function WeekBars({ weekDates, values, label }: { weekDates: string[]; values: number[]; label: string }) {
  const max = Math.max(1, ...values)
  const H = 96
  return (
    <figure className="mt-3" aria-label={label}>
      <div className="grid items-end gap-2" style={{ gridTemplateColumns: `repeat(${weekDates.length}, minmax(0, 1fr))`, height: H + 22 }}>
        {values.map((q, i) => (
          <div key={weekDates[i]} className="flex h-full flex-col items-center justify-end" data-week={weekDates[i]} data-q={q}>
            <span className={`mb-1 text-[13px] tabular-nums ${q ? 'text-ink' : 'text-ink/25'}`}>{q || '–'}</span>
            <span
              className={`w-full max-w-[36px] rounded-t-[4px] ${q ? 'bg-accent shadow-[0_0_10px_rgb(103_232_249/0.45)]' : 'bg-white/[0.08]'}`}
              style={{ height: q ? Math.max(4, Math.round((q / max) * H)) : 2, transition: 'height 900ms cubic-bezier(.22,1,.36,1)' }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1.5 grid gap-2 border-t border-white/15 pt-1.5" style={{ gridTemplateColumns: `repeat(${weekDates.length}, minmax(0, 1fr))` }}>
        {weekDates.map((d) => <span key={d} className="text-center text-[12px] tabular-nums text-sub">{shortDate(d)}</span>)}
      </div>
      <figcaption className="sr-only">{weekDates.map((d, i) => `${shortDate(d)} ${values[i]} 台`).join('，')}</figcaption>
    </figure>
  )
}
