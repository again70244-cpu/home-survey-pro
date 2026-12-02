import { describe, expect, it } from 'vitest'
import { briefIssues, buildBriefBlocks, BRIEF_LEVELS, CONTENT_H, keyPhotos, paginateBrief, type ReportData } from '../../src/report/model'

const F = (id: string, level: 'high' | 'confirm' | 'caution' | 'info') => ({ id, level, title: id, why: '', suggestion: '', basis: '' })
const d = (over: Partial<ReportData> = {}): ReportData => ({
  survey: { notes: '整體備註' } as ReportData['survey'],
  areas: [{ id: 'a1', name: '安裝位置', notes: '區域備註' }, { id: 'a2', name: '大門', notes: null }] as ReportData['areas'],
  photosByArea: new Map([
    ['a1', [{ id: 'p1', url: 'u', width: 4, height: 3, caption: '其他', index: 1, shotKey: null }, { id: 'p2', url: 'u', width: 4, height: 3, caption: '排水', index: 2, shotKey: 'drain' }, { id: 'p3', url: 'u', width: 4, height: 3, caption: '正面', index: 3, shotKey: 'space_front' }]],
    ['a2', [{ id: 'p4', url: 'u', width: 4, height: 3, caption: '大門', index: 1, shotKey: null }, { id: 'p5', url: 'u', width: 4, height: 3, caption: '水龍頭', index: 2, shotKey: 'faucet' }, { id: 'p6', url: 'u', width: 4, height: 3, caption: '更多', index: 3, shotKey: null }]],
  ]),
  summary: {} as ReportData['summary'],
  products: [],
  checks: [{ templateId: 'washer', title: '洗衣機現場檢查', note: '', installAreaId: 'a1', installAreaName: '安裝位置', customer: [], fields: [], shots: [], result: { findings: [F('注意1', 'caution'), F('提醒', 'info'), F('確認1', 'confirm'), F('高1', 'high')], counts: { high: 1, confirm: 1, caution: 1, info: 1 } } }] as unknown as ReportData['checks'],
  variant: 'installer',
  generatedAt: new Date(),
  ...over,
})

describe('施工版重點單', () => {
  it('施工前要處理：高風險 → 必須確認 → 注意，不含一般提醒', () => {
    expect(briefIssues(d()).map((x) => x.f.id)).toEqual(['高1', '確認1', '注意1'])
  })
  it('重點照片最多 4 張：安裝空間正面 → 水龍頭 → 排水 → 安裝位置的其他照片', () => {
    expect(keyPhotos(d()).map((p) => p.caption)).toEqual(['正面', '水龍頭', '排水', '其他'])
  })
  it('照片固定在第 2 頁；第 1 頁放不下時回傳 null（改用更精簡的程度）', () => {
    const blocks = buildBriefBlocks(d())
    expect(blocks.map((b) => b.kind)).toEqual(['brief-head', 'brief-verdict', 'brief-issues', 'brief-dims', 'brief-notes', 'brief-photos'])
    const small = new Map(blocks.map((b) => [b.key, 100]))
    const pages = paginateBrief(blocks, small)!
    expect(pages.length).toBe(2)
    expect(pages[1].map((b) => b.kind)).toEqual(['brief-photos'])
    const big = new Map(blocks.map((b) => [b.key, CONTENT_H / 3]))
    expect(paginateBrief(blocks, big)).toBeNull()
  })
  it('越精簡：項目數與備註長度遞減，最後不放區域備註', () => {
    const caps = BRIEF_LEVELS.map((_, i) => (buildBriefBlocks(d(), i).find((b) => b.kind === 'brief-issues') as { cap: number }).cap)
    expect(caps).toEqual([...caps].sort((a, b) => b - a))
    const last = buildBriefBlocks(d(), BRIEF_LEVELS.length - 1).find((b) => b.kind === 'brief-notes') as { withAreaNotes: boolean }
    expect(last.withAreaNotes).toBe(false)
  })
  it('沒有照片就只有 1 頁', () => {
    const blocks = buildBriefBlocks(d({ photosByArea: new Map() }))
    expect(paginateBrief(blocks, new Map(blocks.map((b) => [b.key, 100])))!.length).toBe(1)
  })
})
