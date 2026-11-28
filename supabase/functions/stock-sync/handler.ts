/**
 * stock-sync：接收 Google Apps Script 從每週庫存表（Gmail 附件）整理出的「集雅社預計到貨」
 *
 * 安全
 * - 不接受一般使用者 JWT；只接受 HMAC-SHA256 簽章的請求（密鑰與 product-sync 共用 PRODUCT_SYNC_SECRET，
 *   簽章內容加上 "stock." 前綴，兩個端點的簽章不能互相冒用）：
 *     X-Sync-Timestamp: 毫秒時間戳（±5 分鐘內有效）
 *     X-Sync-Request-Id: 每次請求唯一（資料庫防重放）
 *     X-Sync-Signature: hex(HMAC_SHA256(secret, `stock.${timestamp}.${requestId}.${body}`))
 * - 嚴格白名單：只接受型號、狀態、新下單預計可出貨日、各週到店量；出現任何其他欄位（例如收貨人、地址、其他通路）→ 整批拒絕
 * - 寫入透過 service role 呼叫單一交易 RPC；失敗不會改動既有資料
 *
 * 只用 Web 標準 API，可在 Deno（Edge Function）與 Node（測試）執行。
 */

export interface Env {
  PRODUCT_SYNC_SECRET?: string
  SUPABASE_URL?: string
  SUPABASE_SERVICE_ROLE_KEY?: string
}

export const MAX_BODY = 500_000
const MAX_SKEW_MS = 5 * 60 * 1000
const TOP_KEYS = ['report_date', 'message_id', 'received_at', 'week_dates', 'items']
const ITEM_KEYS = ['model', 'status', 'next_ship', 'arrivals']
const DATE = /^\d{4}-\d{2}-\d{2}$/
const MODEL = /^[A-Za-z0-9][A-Za-z0-9.\-_/+ ]{0,59}$/

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } })

export async function hmacHex(secret: string, msg: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(msg))
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false
  let r = 0
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return r === 0
}
class BadRequest extends Error {}
const validDate = (s: unknown): s is string => typeof s === 'string' && DATE.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'))

export interface StockItem { model: string; status: string | null; next_ship: string | null; arrivals: number[] }
export interface StockPayload { report_date: string; message_id: string; received_at: string | null; week_dates: string[]; items: StockItem[] }

/** 驗證並整理（只回傳白名單欄位） */
export function validatePayload(raw: unknown): StockPayload {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new BadRequest('本文必須是 JSON 物件')
  const p = raw as Record<string, unknown>
  for (const k of Object.keys(p)) if (!TOP_KEYS.includes(k)) throw new BadRequest(`不允許的欄位：${k}`)
  if (!validDate(p.report_date)) throw new BadRequest('report_date 錯誤')
  if (typeof p.message_id !== 'string' || !/^[A-Za-z0-9_-]{6,100}$/.test(p.message_id)) throw new BadRequest('message_id 錯誤')
  const received = p.received_at == null ? null : String(p.received_at)
  if (received !== null && Number.isNaN(Date.parse(received))) throw new BadRequest('received_at 錯誤')
  if (!Array.isArray(p.week_dates) || p.week_dates.length < 1 || p.week_dates.length > 12 || !p.week_dates.every(validDate)) throw new BadRequest('week_dates 錯誤')
  const weeks = p.week_dates as string[]
  if (!Array.isArray(p.items) || p.items.length < 1 || p.items.length > 3000) throw new BadRequest('items 數量錯誤')
  const seen = new Set<string>()
  const items = p.items.map((it, i) => {
    if (!it || typeof it !== 'object' || Array.isArray(it)) throw new BadRequest(`items[${i}] 格式錯誤`)
    const o = it as Record<string, unknown>
    for (const k of Object.keys(o)) if (!ITEM_KEYS.includes(k)) throw new BadRequest(`items[${i}] 不允許的欄位：${k}`)
    const model = typeof o.model === 'string' ? o.model.trim() : ''
    if (!MODEL.test(model)) throw new BadRequest(`items[${i}].model 格式錯誤`)
    if (seen.has(model)) throw new BadRequest(`型號重複：${model}`)
    seen.add(model)
    const status = o.status == null || o.status === '' ? null : String(o.status)
    if (status !== null && (status.length > 10 || /\d/.test(status))) throw new BadRequest(`items[${i}].status 格式錯誤`)
    const next = o.next_ship == null || o.next_ship === '' ? null : o.next_ship
    if (next !== null && !validDate(next)) throw new BadRequest(`items[${i}].next_ship 格式錯誤`)
    if (!Array.isArray(o.arrivals) || o.arrivals.length !== weeks.length || !o.arrivals.every((x) => Number.isInteger(x) && x >= 0 && x <= 100000))
      throw new BadRequest(`items[${i}].arrivals 格式錯誤`)
    return { model, status, next_ship: next as string | null, arrivals: o.arrivals as number[] }
  })
  return { report_date: p.report_date as string, message_id: p.message_id, received_at: received, week_dates: weeks, items }
}

export async function handle(req: Request, env: Env, fetchImpl: typeof fetch = fetch, now = Date.now()): Promise<Response> {
  if (req.method !== 'POST') return json(405, { error: 'method not allowed' })
  const secret = env.PRODUCT_SYNC_SECRET
  if (!secret || secret.length < 32 || !env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return json(500, { error: '伺服器尚未設定同步密鑰' })

  const ts = req.headers.get('x-sync-timestamp') ?? ''
  const requestId = req.headers.get('x-sync-request-id') ?? ''
  const signature = (req.headers.get('x-sync-signature') ?? '').toLowerCase()
  if (!/^\d{13}$/.test(ts) || !/^[A-Za-z0-9_-]{16,80}$/.test(requestId) || !/^[0-9a-f]{64}$/.test(signature)) return json(401, { error: 'unauthorized' })
  if (Math.abs(now - Number(ts)) > MAX_SKEW_MS) return json(401, { error: 'request expired' })
  const body = await req.text()
  if (body.length > MAX_BODY) return json(413, { error: 'payload too large' })
  const expected = await hmacHex(secret, `stock.${ts}.${requestId}.${body}`)
  if (!safeEqual(expected, signature)) return json(401, { error: 'unauthorized' })

  try {
    const p = validatePayload(JSON.parse(body))
    const res = await rpc(fetchImpl, env, 'stock_apply_snapshot', { p: { ...p, request_id: requestId } })
    if (!res.ok) {
      const err = await res.text()
      await rpc(fetchImpl, env, 'stock_record_failed_run', { p: { request_id: requestId, error: err } }).catch(() => {})
      return json(502, { status: 'failed', error: '寫入資料庫失敗，既有資料未變更' })
    }
    return json(200, await res.json())
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    await rpc(fetchImpl, env, 'stock_record_failed_run', { p: { request_id: requestId, error: msg } }).catch(() => {})
    if (e instanceof BadRequest || e instanceof SyntaxError) return json(400, { status: 'failed', error: msg })
    return json(500, { status: 'failed', error: '同步失敗，既有資料未變更' })
  }
}

function rpc(fetchImpl: typeof fetch, env: Env, fn: string, body: unknown) {
  const key = env.SUPABASE_SERVICE_ROLE_KEY!
  const headers: Record<string, string> = { apikey: key, 'content-type': 'application/json' }
  if (key.startsWith('eyJ')) headers.authorization = `Bearer ${key}`
  return fetchImpl(`${env.SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: 'POST', headers, body: JSON.stringify(body) })
}
