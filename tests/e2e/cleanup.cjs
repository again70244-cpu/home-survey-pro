/**
 * 清除兩個測試帳號建立的資料（場勘、照片、模板、產品圖片、活動）
 * - 照片檔案：用測試帳號自己的登入透過 Storage API 刪除（只能刪自己的資料夾）
 * - 資料列：呼叫 purge_my_test_data()（只限 test_accounts 名單內的帳號，只刪呼叫者自己的資料）
 * 正式帳號不在名單內，不會被清除。
 * 用法：node tests/e2e/cleanup.cjs（需要 HSP_ANON_KEY、HSP_TEST_A_PW、HSP_TEST_B_PW）
 */
const SB = 'https://kmcnowfjzrppntgktyjq.supabase.co'
const KEY = process.env.HSP_ANON_KEY
const ACCOUNTS = [['hsp-test-a@example.com', process.env.HSP_TEST_A_PW], ['hsp-test-b@example.com', process.env.HSP_TEST_B_PW]]
const BUCKET = 'survey-photos'

async function api(path, token, body, method = 'POST') {
  const r = await fetch(SB + path, { method, headers: { apikey: KEY, Authorization: 'Bearer ' + (token ?? KEY), 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await r.text()
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${text.slice(0, 200)}`)
  return text ? JSON.parse(text) : null
}
const list = (token, prefix) => api(`/storage/v1/object/list/${BUCKET}`, token, { prefix, limit: 1000, offset: 0 })

async function purge(email, password) {
  const auth = await api('/auth/v1/token?grant_type=password', null, { email, password })
  const token = auth.access_token, uid = auth.user.id
  // 照片路徑：<uid>/<場勘>/<照片>.jpg；刪完再列一次，直到資料夾清空
  let files = 0
  for (let round = 0; round < 20; round++) {
    const paths = []
    for (const d of await list(token, uid + '/')) {
      if (d.id) paths.push(`${uid}/${d.name}`)
      else for (const f of await list(token, `${uid}/${d.name}/`)) if (f.id) paths.push(`${uid}/${d.name}/${f.name}`)
    }
    if (!paths.length) break
    if (!paths.every((p) => p.startsWith(uid + '/'))) throw new Error('路徑不在自己的資料夾，停止')
    for (let i = 0; i < paths.length; i += 100) {
      const res = await api(`/storage/v1/object/${BUCKET}`, token, { prefixes: paths.slice(i, i + 100) }, 'DELETE')
      files += Array.isArray(res) ? res.length : 0
    }
  }
  const rows = await api('/rest/v1/rpc/purge_my_test_data', token, {})
  console.log(`  ${email}：照片檔 ${files}、場勘 ${rows.surveys}、照片 ${rows.photos}、模板 ${rows.templates}、產品圖片 ${rows.product_images}、活動 ${rows.promotions}`)
}

;(async () => {
  if (!KEY || ACCOUNTS.some(([, pw]) => !pw)) { console.error('缺少 HSP_ANON_KEY / HSP_TEST_A_PW / HSP_TEST_B_PW'); process.exit(1) }
  console.log('— 清除測試帳號資料')
  for (const [email, pw] of ACCOUNTS) await purge(email, pw)
})().catch((e) => { console.error('清除失敗：', e.message); process.exit(1) })
