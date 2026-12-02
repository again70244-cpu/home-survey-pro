/** 活動內容：說明、圖片（點開全螢幕看）、適用產品 */
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import { useUserId } from '../auth/AuthProvider'
import { Icon, IconButton, PageTitle, TextButton, TopBar } from '../components/ui'
import { ImageViewer } from '../components/ImageViewer'
import { PromoStatusChip } from '../components/PromoList'
import { periodText, promoTiers, usePromoImageUrls, usePromos } from '../promo/promo'
import { modelKey } from '../stock/stock'

export function PromoPage() {
  const { pid } = useParams()
  const userId = useUserId()
  const nav = useNavigate()
  const loc = useLocation()
  const promos = usePromos(userId)
  const p = promos?.find((x) => x.id === pid)
  const urls = usePromoImageUrls(p?.image_paths ?? [])
  // 適用產品 → 產品知識庫的頁面
  const products = useLiveQuery(async () => {
    const m = new Map<string, { id: string; name: string | null }>()
    for (const x of await db.catalog_products.toArray()) if (x.is_active) m.set(modelKey(x.model_code), { id: x.id, name: x.display_name ?? null })
    return m
  }, [])
  const viewerAt = (loc.state as { viewer?: number } | null)?.viewer
  const imgs = (p?.image_paths ?? []).map((x) => urls[x]).filter(Boolean)

  if (promos === undefined) return <div className="min-h-dvh p-8 text-center text-sub">讀取中…</div>
  if (!p)
    return (
      <div className="min-h-dvh">
        <TopBar left={<IconButton label="返回" onClick={() => nav('/catalog')}>{Icon.back}產品</IconButton>} />
        <p className="p-8 text-center text-sub">找不到這個活動（可能已刪除）</p>
      </div>
    )
  return (
    <div className="min-h-dvh pb-12">
      <TopBar
        left={<IconButton label="返回" onClick={() => nav(-1)}>{Icon.back}返回</IconButton>}
        right={<TextButton onClick={() => nav(`/catalog/promo/${p.id}/edit`)} aria-label="編輯活動">編輯</TextButton>}
      />
      <main className="mx-auto max-w-2xl px-6">
        <PageTitle eyebrow="PROMOTION" title={p.title} meta={<><PromoStatusChip p={p} /><span>{periodText(p)}</span></>} />
        {p.body && <p className="mb-5 whitespace-pre-wrap break-words text-[16px] leading-relaxed text-ink/90" data-testid="promo-body">{p.body}</p>}

        {p.image_paths.length > 0 && (
          <div className="mb-6 grid grid-cols-2 gap-2" aria-label="活動圖片">
            {p.image_paths.map((path, i) => (
              <button key={path} type="button" aria-label={`放大第 ${i + 1} 張活動圖片`} disabled={!urls[path]} onClick={() => nav(loc.pathname, { state: { viewer: imgs.indexOf(urls[path]) } })} className="aspect-square overflow-hidden rounded-2xl bg-white/[0.06]">
                {urls[path] ? <img src={urls[path]} alt="" className="h-full w-full object-cover" /> : <span className="flex h-full items-center justify-center text-[12px] text-sub">{navigator.onLine ? '載入中…' : '離線時無法顯示圖片'}</span>}
              </button>
            ))}
          </div>
        )}

        <section className="glass-card p-5" aria-label="適用產品與贈品">
          <h2 className="text-xs font-medium tracking-[0.18em] text-sub">型號與贈品（{p.model_codes.length} 款）</h2>
          {promoTiers(p).length === 0 && <p className="mt-2 text-[14px] text-sub">沒有指定產品</p>}
          <ul className="mt-2 space-y-3">
            {promoTiers(p).map((t, i) => (
              <li key={i} className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-3" data-tier={t.gift}>
                <div className={`text-[16px] ${t.gift ? 'font-medium text-[#f6c27a]' : 'text-sub'}`}>{t.gift ? `🎁 ${t.gift}` : '（沒有填寫贈品）'}</div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {t.models.map((m) => {
                    const prod = products?.get(modelKey(m))
                    return prod ? (
                      <Link key={m} to={`/catalog/${prod.id}`} className="glass inline-flex h-9 items-center rounded-full px-3 text-[13px] text-ink">{m}</Link>
                    ) : (
                      <span key={m} className="inline-flex h-9 items-center rounded-full border border-white/10 px-3 text-[13px] text-ink/80">{m}</span>
                    )
                  })}
                </div>
              </li>
            ))}
          </ul>
        </section>
      </main>
      {viewerAt !== undefined && imgs[viewerAt] && (
        <ImageViewer urls={imgs} index={viewerAt} onIndex={(i) => nav(loc.pathname, { state: { viewer: i }, replace: true })} onClose={() => nav(-1)} />
      )}
    </div>
  )
}
