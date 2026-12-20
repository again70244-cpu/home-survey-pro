import { daysSince, shortDate, STALE_DAYS } from '../stock/stock'

/** 庫存表太久沒更新：提醒可能沒寄到信，告訴使用者怎麼補（放進雲端資料夾） */
export function StaleNotice({ reportDate, testId }: { reportDate: string; testId: string }) {
  const days = daysSince(reportDate)
  if (days <= STALE_DAYS) return null
  return (
    <div role="note" className="mb-2 rounded-2xl border border-[#f5b04a]/40 bg-[#f5b04a]/10 px-4 py-2.5 text-[14px] leading-relaxed text-[#f6c27a]" data-testid={testId}>
      <p className="font-medium">庫存表停在 {shortDate(reportDate)}，已經 {days} 天沒有新的一期</p>
      <p className="text-[13px] text-[#f6c27a]/85">可能沒寄到信。請把 LG 庫存表放進 Google 雲端硬碟「LG庫存表補匯入」資料夾，一小時內會自動更新。</p>
    </div>
  )
}
