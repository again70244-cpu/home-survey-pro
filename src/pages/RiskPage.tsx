/**
 * 型號到貨風險：所有型號清單（有缺貨或有警示的才列出），依風險排序
 * 資料：每週 LG 庫存表（雲端自動同步）＋ 選填的集雅社出貨狀況（只在這台裝置）
 */
import { useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useUserId } from '../auth/AuthProvider'
import { Icon, IconButton, PageTitle, StickySearch, TopBar } from '../components/ui'
import { LightChips, download } from '../components/RiskParts'
import { StatusChip } from '../components/StockCharts'
import { refreshRisk, removeShipFile, saveShipFile, todayTw, useRisk, useRiskPhase, useShipFiles } from '../stock/risk'
import { cancelledList, computeAll, delayList, DEFAULT_CHANNEL, listChannels, md, type RiskInput } from '../stock/riskCalc'
import { cancelledRows, delayRows } from '../stock/riskExport'
import { parseShipFile } from '../stock/shipFile'
import { toCsv, writeXlsx } from '../lib/xlsx'

const PAGE = 60

export function RiskPage() {
  const userId = useUserId()
  const nav = useNavigate()
  const [sp, setSp] = useSearchParams()
  const channel = sp.get('ch') || DEFAULT_CHANNEL
  const { state, data } = useRisk(userId)
  const phase = useRiskPhase()
  const ships = useShipFiles(userId)
  const [q, setQ] = useState('')
  const [redOnly, setRedOnly] = useState(false)
  const [limit, setLimit] = useState(PAGE)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const input: RiskInput | null = useMemo(
    () => (data?.cur ? { cur: data.cur, prev: data.prev, orders: data.orders, ships, channel, today: todayTw() } : null),
    [data, ships, channel],
  )
  const all = useMemo(() => (input ? computeAll(input) : []), [input])
  const channels = useMemo(() => listChannels(data?.cur ?? null), [data])
  const key = q.trim().toUpperCase()
  const list = useMemo(() => all.filter((r) => (!redOnly || r.reds > 0) && (!key || r.model.toUpperCase().includes(key))), [all, redOnly, key])
  const reds = all.filter((r) => r.reds > 0).length
  const delays = useMemo(() => (input ? delayList(input) : []), [input])
  const cancels = useMemo(() => cancelledList(ships), [ships])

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
    <div className="min-h-dvh pb-16">
      <TopBar left={<IconButton label="返回到貨" onClick={() => nav('/stock')}>{Icon.back}到貨</IconButton>} />
      <main className="mx-auto max-w-2xl px-6">
        <PageTitle
          title="到貨風險"
          meta={data?.cur ? (
            <>
              <span data-testid="risk-source">{md(data.cur.reportDate)} 庫存表{data.prev ? `・比對 ${md(data.prev.reportDate)}` : '・還沒有上一期'}</span>
              {data.cur.sheetDate && data.cur.sheetDate !== data.cur.reportDate && <span className="text-[#f6c27a]" data-testid="risk-date-mismatch">表名日期 {md(data.cur.sheetDate)} 與檔名不一致</span>}
            </>
          ) : undefined}
        />
        {state === 'loading' && <p className="py-10 text-center text-sub">{phase === 'error' ? '目前無法連線，請稍後再試' : '載入中…'}</p>}
        {state === 'denied' && <p className="glass-card p-5 text-[15px] text-ink/80" data-testid="risk-denied">這個帳號沒有到貨資料的查看權限。</p>}
        {state === 'ready' && !data?.cur && (
          <p className="glass-card p-5 text-[15px] text-ink/80" data-testid="risk-empty">還沒有收到 LG 庫存表。每週收到後會自動更新。</p>
        )}
      </main>

      {state === 'ready' && data?.cur && (
        <>
          <StickySearch value={q} onChange={(v) => { setQ(v); setLimit(PAGE) }} placeholder="搜尋型號，例如 SD250HB" label="搜尋風險型號" upper testId="risk-search" />
          <main className="mx-auto max-w-2xl px-6 pt-2">
            <div className="flex flex-wrap items-center gap-2">
              <label className="glass flex h-10 items-center gap-2 rounded-full pl-4 pr-2 text-[14px] text-ink">
                <span className="text-sub">通路</span>
                <select aria-label="通路" value={channel} onChange={(e) => { setSp(e.target.value === DEFAULT_CHANNEL ? {} : { ch: e.target.value }, { replace: true }); setLimit(PAGE) }} className="h-9 max-w-[11rem] bg-transparent pr-1 text-ink outline-none">
                  {channels.map((c) => <option key={c} value={c} className="bg-canvas">{c}</option>)}
                </select>
              </label>
              <button type="button" aria-pressed={redOnly} onClick={() => setRedOnly((v) => !v)} className={`h-10 rounded-full px-4 text-[14px] transition-colors duration-500 ${redOnly ? 'border border-[#f87171]/60 bg-[#f87171]/20 text-[#fecaca]' : 'glass text-ink'}`}>
                只看紅燈 {reds}
              </button>
              <button type="button" onClick={() => void refreshRisk(userId)} className="ml-auto h-10 rounded-full px-3 text-[13px] text-sub active:text-ink" disabled={phase === 'loading'}>
                {phase === 'loading' ? '更新中…' : '重新整理'}
              </button>
            </div>
            <p className="mt-3 text-[13px] text-sub" data-testid="risk-summary">
              {all.length} 款有缺貨或警示・紅燈 {reds} 款{key || redOnly ? `・顯示 ${list.length} 款` : ''}
            </p>

            <ul className="mt-2 divide-y divide-white/[0.07] overflow-hidden rounded-3xl border border-white/10 bg-white/[0.03]" aria-label="風險型號">
              {list.slice(0, limit).map((r) => (
                <li key={r.model}>
                  <button type="button" onClick={() => nav(`/stock/risk/${encodeURIComponent(r.model)}${channel === DEFAULT_CHANNEL ? '' : `?ch=${encodeURIComponent(channel)}`}`)} className="flex w-full items-start gap-3 px-4 py-3.5 text-left active:bg-white/[0.05]" data-model={r.model}>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[17px] text-ink">{r.model}</span>
                        <StatusChip status={r.status} />
                      </div>
                      <div className="mt-1.5"><LightChips lights={r.lights} /></div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="text-[12px] text-sub">缺貨</div>
                      <div className={`text-[20px] font-light tabular-nums ${r.short > 0 ? 'text-ink' : 'text-sub'}`}>{r.short}</div>
                    </div>
                    <span className="self-center text-sub" aria-hidden>{Icon.chevron}</span>
                  </button>
                </li>
              ))}
              {!list.length && <li className="px-4 py-8 text-center text-[15px] text-sub">{key ? '找不到符合的型號（只列出有缺貨或警示的型號）' : '目前沒有需要注意的型號'}</li>}
            </ul>
            {list.length > limit && (
              <button type="button" onClick={() => setLimit((n) => n + PAGE)} className="glass mt-3 h-11 w-full rounded-full text-[14px] text-ink">再顯示 {Math.min(PAGE, list.length - limit)} 款（共 {list.length} 款）</button>
            )}

            <section className="mt-8" aria-label="清單匯出">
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

            <section className="mt-8" aria-label="集雅社出貨狀況">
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
              {msg && <p className={`mt-2 text-[14px] ${msg.ok ? 'text-[#86efac]' : 'text-[#fca5a5]'}`} role="status">{msg.text}</p>}
            </section>
          </main>
        </>
      )}
    </div>
  )
}
