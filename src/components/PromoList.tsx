/**
 * 活動清單：產品知識庫首頁的「活動」區塊、產品頁的「這個產品的活動」
 */
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useUserId } from '../auth/AuthProvider'
import { periodText, promoMatches, promoStatus, sortPromos, STATUS_LABEL, usePromoImageUrls, usePromos, type Promo, type PromoStatus } from '../promo/promo'
import { Icon } from './ui'

const TONE: Record<PromoStatus, string> = {
  active: 'border-[#4ade80]/40 text-[#86efac]',
  upcoming: 'border-accent/40 text-accent',
  ended: 'border-white/20 text-sub',
}
export function PromoStatusChip({ p }: { p: Promo }) {
  const s = promoStatus(p)
  return <span className={`inline-flex h-6 shrink-0 items-center rounded-full border px-2 text-[12px] ${TONE[s]}`} data-promo-status={s}>{STATUS_LABEL[s]}</span>
}

function PromoRow({ p, url }: { p: Promo; url?: string }) {
  return (
    <li>
      <Link to={`/catalog/promo/${p.id}`} className="flex items-center gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.04] p-2.5 active:bg-white/[0.08]" data-promo={p.title}>
        <span className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white/[0.06] text-sub">
          {p.image_paths.length ? (url ? <img src={url} alt="" className="h-full w-full object-cover" /> : <span className="hsp-spin h-5 w-5 rounded-full border-2 border-white/20 border-t-white/70" />) : <span className="text-[11px]">無圖片</span>}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="truncate text-[16px] text-ink">{p.title}</span>
            <PromoStatusChip p={p} />
          </span>
          <span className="mt-0.5 block truncate text-[13px] text-sub">
            {periodText(p)}{p.model_codes.length ? `・${p.model_codes.length} 個產品` : '・未指定產品'}{p.image_paths.length > 1 ? `・${p.image_paths.length} 張圖` : ''}
          </span>
        </span>
        <span className="shrink-0 text-sub" aria-hidden>{Icon.chevron}</span>
      </Link>
    </li>
  )
}

/** 產品知識庫首頁：進行中與即將開始的活動；已結束的收合 */
export function PromoSection() {
  const userId = useUserId()
  const nav = useNavigate()
  const promos = usePromos(userId)
  const [showEnded, setShowEnded] = useState(false)
  const list = sortPromos(promos ?? [])
  const current = list.filter((p) => promoStatus(p) !== 'ended')
  const ended = list.filter((p) => promoStatus(p) === 'ended')
  const urls = usePromoImageUrls(list.map((p) => p.image_paths[0]).filter(Boolean))
  return (
    <section className="glass-card mt-4 p-5" aria-label="活動">
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-medium tracking-[0.18em] text-sub">活動{current.length ? `（${current.length}）` : ''}</h2>
        <button type="button" onClick={() => nav('/catalog/promo/new')} className="glass-dark inline-flex h-10 items-center gap-1 rounded-full px-4 text-[14px]">{Icon.plus} 新增活動</button>
      </div>
      {promos === undefined ? (
        <p className="mt-3 text-[14px] text-sub">讀取中…</p>
      ) : list.length === 0 ? (
        <p className="mt-3 text-[14px] text-ink/75">還沒有活動。按「新增活動」把活動說明、DM 圖片放進來，並指定適用的產品。</p>
      ) : (
        <>
          {current.length > 0 ? (
            <ul className="mt-3 space-y-2" aria-label="進行中的活動">{current.map((p) => <PromoRow key={p.id} p={p} url={urls[p.image_paths[0]]} />)}</ul>
          ) : (
            <p className="mt-3 text-[14px] text-sub">目前沒有進行中的活動</p>
          )}
          {ended.length > 0 && (
            <>
              <button type="button" onClick={() => setShowEnded((v) => !v)} aria-expanded={showEnded} className="mt-3 h-10 text-[13px] text-sub active:text-ink">
                {showEnded ? '收合已結束的活動' : `已結束的活動（${ended.length}）`}
              </button>
              {showEnded && <ul className="hsp-reveal space-y-2" aria-label="已結束的活動">{ended.map((p) => <PromoRow key={p.id} p={p} url={urls[p.image_paths[0]]} />)}</ul>}
            </>
          )}
        </>
      )}
    </section>
  )
}

/** 產品頁：適用這個型號、尚未結束的活動 */
export function ProductPromos({ model }: { model: string }) {
  const userId = useUserId()
  const promos = usePromos(userId)
  const list = sortPromos((promos ?? []).filter((p) => promoMatches(p, model) && promoStatus(p) !== 'ended'))
  const urls = usePromoImageUrls(list.map((p) => p.image_paths[0]).filter(Boolean))
  if (!list.length) return null
  return (
    <section className="glass-card mb-6 p-5" aria-label="這個產品的活動">
      <h2 className="text-xs font-medium tracking-[0.18em] text-sub">活動（{list.length}）</h2>
      <ul className="mt-3 space-y-2">{list.map((p) => <PromoRow key={p.id} p={p} url={urls[p.image_paths[0]]} />)}</ul>
    </section>
  )
}
