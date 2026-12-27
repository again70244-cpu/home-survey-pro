/**
 * 現場模擬（純函式）：把場勘資料整理成合成引擎與俯視圖需要的輸入
 * 尺寸一律走 specValueOf（手動修正優先），規則和現場檢查一致。
 */
import type { SurveyArea, SurveyPhoto, SurveyProduct } from '../db/types'
import type { TemplateDef } from '../templates'
import { matchingProducts } from '../templates'
import { num, productCategory, specValueOf, type TemplateValues } from '../rules/common'
import { mediaMatches, sortMedia, type ProductMedia } from '../catalog/productMedia'

/** 模擬圖照片的拍攝項目 key（不在拍攝清單內，不影響完成度） */
export const SIM_SHOT_KEY = 'simulation'
/** 可以拿來合成的照片：安裝空間正面 */
export const SIM_BASE_SHOTS = ['space_front', 'fridge_space_front']
/** 已經做好 3D 模型的型號（public/visualizer/model-*.js） */
const MODELS_3D = new Set(['WD-S2220B'])

const r1 = (n: number) => Math.round(n * 10) / 10

/** 透明背景的去背圖一律存成 .png（見 productMedia.upload），其他產品圖片是 .jpg */
export const isCutout = (m: Pick<ProductMedia, 'path'>) => m.path.toLowerCase().endsWith('.png')
export function cutoutFor(model: string, media: ProductMedia[]): ProductMedia | null {
  return sortMedia(media.filter((m) => isCutout(m) && mediaMatches(m, model)))[0] ?? null
}

export interface SimPart { model: string; w: number; h: number; d: number }
export interface SimUnit {
  key: string
  label: string
  w: number
  h: number
  d: number
  /** 由下往上 */
  parts: SimPart[]
  model3d: boolean
}

/** 疊放順序：抽屜櫃／迷你洗衣機（高度 50 以下）→ 洗衣機 → 乾衣機 */
const stackRank = (p: SurveyProduct, h: number) => (h < 50 ? 0 : productCategory(p)?.includes('乾衣機') ? 2 : 1)

/** 可以模擬的機器；上下疊放時合成一組。missing = 缺少寬高深、無法模擬的型號 */
export function simUnits(def: TemplateDef, products: SurveyProduct[], stacked: boolean): { units: SimUnit[]; missing: string[] } {
  const missing: string[] = []
  const ok: { p: SurveyProduct; part: SimPart }[] = []
  for (const p of matchingProducts(def, products)) {
    const w = specValueOf(p, 'width_cm').value, h = specValueOf(p, 'height_cm').value, d = specValueOf(p, 'depth_cm').value
    if (w === null || h === null || d === null) missing.push(p.model_code)
    else ok.push({ p, part: { model: p.model_code, w, h, d } })
  }
  if (stacked && ok.length > 1) {
    const parts = [...ok].sort((a, b) => stackRank(a.p, a.part.h) - stackRank(b.p, b.part.h)).map((x) => x.part)
    return {
      missing,
      units: [{
        key: parts.map((x) => x.model).join('+'),
        label: parts.map((x) => x.model).join(' + '),
        w: Math.max(...parts.map((x) => x.w)), d: Math.max(...parts.map((x) => x.d)), h: r1(parts.reduce((s, x) => s + x.h, 0)),
        parts, model3d: false,
      }],
    }
  }
  return { missing, units: ok.map(({ part }) => ({ key: part.model, label: part.model, w: part.w, h: part.h, d: part.d, parts: [part], model3d: MODELS_3D.has(part.model) })) }
}

/** 合成用的底圖：安裝空間正面的照片，最新的在前 */
export function simPhotos(photos: SurveyPhoto[]): SurveyPhoto[] {
  return photos
    .filter((p) => !p.deleted_at && !!p.shot_key && SIM_BASE_SHOTS.includes(p.shot_key))
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
}

/**
 * 用「總深度」換算機器前方可用空間：總深度 − 後方預留 − 機身深
 * 只適用於安裝位置的「深」量到前方障礙物時，所以只提供按鈕帶入，不自動填
 */
export function frontFromTotalDepth(def: TemplateDef, products: SurveyProduct[], area: SurveyArea | null): { total: number; back: number; body: number; front: number } | null {
  if (!area || area.depth_cm === null) return null
  const ds = matchingProducts(def, products).map((p) => specValueOf(p, 'depth_cm').value)
  if (!ds.length || ds.some((d) => d === null)) return null
  const body = Math.max(...(ds as number[])), back = def.clearance.back_cm
  const front = r1(area.depth_cm - back - body)
  return front >= 0 ? { total: area.depth_cm, back, body, front } : null
}

export interface TopViewData {
  bodyW: number
  bodyD: number
  back: number
  /** 建議預留的左右合計 */
  sideNeed: number
  /** 門開 90 度的總深（含機身）與總寬；沒有資料時為 null */
  openD: number | null
  openW: number | null
  spaceW: number | null
  /** 機器正面到前方障礙物 */
  front: number | null
  /** 左右合計剩餘（扣掉預留前）；負數 = 不足 */
  sideLeft: number | null
  /** 開門 90 度後前方剩餘；負數 = 不足 */
  openLeft: number | null
}

export function topViewData(def: TemplateDef, products: SurveyProduct[], area: SurveyArea | null, values: TemplateValues): TopViewData | null {
  const ps = matchingProducts(def, products)
  const get = (p: SurveyProduct, k: string) => specValueOf(p, k).value
  const ws = ps.map((p) => get(p, 'width_cm')), ds = ps.map((p) => get(p, 'depth_cm'))
  if (!ps.length || ws.some((x) => x === null) || ds.some((x) => x === null)) return null
  const bodyW = Math.max(...(ws as number[])), bodyD = Math.max(...(ds as number[]))
  // 每台各自「門凸出機身前方的距離」取最大，和現場檢查規則一致
  const exts = ps.flatMap((p) => { const o = get(p, 'door_open_90_depth_cm'), d = get(p, 'depth_cm')!; return o !== null && o > d ? [o - d] : [] })
  const ext = exts.length ? Math.max(...exts) : null
  const ows = ps.map((p) => get(p, 'door_open_90_width_cm')).filter((x): x is number => x !== null)
  const front = num(values.front_clearance_cm)
  const spaceW = area?.width_cm ?? null
  return {
    bodyW, bodyD, back: def.clearance.back_cm, sideNeed: def.clearance.side_each_cm * 2,
    openD: ext === null ? null : r1(bodyD + ext),
    openW: ows.length ? Math.max(...ows) : null,
    spaceW, front,
    sideLeft: spaceW === null ? null : r1(spaceW - bodyW),
    openLeft: front === null || ext === null ? null : r1(front - ext),
  }
}
