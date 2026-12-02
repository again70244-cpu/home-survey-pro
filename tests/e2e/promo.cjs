/**
 * 活動：新增（文字＋圖片＋「型號 → 贈品」對照表）→ 產品知識庫與產品頁顯示 → 編輯（換圖）→ 刪除；其他帳號看不到
 * 使用真實 Supabase（測試帳號 A 建立、B 驗證權限），結束時刪除測試資料
 * 用法：node tests/e2e/promo.cjs <工作資料夾>（需要 <工作資料夾>/photos/p1.jpg、p2.jpg）
 */
const { chromium, devices } = require('playwright')
const S = process.argv[2]; const URL = 'http://localhost:4174/'
const SB = 'https://kmcnowfjzrppntgktyjq.supabase.co'
let ok = 0, bad = 0; const check = (c, m) => { c ? ok++ : bad++; console.log(c ? '✅' : '❌', m) }
const until = async (fn, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 300)) } return false }
async function login(p, who = 'a') {
  await p.goto(URL); await p.getByLabel('Email').fill(`hsp-test-${who}@example.com`); await p.getByLabel('密碼').fill(who === 'a' ? process.env.HSP_TEST_A_PW : process.env.HSP_TEST_B_PW)
  await p.getByRole('button', { name: '登入' }).click(); await p.getByRole('heading', { name: '場勘紀錄' }).waitFor({ timeout: 30000 })
}
// 直接用 REST 以某帳號身分查詢（驗證權限）
const api = (p, path, opts = {}) => p.evaluate(async ([SB, KEY, path, opts]) => {
  const k = Object.keys(localStorage).find((x) => x.includes('auth-token')); const t = JSON.parse(localStorage.getItem(k)).access_token
  const r = await fetch(SB + path, { ...opts, headers: { apikey: KEY, Authorization: 'Bearer ' + t, 'content-type': 'application/json', ...(opts.headers || {}) } })
  return { status: r.status, body: await r.text() }
}, [SB, process.env.HSP_ANON_KEY, path, opts])

;(async () => {
  const browser = await chromium.launch()
  const ctx = await browser.newContext({ ...devices['Pixel 7'] }); const p = await ctx.newPage()
  p.on('pageerror', (e) => console.log('[JS error]', e.message)); p.on('dialog', (d) => d.accept())
  await login(p)
  const title = '測試活動-' + Date.now().toString().slice(-5)

  console.log('— 新增活動')
  await p.getByRole('navigation', { name: '主選單' }).getByRole('button', { name: 'LG 產品知識庫' }).click()
  await p.getByRole('region', { name: '活動' }).getByRole('button', { name: '新增活動' }).click()
  await p.getByRole('heading', { name: '新增活動' }).waitFor()
  await p.getByRole('button', { name: '建立活動' }).click()
  check(await p.getByText('請填寫活動名稱').isVisible(), '沒填名稱不能建立')
  await p.getByLabel('活動名稱').fill(title)
  await p.getByLabel(/開始日期/).fill('2026-12-01'); await p.getByLabel(/結束日期/).fill('2026-11-01')
  await p.getByRole('button', { name: '建立活動' }).click()
  check(await p.getByText('結束日期不能早於開始日期').isVisible(), '日期顛倒會提醒')
  await p.getByLabel(/開始日期/).fill(''); await p.getByLabel(/結束日期/).fill('2099-12-31')
  await p.getByLabel(/共同說明/).fill('買洗衣機加購好禮\n第二行說明')
  await p.getByTestId('promo-file').setInputFiles([S + '/photos/p1.jpg', S + '/photos/p2.jpg'])
  check(await until(async () => (await p.locator('[data-img="new"]').count()) === 2), '選了 2 張圖片，顯示預覽')
  const pick = async (row, q, model) => {
    await p.locator(`[data-tier-row="${row}"]`).getByRole('button', { name: /選型號/ }).click()
    await p.getByLabel('搜尋要選擇的產品').fill(q); await p.getByRole('button', { name: '選擇 ' + model }).click()
    await p.getByRole('button', { name: '完成', exact: true }).click()
  }
  await pick(0, 's2220b', 'WD-S2220B'); await p.getByLabel('第 1 列贈品').fill('即享券 6000')
  await p.getByRole('button', { name: /新增一列/ }).click()
  await pick(1, 's2220cg', 'WD-S2220CG'); await p.getByLabel('第 2 列贈品').fill('即享券 5000')
  await p.getByRole('button', { name: /新增一列/ }).click()
  await pick(2, 's2220nv', 'WD-S2220NV'); await p.getByLabel('第 3 列贈品').fill('即享券 5000')
  check(await p.locator('[data-tier-row]').count() === 3, '對照表：3 列（型號 → 贈品）')
  await p.getByRole('button', { name: '建立活動' }).click()

  console.log('— 活動內容頁')
  await p.getByRole('heading', { name: title }).waitFor({ timeout: 60000 })
  check((await p.getByTestId('promo-body').innerText()).includes('第二行說明'), '說明保留換行')
  check(await p.locator('[data-promo-status="active"]').count() === 1, '狀態：進行中')
  const imgs = p.getByRole('button', { name: /放大第 \d+ 張活動圖片/ })
  check(await until(async () => (await imgs.count()) === 2 && (await p.locator('[aria-label="活動圖片"] img').evaluateAll((es) => es.filter((e) => e.complete && e.naturalWidth > 0).length)) === 2, 30000), '2 張圖片上傳後正常顯示')
  await imgs.first().click()
  check(await p.getByTestId('image-viewer').waitFor({ timeout: 5000 }).then(() => true, () => false), '點圖片全螢幕看圖')
  await p.goBack(); await until(async () => (await p.getByTestId('image-viewer').count()) === 0, 3000)

  // 雲端資料：圖片路徑在本人資料夾
  const mine = JSON.parse((await api(p, `/rest/v1/promotions?select=id,user_id,image_paths,model_codes,tiers&title=eq.${encodeURIComponent(title)}`)).body)
  const uid = mine[0]?.user_id
  check(mine.length === 1 && mine[0].image_paths.length === 2 && mine[0].image_paths.every((x) => x.startsWith(uid + '/')) && mine[0].model_codes.length === 3, '雲端：1 筆活動、2 張圖片在本人資料夾')
  check(JSON.stringify(mine[0].tiers.map((t) => [t.gift, t.models])) === JSON.stringify([['即享券 6000', ['WD-S2220B']], ['即享券 5000', ['WD-S2220CG', 'WD-S2220NV']]]), '贈品相同的列自動合併：' + JSON.stringify(mine[0].tiers))
  check((await p.getByRole('region', { name: '適用產品與贈品' }).innerText()).includes('即享券 6000'), '活動內容頁顯示完整對照表')
  const promoId = mine[0].id, paths = mine[0].image_paths

  console.log('— 產品知識庫與產品頁')
  await p.goto(URL + '#/catalog')
  const sec = p.getByRole('region', { name: '活動' })
  check(await until(async () => (await p.getByTestId('promo-summary').innerText()).includes(title)) && (await sec.locator(`[data-promo="${title}"]`).count()) === 0, '產品知識庫的活動平常收成一行摘要：' + (await p.getByTestId('promo-summary').innerText()))
  await p.getByTestId('promo-toggle').click()
  check(await until(async () => (await sec.locator(`[data-promo="${title}"]`).count()) === 1), '點開列出這個活動')
  const card = sec.locator(`[data-promo="${title}"]`)
  check((await card.getByTestId('tier-table').innerText()).includes('即享券 6000') && (await card.getByTestId('tier-table').innerText()).includes('S2220CG'), '卡片上直接看到「型號 → 贈品」，不用點進去')
  // 活動卡片上也有型號文字：只點產品清單裡的連結
  const productLink = (m) => p.locator('a[href^="#/catalog/"]:not([href*="/promo/"])').filter({ has: p.getByText(m, { exact: true }) }).first()
  await p.getByLabel('搜尋產品型號').fill('S2220B'); await productLink('WD-S2220B').click({ timeout: 60000 })
  check(await until(async () => (await p.getByRole('region', { name: '這個產品的活動' }).getByTestId('product-gift').innerText().catch(() => '')) === '即享券 6000'), 'WD-S2220B 產品頁一行顯示：活動名稱＋即享券 6000')
  await p.goto(URL + '#/catalog'); await p.getByLabel('搜尋產品型號').fill('S2220NV'); await p.getByText('WD-S2220NV', { exact: true }).first().click({ timeout: 60000 })
  check(await until(async () => (await p.getByRole('region', { name: '這個產品的活動' }).getByTestId('product-gift').innerText().catch(() => '')) === '即享券 5000'), 'WD-S2220NV 顯示自己的贈品：即享券 5000')
  await p.goto(URL + '#/catalog'); await p.getByLabel('搜尋產品型號').fill('S13VDW'); await p.getByText('WD-S13VDW', { exact: true }).first().click({ timeout: 60000 })
  await p.waitForTimeout(1500)
  check(await p.getByRole('region', { name: '這個產品的活動' }).count() === 0, '不適用的產品不顯示')

  console.log('— 其他帳號看不到')
  {
    const c2 = await browser.newContext({ ...devices['Pixel 7'] }); const q = await c2.newPage(); await login(q, 'b')
    check(JSON.parse((await api(q, `/rest/v1/promotions?select=id&id=eq.${promoId}`)).body).length === 0, '帳號 B 讀不到 A 的活動')
    const sign = await api(q, `/storage/v1/object/sign/promo-media/${paths[0]}`, { method: 'POST', body: JSON.stringify({ expiresIn: 60 }) })
    check(sign.status >= 400, `帳號 B 拿不到 A 的圖片網址（${sign.status}）`)
    const dl = await api(q, `/storage/v1/object/authenticated/promo-media/${paths[0]}`)
    check(dl.status >= 400, `帳號 B 下載不到 A 的圖片（${dl.status}）`)
    const up = await api(q, `/storage/v1/object/promo-media/${uid}/hack.jpg`, { method: 'POST', body: 'x', headers: { 'content-type': 'image/jpeg' } })
    check(up.status >= 400, `帳號 B 不能上傳到 A 的資料夾（${up.status}）`)
    const upd = await api(q, `/rest/v1/promotions?id=eq.${promoId}`, { method: 'PATCH', body: JSON.stringify({ title: 'hack' }), headers: { Prefer: 'return=representation' } })
    check(upd.body === '[]', '帳號 B 改不了 A 的活動')
    await c2.close()
  }

  console.log('— 編輯：改名稱、移除一張圖')
  await p.goto(URL + `#/catalog/promo/${promoId}`); await p.getByRole('button', { name: '編輯活動' }).click()
  await p.getByRole('heading', { name: '編輯活動' }).waitFor()
  await until(async () => (await p.locator('[data-img="saved"]').count()) === 2)
  await p.getByLabel('活動名稱').fill(title + '改')
  await p.getByRole('button', { name: '移除第 2 張圖片' }).click()
  await p.getByRole('button', { name: '儲存修改' }).click()
  await p.getByRole('heading', { name: title + '改' }).waitFor({ timeout: 30000 })
  check(await until(async () => (await p.getByRole('button', { name: /放大第 \d+ 張活動圖片/ }).count()) === 1), '剩 1 張圖片')
  const removed = await api(p, `/storage/v1/object/authenticated/promo-media/${paths[1]}`)
  check(removed.status >= 400, `移除的圖片檔也從雲端刪除（${removed.status}）`)

  console.log('— 刪除')
  await p.getByRole('button', { name: '編輯活動' }).click(); await p.getByRole('button', { name: '刪除這個活動' }).click()
  await p.getByRole('heading', { name: 'LG 產品知識庫' }).waitFor({ timeout: 30000 })
  check(await until(async () => !(await p.getByTestId('promo-summary').innerText()).includes(title)), '刪除後清單不再顯示')
  check(JSON.parse((await api(p, `/rest/v1/promotions?select=id&id=eq.${promoId}&deleted_at=is.null`)).body).length === 0, '雲端標記為已刪除')
  const gone = await api(p, `/storage/v1/object/authenticated/promo-media/${paths[0]}`)
  check(gone.status >= 400, `圖片檔也一併刪除（${gone.status}）`)

  console.log('\n結果：' + ok + ' 通過，' + bad + ' 失敗'); await browser.close(); process.exit(bad ? 1 : 0)
})().catch((e) => { console.error('FAIL', e.message.split('\n').slice(0, 6).join('\n')); process.exit(1) })
