/**
 * risk-sync：接收 Google Apps Script 從每週 LG 庫存表（Gmail 附件）整理出的「型號到貨風險」資料
 *
 * 安全
 * - 只接受 HMAC-SHA256 簽章的請求（密鑰與 product-sync / stock-sync 共用 PRODUCT_SYNC_SECRET，
 *   簽章內容加上 "risk." 前綴，三個端點的簽章不能互相冒用）
 * - 嚴格白名單：每一層只接受指定欄位；出現任何其他欄位（例如收貨人、地址、備註）→ 整批拒絕
 * - 通路名稱、標籤再檢查一次：像電話、地址、Email 的文字一律拒絕
 * - 寫入透過 service role 呼叫單一交易 RPC；失敗不會改動既有資料
 *
 * 只用 Web 標準 API，可在 Deno（Edge Function）與 Node（測試）執行。
 */

export interface Env {
  PRODUCT_SYNC_SECRET?: string
  SUPABASE_URL?: string
  SUPABASE_SERVICE_ROLE_KEY?: string
}

export const MAX_BODY = 3_000_000
const MAX_SKEW_MS = 5 * 60 * 1000
const DATE = /^\d{4}-\d{2}-\d{2}$/
const MODEL = /^[A-Za-z0-9][A-Za-z0-9.\-_/+ ]{0,59}$/
const ORDER_KEY = /^\d{4,12}-\d{1,6}$/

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
export class BadRequest extends Error {}
const validDate = (s: unknown): s is string => typeof s === 'string' && DATE.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'))

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
function keysOnly(o: Obj, allowed: string[], where: string) {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) throw new BadRequest(`${where} 不允許的欄位：${k}`)
}
// Excel 公式算出的台數可能帶小數（例如 12.5 或 11.999999）：四捨五入成整數；不是數字才拒絕
const int = (v: unknown, where: string, min = -10_000_000, max = 10_000_000): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new BadRequest(`${where} 必須是整數`)
  const n = Math.round(v)
  if (n < min || n > max) throw new BadRequest(`${where} 必須是整數`)
  return n
}
// 扣先報（App 沒有用到）：12/26 起表頭錯位，舊版 Apps Script 會讀到金額欄（上千萬）。
// 不合理的數字當 0，不因為這一欄整份被擋；其他欄位仍然嚴格檢查
const deductQty = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1_000_000 ? Math.round(v) : 0)
const intOrNull = (v: unknown, where: string) => (v === null ? null : int(v, where))
const dateOrNull = (v: unknown, where: string) => {
  if (v === null) return null
  if (!validDate(v)) throw new BadRequest(`${where} 日期錯誤`)
  return v
}
/** 通路名稱、月份標籤：短文字，不能像電話、地址、Email */
export function safeLabel(v: unknown, where: string, max = 40): string {
  if (typeof v !== 'string') throw new BadRequest(`${where} 必須是文字`)
  const s = v.trim()
  if (!s || s.length > max) throw new BadRequest(`${where} 長度錯誤`)
  if (/\d{6,}|@|[路街巷弄號樓]\s*\d|\d\s*[號樓]|[\u0000-\u001f]/.test(s)) throw new BadRequest(`${where} 內容不允許：${s.slice(0, 10)}`)
  return s
}
function channelMap<T>(v: unknown, where: string, each: (x: unknown, w: string) => T): Record<string, T> {
  if (!isObj(v)) throw new BadRequest(`${where} 格式錯誤`)
  const keys = Object.keys(v)
  if (keys.length > 200) throw new BadRequest(`${where} 通路太多`)
  const out: Record<string, T> = {}
  for (const k of keys) out[safeLabel(k, `${where} 通路`)] = each(v[k], `${where}.${k}`)
  return out
}

const MODEL_KEYS = ['model', 'm', 'inv', 'plan', 'res', 'jys', 'ch', 'invd']
const MAIN_KEYS = ['status', 'stock', 'dept', 'next_ship', 'pending', 'ordered', 'ratio_m', 'ratio_n', 'weekly', 'resupply', 'alloc']
const INV_KEYS = ['avail', 'cy', 'sea', 'w', 'noeta', 'po']
const PLAN_KEYS = ['oh', 'cy', 'sea', 'po', 'wh', 'w']
const JYS_KEYS = ['total', 'stock', 'display', 'transit', 'orders', 'deduct', 'overdue', 'months']
const ORDER_KEYS = ['k', 'model', 'ch', 'qty', 'sub', 'st', 'od', 'pa', 'ap']
const TOP_KEYS = ['report_date', 'sheet_date', 'message_id', 'received_at', 'week_dates', 'models', 'orders']

export function validateModel(raw: unknown, weeks: number, i: number) {
  const w = `models[${i}]`
  if (!isObj(raw)) throw new BadRequest(`${w} 格式錯誤`)
  keysOnly(raw, MODEL_KEYS, w)
  const model = typeof raw.model === 'string' ? raw.model.trim() : ''
  if (!MODEL.test(model)) throw new BadRequest(`${w}.model 格式錯誤`)
  let m = null
  if (raw.m !== null && raw.m !== undefined) {
    if (!isObj(raw.m)) throw new BadRequest(`${w}.m 格式錯誤`)
    keysOnly(raw.m, MAIN_KEYS, `${w}.m`)
    const o = raw.m
    const status = o.status === null ? null : String(o.status)
    if (status !== null && (status.length > 10 || /\d/.test(status))) throw new BadRequest(`${w}.m.status 格式錯誤`)
    const ratio = (v: unknown, k: string) => {
      if (v === null) return null
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 10) throw new BadRequest(`${w}.m.${k} 格式錯誤`)
      return v
    }
    if (!Array.isArray(o.alloc) || o.alloc.length !== weeks) throw new BadRequest(`${w}.m.alloc 週數錯誤`)
    m = {
      status, stock: intOrNull(o.stock, `${w}.m.stock`), dept: intOrNull(o.dept, `${w}.m.dept`),
      next_ship: dateOrNull(o.next_ship, `${w}.m.next_ship`), pending: intOrNull(o.pending, `${w}.m.pending`),
      ordered: intOrNull(o.ordered, `${w}.m.ordered`), ratio_m: ratio(o.ratio_m, 'ratio_m'), ratio_n: ratio(o.ratio_n, 'ratio_n'),
      weekly: intOrNull(o.weekly, `${w}.m.weekly`), resupply: intOrNull(o.resupply, `${w}.m.resupply`),
      alloc: o.alloc.map((x, j) => int(x, `${w}.m.alloc[${j}]`)),
    }
  }
  let inv = null
  if (raw.inv !== null && raw.inv !== undefined) {
    if (!isObj(raw.inv)) throw new BadRequest(`${w}.inv 格式錯誤`)
    keysOnly(raw.inv, INV_KEYS, `${w}.inv`)
    const o = raw.inv
    if (!Array.isArray(o.w) || o.w.length !== 5) throw new BadRequest(`${w}.inv.w 格式錯誤`)
    inv = { avail: int(o.avail, 'avail'), cy: int(o.cy, 'cy'), sea: int(o.sea, 'sea'), w: o.w.map((x) => int(x, `${w}.inv.w`)), noeta: int(o.noeta, 'noeta'), po: int(o.po, 'po') }
  }
  let plan = null
  if (raw.plan !== null && raw.plan !== undefined) {
    if (!isObj(raw.plan)) throw new BadRequest(`${w}.plan 格式錯誤`)
    keysOnly(raw.plan, PLAN_KEYS, `${w}.plan`)
    const o = raw.plan
    if (!Array.isArray(o.w) || o.w.length > 12) throw new BadRequest(`${w}.plan.w 格式錯誤`)
    plan = { oh: intOrNull(o.oh, 'oh'), cy: intOrNull(o.cy, 'cy'), sea: intOrNull(o.sea, 'sea'), po: intOrNull(o.po, 'po'), wh: intOrNull(o.wh, 'wh'), w: o.w.map((x) => int(Math.round(Number(x)), `${w}.plan.w`)) }
  }
  let jys = null
  if (raw.jys !== null && raw.jys !== undefined) {
    if (!isObj(raw.jys)) throw new BadRequest(`${w}.jys 格式錯誤`)
    keysOnly(raw.jys, JYS_KEYS, `${w}.jys`)
    const o = raw.jys
    if (!Array.isArray(o.months) || o.months.length > 8) throw new BadRequest(`${w}.jys.months 格式錯誤`)
    jys = {
      total: int(o.total, 'total'), stock: int(o.stock, 'stock'), display: int(o.display, 'display'), transit: int(o.transit, 'transit'),
      orders: int(o.orders, 'orders'), deduct: deductQty(o.deduct), overdue: int(o.overdue, 'overdue'),
      months: o.months.map((x, j) => {
        if (!Array.isArray(x) || x.length !== 2) throw new BadRequest(`${w}.jys.months[${j}] 格式錯誤`)
        return [safeLabel(x[0], `${w}.jys.months[${j}]`, 20), int(Math.round(Number(x[1])), `${w}.jys.months[${j}]`)] as [string, number]
      }),
    }
  }
  const res = channelMap(raw.res ?? {}, `${w}.res`, (x, ww) => int(x, ww))
  const ch = channelMap(raw.ch ?? {}, `${w}.ch`, (x, ww) => {
    if (!isObj(x)) throw new BadRequest(`${ww} 格式錯誤`)
    keysOnly(x, ['short', 'pending'], ww)
    return { short: int(x.short, ww), pending: int(x.pending, ww) }
  })
  const invd = channelMap(raw.invd ?? {}, `${w}.invd`, (x, ww) => {
    if (!isObj(x) || Object.keys(x).length > 400) throw new BadRequest(`${ww} 格式錯誤`)
    const out: Record<string, number> = {}
    for (const [d, q] of Object.entries(x)) { if (!validDate(d)) throw new BadRequest(`${ww} 日期錯誤`); out[d] = int(q, ww) }
    return out
  })
  return { model, m, inv, plan, res, jys, ch, invd }
}

export function validateOrder(raw: unknown, i: number) {
  const w = `orders[${i}]`
  if (!isObj(raw)) throw new BadRequest(`${w} 格式錯誤`)
  keysOnly(raw, ORDER_KEYS, w)
  if (typeof raw.k !== 'string' || !ORDER_KEY.test(raw.k)) throw new BadRequest(`${w}.k 格式錯誤`)
  const model = typeof raw.model === 'string' ? raw.model.trim() : ''
  if (!MODEL.test(model)) throw new BadRequest(`${w}.model 格式錯誤`)
  const short = (v: unknown, k: string, max: number) => {
    if (v === null) return null
    if (typeof v !== 'string' || v.length > max || /\d{3,}/.test(v)) throw new BadRequest(`${w}.${k} 格式錯誤`)
    return v
  }
  return {
    k: raw.k, model, ch: safeLabel(raw.ch, `${w}.ch`), qty: int(raw.qty, `${w}.qty`, 1, 100_000),
    sub: short(raw.sub, 'sub', 20), st: short(raw.st, 'st', 10),
    od: dateOrNull(raw.od, `${w}.od`), pa: dateOrNull(raw.pa, `${w}.pa`), ap: dateOrNull(raw.ap, `${w}.ap`),
  }
}

/** 驗證並整理（只回傳白名單欄位） */
export function validatePayload(raw: unknown) {
  if (!isObj(raw)) throw new BadRequest('本文必須是 JSON 物件')
  keysOnly(raw, TOP_KEYS, '本文')
  if (!validDate(raw.report_date)) throw new BadRequest('report_date 錯誤')
  const sheetDate = raw.sheet_date == null ? null : raw.sheet_date
  if (sheetDate !== null && !validDate(sheetDate)) throw new BadRequest('sheet_date 錯誤')
  if (typeof raw.message_id !== 'string' || !/^[A-Za-z0-9_-]{6,100}$/.test(raw.message_id)) throw new BadRequest('message_id 錯誤')
  const received = raw.received_at == null ? null : String(raw.received_at)
  if (received !== null && Number.isNaN(Date.parse(received))) throw new BadRequest('received_at 錯誤')
  if (!Array.isArray(raw.week_dates) || raw.week_dates.length < 1 || raw.week_dates.length > 8 || !raw.week_dates.every(validDate)) throw new BadRequest('week_dates 錯誤')
  const weeks = raw.week_dates as string[]
  if (!Array.isArray(raw.models) || raw.models.length < 1 || raw.models.length > 5000) throw new BadRequest('models 數量錯誤')
  if (!Array.isArray(raw.orders) || raw.orders.length > 30000) throw new BadRequest('orders 數量錯誤')
  const seen = new Set<string>()
  const models = raw.models.map((x, i) => {
    const m = validateModel(x, weeks.length, i)
    if (seen.has(m.model)) throw new BadRequest(`型號重複：${m.model}`)
    seen.add(m.model)
    return m
  })
  const keys = new Set<string>()
  const orders = raw.orders.map((x, i) => {
    const o = validateOrder(x, i)
    if (keys.has(o.k)) throw new BadRequest(`訂單重複：${o.k}`)
    keys.add(o.k)
    return o
  })
  return { report_date: raw.report_date, sheet_date: sheetDate as string | null, message_id: raw.message_id, received_at: received, week_dates: weeks, models, orders }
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
  const expected = await hmacHex(secret, `risk.${ts}.${requestId}.${body}`)
  if (!safeEqual(expected, signature)) return json(401, { error: 'unauthorized' })

  try {
    const p = validatePayload(JSON.parse(body))
    const res = await rpc(fetchImpl, env, 'risk_apply_snapshot', { p: { ...p, request_id: requestId } })
    if (!res.ok) {
      const err = await res.text()
      await rpc(fetchImpl, env, 'risk_record_failed_run', { p: { request_id: requestId, error: err } }).catch(() => {})
      return json(502, { status: 'failed', error: '寫入資料庫失敗，既有資料未變更' })
    }
    return json(200, await res.json())
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    await rpc(fetchImpl, env, 'risk_record_failed_run', { p: { request_id: requestId, error: msg } }).catch(() => {})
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
