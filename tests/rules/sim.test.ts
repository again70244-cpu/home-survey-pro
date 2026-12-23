import { describe, expect, it } from 'vitest'
import { FRIDGE, WASHER } from '../../src/templates'
import { cutoutFor, frontFromTotalDepth, simPhotos, simUnits, topViewData } from '../../src/sim/sim'
import type { SurveyArea, SurveyPhoto, SurveyProduct } from '../../src/db/types'
import type { ProductMedia } from '../../src/catalog/productMedia'

const P = (model: string, category: string, spec: Record<string, number | null>, over: Record<string, number> | null = null) =>
  ({ id: model, model_code: model, category, deleted_at: null, template_type: null, spec_snapshot: { category, ...spec }, spec_overrides: over ? { fields: over, updated_at: '' } : null }) as unknown as SurveyProduct
const A = (w: number | null, d: number | null, h: number | null = 220) => ({ id: 'a', width_cm: w, depth_cm: d, height_cm: h, deleted_at: null }) as unknown as SurveyArea
const TOWER = P('WD-S2220B', '洗衣機', { width_cm: 70, height_cm: 189, depth_cm: 83, door_open_90_depth_cm: 146 })
const DRYER = P('WR-100VW', '乾衣機', { width_cm: 60, height_cm: 85, depth_cm: 66, door_open_90_depth_cm: 129 })
const WASH = P('WD-S13VBW', '洗衣機', { width_cm: 60, height_cm: 85, depth_cm: 61.5, door_open_90_depth_cm: 113.5 })

describe('現場模擬', () => {
  it('總深度換算前方空間：總深 − 後方預留 − 機身；放不下時不提供', () => {
    expect(frontFromTotalDepth(WASHER, [TOWER], A(80, 160))).toEqual({ total: 160, back: 10, body: 83, front: 67 })
    expect(frontFromTotalDepth(WASHER, [TOWER], A(80, 90))).toBeNull()
    expect(frontFromTotalDepth(WASHER, [TOWER], A(80, null))).toBeNull()
    expect(frontFromTotalDepth(WASHER, [], A(80, 160))).toBeNull()
  })
  it('總深 160 帶入後，WD-S2220B 開門 146 剩 4（機身不重複扣）', () => {
    const t = topViewData(WASHER, [TOWER], A(80, 160), { front_clearance_cm: 67 })!
    expect(t).toMatchObject({ sideLeft: 10, openLeft: 4, openD: 146, back: 10 })
  })
  it('俯視圖的不足與現場檢查規則結論一致', () => {
    for (const front of [40, 62, 63, 70]) {
      const left = topViewData(WASHER, [TOWER], A(80, 160), { front_clearance_cm: front })!.openLeft!
      const r = WASHER.check({ values: { front_clearance_cm: front }, installAreaId: 'a', areas: [A(80, 160)], products: [TOWER], shotsTaken: new Set() })
      expect(r.findings.some((f) => f.id === 'door:WD-S2220B:door_open_90_depth')).toBe(left < 0)
    }
  })
  it('沒有開門尺寸或沒量前方：不猜數字', () => {
    const t = topViewData(WASHER, [P('WT-TD16HG', '洗衣機', { width_cm: 65.1, height_cm: 106, depth_cm: 68 })], A(null, null), {})!
    expect(t).toMatchObject({ openD: null, openLeft: null, sideLeft: null })
  })
  it('單台各自一組；疊放合成一組，乾衣機在上、寬深取大、高相加', () => {
    expect(simUnits(WASHER, [DRYER, WASH], false).units.map((u) => u.key)).toEqual(['WR-100VW', 'WD-S13VBW'])
    const [u] = simUnits(WASHER, [DRYER, WASH], true).units
    expect(u.parts.map((p) => p.model)).toEqual(['WD-S13VBW', 'WR-100VW'])
    expect(u).toMatchObject({ w: 60, d: 66, h: 170, model3d: false })
    expect(simUnits(WASHER, [TOWER], false).units[0].model3d).toBe(true)
  })
  it('缺尺寸列入 missing；手動修正優先；冰箱範本不含洗衣機', () => {
    expect(simUnits(WASHER, [P('X1', '洗衣機', { width_cm: 60, height_cm: null, depth_cm: 60 })], false)).toEqual({ units: [], missing: ['X1'] })
    expect(simUnits(WASHER, [P('X1', '洗衣機', { width_cm: 60, height_cm: null, depth_cm: 60 }, { height_cm: 90 })], false).units[0].h).toBe(90)
    expect(simUnits(FRIDGE, [TOWER], false).units).toEqual([])
  })
  it('只用透明 PNG 當去背圖；底圖用最新的正面照，不用模擬圖', () => {
    const M = (id: string, path: string) => ({ id, model_codes: ['WD-S2220B'], path, source_url: null, width: 1, height: 1, sort_order: 0, created_at: id }) as ProductMedia
    expect(cutoutFor('WD-S2220B', [M('1', 'u/a.jpg')])).toBeNull()
    expect(cutoutFor('WD-S2220B', [M('1', 'u/a.jpg'), M('2', 'u/b.png')])?.path).toBe('u/b.png')
    const ph = (id: string, shot_key: string | null, t: string, del: string | null = null) => ({ id, shot_key, created_at: t, deleted_at: del }) as unknown as SurveyPhoto
    expect(simPhotos([ph('a', 'space_front', '1'), ph('b', 'space_front', '2'), ph('c', 'simulation', '3'), ph('d', 'space_front', '4', 'x')]).map((p) => p.id)).toEqual(['b', 'a'])
  })
})
