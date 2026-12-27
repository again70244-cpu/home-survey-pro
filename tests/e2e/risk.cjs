/**
 * 貨況頁的到貨判斷：清單燈號、篩選（缺貨、紅燈）、搜尋、通路、點開型號（同一張卡片：各週到貨＋答案框、流程、兩格數字、補充）、
 * 上傳集雅社出貨狀況（只在本機）、匯出 CSV／Excel、權限與登出清除
 * - 測試帳號 A 不在白名單：真實後端必須回「沒有權限」
 * - 有權限的畫面用攔截的「假資料」測試（不使用真實庫存資料）
 * 用法：node tests/e2e/risk.cjs <工作資料夾>
 */
const { chromium, devices } = require('playwright')
const fs = require('fs')
const path = require('path')
const { zipSync, strToU8, unzipSync, strFromU8 } = require('fflate')
const S = process.argv[2]; const URL = 'http://localhost:4174/'
let ok = 0, bad = 0; const check = (c, m) => { c ? ok++ : bad++; console.log(c ? '✅' : '❌', m) }
const until = async (fn, ms = 10000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 250)) } return false }
async function login(p) {
  await p.goto(URL); await p.getByLabel('Email').fill('hsp-test-a@example.com'); await p.getByLabel('密碼').fill(process.env.HSP_TEST_A_PW)
  await p.getByRole('button', { name: '登入' }).click(); await p.getByRole('heading', { name: '場勘紀錄' }).waitFor({ timeout: 30000 })
}

// ---- 假資料（與單元測試同一個情境） ----
const HB = 'WT-SD250HB', HW = 'WT-SD250HW'
const model = (m, o) => ({ model: m, m: null, inv: null, plan: null, res: {}, jys: null, ch: {}, invd: {}, ...o })
const main = (o) => ({ status: '暫停', stock: 0, dept: 0, next_ship: null, pending: 0, ordered: 0, ratio_m: null, ratio_n: null, weekly: 0, resupply: null, alloc: [0, 0, 0, 0, 0], ...o })
const PREV = {
  report_date: '2026-11-28', sheet_date: '2026-11-28', week_dates: ['2026-12-05', '2026-12-12', '2026-12-19', '2026-12-26', '2027-01-02'],
  models: [
    model(HB, { m: main({ dept: 40, next_ship: '2026-12-12', ordered: 132, alloc: [233, 148, 0, 0, 0] }), inv: { avail: 0, cy: 0, sea: 288, w: [288, 0, 0, 0, 0], noeta: 0, po: 217 } }),
    model(HW, { m: main({ stock: 100, next_ship: '2026-12-19', alloc: [10, 0, 0, 0, 0] }), inv: { avail: 100, cy: 0, sea: 210, w: [210, 0, 0, 0, 0], noeta: 0, po: 37 } }),
  ],
}
const CUR = {
  report_date: '2026-12-12', sheet_date: '2026-12-12', week_dates: ['2026-12-19', '2026-12-26', '2027-01-06', '2027-01-09', '2027-01-16'],
  models: [
    model(HB, {
      m: main({ dept: 134, next_ship: '2027-01-06', ordered: 140, alloc: [102, 0, 0, 0, 0] }),
      inv: { avail: 0, cy: 0, sea: 210, w: [210, 0, 0, 0, 0], noeta: 0, po: 7 },
      res: { 'ONE TIME OBS': 143, 百貨: 134, 全國: 29, 台中營銷處: 24, 高屏營銷處: 3, 台北營銷處: 2, 嘉南營銷處: 1, ONLINE: 1, 燦坤: 1 },
      jys: { total: 37, stock: 1, display: 36, transit: 75, orders: 233, deduct: 236, overdue: 95, months: [['本月未逾期受訂量', 53], ['一月受訂量', 22]] },
      ch: { 集雅社: { short: 86, pending: 2 }, 秀翔: { short: 26, pending: 2 } },
      invd: { 集雅社: { '2026-12-04': 74, '2026-12-10': 1 } },
    }),
    model(HW, {
      m: main({ stock: 145, next_ship: '2027-01-06', alloc: [11, 0, 0, 0, 0] }),
      inv: { avail: 145, cy: 0, sea: 0, w: [0, 0, 0, 0, 0], noeta: 0, po: 37 }, res: { 百貨: 6 },
      jys: { total: 90, stock: 49, display: 41, transit: 0, orders: 82, deduct: 87, overdue: 14, months: [['本月未逾期受訂量', 27]] },
      ch: { 集雅社: { short: 2, pending: 0 } },
    }),
    model('LSN22DDHST', { m: main({ status: '正常' }), inv: { avail: 50, cy: 0, sea: 0, w: [0, 0, 0, 0, 0], noeta: 0, po: 0 } }), // 沒有風險：不列出
  ],
}
const ORDERS = [
  { order_key: '1128769968-80', model_code: HB, channel: '集雅社', qty: 26, sub_status: 'Back Only', state: '已有訂單', order_date: '2026-10-07', appointment_date: null, promised_dates: ['2026-12-15', '2026-12-18'], promised_reports: ['2026-11-28', '2026-12-12'] },
  { order_key: '1130182612-100', model_code: HB, channel: '集雅社', qty: 60, sub_status: 'Back Only', state: '已有訂單', order_date: '2026-11-06', appointment_date: null, promised_dates: ['2026-12-18'], promised_reports: ['2026-12-12'] },
  { order_key: '1130129625-10', model_code: HB, channel: '秀翔', qty: 10, sub_status: 'Back Only', state: '已有訂單', order_date: '2026-11-05', appointment_date: null, promised_dates: ['2026-12-15'], promised_reports: ['2026-12-12'] },
]
async function grant(ctx) {
  const j = (r, body) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  await ctx.route('**/rest/v1/rpc/is_stock_reader', (r) => j(r, true))
  await ctx.route('**/rest/v1/stock_snapshots*', (r) => j(r, [{ id: '11111111-1111-1111-1111-111111111111', report_date: '2026-12-12', week_dates: CUR.week_dates, prev_report_date: '2026-12-05' }]))
  await ctx.route('**/rest/v1/stock_items*', (r) => j(r, [{ model_code: HB, status: '暫停', next_ship_date: '2027-01-06', arrivals: [102, 0, 0, 0, 0] }]))
  await ctx.route('**/rest/v1/risk_snapshots*', (r) => j(r, [CUR, PREV]))
  await ctx.route('**/rest/v1/risk_orders*', (r) => j(r, ORDERS))
}

// ---- 測試用「集雅社出貨狀況」Excel ----
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const col = (i) => String.fromCharCode(65 + i)
function xlsx(sheets) {
  const files = {}
  sheets.forEach((sh, n) => {
    const rows = sh.rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => (v === null ? '' : typeof v === 'number' ? `<c r="${col(ci)}${ri + 1}"><v>${v}</v></c>` : `<c r="${col(ci)}${ri + 1}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`)).join('')}</row>`).join('')
    files[`xl/worksheets/sheet${n + 1}.xml`] = strToU8(`<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`)
  })
  files['xl/workbook.xml'] = strToU8(`<?xml version="1.0"?><workbook xmlns:r="r"><sheets>${sheets.map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`)
  files['xl/_rels/workbook.xml.rels'] = strToU8(`<?xml version="1.0"?><Relationships>${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`)
  return Buffer.from(zipSync(files))
}
const serial = (iso) => Math.round((Date.parse(iso + 'T00:00:00Z') - Date.UTC(1899, 11, 30)) / 86400000)
const SHIP_HEAD = ['店別', '型號', '出貨單號', '順序', '貨況', '是否BACK', '數量', '訂單金額(未稅)', '訂單編號', '發票號碼', '發票日期', '預計到貨日期', '約定到貨日期', '放單備註']
const SHIP_EN = ['Store', 'Model', 'Ship No', 'Seq', 'Status', 'Back', 'Qty', 'Amount', 'Order No', 'Invoice No', 'Invoice Date', 'ETA', 'Promised', 'Remark']
const shipFile = (eta) => xlsx([{ name: '出貨資料', rows: [SHIP_HEAD, SHIP_EN,
  ['集雅社-台中', HB, '1128769968', '80', '待出貨', 'Y', 26, 1, 'PM021-1', null, null, serial(eta), null, '0912000000'],
  ['集雅社-台中', HB, '1130182612', '100', '待出貨', 'Y', 61, 1, 'PM021-2', null, null, serial(eta), null, null],
  ['集雅社-高雄', HB, '9', '1', '', 'Y', 3, 1, '取消-PM021-9', null, null, null, null, null],
  ['集雅社-高雄', HW, '8', '1', '', 'Y', 4, 1, 'PM021-8', null, null, null, null, null]] }])

;(async () => {
  const browser = await chromium.launch()
  console.log('— 沒有權限的帳號（真實後端）')
  {
    const ctx = await browser.newContext({ ...devices['Pixel 7'] }); const p = await ctx.newPage()
    await login(p)
    await p.goto(URL + '#/stock/risk')
    check(await until(async () => (await p.getByTestId('stock-denied').count()) === 1, 20000), '舊的到貨判斷網址轉到貨況頁：測試帳號不在白名單 → 沒有權限')
    check(p.url().includes('#/stock?f=short'), `舊網址轉到 #/stock?f=short：${p.url()}`)
    check(await p.getByTestId('risk-overview').count() === 0, '不顯示任何判斷資料')
    await ctx.close()
  }

  console.log('— 有權限（攔截的假資料）')
  const ctx = await browser.newContext({ ...devices['iPhone 13'], acceptDownloads: true }); await grant(ctx)
  const p = await ctx.newPage(); p.on('pageerror', (e) => console.log('[JS error]', e.message))
  await login(p)
  await p.getByRole('navigation', { name: '主選單' }).getByRole('button', { name: '貨況' }).click()
  await p.getByRole('heading', { name: '貨況' }).waitFor()
  check(await p.getByTestId('open-risk').count() === 0, '不用再切到另一頁：沒有「到貨判斷」按鈕')
  await until(async () => (await p.getByTestId('risk-source').count()) === 1)
  check((await p.getByTestId('risk-source').textContent()).includes('判斷：12/12 比 11/28'), `判斷用 12/12、比對 11/28：${await p.getByTestId('risk-source').textContent()}`)
  check(await p.getByTestId('risk-lag').count() === 0, '到貨和判斷同一期：不提醒')
  const list = p.getByTestId('stock-list')
  const hbRow = list.locator(`li[data-model="${HB}"]`)
  const hwRow = list.locator(`li[data-model="${HW}"]`)
  const grp = list.locator('section[data-group]').first()
  check(await until(async () => (await grp.getByTestId('group-red').count()) === 1), '分類收起來時，標題就看得到有幾款紅燈')
  await grp.getByRole('button').first().click()
  await until(async () => (await hbRow.count()) === 1)
  check(await hbRow.getAttribute('data-level') === 'red' && (await hbRow.getByTestId('row-light').count()) === 1, '到貨清單的型號前面直接有燈號（HB 紅燈）')
  check((await hbRow.getByTestId('row-status').textContent()).includes('海上 210 台，還沒進倉・集雅社缺 86 台'), `HB 一句狀態：${await hbRow.getByTestId('row-status').textContent()}`)
  check((await p.getByTestId('risk-summary').textContent()).includes('集雅社有 2 款缺貨，共 88 台'), `概況：${await p.getByTestId('risk-summary').textContent()}`)
  const lightBars = await p.getByTestId('chart-lights').locator('[data-bar]').evaluateAll((xs) => xs.map((x) => x.dataset.bar + ':' + x.dataset.value))
  check(JSON.stringify(lightBars) === JSON.stringify(['red:1', 'green:1']), `紅黃綠長條：${lightBars}`)
  check(!(await p.getByTestId('ship-input').isVisible()) && !(await p.getByTestId('export-delay').isVisible()), '匯出與上傳預設收起來')
  await p.screenshot({ path: path.join(S, 'risk-list-top.png'), fullPage: true })

  // 篩選：集雅社缺貨（紅燈排最前面；到貨表沒有的 HW 也列出）、紅燈、再按一次取消
  const filters = p.getByRole('group', { name: '到貨判斷篩選' })
  await filters.getByRole('button', { name: '集雅社缺貨 2' }).click()
  const rows = async () => list.locator('li[data-model]').evaluateAll((xs) => xs.map((x) => x.dataset.model + ':' + x.dataset.level))
  check(await until(async () => (await rows()).length === 2), '只看集雅社缺貨：2 款')
  const models = await rows()
  check(models[0] === `${HB}:red` && models.includes(`${HW}:green`) && !models.some((m) => m.startsWith('LSN22DDHST')), `紅燈排最前面、沒缺貨的不列出：${models.join(',')}`)
  check((await hwRow.getByTestId('row-status').textContent()).includes('LG 倉庫有 145 台，已進倉'), 'HW 已進倉（和 HB 分開算）')
  check(p.url().includes('f=short'), '篩選記在網址')
  await filters.getByRole('button', { name: /^紅燈/ }).click()
  check(await until(async () => (await rows()).length === 1) && (await hbRow.count()) === 1, '只看紅燈：剩 HB')
  await filters.getByRole('button', { name: /^紅燈/ }).click()
  check(await until(async () => (await rows()).length === 1) && (await hbRow.count()) === 1 && !p.url().includes('f='), '再按一次取消篩選：回到有到貨的型號')
  // 搜尋：完全相等的型號各自一列
  await p.getByLabel('搜尋型號').fill('sd250hw')
  check(await until(async () => (await rows()).length === 1) && (await hwRow.count()) === 1, '搜尋 SD250HW 只出現 HW')
  await p.getByLabel('清除搜尋').click()

  // 切換通路（收在工具裡）
  const tools = p.getByText('通路、匯出清單、上傳出貨狀況')
  await tools.click()
  await p.getByLabel('通路').selectOption('秀翔')
  check(await until(async () => (await p.getByTestId('risk-summary').textContent()).includes('秀翔有 1 款缺貨，共 26 台')), '切到秀翔：HB 缺 26 台')
  await p.getByLabel('通路').selectOption('集雅社')
  await tools.click()
  await filters.getByRole('button', { name: '集雅社缺貨 2' }).click()
  await until(async () => (await rows()).length === 2)

  // 點開型號：同一張卡片先看各週到貨，接著看判斷（答案框 → 流程 → 兩格數字 → 補充）
  await hbRow.getByRole('button').first().click()
  await hbRow.getByTestId('risk-detail').waitFor()
  check(await hbRow.getByTestId('stock-detail').locator('[aria-label$="各週預計到店"]').count() >= 1, '同一張卡片：上面是各週到貨')
  const ans = hbRow.getByTestId('risk-answer')
  check(await ans.getAttribute('data-level') === 'red' && (await ans.textContent()).startsWith('還沒進倉'), `答案框：紅底「還沒進倉」`)
  const eta = await hbRow.getByTestId('risk-eta').textContent()
  check(/(最快|原訂) 12\/18.*可能再延/.test(eta), `答案框小字：${eta}`)
  check(await hbRow.getByTestId('risk-flow').getAttribute('data-stage') === 'sea' && (await hbRow.getByTestId('risk-flow').textContent()).includes('貨現在在海上（全台共 210 台）'), '流程：目前在海上（全台共 210 台）')
  check((await hbRow.getByTestId('risk-flow').locator('[aria-current="step"]').textContent()) === '海上', '流程：海上這一站上色')
  check((await hbRow.getByTestId('card-plan').textContent()).includes('表上說集雅社會拿到102'), '數字卡：表上說集雅社會拿到 102 台')
  check((await hbRow.getByTestId('card-likely').textContent()).includes('實際可能拿到30 多台'), '數字卡：實際可能拿到 30 多台（不出現小數或百分比）')
  check((await hbRow.getByTestId('card-reason').textContent()) === '因為上次表上說 233 台，實際只來 75 台', '原因：上次表上說 233 台，實際只來 75 台')
  const notes = await hbRow.getByTestId('risk-notes').textContent()
  check(notes.includes('11/28 到 12/12，貨一直在海上沒進倉（全台 288 台 → 210 台）'), '補充：11/28 到 12/12 一直在海上')
  check(notes.includes('到貨日已經改了 1 次：12/15 → 12/18'), '補充：到貨日改了 1 次 12/15 → 12/18')
  check(notes.includes('各通路總共要 338 台，全台只有 210 台'), '補充：搶貨')
  check(notes.includes('集雅社客訂還差 72 台'), '補充：客訂缺口 72 台')
  const body = await hbRow.getByTestId('risk-detail').textContent()
  const jargon = body.replace(HB, '').match(/.{0,12}(%|(?<!逾)期|Sea|Avail|W1|PO).{0,12}/g)
  check(!jargon, `判斷內容沒有百分比、「期」、英文欄名：${jargon}`)
  const orders = await hbRow.getByTestId('risk-orders').textContent()
  check(orders.includes('12/15 → 12/18'), '訂單明細（收起來）：12/15 → 12/18')
  check(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), '點開後在手機寬度沒有左右捲動')
  {
    const tr = hbRow.getByTestId('risk-track')
    check(await tr.count() === 1, '進度條：上次說會來的貨現在到哪了')
    const segs = await tr.locator('[data-seg]').evaluateAll((els) => els.map((e) => [e.dataset.seg, Number(e.dataset.value), e.getBoundingClientRect().width]))
    check(segs.length >= 2 && segs.every(([, v, w]) => v > 0 && w > 0), `進度條各段都有寬度：${JSON.stringify(segs)}`)
    check(((await tr.textContent()) ?? '').includes('11/28 時說會來'), '進度條標題寫出是哪一期說的')
  }
  await hbRow.screenshot({ path: path.join(S, 'risk-detail.png') })
  // HW：已進倉（點另一張，前一張自動收起）
  await hwRow.getByRole('button').first().click()
  await hwRow.getByTestId('risk-detail').waitFor()
  check(await hbRow.getByTestId('risk-detail').count() === 0, '點另一個型號：前一張收起來')
  check((await hwRow.getByTestId('risk-answer').textContent()).startsWith('已進倉') && (await hwRow.getByTestId('risk-flow').textContent()).includes('全台可用 145 台'), 'HW 詳細：已進倉（全台可用 145 台）')
  {
    const rv = hwRow.getByTestId('risk-reserved')
    check(await rv.count() === 1 && (await rv.getAttribute('data-enough')) === 'true', 'HW：倉庫保留給集雅社（百貨）的量，夠補缺貨')
    check(((await rv.textContent()) ?? '').includes('倉庫保留給集雅社'), `保留長條：${await rv.textContent()}`)
    check(await rv.locator('[data-bar]').count() === 2, '保留 vs 客人在等：兩條長條')
  }
  await hwRow.screenshot({ path: path.join(S, 'risk-detail-hw.png') })
  await hwRow.getByRole('button').first().click()

  // 舊的型號網址：直接打開那一張
  await p.goto(URL + `#/stock/risk/${HB}`)
  check(await until(async () => (await p.getByTestId('stock-list').locator(`li[data-model="${HB}"]`).getByTestId('risk-detail').count()) === 1), '舊的型號網址 → 貨況頁直接打開 HB')
  await p.getByLabel('清除搜尋').click()
  await p.getByRole('group', { name: '到貨判斷篩選' }).getByRole('button', { name: '集雅社缺貨 2' }).click()
  await until(async () => (await rows()).length === 2)

  // 上傳出貨狀況（本機）：缺貨改用最新的出貨狀況；交期歷程加上 12/21；取消的單另外列出
  // 用檔案內容上傳（Playwright 以中文路徑選檔時不會觸發；真實手機選檔不受影響）
  const MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  const f1 = { name: '集雅社出貨狀況-261214.xlsx', mimeType: MIME, buffer: shipFile('2026-12-18') }
  const f2 = { name: '集雅社出貨狀況-261217.xlsx', mimeType: MIME, buffer: shipFile('2026-12-21') }
  const reqs = []
  p.on('request', (r) => { if (['POST', 'PATCH', 'PUT'].includes(r.method()) && !r.url().includes('/auth/')) reqs.push(r.url()) })
  await p.getByText('通路、匯出清單、上傳出貨狀況').click()
  await p.getByTestId('ship-input').setInputFiles([f1, f2])
  check(await until(async () => (await p.getByTestId('ship-file').count()) === 2), '兩份出貨狀況都讀到')
  check(reqs.length === 0, `出貨狀況沒有上傳到任何地方（送出請求 ${reqs.length} 個）`)
  check(await until(async () => (await p.getByTestId('risk-summary').textContent()).includes('共 91 台')), 'HB 缺貨改用 12/17 出貨狀況：87 台（取消的單不算），HW 4 台')
  check(await until(async () => (await hbRow.getByTestId('row-status').textContent()).includes('預計 12/21')), 'HB 預計到貨改成 12/21（出貨狀況最新）')
  // 匯出
  const [d1] = await Promise.all([p.waitForEvent('download'), p.getByTestId('export-delay').getByRole('button', { name: 'CSV' }).click()])
  const csv = fs.readFileSync(await d1.path(), 'utf8')
  check(d1.suggestedFilename() === '交期延後清單-集雅社-261212.csv' && csv.includes('1128769968-80') && csv.includes('12/15（11/28） → 12/18（12/12） → 12/21（12/17）'), `交期延後清單 CSV：${d1.suggestedFilename()}`)
  const [d2] = await Promise.all([p.waitForEvent('download'), p.getByTestId('export-cancel').getByRole('button', { name: 'Excel' }).click()])
  const files = unzipSync(new Uint8Array(fs.readFileSync(await d2.path())))
  check(d2.suggestedFilename().endsWith('.xlsx') && strFromU8(files['xl/worksheets/sheet1.xml']).includes('取消-PM021-9'), '已取消清單 Excel')
  check(!csv.includes('0912000000'), '匯出內容沒有備註裡的電話')
  await p.getByRole('button', { name: '移除 12/14 出貨狀況' }).click()
  check(await until(async () => (await p.getByTestId('ship-file').count()) === 1), '可以移除單一份出貨狀況')
  await p.getByTestId('ship-input').setInputFiles({ name: '其他報表.xlsx', mimeType: MIME, buffer: xlsx([{ name: 'Sheet1', rows: [['a']] }]) })
  check(await until(async () => ((await p.getByRole('status').textContent()) ?? '').includes('找不到「出貨資料」')), '不是出貨狀況的檔案：清楚的錯誤訊息')
  check(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), '貨況頁在手機寬度沒有左右捲動')
  await p.screenshot({ path: path.join(S, 'risk-list.png') })

  // 判斷還停在舊的一期（例如新的庫存表同步失敗）：頁首提醒
  {
    const c2 = await browser.newContext({ ...devices['Pixel 7'] }); await grant(c2)
    await c2.route('**/rest/v1/risk_snapshots*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ ...PREV, report_date: '2026-12-05', sheet_date: '2026-12-05' }]) }))
    const q = await c2.newPage(); await login(q); await q.goto(URL + '#/stock')
    check(await until(async () => (await q.getByTestId('risk-lag').count()) === 1), '到貨 12/12、判斷 12/05：頁首提醒')
    const t = (await q.getByTestId('risk-lag').textContent()) ?? ''
    check(t.includes('到貨已是 12/12') && t.includes('還停在 12/5'), `提醒寫出兩個日期：${t}`)
    await q.screenshot({ path: path.join(S, 'risk-lag.png') })
    await c2.close()
  }

  // 登出：風險資料、出貨狀況一併清除
  await p.goto(URL + '#/settings')
  p.once('dialog', (d) => d.accept())
  await p.getByRole('button', { name: '登出' }).click()
  await p.getByLabel('Email').waitFor({ timeout: 20000 })
  const left = await p.evaluate(() => new Promise((res) => {
    const r = indexedDB.open('home-survey-pro')
    r.onsuccess = () => { const tx = r.result.transaction('meta'); const q = tx.objectStore('meta').getAllKeys(); q.onsuccess = () => res(q.result) }
  }))
  check(!left.includes('risk:cache') && !left.includes('risk:ships'), `登出後本機沒有風險資料（剩下：${left.join(',')}）`)
  await ctx.close(); await browser.close()
  console.log(`結果：${ok} 通過，${bad} 失敗`)
  process.exit(bad ? 1 : 0)
})().catch((e) => { console.error('FAIL', e.message); process.exit(1) })
