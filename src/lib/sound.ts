/**
 * 按鍵音效：用 Web Audio 即時合成短促的「嗒」聲（類似手機鍵盤音），不載入任何音檔
 * - 一般按鍵：清脆的高音短嗒；主要按鈕（glass-dark）：稍低、稍厚的「按下」聲
 * - 設定頁可關閉（只存在這台裝置）；iPhone 會跟著靜音鍵（靜音時不出聲）
 * - 只在手指按下時發聲；輸入框、停用的按鈕不發聲
 */
import { useSyncExternalStore } from 'react'

const KEY = 'hsp-sound'
const subs = new Set<() => void>()
let enabled = (() => { try { return localStorage.getItem(KEY) !== 'off' } catch { return true } })()

export function setSoundEnabled(on: boolean) {
  enabled = on
  try { localStorage.setItem(KEY, on ? 'on' : 'off') } catch { /* 無法儲存時只影響這次 */ }
  subs.forEach((f) => f())
}
export const useSoundEnabled = () => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => enabled)

type Kind = 'tick' | 'press'
let ctx: AudioContext | null = null
const buffers: Partial<Record<Kind, AudioBuffer>> = {}

function audio(): AudioContext | null {
  if (ctx) return ctx
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AC) return null
  // iPhone：設為 ambient → 跟著靜音鍵，也不會打斷正在播放的音樂
  try { (navigator as unknown as { audioSession?: { type: string } }).audioSession!.type = 'ambient' } catch { /* 其他瀏覽器沒有這個設定 */ }
  ctx = new AC()
  return ctx
}

/** 合成一段短音：帶通濾波的雜訊瞬音 ＋ 一點點音調，快速衰減 */
export function make(c: Pick<AudioContext, 'sampleRate' | 'createBuffer'>, kind: Kind): AudioBuffer {
  const sr = c.sampleRate
  const dur = kind === 'tick' ? 0.028 : 0.045
  const n = Math.floor(sr * dur)
  const buf = c.createBuffer(1, n, sr)
  const d = buf.getChannelData(0)
  const f0 = kind === 'tick' ? 3100 : 1500 // 主要頻率
  const tone = kind === 'tick' ? 1900 : 420
  const tau = kind === 'tick' ? 0.0042 : 0.009
  // 簡單的二階帶通（雜訊 → 木質感的嗒聲）
  const w = (2 * Math.PI * f0) / sr, q = 1.1
  const alpha = Math.sin(w) / (2 * q)
  const b0 = alpha, b2 = -alpha, a0 = 1 + alpha, a1 = -2 * Math.cos(w), a2 = 1 - alpha
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0
  for (let i = 0; i < n; i++) {
    const t = i / sr
    const env = Math.exp(-t / tau)
    const x = (Math.random() * 2 - 1) * env
    const y = (b0 * x + b2 * x2 - a1 * y1 - a2 * y2) / a0
    x2 = x1; x1 = x; y2 = y1; y1 = y
    const body = Math.sin(2 * Math.PI * tone * t) * Math.exp(-t / (tau * 1.6)) * (kind === 'tick' ? 0.18 : 0.45)
    d[i] = y * 2.2 + body
  }
  // 頭尾淡入淡出，避免爆音
  const fade = Math.min(48, n >> 2)
  for (let i = 0; i < fade; i++) { d[i] *= i / fade; d[n - 1 - i] *= i / fade }
  // 正規化：峰值固定 0.85（雜訊每次不同，避免偶爾太大聲而破音）
  let peak = 0
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(d[i]))
  if (peak > 0) for (let i = 0; i < n; i++) d[i] *= 0.85 / peak
  return buf
}

export function playClick(kind: Kind = 'tick') {
  if (!enabled || document.visibilityState !== 'visible') return
  const c = audio()
  if (!c) return
  if (c.state === 'suspended') void c.resume()
  const buf = (buffers[kind] ??= make(c, kind))
  const src = c.createBufferSource()
  const g = c.createGain()
  g.gain.value = kind === 'tick' ? 0.32 : 0.42
  src.buffer = buf
  src.connect(g).connect(c.destination)
  src.start()
  ;(window as unknown as { __hspClicks?: number }).__hspClicks = ((window as unknown as { __hspClicks?: number }).__hspClicks ?? 0) + 1
}

const CLICKABLE = 'button, a[href], [role="button"], [role="tab"], [role="switch"], [role="checkbox"], [role="radio"], summary, input[type="checkbox"], input[type="radio"], select'

/** 掛在 document：所有按鍵、連結、選項按下時發聲 */
export function initClickSound() {
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button > 0 || !enabled) return
      const el = (e.target as Element | null)?.closest?.(CLICKABLE) as HTMLElement | null
      if (!el || (el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') return
      playClick(el.classList.contains('glass-dark') ? 'press' : 'tick')
    },
    { passive: true },
  )
}
