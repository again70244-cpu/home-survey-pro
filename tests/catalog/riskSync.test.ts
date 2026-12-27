/**
 * 型號到貨風險判斷
 * - RiskSync.gs：讀主表與 4 張隱藏工作表；只取白名單欄位，個資（收貨人、地址、備註電話）絕不送出
 * - risk-sync Edge Function：簽章、逐層白名單
 * - 資料庫（本機 PostgreSQL 存在時）：交期歷程、出貨後刪單、權限
 * - 計算：6 個紅黃綠燈、修正後預估、白話說明；型號完全相等比對
 * 測試用 Excel 由程式產生（不放真實資料）
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { createHmac, randomUUID } from 'node:crypto'
import vm from 'node:vm'
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate'
import pg from 'pg'
import { handle, validatePayload } from '../../supabase/functions/risk-sync/handler.ts'
import { cancelledList, computeAll, computeModel, delayList, delayedOrders, approxQty, type RiskInput, type RiskModelData, type RiskSnapshot, type ShipFile } from '../../src/stock/riskCalc.ts'
import { parseShipFile, fileDate } from '../../src/stock/shipFile.ts'
import { openBook, toCsv, writeXlsx } from '../../src/lib/xlsx.ts'
import { delayRows } from '../../src/stock/riskExport.ts'

const SECRET = 'risk-secret-0123456789abcdef0123456789abcdef'
const code = readFileSync(new URL('../../integrations/google-apps-script/RiskSync.gs', import.meta.url), 'utf8')

// ---- 產生測試用 .xlsx ----------------------------------------------------
type V = string | number | null
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const colName = (i: number) => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26) } return s }
function makeXlsx(sheets: { name: string; rows: V[][]; merges?: string[]; hidden?: boolean }[]) {
  const shared: string[] = []
  const si = (s: string) => { let i = shared.indexOf(s); if (i < 0) { shared.push(s); i = shared.length - 1 } return i }
  const files: Record<string, Uint8Array> = {}
  sheets.forEach((sh, n) => {
    const rows = sh.rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
      const ref = `${colName(ci)}${ri + 1}`
      if (v === null || v === '') return `<c r="${ref}"/>`
      return typeof v === 'number' ? `<c r="${ref}"><v>${v}</v></c>` : `<c r="${ref}" t="s"><v>${si(v)}</v></c>`
    }).join('')}</row>`).join('')
    const merges = sh.merges?.length ? `<mergeCells count="${sh.merges.length}">${sh.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : ''
    files[`xl/worksheets/sheet${n + 1}.xml`] = strToU8(`<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData>${merges}</worksheet>`)
  })
  files['xl/workbook.xml'] = strToU8(`<?xml version="1.0"?><workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr/><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}"${s.hidden ? ' state="hidden"' : ''} r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`)
  files['xl/_rels/workbook.xml.rels'] = strToU8(`<?xml version="1.0"?><Relationships>${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`)
  files['xl/sharedStrings.xml'] = strToU8(`<?xml version="1.0"?><sst>${shared.map((s) => `<si><t>${esc(s)}</t></si>`).join('')}</sst>`)
  return zipSync(files)
}
const serial = (iso: string) => Math.round((Date.parse(iso + 'T00:00:00Z') - Date.UTC(1899, 11, 30)) / 86400000)

const PII = ['王小明(百貨 秀翔)', '新北市板橋區測試路1號', '0912345678', 'PM021-DB_SECRETREF', '集雅社-測試門市']
const HB = 'WT-SD250HB', HW = 'WT-SD250HW'

/** 一期 LG 庫存表：主表＋訂單狀況＋寄庫倉＋4 張隱藏工作表 */
function lgBook(o: {
  name: string; weeks: V[]; hb: { status?: string; dept: V; next: V; ordered: V; alloc: V[] }; hw?: { alloc: V[]; stock: V }
  inv: { hb: [number, number, number]; hw: [number, number, number] } // [avail, sea, w1]
  res: [string, string, number][]; orders: V[][]; jys?: boolean
}) {
  const main = {
    name: o.name,
    merges: ['M1:Q1'],
    rows: [
      [null, null, null, null, null, null, null, null, null, null, null, null, '預計到店日(預計集雅社分配量)', null, null, null, null, 'ONE TIME OBS'],
      ['型號', '狀態', '庫存', '百貨', '備註', '庫存倉貨源', '新下單預計可出貨日', '待出貨', '已有訂單', '本月比例', '次月比例', '本週寄庫', ...o.weeks, 'CY倉'],
      [HW, '暫停', o.hw?.stock ?? '145 ', '6 ', null, null, serial('2027-01-06'), '-2', '5', 0.3846, 0.3804, '25 ', ...(o.hw?.alloc ?? ['11 ', '0 ', '0 ', '0 ', '0 ']), '5 '],
      [HB, o.hb.status ?? '暫停', '0 ', o.hb.dept, null, null, o.hb.next, '7', o.hb.ordered, 0.5848, 0.4011, '0 ', ...o.hb.alloc, '0 '],
      ['WT-SD250HBX', '正常', '9 ', '9 ', null, null, null, '0', '0', null, null, '0 ', '1 ', '1 ', '1 ', '1 ', '1 ', '0 '],
    ],
  }
  const orderHead = ['Sold-to Name', 'Ship-to Name', 'Model(Prefix)', 'Sales Document No', 'Item', 'Sub Status', 'Block Flag', 'Order Qty', 'Order Date', 'Request Delivery Date', 'Customer Reference', 'Invoice No', 'Invoice Date', 'Receiver Name', 'Receiver Address1', 'Picking Remark', 'Shipping Remark', 'Delivery Document Number', 'Request Arrival Date', 'Promised Arrival Date', 'Appointment Date', '狀態']
  const inv = {
    name: '庫存表', hidden: true,
    rows: [
      ['Plant', 'Storage Location', 'S.Loc Desc.', 'Grade', 'Model', 'Avail. Qty', 'SO/SA Mapping', 'CY Stock', 'Sea Stock', 'Sea Stock W1', 'Sea Stock W2', 'Sea Stock W3', 'Sea Stock W4', 'Sea Stock W5', 'Sea Stock No ETA', 'SO/SA Receiving', 'PO Ordered'],
      ['總計', null, null, null, null, 99999, 0, 999, 99999, 99999, 0, 0, 0, 0, 0, 0, 99999],
      ['CZK', '5000', 'GoodSet', 'GOOD', HB, o.inv.hb[0], 0, 0, o.inv.hb[1], o.inv.hb[2], 0, 0, 0, 0, 0, 0, 7],
      ['CZK', '5000', 'GoodSet', 'GOOD', HW, o.inv.hw[0] - 5, 0, 0, o.inv.hw[1], o.inv.hw[2], 0, 0, 0, 0, 0, 0, 37],
      ['CZA', '6000', 'Other', 'GOOD', HW, 5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // 同型號不同 Plant → 加總
    ],
  }
  const plan = {
    name: '供貨計劃表', hidden: true,
    rows: [['供貨計劃'], [null], ['Division', 'Model', 'Current O/H', 'CY Stock', 'Sea Stocks', 'PO Qty', 'W/H/in', null, null], ['WM', HB, 218, 999, 0, 217, 0, 310, 217]],
  }
  const alloc = {
    name: '分配量', hidden: true,
    rows: [['Sold-to', 'Sold-to Name', 'Plant', 'Model', 'Available Qty', 'Reserved Qty'], ...o.res.map(([ch, m, q]) => ['TW1', ch, 'CZK', m, 0, q])],
  }
  const jys = {
    name: '集雅社庫存', hidden: true,
    rows: [
      ['料件料號', '商品品名', 3, 4, 5, '規格', '總庫存', '備貨', '陳列', '採購在途', '受訂', '扣先報', '總庫存', '備貨', '逾期\n受訂量\n(排除備置)', '本月未逾期受訂量', '一月受訂量'],
      ['GW1', HB, 'WM', 'TW', HB, 'MINI', '1', 1, 0, 75, '233', '236', '14,929 ', '14,929 ', 95, 53, 22],
      ['GW2', HB + '-DEMO', 'WM', 'TW', HB, '陳列', '36', 0, 36, 0, '0', '0', '537,444 ', '0 ', 0, 0, 0], // -DEMO 以 E 欄型號加總
      ['GW3', HW, 'WM', 'TW', HW, 'MINI', '90', 49, 41, 0, '82', '87', '1 ', '1 ', 14, 27, 19],
    ],
  }
  const sheets = [main, { name: '訂單狀況', rows: [orderHead, ...o.orders] }, { name: '寄庫倉', rows: [orderHead, ['集雅社', PII[4], HB, '1', '1', 'INVO', 'N', 1, null, null, PII[3], 'GS1', null, PII[0], PII[1], PII[2], PII[2]]] }, plan, inv, alloc]
  if (o.jys !== false) sheets.push(jys)
  return makeXlsx(sheets)
}
/** 訂單狀況一列：收貨人、地址、備註（電話）一定帶上，確認不會被送出 */
const ord = (ch: string, model: string, doc: string, item: string, sub: string, qty: number, st: string, pa: string | null, inv: string | null = null, ap: string | null = null): V[] =>
  [ch, PII[4], model, doc, item, sub, 'N', qty, serial('2026-10-07'), serial('2026-10-07'), PII[3], inv ? 'GS9' : '', inv ? serial(inv) : '', PII[0], PII[1], PII[2], PII[2], '8018', serial('2026-10-07'), pa ? serial(pa) : '', ap ? serial(ap) : '', st]

const BOOK_1128 = () => lgBook({
  name: 'LG1128庫存表',
  weeks: [serial('2026-12-05'), serial('2026-12-12'), serial('2026-12-19'), serial('2026-12-26'), serial('2027-01-02')],
  hb: { dept: '40 ', next: serial('2026-12-12'), ordered: '132', alloc: ['233 ', '148 ', '0 ', '0 ', '0 '] },
  inv: { hb: [0, 288, 288], hw: [100, 210, 210] },
  res: [['ETC', HB, 95], ['百貨', HB, 40]],
  orders: [
    ord('集雅社', HB, '1128769968', '80', 'Back Only', 26, '已有訂單', '2026-12-15'),
    ord('集雅社', HB, '1130182612', '100', 'Back Only', 134, '已有訂單', '2026-12-15'),
  ],
})
const BOOK_1212 = () => lgBook({
  name: 'LG1212庫存表',
  weeks: ['12月可再供貨', serial('2026-12-19'), '12/26', serial('2026-01-06'), serial('2026-01-09')].slice(1).concat(['1/16']),
  hb: { dept: '134 ', next: serial('2027-01-06'), ordered: '140', alloc: ['102 ', '0 ', '0 ', '0 ', '0 '] },
  inv: { hb: [0, 210, 210], hw: [145, 0, 0] },
  res: [['ONE TIME OBS', HB, 143], ['百貨', HB, 134], ['全國', HB, 29], ['台中營銷處', HB, 24], ['高屏營銷處', HB, 3], ['台北營銷處', HB, 2], ['嘉南營銷處', HB, 1], ['ONLINE', HB, 1], ['燦坤', HB, 1], ['百貨', HW, 6]],
  orders: [
    ord('集雅社', HB, '1128769968', '80', 'Back Only', 26, '已有訂單', '2026-12-18'),
    ord('集雅社', HB, '1130182612', '100', 'Back Only', 60, '已有訂單', '2026-12-18'),
    ord('集雅社', HB, '1129144772', '10', 'Ready to DO', 2, '待出貨', '2026-12-04', null, '2026-12-04'),
    ord('集雅社', HB, '6000965963', '10', 'Ready to DO', -2, '待出貨', null), // 拒收：負數抵銷
    ord('集雅社', HB, '1128762183', '20', 'INVO', 74, '已到貨', '2026-12-04', '2026-12-04'),
    ord('集雅社', HB, '1131552286', '20', 'INVO', 1, '已到貨', '2026-12-10', '2026-12-10'),
    ord('集雅社', HB, '1120000001', '10', 'INVO', 9, '已到貨', '2026-11-20', '2026-11-20'), // 區間外
    ord('秀翔', HB, '1130129625', '10', 'Back Only', 10, '已有訂單', '2026-12-15'),
    ord('集雅社', HW, '1130000001', '10', 'Back Only', 2, '已有訂單', '2026-12-16'),
  ],
})

// ---- 模擬 Apps Script 環境 ----------------------------------------------
function makeEnv(mails: { id: string; subject: string; date: string; xlsx: Uint8Array; name?: string }[], fetchImpl?: (url: string, o: any) => { code: number; body: string }, driveFiles: { id: string; name: string; date: string; xlsx: Uint8Array }[] = []) {
  const props = new Map<string, string>([['PRODUCT_SYNC_URL', 'https://x.supabase.co/functions/v1/product-sync'], ['PRODUCT_SYNC_SECRET', SECRET], ['STOCK_SYNC_SENDER', 'stock-sender@example.com']])
  const sent: { url: string; opts: any }[] = []
  const blob = (name: string, data: Uint8Array) => ({ getName: () => name, getDataAsString: () => strFromU8(data), copyBlob() { return this }, setContentType(t: string) { (this as any).type = t; return this }, bytes: data, type: 'x' as string })
  const iter = <T,>(xs: T[]) => { let i = 0; return { hasNext: () => i < xs.length, next: () => xs[i++] } }
  const msgs = mails.map((m) => ({ getId: () => m.id, getFrom: () => 'S <stock-sender@example.com>', getSubject: () => m.subject, getDate: () => new Date(m.date), getAttachments: () => [blob(m.name ?? m.subject + '.xlsx', m.xlsx)] }))
  const ctx: any = {
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k: string) => props.get(k) ?? null, setProperty: (k: string, v: string) => void props.set(k, v) }) },
    GmailApp: { search: () => [{ getMessages: () => msgs }] },
    DriveApp: {
      getFoldersByName: (n: string) => {
        const list = n === 'LG庫存表補匯入' && driveFiles.length ? [{ getFiles: () => iter(driveFiles.map((f) => ({ getId: () => f.id, getName: () => f.name, isTrashed: () => false, getDateCreated: () => new Date(f.date), getBlob: () => blob(f.name, f.xlsx) }))) }] : []
        return iter(list)
      },
      createFolder: () => {},
    },
    Utilities: {
      unzip: (b: { bytes: Uint8Array; type?: string }) => {
        if (b.type !== 'application/zip') throw new Error('ContentType 應為 application/zip')
        return Object.entries(unzipSync(b.bytes)).map(([n, d]) => blob(n, d))
      },
      getUuid: () => randomUUID(),
      computeHmacSha256Signature: (m: string, k: string) => [...createHmac('sha256', k).update(m, 'utf8').digest()].map((x) => (x > 127 ? x - 256 : x)),
      Charset: { UTF_8: 'UTF-8' },
      formatDate: (d: Date) => d.toISOString().slice(0, 10),
    },
    UrlFetchApp: { fetch: (url: string, o: any) => { sent.push({ url, opts: o }); const r = fetchImpl?.(url, o) ?? { code: 200, body: '{"status":"success"}' }; return { getResponseCode: () => r.code, getContentText: () => r.body } } },
    ScriptApp: { getProjectTriggers: () => [], deleteTrigger: () => {}, newTrigger: () => ({ timeBased: () => ({ everyHours: () => ({ create: () => {} }) }) }) },
    Logger: { log: () => {} },
  }
  vm.createContext(ctx)
  vm.runInContext(code, ctx)
  return { ctx, props, sent }
}
const parse = (ctx: any, xlsx: Uint8Array, subject: string, date: string) => {
  const b = { bytes: xlsx, getName: () => subject + '.xlsx', setContentType(t: string) { (this as any).type = t; return this } }
  return JSON.parse(JSON.stringify(ctx.riskBuildPayload_(ctx.riskParseXlsx_(b), subject, subject + '.xlsx', new Date(date + 'T08:00:00Z'), 'msg' + date.replace(/-/g, ''))))
}
const byModel = (p: any, m: string) => p.models.find((x: any) => x.model === m)

describe('RiskSync.gs：解析 LG 庫存表（含隱藏工作表）', () => {
  it('主表、庫存表、供貨計劃表、分配量、集雅社庫存、訂單狀況都讀到，數字正確', () => {
    const { ctx } = makeEnv([])
    const p = parse(ctx, BOOK_1212(), 'LG261212庫存表', '2026-12-12')
    expect(p.report_date).toBe('2026-12-12')
    expect(p.sheet_date).toBe('2026-12-12')
    // 週次：日期、文字（12/26）、年份打錯（寫成 2026/1/6）都補正
    expect(p.week_dates).toEqual(['2026-12-19', '2026-12-26', '2027-01-06', '2027-01-09', '2027-01-16'])
    const hb = byModel(p, HB)
    expect(hb.m).toMatchObject({ status: '暫停', stock: 0, dept: 134, next_ship: '2027-01-06', ordered: 140, alloc: [102, 0, 0, 0, 0] })
    // 庫存表：總計列略過；港口、海運以這張為準（不用供貨計劃表的 CY Stock 999）
    expect(hb.inv).toEqual({ avail: 0, cy: 0, sea: 210, w: [210, 0, 0, 0, 0], noeta: 0, po: 7 })
    expect(hb.plan).toMatchObject({ oh: 218, cy: 999, w: [310, 217] })
    expect(Object.values(hb.res as Record<string, number>).reduce((a, b) => a + b, 0)).toBe(338)
    // 集雅社庫存：同名欄位只取第一個（後面是金額）；-DEMO 列以 E 欄加總
    expect(hb.jys).toMatchObject({ total: 37, stock: 1, display: 36, transit: 75, overdue: 95, months: [['本月未逾期受訂量', 53], ['一月受訂量', 22]] })
    // 訂單：已有訂單＝缺貨；待出貨另計（負數抵銷）；INVO 只記發票日合計
    expect(hb.ch['集雅社']).toEqual({ short: 86, pending: 0 })
    expect(hb.ch['秀翔']).toEqual({ short: 10, pending: 0 })
    expect(hb.invd['集雅社']).toEqual({ '2026-12-04': 74, '2026-12-10': 1, '2026-11-20': 9 })
  })

  it('型號完全相等比對：HB、HW、HBX 各自計算，不會混在一起', () => {
    const { ctx } = makeEnv([])
    const p = parse(ctx, BOOK_1212(), 'LG261212庫存表', '2026-12-12')
    const hw = byModel(p, HW)
    expect(hw.inv.avail).toBe(145) // 兩個 Plant 加總
    expect(hw.m.stock).toBe(145)
    expect(hw.ch['集雅社']).toEqual({ short: 2, pending: 0 })
    expect(hw.jys.stock).toBe(49)
    expect(byModel(p, 'WT-SD250HBX').m.alloc).toEqual([1, 1, 1, 1, 1])
    expect(byModel(p, HB).m.alloc).toEqual([102, 0, 0, 0, 0])
  })

  it('個資（收貨人、地址、電話、Customer Reference、Ship-to）不會出現在送出的資料；已出貨的單沒有訂單編號', () => {
    const { ctx } = makeEnv([])
    const p = parse(ctx, BOOK_1212(), 'LG261212庫存表', '2026-12-12')
    const s = JSON.stringify(p)
    for (const x of PII) expect(s).not.toContain(x)
    expect(s).not.toContain('1128762183') // INVO
    expect(p.orders.map((o: any) => o.k).sort()).toEqual(['1128769968-80', '1129144772-10', '1130000001-10', '1130129625-10', '1130182612-100'])
    for (const o of p.orders) expect(Object.keys(o).sort()).toEqual(['ap', 'ch', 'k', 'model', 'od', 'pa', 'qty', 'st', 'sub'])
    expect(() => validatePayload(p)).not.toThrow()
  })

  it('Excel 公式算出帶小數的台數 → 四捨五入；扣先報讀到金額 → 當 0；不是數字仍然拒絕', () => {
    const { ctx } = makeEnv([])
    const p = parse(ctx, BOOK_1212(), 'LG261212庫存表', '2026-12-12')
    const m = p.models.find((x: any) => x.jys)
    m.jys.deduct = 236.5; m.jys.stock = 0.9999999
    const v = validatePayload(p) as any
    const vm2 = v.models.find((x: any) => x.model === m.model)
    expect(vm2.jys.deduct).toBe(237)
    expect(vm2.jys.stock).toBe(1)
    m.jys.stock = '12'
    expect(() => validatePayload(p)).toThrow('stock 必須是整數')
    m.jys.stock = 1; m.jys.deduct = 13336400 // 舊版 Apps Script 讀到金額欄：當 0，不擋整份
    expect((validatePayload(p) as any).models.find((x: any) => x.model === m.model).jys.deduct).toBe(0)
  })

  it('快照日期：主旨／檔名 LGyymmdd 優先；只有表名時用表名；兩者不同時兩個都記', () => {
    const { ctx } = makeEnv([])
    const p = parse(ctx, BOOK_1128(), 'LG261205庫存表', '2026-12-05')
    expect(p.report_date).toBe('2026-12-05')
    expect(p.sheet_date).toBe('2026-11-28')
    const q = parse(ctx, BOOK_1128(), '每週庫存表', '2026-11-29')
    expect(q.report_date).toBe('2026-11-28')
  })

  it('找不到主表 → 報錯，不送出', () => {
    const { ctx, sent } = makeEnv([{ id: 'm1', subject: 'LG261212庫存表', date: '2026-12-12T08:00:00Z', xlsx: makeXlsx([{ name: '工作表1', rows: [['型號']] }]) }])
    const r = ctx.riskSyncRun_()
    expect(r.results[0].code).toBe(0)
    expect(r.results[0].error).toMatch(/LG 庫存表/)
    expect(sent).toHaveLength(0)
  })

  it('由舊到新依序匯入；失敗就停在那一封，下次從那封繼續；簽章用 risk. 前綴', async () => {
    let fail = true
    const env = makeEnv([
      { id: '18c0ffee0000m2', subject: 'LG261212庫存表', date: '2026-12-12T08:00:00Z', xlsx: BOOK_1212() },
      { id: '18c0ffee0000m1', subject: 'LG261128庫存表', date: '2026-11-28T08:00:00Z', xlsx: BOOK_1128() },
    ], (_u, o) => (JSON.parse(o.payload).report_date === '2026-12-12' && fail ? { code: 502, body: '{}' } : { code: 200, body: '{"status":"success"}' }))
    let r = env.ctx.riskSyncRun_()
    expect(r.results.map((x: any) => [x.report_date, x.code])).toEqual([['2026-11-28', 200], ['2026-12-12', 502]])
    fail = false
    r = env.ctx.riskSyncRun_()
    expect(r.results.map((x: any) => [x.report_date, x.code])).toEqual([['2026-12-12', 200]])
    expect(env.ctx.riskSyncRun_().results).toEqual([])
    expect(env.sent[0].url).toBe('https://x.supabase.co/functions/v1/risk-sync')
    // 簽章能通過 Edge Function 驗證
    const last = env.sent[env.sent.length - 1].opts
    const req = new Request('https://x/risk-sync', { method: 'POST', body: last.payload, headers: { 'x-sync-timestamp': last.headers['X-Sync-Timestamp'], 'x-sync-request-id': last.headers['X-Sync-Request-Id'], 'x-sync-signature': last.headers['X-Sync-Signature'] } })
    const okFetch = (async () => new Response('{"status":"success"}', { status: 200 })) as typeof fetch
    expect((await handle(req, { PRODUCT_SYNC_SECRET: SECRET, SUPABASE_URL: 'https://x', SUPABASE_SERVICE_ROLE_KEY: 'k' }, okFetch)).status).toBe(200)
  })
})

describe('risk-sync Edge Function', () => {
  const env = { PRODUCT_SYNC_SECRET: SECRET, SUPABASE_URL: 'https://x', SUPABASE_SERVICE_ROLE_KEY: 'k' }
  const okFetch = (async () => new Response('{"status":"success"}', { status: 200 })) as typeof fetch
  async function signed(body: string, opts: { prefix?: string; ts?: number; secret?: string } = {}) {
    const ts = String(opts.ts ?? Date.now()), rid = randomUUID().replace(/-/g, '')
    const sig = createHmac('sha256', opts.secret ?? SECRET).update(`${opts.prefix ?? 'risk.'}${ts}.${rid}.${body}`).digest('hex')
    return new Request('https://x/risk-sync', { method: 'POST', body, headers: { 'x-sync-timestamp': ts, 'x-sync-request-id': rid, 'x-sync-signature': sig } })
  }
  const base = () => parse(makeEnv([]).ctx, BOOK_1212(), 'LG261212庫存表', '2026-12-12')

  it('簽章錯誤、過期、或用到貨同步（stock.）的簽章 → 401', async () => {
    const body = JSON.stringify(base())
    expect((await handle(await signed(body, { secret: 'wrong-secret-0123456789abcdef0123456789' }), env, okFetch)).status).toBe(401)
    expect((await handle(await signed(body, { ts: Date.now() - 10 * 60 * 1000 }), env, okFetch)).status).toBe(401)
    expect((await handle(await signed(body, { prefix: 'stock.' }), env, okFetch)).status).toBe(401)
    expect((await handle(await signed(body), env, okFetch)).status).toBe(200)
  })

  it('任何一層出現白名單以外的欄位（收貨人、地址、備註）→ 整批拒絕', async () => {
    const cases: ((p: any) => void)[] = [
      (p) => { p.receiver = PII[0] },
      (p) => { p.models[0].address = PII[1] },
      (p) => { byModel(p, HB).m.remark = PII[2] },
      (p) => { byModel(p, HB).inv.receiver = 'x' },
      (p) => { byModel(p, HB).jys.addr = 'x' },
      (p) => { byModel(p, HB).ch['集雅社'].receiver = 'x' },
      (p) => { p.orders[0].receiver_name = PII[0] },
      (p) => { p.orders[0].ship_to = PII[4] },
      (p) => { p.orders[0].ch = PII[1] }, // 通路欄位塞地址
      (p) => { p.orders[0].ch = PII[2] }, // 塞電話
      (p) => { byModel(p, HB).res['a@b.c'] = 1 },
      (p) => { p.orders[0].sub = '0912345678' },
    ]
    for (const hack of cases) {
      const p = base()
      hack(p)
      const res = await handle(await signed(JSON.stringify(p)), env, okFetch)
      expect(res.status).toBe(400)
    }
  })
})

// ---- 計算 --------------------------------------------------------------------
const toSnap = (p: any): RiskSnapshot => ({ reportDate: p.report_date, sheetDate: p.sheet_date, weekDates: p.week_dates, models: p.models as RiskModelData[] })
function hbScenario(ships: ShipFile[] = []): RiskInput {
  const { ctx } = makeEnv([])
  const prev = toSnap(parse(ctx, BOOK_1128(), 'LG261128庫存表', '2026-11-28'))
  const cur = toSnap(parse(ctx, BOOK_1212(), 'LG261212庫存表', '2026-12-12'))
  const orders = [
    { key: '1128769968-80', model: HB, channel: '集雅社', qty: 26, subStatus: 'Back Only', state: '已有訂單', orderDate: '2026-10-07', appointment: null, promised: ['2026-12-15', '2026-12-18'], reports: ['2026-11-28', '2026-12-12'] },
    { key: '1130000001-10', model: HW, channel: '集雅社', qty: 2, subStatus: 'Back Only', state: '已有訂單', orderDate: '2026-10-07', appointment: '2026-12-20', promised: ['2026-12-16'], reports: ['2026-12-12'] },
  ]
  return { cur, prev, orders, ships, channel: '集雅社', today: '2026-12-19' }
}
const ship = (date: string, rows: Partial<ShipFile['rows'][number]>[]): ShipFile => ({
  date, name: `集雅社出貨狀況-${date.slice(2).replace(/-/g, '')}.xlsx`, closed: [],
  rows: rows.map((r) => ({ store: '門市', model: HB, shipNo: '', seq: '', status: '', back: 'Y', qty: 1, orderNo: 'PM1', invoiceDate: null, eta: null, appointment: null, ...r })),
})

describe('風險計算：以 WT-SD250HB（集雅社）驗證', () => {
  it('6 個紅燈、修正後預估與白話說明都符合', () => {
    const ships = [
      ship('2026-12-14', [{ shipNo: '1128769968', seq: '80', qty: 26, eta: '2026-12-18' }, { shipNo: '1130182612', seq: '100', qty: 61, eta: '2026-12-18' }]),
      ship('2026-12-17', [{ shipNo: '1128769968', seq: '80', qty: 26, eta: '2026-12-21' }, { shipNo: '1130182612', seq: '100', qty: 61, eta: '2026-12-21' }, { shipNo: '9', seq: '1', qty: 3, orderNo: '取消-PM9' }]),
    ]
    const r = computeModel(HB, hbScenario(ships))
    const L = Object.fromEntries(r.lights.map((l) => [l.key, l]))
    // 預估不準：上期（11/28）預估落在 11/28～12/12 的只有 12/5 那週 233 台；實際開發票 75 台 → 32%
    expect(r.accuracy).toMatchObject({ predicted: 233, actual: 75 })
    expect(Math.round(r.accuracy!.rate * 100)).toBe(32)
    expect(L.forecast.level).toBe('red')
    // 修正後預估：102 × 32% ≈ 33
    expect(r.weeks[0]).toEqual({ date: '2026-12-19', qty: 102, adjusted: 33 })
    expect(L.stuck.level).toBe('red') // 288 → 210（W1），少 27%
    expect(L.grab.level).toBe('red') // 338 > 0 + 210
    expect(r.allocTotal).toBe(338)
    expect(L.delay.level).toBe('red') // 12/15 → 12/18 → 12/21，約定到貨日空白
    expect(r.delayed[0].history.map((h) => h.date)).toEqual(['2026-12-15', '2026-12-18', '2026-12-21'])
    expect(r.delayed[0].postponed).toBe(2)
    expect(L.gap.level).toBe('red')
    expect(r.jys).toMatchObject({ overdue: 95, month: 53, stock: 1, transit: 75, gap: 72 })
    expect(L.slower.level).toBe('red') // 12/12 → 1/6
    expect(r.reds).toBe(6)
    // 缺貨：出貨狀況（12/17）比庫存表新 → 用出貨狀況（取消的單不算）
    expect(r.short).toBe(87)
    expect(r.shortSource).toContain('12/17')
    expect(r.text).toContain('庫存表預估 12/19 那週分給集雅社 102 台，但11/28 那期預估 233 台只到 75 台（約 32%），實際可能只到約 33 台')
    expect(r.text).toContain('海運中還有 210 台，兩期都顯示第 1 週到，可能卡住')
    expect(r.text).toContain('各通路分配合計 338 台，大於 210 台，會搶貨')
  })

  it('沒有出貨狀況時：缺貨用 LG 訂單狀況（只算「已有訂單」＝86 台）', () => {
    const r = computeModel(HB, hbScenario())
    expect(r.short).toBe(86)
    expect(r.pending).toBe(0)
  })

  it('WT-SD250HW 另外計算，不跟 HB 混在一起', () => {
    const r = computeModel(HW, hbScenario())
    expect(r.avail).toBe(145)
    expect(r.short).toBe(2)
    expect(r.allocTotal).toBe(6)
    expect(r.lights.find((l) => l.key === 'grab')!.level).toBe('green')
    expect(r.delayed.map((o) => o.key)).toEqual(['1130000001-10'])
    expect(r.lights.find((l) => l.key === 'gap')!.level).toBe('green')
  })

  it('沒有上一期：預估不修正，相關燈號顯示無資料', () => {
    const inp = { ...hbScenario(), prev: null }
    const r = computeModel(HB, inp)
    expect(r.accuracy).toBeNull()
    expect(r.weeks[0].adjusted).toBeNull()
    for (const k of ['forecast', 'stuck', 'slower']) expect(r.lights.find((l) => l.key === k)!.level).toBe('na')
  })

  it('切換通路：預估與集雅社庫存只算集雅社；缺貨、交期改看所選通路', () => {
    const inp = { ...hbScenario(), channel: '秀翔' }
    const r = computeModel(HB, inp)
    expect(r.short).toBe(10)
    expect(r.weeks).toEqual([])
    expect(r.jys).toBeNull()
    expect(r.lights.find((l) => l.key === 'forecast')!.level).toBe('na')
  })

  it('清單：只列有缺貨或警示的型號，紅燈多的排前面', () => {
    const list = computeAll(hbScenario())
    expect(list[0].model).toBe(HB)
    // HBX 是不同型號：自己一列，數字不會算進 HB
    const hbx = list.find((r) => r.model === 'WT-SD250HBX')!
    expect(hbx.weeks[0].qty).toBe(1)
    expect(list[0].weeks[0].qty).toBe(102)
  })

  it('交期延後清單、已取消清單；匯出 CSV / Excel', () => {
    const ships = [ship('2026-12-17', [{ shipNo: '9', seq: '1', qty: 3, orderNo: '取消-PM9' }, { shipNo: '8', seq: '1', qty: 2, orderNo: '延期過久PM8' }, { shipNo: '7', seq: '1', qty: 1, orderNo: 'PM7取消' }])]
    const inp = hbScenario(ships)
    const d = delayList(inp)
    expect(d.map((o) => o.key)).toEqual(['1128769968-80'])
    expect(cancelledList(ships).map((r) => r.orderNo)).toEqual(['取消-PM9', '延期過久PM8'])
    const rows = delayRows(d)
    const csv = toCsv(rows)
    expect(csv.startsWith('\ufeff型號,通路,訂單編號-項次')).toBe(true)
    expect(csv).toContain('12/15（11/28） → 12/18（12/12）')
    expect(toCsv([['=HYPERLINK("x")', 'a,b']])).toBe('\ufeff"\'=HYPERLINK(""x"")","a,b"')
    const book = openBook(writeXlsx([{ name: '交期延後', rows }]))
    expect(book.grid('交期延後')[1].slice(0, 4)).toEqual([HB, '集雅社', '1128769968-80', 26])
  })
})

describe('集雅社出貨狀況（本機讀取）', () => {
  const head = ['店別', '型號', '出貨單號', '順序', '貨況', '是否BACK', '數量', '訂單金額(未稅)', '訂單編號', '發票號碼', '發票日期', '預計到貨日期', '約定到貨日期', '放單備註']
  const en = ['Store', 'Model', 'Ship No', 'Seq', 'Status', 'Back', 'Qty', 'Amount', 'Order No', 'Invoice No', 'Invoice Date', 'ETA', 'Promised', 'Remark']
  const book = makeXlsx([
    { name: '出貨資料', rows: [head, en,
      ['集雅社-台中', HB, '1128769968', '80', '待出貨', 'Y', '26 ', '388,154 ', 'PM021-1', 'GS1', null, serial('2026-12-21'), null, PII[2]],
      ['集雅社-台中', HB, '1130182612', 100, '待出貨', 'Y', 61, '1 ', 'PM021-2', null, null, '2026/12/21', null, null],
      ['集雅社-高雄', HB, '1', '1', '已出貨', 'N', 5, '1 ', 'PM021-3', 'GS2', serial('2026-12-15'), null, null, null],
      ['集雅社-高雄', HB, '2', '1', '拒收', 'N', -1, '1 ', 'PM021-4', null, null, null, null, null],
      ['集雅社-高雄', HB, '3', '1', '', 'Y', 4, '1 ', '取消-PM021-5', null, null, null, null, null],
      ['集雅社-高雄', HW, '4', '1', '', 'Y', 3, '1 ', 'PM021-6', null, null, null, null, null]] },
    { name: '結案資料', rows: [['型號', '數量', '未稅金額', '日期'], [HB, 5, '74,645', serial('2026-12-15')]] },
  ])
  it('第 2 列英文欄名略過；只取需要的欄位；日期取自檔名', () => {
    const f = parseShipFile(book, '集雅社出貨狀況-261217.xlsx', '2026-12-19')
    expect(f.date).toBe('2026-12-17')
    expect(f.rows).toHaveLength(6)
    expect(f.rows[0]).toEqual({ store: '集雅社-台中', model: HB, shipNo: '1128769968', seq: '80', status: '待出貨', back: 'Y', qty: 26, orderNo: 'PM021-1', invoiceDate: null, eta: '2026-12-21', appointment: null })
    expect(f.rows[1].seq).toBe('100')
    expect(JSON.stringify(f)).not.toContain(PII[2]) // 放單備註不讀
    expect(JSON.stringify(f)).not.toContain('388,154') // 金額不讀
    expect(f.closed).toEqual([{ model: HB, qty: 5, date: '2026-12-15' }])
    expect(fileDate('集雅社出貨狀況-261214.xlsx')).toBe('2026-12-14')
    expect(fileDate('出貨.xlsx')).toBeNull()
  })
  it('缺貨：未開發票、未取消的單加總（負數拒收抵銷）；型號完全相等', async () => {
    const f = parseShipFile(book, '集雅社出貨狀況-261217.xlsx', '2026-12-19')
    const { shipShort } = await import('../../src/stock/riskCalc.ts')
    expect(shipShort(f, HB)).toBe(26 + 61 - 1)
    expect(shipShort(f, HW)).toBe(3)
  })
  it('不是出貨狀況的檔案 → 清楚的錯誤', () => {
    expect(() => parseShipFile(makeXlsx([{ name: 'Sheet1', rows: [['a']] }]), 'x.xlsx', '2026-12-19')).toThrow(/出貨資料/)
    expect(() => parseShipFile(new Uint8Array([1, 2, 3]), 'x.xlsx', '2026-12-19')).toThrow(/Excel/)
  })
})

// ---- 資料庫 ------------------------------------------------------------------
const url = process.env.CATALOG_TEST_PG
const d = url ? describe : describe.skip
d('risk 資料表：交期歷程與權限', () => {
  it('預計到貨日有變才記；出貨的單刪除；舊的略過；只有白名單帳號能讀', async () => {
    const c = new pg.Client({ connectionString: url })
    await c.connect()
    try {
      await c.query('delete from public.risk_snapshots; delete from public.risk_orders')
      const reader = randomUUID(), other = randomUUID()
      await c.query('insert into auth.users (id, email) values ($1, $2), ($3, $4)', [reader, `r-${reader}@t`, other, `o-${other}@t`])
      await c.query('insert into public.stock_readers (user_id) values ($1)', [reader])
      const { ctx } = makeEnv([])
      const apply = async (p: any) => {
        await c.query('set role service_role')
        try { return (await c.query('select public.risk_apply_snapshot($1::jsonb) r', [JSON.stringify({ ...validatePayload(p), request_id: 'rid-' + randomUUID() })])).rows[0].r.status }
        finally { await c.query('reset role') }
      }
      const p1 = parse(ctx, BOOK_1128(), 'LG261128庫存表', '2026-11-28')
      const p2 = parse(ctx, BOOK_1212(), 'LG261212庫存表', '2026-12-12')
      expect(await apply(p1)).toBe('success')
      expect(await apply(p1)).toBe('duplicate')
      expect(await apply(p2)).toBe('success')
      expect(await apply({ ...p1, message_id: 'msgold000001' })).toBe('older')
      const rows = (await c.query(`select order_key, promised_dates::text[] d, promised_reports::text[] r from public.risk_orders where model_code = $1 order by 1`, [HB])).rows
      expect(rows.find((r) => r.order_key === '1128769968-80')).toEqual({ order_key: '1128769968-80', d: ['2026-12-15', '2026-12-18'], r: ['2026-11-28', '2026-12-12'] })
      // 第三期：1128769968-80 出貨（不在清單）→ 刪除；1130182612-100 預計日不變 → 不追加
      const p3 = parse(ctx, lgBook({ name: 'LG1219庫存表', weeks: [serial('2026-12-26'), serial('2027-01-02'), serial('2027-01-09'), serial('2027-01-16'), serial('2027-01-23')], hb: { dept: '1', next: serial('2027-01-06'), ordered: '1', alloc: ['1', '0', '0', '0', '0'] }, inv: { hb: [0, 1, 1], hw: [1, 0, 0] }, res: [], orders: [ord('集雅社', HB, '1130182612', '100', 'Back Only', 60, '已有訂單', '2026-12-18')] }), 'LG261219庫存表', '2026-12-19')
      expect(await apply(p3)).toBe('success')
      expect((await c.query('select order_key, promised_dates::text[] d from public.risk_orders')).rows).toEqual([{ order_key: '1130182612-100', d: ['2026-12-15', '2026-12-18'] }])
      // 同一天重送：取代那一天的快照
      expect(await apply({ ...p3, message_id: 'msgresend0001' })).toBe('success')
      expect((await c.query('select report_date::text d from public.risk_snapshots order by 1')).rows.map((r) => r.d)).toEqual(['2026-11-28', '2026-12-12', '2026-12-19'])

      const as = async (uid: string | null, sql: string, args: unknown[] = []) => {
        await c.query('begin')
        try {
          await c.query(`set local role ${uid ? 'authenticated' : 'anon'}`)
          await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid ?? ''])
          return (await c.query(sql, args)).rows
        } finally { await c.query('rollback') }
      }
      expect((await as(reader, 'select count(*)::int n from public.risk_snapshots'))[0].n).toBe(3)
      expect((await as(reader, 'select count(*)::int n from public.risk_orders'))[0].n).toBe(1)
      expect(await as(other, 'select * from public.risk_snapshots')).toEqual([])
      expect(await as(other, 'select * from public.risk_orders')).toEqual([])
      await expect(as(null, 'select * from public.risk_orders')).rejects.toThrow(/permission denied/)
      await expect(as(reader, `delete from public.risk_orders`)).rejects.toThrow(/permission denied/)
      await expect(as(reader, `update public.risk_snapshots set models = '[]'`)).rejects.toThrow(/permission denied/)
      await expect(as(reader, `select public.risk_apply_snapshot('{}'::jsonb)`)).rejects.toThrow(/permission denied/)
    } finally {
      await c.query('reset role').catch(() => {})
      await c.end()
    }
  })

  it('沒寄到信箱的那一週：放進雲端硬碟資料夾，和信件一起依日期排序匯入', () => {
    const env = makeEnv(
      [{ id: '18c0ffee0000m1', subject: 'LG261128庫存表', date: '2026-11-28T08:00:00Z', xlsx: BOOK_1128() }],
      undefined,
      [{ id: '1AbC_def-ghIJKlmnop', name: 'LG261212庫存表 - 集雅社.xlsx', date: '2026-12-18T03:00:00Z', xlsx: BOOK_1212() }],
    )
    const r = env.ctx.riskSyncRun_()
    expect(r.results.map((x: any) => [x.report_date, x.code])).toEqual([['2026-11-28', 200], ['2026-12-12', 200]])
    expect(r.results[1].source).toMatch(/^雲端硬碟：/)
    const p = JSON.parse(env.sent[1].opts.payload)
    expect(p.message_id).toBe('d_1AbC_def-ghIJKlmnop')
    expect(() => validatePayload(p)).not.toThrow()
    for (const x of PII) expect(env.sent[1].opts.payload).not.toContain(x)
    expect(env.ctx.riskSyncRun_().results).toEqual([]) // 已匯入過的檔案不會重送
  })
})

describe('交期歷程：只算往後延', () => {
  it('LG 把日期改回較早的值不算一次延後；之後再往後才算', () => {
    const o = { key: '1128769968-80', model: 'WT-SD250HB', channel: '集雅社', qty: 26, subStatus: 'Back Only', state: '已有訂單', orderDate: '2026-11-10', appointment: null,
      promised: ['2026-12-08', '2026-12-15', '2026-12-08', '2026-12-15'], reports: ['2026-11-21', '2026-11-28', '2026-12-05', '2026-12-12'] }
    const [d] = delayedOrders([o], [], 'WT-SD250HB', '集雅社', '2026-12-19')
    expect(d.history.map((h) => h.date)).toEqual(['2026-12-08', '2026-12-15'])
    expect(d.postponed).toBe(1)
    expect(d.overdue).toBe(true)
  })
})

describe('進倉／到貨判斷（白話版）', () => {
  const ships = [
    ship('2026-12-14', [{ shipNo: '1128769968', seq: '80', qty: 26, eta: '2026-12-18' }, { shipNo: '1130182612', seq: '100', qty: 61, eta: '2026-12-18' }]),
    ship('2026-12-17', [{ shipNo: '1128769968', seq: '80', qty: 26, eta: '2026-12-21' }, { shipNo: '1130182612', seq: '100', qty: 61, eta: '2026-12-21' }]),
  ]
  it('SD250HB：還沒進倉、紅燈（卡住、改期 2 次、可能拿到的比缺的少）；表上 102、實際 30 多台', () => {
    const r = computeModel(HB, { ...hbScenario(ships), today: '2026-12-19' })
    expect(r.stage).toBe('sea')
    expect(r.overall).toBe('red')
    expect(r.why).toEqual(['貨卡在海上', '到貨日改了 2 次', '可能拿到的比缺的少'])
    expect(r.plan).toBe(102)
    expect(r.likely).toBe(33)
    expect(approxQty(r.likely)).toBe('30 多台')
    expect(r.eta).toBe('2026-12-21')
    expect(r.etaMayDelay).toBe(true)
    expect(r.notes).toContain('11/28 到 12/12，貨一直在海上沒進倉（全台 288 台 → 210 台）')
    expect(r.notes).toContain('到貨日已經改了 2 次：12/15 → 12/18 → 12/21，還沒約定到貨日')
    expect(r.notes).toContain('現在下新單，最快 1/6 才能出貨（11/28 時是 12/12）')
  })
  it('SD250HW：已進倉（全台可用 145 台）、綠燈，和 HB 分開算', () => {
    const r = computeModel(HW, hbScenario())
    expect(r.stage).toBe('warehouse')
    expect(r.avail).toBe(145)
    expect(r.overall).toBe('green')
  })
  it('沒有上次資料：不打折（實際可能拿到＝表上的量）', () => {
    const r = computeModel(HB, { ...hbScenario(), prev: null })
    expect(r.accuracy).toBeNull()
    expect(r.likely).toBe(r.plan)
  })
  // DD201MEE0（12/05 → 12/19 實際資料）：表上的量一直變少，其實大多已經到了
  const ddSnap = (reportDate: string, weekDates: string[], d: any): RiskSnapshot => ({ reportDate, sheetDate: reportDate, weekDates, models: [{ model: 'DD201MEE0', res: {}, plan: null, jys: null, ...d, m: { dept: 0, stock: 0, status: '暫停', weekly: 0, ordered: 0, pending: 0, ratio_m: null, ratio_n: null, resupply: null, next_ship: '2027-01-06', ...d.m } }] as any })
  const ddCur = ddSnap('2026-12-19', ['2026-12-26', '2027-01-06', '2027-01-09', '2027-01-16', '2027-01-23'], { m: { alloc: [197, 67, 90, 0, 0] }, ch: { 集雅社: { short: 100, pending: 120 } }, inv: { w: [0, 0, 0, 0, 0], cy: 0, po: 0, sea: 0, avail: 61, noeta: 0 }, invd: { 集雅社: { '2026-12-09': 80 } } })
  const ddPrev = ddSnap('2026-12-05', ['2026-12-12', '2026-12-19', '2026-12-26', '2027-01-02', '2027-01-09'], { m: { alloc: [0, 409, 0, 67, 90] }, ch: { 集雅社: { short: 200, pending: 0 } }, inv: { w: [200, 0, 0, 0, 0], cy: 0, po: 615, sea: 200, avail: 0, noeta: 0 }, invd: {} })
  it('DD201MEE0：上次說會來的貨，已送到 80、在倉庫等出貨 120、還沒到 354，只少 12 台；不打折', () => {
    const r = computeModel('DD201MEE0', { cur: ddCur, prev: ddPrev, orders: [], ships: [], channel: '集雅社', today: '2026-12-21' })
    expect(r.accuracy).toBeNull() // 12/05～12/19 之間預估 0 台：沒辦法算準不準
    expect(r.prevDate).toBe('2026-12-05') // 但不是「沒有上次資料」
    expect(r.track).toEqual({ from: '2026-12-05', promised: 566, delivered: 80, waiting: 120, remaining: 354, cut: 12 })
    expect(r.likely).toBe(r.plan)
  })
  it('DD201MEE0：海上、工廠下單都是 0 → 補充「看不到後面的貨從哪裡來」，最少黃燈', () => {
    const r = computeModel('DD201MEE0', { cur: ddCur, prev: ddPrev, orders: [], ships: [], channel: '集雅社', today: '2026-12-21' })
    expect(r.noSource).toBe(true)
    expect(r.overall).toBe('yellow')
    expect(r.why).toContain('後面的貨還沒著落')
    expect(r.notes.some((n) => n.includes('看不到後面的貨從哪裡來'))).toBe(true)
  })
  it('上次說的貨少掉超過 2 成、又沒有預估可比 → 照比例打折', () => {
    const cur = ddSnap('2026-12-19', ddCur.weekDates, { m: { alloc: [197, 0, 0, 0, 0] }, ch: { 集雅社: { short: 300, pending: 0 } }, inv: { w: [0, 0, 0, 0, 0], cy: 0, po: 500, sea: 0, avail: 0, noeta: 0 }, invd: {} })
    const r = computeModel('DD201MEE0', { cur, prev: ddPrev, orders: [], ships: [], channel: '集雅社', today: '2026-12-21' })
    expect(r.track).toMatchObject({ promised: 566, delivered: 0, waiting: 0, remaining: 197, cut: 369 })
    expect(r.likely).toBe(Math.round(197 * 197 / 566))
  })
  // SD250HB（12/19 實際資料）：已進倉，分配量的「百貨」就是集雅社
  const hb19 = (res: Record<string, number>, pending = 0) => ddSnap('2026-12-19', ddCur.weekDates, { model: HB, m: { alloc: [3, 0, 0, 0, 13] }, ch: { 集雅社: { short: 87, pending } }, inv: { w: [0, 0, 0, 0, 0], cy: 630, po: 590, sea: 0, avail: 215, noeta: 0 }, invd: { 集雅社: { '2026-12-04': 74, '2026-12-10': 1, '2026-12-16': 2 } }, res })
  const hb05 = ddSnap('2026-12-05', ddPrev.weekDates, { model: HB, m: { alloc: [148, 98, 0, 0, 0] }, ch: { 集雅社: { short: 85, pending: 0 } }, inv: { w: [310, 0, 0, 0, 0], cy: 0, po: 217, sea: 310, avail: 0, noeta: 0 }, invd: { 集雅社: { '2026-12-04': 74 } }, res: {} })
  const OTHERS = { 'ONE TIME OBS': 147, 全國: 46, 台中營銷處: 24, 燦坤: 3 }
  it('SD250HB 12/19：倉庫保留給百貨（集雅社）132 台，夠補 87 台缺貨 → 不是紅燈，也不說「不一定拿得到」', () => {
    const r = computeModel(HB, { cur: hb19({ ...OTHERS, 百貨: 132 }), prev: hb05, orders: [], ships: [], channel: '集雅社', today: '2026-12-22' })
    expect(r.stage).toBe('warehouse')
    expect(r.reserved).toBe(132)
    expect(r.plan).toBe(132 + 16)
    expect(r.likely).toBe(132) // 保留的不打折；之後排到的 16 台照過去情況（148 只來 3）打折成 0
    expect(r.overall).toBe('green')
    expect(r.notes.some((n) => n.includes('不一定拿得到'))).toBe(false)
    expect(r.track).toMatchObject({ delivered: 3, waiting: 132 })
  })
  it('已進倉但保留給集雅社的不夠補缺貨 → 紅燈', () => {
    const r = computeModel(HB, { cur: hb19({ ...OTHERS, 百貨: 20 }), prev: hb05, orders: [], ships: [], channel: '集雅社', today: '2026-12-22' })
    expect(r.overall).toBe('red')
    expect(r.why).toContain('倉庫有貨，但保留給集雅社的不夠')
  })
  it('已排出貨的單先用掉保留量（DD201：保留 149、待出貨 120 → 能補缺貨的是 29）', () => {
    const cur = { ...ddCur, models: [{ ...ddCur.models[0], res: { 百貨: 149, ETC: 75 } }] }
    const r = computeModel('DD201MEE0', { cur, prev: ddPrev, orders: [], ships: [], channel: '集雅社', today: '2026-12-21' })
    expect(r.reservedTotal).toBe(149)
    expect(r.reserved).toBe(29)
  })
  it('還沒進倉時，百貨的保留量不算（只是對海上貨的預留）', () => {
    const r = computeModel(HB, { ...hbScenario(), today: '2026-12-19' })
    expect(r.reserved).toBe(0)
    expect(r.plan).toBe(102)
  })
  it('約略台數：不出現小數或百分比', () => {
    expect([0, 7, 15, 33, 40, 128].map(approxQty)).toEqual(['可能拿不到', '不到 10 台', '10 多台', '30 多台', '40 台左右', '120 多台'])
  })
})
