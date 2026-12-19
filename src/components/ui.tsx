import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from 'react'

/* 白樺（Birch）＋ Liquid Glass 元件：毛玻璃膠囊按鈕、圓角卡片（樣式定義在 index.css 的 glass 系列） */

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost'
const variants: Record<Variant, string> = {
  primary: 'glass-dark tracking-[0.02em] disabled:opacity-40',
  secondary: 'glass text-ink disabled:opacity-40',
  danger: 'glass text-red-700 disabled:opacity-40',
  ghost: 'rounded-full text-ink active:bg-white/10',
}

export function Button({
  variant = 'primary',
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      {...rest}
      className={`inline-flex min-h-12 items-center justify-center gap-2 rounded-full px-5 text-[15px] font-normal transition disabled:cursor-not-allowed ${variants[variant]} ${className}`}
    />
  )
}

/** 區段：不用卡片框，以上方細線分隔 */
export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`glass-card my-3 p-5 ${className}`}>{children}</section>
}

/** 區段標題：小字、加寬字距 */
export function SectionLabel({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-3 flex items-baseline justify-between">
      <h2 className="text-xs font-medium text-sub">{children}</h2>
      {right}
    </div>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs text-sub">
        {label}
        {hint && <span className="ml-1.5 tracking-normal text-ink/40">{hint}</span>}
      </span>
      {children}
    </label>
  )
}

const inputCls =
  'block w-full border-0 border-b border-white/20 bg-transparent px-0 py-2.5 text-[17px] text-ink focus:border-ink focus:outline-none focus:ring-0'

export function TextInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`${inputCls} ${props.className ?? ''}`} />
}

export function TextArea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea rows={3} {...props} className={`${inputCls} resize-none ${props.className ?? ''}`} />
}

export function ErrorBox({ children }: { children: ReactNode }) {
  if (!children) return null
  return <div className="rounded-2xl border border-red-700/25 bg-red-50/90 px-4 py-3 text-sm text-red-800">{children}</div>
}

export function InfoBox({ children }: { children: ReactNode }) {
  if (!children) return null
  return <div className="glass rounded-2xl px-4 py-3 text-sm text-ink">{children}</div>
}

/** 頂部列：左側返回、右側文字按鈕；不放置中標題（標題改在頁面內以大字呈現） */
export function TopBar({ title, left, right }: { title?: ReactNode; left?: ReactNode; right?: ReactNode }) {
  return (
    <header className="sticky top-0 z-20 pt-[env(safe-area-inset-top)]">
      <div className="mx-auto flex h-14 max-w-2xl items-center gap-2 px-3">
        <div className="flex min-w-12 justify-start">{left}</div>
        <div className="flex-1 truncate text-center text-sm text-sub">{title}</div>
        <div className="flex min-w-12 justify-end">{right}</div>
      </div>
    </header>
  )
}

/** 頁面標題（明細頁用）：中文標題＋說明，不放英文小字 */
export function PageTitle({ eyebrow, title, meta }: { eyebrow?: ReactNode; title: ReactNode; meta?: ReactNode }) {
  return (
    <div className="pb-5 pt-1">
      {eyebrow && <div className="text-[13px] text-sub">{eyebrow}</div>}
      <h1 className="mt-1 break-words text-[28px] font-light leading-tight tracking-tight text-ink">{title}</h1>
      {meta && <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-ink/75">{meta}</div>}
    </div>
  )
}

/**
 * 底部分頁（場勘／產品／到貨）共用的頂端：一行標題＋說明＋右側按鈕
 * 狀態列（瀏海）區域另外蓋一層底色，捲動時內容不會從底下透出
 */
export function TabHeader({ title, meta, right }: { title: ReactNode; meta?: ReactNode; right?: ReactNode }) {
  return (
    <>
      <div className="fixed inset-x-0 top-0 z-30 h-[env(safe-area-inset-top)] bg-canvas" aria-hidden />
      <header className="mx-auto max-w-2xl px-6 pt-[calc(env(safe-area-inset-top)+0.75rem)]">
        <div className="flex min-h-10 items-center gap-3">
          <h1 className="shrink-0 text-[22px] font-light tracking-tight text-ink">{title}</h1>
          {meta && <div className="flex min-w-0 items-center gap-3 overflow-hidden whitespace-nowrap text-[13px] text-sub">{meta}</div>}
          <div className="ml-auto flex shrink-0 items-center gap-2">{right}</div>
        </div>
      </header>
    </>
  )
}

/** 右上角設定（三個分頁位置一致） */
export function SettingsButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label="設定" title="設定" className="glass flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink">
      {Icon.settings}
    </button>
  )
}

/** 固定在頂端的搜尋框：有底色與外框、捲動時仍看得到、輸入後可一鍵清除 */
export function StickySearch({ value, onChange, placeholder, label, upper = false, testId }: { value: string; onChange: (v: string) => void; placeholder: string; label: string; upper?: boolean; testId?: string }) {
  return (
    <div className="sticky top-[env(safe-area-inset-top)] z-20 bg-canvas/90 backdrop-blur" data-testid={testId}>
      <div className="mx-auto max-w-2xl px-6 py-2">
        <div className="relative">
          <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-accent">{Icon.search}</span>
          <input
            type="search"
            enterKeyHint="search"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder}
            aria-label={label}
            autoCapitalize={upper ? 'characters' : undefined}
            autoCorrect="off"
            className="h-12 w-full appearance-none rounded-2xl border border-accent/45 bg-white/[0.09] pl-12 pr-12 text-[17px] text-ink shadow-[0_0_14px_rgb(103_232_249/0.12)] outline-none transition-colors duration-300 placeholder:text-ink/55 focus:border-accent focus:bg-white/[0.13] focus:ring-2 focus:ring-accent/30 [&::-webkit-search-cancel-button]:hidden"
          />
          {value && (
            <button type="button" onClick={() => onChange('')} aria-label="清除搜尋" className="absolute right-1.5 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full text-[20px] leading-none text-sub active:text-ink">×</button>
          )}
        </div>
      </div>
    </div>
  )
}

/** StickySearch 的高度（py-2 + h-12）：其下方要固定的元素以此為偏移 */
export const STICKY_SEARCH_H = 64

export function IconButton({ label, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      aria-label={label}
      title={label}
      {...rest}
      className="glass flex h-11 min-w-11 items-center justify-center gap-1 rounded-full pl-2 pr-4 text-[14px] text-ink"
    >
      {children}
    </button>
  )
}

/** 文字按鈕（加底線） */
export function TextButton({ children, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button {...rest} className={`glass inline-flex h-11 items-center gap-1.5 rounded-full px-4 text-[14px] text-ink ${className}`}>
      {children}
    </button>
  )
}

/** 固定在底部的主要動作列 */
/** raised：頁面有底部分頁時，按鈕放在分頁上方 */
export function BottomBar({ children, raised = false }: { children: ReactNode; raised?: boolean }) {
  return (
    <div className={`pointer-events-none fixed inset-x-0 z-20 bg-gradient-to-t from-canvas from-55% to-transparent px-4 pt-6 ${raised ? 'bottom-16 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]' : 'bottom-0 pb-[calc(env(safe-area-inset-bottom)+1rem)]'}`}>
      <div className="pointer-events-auto mx-auto max-w-2xl">{children}</div>
    </div>
  )
}

const svg = (d: ReactNode, size = 20, w = 1.4) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d}
  </svg>
)

export const Icon = {
  back: svg(<path d="M15 18l-6-6 6-6" />, 22),
  plus: svg(<path d="M12 5v14M5 12h14" />, 20),
  refresh: svg(<><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 4v7h-7" /></>, 19),
  search: svg(<><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></>, 19),
  user: svg(<><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 4-6 8-6s8 2 8 6" /></>, 21),
  settings: svg(<><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1" /></>, 21),
  edit: svg(<path d="M12 20h9M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z" />, 19),
  chevron: svg(<path d="M9 6l6 6-6 6" />, 18),
  camera: svg(<><path d="M3 8h3l2-3h8l2 3h3v11H3z" /><circle cx="12" cy="13" r="3.5" /></>, 20),
  image: svg(<><rect x="3" y="4" width="18" height="16" /><circle cx="9" cy="10" r="2" /><path d="M21 17l-5-5-9 8" /></>, 20),
  book: svg(<><path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H11v16H5.5A1.5 1.5 0 0 1 4 18.5z" /><path d="M20 5.5A1.5 1.5 0 0 0 18.5 4H13v16h5.5a1.5 1.5 0 0 0 1.5-1.5z" /></>, 18),
  report: svg(<><path d="M7 3h7l5 5v13H7z" /><path d="M14 3v5h5" /></>, 18),
}
