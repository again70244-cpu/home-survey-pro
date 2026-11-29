/**
 * 活動資料表與圖片儲存空間的權限（需要本機 PostgreSQL；未設定 CATALOG_TEST_PG 時自動略過）
 * - 只有本人能讀、新增、修改；不能刪除（只能標記刪除）
 * - 不能冒用別人的帳號新增；圖片路徑必須在本人資料夾
 */
import { describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import pg from 'pg'

const url = process.env.CATALOG_TEST_PG
const d = url ? describe : describe.skip
d('promotions 權限', () => {
  it('本人可讀寫；其他帳號、匿名都讀不到也改不了', async () => {
    const c = new pg.Client({ connectionString: url })
    await c.connect()
    const me = randomUUID(), other = randomUUID()
    await c.query('insert into auth.users (id, email) values ($1, $2), ($3, $4)', [me, `m-${me}@t`, other, `o-${other}@t`])
    const as = async (uid: string | null, sql: string, args: unknown[] = []) => {
      await c.query('begin')
      try {
        await c.query(`set local role ${uid ? 'authenticated' : 'anon'}`)
        await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid ?? ''])
        const r = (await c.query(sql, args)).rows
        await c.query('commit')
        return r
      } catch (e) { await c.query('rollback'); throw e }
    }
    try {
      const [row] = await as(me, `insert into public.promotions (title, body, model_codes, image_paths) values ('年終活動', '買洗衣機送好禮', '{WD-S2220B}', $1) returning id, user_id`, [[`${me}/a.jpg`]])
      expect(row.user_id).toBe(me)
      expect(await as(me, 'select title from public.promotions where id = $1', [row.id])).toEqual([{ title: '年終活動' }])
      expect(await as(other, 'select * from public.promotions where id = $1', [row.id])).toEqual([])
      await expect(as(null, 'select * from public.promotions')).rejects.toThrow(/permission denied/)
      // 其他帳號改不到（0 筆）；不能冒用別人的帳號新增
      expect(await as(other, `update public.promotions set title = 'x' where id = $1 returning id`, [row.id])).toEqual([])
      await expect(as(other, `insert into public.promotions (user_id, title) values ($1, 'x')`, [me])).rejects.toThrow(/row-level security/)
      // 不能真的刪除，只能標記刪除
      await expect(as(me, 'delete from public.promotions where id = $1', [row.id])).rejects.toThrow(/permission denied/)
      expect(await as(me, `update public.promotions set deleted_at = now() where id = $1 returning id`, [row.id])).toHaveLength(1)
      // 格式限制
      await expect(as(me, `insert into public.promotions (title) values ('   ')`)).rejects.toThrow(/check/)
      await expect(as(me, `insert into public.promotions (title, start_date, end_date) values ('x', '2026-12-31', '2026-12-01')`)).rejects.toThrow(/check/)
      // 圖片：只能放在自己的資料夾
      await as(me, `insert into storage.objects (bucket_id, name) values ('promo-media', $1)`, [`${me}/p1/a.jpg`])
      await expect(as(me, `insert into storage.objects (bucket_id, name) values ('promo-media', $1)`, [`${other}/p1/a.jpg`])).rejects.toThrow(/row-level security/)
      expect(await as(other, `select name from storage.objects where bucket_id = 'promo-media' and name like $1`, [`${me}/%`])).toEqual([])
      expect((await as(me, `select name from storage.objects where bucket_id = 'promo-media' and name like $1`, [`${me}/%`])).length).toBe(1)
    } finally {
      await c.end()
    }
  })
})

d('product_images 權限', () => {
  it('本人可讀寫；其他帳號讀不到、改不了；同一個來源網址不重複；只能放自己的資料夾', async () => {
    const c = new pg.Client({ connectionString: url })
    await c.connect()
    const me = randomUUID(), other = randomUUID()
    await c.query('insert into auth.users (id, email) values ($1, $2), ($3, $4)', [me, `m-${me}@t`, other, `o-${other}@t`])
    const as = async (uid: string, sql: string, args: unknown[] = []) => {
      await c.query('begin')
      try {
        await c.query('set local role authenticated')
        await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid])
        const r = (await c.query(sql, args)).rows
        await c.query('commit')
        return r
      } catch (e) { await c.query('rollback'); throw e }
    }
    try {
      const [row] = await as(me, `insert into public.product_images (model_codes, path, source_url) values ('{WD-S2220B,WD-S2220CG}', $1, 'https://i.ibb.co/x/a.png') returning id`, [`${me}/a.jpg`])
      expect(await as(me, 'select model_codes from public.product_images where id = $1', [row.id])).toEqual([{ model_codes: ['WD-S2220B', 'WD-S2220CG'] }])
      expect(await as(other, 'select * from public.product_images where id = $1', [row.id])).toEqual([])
      expect(await as(other, `update public.product_images set model_codes = '{}' where id = $1 returning id`, [row.id])).toEqual([])
      await expect(as(me, `insert into public.product_images (path, source_url) values ('x', 'https://i.ibb.co/x/a.png')`)).rejects.toThrow(/duplicate key/)
      await expect(as(me, 'delete from public.product_images where id = $1', [row.id])).rejects.toThrow(/permission denied/)
      // 標記刪除後，同一網址可以重新搬
      await as(me, 'update public.product_images set deleted_at = now() where id = $1', [row.id])
      await as(me, `insert into public.product_images (path, source_url) values ('y', 'https://i.ibb.co/x/a.png')`)
      await expect(as(me, `insert into storage.objects (bucket_id, name) values ('product-media', $1)`, [`${other}/a.jpg`])).rejects.toThrow(/row-level security/)
      await as(me, `insert into storage.objects (bucket_id, name) values ('product-media', $1)`, [`${me}/a.jpg`])
      expect(await as(other, `select name from storage.objects where bucket_id = 'product-media' and name like $1`, [`${me}/%`])).toEqual([])
    } finally {
      await c.end()
    }
  })
})
