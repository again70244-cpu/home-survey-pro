/**
 * 到貨風險共用元件：紅黃綠燈（一律附文字，不只靠顏色）、數字卡片、檔案下載
 */
import type { ReactNode } from 'react'
import type { Level, Light } from '../stock/riskCalc'

export const LEVEL_TEXT: Record<Level, string> = { red: '紅燈', yellow: '黃燈', green: '正常', na: '無資料' }
const DOT: Record<Level, string> = {
  red: 'bg-[#f87171] shadow-[0_0_8px_rgb(248_113_113/0.6)]',
  yellow: 'bg-[#f5b04a]',
  green: 'bg-[#4ade80]/80',
  na: 'border border-white/25 bg-transparent',
}
const TONE: Record<Level, string> = {
  red: 'border-[#f87171]/45 bg-[#f87171]/10 text-[#fca5a5]',
  yellow: 'border-[#f5b04a]/45 bg-[#f5b04a]/10 text-[#f6c27a]',
  green: 'border-[#4ade80]/35 text-[#86efac]',
  na: 'border-white/15 text-sub',
}

export function Dot({ level }: { level: Level }) {
  return <span className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${DOT[level]}`} aria-hidden />
}

/** 清單用：只列出紅燈、黃燈的項目名稱 */
export function LightChips({ lights }: { lights: Light[] }) {
  const hot = lights.filter((l) => l.level === 'red' || l.level === 'yellow').sort((a, b) => (a.level === b.level ? 0 : a.level === 'red' ? -1 : 1))
  if (!hot.length) return <span className="text-[12px] text-sub">無警示</span>
  return (
    <span className="flex flex-wrap gap-1.5">
      {hot.map((l) => (
        <span key={l.key} className={`inline-flex h-6 items-center gap-1 rounded-full border px-2 text-[12px] ${TONE[l.level]}`} data-light={l.key} data-level={l.level}>
          <Dot level={l.level} />{l.title}
        </span>
      ))}
    </span>
  )
}

export function LightRow({ light }: { light: Light }) {
  return (
    <li className="flex gap-3 py-3" data-light={light.key} data-level={light.level}>
      <span className="pt-1.5"><Dot level={light.level} /></span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="text-[16px] text-ink">{light.title}</span>
          <span className={`rounded-full border px-2 text-[12px] ${TONE[light.level]}`}>{LEVEL_TEXT[light.level]}</span>
        </div>
        <p className="mt-0.5 text-[14px] leading-relaxed text-ink/75">{light.detail}</p>
      </div>
    </li>
  )
}

export function Stat({ label, value, unit = '台', hint, tone, testId }: { label: string; value: ReactNode; unit?: string; hint?: ReactNode; tone?: 'warn'; testId?: string }) {
  return (
    <div className={`rounded-2xl border px-3.5 py-3 ${tone === 'warn' ? 'border-[#f87171]/40 bg-[#f87171]/[0.07]' : 'border-white/10 bg-white/[0.04]'}`} data-testid={testId}>
      <div className="text-[13px] text-sub">{label}</div>
      <div className="mt-0.5 text-[24px] font-light tabular-nums text-ink">
        {value ?? '–'}{value !== null && value !== undefined && unit && <span className="ml-1 text-[13px] text-sub">{unit}</span>}
      </div>
      {hint && <div className="mt-0.5 text-[12px] leading-snug text-sub">{hint}</div>}
    </div>
  )
}

/** 下載檔案（瀏覽器內產生，不經過網路） */
export function download(name: string, data: Uint8Array | string, type: string) {
  const blob = new Blob([typeof data === 'string' ? data : (data as Uint8Array<ArrayBuffer>)], { type })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}
