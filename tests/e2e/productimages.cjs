/**
 * 產品圖片（App 內上傳）：一鍵把試算表（imgbb）圖片搬進 App → 產品頁顯示 → 離線也能看 →
 * 新增（套用到多個型號）、調整順序、從型號移除、從已上傳的圖片加入 → 其他帳號看不到
 * 使用真實 Supabase（測試帳號 A／B）；imgbb 的請求改回傳本機測試圖片；開始與結束都清除 A 的產品圖片
 * 用法：node tests/e2e/productimages.cjs <工作資料夾>（需要 <工作資料夾>/photos/p1.jpg～p3.jpg）
 */
const { chromium, devices } = require('playwright')
const fs = require('fs')
const S = process.argv[2]; const URL = 'http://localhost:4174/'
const SB = 'https://kmcnowfjzrppntgktyjq.supabase.co'
let ok = 0, bad = 0; const check = (c, m) => { c ? ok++ : bad++; console.log(c ? '✅' : '❌', m) }
const until = async (fn, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 300)) } return false }
const PHOTOS = ['p1.jpg', 'p2.jpg', 'p3.jpg'].map((f) => fs.readFileSync(S + '/photos/' + f))
async function login(p, who = 'a') {
  await p.goto(URL); await p.getByLabel('Email').fill(`hsp-test-${who}@example.com`); await p.getByLabel('密碼').fill(who === 'a' ? process.env.HSP_TEST_A_PW : process.env.HSP_TEST_B_PW)
  await p.getByRole('button', { name: '登入' }).click(); await p.getByRole('heading', { name: '場勘紀錄' }).waitFor({ timeout: 30000 })
}
const api = (p, path, opts = {}) => p.evaluate(async ([SB, KEY, path, opts]) => {
  const k = Object.keys(localStorage).find((x) => x.includes('auth-token')); const t = JSON.parse(localStorage.getItem(k)).access_token
  const r = await fetch(SB + path, { ...opts, headers: { apikey: KEY, Authorization: 'Bearer ' + t, 'content-type': 'application/json', ...(opts.headers || {}) } })
  return { status: r.status, body: await r.text() }
}, [SB, process.env.HSP_ANON_KEY, path, opts])
const rows = async (p) => JSON.parse((await api(p, '/rest/v1/product_images?select=id,user_id,model_codes,path,source_url,sort_order&deleted_at=is.null')).body)
async function cleanup(p) {
  const rs = await rows(p)
  if (!rs.length) return
  await api(p, '/rest/v1/product_images?deleted_at=is.null', { method: 'PATCH', body: JSON.stringify({ deleted_at: new Date().toISOString() }) })
  await api(p, '/storage/v1/object/product-media', { method: 'DELETE', body: JSON.stringify({ prefixes: rs.map((r) => r.path) }) })
}
const openProduct = async (p, model, text = model) => {
  await p.goto(URL + '#/catalog'); await p.getByLabel('搜尋產品型號').fill(model.slice(-6))
  await p.getByText(text, { exact: typeof text === 'string' }).first().click({ timeout: 60000 })
}

;(async () => {
  const browser = await chromium.launch()
  const ctx = await browser.newContext({ ...devices['Pixel 7'] })
  // imgbb 圖片改回傳本機測試圖片（依網址固定對應一張）
  await ctx.route('https://i.ibb.co/**', (r) => {
    const u = r.request().url(); let h = 0; for (const ch of u) h = (h * 31 + ch.charCodeAt(0)) >>> 0
    r.fulfill({ status: 200, contentType: 'image/jpeg', headers: { 'access-control-allow-origin': '*' }, body: PHOTOS[h % 3] })
  })
  const p = await ctx.newPage(); p.on('pageerror', (e) => console.log('[JS error]', e.message)); p.on('dialog', (d) => d.accept())
  await login(p)
  await cleanup(p)
  try {
    console.log('— 一鍵把試算表圖片搬進 App')
    await p.goto(URL + '#/catalog'); await p.reload()
    const banner = p.getByTestId('migrate-images')
    check(await until(async () => (await banner.count()) === 1, 60000), '產品知識庫提示：試算表還有圖片在 imgbb')
    const n = Number(await p.getByTestId('migrate-count').innerText())
    check(n >= 3, `需要搬的圖片：${n} 張`)
    await banner.getByRole('button', { name: /搬進 App/ }).click()
    check(await until(async () => (await p.getByTestId('migrate-count').count()) === 0, 180000), '搬完後提示消失')
    const rs = await rows(p)
    const uid = rs[0]?.user_id
    check(rs.length === n && rs.every((r) => r.source_url && r.path.startsWith(uid + '/')), `雲端：${rs.length} 張，都記住原網址、放在本人資料夾`)
    const shared = rs.reduce((a, b) => (b.model_codes.length > a.model_codes.length ? b : a))
    check(shared.model_codes.length > 3, `共用圖片只存一份，套用到 ${shared.model_codes.length} 個型號`)
    await p.getByRole('button', { name: /搬進 App/ }).count().then(async (c) => { if (c) { await p.reload() } })
    check(await until(async () => (await p.getByTestId('migrate-images').count()) === 0, 10000), '重新整理後不再提示（不會重複搬）')

    console.log('— 產品頁顯示 App 圖片、離線也能看')
    await openProduct(p, 'WD-S2220B')
    const media = p.locator('[aria-label="產品圖片"] img[data-media]')
    const expected = rs.filter((r) => r.model_codes.includes('WD-S2220B')).length
    check(await until(async () => (await media.count()) === expected && (await media.evaluateAll((es) => es.every((e) => e.complete && e.naturalWidth > 0)))), `WD-S2220B 顯示 ${expected} 張 App 圖片`)
    check(await p.locator('[aria-label="產品圖片"] img:not([data-media])').count() === 0, '搬過的 imgbb 圖片不重複顯示')
    await p.getByRole('button', { name: '放大第 1 張圖片' }).click()
    check(await p.getByTestId('image-viewer').waitFor({ timeout: 8000 }).then(() => true, () => false), '點圖片全螢幕看圖')
    await p.goBack()
    const productUrl = p.url()
    await ctx.setOffline(true)
    await p.goto(productUrl).catch(() => {}); await p.reload().catch(() => {})
    check(await until(async () => (await media.count()) === expected && (await media.evaluateAll((es) => es.every((e) => e.complete && e.naturalWidth > 0)))), '離線重新開啟：圖片仍正常顯示（手機快取）')
    await ctx.setOffline(false)

    console.log('— 新增圖片並套用到其他型號')
    await p.goto(productUrl); await p.getByRole('button', { name: '管理圖片' }).click()
    await p.getByRole('heading', { name: '管理圖片' }).waitFor()
    await p.getByTestId('product-file').setInputFiles(S + '/photos/p3.jpg')
    check(await until(async () => (await p.locator('[data-new-image]').count()) === 1), '選圖後顯示預覽')
    await p.getByRole('button', { name: /也套用到其他型號/ }).click()
    await p.getByLabel('搜尋要選擇的產品').fill('s2220cg'); await p.getByRole('button', { name: '選擇 WD-S2220CG' }).click()
    await p.getByRole('button', { name: '完成', exact: true }).click()
    check((await p.getByRole('region', { name: '新增圖片' }).innerText()).includes('WD-S2220CG'), '套用對象：WD-S2220B、WD-S2220CG')
    await p.getByRole('button', { name: '上傳 1 張圖片' }).click()
    const items = p.getByRole('region', { name: '這個型號的圖片' }).locator('[data-media-item]')
    check(await until(async () => (await items.count()) === expected + 1, 60000), `上傳後這個型號有 ${expected + 1} 張`)
    const newRow = (await rows(p)).find((r) => !r.source_url)
    check(newRow && newRow.model_codes.join(',') === 'WD-S2220B,WD-S2220CG', '新圖片同時套用兩個型號')

    console.log('— 調整順序、移除')
    const lastId = await items.last().getAttribute('data-media-item')
    await p.getByRole('button', { name: `第 ${expected + 1} 張往前` }).click()
    check(await until(async () => (await items.nth(expected - 1).getAttribute('data-media-item')) === lastId), '最後一張往前移一格')
    await p.getByRole('button', { name: `移除第 ${expected} 張圖片` }).click()
    check(await until(async () => (await items.count()) === expected), '從 WD-S2220B 移除')
    check(await until(async () => (await rows(p)).find((r) => r.id === newRow.id)?.model_codes.join(',') === 'WD-S2220CG'), '圖片仍保留在 WD-S2220CG')

    console.log('— 從已上傳的圖片加入（冷氣原本沒有圖片）')
    await openProduct(p, 'LSU22DHST', /^LSU22DHST\/LSN22DDHST/)
    await p.getByRole('button', { name: '新增圖片' }).click(); await p.getByRole('heading', { name: '管理圖片' }).waitFor()
    await p.getByRole('button', { name: /從已上傳的圖片加入/ }).click()
    await p.getByRole('list', { name: '已上傳的圖片' }).getByRole('button').first().click()
    check(await until(async () => (await p.getByRole('region', { name: '這個型號的圖片' }).locator('[data-media-item]').count()) === 1), '加入後冷氣有 1 張圖片')

    console.log('— 其他帳號看不到')
    {
      const c2 = await browser.newContext({ ...devices['Pixel 7'] }); const q = await c2.newPage(); await login(q, 'b')
      check((await rows(q)).length === 0, '帳號 B 讀不到 A 的產品圖片')
      const dl = await api(q, `/storage/v1/object/authenticated/product-media/${newRow.path}`)
      check(dl.status >= 400, `帳號 B 下載不到 A 的圖片檔（${dl.status}）`)
      await c2.close()
    }
  } catch (e) {
    check(false, '測試中斷：' + e.message.split('\n')[0])
  } finally {
    await cleanup(p).catch(() => {})
    check((await rows(p)).length === 0, '清除測試資料')
    console.log('\n結果：' + ok + ' 通過，' + bad + ' 失敗'); await browser.close(); process.exit(bad ? 1 : 0)
  }
})().catch((e) => { console.error('FAIL', e.message.split('\n').slice(0, 6).join('\n')); process.exit(1) })
