/**
 * 貨況頁底部的「工具」：切換判斷的通路、匯出交期延後／已取消清單、上傳集雅社出貨狀況（只在這台裝置）
 */
import { useMemo, useRef, useState } from 'react'
import { Icon } from './ui'
import { download } from './RiskParts'
import { removeShipFile, saveShipFile, todayTw } from '../stock/risk'
import { cancelledList, delayList, md, type RiskInput, type ShipFile } from '../stock/riskCalc'
import { cancelledRows, delayRows } from '../stock/riskExport'
import { parseShipFile } from '../stock/shipFile'
import { toCsv, writeXlsx } from '../lib/xlsx'

export function RiskTools({ userId, input, ships, channel, channels, onChannel }: {
  userId: string; input: RiskInput; ships: ShipFile[]; channel: string; channels: string[]; onChannel: (c: string) => void
}) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const delays = useMemo(() => delayList(input), [input])
  const cancels = useMemo(() => cancelledList(ships), [ships])
  const latestShip = ships.length ? [...ships].sort((a, b) => b.date.localeCompare(a.date))[0] : null
  const data = { cur: input.cur }

  async function onFiles(files: FileList | null) {
    setMsg(null)
    for (const f of Array.from(files ?? [])) {
      try {
        const sf = parseShipFile(new Uint8Array(await f.arrayBuffer()), f.name, todayTw())
        await saveShipFile(userId, sf)
        setMsg({ ok: true, text: `已讀取 ${f.name}（${md(sf.date)}，${sf.rows.length} 筆出貨資料）` })
      } catch (e) {
        setMsg({ ok: false, text: `${f.name}：${e instanceof Error ? e.message : String(e)}` })
      }
    }
    if (fileRef.current) fileRef.current.value = ''
  }
  const stamp = data?.cur ? data.cur.reportDate.replace(/-/g, '').slice(2) : ''
  const exportList = (kind: 'delay' | 'cancel', fmt: 'csv' | 'xlsx') => {
    const rows = kind === 'delay' ? delayRows(delays) : cancelledRows(cancels)
    const name = `${kind === 'delay' ? '交期延後清單' : '已取消清單'}-${channel}-${stamp}`
    if (fmt === 'csv') download(`${name}.csv`, toCsv(rows), 'text/csv;charset=utf-8')
    else download(`${name}.xlsx`, writeXlsx([{ name: kind === 'delay' ? '交期延後' : '已取消', rows }]), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  }

  return (
    <>
    {/* 工具：匯出、上傳出貨狀況（不常用，收起來） */}
    <details className="group mt-6 rounded-2xl border border-white/10 bg-white/[0.02]" data-testid="risk-tools">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 text-[15px] text-ink/85">
        <span>通路、匯出清單、上傳出貨狀況<span className="ml-1.5 text-[12px] text-sub">{latestShip ? `已有 ${md(latestShip.date)} 出貨狀況` : ''}</span></span>
        <span className="text-sub transition group-open:rotate-180" aria-hidden>⌄</span>
      </summary>
      <div className="border-t border-white/10 px-4 pb-5 pt-3">
        <label className="flex items-center gap-2 text-[14px] text-ink">
          <span className="text-sub">判斷的通路</span>
          <select aria-label="通路" value={channel} onChange={(e) => onChannel(e.target.value)} className="glass h-10 max-w-[12rem] rounded-full bg-transparent px-3 text-ink outline-none">
            {channels.map((c) => <option key={c} value={c} className="bg-canvas">{c}</option>)}
          </select>
        </label>
        <div className="mt-5" />
    <section aria-label="清單匯出">
      <h2 className="text-[15px] text-sub">清單匯出</h2>
      <div className="mt-2 space-y-2">
        {([['delay', '交期延後清單', delays.length], ['cancel', '已取消清單', cancels.length]] as const).map(([k, label, n]) => (
          <div key={k} className="flex items-center gap-2 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3" data-testid={`export-${k}`}>
            <div className="min-w-0 flex-1">
              <div className="text-[15px] text-ink">{label}</div>
              <div className="text-[12px] text-sub">{n} 筆{k === 'cancel' && !ships.length ? '・需要上傳集雅社出貨狀況' : k === 'delay' ? `・${channel}` : ''}</div>
            </div>
            <button type="button" disabled={!n} onClick={() => exportList(k, 'csv')} className="glass h-9 rounded-full px-3 text-[13px] text-ink disabled:opacity-40">CSV</button>
            <button type="button" disabled={!n} onClick={() => exportList(k, 'xlsx')} className="glass h-9 rounded-full px-3 text-[13px] text-ink disabled:opacity-40">Excel</button>
          </div>
        ))}
      </div>
    </section>

    <section className="mt-6" aria-label="集雅社出貨狀況">
      <h2 className="text-[15px] text-sub">集雅社出貨狀況（選填）</h2>
      <p className="mt-1 text-[13px] leading-relaxed text-sub">補上兩期庫存表之間最新的缺貨量與預計到貨日。檔案只在這台裝置讀取，不會上傳。</p>
      <ul className="mt-2 space-y-2">
        {ships.map((f) => (
          <li key={f.date} className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-2.5" data-testid="ship-file">
            <div className="min-w-0 flex-1">
              <div className="truncate text-[15px] text-ink">{md(f.date)} 出貨狀況</div>
              <div className="truncate text-[12px] text-sub">{f.name}・出貨 {f.rows.length} 筆・結案 {f.closed.length} 筆</div>
            </div>
            <button type="button" aria-label={`移除 ${md(f.date)} 出貨狀況`} onClick={() => void removeShipFile(userId, f.date)} className="flex h-10 w-10 items-center justify-center rounded-full text-[20px] text-sub active:text-ink">×</button>
          </li>
        ))}
      </ul>
      <input ref={fileRef} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" multiple className="hidden" onChange={(e) => void onFiles(e.target.files)} data-testid="ship-input" />
      <button type="button" onClick={() => fileRef.current?.click()} className="glass mt-2 flex h-11 w-full items-center justify-center gap-2 rounded-full text-[15px] text-ink">{Icon.plus}選擇出貨狀況檔案</button>
    </section>
      </div>
    </details>
      {msg && <p className={`mt-2 text-[14px] ${msg.ok ? 'text-[#86efac]' : 'text-[#fca5a5]'}`} role="status">{msg.text}</p>}
    </>
  )
}
