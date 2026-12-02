/** 報告版面：純展示元件，固定像素尺寸（不受手機螢幕寬度影響） */
import { forwardRef, type CSSProperties, type ReactNode } from 'react'
import { AREA_KIND_LABEL } from '../db/types'
import { formatDate } from '../lib/format'
import { dimState } from '../lib/completeness'
import { SPEC_FIELDS, SPEC_LABELS } from '../../supabase/functions/_shared/catalog/installText.ts'
import { RISK_LABEL, RISK_ORDER, type RiskLevel } from '../rules/types'
import { specValueOf } from '../rules/common'
import {
  CONTENT_W, FOOTER_H, GAP, HEADER_H, MARGIN_BOTTOM, MARGIN_TOP, MARGIN_X, PAGE_H, PAGE_W, PHOTO_CELL_W, PHOTO_GAP,
  briefIssues, CONTENT_H, pendingItems, VARIANT_LABEL, type Block, type ReportData, type ReportPhoto,
} from './model'
import { matchingProducts, TEMPLATES } from '../templates'

const RISK_COLOR: Record<RiskLevel, string> = { high: '#b91c1c', confirm: '#7c3aed', caution: '#b45309', info: '#4b5563' }
const C = { ink: '#111827', text: '#1f2937', sub: '#4b5563', mute: '#9ca3af', line: '#e5e7eb', soft: '#f3f4f6', warn: '#b45309', ok: '#047857' }
// 報告只用系統字型：網頁字型（Noto Sans TC 網路字型）轉成圖片時不會被嵌入，排版量測與輸出會用到不同字型而造成換行、重疊
const FONT = '"Noto Sans CJK TC","PingFang TC","Microsoft JhengHei","Heiti TC","Source Han Sans TC",sans-serif'

const fmtDateTime = (d: Date) =>
  `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`

function Dim({ label, v, big = true }: { label: string; v: number | null; big?: boolean }) {
  const empty = v === null || v === undefined
  return (
    <div style={{ flex: 1, border: `2px solid ${empty ? C.line : C.ink}`, borderStyle: empty ? 'dashed' : 'solid', borderRadius: 14, padding: big ? '14px 18px' : '8px 12px' }}>
      <div style={{ fontSize: 20, color: C.sub, fontWeight: 600 }}>{label}</div>
      {empty ? (
        <div style={{ fontSize: big ? 34 : 24, color: C.warn, fontWeight: 700, marginTop: 4 }}>尚未測量</div>
      ) : (
        <div style={{ marginTop: 2, color: C.ink, whiteSpace: 'nowrap' }}>
          <span style={{ fontSize: big ? 56 : 32, fontWeight: 800, fontVariantNumeric: 'tabular-nums', letterSpacing: -1 }}>{v}</span>
          <span style={{ fontSize: big ? 26 : 18, fontWeight: 600, marginLeft: 6, color: C.sub }}>cm</span>
        </div>
      )}
    </div>
  )
}

function InfoRow({ label, value }: { label: string; value: string | null }) {
  return (
    <div style={{ display: 'flex', padding: '14px 0', borderBottom: `1px solid ${C.line}`, fontSize: 26 }}>
      <div style={{ width: 200, color: C.sub, flexShrink: 0 }}>{label}</div>
      <div style={{ color: value ? C.ink : C.mute, fontWeight: value ? 600 : 400, wordBreak: 'break-word', minWidth: 0 }}>{value || '未填寫'}</div>
    </div>
  )
}

function Photo({ p, w, h }: { p: ReportPhoto; w: number; h: number }) {
  return (
    <div style={{ width: w }}>
      <div style={{ width: w, height: h, background: C.soft, borderRadius: 10, overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative' }}>
        {p.url ? (
          <img src={p.url} alt="" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', display: 'block' }} />
        ) : (
          <div style={{ fontSize: 22, color: C.warn }}>照片無法取得（尚未下載）</div>
        )}
        <div style={{ position: 'absolute', left: 10, top: 10, background: 'rgba(17,24,39,.75)', color: '#fff', fontSize: 18, padding: '2px 10px', borderRadius: 999 }}>{p.index}</div>
      </div>
      <div style={{ fontSize: 22, color: p.caption ? C.text : C.mute, marginTop: 8, lineHeight: 1.45, wordBreak: 'break-word' }}>
        {p.caption || '（無說明）'}
      </div>
    </div>
  )
}

const cut = (t: string, n: number) => (t.length > n ? t.slice(0, n).trimEnd() + '…' : t)
const dimText = (w: number | null, dd: number | null, h: number | null) => [w, dd, h].map((x) => (x == null ? '—' : x)).join(' × ')
function H2({ children }: { children: ReactNode }) {
  return <div style={{ fontSize: 28, fontWeight: 800, color: C.ink, marginBottom: 10 }}>{children}</div>
}

export function BlockView({ b, d }: { b: Block; d: ReportData }) {
  const s = d.survey
  switch (b.kind) {
    case 'brief-head': {
      const cell = (label: string, value: string | null, span = 1) => (
        <div style={{ gridColumn: `span ${span}`, display: 'flex', gap: 12, padding: '8px 0', borderBottom: `1px solid ${C.line}`, fontSize: 23, minWidth: 0 }}>
          <span style={{ color: C.sub, flexShrink: 0, width: 96 }}>{label}</span>
          <span style={{ color: value ? C.ink : C.mute, fontWeight: value ? 700 : 400, wordBreak: 'break-word', minWidth: 0 }}>{value || '未填寫'}</span>
        </div>
      )
      return (
        <div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 16 }}>
            <div style={{ fontSize: 50, fontWeight: 800, color: C.ink }}>施工場勘重點</div>
            <div style={{ fontSize: 22, fontWeight: 700, color: '#fff', background: C.ink, borderRadius: 8, padding: '3px 12px', whiteSpace: 'nowrap' }}>施工版</div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', columnGap: 28, marginTop: 12 }}>
            {cell('客戶', s.customer_name)}
            {cell('場勘日期', s.survey_date ? formatDate(s.survey_date) : null)}
            {cell('電話', s.customer_phone)}
            {cell('型號', d.products.map((p) => p.model_code).join('、') || s.product_model)}
            {cell('地址', s.customer_address, 2)}
          </div>
        </div>
      )
    }
    case 'brief-verdict':
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {d.checks.map((c) => {
            const n = c.result.counts
            const [color, text] = n.high ? [RISK_COLOR.high, `${n.high} 項高風險，需先處理`] : n.caution ? [RISK_COLOR.caution, `可安裝，${n.caution} 項需注意`] : n.confirm ? [RISK_COLOR.confirm, `可安裝，${n.confirm} 項待確認`] : [C.ok, '可以安裝，未發現問題']
            const extra = [n.high && n.caution ? `${n.caution} 項注意` : '', (n.high || n.caution) && n.confirm ? `${n.confirm} 項待確認` : ''].filter(Boolean).join('・')
            return (
              <div key={c.templateId} style={{ display: 'flex', alignItems: 'center', gap: 16, border: `3px solid ${color}`, borderRadius: 14, padding: '12px 18px' }}>
                <span style={{ width: 22, height: 22, borderRadius: 999, background: color, flexShrink: 0 }} />
                <span style={{ fontSize: 26, fontWeight: 800, color: C.ink, whiteSpace: 'nowrap' }}>{c.title.replace('現場檢查', '')}</span>
                <span style={{ fontSize: 26, fontWeight: 800, color, flex: 1, minWidth: 0 }}>{text}{extra ? <span style={{ fontSize: 21, fontWeight: 600, color: C.sub }}>（另 {extra}）</span> : null}</span>
                <span style={{ fontSize: 20, color: C.sub, whiteSpace: 'nowrap' }}>位置：{c.installAreaName ?? '未指定'}</span>
              </div>
            )
          })}
        </div>
      )
    case 'brief-issues': {
      const all = briefIssues(d)
      const list = all.slice(0, b.cap)
      return (
        <div>
          <H2>施工前要處理（{all.length} 項）</H2>
          {list.map(({ check, f }, i) => (
            <div key={i} style={{ display: 'flex', gap: 12, alignItems: 'baseline', padding: '7px 0', borderBottom: `1px solid ${C.line}`, lineHeight: 1.35 }}>
              <span style={{ flexShrink: 0, width: 120, fontSize: 18, fontWeight: 800, color: RISK_COLOR[f.level], whiteSpace: 'nowrap' }}>{RISK_LABEL[f.level]}</span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ fontSize: 22, fontWeight: 800, color: C.ink, wordBreak: 'break-word' }}>{f.title}</span>
                <span style={{ display: 'block', fontSize: 19, color: C.text, marginTop: 2, wordBreak: 'break-word' }}>→ {f.suggestion}</span>
              </span>
              {d.checks.length > 1 && <span style={{ flexShrink: 0, fontSize: 17, color: C.mute, whiteSpace: 'nowrap' }}>{check}</span>}
            </div>
          ))}
          {all.length > list.length && <div style={{ fontSize: 19, color: C.sub, marginTop: 8 }}>另有 {all.length - list.length} 項較次要的項目，詳見 App</div>}
        </div>
      )
    }
    case 'brief-dims': {
      const rows: { label: string; sub?: string; w: number | null; dd: number | null; h: number | null; strong?: boolean }[] = []
      const installIds = new Set<string>()
      for (const c of d.checks) {
        const a = d.areas.find((x) => x.id === c.installAreaId)
        if (a) { installIds.add(a.id); rows.push({ label: a.name, sub: '安裝位置', w: a.width_cm, dd: a.depth_cm, h: a.height_cm, strong: true }) }
        const def = TEMPLATES.find((t) => t.id === c.templateId)
        for (const p of def ? matchingProducts(def, d.products) : []) rows.push({ label: p.model_code, sub: '機身', w: specValueOf(p, 'width_cm').value, dd: specValueOf(p, 'depth_cm').value, h: specValueOf(p, 'height_cm').value })
      }
      // 沒有現場檢查的產品（電視、冷氣…）也列出機身尺寸
      const listed = new Set(rows.map((r) => r.label))
      for (const p of d.products) if (!listed.has(p.model_code)) rows.push({ label: p.model_code, sub: '機身', w: specValueOf(p, 'width_cm').value, dd: specValueOf(p, 'depth_cm').value, h: specValueOf(p, 'height_cm').value })
      // 其他量過的區域：沒有現場檢查時全部列出；有的話只列搬運路線（寬度）
      const others = d.areas.filter((a) => !installIds.has(a.id) && (a.width_cm != null || a.depth_cm != null || a.height_cm != null))
      const route = d.checks.length ? others.filter((a) => a.width_cm != null) : []
      if (!d.checks.length) others.slice(0, 6).forEach((a) => rows.push({ label: a.name, sub: '區域', w: a.width_cm, dd: a.depth_cm, h: a.height_cm }))
      const narrow = route.length ? route.reduce((m, a) => (a.width_cm! < m.width_cm! ? a : m)) : null
      return (
        <div>
          <H2>重要尺寸（公分，寬 × 深 × 高）</H2>
          {rows.map((r, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'baseline', gap: 14, padding: '7px 0', borderBottom: `1px solid ${C.line}` }}>
              <span style={{ fontSize: 17, color: C.sub, width: 84, flexShrink: 0 }}>{r.sub}</span>
              <span style={{ flex: 1, minWidth: 0, fontSize: 23, fontWeight: r.strong ? 800 : 700, color: C.ink, wordBreak: 'break-word' }}>{r.label}</span>
              <span style={{ fontSize: 26, fontWeight: 800, color: r.w == null && r.dd == null && r.h == null ? C.warn : C.ink, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{r.w == null && r.dd == null && r.h == null ? '尚未量測' : dimText(r.w, r.dd, r.h)}</span>
            </div>
          ))}
          {rows.length === 0 && <div style={{ fontSize: 22, color: C.warn }}>尚未量測</div>}
          {route.length > 0 && (
            <div style={{ fontSize: 21, color: C.text, marginTop: 10, lineHeight: 1.5, wordBreak: 'break-word' }}>
              <b>搬運路線寬度：</b>{route.map((a) => `${a.name} ${a.width_cm}`).join('、')}
              {narrow && route.length > 1 && <span style={{ color: C.warn, fontWeight: 700 }}>（最窄：{narrow.name} {narrow.width_cm} cm）</span>}
            </div>
          )}
        </div>
      )
    }
    case 'brief-notes': {
      const lines: [string, string][] = []
      if (s.notes?.trim()) lines.push(['整體', s.notes.trim()])
      if (b.withAreaNotes) for (const a of d.areas) if (a.notes?.trim()) lines.push([a.name, a.notes.trim()])
      return (
        <div>
          <H2>備註</H2>
          {lines.slice(0, 5).map(([k, v], i) => (
            <div key={i} style={{ fontSize: 21, color: C.text, lineHeight: 1.5, padding: '5px 0', borderBottom: `1px solid ${C.line}`, wordBreak: 'break-word' }}>
              <b style={{ color: C.ink }}>{k}：</b>{cut(v.replace(/\s*\n\s*/g, '；'), b.maxChars)}
            </div>
          ))}
          <div style={{ fontSize: 17, color: C.mute, marginTop: 10 }}>完整現場欄位、全部照片與備註請看 App・報告產生時間 {fmtDateTime(d.generatedAt)}</div>
        </div>
      )
    }
    case 'brief-photos': {
      const n = b.photos.length
      const cols = n === 1 ? 1 : 2
      const rowsN = Math.ceil(n / cols)
      const w = cols === 1 ? CONTENT_W : (CONTENT_W - PHOTO_GAP) / 2
      const h = Math.floor((CONTENT_H - 60 - (rowsN - 1) * PHOTO_GAP) / rowsN) - 52
      return (
        <div>
          <H2>重點照片</H2>
          <div style={{ display: 'grid', gridTemplateColumns: `repeat(${cols}, ${w}px)`, gap: PHOTO_GAP }}>
            {b.photos.map((p) => (
              <div key={p.id} style={{ width: w }}>
                <div style={{ width: w, height: h, background: C.soft, borderRadius: 10, overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  {p.url ? <img src={p.url} alt="" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', display: 'block' }} /> : <div style={{ fontSize: 22, color: C.warn }}>照片無法取得</div>}
                </div>
                <div style={{ fontSize: 21, color: C.text, marginTop: 8, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}><b>{p.caption || '照片'}</b><span style={{ color: C.sub }}>・{p.areaName}</span></div>
              </div>
            ))}
          </div>
        </div>
      )
    }
    case 'cover':
      return (
        <div>
          <div style={{ fontSize: 22, letterSpacing: 6, color: C.sub, fontWeight: 600 }}>{d.variant === 'installer' ? 'INSTALLATION SITE SURVEY' : 'HOME APPLIANCE SITE SURVEY'}</div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 18, marginTop: 6 }}>
            <div style={{ fontSize: 64, fontWeight: 800, color: C.ink }}>{d.variant === 'installer' ? '施工場勘單' : '家電場勘紀錄'}</div>
            <div style={{ fontSize: 26, fontWeight: 700, color: '#fff', background: C.ink, borderRadius: 8, padding: '4px 14px', whiteSpace: 'nowrap' }}>{VARIANT_LABEL[d.variant]}</div>
          </div>
          <div style={{ height: 4, width: 96, background: C.ink, margin: '20px 0 16px' }} />
          <InfoRow label="客戶姓名" value={s.customer_name} />
          <InfoRow label="場勘日期" value={s.survey_date ? formatDate(s.survey_date) : null} />
          {d.variant === 'installer' && <InfoRow label="聯絡電話" value={s.customer_phone} />}
          {d.variant === 'installer' && <InfoRow label="客戶地址" value={s.customer_address} />}
          <InfoRow label="產品型號" value={s.product_model} />
        </div>
      )
    case 'summary-head': {
      const sum = d.summary
      return (
        <div>
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
            <div style={{ fontSize: 34, fontWeight: 800, color: C.ink }}>{d.variant === 'customer' ? '現場測量尺寸' : '場勘摘要'}</div>
            {d.variant === 'installer' && (
              <div style={{ fontSize: 24, fontWeight: 700, color: sum.complete ? C.ok : C.warn }}>
                {sum.complete ? '✓ 場勘完整' : `尚未完成・${sum.completeAreas}/${sum.areas.length} 區完成`}
              </div>
            )}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1.6fr 1fr 1fr 1fr 0.8fr', fontSize: 21, color: C.sub, fontWeight: 600, padding: '14px 12px', background: C.soft, borderRadius: 10, marginTop: 14 }}>
            <div>區域</div><div>寬</div><div>深</div><div>高</div><div style={{ textAlign: 'right' }}>照片</div>
          </div>
        </div>
      )
    }
    case 'summary-row': {
      const a = d.areas[b.areaIndex]
      const n = d.photosByArea.get(a.id)?.length ?? 0
      const cell = (v: number | null) => (v === null ? <span style={{ color: C.warn }}>尚未測量</span> : <span style={{ fontWeight: 700, color: C.ink }}>{v} cm</span>)
      return (
        <div style={{ display: 'grid', gridTemplateColumns: '1.6fr 1fr 1fr 1fr 0.8fr', fontSize: 24, padding: '4px 12px', borderBottom: `1px solid ${C.line}`, paddingBottom: 16, marginTop: -12, alignItems: 'baseline' }}>
          <div style={{ fontWeight: 700, color: C.ink, wordBreak: 'break-word', paddingRight: 8 }}>{a.name}</div>
          <div>{cell(a.width_cm)}</div><div>{cell(a.depth_cm)}</div><div>{cell(a.height_cm)}</div>
          <div style={{ textAlign: 'right', color: n ? C.ink : C.warn, fontWeight: n ? 700 : 400 }}>{n ? `${n} 張` : '未拍照'}</div>
        </div>
      )
    }
    case 'product': {
      const sp = d.products[b.productIndex]
      const s = sp.spec_snapshot as Record<string, unknown>
      // 手動修正優先（報告標示「手動」並列出原值）
      const v = (f: string) => specValueOf(sp, f).value
      const man = (f: string) => specValueOf(sp, f)
      const manualFields = SPEC_FIELDS.filter((f) => man(f).manual)
      const extras = d.variant === 'customer' ? [] : SPEC_FIELDS.filter((f) => !['width_cm', 'height_cm', 'depth_cm'].includes(f) && v(f) !== null)
      return (
        <div style={{ border: `1px solid ${C.line}`, borderRadius: 12, padding: '16px 20px' }}>
          {b.productIndex === 0 && <div style={{ fontSize: 34, fontWeight: 800, color: C.ink, margin: '-2px 0 14px' }}>安裝產品規格</div>}
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 14 }}>
            <div style={{ fontSize: 30, fontWeight: 800, color: C.ink }}>{sp.model_code}</div>
            <div style={{ fontSize: 21, color: C.sub, flex: 1, minWidth: 0, wordBreak: 'break-word' }}>{sp.display_name ?? ''}</div>
          </div>
          {s.data_quality === 'missing' && !['width_cm', 'height_cm', 'depth_cm'].some((f) => v(f) !== null) ? (
            <div style={{ fontSize: 22, color: C.warn, marginTop: 10 }}>試算表未提供此產品的安裝尺寸，請現場確認</div>
          ) : (
            <>
              <div style={{ display: 'flex', gap: 12, marginTop: 12 }}>
                <Dim label={`產品寬 W${man('width_cm').manual ? '（手動）' : ''}`} v={v('width_cm')} big={false} />
                <Dim label={`產品高 H${man('height_cm').manual ? '（手動）' : ''}`} v={v('height_cm')} big={false} />
                <Dim label={`產品深 D${man('depth_cm').manual ? '（手動）' : ''}`} v={v('depth_cm')} big={false} />
              </div>
              {extras.length > 0 && (
                <div style={{ marginTop: 10, fontSize: 21, color: C.text }}>
                  {extras.map((f) => (
                    // 一列一項：標籤可換行並撐高該列，數值不換行 → 不會重疊
                    <div key={f} style={{ display: 'flex', alignItems: 'flex-start', gap: 16, borderBottom: `1px solid ${C.line}`, padding: '7px 0', lineHeight: 1.4 }}>
                      <span style={{ flex: 1, minWidth: 0, color: C.sub, wordBreak: 'break-word' }}>{SPEC_LABELS[f]}{man(f).manual ? '（手動）' : ''}</span>
                      <span style={{ flexShrink: 0, whiteSpace: 'nowrap', fontWeight: 700 }}>{v(f)} cm</span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
          {manualFields.length > 0 && d.variant === 'installer' && (
            <div style={{ fontSize: 19, color: C.warn, marginTop: 10, wordBreak: 'break-word', lineHeight: 1.45 }}>
              手動修正：{manualFields.map((f) => `${SPEC_LABELS[f]} ${v(f)} cm（知識庫 ${man(f).original ?? '未提供'}${man(f).original !== null ? ' cm' : ''}）`).join('、')}
              {sp.spec_overrides?.note ? `；來源：${sp.spec_overrides.note}` : ''}
            </div>
          )}
          <div style={{ fontSize: 18, color: C.mute, marginTop: 10 }}>規格來源：LG 產品知識庫（{fmtDateTime(new Date(sp.snapshot_at))} 選擇時的資料）</div>
        </div>
      )
    }
    case 'customer-head': {
      const c = d.checks[b.checkIndex]
      const adjust = c.customer.filter((x) => x.kind === 'adjust').length
      const prepare = c.customer.length - adjust
      const confirm = c.result.counts.confirm
      const [color, text] = adjust
        ? [RISK_COLOR.high, `有 ${adjust} 個地方需要調整後才能安裝`]
        : prepare
          ? [C.warn, `可以安裝，有 ${prepare} 件事需要您配合或留意`]
          : [C.ok, '目前評估可以正常安裝']
      return (
        <div>
          <div style={{ fontSize: 34, fontWeight: 800, color: C.ink }}>{c.title.replace('現場檢查', '')}安裝評估</div>
          <div style={{ fontSize: 30, fontWeight: 800, color, marginTop: 10 }}>{text}</div>
          {confirm > 0 && <div style={{ fontSize: 22, color: C.sub, marginTop: 6 }}>另有部分細節，安裝人員會在安裝前與您確認。</div>}
        </div>
      )
    }
    case 'customer-item': {
      const it = d.checks[b.checkIndex].customer[b.itemIndex]
      const adj = it.kind === 'adjust'
      return (
        <div style={{ borderLeft: `6px solid ${adj ? RISK_COLOR.high : C.warn}`, background: adj ? '#fef2f2' : C.soft, borderRadius: 8, padding: '12px 18px', lineHeight: 1.5 }}>
          <div style={{ fontSize: 19, fontWeight: 800, color: adj ? RISK_COLOR.high : C.warn }}>{adj ? '需要調整' : '需要您配合'}</div>
          <div style={{ fontSize: 26, fontWeight: 800, color: C.ink, marginTop: 2, wordBreak: 'break-word' }}>{it.text}</div>
          <div style={{ fontSize: 23, color: C.text, marginTop: 4, wordBreak: 'break-word' }}>{it.action}</div>
        </div>
      )
    }
    case 'customer-final':
      return (
        <div style={{ borderTop: `3px solid ${C.ink}`, paddingTop: 18 }}>
          <div style={{ fontSize: 24, color: C.text, lineHeight: 1.6 }}>
            以上評估依據現場測量與產品規格，實際安裝以安裝人員現場判斷為準。如有任何問題，歡迎隨時與我們聯絡。
          </div>
          <div style={{ fontSize: 22, color: C.sub, marginTop: 20 }}>報告產生時間：{fmtDateTime(d.generatedAt)}</div>
        </div>
      )
    case 'pending': {
      const items = pendingItems(d)
      return (
        <div style={{ border: `3px solid ${RISK_COLOR.high}`, borderRadius: 12, padding: '16px 20px' }}>
          <div style={{ fontSize: 32, fontWeight: 800, color: RISK_COLOR.high }}>施工前待處理（{items.length} 項）</div>
          <div style={{ fontSize: 20, color: C.sub, marginTop: 2 }}>高風險需先排除；「必須人工確認」請在安裝前向客戶或現場再確認</div>
          <div style={{ marginTop: 10 }}>
            {items.map(({ check, f }, i) => (
              <div key={i} style={{ display: 'flex', gap: 14, alignItems: 'baseline', padding: '7px 0', borderBottom: `1px solid ${C.line}`, lineHeight: 1.4 }}>
                <span style={{ flexShrink: 0, width: 150, fontSize: 19, fontWeight: 800, color: RISK_COLOR[f.level], whiteSpace: 'nowrap' }}>{RISK_LABEL[f.level]}</span>
                <span style={{ flex: 1, minWidth: 0, fontSize: 22, color: C.ink, fontWeight: 700, wordBreak: 'break-word' }}>{f.title}</span>
                <span style={{ flexShrink: 0, fontSize: 18, color: C.mute, whiteSpace: 'nowrap' }}>{check.replace('現場檢查', '')}</span>
              </div>
            ))}
          </div>
        </div>
      )
    }
    case 'check-fields': {
      const c = d.checks[b.checkIndex]
      const sec = c.fields[b.sectionIndex]
      return (
        <div>
          {b.sectionIndex === 0 && (
            <div style={{ fontSize: 28, fontWeight: 800, color: C.ink, marginBottom: 6 }}>
              {c.title.replace('現場檢查', '')}現場條件<span style={{ fontSize: 21, fontWeight: 600, color: C.sub, marginLeft: 14 }}>安裝位置：{c.installAreaName ?? '尚未指定'}</span>
            </div>
          )}
          <div style={{ fontSize: 21, fontWeight: 700, color: C.sub, borderBottom: `2px solid ${C.ink}`, paddingBottom: 4 }}>{sec.title}</div>
          {sec.rows.map((r) => (
            <div key={r.label} style={{ display: 'flex', gap: 16, alignItems: 'flex-start', borderBottom: `1px solid ${C.line}`, padding: '7px 0', fontSize: 22, lineHeight: 1.4 }}>
              <span style={{ flex: 1, minWidth: 0, color: C.sub, wordBreak: 'break-word' }}>{r.label}</span>
              <span style={{ flexShrink: 0, maxWidth: '55%', textAlign: 'right', fontWeight: 700, color: r.value ? C.ink : C.warn, wordBreak: 'break-word' }}>{r.value ?? '未填寫'}</span>
            </div>
          ))}
        </div>
      )
    }
    case 'check-shots': {
      const c = d.checks[b.checkIndex]
      const done = c.shots.filter((s) => s.done).length
      return (
        <div>
          <div style={{ fontSize: 21, fontWeight: 700, color: C.sub, borderBottom: `2px solid ${C.ink}`, paddingBottom: 4 }}>拍攝清單（{done} / {c.shots.length}）</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 12px', marginTop: 10 }}>
            {c.shots.map((s) => (
              <span key={s.label} style={{ fontSize: 20, padding: '4px 12px', borderRadius: 999, border: `2px solid ${s.done ? C.ok : C.line}`, color: s.done ? C.ok : C.warn, fontWeight: 700, whiteSpace: 'nowrap' }}>
                {s.done ? '✓ ' : '未拍 '}{s.label}
              </span>
            ))}
          </div>
          <div style={{ fontSize: 18, color: C.mute, marginTop: 8 }}>照片依區域列在後面頁面，說明欄即拍攝項目名稱</div>
        </div>
      )
    }
    case 'check-head': {
      const c = d.checks[b.checkIndex]
      const r = c.result
      return (
        <div>
          <div style={{ fontSize: 34, fontWeight: 800, color: C.ink }}>{c.title}</div>
          <div style={{ display: 'flex', gap: 12, marginTop: 14 }}>
            {RISK_ORDER.map((l) => (
              <div key={l} style={{ flex: 1, border: `2px solid ${r.counts[l] ? RISK_COLOR[l] : C.line}`, borderRadius: 12, padding: '8px 14px' }}>
                <div style={{ fontSize: 20, color: C.sub, fontWeight: 600 }}>{RISK_LABEL[l]}</div>
                <div style={{ fontSize: 40, fontWeight: 800, color: r.counts[l] ? RISK_COLOR[l] : C.mute, fontVariantNumeric: 'tabular-nums' }}>{r.counts[l]}</div>
              </div>
            ))}
          </div>
          <div style={{ fontSize: 20, color: C.sub, marginTop: 10 }}>
            完成度 {r.score.percent}%・{c.note}・系統提醒僅供參考，請以現場判斷為準
          </div>
          {r.findings.length === 0 && <div style={{ fontSize: 24, color: C.ok, marginTop: 12, fontWeight: 700 }}>未發現問題</div>}
        </div>
      )
    }
    case 'finding': {
      const f = d.checks[b.checkIndex].result.findings[b.findingIndex]
      return (
        <div style={{ borderLeft: `6px solid ${RISK_COLOR[f.level]}`, background: f.level === 'high' ? '#fef2f2' : C.soft, borderRadius: 8, padding: '12px 18px', lineHeight: 1.45 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 14 }}>
            <span style={{ flexShrink: 0, fontSize: 20, fontWeight: 800, color: RISK_COLOR[f.level], whiteSpace: 'nowrap' }}>{RISK_LABEL[f.level]}</span>
            <span style={{ flex: 1, minWidth: 0, fontSize: 25, fontWeight: 800, color: C.ink, wordBreak: 'break-word' }}>{f.title}</span>
          </div>
          <div style={{ fontSize: 21, color: C.text, marginTop: 4, wordBreak: 'break-word' }}>{f.why}</div>
          <div style={{ fontSize: 21, color: C.ink, marginTop: 4, wordBreak: 'break-word' }}>建議：{f.suggestion}</div>
          <div style={{ fontSize: 17, color: C.mute, marginTop: 4, wordBreak: 'break-word' }}>依據：{f.basis}</div>
        </div>
      )
    }
    case 'area-head': {
      const a = d.areas[b.areaIndex]
      const st = dimState(a).state
      return (
        <div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 16, borderBottom: `3px solid ${C.ink}`, paddingBottom: 10 }}>
            <div style={{ fontSize: 22, color: C.sub, fontWeight: 700 }}>{String(b.areaIndex + 1).padStart(2, '0')}</div>
            <div style={{ fontSize: 42, fontWeight: 800, color: C.ink, flex: 1, wordBreak: 'break-word' }}>{a.name}</div>
            <div style={{ fontSize: 20, color: C.sub }}>{AREA_KIND_LABEL[a.kind]}</div>
          </div>
          <div style={{ display: 'flex', gap: 16, marginTop: 18 }}>
            <Dim label="寬度 W" v={a.width_cm} />
            <Dim label="深度 D" v={a.depth_cm} />
            <Dim label="高度 H" v={a.height_cm} />
          </div>
          {st !== 'complete' && <div style={{ fontSize: 20, color: C.warn, marginTop: 10 }}>※ 此區域尺寸尚未完整測量</div>}
        </div>
      )
    }
    case 'area-cont': {
      const a = d.areas[b.areaIndex]
      return (
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, borderBottom: `2px solid ${C.line}`, paddingBottom: 8 }}>
          <div style={{ fontSize: 30, fontWeight: 800, color: C.ink }}>{a.name}</div>
          <div style={{ fontSize: 22, color: C.sub }}>（續）</div>
          <div style={{ flex: 1 }} />
          <div style={{ fontSize: 20, color: C.sub, whiteSpace: 'nowrap' }}>
            W {a.width_cm ?? '—'} ・ D {a.depth_cm ?? '—'} ・ H {a.height_cm ?? '—'} cm
          </div>
        </div>
      )
    }
    case 'area-notes':
      return (
        <div style={{ background: C.soft, borderRadius: 12, padding: '14px 18px', fontSize: 24, color: C.text, lineHeight: 1.6, wordBreak: 'break-word', whiteSpace: 'pre-wrap' }}>
          {b.first && <div style={{ fontWeight: 700, color: C.sub, marginBottom: 4 }}>區域備註</div>}
          {b.text}
        </div>
      )
    case 'no-photo':
      return <div style={{ border: `2px dashed ${C.line}`, borderRadius: 12, padding: 22, fontSize: 24, color: C.warn, textAlign: 'center' }}>此區域尚未拍照</div>
    case 'photo-row': {
      const single = b.photos.length === 1
      const w = single ? Math.round(CONTENT_W * 0.66) : PHOTO_CELL_W
      return (
        <div style={{ display: 'flex', gap: PHOTO_GAP, justifyContent: single ? 'center' : 'flex-start' }}>
          {b.photos.map((p) => <Photo key={p.id} p={p} w={w} h={b.height} />)}
        </div>
      )
    }
    case 'final': {
      const sum = d.summary
      return (
        <div style={{ borderTop: `3px solid ${C.ink}`, paddingTop: 18 }}>
          <div style={{ fontSize: 34, fontWeight: 800, color: C.ink }}>整體備註</div>
          <div style={{ fontSize: 25, color: s.notes ? C.text : C.mute, lineHeight: 1.6, marginTop: 10, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{s.notes || '無'}</div>
          <div style={{ fontSize: 34, fontWeight: 800, color: C.ink, marginTop: 28 }}>尚未完成的場勘項目</div>
          {sum.missing.length === 0 && !sum.unsynced ? (
            <div style={{ fontSize: 25, color: C.ok, marginTop: 10, fontWeight: 700 }}>✓ 所有區域尺寸與照片皆已完成</div>
          ) : (
            <ul style={{ margin: '10px 0 0', paddingLeft: 30, fontSize: 25, color: C.text, lineHeight: 1.7 }}>
              {sum.missing.map((m) => <li key={m}>{m}</li>)}
            </ul>
          )}
          <div style={{ fontSize: 22, color: C.sub, marginTop: 28 }}>報告產生時間：{fmtDateTime(d.generatedAt)}</div>
        </div>
      )
    }
  }
}

export const ReportPage = forwardRef<HTMLDivElement, { blocks: Block[]; d: ReportData; page: number; total: number }>(function ReportPage({ blocks, d, page, total }, ref) {
  const style: CSSProperties = { width: PAGE_W, height: PAGE_H, background: '#fff', fontFamily: FONT, color: C.text, position: 'relative', boxSizing: 'border-box', overflow: 'hidden' }
  return (
    <div ref={ref} style={style}>
      <div style={{ position: 'absolute', left: MARGIN_X, right: MARGIN_X, top: MARGIN_TOP, height: HEADER_H - 34, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', borderBottom: `1px solid ${C.line}`, fontSize: 20, color: C.sub }}>
        <div><b style={{ color: C.ink }}>家電場勘紀錄・{VARIANT_LABEL[d.variant]}</b>・客戶：{d.survey.customer_name}</div>
        <div>{d.survey.survey_date ? formatDate(d.survey.survey_date) : ''}</div>
      </div>
      <div style={{ position: 'absolute', left: MARGIN_X, top: MARGIN_TOP + HEADER_H, width: CONTENT_W, display: 'flex', flexDirection: 'column', gap: GAP }}>
        {blocks.map((b) => <BlockView key={b.key} b={b} d={d} />)}
      </div>
      <div style={{ position: 'absolute', left: MARGIN_X, right: MARGIN_X, bottom: MARGIN_BOTTOM, height: FOOTER_H - 18, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', borderTop: `1px solid ${C.line}`, fontSize: 20, color: C.sub }}>
        <div>{d.survey.customer_name}</div>
        <div style={{ fontWeight: 700, color: C.ink }}>第 {page} / {total} 頁</div>
      </div>
    </div>
  )
})

/** 量測容器：每個區塊在內容寬度下的實際高度 */
export function MeasureBox({ children }: { children: ReactNode }) {
  return <div style={{ width: CONTENT_W, fontFamily: FONT, display: 'flex', flexDirection: 'column' }}>{children}</div>
}
