/** 按鍵音效：合成的聲音要短促、不爆音（峰值 < 1）、有足夠音量 */
import { describe, expect, it } from 'vitest'
import { make } from '../../src/lib/sound'

const ctx = (sr: number) => ({
  sampleRate: sr,
  createBuffer: (_ch: number, n: number) => { const d = new Float32Array(n); return { getChannelData: () => d, length: n } as unknown as AudioBuffer },
})

describe('按鍵音效合成', () => {
  for (const kind of ['tick', 'press'] as const)
    for (const sr of [44100, 48000])
      it(`${kind} @ ${sr}Hz：短促、不爆音`, () => {
        const peaks: number[] = []
        for (let k = 0; k < 20; k++) {
          const d = make(ctx(sr), kind).getChannelData(0)
          const ms = (d.length / sr) * 1000
          expect(ms).toBeLessThan(50)
          let peak = 0, tail = 0
          for (let i = 0; i < d.length; i++) { peak = Math.max(peak, Math.abs(d[i])); if (i > d.length * 0.6) tail = Math.max(tail, Math.abs(d[i])) }
          peaks.push(peak)
          expect(Math.abs(d[0])).toBeLessThan(0.05) // 淡入：開頭不爆音
          expect(Math.abs(d[d.length - 1])).toBeLessThan(0.05) // 淡出
          expect(tail).toBeLessThan(peak * 0.25) // 快速衰減
        }
        expect(Math.max(...peaks)).toBeLessThan(1)
        expect(Math.min(...peaks)).toBeGreaterThan(0.15)
        console.log(kind, sr, 'peak', Math.min(...peaks).toFixed(2), '~', Math.max(...peaks).toFixed(2))
      })
})
