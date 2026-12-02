/**
 * 活動清單
 * - 產品知識庫首頁：平常收成一行摘要；點開列出最快結束的 3 個活動，卡片上直接看到「型號 → 贈品」對照表
 * - 產品頁：一行看懂這個型號拿到什麼
 */
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useUserId } from '../auth/AuthProvider'
import { giftFor, periodText, promoMatches, promoStatus, promoTiers, sortPromos, STATUS_LABEL, usePromoImageUrls, usePromos, type Promo, type PromoStatus } from '../promo/promo'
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

const shortModel = (m: string) => m.replace(/PTA$|BTA$/, '')
const modelCount = (p: Promo) => promoTiers(p).reduce((n, t) => n + t.models.length, 0)

/** 「型號 → 贈品」對照表；limit：最多顯示幾列，其餘寫「另有 N 款」 */
export function TierTable({ p, limit }: { p: Promo; limit?: number }) {
  const tiers = promoTiers(p)
  const shown = limit ? tiers.slice(0, limit) : tiers
  const rest = tiers.slice(shown.length).reduce((n, t) => n + t.models.length, 0)
  if (!tiers.length) return null
  return (
    <div className="mt-2" data-testid="tier-table">
      <ul className="divide-y divide-white/[0.06] overflow-hidden rounded-xl border border-white/[0.08]">
        {shown.map((t, i) => (
          <li key={i} className="grid grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] gap-3 bg-white/[0.03] px-3 py-2" data-tier={t.gift}>
            <span className="text-[13px] leading-snug text-ink/80 break-words">{t.models.map(shortModel).join('、')}</span>
            <span className={`text-[14px] leading-snug break-words ${t.gift ? 'font-medium text-[#f6c27a]' : 'text-sub'}`}>{t.gift ? `🎁 ${t.gift}` : '—'}</span>
          </li>
        ))}
      </ul>
      {rest > 0 && <p className="mt-1.5 text-[12px] text-sub">另有 {rest} 款，點開看完整對照表</p>}
    </div>
  )
}

function PromoCard({ p, url }: { p: Promo; url?: string }) {
  return (
    <li>
      <Link to={`/catalog/promo/${p.id}`} className="block rounded-2xl border border-white/[0.08] bg-white/[0.04] p-3 active:bg-white/[0.08]" data-promo={p.title}>
        <span className="flex items-center gap-3">
          {p.image_paths.length > 0 && (
            <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white/[0.06]">
              {url ? <img src={url} alt="" className="h-full w-full object-cover" /> : <span className="hsp-spin h-4 w-4 rounded-full border-2 border-white/20 border-t-white/70" />}
            </span>
          )}
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2">
              <span className="truncate text-[16px] text-ink">{p.title}</span>
              <PromoStatusChip p={p} />
            </span>
            <span className="mt-0.5 block truncate text-[12px] text-sub">{periodText(p)}・{modelCount(p)} 款{p.body ? `・${p.body.split('\n')[0]}` : ''}</span>
          </span>
          <span className="shrink-0 text-sub" aria-hidden>{Icon.chevron}</span>
        </span>
        <TierTable p={p} limit={4} />
      </Link>
    </li>
  )
}

const SHOW = 3

/** 產品知識庫首頁：平常收成一行摘要，點開才看活動 */
export function PromoSection() {
  const userId = useUserId()
  const nav = useNavigate()
  const promos = usePromos(userId)
  const [open, setOpen] = useState(() => { try { return sessionStorage.getItem('hsp-promo-open') === '1' } catch { return false } })
  const [all, setAll] = useState(false)
  const [showEnded, setShowEnded] = useState(false)
  const toggle = () => { setOpen(!open); try { sessionStorage.setItem('hsp-promo-open', open ? '0' : '1') } catch { /* 略過 */ } }
  const list = sortPromos(promos ?? [])
  const current = list.filter((p) => promoStatus(p) !== 'ended')
  const ended = list.filter((p) => promoStatus(p) === 'ended')
  const visible = all ? current : current.slice(0, SHOW)
  const urls = usePromoImageUrls((open ? [...visible, ...(showEnded ? ended : [])] : []).map((p) => p.image_paths[0]).filter(Boolean))
  const first = current[0]
  return (
    <section className="glass-card mt-4 p-4" aria-label="活動">
      <div className="flex items-center gap-3">
        <button type="button" onClick={toggle} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2 text-left" data-testid="promo-toggle">
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] text-ink">活動{current.length ? `（${current.length}）` : ''}</span>
            <span className="mt-0.5 block truncate text-[13px] text-sub" data-testid="promo-summary">
              {promos === undefined ? '讀取中…' : first ? `${first.title}（${modelCount(first)} 款）・${periodText(first)}${current.length > 1 ? `　等 ${current.length} 個` : ''}` : '目前沒有進行中的活動'}
            </span>
          </span>
          <span className={`shrink-0 text-sub transition-transform duration-500 ${open ? 'rotate-90' : ''}`} aria-hidden>{Icon.chevron}</span>
        </button>
        <button type="button" onClick={() => nav('/catalog/promo/new')} aria-label="新增活動" className="glass-dark inline-flex h-10 shrink-0 items-center gap-1 rounded-full px-3.5 text-[14px]">{Icon.plus} 新增</button>
      </div>
      {open && (
        <div className="hsp-reveal">
          {list.length === 0 && <p className="mt-3 text-[14px] text-ink/75">還沒有活動。按「新增」建立活動，填入每個型號送什麼。</p>}
          {visible.length > 0 && <ul className="mt-3 space-y-2" aria-label="進行中的活動">{visible.map((p) => <PromoCard key={p.id} p={p} url={urls[p.image_paths[0]]} />)}</ul>}
          {current.length > SHOW && (
            <button type="button" onClick={() => setAll((v) => !v)} className="mt-2 h-10 text-[13px] text-accent">{all ? '只看最近 3 個' : `查看全部（${current.length}）`}</button>
          )}
          {ended.length > 0 && (
            <>
              <button type="button" onClick={() => setShowEnded((v) => !v)} aria-expanded={showEnded} className="mt-1 block h-10 text-[13px] text-sub active:text-ink">
                {showEnded ? '收合已結束的活動' : `已結束的活動（${ended.length}）`}
              </button>
              {showEnded && <ul className="hsp-reveal space-y-2" aria-label="已結束的活動">{ended.map((p) => <PromoCard key={p.id} p={p} url={urls[p.image_paths[0]]} />)}</ul>}
            </>
          )}
        </div>
      )}
    </section>
  )
}

/** 產品頁：這個型號在每個活動拿到什麼（一行一個活動） */
export function ProductPromos({ model }: { model: string }) {
  const userId = useUserId()
  const promos = usePromos(userId)
  const list = sortPromos((promos ?? []).filter((p) => promoMatches(p, model) && promoStatus(p) !== 'ended'))
  if (!list.length) return null
  return (
    <section className="glass-card mb-6 p-4" aria-label="這個產品的活動">
      <h2 className="mb-2 text-xs font-medium tracking-[0.18em] text-sub">活動</h2>
      <ul className="space-y-1.5">
        {list.map((p) => {
          const gift = giftFor(p, model)
          return (
            <li key={p.id}>
              <Link to={`/catalog/promo/${p.id}`} className="flex items-center gap-2 rounded-xl bg-white/[0.04] px-3 py-2.5 active:bg-white/[0.08]" data-promo={p.title}>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] leading-snug text-ink"><span aria-hidden>🎁 </span>{p.title}{gift ? <>：<b className="font-medium text-[#f6c27a]" data-testid="product-gift">{gift}</b></> : ''}</span>
                  <span className="block text-[12px] text-sub">{periodText(p)}{promoStatus(p) === 'upcoming' ? '・即將開始' : ''}</span>
                </span>
                <span className="shrink-0 text-sub" aria-hidden>{Icon.chevron}</span>
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
