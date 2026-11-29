/** 產品知識庫：試算表（imgbb）還有圖片沒搬進 App 時，提示並一鍵搬移 */
import { useState } from 'react'
import { useUserId } from '../auth/AuthProvider'
import { migrateSheetImages, pendingSheetImages, type ProductMedia } from '../catalog/productMedia'
import type { CatalogProduct } from '../catalog/types'
import { useToast } from './Toast'

export function MigrateImages({ products, media }: { products: CatalogProduct[]; media: ProductMedia[] | undefined }) {
  const userId = useUserId()
  const toast = useToast()
  const [prog, setProg] = useState<[number, number] | null>(null)
  const [errors, setErrors] = useState<string[]>([])
  if (!media) return null
  const pending = pendingSheetImages(products, media)
  if (!pending.size && !prog && !errors.length) return null
  async function go() {
    if (!navigator.onLine) return toast('目前離線，連上網路後再搬')
    setErrors([])
    const r = await migrateSheetImages(userId, pending, (d, t) => setProg([d, t]))
    setProg(null)
    setErrors(r.errors)
    toast(r.errors.length ? `完成，${r.errors.length} 張沒有搬成功` : `已把 ${r.total} 張圖片搬進 App`)
  }
  return (
    <section className="mt-4 rounded-2xl border border-accent/30 bg-accent/[0.06] p-4" aria-label="搬移圖片" data-testid="migrate-images">
      {pending.size > 0 && (
        <>
          <p className="text-[14px] text-ink">試算表還有 <b className="font-medium" data-testid="migrate-count">{pending.size}</b> 張圖片放在 imgbb（公開網址）</p>
          <p className="mt-1 text-[12px] text-sub">搬進 App 後改存在你的私人空間，只有你看得到，離線也能看。搬完就可以刪掉 imgbb 上的圖片。</p>
          <button type="button" disabled={!!prog} onClick={() => void go()} className="glass-dark mt-3 h-11 w-full rounded-full text-[15px] disabled:opacity-60">
            {prog ? `搬移中… ${prog[0]} / ${prog[1]}` : `搬進 App（${pending.size} 張）`}
          </button>
        </>
      )}
      {errors.length > 0 && (
        <ul className="mt-2 space-y-1 text-[12px] text-[#f6c27a]" aria-label="沒有搬成功的圖片">{errors.map((e) => <li key={e}>{e}</li>)}</ul>
      )}
    </section>
  )
}
