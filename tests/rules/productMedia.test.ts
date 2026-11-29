import { describe, expect, it } from 'vitest'
import { mediaMatches, pendingSheetImages, sortMedia, type ProductMedia } from '../../src/catalog/productMedia'
import { productGallery } from '../../src/components/ProductThumb'
import type { CatalogProduct } from '../../src/catalog/types'

const M = (id: string, models: string[], src: string | null = null, order = 0, created = '2026-11-01'): ProductMedia =>
  ({ id, model_codes: models, path: `u/${id}.jpg`, source_url: src, width: 10, height: 10, sort_order: order, created_at: created })
const P = (model: string, urls: string[], active = true) => ({ model_code: model, image_urls: urls, is_active: active }) as unknown as CatalogProduct

describe('產品圖片', () => {
  it('型號比對：不分大小寫與連字號；冷氣室外機/室內機任一相符', () => {
    expect(mediaMatches(M('a', ['WD-S2220B']), 'wds2220b')).toBe(true)
    expect(mediaMatches(M('a', ['WD-S2220B']), 'WD-S2220CG')).toBe(false)
    expect(mediaMatches(M('a', ['LSU22DHST/LSN22DDHST']), 'LSU22DHST/LSN22DDHST')).toBe(true)
    expect(mediaMatches(M('a', ['LSN22DDHST']), 'LSU22DHST/LSN22DDHST')).toBe(true)
  })
  it('還沒搬進 App 的試算表圖片：同一網址合併、記錄所有使用的型號、搬過的略過、停用產品略過', () => {
    const products = [P('WD-A', ['u1', 'u2', 'u1']), P('WD-B', ['u1']), P('OLD', ['u9'], false), P('TV', ['u3'])]
    const pending = pendingSheetImages(products, [M('x', ['TV'], 'u3')])
    expect([...pending.entries()]).toEqual([['u1', ['WD-A', 'WD-B']], ['u2', ['WD-A']]])
  })
  it('產品頁圖片：App 圖片依順序在前，搬過的試算表圖片不重複顯示', () => {
    const media = [M('b', ['WD-A'], 'u1', 1), M('a', ['WD-A'], null, 0), M('c', ['WD-B'], null, 0)]
    const g = productGallery('WD-A', ['u1', 'u2'], media)
    expect(g.mine.map((m) => m.id)).toEqual(['a', 'b'])
    expect(g.sheet).toEqual(['u2'])
    expect(sortMedia([M('y', [], null, 0, '2026-11-02'), M('x', [], null, 0, '2026-11-01')]).map((m) => m.id)).toEqual(['x', 'y'])
  })
})
