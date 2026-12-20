/**
 * 型號進倉／到貨判斷：清單
 * 每個型號一行：燈號、型號、一句狀態（全台數字）、預計到貨日；紅燈排最前面
 * 預設只列出這個通路有缺貨的型號（可切到全部）、可只看紅燈；匯出與上傳收在「工具」
 * 資料：每週 LG 庫存表（雲端自動同步）＋ 選填的集雅社出貨狀況（只在這台裝置）
 */
import { StaleNotice } from '../components/StaleNotice'
import { useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useUserId } from '../auth/AuthProvider'
import { Icon, IconButton, PageTitle, StickySearch, TopBar } from '../components/ui'
import { download } from '../components/RiskParts'
import { refreshRisk, removeShipFile, saveShipFile, todayTw, useRisk, useRiskPhase, useShipFiles } from '../stock/risk'
import { cancelledList, computeAll, delayList, DEFAULT_CHANNEL, listChannels, md, type ModelRisk, type RiskInput } from '../stock/riskCalc'
import { cancelledRows, delayRows } from '../stock/riskExport'
import { parseShipFile } from '../stock/shipFile'
import { toCsv, writeXlsx } from '../lib/xlsx'

const PAGE = 60
const LIGHT_WORD = { red: '紅燈', yellow: '黃燈', green: '綠燈' }
const DOT = { red: 'bg-[#f87171] shadow-[0_0_8px_rgb(248_113_113/0.6)]', yellow: 'bg-[#f5b04a]', green: 'bg-[#4ade80]/80' }
/** 清單的一句狀態（數字都是全台） */
export function statusLine(r: ModelRisk): string {
  if (r.stage === 'warehouse') return `LG 倉庫有 ${r.avail} 台，已進倉`
  if (r.stage === 'sea') return `海上 ${r.sea} 台，還沒進倉`
  return r.po ? `還沒出廠，已下單 ${r.po} 台` : '還沒出廠'
}

export function RiskPage() {
  const userId = useUserId()
  const nav = useNavigate()
  const [sp, setSp] = useSearchParams()
  const channel = sp.get('ch') || DEFAULT_CHANNEL
  const { state, data } = useRisk(userId)
  const phase = useRiskPhase()
  const ships = useShipFiles(userId)
  const [q, setQ] = useState('')
  const [showAll, setShowAll] = useState(false)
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
  const shortList = useMemo(() => all.filter((r) => r.short > 0), [all])
  const base = showAll ? all : shortList
  const list = useMemo(() => base.filter((r) => (!key || r.model.toUpperCase().includes(key)) && (!redOnly || r.overall === 'red')), [base, key, redOnly])
  const shortQty = shortList.reduce((s, r) => s + r.short, 0)
  // 概況：紅黃綠各幾款
  const counts = useMemo(() => ({ red: base.filter((r) => r.overall === 'red').length, yellow: base.filter((r) => r.overall === 'yellow').length, green: base.filter((r) => r.overall === 'green').length }), [base])
  const latestShip = ships.length ? [...ships].sort((a, b) => b.date.localeCompare(a.date))[0] : null
  const shipUsed = !!latestShip && !!data?.cur && latestShip.date > data.cur.reportDate && channel === DEFAULT_CHANNEL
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
      <TopBar
        left={<IconButton label="返回到貨" onClick={() => nav('/stock')}>{Icon.back}到貨</IconButton>}
        right={state === 'ready' ? (
          <button type="button" aria-label={phase === 'loading' ? '更新中' : '重新整理'} onClick={() => void refreshRisk(userId)} disabled={phase === 'loading'}
            className="glass flex h-11 w-11 items-center justify-center rounded-full text-sub active:text-ink">
            <span className={phase === 'loading' ? 'animate-spin' : ''}>{Icon.refresh}</span>
          </button>
        ) : undefined}
      />
      <main className="mx-auto max-w-2xl px-6">
        <PageTitle
          title="進倉／到貨判斷"
          meta={data?.cur ? (
            <>
              <span data-testid="risk-source">{md(data.cur.reportDate)} 庫存表{data.prev ? `・比對 ${md(data.prev.reportDate)}` : '・還沒有上一期'}{shipUsed ? `・缺貨用 ${md(latestShip!.date)} 出貨狀況` : ''}</span>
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
            <StaleNotice reportDate={data.cur.reportDate} testId="risk-stale" />
            <div className="flex flex-wrap items-center gap-2">
              <label className="glass flex h-10 items-center gap-2 rounded-full pl-4 pr-2 text-[14px] text-ink">
                <span className="text-sub">通路</span>
                <select aria-label="通路" value={channel} onChange={(e) => { setSp(e.target.value === DEFAULT_CHANNEL ? {} : { ch: e.target.value }, { replace: true }); setLimit(PAGE) }} className="h-9 max-w-[11rem] bg-transparent pr-1 text-ink outline-none">
                  {channels.map((c) => <option key={c} value={c} className="bg-canvas">{c}</option>)}
                </select>
              </label>
              <div className="glass flex h-10 items-center rounded-full p-1 text-[14px]" role="group" aria-label="顯示範圍">
                {([[false, `有缺貨 ${shortList.length}`], [true, `全部 ${all.length}`]] as const).map(([v, label]) => (
                  <button key={label} type="button" aria-pressed={showAll === v} onClick={() => { setShowAll(v); setLimit(PAGE) }}
                    className={`h-8 rounded-full px-3 transition-colors duration-300 ${showAll === v ? 'bg-white/15 text-ink' : 'text-sub'}`}>{label}</button>
                ))}
              </div>
            </div>

            <button type="button" aria-pressed={redOnly} onClick={() => { setRedOnly((v) => !v); setLimit(PAGE) }}
              className={`mt-2 h-10 rounded-full px-4 text-[14px] transition-colors duration-300 ${redOnly ? 'border border-[#f87171]/60 bg-[#f87171]/20 text-[#fecaca]' : 'glass text-ink'}`}>
              只看紅燈 {counts.red}
            </button>

            {/* 概況：缺幾款；紅黃綠各幾款（長條） */}
            <section className="glass-card mt-3 p-4" data-testid="risk-overview">
              <p className="text-[16px] leading-relaxed text-ink" data-testid="risk-summary">
                {shortList.length ? <>{channel}有 {shortList.length} 款缺貨，共 {shortQty} 台</> : `${channel}目前沒有缺貨`}
              </p>
              {base.length > 0 && (
                <figure className="mt-3" aria-label="紅黃綠燈各幾款" data-testid="chart-lights">
                  <div className="flex h-3 gap-[2px] overflow-hidden rounded-[4px]">
                    {(['red', 'yellow', 'green'] as const).map((k) => counts[k] > 0 && <span key={k} className={DOT[k].split(' ')[0]} style={{ width: `${(counts[k] / base.length) * 100}%` }} data-bar={k} data-value={counts[k]} />)}
                  </div>
                  <figcaption className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-ink/85">
                    {(['red', 'yellow', 'green'] as const).map((k) => (
                      <span key={k} className="inline-flex items-center gap-1.5"><span className={`inline-block h-2.5 w-2.5 rounded-full ${DOT[k]}`} aria-hidden />{LIGHT_WORD[k]} {counts[k]} 款</span>
                    ))}
                  </figcaption>
                </figure>
              )}
            </section>

            <ul className="mt-4 divide-y divide-white/[0.07] overflow-hidden rounded-3xl border border-white/10 bg-white/[0.03]" aria-label="風險型號">
              {list.slice(0, limit).map((r) => (
                <li key={r.model}>
                  <button type="button" onClick={() => nav(`/stock/risk/${encodeURIComponent(r.model)}${channel === DEFAULT_CHANNEL ? '' : `?ch=${encodeURIComponent(channel)}`}`)}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-white/[0.05]" data-model={r.model} data-level={r.overall}>
                    <span className={`h-3 w-3 shrink-0 rounded-full ${DOT[r.overall]}`} aria-hidden />
                    <span className="sr-only">{LIGHT_WORD[r.overall]}</span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[17px] text-ink">{r.model}</div>
                      <div className="mt-0.5 truncate text-[13px] text-sub">{statusLine(r)}</div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="text-[11px] text-sub">預計到貨</div>
                      <div className="text-[16px] tabular-nums text-ink">{r.eta ? md(r.eta) : '–'}</div>
                    </div>
                    <span className="text-sub" aria-hidden>{Icon.chevron}</span>
                  </button>
                </li>
              ))}
              {!list.length && <li className="px-4 py-8 text-center text-[15px] text-sub">{key ? `找不到符合的型號${showAll ? '' : '（目前只列出有缺貨的，可切到「全部」）'}` : redOnly ? '目前沒有紅燈的型號' : showAll ? '目前沒有需要注意的型號' : '目前沒有缺貨的型號'}</li>}
            </ul>
            {list.length > limit && (
              <button type="button" onClick={() => setLimit((n) => n + PAGE)} className="glass mt-3 h-11 w-full rounded-full text-[14px] text-ink">再顯示 {Math.min(PAGE, list.length - limit)} 款（共 {list.length} 款）</button>
            )}

            {/* 工具：匯出、上傳出貨狀況（不常用，收起來） */}
            <details className="group mt-6 rounded-2xl border border-white/10 bg-white/[0.02]" data-testid="risk-tools">
              <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 text-[15px] text-ink/85">
                <span>匯出清單、上傳出貨狀況<span className="ml-1.5 text-[12px] text-sub">{latestShip ? `已有 ${md(latestShip.date)} 出貨狀況` : ''}</span></span>
                <span className="text-sub transition group-open:rotate-180" aria-hidden>⌄</span>
              </summary>
              <div className="border-t border-white/10 px-4 pb-5 pt-3">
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
          </main>
        </>
      )}
    </div>
  )
}
