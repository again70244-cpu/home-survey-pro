/**
 * 極簡 .xlsx 讀寫（不需額外套件：用專案已有的 fflate 解壓縮／壓縮）
 * - 讀：依名稱讀任何工作表（含隱藏工作表），儲存格回傳 string | number | boolean | null
 * - 寫：單一或多個工作表，文字一律 inline string，數字為數值
 * 只在瀏覽器（或 Node 測試）本機執行，不連網
 */
import { unzipSync, zipSync, strToU8, strFromU8 } from 'fflate'

export type Cell = string | number | boolean | null
export interface Book { names: string[]; date1904: boolean; has(name: string): boolean; grid(name: string): Cell[][] }

const xmlText = (s: string) => s
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
  .replace(/&amp;/g, '&')
const colIndex = (ref: string) => { let n = 0; for (const ch of /^([A-Z]+)/.exec(ref)![1]) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1 }

export function openBook(bytes: Uint8Array): Book {
  let files: Record<string, Uint8Array>
  try { files = unzipSync(bytes) } catch { throw new Error('不是有效的 Excel（.xlsx）檔') }
  const text = (name: string) => { const b = files[name] ?? files['/' + name]; return b ? strFromU8(b).replace(/<(\/?)[A-Za-z_][\w.-]*:/g, '<$1') : null }
  const wb = text('xl/workbook.xml')
  if (!wb) throw new Error('不是有效的 Excel（.xlsx）檔')
  const date1904 = /<workbookPr\b[^>]*date1904="(1|true)"/.test(wb)
  const rels: Record<string, string> = {}
  for (const tag of (text('xl/_rels/workbook.xml.rels') ?? '').match(/<Relationship\b[^>]*>/g) ?? []) {
    const id = /\bId="([^"]+)"/.exec(tag)?.[1], target = /\bTarget="([^"]+)"/.exec(tag)?.[1]
    if (id && target) rels[id] = target.replace(/^\//, '')
  }
  const sheets: Record<string, string> = {}
  const names: string[] = []
  for (const tag of wb.match(/<sheet\b[^>]*>/g) ?? []) {
    const name = xmlText(/\bname="([^"]*)"/.exec(tag)?.[1] ?? '').trim()
    const id = /\b(?:r:)?id="([^"]+)"/.exec(tag)?.[1]
    if (!name || !id || !rels[id]) continue
    sheets[name] = rels[id].startsWith('xl/') ? rels[id] : 'xl/' + rels[id]
    names.push(name)
  }
  let shared: string[] | null = null
  const sharedStrings = () => {
    if (shared) return shared
    shared = []
    const re = /<si\b[^>]*>([\s\S]*?)<\/si>/g
    let m: RegExpExecArray | null
    const xml = text('xl/sharedStrings.xml') ?? ''
    while ((m = re.exec(xml))) {
      let s = ''
      const tr = /<t\b[^>]*>([\s\S]*?)<\/t>/g
      let x: RegExpExecArray | null
      const inner = m[1].replace(/<rPh\b[\s\S]*?<\/rPh>/g, '')
      while ((x = tr.exec(inner))) s += x[1]
      shared.push(xmlText(s))
    }
    return shared
  }
  return {
    names, date1904,
    has: (name) => !!sheets[name],
    grid(name) {
      if (!sheets[name]) throw new Error(`找不到工作表：${name}`)
      const xml = text(sheets[name]) ?? ''
      const ss = sharedStrings()
      const grid: Cell[][] = []
      const rowRe = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g
      let rm: RegExpExecArray | null
      while ((rm = rowRe.exec(xml))) {
        const rn = /\br="(\d+)"/.exec(rm[1])
        const ri = rn ? Number(rn[1]) - 1 : grid.length
        const cells: Cell[] = []
        const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g
        let cm: RegExpExecArray | null
        let next = 0
        while ((cm = cellRe.exec(rm[2] ?? ''))) {
          const attrs = cm[1], inner = cm[2] ?? ''
          const ref = /\br="([A-Z]+)\d*"/.exec(attrs)
          const ci = ref ? colIndex(ref[1]) : next
          next = ci + 1
          const type = /\bt="([^"]+)"/.exec(attrs)?.[1] ?? 'n'
          const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1]
          let val: Cell = null
          if (type === 's') val = v != null ? ss[Number(v)] ?? null : null
          else if (type === 'inlineStr') { let s = ''; const tr = /<t\b[^>]*>([\s\S]*?)<\/t>/g; let it: RegExpExecArray | null; while ((it = tr.exec(inner))) s += it[1]; val = xmlText(s) }
          else if (type === 'str') val = v != null ? xmlText(v) : null
          else if (type === 'd') val = v ?? null
          else if (type === 'e') val = null
          else if (type === 'b') val = v != null ? v === '1' : null
          else val = v != null ? Number(v) : null
          cells[ci] = val
        }
        grid[ri] = cells
      }
      return grid
    },
  }
}

/** 標題比對：去掉所有空白 */
export const norm = (v: Cell | undefined) => String(v ?? '').replace(/[\s\u3000]/g, '')
/** 數字：文字格式（尾端空白、千分位）先清理再轉 */
export function num(v: Cell | undefined): number | null {
  if (v == null || v === '') return null
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  const s = String(v).replace(/[\s\u3000,]/g, '')
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null
}
/** 日期：Excel 序號、yyyy/m/d 文字 → yyyy-mm-dd */
export function isoDate(v: Cell | undefined, date1904 = false): string | null {
  if (v == null || v === '') return null
  if (typeof v === 'number') {
    if (v < 30000 || v > 80000) return null
    const base = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30)
    return new Date(base + Math.round(v) * 86400000).toISOString().slice(0, 10)
  }
  const m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(String(v).trim())
  return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : null
}

// ---- 寫出 -------------------------------------------------------------------
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  // XML 不允許的控制字元
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
const colName = (i: number) => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26) } return s }

export function writeXlsx(sheets: { name: string; rows: (string | number | null)[][] }[]): Uint8Array {
  const files: Record<string, Uint8Array> = {}
  sheets.forEach((sh, n) => {
    const rows = sh.rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
      const ref = `${colName(ci)}${ri + 1}`
      if (v === null || v === '') return ''
      if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"><v>${v}</v></c>`
      return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(String(v))}</t></is></c>`
    }).join('')}</row>`).join('')
    files[`xl/worksheets/sheet${n + 1}.xml`] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`)
  })
  files['[Content_Types].xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`)
  files['_rels/.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`)
  files['xl/workbook.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`)
  files['xl/_rels/workbook.xml.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`)
  return zipSync(files)
}

/** CSV（UTF-8 加 BOM，Excel 打開中文不會亂碼）；開頭是 = + - @ 的文字加 ' 避免被當公式 */
export function toCsv(rows: (string | number | null)[][]): string {
  const cell = (v: string | number | null) => {
    if (v === null) return ''
    let s = String(v)
    if (typeof v === 'string' && /^[=+\-@]/.test(s)) s = "'" + s
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  return '\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n')
}
