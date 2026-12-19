/**
 * 型號到貨風險判斷：資料載入與本機保存
 *
 * - 雲端（Apps Script 每週自動整理 LG 庫存表）：最新兩期快照＋未出貨訂單交期；只有到貨白名單帳號讀得到
 * - 集雅社出貨狀況：手動選檔，只在這台裝置解析與保存，不上傳
 * - 本機資料綁定帳號；登出時清除
 */
import { useEffect, useSyncExternalStore } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import { supabase } from '../lib/supabase'
import type { RiskModelData, RiskOrder, RiskSnapshot, ShipFile } from './riskCalc'

export const RISK_CACHE_KEY = 'risk:cache'
export const RISK_SHIPS_KEY = 'risk:ships'
const MAX_SHIP_FILES = 6

export interface RiskData { userId: string; cur: RiskSnapshot | null; prev: RiskSnapshot | null; orders: RiskOrder[]; fetchedAt: string }
type Cache = { allowed: false; userId: string } | ({ allowed: true } & RiskData)

let phase: 'idle' | 'loading' | 'error' = 'idle'
const subs = new Set<() => void>()
const setPhase = (p: typeof phase) => { phase = p; subs.forEach((f) => f()) }
export const useRiskPhase = () => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => phase)

export async function clearRiskCache() {
  await db.meta.bulkDelete([RISK_CACHE_KEY, RISK_SHIPS_KEY])
}

const toSnap = (r: { report_date: string; sheet_date: string | null; week_dates: string[] | null; models: RiskModelData[] | null }): RiskSnapshot =>
  ({ reportDate: r.report_date, sheetDate: r.sheet_date, weekDates: r.week_dates ?? [], models: r.models ?? [] })

export async function refreshRisk(userId: string): Promise<void> {
  if (!supabase || phase === 'loading') return
  setPhase('loading')
  try {
    const { data: allowed, error: e0 } = await supabase.rpc('is_stock_reader')
    if (e0) throw e0
    if (!allowed) {
      await db.meta.put({ key: RISK_CACHE_KEY, value: { allowed: false, userId } satisfies Cache })
      await db.meta.delete(RISK_SHIPS_KEY)
      return setPhase('idle')
    }
    const { data: snaps, error: e1 } = await supabase.from('risk_snapshots')
      .select('report_date, sheet_date, week_dates, models').order('report_date', { ascending: false }).order('created_at', { ascending: false }).limit(3)
    if (e1) throw e1
    const orders: RiskOrder[] = []
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase.from('risk_orders')
        .select('order_key, model_code, channel, qty, sub_status, state, order_date, appointment_date, promised_dates, promised_reports')
        .order('order_key').range(from, from + 999)
      if (error) throw error
      for (const r of data ?? []) orders.push({
        key: r.order_key, model: r.model_code, channel: r.channel, qty: r.qty, subStatus: r.sub_status, state: r.state,
        orderDate: r.order_date, appointment: r.appointment_date, promised: r.promised_dates ?? [], reports: r.promised_reports ?? [],
      })
      if (!data || data.length < 1000) break
    }
    // 比較基準：約兩週前那一期（有三期時用第三新的；只有兩期時用上一期）
    // 單週數字波動大，例如海運「下週到」要連續兩週都沒到才算卡住；與 11/28 → 12/12 的驗證口徑一致
    const list = (snaps ?? []).map(toSnap)
    const cur = list[0], prev = list[2] ?? list[1]
    await db.meta.put({ key: RISK_CACHE_KEY, value: { allowed: true, userId, cur: cur ?? null, prev: prev ?? null, orders, fetchedAt: new Date().toISOString() } satisfies Cache })
    setPhase('idle')
  } catch {
    setPhase('error') // 離線或暫時失敗：保留上次的資料
  }
}

export function useRisk(userId: string): { state: 'loading' | 'denied' | 'ready'; data: RiskData | null } {
  const cache = useLiveQuery(async () => (await db.meta.get(RISK_CACHE_KEY))?.value as Cache | undefined, [])
  useEffect(() => { void refreshRisk(userId) }, [userId])
  if (!cache || cache.userId !== userId) return { state: 'loading', data: null }
  if (!cache.allowed) return { state: 'denied', data: null }
  return { state: 'ready', data: cache }
}

// ---- 本機：集雅社出貨狀況 ----------------------------------------------------
type ShipStore = { userId: string; files: ShipFile[] }

export function useShipFiles(userId: string): ShipFile[] {
  const v = useLiveQuery(async () => (await db.meta.get(RISK_SHIPS_KEY))?.value as ShipStore | undefined, [])
  return v && v.userId === userId ? v.files : []
}

/** 同一天的檔案取代舊的；只保留最近幾份 */
export async function saveShipFile(userId: string, f: ShipFile) {
  const cur = (await db.meta.get(RISK_SHIPS_KEY))?.value as ShipStore | undefined
  const files = (cur?.userId === userId ? cur.files : []).filter((x) => x.date !== f.date)
  files.push(f)
  files.sort((a, b) => b.date.localeCompare(a.date))
  await db.meta.put({ key: RISK_SHIPS_KEY, value: { userId, files: files.slice(0, MAX_SHIP_FILES) } satisfies ShipStore })
}

export async function removeShipFile(userId: string, date: string) {
  const cur = (await db.meta.get(RISK_SHIPS_KEY))?.value as ShipStore | undefined
  if (!cur || cur.userId !== userId) return
  await db.meta.put({ key: RISK_SHIPS_KEY, value: { userId, files: cur.files.filter((x) => x.date !== date) } satisfies ShipStore })
}

/** 台灣今天日期 yyyy-mm-dd */
export const todayTw = (now = Date.now()) => new Date(now + 8 * 3600000).toISOString().slice(0, 10)
