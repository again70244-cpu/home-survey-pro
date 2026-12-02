/**
 * 活動（產品知識庫）：在 App 內新增活動文字與圖片，可指定適用產品
 * - 只有本人看得到（資料庫 RLS）；圖片放私人儲存空間 promo-media/<帳號>/<活動>/<檔名>
 * - 活動清單（文字）快取在本機 meta 表，離線也看得到文字；圖片需要網路
 * - 刪除＝標記刪除，同時移除圖片檔
 */
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import { supabase } from '../lib/supabase'
import { compressImage } from '../lib/image'
import { modelKey } from '../stock/stock'

export const PROMO_CACHE_KEY = 'promo:cache'
const BUCKET = 'promo-media'

/** 對照表的一列：這些型號 → 送什麼 */
export interface PromoTier { models: string[]; gift: string }

export interface Promo {
  id: string
  tiers?: PromoTier[]
  title: string
  body: string | null
  start_date: string | null
  end_date: string | null
  model_codes: string[]
  image_paths: string[]
  updated_at: string
}
type Cache = { userId: string; items: Promo[]; fetchedAt: string }

let loading = false
const subs = new Set<() => void>()
let phase: 'idle' | 'loading' | 'error' = 'idle'
const setPhase = (p: typeof phase) => { phase = p; subs.forEach((f) => f()) }
export const usePromoPhase = () => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => phase)

/** 今天（台灣時間）yyyy-mm-dd */
export const todayTW = (now = Date.now()) => new Date(now + 8 * 3600 * 1000).toISOString().slice(0, 10)

export type PromoStatus = 'upcoming' | 'active' | 'ended'
export function promoStatus(p: Pick<Promo, 'start_date' | 'end_date'>, today = todayTW()): PromoStatus {
  if (p.end_date && p.end_date < today) return 'ended'
  if (p.start_date && p.start_date > today) return 'upcoming'
  return 'active'
}
export const STATUS_LABEL: Record<PromoStatus, string> = { active: '進行中', upcoming: '即將開始', ended: '已結束' }

export function periodText(p: Pick<Promo, 'start_date' | 'end_date'>) {
  const f = (s: string) => `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}`
  if (p.start_date && p.end_date) return `${f(p.start_date)} – ${f(p.end_date)}`
  if (p.start_date) return `${f(p.start_date)} 起`
  if (p.end_date) return `至 ${f(p.end_date)}`
  return '不限期間'
}

/** 依狀態排序：進行中（快結束的在前）→ 即將開始 → 已結束（最近結束的在前） */
export function sortPromos(xs: Promo[], today = todayTW()): Promo[] {
  const rank: Record<PromoStatus, number> = { active: 0, upcoming: 1, ended: 2 }
  return [...xs].sort((a, b) => {
    const sa = promoStatus(a, today), sb = promoStatus(b, today)
    if (sa !== sb) return rank[sa] - rank[sb]
    if (sa === 'active') return (a.end_date ?? '9999').localeCompare(b.end_date ?? '9999') || b.updated_at.localeCompare(a.updated_at)
    if (sa === 'upcoming') return (a.start_date ?? '').localeCompare(b.start_date ?? '')
    return (b.end_date ?? '').localeCompare(a.end_date ?? '')
  })
}

/** 活動是否適用這個產品型號（冷氣「室外機/室內機」任一相符即可） */
export function promoMatches(p: Pick<Promo, 'model_codes'>, model: string) {
  const parts = new Set(model.split('/').map(modelKey))
  return p.model_codes.some((m) => m.split('/').some((x) => parts.has(modelKey(x))))
}

export async function clearPromoCache() {
  await db.meta.delete(PROMO_CACHE_KEY)
}

export async function refreshPromos(userId: string) {
  if (!supabase || loading) return
  loading = true
  setPhase('loading')
  try {
    const { data, error } = await supabase
      .from('promotions')
      .select('id, title, body, start_date, end_date, model_codes, image_paths, tiers, updated_at')
      .is('deleted_at', null)
      .order('updated_at', { ascending: false })
      .limit(500)
    if (error) throw error
    await db.meta.put({ key: PROMO_CACHE_KEY, value: { userId, items: (data ?? []) as Promo[], fetchedAt: new Date().toISOString() } satisfies Cache })
    setPhase('idle')
  } catch {
    setPhase('error')
  } finally {
    loading = false
  }
}

export function usePromos(userId: string): Promo[] | undefined {
  const cache = useLiveQuery(async () => (await db.meta.get(PROMO_CACHE_KEY))?.value as Cache | undefined, [])
  useEffect(() => { void refreshPromos(userId) }, [userId])
  if (cache === undefined) return undefined
  if (!cache || cache.userId !== userId) return phase === 'error' ? [] : undefined
  return cache.items
}

/** 壓縮並上傳圖片，回傳儲存路徑 */
export async function uploadPromoImage(userId: string, promoId: string, file: Blob): Promise<string> {
  const c = await compressImage(file)
  const path = `${userId}/${promoId}/${crypto.randomUUID()}.jpg`
  const { error } = await supabase!.storage.from(BUCKET).upload(path, c.blob, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false })
  if (error) throw new Error(`圖片上傳失敗：${error.message}`)
  return path
}

export async function removePromoImages(paths: string[]) {
  if (paths.length) await supabase!.storage.from(BUCKET).remove(paths).catch(() => {})
}

export type PromoInput = Pick<Promo, 'title' | 'body' | 'start_date' | 'end_date' | 'image_paths'> & { tiers: PromoTier[] }

export async function savePromo(userId: string, id: string, input: PromoInput, isNew: boolean) {
  const tiers = mergeTiers(input.tiers)
  const model_codes = [...new Set(tiers.flatMap((t) => t.models))]
  const row = { ...input, tiers, model_codes, title: input.title.trim(), body: input.body?.trim() || null, updated_at: new Date().toISOString() }
  const q = isNew ? supabase!.from('promotions').insert({ id, ...row }) : supabase!.from('promotions').update(row).eq('id', id)
  const { error } = await q
  if (error) throw new Error(`儲存失敗：${error.message}`)
  await refreshPromos(userId)
}

export async function deletePromo(userId: string, p: Promo) {
  const { error } = await supabase!.from('promotions').update({ deleted_at: new Date().toISOString() }).eq('id', p.id)
  if (error) throw new Error(`刪除失敗：${error.message}`)
  await removePromoImages(p.image_paths)
  await refreshPromos(userId)
}

/** 取得圖片的暫時網址（1 小時有效）；同一批路徑只要一次 */
const urlCache = new Map<string, { url: string; exp: number }>()
export function usePromoImageUrls(paths: string[]): Record<string, string> {
  const [urls, setUrls] = useState<Record<string, string>>({})
  const key = paths.join('|')
  useEffect(() => {
    let alive = true
    const now = Date.now()
    const have: Record<string, string> = {}
    const need: string[] = []
    for (const p of paths) {
      const c = urlCache.get(p)
      if (c && c.exp > now) have[p] = c.url
      else need.push(p)
    }
    setUrls(have)
    if (!need.length || !supabase) return
    supabase.storage.from(BUCKET).createSignedUrls(need, 3600).then(({ data }) => {
      if (!alive || !data) return
      const add: Record<string, string> = {}
      for (const d of data) if (d.signedUrl && d.path) { add[d.path] = d.signedUrl; urlCache.set(d.path, { url: d.signedUrl, exp: now + 50 * 60 * 1000 }) }
      setUrls((x) => ({ ...x, ...add }))
    })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return urls
}

// ---- 對照表 ---------------------------------------------------------------
/** 活動的對照表：舊資料（沒有對照表）視為一列、沒有贈品 */
export function promoTiers(p: Pick<Promo, 'tiers' | 'model_codes'>): PromoTier[] {
  if (p.tiers?.length) return p.tiers
  return p.model_codes.length ? [{ models: p.model_codes, gift: '' }] : []
}

/** 整理對照表：去掉空白列與重複型號；贈品相同的列合併成一列（保持原本順序） */
export function mergeTiers(tiers: PromoTier[]): PromoTier[] {
  const out: PromoTier[] = []
  const seen = new Set<string>()
  for (const t of tiers) {
    const gift = t.gift.trim()
    const models = t.models.map((m) => m.trim()).filter((m) => m && !seen.has(modelKey(m)))
    models.forEach((m) => seen.add(modelKey(m)))
    if (!models.length) continue
    const same = out.find((x) => x.gift === gift)
    if (same) same.models.push(...models)
    else out.push({ models, gift })
  }
  return out
}

/** 這個型號在活動中拿到的贈品（冷氣室外機/室內機任一相符即可）；沒有對應回傳 null */
export function giftFor(p: Pick<Promo, 'tiers' | 'model_codes'>, model: string): string | null {
  const parts = new Set(model.split('/').map(modelKey))
  for (const t of promoTiers(p)) if (t.models.some((m) => m.split('/').some((x) => parts.has(modelKey(x))))) return t.gift
  return null
}
