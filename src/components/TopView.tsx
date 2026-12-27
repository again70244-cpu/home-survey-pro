/** 開門俯視圖：機器、開門範圍、現場寬度與前方障礙物（示意，不畫門的開向） */
import type { TopViewData } from '../sim/sim'

const f = (n: number) => String(Math.round(n * 10) / 10)

export function TopView({ d }: { d: TopViewData }) {
  const depth = d.front !== null ? d.back + d.bodyD + d.front : null // 後牆 → 前方障礙物
  const W = Math.max(d.bodyW, d.spaceW ?? 0, d.openW ?? 0)
  const D = Math.max(d.back + (d.openD ?? d.bodyD), depth ?? 0)
  const u = Math.max(W, D * 1.1) / 320 // 1 個字級單位
  const cx = W / 2, pad = 30 * u
  const bad = d.openLeft !== null && d.openLeft < 0
  const sideBad = d.sideLeft !== null && d.sideLeft < 0 // 不足預留由上方檢查結果提醒
  const door = bad ? '#ff5d5d' : '#67e8f9'
  const sw = d.spaceW ?? W
  const text = { fontSize: 13 * u, textAnchor: 'middle' as const }
  return (
    <div data-testid="top-view">
      <svg viewBox={`${-pad} ${-pad} ${W + pad * 2} ${D + pad * 2}`} className="mx-auto block max-h-[340px] w-full rounded-2xl bg-white/[0.04]" role="img" aria-label="開門俯視圖">
        <rect x={cx - sw / 2} y={0} width={sw} height={depth ?? D} fill="rgb(255 255 255 / 0.06)" />
        <line x1={cx - sw / 2} x2={cx + sw / 2} y1={0} y2={0} stroke="#e7ecf5" strokeWidth={4 * u} />
        {d.spaceW !== null && [-1, 1].map((s) => (
          <line key={s} x1={cx + (s * sw) / 2} x2={cx + (s * sw) / 2} y1={0} y2={depth ?? d.back + d.bodyD} stroke="rgb(255 255 255 / 0.4)" strokeWidth={1.5 * u} />
        ))}
        <text x={cx} y={-10 * u} fill="#e7ecf5" {...text}>後牆{d.spaceW !== null ? `　寬 ${f(d.spaceW)}` : ''}</text>
        {d.openD !== null && (
          <rect x={cx - (d.openW ?? d.bodyW) / 2} y={d.back + d.bodyD} width={d.openW ?? d.bodyW} height={d.openD - d.bodyD} fill={door} fillOpacity={0.12} stroke={door} strokeWidth={1.5 * u} strokeDasharray={`${6 * u} ${4 * u}`} />
        )}
        <rect x={cx - d.bodyW / 2} y={d.back} width={d.bodyW} height={d.bodyD} fill={sideBad ? 'rgb(255 93 93 / 0.45)' : 'rgb(255 255 255 / 0.7)'} />
        <text x={cx} y={d.back + d.bodyD / 2} dominantBaseline="middle" fill={sideBad ? '#fff' : '#0b0f18'} {...text}>{f(d.bodyW)} × {f(d.bodyD)}</text>
        {d.openD !== null && <text x={cx} y={d.back + (d.bodyD + d.openD) / 2} dominantBaseline="middle" fill={door} {...text}>開門範圍</text>}
        {depth !== null && (
          <>
            <line x1={cx - W / 2} x2={cx + W / 2} y1={depth} y2={depth} stroke="#f5b04a" strokeWidth={3 * u} />
            <text x={cx} y={depth + 17 * u} fill="#f5b04a" {...text}>前方障礙物</text>
          </>
        )}
      </svg>
      <ul className="mt-3 space-y-1.5 text-[15px]">
        {d.sideLeft !== null && <Row label={`左右合計（建議預留 ${f(d.sideNeed)}）`} v={d.sideLeft} k="side" />}
        {d.openLeft !== null && <Row label="開門 90 度後，前方" v={d.openLeft} k="open" />}
        {d.openD === null && <li className="text-[13px] text-sub">這個型號沒有開門尺寸，請現場比對門片範圍。</li>}
      </ul>
      <p className="mt-2 text-[12px] text-sub">示意圖，以現場丈量為準。機器離後牆 {f(d.back)} 公分、左右置中，沒有畫門的開向。</p>
    </div>
  )
}

function Row({ label, v, k }: { label: string; v: number; k: string }) {
  return (
    <li className="flex items-baseline justify-between gap-3" data-left={k} data-value={v}>
      <span className="text-ink/75">{label}</span>
      <b className={`font-medium tabular-nums ${v < 0 ? 'text-[#ff8a8a]' : 'text-ink'}`}>{v < 0 ? `不足 ${f(-v)}` : `剩 ${f(v)}`} 公分</b>
    </li>
  )
}
