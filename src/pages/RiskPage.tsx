/**
 * 型號到貨風險：清單
 * 預設只列出這個通路有缺貨的型號（可切到全部），依風險排序；上方概況圖；匯出與上傳收在「工具」
 * 資料：每週 LG 庫存表（雲端自動同步）＋ 選填的集雅社出貨狀況（只在這台裝置）
 */
import { useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useUserId } from '../auth/AuthProvider'
import { Icon, IconButton, PageTitle, StickySearch, TopBar } from '../components/ui'
import { download } from '../components/RiskParts'
import { StatusChip } from '../components/StockCharts'
import { refreshRisk, removeShipFile, saveShipFile, todayTw, useRisk, useRiskPhase, useShipFiles } from '../stock/risk'
import { cancelledList, computeAll, delayList, DEFAULT_CHANNEL, LIGHT_TITLES, listChannels, md, type LightKey, type ModelRisk, type RiskInput } from '../stock/riskCalc'
import { cancelledRows, delayRows } from '../stock/riskExport'
import { parseShipFile } from '../stock/shipFile'
import { toCsv, writeXlsx } from '../lib/xlsx'

const PAGE = 60
/** 列表上警示的排列順序：越影響客人拿到貨的越前面 */
const ORDER: LightKey[] = ['delay', 'stuck', 'forecast', 'gap', 'slower', 'grab']
const redKeys = (r: ModelRisk) => ORDER.filter((k) => r.lights.some((l) => l.key === k && l.level === 'red'))
const yellowKeys = (r: ModelRisk) => ORDER.filter((k) => r.lights.some((l) => l.key === k && l.level === 'yellow'))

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
  const [issue, setIssue] = useState<LightKey | null>(null)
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
  const list = useMemo(() => base.filter((r) => (!key || r.model.toUpperCase().includes(key)) && (!issue || redKeys(r).includes(issue))), [base, key, issue])
  const shortQty = shortList.reduce((s, r) => s + r.short, 0)
  // 概況圖：有缺貨的型號裡，各種紅燈各有幾款
  const issueRows = useMemo(() => ORDER.map((k) => ({ key: k, label: LIGHT_TITLES[k], value: base.filter((r) => redKeys(r).includes(k)).length }))
    .filter((x) => x.value > 0).sort((a, b) => b.value - a.value), [base])
  const issueMax = Math.max(1, ...issueRows.map((x) => x.value))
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
          title="到貨風險"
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

            {/* 概況：缺幾款、幾台；最常見的問題 */}
            <section className="glass-card mt-3 p-4" data-testid="risk-overview">
              <p className="text-[16px] leading-relaxed text-ink" data-testid="risk-summary">
                {shortList.length ? <>{channel}有 <b className="font-normal text-[#fca5a5]">{shortList.length}</b> 款缺貨，共 {shortQty} 台</> : `${channel}目前沒有缺貨`}
              </p>
              {issueRows.length > 0 && (
                <>
                  <p className="mt-3 text-[13px] text-sub">最常見的紅燈（款數，點一下只看這一種）</p>
                  <ul className="mt-1.5 space-y-0.5" aria-label="最常見的問題" data-testid="chart-issues">
                    {issueRows.map((x) => (
                      <li key={x.key}>
                        <button type="button" aria-pressed={issue === x.key} onClick={() => { setIssue(issue === x.key ? null : x.key); setLimit(PAGE) }} data-bar={x.key} data-value={x.value}
                          className={`grid w-full grid-cols-[5.5em_1fr_2.5em] items-center gap-2 rounded-lg px-1.5 py-1.5 text-left text-[14px] ${issue === x.key ? 'bg-white/10' : issue ? 'opacity-50' : ''}`}>
                          <span className="text-ink/85">{x.label}</span>
                          <span className="h-2.5 rounded-[4px] bg-white/[0.05]"><span className="block h-full rounded-[4px] bg-[#f87171]/75" style={{ width: `${Math.max(3, (x.value / issueMax) * 100)}%` }} /></span>
                          <span className="text-right tabular-nums text-ink">{x.value}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  {issue && <button type="button" onClick={() => setIssue(null)} className="mt-1 text-[13px] text-accent">顯示全部問題</button>}
                </>
              )}
            </section>

            <ul className="mt-4 divide-y divide-white/[0.07] overflow-hidden rounded-3xl border border-white/10 bg-white/[0.03]" aria-label="風險型號">
              {list.slice(0, limit).map((r) => {
                const rk = redKeys(r), yk = yellowKeys(r)
                const keys = rk.length ? rk : yk
                return (
                  <li key={r.model}>
                    <button type="button" onClick={() => nav(`/stock/risk/${encodeURIComponent(r.model)}${channel === DEFAULT_CHANNEL ? '' : `?ch=${encodeURIComponent(channel)}`}`)}
                      className="relative flex w-full items-center gap-3 py-3 pl-5 pr-3 text-left active:bg-white/[0.05]" data-model={r.model} data-reds={rk.join(',')}>
                      <span className={`absolute inset-y-3 left-0 w-1 rounded-r ${rk.length ? 'bg-[#f87171]' : yk.length ? 'bg-[#f5b04a]' : 'bg-transparent'}`} aria-hidden />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-[17px] text-ink">{r.model}</span>
                          <StatusChip status={r.status} />
                        </div>
                        <div className={`mt-0.5 truncate text-[13px] ${rk.length ? 'text-[#fca5a5]' : 'text-sub'}`}>
                          {keys.length ? <>{rk.length ? `${rk.length} 個紅燈：` : `${yk.length} 個黃燈：`}{keys.slice(0, 2).map((k) => LIGHT_TITLES[k]).join('、')}{keys.length > 2 ? ` 等` : ''}</> : '沒有警示'}
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <div className={`text-[20px] font-light tabular-nums leading-none ${r.short > 0 ? 'text-ink' : 'text-sub'}`}>{r.short > 0 ? r.short : '–'}</div>
                        <div className="mt-1 text-[11px] text-sub">{r.short > 0 ? '缺貨台數' : '不缺'}</div>
                      </div>
                      <span className="text-sub" aria-hidden>{Icon.chevron}</span>
                    </button>
                  </li>
                )
              })}
              {!list.length && <li className="px-4 py-8 text-center text-[15px] text-sub">{key ? `找不到符合的型號${showAll ? '' : '（目前只列出有缺貨的，可切到「全部」）'}` : showAll ? '目前沒有需要注意的型號' : '目前沒有缺貨的型號'}</li>}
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
