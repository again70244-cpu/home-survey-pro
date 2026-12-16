/**
 * 集雅社到貨資訊（每週庫存表）
 *
 * - 資料來源只有每週庫存表（Gmail → Apps Script → stock-sync）；App 只讀，不能修改
 * - 只有白名單帳號讀得到（資料庫 RLS）；不在白名單時清除本機快取
 * - 本機快取放在 meta 表，綁定帳號；登出時清除
 */
import { useEffect, useSyncExternalStore } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import { supabase } from '../lib/supabase'

export const STOCK_CACHE_KEY = 'stock:cache'
/** 超過幾天沒有新的庫存表就提醒 */
export const STALE_DAYS = 8

export interface StockRow {
  model: string; status: string | null; next_ship: string | null; arrivals: number[]
  /** 上一份庫存表的狀態（舊快取沒有） */
  prev_status?: string | null
}
export interface StockData {
  userId: string
  reportDate: string
  /** 上一份庫存表日期（「本週變停產」比較的對象） */
  prevReportDate?: string | null
  weekDates: string[]
  items: StockRow[]
  fetchedAt: string
}
type Cache = { allowed: false; userId: string } | ({ allowed: true } & StockData)

let phase: 'idle' | 'loading' | 'error' = 'idle'
const subs = new Set<() => void>()
const setPhase = (p: typeof phase) => { phase = p; subs.forEach((f) => f()) }
export const useStockPhase = () => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => phase)

export async function clearStockCache() {
  await db.meta.delete(STOCK_CACHE_KEY)
}

/** 從雲端下載最新一份；不在白名單 → 清除快取並記錄沒有權限 */
export async function refreshStock(userId: string): Promise<void> {
  if (!supabase || phase === 'loading') return
  setPhase('loading')
  try {
    const { data: allowed, error: e0 } = await supabase.rpc('is_stock_reader')
    if (e0) throw e0
    if (!allowed) {
      await db.meta.put({ key: STOCK_CACHE_KEY, value: { allowed: false, userId } satisfies Cache })
      return setPhase('idle')
    }
    const { data: snaps, error: e1 } = await supabase
      .from('stock_snapshots').select('id, report_date, week_dates, prev_report_date').order('report_date', { ascending: false }).order('created_at', { ascending: false }).limit(1)
    if (e1) throw e1
    const snap = snaps?.[0]
    if (!snap) {
      await db.meta.put({ key: STOCK_CACHE_KEY, value: { allowed: true, userId, reportDate: '', weekDates: [], items: [], fetchedAt: new Date().toISOString() } satisfies Cache })
      return setPhase('idle')
    }
    const items: StockRow[] = []
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase.from('stock_items').select('model_code, status, next_ship_date, arrivals, prev_status').eq('snapshot_id', snap.id).order('model_code').range(from, from + 999)
      if (error) throw error
      for (const r of data ?? []) items.push({ model: r.model_code, status: r.status, next_ship: r.next_ship_date, arrivals: r.arrivals ?? [], prev_status: r.prev_status ?? null })
      if (!data || data.length < 1000) break
    }
    await db.meta.put({ key: STOCK_CACHE_KEY, value: { allowed: true, userId, reportDate: snap.report_date, prevReportDate: snap.prev_report_date ?? null, weekDates: snap.week_dates ?? [], items, fetchedAt: new Date().toISOString() } satisfies Cache })
    setPhase('idle')
  } catch {
    setPhase('error') // 離線或暫時失敗：保留上次的資料
  }
}

/** 讀本機快取（只回傳屬於這個帳號的）；開啟時順便更新 */
export function useStock(userId: string): { state: 'loading' | 'denied' | 'ready'; data: StockData | null } {
  const cache = useLiveQuery(async () => (await db.meta.get(STOCK_CACHE_KEY))?.value as Cache | undefined, [])
  useEffect(() => { void refreshStock(userId) }, [userId])
  if (cache === undefined) return { state: 'loading', data: null }
  if (!cache || cache.userId !== userId) return { state: 'loading', data: null }
  if (!cache.allowed) return { state: 'denied', data: null }
  return { state: 'ready', data: cache }
}

/** 型號比對用：去掉空白、連字號，轉大寫 */
export const modelKey = (s: string) => s.toUpperCase().replace(/[\s\-_.]/g, '')

/** 產品型號可能是「室外機/室內機」：拆開各自查 */
export function findStock(data: StockData, productModel: string): StockRow[] {
  const map = new Map(data.items.map((r) => [modelKey(r.model), r]))
  return productModel.split('/').map((m) => map.get(modelKey(m))).filter((r): r is StockRow => !!r)
}

export const total = (r: StockRow) => r.arrivals.reduce((a, b) => a + b, 0)
export const firstArrival = (r: StockRow) => r.arrivals.findIndex((q) => q > 0)
export const shortDate = (iso: string | null) => (iso ? `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}` : '')
export function daysSince(iso: string, now = Date.now()) {
  return Math.floor((now - Date.parse(iso + 'T00:00:00+08:00')) / 86400000)
}

/** 本週變停產：上一份庫存表還不是停產，這一份變成停產（上週沒有這個型號的不算） */
export const becameDiscontinued = (r: StockRow) => r.status === '停產' && !!r.prev_status && r.prev_status !== '停產'
