import { describe, expect, it } from 'vitest'
import { periodText, promoMatches, promoStatus, sortPromos, todayTW, type Promo } from '../../src/promo/promo'

const P = (id: string, start: string | null, end: string | null, models: string[] = [], updated = '2026-11-01T00:00:00Z'): Promo =>
  ({ id, title: id, body: null, start_date: start, end_date: end, model_codes: models, image_paths: [], updated_at: updated })
const T = '2026-11-29'

describe('活動', () => {
  it('狀態依台灣日期判斷（結束日當天仍算進行中）', () => {
    expect(promoStatus(P('a', '2026-11-01', '2026-11-29'), T)).toBe('active')
    expect(promoStatus(P('a', '2026-11-01', '2026-11-28'), T)).toBe('ended')
    expect(promoStatus(P('a', '2026-11-30', null), T)).toBe('upcoming')
    expect(promoStatus(P('a', null, null), T)).toBe('active')
    // UTC 11/29 17:00 = 台灣 11/30 01:00
    expect(todayTW(Date.parse('2026-11-29T17:00:00Z'))).toBe('2026-11-30')
  })
  it('排序：進行中（快結束的在前）→ 即將開始 → 已結束（最近結束的在前）', () => {
    const xs = [P('ended-old', null, '2026-10-01'), P('up', '2026-12-05', null), P('act-long', null, '2026-12-31'), P('act-soon', null, '2026-12-01'), P('ended-new', null, '2026-11-20'), P('act-open', null, null)]
    expect(sortPromos(xs, T).map((p) => p.id)).toEqual(['act-soon', 'act-long', 'act-open', 'up', 'ended-new', 'ended-old'])
  })
  it('適用產品比對：不分大小寫與連字號；冷氣室外機/室內機任一相符', () => {
    expect(promoMatches(P('a', null, null, ['WD-S2220B']), 'wds2220b')).toBe(true)
    expect(promoMatches(P('a', null, null, ['LSN22DDHST']), 'LSU22DHST/LSN22DDHST')).toBe(true)
    expect(promoMatches(P('a', null, null, ['LSU22DHST/LSN22DDHST']), 'LSU22DHST/LSN22IDHST')).toBe(true)
    expect(promoMatches(P('a', null, null, ['WD-S2220B']), 'WD-S2220CG')).toBe(false)
    expect(promoMatches(P('a', null, null, []), 'WD-S2220B')).toBe(false)
  })
  it('期間文字', () => {
    expect(periodText(P('a', '2026-12-01', '2026-12-31'))).toBe('12/1 – 12/31')
    expect(periodText(P('a', '2026-12-01', null))).toBe('12/1 起')
    expect(periodText(P('a', null, '2026-12-31'))).toBe('至 12/31')
    expect(periodText(P('a', null, null))).toBe('不限期間')
  })
})

import { giftFor, mergeTiers, promoTiers } from '../../src/promo/promo'
describe('活動對照表', () => {
  it('合併：贈品相同的列合併、空白列略過、同一型號只出現一次', () => {
    expect(mergeTiers([
      { models: ['OLED83C6PTA'], gift: '即享券5000' },
      { models: [], gift: '空白' },
      { models: ['OLED77G6PTA', 'oled83c6pta'], gift: ' 即享券5000 ' },
      { models: ['OLED83G6PTA'], gift: '即享券6000' },
    ])).toEqual([{ models: ['OLED83C6PTA', 'OLED77G6PTA'], gift: '即享券5000' }, { models: ['OLED83G6PTA'], gift: '即享券6000' }])
  })
  it('查型號的贈品；沒有對應回傳 null', () => {
    const p = { tiers: [{ models: ['OLED83G6PTA'], gift: '即享券6000' }, { models: ['LSU22DHST/LSN22DDHST'], gift: '冷氣禮' }], model_codes: ['OLED83G6PTA', 'LSU22DHST/LSN22DDHST'] }
    expect(giftFor(p, 'OLED83G6PTA')).toBe('即享券6000')
    expect(giftFor(p, 'LSU22DHST/LSN22DDHST')).toBe('冷氣禮')
    expect(giftFor(p, 'OLED77C6PTA')).toBeNull()
  })
  it('舊資料（沒有對照表）視為一列、沒有贈品', () => {
    expect(promoTiers({ tiers: [], model_codes: ['A', 'B'] })).toEqual([{ models: ['A', 'B'], gift: '' }])
    expect(promoTiers({ model_codes: [] })).toEqual([])
  })
})
