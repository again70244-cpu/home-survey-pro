/**
 * 底部固定分頁：場勘、產品、到貨
 * 只在三個主頁面顯示；進到細節頁（場勘內容、產品內容…）時隱藏，避免和頁面底部按鈕重疊
 */
import { useLocation, useNavigate } from 'react-router-dom'

export const TAB_PATHS = ['/', '/catalog', '/stock']

const ic = (d: React.ReactNode) => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
)
const TABS = [
  { path: '/', label: '場勘', aria: '場勘紀錄', icon: ic(<><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 4.5V3h6v1.5M8.5 10h7M8.5 14h7M8.5 18h4" /></>) },
  { path: '/catalog', label: '產品', aria: 'LG 產品知識庫', icon: ic(<><path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H11v16H5.5A1.5 1.5 0 0 1 4 18.5z" /><path d="M20 5.5A1.5 1.5 0 0 0 18.5 4H13v16h5.5a1.5 1.5 0 0 0 1.5-1.5z" /></>) },
  { path: '/stock', label: '到貨', aria: '集雅社到貨', icon: ic(<><path d="M2.5 7h11v9h-11zM13.5 10h4l3 3v3h-7z" /><circle cx="6.5" cy="17.5" r="1.7" /><circle cx="16.5" cy="17.5" r="1.7" /></>) },
]

export function TabBar() {
  const { pathname } = useLocation()
  const nav = useNavigate()
  if (!TAB_PATHS.includes(pathname)) return null
  return (
    <nav aria-label="主選單" className="fixed inset-x-0 bottom-0 z-30 border-t border-white/10 bg-[#0b0f18]/85 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl">
      <div className="mx-auto grid max-w-2xl grid-cols-3">
        {TABS.map((t) => {
          const on = pathname === t.path
          return (
            <button
              key={t.path}
              type="button"
              aria-label={t.aria}
              aria-current={on ? 'page' : undefined}
              onClick={() => !on && nav(t.path)}
              className={`flex h-16 flex-col items-center justify-center gap-1 text-[12px] tracking-[0.08em] transition-colors duration-500 ${on ? 'text-accent' : 'text-sub active:text-ink'}`}
            >
              <span className={on ? 'drop-shadow-[0_0_8px_rgb(103_232_249/0.7)]' : ''}>{t.icon}</span>
              {t.label}
            </button>
          )
        })}
      </div>
    </nav>
  )
}
