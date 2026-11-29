/**
 * 產品圖片顯示：App 內上傳的圖片優先（私人空間、手機快取），沒有才用試算表的圖片網址
 */
import { mediaMatches, sortMedia, useMediaUrl, type ProductMedia } from '../catalog/productMedia'
import { ProductImage } from '../pages/CatalogPage'

export function MediaImg({ path, className = '', alt = '' }: { path: string; className?: string; alt?: string }) {
  const u = useMediaUrl(path)
  if (u === false) return <div className={`flex items-center justify-center bg-white/[0.06] text-[10px] text-sub ${className}`}>離線無快取</div>
  if (!u) return <div className={`flex items-center justify-center bg-white/[0.06] ${className}`}><span className="hsp-spin h-4 w-4 rounded-full border-2 border-white/20 border-t-white/70" /></div>
  return <img src={u} alt={alt} data-media={path} className={`bg-white object-contain ${className}`} />
}

/** 這個型號要顯示的圖片：App 圖片（依順序）＋ 還沒搬進 App 的試算表圖片 */
export function productGallery(model: string, sheetUrls: string[], media: ProductMedia[] | undefined) {
  const mine = sortMedia((media ?? []).filter((m) => mediaMatches(m, model)))
  const migrated = new Set((media ?? []).map((m) => m.source_url).filter(Boolean))
  const sheet = [...new Set(sheetUrls)].filter((u) => u && !migrated.has(u))
  return { mine, sheet }
}

export function ProductThumb({ model, sheetUrls, media, className = '' }: { model: string; sheetUrls: string[]; media: ProductMedia[] | undefined; className?: string }) {
  const { mine, sheet } = productGallery(model, sheetUrls, media)
  if (mine[0]) return <MediaImg path={mine[0].path} className={className} />
  return <ProductImage url={sheet[0]} className={className} />
}
