/**
 * 同步：套用雲端資料的同時，使用者剛好存了修改（例如區域備註）→ 修改不能被雲端的舊版本蓋掉
 */
import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { db } from '../../src/db/db'
import { updateArea } from '../../src/db/repo'
import { mergeRemote } from '../../src/sync/engine'

const base = (id: string) => ({
  id, survey_id: 's1', user_id: 'u1', kind: 'balcony', name: '陽台', width_cm: null, depth_cm: null, height_cm: null, notes: null,
  sort_order: 0, created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z', deleted_at: null, revision: 1,
})

describe('同步合併與本機修改同時發生', () => {
  it('50 次交錯執行：使用者剛存的備註一定保留（不會被雲端舊資料蓋掉）', async () => {
    for (let i = 0; i < 50; i++) {
      const id = `a-${i}`
      await db.survey_areas.put({ ...base(id), _dirty: 0, _baseRevision: 1 } as never)
      // 雲端較新的版本（另一台裝置改了寬度，沒有備註）
      const remote = { ...base(id), width_cm: 80, revision: 2, updated_at: '2026-12-01T00:00:01.000Z' }
      await Promise.all([mergeRemote('survey_areas', 'u1', remote), updateArea(id, { notes: `備註-${i}` })])
      const after = await db.survey_areas.get(id)
      expect(after?.notes).toBe(`備註-${i}`)
      expect(after?._dirty).toBe(1) // 仍待送出
    }
  })
})
