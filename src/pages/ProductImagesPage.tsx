/**
 * 管理產品圖片：新增（拍照／相簿，可同時套用到其他型號）、從已上傳的圖片加入、從這個型號移除、調整順序
 */
import { useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import { useUserId } from '../auth/AuthProvider'
import { Button, ErrorBox, Icon, IconButton, PageTitle, TopBar } from '../components/ui'
import { ProductPicker } from '../components/ProductPicker'
import { useToast } from '../components/Toast'
import { MediaImg, productGallery } from '../components/ProductThumb'
import { ProductImage } from './CatalogPage'
import { isCutout } from '../sim/sim'
import { addProductImage, mediaMatches, refreshMedia, setImageModels, setImageOrder, sortMedia, useMedia, type ProductMedia } from '../catalog/productMedia'

const sameModel = (a: string, b: string) => a.toUpperCase().replace(/[\s\-_.]/g, '') === b.toUpperCase().replace(/[\s\-_.]/g, '')

export function ProductImagesPage() {
  const { productId } = useParams()
  const userId = useUserId()
  const nav = useNavigate()
  const toast = useToast()
  const product = useLiveQuery(() => db.catalog_products.get(productId!), [productId])
  const catalog = useLiveQuery(() => db.catalog_products.toArray(), [])
  const media = useMedia(userId)
  const fileRef = useRef<HTMLInputElement>(null)
  const [files, setFiles] = useState<File[]>([])
  const [extra, setExtra] = useState<string[]>([]) // 也套用到的其他型號
  const [picking, setPicking] = useState<'new' | ProductMedia | null>(null)
  const [browse, setBrowse] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const previews = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files])

  if (product === undefined || media === undefined) return <div className="min-h-dvh p-8 text-center text-sub">讀取中…</div>
  if (!product) return <div className="min-h-dvh p-8 text-center text-sub">找不到這個產品</div>
  const model = product.model_code
  const { mine, sheet } = productGallery(model, product.image_urls, media)
  const others = sortMedia(media.filter((m) => !mediaMatches(m, model)))
  const idsOf = (models: string[]) => (catalog ?? []).filter((p) => models.some((m) => sameModel(m, p.model_code))).map((p) => p.id)

  const run = async (label: string, fn: () => Promise<void>) => {
    setError('')
    if (!navigator.onLine) return setError('目前離線，連上網路後再操作')
    setBusy(label)
    try { await fn() } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy('') }
  }

  const upload = () => run('上傳中…', async () => {
    const base = mine.length ? Math.max(...mine.map((m) => m.sort_order)) + 1 : 0
    for (let i = 0; i < files.length; i++) {
      setBusy(`上傳圖片 ${i + 1} / ${files.length}…`)
      await addProductImage(userId, files[i], [model, ...extra.filter((m) => !sameModel(m, model))], base + i)
    }
    await refreshMedia(userId)
    toast(`已新增 ${files.length} 張圖片`)
    setFiles([]); setExtra([])
  })
  const detach = (m: ProductMedia) => {
    const rest = m.model_codes.filter((c) => !sameModel(c, model) && !model.split('/').some((x) => sameModel(c, x)))
    if (!rest.length && !confirm('這張圖片只用在這個型號，移除後會刪除圖片檔。確定嗎？')) return
    void run('處理中…', async () => { await setImageModels(userId, m, rest); toast(rest.length ? '已從這個型號移除' : '已刪除圖片') })
  }
  const move = (i: number, d: -1 | 1) => run('調整順序…', async () => {
    const list = [...mine]
    ;[list[i], list[i + d]] = [list[i + d], list[i]]
    // 依新順序重新編號（只更新有變動的）
    for (let k = 0; k < list.length; k++) if (list[k].sort_order !== k) await setImageOrder(list[k], k)
    await refreshMedia(userId)
  })

  return (
    <div className="min-h-dvh pb-32">
      <TopBar left={<IconButton label="返回" onClick={() => nav(-1)}>{Icon.back}返回</IconButton>} />
      <main className="mx-auto max-w-2xl px-6">
        <PageTitle title="管理圖片" meta={<span>{model}</span>} />

        <section className="glass-card p-5" aria-label="這個型號的圖片">
          <h2 className="text-xs font-medium text-sub">這個型號的圖片（{mine.length + sheet.length}）</h2>
          {mine.length + sheet.length === 0 && <p className="mt-2 text-[14px] text-sub">還沒有圖片</p>}
          <ul className="mt-3 space-y-3">
            {mine.map((m, i) => (
              <li key={m.id} className="flex gap-3" data-media-item={m.id}>
                <MediaImg path={m.path} className="h-24 w-24 shrink-0 rounded-xl border border-line" />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] text-sub">{m.model_codes.length > 1 ? `共用於 ${m.model_codes.length} 個型號` : '只用於這個型號'}{m.source_url ? '・從試算表搬入' : ''}{isCutout(m) ? '・去背圖（現場模擬圖使用）' : ''}</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button type="button" disabled={!!busy || i === 0} onClick={() => void move(i, -1)} aria-label={`第 ${i + 1} 張往前`} className="glass h-9 w-9 rounded-full text-ink disabled:opacity-30">↑</button>
                    <button type="button" disabled={!!busy || i === mine.length - 1} onClick={() => void move(i, 1)} aria-label={`第 ${i + 1} 張往後`} className="glass h-9 w-9 rounded-full text-ink disabled:opacity-30">↓</button>
                    <button type="button" disabled={!!busy} onClick={() => setPicking(m)} className="glass h-9 rounded-full px-3 text-[13px] text-ink">套用到其他型號</button>
                    <button type="button" disabled={!!busy} onClick={() => detach(m)} aria-label={`移除第 ${i + 1} 張圖片`} className="glass h-9 rounded-full px-3 text-[13px] text-red-700">移除</button>
                  </div>
                </div>
              </li>
            ))}
            {sheet.map((u) => (
              <li key={u} className="flex gap-3 opacity-80" data-sheet-item>
                <ProductImage url={u} className="h-24 w-24 shrink-0 rounded-xl border border-line" />
                <p className="text-[13px] text-sub">來自試算表（imgbb）。到「產品知識庫」按「搬進 App」即可改由 App 管理。</p>
              </li>
            ))}
          </ul>
        </section>

        <section className="glass-card mt-3 p-5" aria-label="新增圖片">
          <h2 className="text-xs font-medium text-sub">新增圖片</h2>
          {files.length > 0 && (
            <>
              <ul className="mt-3 grid grid-cols-3 gap-2">
                {previews.map((u, i) => (
                  <li key={u} className="relative aspect-square overflow-hidden rounded-xl bg-white/[0.06]" data-new-image>
                    <img src={u} alt="" className="h-full w-full object-cover" />
                    <button type="button" aria-label={`取消第 ${i + 1} 張`} onClick={() => setFiles((x) => x.filter((_, k) => k !== i))} className="absolute right-1 top-1 h-8 w-8 rounded-full bg-black/60 text-white">×</button>
                  </li>
                ))}
              </ul>
              <div className="mt-4">
                <p className="text-[13px] text-sub">套用到：<span className="text-ink">{model}</span>{extra.length > 0 && <>、<span className="text-ink">{extra.join('、')}</span></>}</p>
                <Button type="button" variant="secondary" className="mt-2 w-full" onClick={() => setPicking('new')}>{Icon.plus} 也套用到其他型號（同系列、不同顏色）</Button>
              </div>
            </>
          )}
          <Button type="button" variant="secondary" className="mt-3 w-full" onClick={() => fileRef.current?.click()} disabled={!!busy}>{Icon.camera} 拍照或選擇圖片</Button>
          <input ref={fileRef} type="file" accept="image/*" multiple className="hidden" data-testid="product-file" onChange={(e) => { const fs = [...(e.target.files ?? [])].filter((f) => f.type.startsWith('image/')); setFiles((x) => [...x, ...fs].slice(0, 20)); e.target.value = '' }} />
          {others.length > 0 && (
            <Button type="button" variant="secondary" className="mt-2 w-full" onClick={() => setBrowse((v) => !v)}>{browse ? '收起' : `從已上傳的圖片加入（${others.length}）`}</Button>
          )}
          {browse && (
            <ul className="hsp-reveal mt-3 grid grid-cols-3 gap-2" aria-label="已上傳的圖片">
              {others.map((m) => (
                <li key={m.id}>
                  <button type="button" disabled={!!busy} aria-label={`加入圖片（用於 ${m.model_codes.join('、')}）`} onClick={() => void run('加入中…', async () => { await setImageModels(userId, m, [...m.model_codes, model]); toast('已加入這個型號') })} className="block w-full">
                    <MediaImg path={m.path} className="aspect-square w-full rounded-xl border border-line" />
                    <span className="mt-1 block truncate text-[11px] text-sub">{m.model_codes[0]}{m.model_codes.length > 1 ? ` 等 ${m.model_codes.length} 款` : ''}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-xs text-sub">圖片會壓縮成長邊 4000 像素（規格表小字放大仍清楚），存在你的私人空間，只有你的帳號看得到。透明背景的 PNG 會保留透明，當作現場模擬圖的去背圖（請用正面、整台完整的圖）。</p>
        </section>
        <ErrorBox>{error}</ErrorBox>
      </main>

      {files.length > 0 && (
        <div className="pointer-events-none fixed inset-x-0 bottom-0 z-20 px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-3">
          <div className="pointer-events-auto mx-auto max-w-2xl">
            <Button type="button" disabled={!!busy} onClick={() => void upload()} className="h-14 w-full">{busy || `上傳 ${files.length} 張圖片`}</Button>
          </div>
        </div>
      )}
      {busy && files.length === 0 && <p className="fixed inset-x-0 bottom-6 z-20 text-center text-[13px] text-sub">{busy}</p>}

      {picking && (
        <ProductPicker
          selected={idsOf(picking === 'new' ? [model, ...extra] : picking.model_codes)}
          onClose={() => setPicking(null)}
          onPick={(p) => {
            if (picking === 'new') return setExtra((x) => (x.some((m) => sameModel(m, p.model_code)) || sameModel(p.model_code, model) ? x : [...x, p.model_code]))
            if (picking.model_codes.some((m) => sameModel(m, p.model_code))) return
            const next = [...picking.model_codes, p.model_code]
            setPicking({ ...picking, model_codes: next })
            void run('套用中…', async () => { await setImageModels(userId, picking, next); toast(`已套用到 ${p.model_code}`) })
          }}
        />
      )}
    </div>
  )
}

