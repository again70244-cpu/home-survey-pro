/** 自動測試的資料清理：只有測試帳號能清、只清自己的；正式帳號呼叫會被拒絕（需要本機 PostgreSQL，見 db.test.ts） */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import pg from 'pg'

const url = process.env.CATALOG_TEST_PG
const d = url ? describe : describe.skip
const TEST = '33333333-3333-3333-3333-333333333301'
const OWNER = '33333333-3333-3333-3333-333333333302'
const S_TEST = 'aaaaaaaa-0000-4000-8000-00000000e001'
const S_OWNER = 'aaaaaaaa-0000-4000-8000-00000000e002'
let c: pg.Client
const as = async (uid: string | null) => {
  await c.query('reset role')
  await c.query(`set role ${uid ? 'authenticated' : 'anon'}`)
  await c.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid ?? ''])
}
const seed = async (uid: string, sid: string) => {
  await as(uid)
  await c.query(`insert into surveys (id, customer_name) values ($1, '清理測試')`, [sid])
  await c.query(`insert into survey_templates (id, survey_id, template_id, template_version) values (gen_random_uuid(), $1, 'washer', 1)`, [sid])
}
const count = async (uid: string) => {
  await c.query('reset role')
  const r = await c.query(`select (select count(*) from surveys where user_id=$1)::int s, (select count(*) from survey_templates where user_id=$1)::int t`, [uid])
  return r.rows[0]
}

d('purge_my_test_data', () => {
  beforeAll(async () => {
    c = new pg.Client({ connectionString: url })
    await c.connect()
    await c.query(`insert into auth.users values ($1,'purge-test@t'),($2,'purge-owner@t') on conflict do nothing`, [TEST, OWNER])
    await c.query(`delete from surveys where id in ($1,$2)`, [S_TEST, S_OWNER])
    await c.query(`insert into test_accounts (user_id) values ($1) on conflict do nothing`, [TEST])
    await seed(TEST, S_TEST)
    await seed(OWNER, S_OWNER)
  })
  afterAll(async () => { await c?.query('reset role').catch(() => {}); await c?.end() })

  it('正式帳號（不在測試名單）呼叫 → 拒絕，資料不動', async () => {
    await as(OWNER)
    await expect(c.query('select public.purge_my_test_data()')).rejects.toThrow(/只有測試帳號/)
    expect(await count(OWNER)).toEqual({ s: 1, t: 1 })
  })

  it('匿名不能呼叫；一般帳號讀不到、也改不了測試名單', async () => {
    await as(null)
    await expect(c.query('select public.purge_my_test_data()')).rejects.toThrow(/permission denied/)
    await as(OWNER)
    await expect(c.query('select * from test_accounts')).rejects.toThrow(/permission denied/)
    await expect(c.query('insert into test_accounts (user_id) values ($1)', [OWNER])).rejects.toThrow(/permission denied/)
  })

  it('測試帳號呼叫 → 只刪自己的資料，正式帳號的資料完全不動', async () => {
    await as(TEST)
    const r = (await c.query('select public.purge_my_test_data() r')).rows[0].r
    expect(r).toMatchObject({ surveys: 1, templates: 1 })
    expect(await count(TEST)).toEqual({ s: 0, t: 0 })
    expect(await count(OWNER)).toEqual({ s: 1, t: 1 })
  })
})
