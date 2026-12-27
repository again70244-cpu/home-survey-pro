/**
 * 產品圖片（App 內上傳）：一張圖片可套用到多個型號；取代試算表裡的 imgbb 圖片網址
 * - 只有本人看得到（資料庫 RLS）；檔案放私人儲存空間 product-media/<帳號>/<檔名>
 * - 看過的圖片存在手機的快取（Cache API），離線也能顯示
 * - 試算表的圖片網址可一鍵搬進 App（記住原網址，不重複搬；搬過的網址在 App 裡不再顯示）
 */
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import { supabase } from '../lib/supabase'
import { compressCutout, compressImage } from '../lib/image'
import type { CatalogProduct } from './types'

export const MEDIA_CACHE_KEY = 'pmedia:cache'
const BUCKET = 'product-media'
const BLOB_CACHE = 'product-media-v1'
const blobKey = (path: string) => `https://hsp.local/product-media/${path}`
/** 產品圖片的長邊上限：規格表的小字放大後仍清楚 */
export const PRODUCT_MAX_EDGE = 4000

export interface ProductMedia {
  id: string
  model_codes: string[]
  path: string
  source_url: string | null
  width: number | null
  height: number | null
  sort_order: number
  created_at: string
}
type Cache = { userId: string; items: ProductMedia[] }

const key = (s: string) => s.toUpperCase().replace(/[\s\-_.]/g, '')
/** 這張圖片是否用在這個型號（冷氣「室外機/室內機」任一相符即可） */
export function mediaMatches(m: Pick<ProductMedia, 'model_codes'>, model: string) {
  const want = new Set([key(model), ...model.split('/').map(key)])
  return m.model_codes.some((c) => want.has(key(c)) || c.split('/').some((x) => want.has(key(x))))
}
export const sortMedia = (xs: ProductMedia[]) => [...xs].sort((a, b) => a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at))

let phase: 'idle' | 'loading' | 'error' = 'idle'
const subs = new Set<() => void>()
const setPhase = (p: typeof phase) => { phase = p; subs.forEach((f) => f()) }
export const useMediaPhase = () => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => phase)
let inflight: Promise<void> | null = null

export function refreshMedia(userId: string): Promise<void> {
  if (!supabase) return Promise.resolve()
  if (inflight) return inflight
  setPhase('loading')
  inflight = (async () => {
    try {
      const { data, error } = await supabase!
        .from('product_images')
        .select('id, model_codes, path, source_url, width, height, sort_order, created_at')
        .is('deleted_at', null)
        .order('created_at')
        .limit(2000)
      if (error) throw error
      await db.meta.put({ key: MEDIA_CACHE_KEY, value: { userId, items: (data ?? []) as ProductMedia[] } satisfies Cache })
      setPhase('idle')
    } catch {
      setPhase('error')
    } finally {
      inflight = null
    }
  })()
  return inflight
}

let refreshedFor: string | null = null
/** 本人的所有產品圖片（本機快取；開啟時更新一次） */
export function useMedia(userId: string): ProductMedia[] | undefined {
  const cache = useLiveQuery(async () => (await db.meta.get(MEDIA_CACHE_KEY))?.value as Cache | undefined, [])
  useEffect(() => {
    if (refreshedFor !== userId) { refreshedFor = userId; void refreshMedia(userId) }
  }, [userId])
  if (cache === undefined) return undefined
  if (!cache || cache.userId !== userId) return phase === 'error' ? [] : undefined
  return cache.items
}

export async function clearMediaCache() {
  refreshedFor = null
  await db.meta.delete(MEDIA_CACHE_KEY)
  try { await caches.delete(BLOB_CACHE) } catch { /* 沒有 Cache API */ }
  objectUrls.forEach((u) => URL.revokeObjectURL(u))
  objectUrls.clear()
}

// ---- 圖片檔：先看手機快取，沒有才下載 ----------------------------------
const objectUrls = new Map<string, string>()
const pending = new Map<string, Promise<string | null>>()
async function loadBlobUrl(path: string): Promise<string | null> {
  const hit = objectUrls.get(path)
  if (hit) return hit
  let p = pending.get(path)
  if (!p) {
    p = (async () => {
      let blob: Blob | null = null
      try {
        const c = await caches.open(BLOB_CACHE)
        const r = await c.match(blobKey(path))
        if (r) blob = await r.blob()
      } catch { /* 沒有 Cache API：直接下載 */ }
      if (!blob && supabase) {
        const { data } = await supabase.storage.from(BUCKET).download(path)
        if (data) {
          blob = data
          try { await (await caches.open(BLOB_CACHE)).put(blobKey(path), new Response(data, { headers: { 'content-type': data.type || 'image/jpeg' } })) } catch { /* 快取失敗不影響顯示 */ }
        }
      }
      if (!blob) return null
      const u = URL.createObjectURL(blob)
      objectUrls.set(path, u)
      return u
    })().finally(() => pending.delete(path))
    pending.set(path, p)
  }
  return p
}

/** 圖片路徑 → 可顯示的網址（null：讀取中；false：讀不到，例如離線且沒有快取） */
export function useMediaUrl(path: string | null | undefined): string | null | false {
  const [u, setU] = useState<string | null | false>(path ? objectUrls.get(path) ?? null : null)
  useEffect(() => {
    if (!path) return
    let alive = true
    const hit = objectUrls.get(path)
    if (hit) { setU(hit); return }
    setU(null)
    loadBlobUrl(path).then((x) => alive && setU(x ?? false)).catch(() => alive && setU(false))
    return () => { alive = false }
  }, [path])
  return u
}
export const mediaUrl = loadBlobUrl

// ---- 新增、套用、移除 ------------------------------------------------------
/** keepAlpha：透明背景的圖片存成 .png（副檔名就是「去背圖」的標記，現場模擬圖會使用），其他一律 .jpg */
async function upload(userId: string, file: Blob, keepAlpha: boolean) {
  const cut = keepAlpha ? await compressCutout(file) : null
  const c = cut ?? (await compressImage(file, PRODUCT_MAX_EDGE, 0.88))
  const type = cut ? 'image/png' : 'image/jpeg'
  const path = `${userId}/${crypto.randomUUID()}.${cut ? 'png' : 'jpg'}`
  const { error } = await supabase!.storage.from(BUCKET).upload(path, c.blob, { contentType: type, cacheControl: '31536000', upsert: false })
  if (error) throw new Error(`圖片上傳失敗：${error.message}`)
  try { await (await caches.open(BLOB_CACHE)).put(blobKey(path), new Response(c.blob, { headers: { 'content-type': type } })) } catch { /* 略過 */ }
  return { path, width: c.width, height: c.height }
}

export async function addProductImage(userId: string, file: Blob, models: string[], sortOrder: number, sourceUrl: string | null = null) {
  const up = await upload(userId, file, sourceUrl === null)
  const { error } = await supabase!.from('product_images').insert({ model_codes: models, path: up.path, source_url: sourceUrl, width: up.width, height: up.height, sort_order: sortOrder })
  if (error) {
    await supabase!.storage.from(BUCKET).remove([up.path]).catch(() => {})
    throw new Error(error.code === '23505' ? '這張圖片已經搬過了' : `儲存失敗：${error.message}`)
  }
}

export async function setImageModels(userId: string, m: ProductMedia, models: string[]) {
  if (models.length === 0) return deleteProductImage(userId, m)
  const { error } = await supabase!.from('product_images').update({ model_codes: models, updated_at: new Date().toISOString() }).eq('id', m.id)
  if (error) throw new Error(`儲存失敗：${error.message}`)
  await refreshMedia(userId)
}

export async function setImageOrder(m: ProductMedia, order: number) {
  const { error } = await supabase!.from('product_images').update({ sort_order: order }).eq('id', m.id)
  if (error) throw new Error(`儲存失敗：${error.message}`)
}

export async function deleteProductImage(userId: string, m: ProductMedia) {
  const { error } = await supabase!.from('product_images').update({ deleted_at: new Date().toISOString() }).eq('id', m.id)
  if (error) throw new Error(`刪除失敗：${error.message}`)
  await supabase!.storage.from(BUCKET).remove([m.path]).catch(() => {})
  try { await (await caches.open(BLOB_CACHE)).delete(blobKey(m.path)) } catch { /* 略過 */ }
  await refreshMedia(userId)
}

// ---- 試算表（imgbb）圖片一鍵搬進 App -----------------------------------
/** 還沒搬進 App 的試算表圖片網址 → 使用它的型號 */
export function pendingSheetImages(products: CatalogProduct[], media: ProductMedia[]): Map<string, string[]> {
  const done = new Set(media.map((m) => m.source_url).filter(Boolean))
  const out = new Map<string, string[]>()
  for (const p of products) {
    if (!p.is_active) continue
    for (const u of new Set(p.image_urls)) {
      if (!u || done.has(u)) continue
      const list = out.get(u) ?? []
      if (!list.includes(p.model_code)) list.push(p.model_code)
      out.set(u, list)
    }
  }
  return out
}

/**
 * 從 imgbb 下載原圖：加上不重複的參數，直接向 imgbb 取最新的檔案（不用手機裡可能壞掉的舊快取）；
 * 確認拿到的是圖片；失敗時等一下再試一次（imgbb 偶爾逾時）
 */
export async function downloadImage(url: string, fetchImpl: typeof fetch = fetch, wait = 1500): Promise<Blob> {
  let last = ''
  for (let i = 0; i < 2; i++) {
    try {
      const fresh = `${url}${url.includes('?') ? '&' : '?'}hsp=${Date.now()}`
      const res = await fetchImpl(fresh, { mode: 'cors', cache: 'no-store', referrerPolicy: 'no-referrer' })
      if (!res.ok) throw new Error(`下載失敗（${res.status}）`)
      const blob = await res.blob()
      const type = (blob.type || res.headers.get('content-type') || '').toLowerCase()
      if (!type.startsWith('image/')) throw new Error('imgbb 回傳的不是圖片（網址可能已失效或被刪除）')
      if (blob.size < 100) throw new Error('下載到的檔案是空的')
      return blob
    } catch (e) {
      last = e instanceof Error ? e.message : String(e)
      if (i === 0) await new Promise((r) => setTimeout(r, wait))
    }
  }
  throw new Error(last || '下載失敗')
}

export async function migrateSheetImages(userId: string, pendingMap: Map<string, string[]>, onProgress: (done: number, total: number) => void) {
  const all = [...pendingMap.entries()]
  const errors: string[] = []
  let n = 0
  for (const [url, models] of all) {
    onProgress(n, all.length)
    try {
      await addProductImage(userId, await downloadImage(url), models, n, url)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (!msg.includes('已經搬過')) errors.push(`${url.split('/').pop()}：${msg}`)
    }
    n++
  }
  onProgress(n, all.length)
  await refreshMedia(userId)
  return { total: all.length, errors }
}
