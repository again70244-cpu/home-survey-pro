import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { requestPersistentStorage } from './db/db'
import { initPwa } from './lib/pwa'
import { initPressFeedback } from './lib/motion'
import { initClickSound } from './lib/sound'
import './index.css'

initPwa()
initPressFeedback()
initClickSound()
requestPersistentStorage()
// 舊版產品圖片快取可能存了 imgbb 逾時時的錯誤圖（看不到真實狀態也照存），直接清掉，改用只存成功圖片的新快取
if ('caches' in window) for (const c of ['product-images', 'product-images-v2']) void caches.delete(c).catch(() => {}) // v2 可能存到非圖片的回應，改用只存圖片的 v3

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
