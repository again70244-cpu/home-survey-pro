/**
 * 按鍵音效：按鈕、分頁按下發聲；輸入框、停用按鈕不發聲；設定頁可關閉，重開後仍記得
 * 用法：node tests/e2e/sound.cjs <工作資料夾>
 */
const { chromium, devices } = require('playwright')
const S = process.argv[2]; const URL = 'http://localhost:4174/'
let ok = 0, bad = 0; const check = (c, m) => { c ? ok++ : bad++; console.log(c ? '✅' : '❌', m) }
const until = async (fn, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 200)) } return false }

;(async () => {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] })
  const ctx = await browser.newContext({ ...devices['Pixel 7'] })
  const p = await ctx.newPage(); p.on('pageerror', (e) => console.log('[JS error]', e.message))
  const clicks = () => p.evaluate(() => window.__hspClicks ?? 0)
  await p.goto(URL); await p.getByLabel('Email').fill('hsp-test-a@example.com')
  check((await clicks()) === 0, '在輸入框打字不發聲')
  await p.getByLabel('密碼').fill(process.env.HSP_TEST_A_PW)
  await p.getByRole('button', { name: '登入' }).click()
  check(await until(async () => (await clicks()) === 1), '按「登入」發出一聲')
  await p.getByRole('heading', { name: '場勘紀錄' }).waitFor({ timeout: 30000 })

  const tabs = p.getByRole('navigation', { name: '主選單' })
  await tabs.getByRole('button', { name: 'LG 產品知識庫' }).click()
  check(await until(async () => (await clicks()) === 2), '按底部分頁發聲')
  await p.getByLabel('搜尋產品型號').click()
  check((await clicks()) === 2, '點搜尋框不發聲')

  console.log('— 設定頁關閉音效')
  await p.goto(URL + '#/settings'); await p.getByRole('heading', { name: '設定' }).waitFor()
  const sw = p.getByRole('switch', { name: '按鍵音效' })
  check((await sw.getAttribute('aria-checked')) === 'true', '預設開啟')
  await sw.click()
  check((await sw.getAttribute('aria-checked')) === 'false', '切換為關閉')
  const before = await clicks()
  await p.getByRole('button', { name: '立即同步／重試' }).click()
  check((await clicks()) === before, '關閉後按按鈕不發聲')
  await p.reload(); await p.getByRole('heading', { name: '設定' }).waitFor()
  check((await p.getByRole('switch', { name: '按鍵音效' }).getAttribute('aria-checked')) === 'false', '重新開啟 App 後仍是關閉')
  const c0 = await clicks()
  await p.getByRole('switch', { name: '按鍵音效' }).click()
  check(await until(async () => (await clicks()) > c0), '重新開啟時播放一聲試聽')
  const c1 = await clicks()
  await tabs.count() // 設定頁沒有底部分頁
  await p.getByRole('button', { name: '立即同步／重試' }).click()
  check(await until(async () => (await clicks()) === c1 + 1), '開啟後按按鈕恢復發聲')

  console.log('\n結果：' + ok + ' 通過，' + bad + ' 失敗'); await browser.close(); process.exit(bad ? 1 : 0)
})().catch((e) => { console.error('FAIL', e.message.split('\n').slice(0, 6).join('\n')); process.exit(1) })
