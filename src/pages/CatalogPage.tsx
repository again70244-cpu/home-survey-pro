import { PromoSection } from '../components/PromoList'
import { MigrateImages } from '../components/MigrateImages'
import { ProductThumb } from '../components/ProductThumb'
import { useMedia } from '../catalog/productMedia'
import { useUserId } from '../auth/AuthProvider'
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import { getCatalogMeta, refreshCatalog, useCatalogSyncState } from '../catalog/catalogSync'
import { catalogStats, fmtTime, QUALITY_LABEL, searchProducts } from '../catalog/search'
import type { CatalogProduct } from '../catalog/types'
import { Icon, SettingsButton, StickySearch, TabHeader } from '../components/ui'

function QualityTag({ q }: { q: CatalogProduct['data_quality'] }) {
  const cls = q === 'complete' ? 'text-ink/75' : q === 'missing' ? 'text-oak' : 'text-red-700'
  return <span className={`text-xs ${cls}`}>{q === 'complete' ? '✓ ' : ''}{QUALITY_LABEL[q]}</span>
}

/**
 * 產品縮圖：以 CORS 載入（快取才能判斷是否成功）；失敗時自動重試一次（imgbb 偶爾逾時），
 * 再失敗才顯示佔位（例如離線且未快取）
 */
export function ProductImage({ url, className = '' }: { url?: string; className?: string }) {
  const [tries, setTries] = useState(0)
  if (!url || tries > 1) return <div className={`flex items-center justify-center bg-sand text-[10px] text-sub ${className}`}>無圖片</div>
  return (
    <img
      key={tries}
      src={tries ? `${url}${url.includes('?') ? '&' : '?'}retry=1` : url}
      alt=""
      loading="lazy"
      crossOrigin="anonymous"
      referrerPolicy="no-referrer"
      onError={() => setTimeout(() => setTries((t) => t + 1), tries ? 0 : 1500)}
      className={`bg-white object-contain ${className}`}
    />
  )
}

/** 2026-12-05T01:23:00Z → 12/5（本地時間） */
const shortDay = (iso?: string | null) => {
  if (!iso) return '—'
  const d = new Date(iso)
  return `${d.getMonth() + 1}/${d.getDate()}`
}

/** 產品資料同步：平常收成一行（款數・最近同步），點開才看細節；失敗、離線的提醒一律顯示 */
function SyncStatus({ products }: { products: CatalogProduct[] }) {
  const sync = useCatalogSyncState()
  const meta = useLiveQuery(() => getCatalogMeta(), [])
  const [open, setOpen] = useState(false)
  const st = catalogStats(products)
  const last = meta?.lastAttempt
  const ok = last ? last.status === 'success' || last.status === 'unchanged' : null
  const busy = sync.phase === 'checking' || sync.phase === 'downloading'
  const status = ok === null ? '尚未同步' : ok ? '成功' : last?.status === 'rejected' ? '已拒絕（保護機制）' : '失敗'
  return (
    <section className="mt-2 rounded-2xl border border-white/10 bg-white/[0.04]" aria-label="同步狀態">
      <div className="flex items-center gap-2 py-1 pl-4 pr-1.5">
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left text-[13px]">
          <span className="min-w-0 truncate text-sub">
            {st.total} 款・{shortDay(meta?.lastSuccess?.finished_at)} 同步<span className={ok === false ? 'text-red-700' : ''}>{status}</span>
          </span>
          <span className={`shrink-0 text-sub transition-transform duration-300 ${open ? 'rotate-90' : ''}`} aria-hidden>{Icon.chevron}</span>
        </button>
        <button type="button" onClick={() => void refreshCatalog(true)} className="h-9 shrink-0 rounded-full px-3 text-[13px] text-accent active:bg-white/10 disabled:opacity-40" disabled={busy}>
          {sync.phase === 'checking' ? '檢查中…' : sync.phase === 'downloading' ? '下載中…' : '重新整理'}
        </button>
      </div>
      {open && (
        <div className="hsp-reveal border-t border-white/10 px-4 pb-3 pt-2">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-[13px]">
            <dt className="text-sub">最近同步</dt>
            <dd className="text-right">{fmtTime(meta?.lastSuccess?.finished_at)}</dd>
            <dt className="text-sub">同步狀態</dt>
            <dd className={`text-right ${ok === false ? 'text-red-700' : ''}`}>{status}</dd>
            <dt className="text-sub">這台裝置下載於</dt>
            <dd className="text-right">{fmtTime(meta?.downloadedAt)}</dd>
          </dl>
          <div className="mt-3 grid grid-cols-4 rounded-xl bg-white/[0.04] p-1 text-center">
            {(
              [
                ['產品', st.total],
                ['有安裝尺寸', st.withInstall],
                ['缺少安裝', st.missing],
                ['資料異常', st.abnormal],
              ] as const
            ).map(([l, n], i) => (
              <div key={l} className={`py-2 ${i < 3 ? 'border-r border-line' : ''}`}>
                <div className="text-xl font-light tabular-nums">{n}</div>
                <div className="text-[11px] text-sub">{l}</div>
              </div>
            ))}
          </div>
        </div>
      )}
      {ok === false && <p className="px-4 pb-3 text-[13px] text-red-700">最近一次同步沒有成功，目前顯示的是最後一次成功同步的資料。{last?.error ? `（${last.error}）` : ''}</p>}
      {sync.phase === 'offline' && <p className="px-4 pb-3 text-[13px] text-oak">離線中，顯示這台裝置最後下載的資料</p>}
      {sync.phase === 'error' && <p className="px-4 pb-3 text-[13px] text-red-700">下載失敗：{sync.error}（仍顯示既有資料）</p>}
    </section>
  )
}

export function CatalogPage() {
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const [cat, setCat] = useState<string | null>(null)
  const [quality, setQuality] = useState<'all' | 'with' | 'missing' | 'abnormal'>('all')
  const products = useLiveQuery(() => db.catalog_products.toArray(), [])
  useEffect(() => void refreshCatalog(), [])
  const media = useMedia(useUserId())

  const abnormalCount = (products ?? []).filter((p) => p.is_active && (p.data_quality === 'needs_review' || p.data_quality === 'invalid')).length
  const categories = useMemo(() => {
    const m = new Map<string, number>()
    for (const p of products ?? []) if (p.is_active && p.category) m.set(p.category, (m.get(p.category) ?? 0) + 1)
    return [...m.entries()]
  }, [products])
  const results = useMemo(() => (products ? searchProducts(products, { text: q, category: cat, quality }) : []), [products, q, cat, quality])

  const chip = (active: boolean) => `shrink-0 rounded-full px-3.5 py-1.5 text-[13px] ${active ? 'glass-dark' : 'glass text-ink'}`

  return (
    <div className="min-h-dvh pb-28">
      <TabHeader title="LG 產品知識庫" right={<SettingsButton onClick={() => nav('/settings')} />} />
      <StickySearch value={q} onChange={setQ} placeholder="搜尋型號，例如 S2220、R723" label="搜尋產品型號" upper />
      <main className="mx-auto max-w-2xl px-6">
        {/* 搜尋時只看結果；沒搜尋時才顯示同步狀態、圖片搬移提示與活動 */}
        {!q && (
          <>
            <SyncStatus products={products ?? []} />
            <MigrateImages products={products ?? []} media={media} />
            <PromoSection />
          </>
        )}

        <div className="-mx-6 mt-3 flex gap-2 overflow-x-auto px-6 pb-1" role="group" aria-label="分類">
          <button className={chip(!cat)} onClick={() => setCat(null)}>全部</button>
          {categories.map(([c, n]) => (
            <button key={c} className={chip(cat === c)} onClick={() => setCat(cat === c ? null : c)}>{c}（{n}）</button>
          ))}
        </div>
        <div className="-mx-6 mt-2 flex gap-2 overflow-x-auto whitespace-nowrap px-6 text-[13px]" role="group" aria-label="安裝資料">
          {([['all', '全部'], ['with', '有安裝尺寸'], ['missing', '缺少安裝資料'], ...(abnormalCount ? [['abnormal', `資料異常 ${abnormalCount}`] as const] : [])] as const).map(([k, l]) => (
            <button key={k} onClick={() => setQuality(k)} className={`shrink-0 rounded-full px-3 py-1.5 ${quality === k ? 'glass-dark' : 'text-sub'}`}>{l}</button>
          ))}
        </div>
        {!q && <button type="button" onClick={() => nav('/catalog/multi-split')} className="mt-2 flex w-full items-center justify-between rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-2.5 text-left text-[14px] text-ink active:bg-white/[0.08]">
          <span>一對多冷氣搭配<span className="ml-2 text-[12px] text-sub">室外機可搭配哪些室內機</span></span>
          <span className="text-sub" aria-hidden>{Icon.chevron}</span>
        </button>}

        {products === undefined ? (
          <p className="py-10 text-center text-sub">讀取中…</p>
        ) : products.length === 0 ? (
          <p className="py-12 text-center text-sub">尚未下載產品資料{navigator.onLine ? '（產品資料尚未從 Google Sheets 同步）' : '，請連線後再試'}</p>
        ) : (
          <>
            <p className="mt-4 text-xs text-sub">{results.length} 筆</p>
            <ul className="glass-card mt-2 px-4">
              {results.map((p) => (
                <li key={p.id} className="border-b border-line">
                  <Link to={`/catalog/${p.id}`} className="flex items-center gap-4 py-4 active:bg-sand">
                    <ProductThumb model={p.model_code} sheetUrls={p.image_urls} media={media} className="h-16 w-16 shrink-0 border border-line" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[17px] text-ink">{p.model_code}</div>
                      <div className="mt-0.5 truncate text-[13px] text-ink/75">{p.display_name || p.category || '—'}</div>
                      <div className="mt-1 flex gap-3">
                        <QualityTag q={p.data_quality} />
                        {p.category && <span className="text-xs text-sub">{p.category}</span>}
                      </div>
                    </div>
                    <span className="text-ink/40">{Icon.chevron}</span>
                  </Link>
                </li>
              ))}
            </ul>
            {results.length === 0 && <p className="py-10 text-center text-sub">找不到符合的產品</p>}
          </>
        )}
      </main>
    </div>
  )
}
