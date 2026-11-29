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

import { downloadImage } from '../../src/catalog/productMedia'
describe('從 imgbb 下載原圖', () => {
  const img = () => new Response(new Blob([new Uint8Array(500)], { type: 'image/jpeg' }), { status: 200, headers: { 'content-type': 'image/jpeg' } })
  it('每次加上不重複的參數（不用手機裡的舊快取）', async () => {
    const urls: string[] = []
    await downloadImage('https://i.ibb.co/a/b.jpg', (async (u: string) => { urls.push(u); return img() }) as unknown as typeof fetch, 0)
    expect(urls[0]).toMatch(/^https:\/\/i\.ibb\.co\/a\/b\.jpg\?hsp=\d+$/)
  })
  it('拿到錯誤網頁（200 但不是圖片）→ 重試；兩次都不是圖片就回報原因', async () => {
    let n = 0
    const html = (async () => { n++; return new Response('<html>oops</html>', { status: 200, headers: { 'content-type': 'text/html' } }) }) as unknown as typeof fetch
    await expect(downloadImage('https://i.ibb.co/a/b.jpg', html, 0)).rejects.toThrow(/不是圖片/)
    expect(n).toBe(2)
  })
  it('第一次逾時、第二次成功 → 成功', async () => {
    let n = 0
    const flaky = (async () => (++n === 1 ? new Response('timeout', { status: 504 }) : img())) as unknown as typeof fetch
    const b = await downloadImage('https://i.ibb.co/a/b.jpg', flaky, 0)
    expect(b.size).toBe(500)
  })
})
