/**
 * 集雅社出貨狀況（.xlsx，選填，手動上傳）：只在這台裝置讀取，不上傳雲端
 * - 出貨資料：第 1 列中文欄名、第 2 列英文欄名（略過）
 * - 結案資料：已開發票明細（型號、數量、日期）
 * - 只取需要的欄位；訂單金額、發票號碼、放單備註不讀
 * - 檔案日期：檔名的 yymmdd（例如「集雅社出貨狀況-261214」→ 2026-12-14）
 */
import { isoDate, norm, num, openBook, type Cell } from '../lib/xlsx'
import type { ShipFile, ShipRow } from './riskCalc'

const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9.\-_/+ ]{0,59}$/

export function fileDate(name: string): string | null {
  const all = [...name.matchAll(/(?<!\d)(\d{2})(\d{2})(\d{2})(?!\d)/g)]
  const m = all[all.length - 1]
  if (!m) return null
  const mo = Number(m[2]), d = Number(m[3])
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null
  return `20${m[1]}-${m[2]}-${m[3]}`
}

const str = (v: Cell | undefined) => String(v ?? '').trim()

function findHeader(grid: Cell[][], test: (h: string[]) => boolean, max = 6) {
  for (let r = 0; r < Math.min(grid.length, max); r++) if (test((grid[r] ?? []).map(norm))) return r
  return -1
}

export function parseShipFile(bytes: Uint8Array, name: string, fallbackDate: string): ShipFile {
  const book = openBook(bytes)
  const shipName = book.names.find((n) => n.includes('出貨資料'))
  if (!shipName) throw new Error(`找不到「出貨資料」工作表（這個檔案有：${book.names.join('、')}）`)
  const grid = book.grid(shipName)
  const hr = findHeader(grid, (h) => h.includes('型號') && h.includes('數量'))
  if (hr < 0) throw new Error('「出貨資料」找不到型號、數量欄位')
  const head = (grid[hr] ?? []).map(norm)
  const at = (...keys: string[]) => { for (const k of keys) { const i = head.findIndex((h) => h === k); if (i >= 0) return i } for (const k of keys) { const i = head.findIndex((h) => h.startsWith(k)); if (i >= 0) return i } return -1 }
  const col = {
    store: at('店別'), model: at('型號'), shipNo: at('出貨單號'), seq: at('順序'), status: at('貨況'), back: at('是否BACK'),
    qty: at('數量'), orderNo: at('訂單編號'), invoiceDate: at('發票日期'), eta: at('預計到貨日期', '預計到貨日'), appointment: at('約定到貨日期', '約定到貨日'),
  }
  // 第 2 列是英文欄名：沒有型號格式的列（或型號欄是 Model 這種標題）略過
  const rows: ShipRow[] = []
  for (let r = hr + 1; r < grid.length; r++) {
    const row = grid[r]
    if (!row) continue
    const model = str(row[col.model])
    const qty = num(row[col.qty])
    if (!model || !MODEL_RE.test(model) || !/\d/.test(model) || qty === null || qty === 0) continue
    rows.push({
      store: col.store >= 0 ? str(row[col.store]).slice(0, 40) : '',
      model, shipNo: col.shipNo >= 0 ? str(row[col.shipNo]) : '', seq: col.seq >= 0 ? str(row[col.seq]).replace(/\.0+$/, '') : '',
      status: col.status >= 0 ? str(row[col.status]).slice(0, 20) : '', back: col.back >= 0 ? str(row[col.back]).slice(0, 5) : '',
      qty: Math.round(qty), orderNo: col.orderNo >= 0 ? str(row[col.orderNo]).slice(0, 60) : '',
      invoiceDate: col.invoiceDate >= 0 ? isoDate(row[col.invoiceDate], book.date1904) : null,
      eta: col.eta >= 0 ? isoDate(row[col.eta], book.date1904) : null,
      appointment: col.appointment >= 0 ? isoDate(row[col.appointment], book.date1904) : null,
    })
  }
  const closed: ShipFile['closed'] = []
  const closedName = book.names.find((n) => n.includes('結案'))
  if (closedName) {
    const g = book.grid(closedName)
    const h2 = findHeader(g, (h) => h.includes('型號') && h.includes('數量'))
    if (h2 >= 0) {
      const hh = (g[h2] ?? []).map(norm)
      const cm = hh.indexOf('型號'), cq = hh.indexOf('數量'), cd = hh.findIndex((h) => h.includes('日期'))
      for (let r = h2 + 1; r < g.length; r++) {
        const row = g[r]
        if (!row) continue
        const model = str(row[cm]), qty = num(row[cq])
        if (!model || !MODEL_RE.test(model) || !/\d/.test(model) || !qty) continue
        closed.push({ model, qty: Math.round(qty), date: cd >= 0 ? isoDate(row[cd], book.date1904) : null })
      }
    }
  }
  if (!rows.length && !closed.length) throw new Error('出貨狀況裡沒有任何型號資料')
  return { date: fileDate(name) ?? fallbackDate, name: name.slice(0, 80), rows, closed }
}
