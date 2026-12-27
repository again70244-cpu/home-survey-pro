import type { Survey, SurveyArea, SurveyPhoto, SurveyProduct } from '../db/types'
import { surveySummary, type SurveySummary } from '../lib/completeness'
import type { CheckResult } from '../rules/types'
import type { CustomerItem } from './customerText'

/** A4 直式（CSS px）：1240 × 1754，輸出時 pixelRatio 2 → 2480 × 3508 */
export const PAGE_W = 1240
export const PAGE_H = 1754
export const MARGIN_X = 80
export const MARGIN_TOP = 64
export const MARGIN_BOTTOM = 56
export const HEADER_H = 76
export const FOOTER_H = 56
export const CONTENT_W = PAGE_W - MARGIN_X * 2
export const CONTENT_H = PAGE_H - MARGIN_TOP - MARGIN_BOTTOM - HEADER_H - FOOTER_H
export const GAP = 28
export const PHOTO_GAP = 24
export const PHOTO_CELL_W = (CONTENT_W - PHOTO_GAP) / 2
export const PHOTO_MAX_H = 500

export interface ReportPhoto {
  id: string
  url: string | null // null = 照片檔案無法取得
  width: number
  height: number
  caption: string | null
  index: number
  /** 拍攝清單項目（現場拍攝的照片才有） */
  shotKey?: string | null
}

export type Block =
  | { kind: 'cover'; key: string }
  | { kind: 'summary-head'; key: string }
  | { kind: 'summary-row'; key: string; areaIndex: number }
  | { kind: 'product'; key: string; productIndex: number }
  | { kind: 'check-head'; key: string; checkIndex: number }
  | { kind: 'finding'; key: string; checkIndex: number; findingIndex: number }
  | { kind: 'pending'; key: string }
  | { kind: 'check-fields'; key: string; checkIndex: number; sectionIndex: number }
  | { kind: 'check-shots'; key: string; checkIndex: number }
  | { kind: 'customer-head'; key: string; checkIndex: number }
  | { kind: 'customer-item'; key: string; checkIndex: number; itemIndex: number }
  | { kind: 'customer-final'; key: string }
  | { kind: 'area-head'; key: string; areaIndex: number; startsArea: true }
  | { kind: 'area-cont'; key: string; areaIndex: number }
  | { kind: 'area-notes'; key: string; areaIndex: number; text: string; first: boolean }
  | { kind: 'photo-row'; key: string; areaIndex: number; photos: ReportPhoto[]; height: number }
  | { kind: 'no-photo'; key: string; areaIndex: number }
  | { kind: 'final'; key: string }
  // 施工版（重點單，最多 2 頁）
  | { kind: 'brief-head'; key: string }
  | { kind: 'brief-verdict'; key: string }
  | { kind: 'brief-issues'; key: string; cap: number }
  | { kind: 'brief-dims'; key: string }
  | { kind: 'brief-notes'; key: string; maxChars: number; withAreaNotes: boolean }
  | { kind: 'brief-photos'; key: string; photos: (ReportPhoto & { areaName: string })[] }

export type ReportVariant = 'installer' | 'customer'
export const VARIANT_LABEL: Record<ReportVariant, string> = { installer: '施工版', customer: '客戶版' }

export interface ReportCheck {
  templateId: string
  title: string
  note: string
  result: CheckResult
  /** 安裝位置區域（null = 尚未指定） */
  installAreaId: string | null
  installAreaName: string | null
  /** 客戶版：改寫成客戶看得懂的項目 */
  customer: CustomerItem[]
  /** 現場欄位（已套用顯示條件） */
  fields: { title: string; rows: { label: string; value: string | null }[] }[]
  /** 拍攝清單（已套用顯示條件） */
  shots: { label: string; done: boolean }[]
}

export interface ReportData {
  survey: Survey
  areas: SurveyArea[]
  photosByArea: Map<string, ReportPhoto[]>
  summary: SurveySummary
  /** 場勘選擇的產品（規格以快照為準） */
  products: SurveyProduct[]
  /** 已啟用的現場檢查（洗衣機、冰箱…）結果 */
  checks: ReportCheck[]
  variant: ReportVariant
  generatedAt: Date
}

export function buildReportData(survey: Survey, areas: SurveyArea[], photos: SurveyPhoto[], urls: Map<string, string | null>, products: SurveyProduct[] = [], checks: ReportCheck[] = [], variant: ReportVariant = 'installer'): ReportData {
  const live = photos.filter((p) => !p.deleted_at)
  const photosByArea = new Map<string, ReportPhoto[]>()
  for (const a of areas) {
    const list = live
      .filter((p) => p.area_id === a.id)
      .sort((x, y) => x.sort_order - y.sort_order || x.created_at.localeCompare(y.created_at))
      .map((p, i) => ({ id: p.id, url: urls.get(p.id) ?? null, width: p.width ?? 4, height: p.height ?? 3, caption: p.caption, index: i + 1, shotKey: p.shot_key ?? null }))
    photosByArea.set(a.id, list)
  }
  return { survey, areas, photosByArea, summary: surveySummary(areas, live, !!survey._dirty), generatedAt: new Date(), products, checks, variant }
}

/** 施工前待處理：所有檢查中的高風險與必須人工確認 */
export function pendingItems(d: ReportData) {
  return d.checks.flatMap((c) => c.result.findings.filter((f) => f.level === 'high' || f.level === 'confirm').map((f) => ({ check: c.title, f })))
}

/** 照片列高度：依照片比例縮放到欄寬，取兩張中較高者，上限 PHOTO_MAX_H（不裁切，object-fit: contain） */
export function photoRowHeight(photos: ReportPhoto[]): number {
  const cellW = photos.length === 1 ? CONTENT_W * 0.66 : PHOTO_CELL_W
  return Math.round(Math.min(PHOTO_MAX_H, Math.max(...photos.map((p) => (cellW * p.height) / p.width))))
}

/** 備註切段：保留換行，每段最多約 420 字，避免單一區塊超過一頁 */
function splitNotes(text: string): string[] {
  const out: string[] = []
  let cur = ''
  for (const line of text.trim().split('\n')) {
    for (let i = 0; i < Math.max(1, line.length); i += 420) {
      const piece = line.slice(i, i + 420)
      if (cur && cur.length + piece.length > 420) {
        out.push(cur)
        cur = ''
      }
      cur = cur ? `${cur}\n${piece}` : piece
    }
  }
  if (cur.trim()) out.push(cur)
  return out
}

/** 客戶版顯示的區域：有啟用檢查時只放安裝位置；否則全部 */
export function customerAreaIndexes(d: ReportData): number[] {
  const ids = new Set(d.checks.map((c) => c.installAreaId).filter(Boolean))
  const idx = d.areas.map((_, i) => i)
  return ids.size ? idx.filter((i) => ids.has(d.areas[i].id)) : idx
}

function areaBlocks(d: ReportData, blocks: Block[], indexes: number[], withNotes: boolean) {
  for (const i of indexes) {
    const a = d.areas[i]
    blocks.push({ kind: 'area-head', key: `ah-${i}`, areaIndex: i, startsArea: true })
    if (withNotes && a.notes) splitNotes(a.notes).forEach((t, k) => blocks.push({ kind: 'area-notes', key: `an-${i}-${k}`, areaIndex: i, text: t, first: k === 0 }))
    const ph = d.photosByArea.get(a.id) ?? []
    if (!ph.length) blocks.push({ kind: 'no-photo', key: `np-${i}`, areaIndex: i })
    for (let k = 0; k < ph.length; k += 2) {
      const row = ph.slice(k, k + 2)
      blocks.push({ kind: 'photo-row', key: `pr-${i}-${k}`, areaIndex: i, photos: row, height: photoRowHeight(row) })
    }
  }
}

/**
 * 客戶版：不放電話地址、內部檢查明細、現場欄位、區域備註與整體備註
 * 只放主要尺寸、改寫後的「需要調整／需要配合」事項、安裝位置的照片
 */
function buildCustomerBlocks(d: ReportData): Block[] {
  const idx = customerAreaIndexes(d)
  const blocks: Block[] = [{ kind: 'cover', key: 'cover' }, { kind: 'summary-head', key: 'sum-h' }]
  idx.forEach((i) => blocks.push({ kind: 'summary-row', key: `sum-${i}`, areaIndex: i }))
  d.products.forEach((_, i) => blocks.push({ kind: 'product', key: `prod-${i}`, productIndex: i }))
  d.checks.forEach((c, ci) => {
    blocks.push({ kind: 'customer-head', key: `cu-h-${ci}`, checkIndex: ci })
    c.customer.forEach((_, i) => blocks.push({ kind: 'customer-item', key: `cu-${ci}-${i}`, checkIndex: ci, itemIndex: i }))
  })
  areaBlocks(d, blocks, idx, false)
  blocks.push({ kind: 'customer-final', key: 'final' })
  return blocks
}

/** 施工版重點：施工前要處理的項目（高風險 → 必須確認 → 注意），不含一般提醒 */
export function briefIssues(d: ReportData) {
  const rank = { high: 0, confirm: 1, caution: 2, info: 3 } as const
  return d.checks
    .flatMap((c) => c.result.findings.filter((f) => f.level !== 'info').map((f) => ({ check: c.title.replace('現場檢查', ''), f })))
    .sort((a, b) => rank[a.f.level] - rank[b.f.level])
}

/** 施工版重點照片：最多 4 張，依「安裝空間正面 → 水龍頭 → 排水 → 插座 → 搬運路線 → 電梯樓梯」挑選，不足再補安裝位置與其他照片 */
const SHOT_PRIORITY = ['space_front', 'fridge_space_front', 'faucet', 'drain', 'outlet', 'fridge_outlet', 'route', 'fridge_entrance', 'fridge_route', 'elevator_stairs', 'fridge_elevator_stairs']
export function keyPhotos(d: ReportData, max = 4): (ReportPhoto & { areaName: string })[] {
  const all = d.areas.flatMap((a) => (d.photosByArea.get(a.id) ?? []).map((p) => ({ ...p, areaName: a.name, areaId: a.id })))
  const install = new Set(d.checks.map((c) => c.installAreaId).filter(Boolean))
  const score = (p: (typeof all)[number]) => {
    const k = p.shotKey ? SHOT_PRIORITY.indexOf(p.shotKey) : -1
    if (k >= 0) return k
    if (p.shotKey === 'simulation') return 90 // 模擬圖不是現場照片，排在所有實拍之後
    if (p.shotKey) return 50
    return install.has(p.areaId) ? 60 : 70
  }
  return all
    .map((p, i) => ({ p, i, s: score(p) }))
    .sort((a, b) => a.s - b.s || a.i - b.i)
    .slice(0, max)
    .map(({ p }) => { const { areaId: _a, ...rest } = p; void _a; return rest })
}

/** 施工版縮減程度：放不進一頁時逐級減少項目數與文字長度 */
export const BRIEF_LEVELS = [
  { cap: 10, maxChars: 160, withAreaNotes: true },
  { cap: 7, maxChars: 110, withAreaNotes: true },
  { cap: 5, maxChars: 70, withAreaNotes: false },
  { cap: 3, maxChars: 40, withAreaNotes: false },
]

/**
 * 施工版（重點單）：第 1 頁重點、第 2 頁重點照片，最多 2 頁
 * 不放：現場欄位明細、拍攝清單、檢查依據、一般提醒、所有區域的完整照片（請看 App）
 */
export function buildBriefBlocks(d: ReportData, level = 0): Block[] {
  const L = BRIEF_LEVELS[Math.min(level, BRIEF_LEVELS.length - 1)]
  const blocks: Block[] = [{ kind: 'brief-head', key: 'b-head' }]
  if (d.checks.length) blocks.push({ kind: 'brief-verdict', key: 'b-verdict' })
  if (briefIssues(d).length) blocks.push({ kind: 'brief-issues', key: 'b-issues', cap: L.cap })
  blocks.push({ kind: 'brief-dims', key: 'b-dims' })
  if (d.survey.notes?.trim() || (L.withAreaNotes && d.areas.some((a) => a.notes?.trim()))) blocks.push({ kind: 'brief-notes', key: 'b-notes', maxChars: L.maxChars, withAreaNotes: L.withAreaNotes })
  const ph = keyPhotos(d)
  if (ph.length) blocks.push({ kind: 'brief-photos', key: 'b-photos', photos: ph })
  return blocks
}

/** 施工版分頁：照片固定在第 2 頁，其餘在第 1 頁；第 1 頁放不下回傳 null（改用更精簡的程度重排） */
export function paginateBrief(blocks: Block[], heights: Map<string, number>): Block[][] | null {
  const first = blocks.filter((b) => b.kind !== 'brief-photos')
  const photos = blocks.filter((b) => b.kind === 'brief-photos')
  const used = first.reduce((s, b, i) => s + (i ? GAP : 0) + (heights.get(b.key) ?? 0), 0)
  if (used > CONTENT_H) return null
  return photos.length ? [first, photos] : [first]
}

export function buildBlocks(d: ReportData, level = 0): Block[] {
  if (d.variant === 'customer') return buildCustomerBlocks(d)
  if (d.variant === 'installer') return buildBriefBlocks(d, level)
  const blocks: Block[] = [{ kind: 'cover', key: 'cover' }, { kind: 'summary-head', key: 'sum-h' }]
  d.areas.forEach((_, i) => blocks.push({ kind: 'summary-row', key: `sum-${i}`, areaIndex: i }))
  d.products.forEach((_, i) => blocks.push({ kind: 'product', key: `prod-${i}`, productIndex: i }))
  // 施工版：先列出施工前需要處理或確認的項目（高風險、必須人工確認）
  if (pendingItems(d).length) blocks.push({ kind: 'pending', key: 'pending' })
  d.checks.forEach((c, ci) => {
    blocks.push({ kind: 'check-head', key: `chk-h-${ci}`, checkIndex: ci })
    c.result.findings.forEach((_, i) => blocks.push({ kind: 'finding', key: `chk-${ci}-${i}`, checkIndex: ci, findingIndex: i }))
    c.fields.forEach((_, si) => blocks.push({ kind: 'check-fields', key: `chk-f-${ci}-${si}`, checkIndex: ci, sectionIndex: si }))
    if (c.shots.length) blocks.push({ kind: 'check-shots', key: `chk-s-${ci}`, checkIndex: ci })
  })
  areaBlocks(d, blocks, d.areas.map((_, i) => i), true)
  blocks.push({ kind: 'final', key: 'final' })
  return blocks
}

/**
 * 分頁：依量測到的高度把區塊依序放入頁面
 * - 封面與摘要在第一頁（摘要過長會延續）
 * - 每個區域從新的區塊開始；區域標題必須和下一個區塊在同一頁（不留孤立標題）
 * - 區域跨頁時，新頁面加上「（續）」標題
 * - 不產生空白頁
 */
export function paginate(blocks: Block[], heights: Map<string, number>, contHeight: number, opts: { areasOnNewPage?: boolean } = {}): Block[][] {
  const areasOnNewPage = opts.areasOnNewPage ?? true
  const pages: Block[][] = []
  let page: Block[] = []
  let used = 0
  const h = (b: Block) => heights.get(b.key) ?? 0
  const push = () => {
    if (page.length) pages.push(page)
    page = []
    used = 0
  }
  const add = (b: Block) => {
    used += (page.length ? GAP : 0) + h(b)
    page.push(b)
  }
  let firstArea = true
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]
    const need = (page.length ? GAP : 0) + h(b)

    if (b.kind === 'area-head') {
      // 區域內容從封面之後的新頁開始
      if (firstArea && areasOnNewPage) {
        push()
        firstArea = false
      }
      const next = blocks[i + 1]
      const withNext = need + (next ? GAP + h(next) : 0)
      if (used + withNext > CONTENT_H && page.length) push()
      add(b)
      continue
    }

    if (used + need > CONTENT_H && page.length) {
      push()
      if (b.kind === 'photo-row' || b.kind === 'area-notes' || b.kind === 'no-photo') {
        add({ kind: 'area-cont', key: `cont-${b.areaIndex}-${pages.length}`, areaIndex: b.areaIndex })
        used = contHeight
      }
    }
    add(b)
  }
  push()
  return pages
}
