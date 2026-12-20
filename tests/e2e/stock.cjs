/**
 * 集雅社到貨：底部分頁、到貨頁（圖表、搜尋、明細）、產品頁到貨卡片、權限與登出清除
 * - 測試帳號 A 不在白名單：真實後端必須回「沒有權限」，且讀不到任何資料
 * - 有權限的畫面用攔截的「假資料」測試（不使用真實庫存資料）
 * 用法：node tests/e2e/stock.cjs <工作資料夾>
 */
const { chromium, devices } = require('playwright')
const S = process.argv[2]; const URL = 'http://localhost:4174/'
let ok = 0, bad = 0; const check = (c, m) => { c ? ok++ : bad++; console.log(c ? '✅' : '❌', m) }
const until = async (fn, ms = 10000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 250)) } return false }
const iso = (d) => d.toISOString().slice(0, 10)
const day = (n) => iso(new Date(Date.now() + n * 86400000))
async function login(p) {
  await p.goto(URL); await p.getByLabel('Email').fill('hsp-test-a@example.com'); await p.getByLabel('密碼').fill(process.env.HSP_TEST_A_PW)
  await p.getByRole('button', { name: '登入' }).click(); await p.getByRole('heading', { name: '場勘紀錄' }).waitFor({ timeout: 30000 })
}
const WEEKS = [day(4), day(11), day(18), day(25), day(32)]
const FIX = [
  { model_code: 'WD-S2220B', status: '正常', prev_status: '正常', next_ship_date: null, arrivals: [5, 0, 12, 0, 1] },
  { model_code: 'OLED65C6PTA', status: '暫停', next_ship_date: day(20), arrivals: [0, 26, 0, 23, 21] },
  { model_code: 'DD181MWE0', status: '停產', prev_status: '暫停', next_ship_date: null, arrivals: [0, 0, 0, 0, 0] }, // 本週變停產,
  { model_code: 'LSU22DHST', status: '正常', next_ship_date: null, arrivals: [0, 0, 3, 0, 0] },
  { model_code: 'LSN22DDHST', status: '暫停', prev_status: '停產', next_ship_date: day(9), arrivals: [0, 13, 0, 0, 0] },
]
async function grant(ctx, reportDate) {
  await ctx.route('**/rest/v1/rpc/is_stock_reader', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: 'true' }))
  await ctx.route('**/rest/v1/stock_snapshots*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: '11111111-1111-1111-1111-111111111111', report_date: reportDate, week_dates: WEEKS, prev_report_date: day(-10) }]) }))
  await ctx.route('**/rest/v1/stock_items*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(FIX) }))
}

;(async () => {
  const browser = await chromium.launch()

  console.log('— 沒有權限的帳號（真實後端）')
  {
    const ctx = await browser.newContext({ ...devices['Pixel 7'] }); const p = await ctx.newPage()
    await p.goto(URL); await p.getByLabel('Email').waitFor({ timeout: 30000 })
    check(await p.getByText('建立新帳號').count() === 0, '登入頁沒有「建立新帳號」')
    await p.goto(URL + '#/signup'); await p.waitForTimeout(500)
    check(await p.getByRole('button', { name: '註冊' }).count() === 0, '直接開註冊網址也沒有註冊頁')
    await login(p)
    const tabs = p.getByRole('navigation', { name: '主選單' })
    check(await tabs.getByRole('button').count() === 3, '底部有三個分頁：場勘、產品、到貨')
    await tabs.getByRole('button', { name: '集雅社到貨' }).click()
    check(await until(async () => (await p.getByTestId('stock-denied').count()) === 1, 20000), '測試帳號不在白名單 → 顯示沒有權限')
    check(await p.getByTestId('stock-list').count() === 0, '不顯示任何到貨資料')
    await ctx.close()
  }

  console.log('— 有權限（攔截的假資料）')
  const ctx = await browser.newContext({ ...devices['Pixel 7'] }); await grant(ctx, day(-3))
  const p = await ctx.newPage(); p.on('pageerror', (e) => console.log('[JS error]', e.message))
  await login(p)
  const tabs = p.getByRole('navigation', { name: '主選單' })
  check(await p.getByRole('button', { name: '新增場勘' }).isVisible(), '場勘分頁：新增場勘按鈕在分頁上方，沒有被擋住')
  const nb = await p.getByRole('button', { name: '新增場勘' }).boundingBox(), tb = await tabs.boundingBox()
  check(nb.y + nb.height <= tb.y + 1, '新增場勘按鈕不與底部分頁重疊')
  await tabs.getByRole('button', { name: '集雅社到貨' }).click()
  await p.getByRole('heading', { name: '集雅社到貨' }).waitFor()
  const list = p.getByTestId('stock-list')
  console.log('— 版面：搜尋框在最上方、醒目、捲動時固定')
  const search = p.getByLabel('搜尋到貨型號')
  await search.waitFor()
  const sb = await search.boundingBox()
  check(sb.y < 140, '搜尋框在畫面上方（y=' + Math.round(sb.y) + '）')
  check(await search.evaluate((e) => getComputedStyle(e).borderTopWidth !== '0px' && getComputedStyle(e).backgroundColor !== 'rgba(0, 0, 0, 0)'), '搜尋框有外框與底色')
  check((await p.getByTestId('stock-source').innerText()).includes('庫存表'), '標題列顯示庫存表日期')
  const rowY = await Promise.all([p.getByRole('group', { name: '產品分類' }).boundingBox(), p.getByRole('group', { name: '顯示範圍' }).boundingBox()])
  check(Math.abs(rowY[0].y + rowY[0].height / 2 - (rowY[1].y + rowY[1].height / 2)) < 12, '分類與「有到貨／全部」在同一排')
  await p.mouse.wheel(0, 900); await p.waitForTimeout(600)
  const sb2 = await search.boundingBox()
  check(sb2.y >= 0 && sb2.y < 40 && await search.isVisible(), '往下捲動後搜尋框仍固定在頂端（y=' + Math.round(sb2.y) + '）')
  await p.mouse.wheel(0, -2000); await p.waitForTimeout(400)
  await search.fill('s2220')
  check(await p.getByRole('button', { name: '清除搜尋' }).isVisible(), '輸入後出現清除按鈕')
  await p.getByRole('button', { name: '清除搜尋' }).click()
  check((await search.inputValue()) === '' && (await p.getByRole('button', { name: '清除搜尋' }).count()) === 0, '按 × 清除搜尋')
  await p.screenshot({ path: S + '/stock-layout.png' })
  check(await until(async () => (await list.locator('[data-group]').count()) === 3), '有到貨的型號依分類分成 3 組（停產無到貨的不列）')
  const groups = await list.locator('[data-group]').evaluateAll((es) => es.map((e) => e.dataset.group))
  check(JSON.stringify(groups) === '["tv","ac","washer"]', '分類順序固定（電視、冷氣、洗衣機）：' + JSON.stringify(groups))
  check(await list.locator('li').count() === 0 && (await list.locator('[data-open="1"]').count()) === 0, '分類預設全部收合')
  const acHead = list.locator('[data-group="ac"] > button')
  check((await acHead.getByTestId('group-summary').innerText()).replace(/\s+/g, '') === '2款・共16台', '收合時標題仍顯示款數與合計台數')
  const acSums = await acHead.locator('[data-q]').evaluateAll((es) => es.map((e) => Number(e.dataset.q)))
  check(JSON.stringify(acSums) === '[0,13,3,0,0]', '收合時標題顯示該分類各週到貨格子：' + JSON.stringify(acSums))
  await acHead.click()
  check(await until(async () => (await list.locator('[data-group="ac"] li').count()) === 2) && (await list.locator('li').count()) === 2, '點「冷氣」標題只展開冷氣 2 款')
  check((await list.locator('[data-group="ac"] li').first().getAttribute('data-model')) === 'LSN22DDHST', '分類內依最快到貨排序')
  await acHead.click()
  check(await until(async () => (await list.locator('li').count()) === 0), '再點一次收合')
  await p.getByRole('button', { name: '全部展開' }).click()
  check(await until(async () => (await list.locator('li').count()) === 4), '「全部展開」顯示 4 款')
  await p.getByRole('button', { name: '全部收合' }).click()
  check(await until(async () => (await list.locator('li').count()) === 0), '「全部收合」')
  const chips = await p.getByRole('group', { name: '產品分類' }).getByRole('button').allInnerTexts()
  check(JSON.stringify(chips) === '["所有分類 4","電視 1","冷氣 2","洗衣機 1"]', '分類按鈕只列有到貨的分類：' + JSON.stringify(chips))
  await p.getByRole('group', { name: '產品分類' }).getByRole('button', { name: '冷氣 2' }).click()
  check(await until(async () => (await list.locator('li').count()) === 2), '點「冷氣」只顯示冷氣 2 款')
  check((await p.getByTestId('stock-total').innerText()) === '共 16 台' && (await p.getByRole('region', { name: '各週到貨總量' }).innerText()).includes('冷氣'), '圖表改為冷氣的各週總量')
  await p.getByRole('group', { name: '產品分類' }).getByRole('button', { name: '所有分類 4' }).click()
  await until(async () => (await list.locator('[data-group]').count()) === 3)
  await p.getByRole('button', { name: '全部展開' }).click(); await until(async () => (await list.locator('li').count()) === 4)
  check((await p.getByTestId('stock-total').innerText()) === '共 104 台', '總計：' + (await p.getByTestId('stock-total').innerText()))
  const bars = await p.getByRole('region', { name: '各週到貨總量' }).locator('[data-week]').evaluateAll((es) => es.map((e) => Number(e.dataset.q)))
  check(JSON.stringify(bars) === JSON.stringify([5, 39, 15, 23, 22]), '各週總量直條圖：' + JSON.stringify(bars))
  check(await p.getByTestId('stock-stale').count() === 0, '3 天前的庫存表不提醒過期')
  const a100 = list.locator('[data-model="OLED65C6PTA"]')
  check((await a100.innerText()).includes('暫停') && (await a100.innerText()).includes('最快'), '每列顯示狀態文字與最快到貨')
  const cells = await a100.locator('[data-q]').evaluateAll((es) => es.map((e) => e.className.includes('bg-[#67e8f9]') ? 'on' : 'off'))
  check(JSON.stringify(cells) === '["off","on","off","on","on"]', '格子：有到貨才亮 ' + JSON.stringify(cells))
  console.log('— 本週變停產')
  const eol = p.getByTestId('stock-new-eol')
  check(await eol.isVisible() && (await eol.innerText()).includes('本週變停產 1 款'), '提示「本週變停產 1 款」')
  check((await eol.locator('li').count()) === 0 && (await eol.boundingBox()).height < 60, '預設只佔一行（型號收合）')
  await eol.getByRole('button', { name: /本週變停產/ }).click()
  check((await eol.locator('li').count()) === 1 && (await eol.innerText()).includes('DD181MWE0') && (await eol.innerText()).includes('上週暫停'), '只列 DD181MWE0（上週暫停）；本來就停產、或停產變暫停的不列')
  check(await list.getByTestId('new-eol').count() === 0, '有到貨清單中沒有誤標「本週停產」')
  await eol.getByRole('button', { name: /DD181MWE0/ }).click()
  check(await until(async () => (await list.locator('li').count()) === 1) && (await list.locator('[data-model="DD181MWE0"]').getByTestId('new-eol').count()) === 1, '點提示 → 搜尋到該型號，列上有「本週停產」標籤')
  check(await until(async () => ((await p.getByTestId('stock-detail').innerText().catch(() => '')).includes('本週起停產（上週還是暫停）'))), '自動展開明細並說明上週狀態')
  check(await eol.count() === 0, '搜尋時頂端提示收起')
  await p.screenshot({ path: S + '/stock-eol.png' })
  await p.getByLabel('搜尋到貨型號').fill('')
  await until(async () => (await eol.count()) === 1)

  await p.getByRole('button', { name: /^全部 \d/ }).click()
  check(await until(async () => (await list.locator('[data-group]').count()) === 4), '切換「全部」：多了沒有到貨的分類（共 4 組）')
  await p.getByRole('button', { name: '全部展開' }).click()
  check(await until(async () => (await list.locator('li').count()) === 5), '展開後共 5 個型號')
  check(await p.getByRole('group', { name: '產品分類' }).getByRole('button', { name: '除濕機 1' }).count() === 1, '「全部」範圍出現沒有到貨的除濕機分類')
  await p.getByLabel('搜尋到貨型號').fill('s2220')
  check(await until(async () => (await list.locator('li').count()) === 1), '搜尋 s2220 找到 WD-S2220B（不分大小寫、可省略連字號）')
  await list.locator('li').first().getByRole('button').click()
  const det = p.getByTestId('stock-detail')
  check(await det.isVisible() && (await det.innerText()).includes('18 台'), '點一列：顯示直條圖與合計 18 台')
  await p.getByLabel('搜尋到貨型號').fill('zzz')
  check(await until(async () => (await p.getByText('庫存表中沒有「zzz」').count()) === 1), '搜尋不到時明確提示')
  await p.screenshot({ path: S + '/stock-1.png', fullPage: true })

  console.log('— 產品頁的到貨卡片')
  await tabs.getByRole('button', { name: 'LG 產品知識庫' }).click()
  await p.getByLabel('搜尋產品型號').fill('S2220B'); await p.getByText('WD-S2220B', { exact: true }).first().click({ timeout: 60000 })
  const card = p.getByRole('region', { name: '集雅社到貨' })
  check(await until(async () => (await card.count()) === 1, 15000) && (await card.innerText()).includes('最快'), '產品頁顯示該型號到貨')
  check(await tabs.count() === 0, '產品細節頁隱藏底部分頁')
  await p.goto(URL + '#/catalog'); await p.getByLabel('搜尋產品型號').fill('LSU22DHST'); await p.getByText(/^LSU22DHST\/LSN22DDHST/).first().click({ timeout: 60000 })
  check(await until(async () => (await card.locator('[data-stock-model]').count()) === 2), '冷氣「室外機/室內機」各自顯示到貨')
  check(await card.getByTestId('new-eol').count() === 0, '停產變暫停的型號不標「本週停產」')
  await p.goto(URL + '#/catalog'); await p.getByLabel('搜尋產品型號').fill('DD181MWE0'); await p.getByText('DD181MWE0', { exact: true }).first().click({ timeout: 60000 })
  check(await until(async () => (await card.getByTestId('new-eol').count()) === 1, 15000) && (await card.getByTestId('new-eol-note').innerText()).includes('庫存表還是暫停'), '產品頁到貨卡片：標「本週停產」並說明上週狀態')

  console.log('— 登出清除到貨資料')
  const cached = () => p.evaluate(() => new Promise((res) => { const r = indexedDB.open('home-survey-pro'); r.onsuccess = () => { const q = r.result.transaction('meta').objectStore('meta').get('stock:cache'); q.onsuccess = () => res(!!q.result) } }))
  check(await cached(), '登入時有本機快取')
  await p.goto(URL + '#/settings'); p.on('dialog', (d) => d.accept()); await p.getByRole('button', { name: '登出' }).click()
  await p.getByLabel('Email').waitFor({ timeout: 20000 })
  check(!(await cached()), '登出後本機不留到貨資料')
  await ctx.close()

  console.log('— 超過 8 天沒有新庫存表')
  {
    const c2 = await browser.newContext({ ...devices['Pixel 7'] }); await grant(c2, day(-10))
    const q = await c2.newPage(); await login(q); await q.goto(URL + '#/stock')
    check(await until(async () => (await q.getByTestId('stock-stale').count()) === 1), '顯示「已經 10 天沒有新的庫存表」提醒')
    check(((await q.getByTestId('stock-stale').textContent()) ?? '').includes('LG庫存表補匯入'), '提醒告訴使用者把檔案放進雲端資料夾')
    await c2.close()
  }

  console.log('\n結果：' + ok + ' 通過，' + bad + ' 失敗'); await browser.close(); process.exit(bad ? 1 : 0)
})().catch((e) => { console.error('FAIL', e.message.split('\n').slice(0, 6).join('\n')); process.exit(1) })
