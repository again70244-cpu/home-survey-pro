/**
 * 集雅社到貨同步（Gmail 庫存表 → Apps Script → Edge Function → 資料庫）
 * - Excel 只解析第一個工作表、只取白名單欄位；其他工作表的個資（收貨人、地址）絕不送出
 * - Edge Function：簽章、白名單、格式驗證
 * - 資料庫（本機 PostgreSQL 存在時）：只有白名單帳號能讀；一般帳號、匿名都讀不到；不能寫入
 * 測試用 Excel 由程式產生（不放真實資料）
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { createHmac, randomUUID } from 'node:crypto'
import vm from 'node:vm'
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate'
import pg from 'pg'
import { handle, validatePayload } from '../../supabase/functions/stock-sync/handler.ts'

const SECRET = 'stock-secret-0123456789abcdef0123456789abcdef'
const code = readFileSync(new URL('../../integrations/google-apps-script/StockSync.gs', import.meta.url), 'utf8')

// ---- 產生測試用 .xlsx ----------------------------------------------------
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const colName = (i: number) => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26) } return s }
function makeXlsx(sheets: { name: string; rows: (string | number | null)[][]; merges?: string[] }[], style: { prefix?: boolean; noRef?: boolean } = {}) {
  const shared: string[] = []
  const si = (s: string) => { let i = shared.indexOf(s); if (i < 0) { shared.push(s); i = shared.length - 1 } return i }
  const files: Record<string, Uint8Array> = {}
  sheets.forEach((sh, n) => {
    const rows = sh.rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
      const ref = `${colName(ci)}${ri + 1}`
      if (v === null || v === '') return `<c r="${ref}"/>`
      return typeof v === 'number' ? `<c r="${ref}"><f>SUM(1)</f><v>${v}</v></c>` : `<c r="${ref}" t="s"><v>${si(v)}</v></c>`
    }).join('')}</row>`).join('')
    const merges = sh.merges?.length ? `<mergeCells count="${sh.merges.length}">${sh.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : ''
    files[`xl/worksheets/sheet${n + 1}.xml`] = strToU8(`<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData>${merges}</worksheet>`)
  })
  files['xl/workbook.xml'] = strToU8(`<?xml version="1.0"?><workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr/><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`)
  files['xl/_rels/workbook.xml.rels'] = strToU8(`<?xml version="1.0"?><Relationships>${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`)
  files['xl/sharedStrings.xml'] = strToU8(`<?xml version="1.0"?><sst>${shared.map((s) => `<si><t>${esc(s)}</t></si>`).join('')}</sst>`)
  // 模擬其他系統產生的 Excel：標籤帶命名空間前綴、儲存格沒有座標
  for (const [k, v] of Object.entries(files)) {
    let x = strFromU8(v)
    if (style.noRef && k.includes('worksheets')) x = x.replace(/<c r="[A-Z]+\d+"/g, '<c')
    if (style.prefix) x = x.replace(/<(\/?)(?!\?)([A-Za-z])/g, '<$1x:$2')
    files[k] = strToU8(x)
  }
  return zipSync(files)
}
const serial = (iso: string) => Math.round((Date.parse(iso + 'T00:00:00Z') - Date.UTC(1899, 11, 30)) / 86400000)

const PII = ['王小明', '新北市板橋區測試路1號', '0912-345-678', '好市多']
const MAIN = {
  name: 'LG1121庫存表',
  merges: ['F1:H1'],
  rows: [
    [null, null, null, '百貨', null, '預計到店日(預計集雅社分配量)', null, null, '好市多', '燦坤'],
    ['型號', '狀態', '庫存', '百貨', '新下單預計可出貨日', serial('2026-11-28'), serial('2026-12-05'), serial('2026-12-12'), '好市多', '燦坤'],
    ['55QNED86BTA', '暫停', 0, 68, serial('2026-12-05'), 0, 26, 23, 999, 888],
    ['WD-S2220B', '正常', 12, 3, null, 5, 0, 0, 777, 666],
    ['WD-S2220B', '正常', 1, 1, null, 9, 9, 9, 1, 1], // 重複型號：只取第一筆
    ['LSN22DDHST', '停產', 0, 0, '2027/1/9', 0, 0, 2.4, 0, 0],
    [null, null, 100, 200, null, 1, 2, 3, null, null], // 合計列（沒有型號）略過
  ],
}
const ORDERS = { name: '訂單狀況', rows: [['Receiver Name', 'Receiver Address1', 'TEL'], [PII[0], PII[1], PII[2]]] }
const ALLOC = { name: '分配量', rows: [['Sold-to Name', 'Model', 'Qty'], [PII[3], '55QNED86BTA', 500]] }

// ---- 模擬 Apps Script 環境 ----------------------------------------------
function makeEnv(opts: { attachments?: { name: string; xlsx: Uint8Array }[]; xlsx?: Uint8Array; subject?: string; from?: string; extra?: { id: string; subject: string; date: string }[]; drive?: { id: string; name: string; date: string; xlsx?: Uint8Array }[]; noMail?: boolean; fetchImpl?: (url: string, o: any) => { code: number; body: string } } = {}) {
  const props = new Map<string, string>([['PRODUCT_SYNC_URL', 'https://x.supabase.co/functions/v1/product-sync'], ['PRODUCT_SYNC_SECRET', SECRET], ['STOCK_SYNC_SENDER', 'stock-sender@example.com']])
  const read: string[] = []
  const sent: { url: string; opts: any }[] = []
  const blob = (name: string, data: Uint8Array) => ({ getName: () => name, getDataAsString: () => { read.push(name); return strFromU8(data) }, copyBlob() { return this }, setContentType(t: string) { (this as any).type = t; return this }, bytes: data, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' as string })
  const att = blob('LG261121庫存表.xlsx', opts.xlsx ?? makeXlsx([MAIN, ORDERS, ALLOC]))
  const atts = opts.attachments ? opts.attachments.map((x) => blob(x.name, x.xlsx)) : [att]
  const msg = { getId: () => '18c0ffee0001abcd', getFrom: () => opts.from ?? 'Sender <Stock-Sender@example.com>', getSubject: () => opts.subject ?? 'LG261121庫存表', getDate: () => new Date('2026-11-21T12:30:00Z'), getAttachments: () => atts }
  const ctx: any = {
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k: string) => props.get(k) ?? null, setProperty: (k: string, v: string) => void props.set(k, v) }) },
    DriveApp: opts.drive ? {
      getFoldersByName: (n: string) => { let used = n !== 'LG庫存表補匯入'; return { hasNext: () => !used, next: () => { used = true; const fs = opts.drive!.map((d) => ({ getId: () => d.id, getName: () => d.name, isTrashed: () => false, getDateCreated: () => new Date(d.date), getBlob: () => { read.push('drive:' + d.id); return blob(d.name, d.xlsx ?? makeXlsx([MAIN, ORDERS])) } })); let i = 0; return { getFiles: () => ({ hasNext: () => i < fs.length, next: () => fs[i++] }) } } } },
    } : undefined,
    GmailApp: { search: () => opts.noMail ? [] : [{ getMessages: () => [...(opts.extra ?? []).map((x) => ({ ...msg, getId: () => x.id, getSubject: () => x.subject, getDate: () => new Date(x.date), getAttachments: () => { read.push('attachment:' + x.id); return [att] } })), msg] }] },
    Utilities: {
      // 和真正的 Apps Script 一樣：只接受 application/zip
      unzip: (b: { bytes: Uint8Array; type?: string }) => {
        if (b.type !== 'application/zip') throw new Error('以下引數無效：ContentType；應為以下類型：application/zip')
        return Object.entries(unzipSync(b.bytes)).map(([n, d]) => blob(n, d))
      },
      getUuid: () => randomUUID(),
      computeHmacSha256Signature: (m: string, k: string) => [...createHmac('sha256', k).update(m, 'utf8').digest()].map((x) => (x > 127 ? x - 256 : x)),
      Charset: { UTF_8: 'UTF-8' },
      formatDate: (d: Date) => d.toISOString().slice(0, 10),
    },
    UrlFetchApp: {
      fetch: (url: string, o: any) => {
        sent.push({ url, opts: o })
        const r = opts.fetchImpl?.(url, o) ?? { code: 200, body: '{"status":"success"}' }
        return { getResponseCode: () => r.code, getContentText: () => r.body }
      },
    },
    ScriptApp: { getProjectTriggers: () => [], deleteTrigger: () => {}, newTrigger: () => ({ timeBased: () => ({ everyHours: () => ({ create: () => {} }) }) }) },
    Logger: { log: () => {} },
  }
  vm.createContext(ctx)
  vm.runInContext(code, ctx)
  return { ctx, props, read, sent }
}

describe('StockSync.gs：解析每週庫存表', () => {
  it('只取第一個工作表的白名單欄位，數值正確', () => {
    const { ctx } = makeEnv()
    const p = ctx.stockParseXlsx_({ bytes: makeXlsx([MAIN, ORDERS, ALLOC]), setContentType(t: string) { (this as any).type = t; return this } })
    expect(p.weekDates).toEqual(['2026-11-28', '2026-12-05', '2026-12-12'])
    expect(p.items).toEqual([
      { model: '55QNED86BTA', status: '暫停', nextShip: '2026-12-05', arrivals: [0, 26, 23] },
      { model: 'WD-S2220B', status: '正常', nextShip: null, arrivals: [5, 0, 0] },
      { model: 'LSN22DDHST', status: '停產', nextShip: '2027-01-09', arrivals: [0, 0, 2] },
    ])
  })

  it('系統產生的 Excel 格式（命名空間前綴、沒有儲存格座標、標題有空白）也能解析', () => {
    const { ctx } = makeEnv()
    const spaced = { ...MAIN, rows: [MAIN.rows[0], [' 型號 ', '狀 態', ...MAIN.rows[1].slice(2)], ...MAIN.rows.slice(2, 4)] }
    const dense = { ...spaced, rows: spaced.rows.map((r) => r.map((v) => (v === null ? '' : v))) } // 沒有座標時不能跳格：空格以空字串補上
    for (const style of [{ prefix: true }, { noRef: true }, { prefix: true, noRef: true }]) {
      const z = makeXlsx([style.noRef ? dense : spaced, ORDERS], style)
      const p = ctx.stockParseXlsx_({ bytes: z, setContentType(t: string) { (this as any).type = t; return this } })
      expect(p.weekDates).toEqual(['2026-11-28', '2026-12-05', '2026-12-12'])
      expect(p.items[0]).toEqual({ model: '55QNED86BTA', status: '暫停', nextShip: '2026-12-05', arrivals: [0, 26, 23] })
    }
  })

  it('週次標題有文字日期（12/26）或年份打錯（跨年寫成 2026/1/6）→ 自動補正，不漏週', () => {
    const { ctx } = makeEnv()
    const sheet = {
      name: 'LG1212庫存表',
      merges: ['C1:G1'],
      rows: [
        [null, null, '預計到店日(預計集雅社分配量)', null, null, null, null, '好市多'],
        ['型號', '狀態', serial('2026-12-19'), '12/26', serial('2026-01-06'), serial('2026-01-09'), '1/16', '好市多'],
        ['55QNED86BTA', '暫停', '0 ', '25 ', '18 ', '0 ', '6 ', 999],
      ],
    }
    const p = ctx.stockParseXlsx_({ bytes: makeXlsx([sheet, ORDERS]), setContentType(t: string) { (this as any).type = t; return this } })
    expect(p.weekDates).toEqual(['2026-12-19', '2026-12-26', '2027-01-06', '2027-01-09', '2027-01-16'])
    expect(p.items[0]).toMatchObject({ model: '55QNED86BTA', arrivals: [0, 25, 18, 0, 6] })
  })

  it('找不到標題時，錯誤訊息列出工作表名稱與前幾列（只記在 Apps Script，不送出）', () => {
    const { ctx, sent } = makeEnv({ xlsx: makeXlsx([{ name: '其他表', rows: [['Model', 'Qty'], ['A1', 1]] }, ORDERS]) })
    const r = ctx.stockSyncNow()
    expect(sent.length).toBe(0)
    expect(r.results[0].error).toContain('其他表')
    expect(r.results[0].error).toContain('Model|Qty')
  })

  it('其他工作表（收貨人、地址、其他通路）完全不讀取，送出的內容也沒有', () => {
    const { ctx, read, sent } = makeEnv()
    const r = ctx.stockSyncNow()
    expect(r.results[0].code).toBe(200)
    expect(read).not.toContain('xl/worksheets/sheet2.xml')
    expect(read).not.toContain('xl/worksheets/sheet3.xml')
    const body = sent[0].opts.payload as string
    for (const s of PII) expect(body).not.toContain(s)
    expect(body).not.toMatch(/999|888|777|666/) // 其他通路欄位的數字
    const payload = JSON.parse(body)
    expect(Object.keys(payload).sort()).toEqual(['items', 'message_id', 'received_at', 'report_date', 'week_dates'])
    expect(payload.report_date).toBe('2026-11-21')
    for (const it of payload.items) expect(Object.keys(it).sort()).toEqual(['arrivals', 'model', 'next_ship', 'status'])
  })

  it('簽章能通過 Edge Function 驗證；同一封信成功後不再重送', async () => {
    let captured: any
    const { ctx, sent } = makeEnv({ fetchImpl: (url, o) => { captured = o; return { code: 200, body: '{"status":"success"}' } } })
    ctx.stockSyncNow()
    expect(sent[0].url).toBe('https://x.supabase.co/functions/v1/stock-sync')
    const calls: string[] = []
    const fakeFetch = (async (u: string) => { calls.push(String(u)); return new Response('{"status":"success","items":3}', { status: 200 }) }) as typeof fetch
    const req = new Request('https://x/stock-sync', { method: 'POST', headers: captured.headers, body: captured.payload })
    const res = await handle(req, { PRODUCT_SYNC_SECRET: SECRET, SUPABASE_URL: 'https://db', SUPABASE_SERVICE_ROLE_KEY: 'sk' }, fakeFetch, Number(captured.headers['X-Sync-Timestamp']))
    expect(res.status).toBe(200)
    expect(calls).toEqual(['https://db/rest/v1/rpc/stock_apply_snapshot'])
    ctx.stockSyncNow()
    expect(sent.length).toBe(1)
  })

  it('沒設定寄件者 → 不搜尋任何信件', () => {
    const { ctx, props, sent } = makeEnv()
    props.delete('STOCK_SYNC_SENDER')
    expect(ctx.stockSyncNow().results[0].error).toContain('STOCK_SYNC_SENDER')
    expect(sent.length).toBe(0)
  })

  it('只採用最近一封庫存表；較舊的信不解析、不送出，之後也不再處理', () => {
    const extra = [{ id: 'older000001', subject: 'LG261107庫存表', date: '2026-11-07T12:30:00Z' }, { id: 'older000002', subject: 'LG261114庫存表', date: '2026-11-14T12:30:00Z' }]
    const { ctx, sent, read, props } = makeEnv({ extra })
    const r = ctx.stockSyncNow()
    expect(r.found).toBe(3)
    expect(r.latest).toBe('LG261121庫存表')
    expect(sent.length).toBe(1)
    expect(JSON.parse(sent[0].opts.payload).report_date).toBe('2026-11-21')
    expect(read.filter((x) => x.startsWith('attachment:'))).toEqual([])
    expect(JSON.parse(props.get('STOCK_SYNC_DONE_IDS')!).sort()).toEqual(['18c0ffee0001abcd', 'older000001', 'older000002'])
    ctx.stockSyncNow()
    expect(sent.length).toBe(1)
  })

  it('信沒寄到：雲端資料夾裡比較新的庫存表會被採用，報表日期取自檔名', () => {
    const { ctx, sent, read, props } = makeEnv({ drive: [{ id: 'FileA_12345', name: 'LG261128庫存表.xlsx', date: '2026-12-01T03:00:00Z' }, { id: 'FileB_12345', name: 'notes.txt', date: '2026-12-02T03:00:00Z' }] })
    const r = ctx.stockSyncNow()
    expect(r.found).toBe(2) // 信 1 封 + 資料夾 1 個 xlsx（txt 略過）
    expect(r.latest).toBe('雲端硬碟：LG261128庫存表.xlsx')
    expect(sent.length).toBe(1)
    const p = JSON.parse(sent[0].opts.payload)
    expect(p.report_date).toBe('2026-11-28')
    expect(p.message_id).toBe('d_FileA_12345')
    expect(read).toContain('drive:FileA_12345')
    expect(JSON.parse(props.get('STOCK_SYNC_DONE_IDS')!).sort()).toEqual(['18c0ffee0001abcd', 'd_FileA_12345'])
    ctx.stockSyncNow()
    expect(sent.length).toBe(1)
  })

  it('雲端資料夾的檔案比信件舊 → 用信件，舊檔不解析', () => {
    const { ctx, sent, read } = makeEnv({ drive: [{ id: 'FileOld_123', name: 'LG261114庫存表.xlsx', date: '2026-11-15T03:00:00Z' }] })
    ctx.stockSyncNow()
    expect(sent.length).toBe(1)
    expect(JSON.parse(sent[0].opts.payload).report_date).toBe('2026-11-21')
    expect(read).not.toContain('drive:FileOld_123')
  })

  it('完全沒有信，只有雲端資料夾也能匯入', () => {
    const { ctx, sent } = makeEnv({ noMail: true, drive: [{ id: 'FileOnly_12', name: 'LG261212.xlsx', date: '2026-12-13T03:00:00Z' }] })
    expect(ctx.stockSyncNow().results[0].code).toBe(200)
    expect(JSON.parse(sent[0].opts.payload).report_date).toBe('2026-12-12')
  })

  it('信裡有好幾個 Excel（例如商品資料表）：找出真正的庫存表', () => {
    const product = makeXlsx([{ name: 'GN-HL46MPSB', rows: [['商品資料表'], ['', '', 'GN-HL46MPSB']] }])
    const pdf = { name: '說明.pdf', xlsx: new Uint8Array([1]) }
    for (const order of [
      [{ name: 'GN-HL46MPSB.xlsx', xlsx: product }, pdf, { name: 'LG261121庫存表.xlsx', xlsx: makeXlsx([MAIN, ORDERS]) }],
      [{ name: 'GN-HL46MPSB.xlsx', xlsx: product }, { name: 'data.xlsx', xlsx: makeXlsx([MAIN, ORDERS]) }], // 檔名認不出來：逐一嘗試
    ]) {
      const { ctx, sent } = makeEnv({ attachments: order })
      expect(ctx.stockSyncNow().results[0].code).toBe(200)
      expect(JSON.parse(sent[0].opts.payload).items[0].model).toBe('55QNED86BTA')
    }
    const { ctx, sent } = makeEnv({ attachments: [{ name: 'GN-HL46MPSB.xlsx', xlsx: product }] })
    expect(ctx.stockSyncNow().results[0].error).toContain('附件中沒有庫存表')
    expect(sent.length).toBe(0)
  })

  it('不是指定寄件者的信不處理', () => {
    const { ctx, sent } = makeEnv({ from: 'someone@example.com' })
    expect(ctx.stockSyncNow().found).toBe(0)
    expect(sent.length).toBe(0)
  })

  it('格式改變（找不到預計到店日）→ 不送出任何資料', () => {
    const bad = { ...MAIN, merges: [], rows: [[null], ...MAIN.rows.slice(1)] }
    const { ctx, sent, props } = makeEnv({ xlsx: makeXlsx([bad, ORDERS]) })
    const r = ctx.stockSyncNow()
    expect(sent.length).toBe(0)
    expect(r.results[0].error).toContain('預計到店日')
    expect(JSON.parse(props.get('STOCK_SYNC_DONE_IDS')!)).toEqual([]) // 下次仍會重試
  })
})

describe('stock-sync Edge Function', () => {
  const ok = { report_date: '2026-11-21', message_id: 'abcdef123456', received_at: '2026-11-21T12:30:00.000Z', week_dates: ['2026-11-28'], items: [{ model: 'WD-S2220B', status: '正常', next_ship: null, arrivals: [5] }] }
  const env = { PRODUCT_SYNC_SECRET: SECRET, SUPABASE_URL: 'https://db', SUPABASE_SERVICE_ROLE_KEY: 'sk' }
  const okFetch = (async () => new Response('{"status":"success"}', { status: 200 })) as unknown as typeof fetch
  async function signed(body: string, opts: { prefix?: string; ts?: number; secret?: string } = {}) {
    const ts = String(opts.ts ?? Date.now()); const rid = randomUUID().replace(/-/g, '')
    const sig = createHmac('sha256', opts.secret ?? SECRET).update(`${opts.prefix ?? 'stock.'}${ts}.${rid}.${body}`).digest('hex')
    return new Request('https://x/stock-sync', { method: 'POST', headers: { 'x-sync-timestamp': ts, 'x-sync-request-id': rid, 'x-sync-signature': sig }, body })
  }
  it('沒有簽章、簽章錯誤、過期、或用產品同步的簽章格式 → 401', async () => {
    const body = JSON.stringify(ok)
    expect((await handle(new Request('https://x', { method: 'POST', body }), env, okFetch)).status).toBe(401)
    expect((await handle(await signed(body, { secret: 'wrong-secret-0123456789abcdef0123456789' }), env, okFetch)).status).toBe(401)
    expect((await handle(await signed(body, { ts: Date.now() - 10 * 60 * 1000 }), env, okFetch)).status).toBe(401)
    expect((await handle(await signed(body, { prefix: '' }), env, okFetch)).status).toBe(401)
    expect((await handle(await signed(body), env, okFetch)).status).toBe(200)
  })
  it('出現白名單以外的欄位（例如收貨人、地址）→ 整批拒絕', async () => {
    for (const bad of [
      { ...ok, receiver: '王小明' },
      { ...ok, items: [{ ...ok.items[0], address: '新北市' }] },
      { ...ok, items: [{ ...ok.items[0], arrivals: [5, 6] }] },
      { ...ok, items: [{ ...ok.items[0], arrivals: [-1] }] },
      { ...ok, items: [{ ...ok.items[0], model: '<script>' }] },
      { ...ok, items: [ok.items[0], ok.items[0]] },
    ]) {
      const res = await handle(await signed(JSON.stringify(bad)), env, okFetch)
      expect(res.status).toBe(400)
    }
    expect(() => validatePayload(ok)).not.toThrow()
  })
})

// ---- 資料庫（需要本機 PostgreSQL）-----------------------------------------
const url = process.env.CATALOG_TEST_PG
const d = url ? describe : describe.skip
d('stock 資料表：權限與匯入', () => {
  it('只有白名單帳號能讀；一般帳號、匿名讀不到也不能寫；同一封信不重複匯入', async () => {
    const c = new pg.Client({ connectionString: url })
    await c.connect()
    try {
      await c.query('delete from public.stock_snapshots') // 本機測試資料庫：清掉上次測試留下的庫存表
      const reader = randomUUID(), other = randomUUID()
      await c.query('insert into auth.users (id, email) values ($1, $2), ($3, $4)', [reader, `r-${reader}@t`, other, `o-${other}@t`])
      await c.query('insert into public.stock_readers (user_id) values ($1)', [reader])
      const mid = 'msg' + randomUUID().replace(/-/g, '')
      const p = { ...validatePayload({ report_date: '2026-11-21', message_id: mid, received_at: null, week_dates: ['2026-11-28', '2026-12-05'], items: [{ model: 'TEST-' + mid.slice(0, 8), status: '正常', next_ship: '2026-12-05', arrivals: [3, 4] }] }), request_id: 'rid-' + mid }
      await c.query('set role service_role')
      expect((await c.query('select public.stock_apply_snapshot($1::jsonb) r', [JSON.stringify(p)])).rows[0].r.status).toBe('success')
      expect((await c.query('select public.stock_apply_snapshot($1::jsonb) r', [JSON.stringify({ ...p, request_id: p.request_id + 'x' })])).rows[0].r.status).toBe('duplicate')
      // 只保留最近一份：較舊的不匯入；較新的匯入後刪除舊的
      const older = { ...p, message_id: mid + 'old', request_id: p.request_id + 'old', report_date: '2026-11-14' }
      expect((await c.query('select public.stock_apply_snapshot($1::jsonb) r', [JSON.stringify(older)])).rows[0].r.status).toBe('older')
      const newer = { ...p, message_id: mid + 'new', request_id: p.request_id + 'new', report_date: '2026-11-28' }
      expect((await c.query('select public.stock_apply_snapshot($1::jsonb) r', [JSON.stringify(newer)])).rows[0].r.status).toBe('success')
      await c.query('reset role')
      expect((await c.query('select report_date::text d from public.stock_snapshots')).rows).toEqual([{ d: '2026-11-28' }])
      expect((await c.query('select count(*)::int n from public.stock_items')).rows[0].n).toBe(1)
      await c.query('reset role')
      const as = async (uid: string | null, sql: string, args: unknown[] = []) => {
        await c.query('begin')
        try {
          await c.query(`set local role ${uid ? 'authenticated' : 'anon'}`)
          await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid ?? ''])
          return (await c.query(sql, args)).rows
        } finally { await c.query('rollback') }
      }
      const items = `select model_code, arrivals from public.stock_items where model_code = $1`
      expect(await as(reader, items, [p.items[0].model])).toEqual([{ model_code: p.items[0].model, arrivals: [3, 4] }])
      expect(await as(other, items, [p.items[0].model])).toEqual([])
      await expect(as(null, items, [p.items[0].model])).rejects.toThrow(/permission denied/)
      expect(await as(other, 'select * from public.stock_snapshots where message_id = $1', [mid])).toEqual([])
      await expect(as(reader, `insert into public.stock_items (snapshot_id, model_code, arrivals) select id, 'X', '{1}' from public.stock_snapshots limit 1`)).rejects.toThrow(/permission denied/)
      await expect(as(reader, `update public.stock_items set arrivals = '{0,0}'`)).rejects.toThrow(/permission denied/)
      await expect(as(other, `insert into public.stock_readers (user_id) values ($1)`, [other])).rejects.toThrow(/permission denied/)
      await expect(as(reader, `select public.stock_apply_snapshot('{}'::jsonb)`)).rejects.toThrow(/permission denied/)
      expect(await as(other, 'select public.is_stock_reader() r')).toEqual([{ r: false }])
      expect(await as(reader, 'select public.is_stock_reader() r')).toEqual([{ r: true }])
    } finally {
      await c.query('reset role').catch(() => {})
      await c.end()
    }
  })

  it('匯入新庫存表時記下上週狀態（本週變停產）；同一天重送沿用', async () => {
    const c = new pg.Client({ connectionString: url })
    await c.connect()
    try {
      await c.query('delete from public.stock_snapshots')
      const it = (model: string, status: string) => ({ model, status, next_ship: null, arrivals: [0, 0] })
      const snap = (date: string, tag: string, items: unknown[]) => ({ report_date: date, message_id: 'm' + tag, request_id: 'r' + tag + randomUUID(), received_at: null, week_dates: ['2026-12-19', '2026-12-26'], items })
      await c.query('set role service_role')
      const apply = async (s: unknown) => (await c.query('select public.stock_apply_snapshot($1::jsonb) r', [JSON.stringify(s)])).rows[0].r.status
      expect(await apply(snap('2026-12-05', 'a' + randomUUID(), [it('EOL-A', '暫停'), it('EOL-B', '停產'), it('EOL-C', '正常')]))).toBe('success')
      const week2 = [it('EOL-A', '停產'), it('EOL-B', '停產'), it('EOL-C', '暫停'), it('EOL-NEW', '停產')]
      expect(await apply(snap('2026-12-12', 'b' + randomUUID(), week2))).toBe('success')
      await c.query('reset role')
      const rows = async () => (await c.query('select model_code m, status s, prev_status p from public.stock_items order by 1')).rows
      const expected = [
        { m: 'EOL-A', s: '停產', p: '暫停' }, // 本週變停產
        { m: 'EOL-B', s: '停產', p: '停產' },
        { m: 'EOL-C', s: '暫停', p: '正常' },
        { m: 'EOL-NEW', s: '停產', p: null }, // 上週沒有這個型號：不算「變停產」
      ]
      expect(await rows()).toEqual(expected)
      expect((await c.query('select prev_report_date::text d from public.stock_snapshots')).rows).toEqual([{ d: '2026-12-05' }])
      // 同一天的庫存表重送（不同信件）：上週狀態不能遺失
      await c.query('set role service_role')
      expect(await apply(snap('2026-12-12', 'c' + randomUUID(), week2))).toBe('success')
      await c.query('reset role')
      expect(await rows()).toEqual(expected)
      expect((await c.query('select prev_report_date::text d from public.stock_snapshots')).rows).toEqual([{ d: '2026-12-05' }])
    } finally {
      await c.query('reset role').catch(() => {})
      await c.end()
    }
  })
})
