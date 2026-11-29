/**
 * 產品圖片：imgbb 逾時時自動重試、只快取成功的圖片、清除舊版可能存了錯誤圖的快取
 * 使用正式產品知識庫（真實 imgbb 圖片，需要能連到 i.ibb.co）
 * 用法：node tests/e2e/images.cjs <工作資料夾>
 */
const { chromium, devices } = require('playwright')
const URL = 'http://localhost:4174/'
let ok = 0, bad = 0; const check = (c, m) => { c ? ok++ : bad++; console.log(c ? '✅' : '❌', m) }
const until = async (fn, ms = 10000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 300)) } return false }
async function login(p) {
  await p.goto(URL); await p.getByLabel('Email').fill('hsp-test-a@example.com'); await p.getByLabel('密碼').fill(process.env.HSP_TEST_A_PW)
  await p.getByRole('button', { name: '登入' }).click(); await p.getByRole('heading', { name: '場勘紀錄' }).waitFor({ timeout: 30000 })
}
async function openProduct(p, model) {
  await p.goto(URL + '#/catalog'); await p.getByLabel('搜尋產品型號').waitFor({ timeout: 30000 })
  await until(async () => (await p.getByText(model, { exact: true }).count()) > 0, 60000)
  await p.getByLabel('搜尋產品型號').fill(model.slice(-6)); await p.getByText(model, { exact: true }).first().click()
}
const imgs = (p) => p.locator('main img').evaluateAll((es) => es.map((e) => ({ src: e.src, w: e.naturalWidth, done: e.complete })))

;(async () => {
  const browser = await chromium.launch()

  console.log('— imgbb 逾時：自動重試後正常顯示（不經過 Service Worker）')
  {
    const ctx = await browser.newContext({ ...devices['Pixel 7'], serviceWorkers: 'block' })
    // 不寫死圖片網址（試算表可能換圖）：讓第一張 imgbb 圖片的第一次請求回應 504
    let target = null, failed = 0
    await ctx.route('https://i.ibb.co/**', (r) => {
      const id = r.request().url().split('/')[3]
      if (!target) target = id
      if (id !== target) return r.continue()
      return failed++ === 0 ? r.fulfill({ status: 504, contentType: 'text/html', body: '<html>504 Gateway Time-out</html>' }) : r.continue()
    })
    const p = await ctx.newPage(); await login(p); await openProduct(p, 'WD-S2220B')
    check(await until(async () => !!target && (await imgs(p)).some((i) => i.src.includes(target) && i.w > 0), 90000), `第一次 504，重試後顯示正常圖片（${target}）`)
    check(failed >= 2, `確實重試了（請求 ${failed} 次）`)
    await ctx.close()
  }

  console.log('— Service Worker：清除舊快取、只快取成功的圖片')
  {
    const ctx = await browser.newContext({ ...devices['Pixel 7'] })
    const p = await ctx.newPage(); await login(p)
    await until(async () => p.evaluate(() => !!navigator.serviceWorker.controller), 30000) || (await p.reload(), await until(async () => p.evaluate(() => !!navigator.serviceWorker.controller), 30000))
    // 模擬舊版：舊快取裡存了一張錯誤圖
    await p.evaluate(async () => {
      for (const n of ['product-images', 'product-images-v2']) { const c = await caches.open(n); await c.put('https://i.ibb.co/example/old.png', new Response('<html>504</html>', { status: 200, headers: { 'content-type': 'text/html' } })) }
    })
    check(await p.evaluate(async () => (await caches.has('product-images')) && (await caches.has('product-images-v2'))), '（模擬）舊快取（含存到錯誤網頁的 v2）存在')
    await p.reload(); await p.getByRole('heading', { name: '場勘紀錄' }).waitFor({ timeout: 30000 })
    check(await until(async () => !(await p.evaluate(async () => (await caches.has('product-images')) || (await caches.has('product-images-v2'))))), '開啟 App 後自動刪除舊快取（v1、v2）')
    await openProduct(p, 'WD-S2220B')
    check(await until(async () => (await imgs(p)).filter((i) => i.w > 0).length >= 2, 120000), '產品頁兩張圖片都正常顯示')
    const cached = await until(async () => p.evaluate(async () => { const c = await caches.open('product-images-v3'); return (await c.keys()).length >= 2 }), 30000)
    const entries = await p.evaluate(async () => { const c = await caches.open('product-images-v3'); return Promise.all((await c.keys()).map(async (k) => { const r = await c.match(k); return [k.url.split('/')[3], r.status, r.headers.get('content-type')] })) })
    check(cached && entries.every(([, s, t]) => s === 200 && /^image\//.test(t)), '新快取只存成功的圖片：' + JSON.stringify(entries))
    await ctx.close()
  }

  console.log('— App 內看圖：超大圖先縮小、縮放、滑動換圖、返回關閉')
  {
    const ctx = await browser.newContext({ ...devices['Pixel 7'] })
    const p = await ctx.newPage(); await login(p); await openProduct(p, 'WD-S2220B')
    const thumbs = p.getByRole('button', { name: /放大第 \d+ 張圖片/ })
    await until(async () => (await thumbs.count()) > 0, 60000)
    const n = await thumbs.count()
    const srcs = await p.locator('main img').evaluateAll((es) => es.map((e) => e.getAttribute('src')))
    check(new Set(srcs).size === srcs.length, `縮圖不重複（${n} 張）`)
    const url0 = p.url()
    // 找到最大的那張（4181×7500）
    const big = srcs.findIndex((u) => /pjnZM1Y8|QjTKM5jg/.test(u || ''))
    await thumbs.nth(big >= 0 ? big : 0).click()
    const v = p.getByTestId('image-viewer')
    check(await v.waitFor({ timeout: 5000 }).then(() => true, () => false), '點縮圖在 App 內開啟看圖（沒有跳到網頁）')
    check(p.url() === url0 && (await ctx.pages()).length === 1, '沒有開新分頁、網址不變')
    const vimg = v.locator('img')
    check(await until(async () => (await vimg.count()) > 0 && (await vimg.evaluate((e) => e.complete && e.naturalWidth > 0)), 90000), '圖片有顯示出來')
    if (big >= 0) {
      const info = await vimg.evaluate((e) => ({ w: e.naturalWidth, h: e.naturalHeight, scaled: e.dataset.scaled }))
      check(info.scaled === '1' && info.w * info.h <= 12e6 && info.w > 2000, `超大圖已縮成手機畫得出的大小：${info.w}×${info.h}`)
    }
    const stage = p.getByTestId('viewer-stage'); const box = await stage.boundingBox()
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2
    const tap = async () => { await p.mouse.click(cx, cy); await p.waitForTimeout(120); await p.mouse.click(cx, cy) }
    await tap(); await p.waitForTimeout(600)
    check(Number(await stage.getAttribute('data-scale')) > 2, '點兩下放大：' + (await stage.getAttribute('data-scale')))
    // 放大後拖曳不會換圖
    const c0 = await p.getByTestId('viewer-count').textContent()
    await p.mouse.move(cx, cy); await p.mouse.down(); await p.mouse.move(cx - 150, cy, { steps: 6 }); await p.mouse.up(); await p.waitForTimeout(600)
    check((await p.getByTestId('viewer-count').textContent()) === c0, '放大時拖曳是移動圖片，不會換圖')
    await tap(); await p.waitForTimeout(600)
    check(Number(await stage.getAttribute('data-scale')) === 1, '再點兩下還原')
    if (n > 1) {
      const before = await p.getByTestId('viewer-count').textContent()
      const dir = before.startsWith(String(n)) ? 1 : -1
      await p.mouse.move(cx, cy); await p.mouse.down(); await p.mouse.move(cx + dir * 160, cy, { steps: 6 }); await p.mouse.up()
      check(await until(async () => (await p.getByTestId('viewer-count').textContent()) !== before, 3000), `左右滑動換圖：${before} → ${await p.getByTestId('viewer-count').textContent()}`)
    }
    await p.goBack()
    check(await until(async () => (await v.count()) === 0, 3000), '按手機返回鍵：關閉看圖')
    check(await p.getByRole('button', { name: /放大第 1 張圖片/ }).isVisible(), '關閉後仍停在產品頁')
    await thumbs.first().click(); await v.waitFor()
    await p.getByRole('button', { name: '關閉' }).click()
    check(await until(async () => (await v.count()) === 0, 3000) && p.url() === url0, '按 × 關閉看圖')
    await ctx.close()
  }

  console.log('\n結果：' + ok + ' 通過，' + bad + ' 失敗'); await browser.close(); process.exit(bad ? 1 : 0)
})().catch((e) => { console.error('FAIL', e.message.split('\n').slice(0, 6).join('\n')); process.exit(1) })
