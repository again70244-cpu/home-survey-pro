/**
 * 現場模擬圖：/survey/:id/sim/:tpl
 * 直接用場勘的「安裝空間正面」照片、安裝位置寬度與所選型號合成；全部使用本機資料，離線可用。
 * 合成引擎在 public/visualizer（iframe，同網域）；擺放位置只記在這台裝置，隨時可重新開啟調整。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import { addPhoto, addSurveyProduct, templateRowId, updatePhotoCaption } from '../db/repo'
import { useUserId } from '../auth/AuthProvider'
import { mediaUrl, useMedia } from '../catalog/productMedia'
import { ProductPicker } from '../components/ProductPicker'
import { useToast } from '../components/Toast'
import { Button, Icon } from '../components/ui'
import { cutoutFor, SIM_SHOT_KEY, simPhotos, simUnits } from '../sim/sim'
import { ensurePhotoBlob } from '../sync/engine'
import { TEMPLATES } from '../templates'
import { loadField } from './FieldPage'

const SRC = `${import.meta.env.BASE_URL}visualizer/index.html`
const stateKey = (photoId: string) => `sim:${photoId}`
interface Exported { blob: Blob; width: number; height: number }

export function SimPage() {
  const { id, tpl } = useParams()
  const userId = useUserId()
  const nav = useNavigate()
  const toast = useToast()
  const media = useMedia(userId)
  const def = TEMPLATES.find((t) => t.id === tpl)
  const [tplId, setTplId] = useState<string | null>(null)
  useEffect(() => void (def && templateRowId(id!, def.id).then(setTplId)), [id, def])
  const data = useLiveQuery(async () => {
    if (!def || !tplId) return undefined
    const survey = await db.surveys.get(id!)
    if (!survey || survey.user_id !== userId || survey.deleted_at) return null
    return loadField(def, id!, tplId)
  }, [id, def, tplId, userId])

  const frame = useRef<HTMLIFrameElement>(null)
  const waiting = useRef(new Map<string, { ok: (x: Exported) => void; no: (e: Error) => void }>())
  const photoRef = useRef<string | null>(null)
  const [ready, setReady] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [calibrating, setCalibrating] = useState(true)
  const [unitKey, setUnitKey] = useState<string | null>(null)
  const [photoId, setPhotoId] = useState<string | null>(null)
  const [picking, setPicking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const photos = useMemo(() => (data ? simPhotos(data.photos) : []), [data])
  const { units, missing } = useMemo(
    () => (def && data ? simUnits(def, data.products, data.values.stacked === 'yes') : { units: [], missing: [] }),
    [def, data],
  )
  const photo = photos.find((p) => p.id === photoId) ?? photos[0] ?? null
  const unit = units.find((u) => u.key === unitKey) ?? units[0] ?? null
  const spaceW = data?.installArea?.width_cm ?? null
  const active = !!photo && !!unit

  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.origin !== location.origin || !frame.current || e.source !== frame.current.contentWindow || e.data?.hsp !== 1) return
      const m = e.data
      if (m.type === 'ready') setReady(true)
      else if (m.type === 'loaded') setLoaded(true)
      else if (m.type === 'mode') setCalibrating(!!m.cal)
      else if (m.type === 'state' && photoRef.current) void db.meta.put({ key: stateKey(photoRef.current), value: m.state })
      else if (m.type === 'exported') { waiting.current.get(m.id)?.ok(m); waiting.current.delete(m.id) }
      else if (m.type === 'error') {
        if (m.id) { waiting.current.get(m.id)?.no(new Error(m.message)); waiting.current.delete(m.id) }
        else setError(String(m.message))
      }
    }
    window.addEventListener('message', on)
    return () => window.removeEventListener('message', on)
  }, [])
  useEffect(() => { if (!active) { setReady(false); setLoaded(false) } }, [active])

  // 照片、型號、現場寬度或去背圖改變時，重新送給合成引擎
  const cutPaths = unit && media ? unit.parts.map((p) => cutoutFor(p.model, media)?.path ?? '') : null
  const loadKey = photo && unit && (cutPaths || unit.model3d) ? JSON.stringify([photo.id, unit, spaceW, unit.model3d ? '' : cutPaths]) : ''
  useEffect(() => {
    if (!ready || !loadKey || !photo || !unit) return
    let alive = true
    setLoaded(false); setError('')
    void (async () => {
      const blob = await ensurePhotoBlob(photo.id)
      if (!blob) { if (alive) setError('這張照片還沒下載到這台裝置，連上網路後再試'); return }
      const parts = await Promise.all(unit.parts.map(async (p, i) => {
        const path = unit.model3d ? '' : cutPaths?.[i]
        const url = path ? await mediaUrl(path).catch(() => null) : null
        return { ...p, front: url ? await (await fetch(url)).blob() : null }
      }))
      const state = (await db.meta.get(stateKey(photo.id)))?.value ?? null
      if (!alive) return
      photoRef.current = photo.id
      frame.current?.contentWindow?.postMessage(
        { hsp: 1, type: 'load', photo: blob, spaceW, state, product: { model: unit.label, w: unit.w, h: unit.h, d: unit.d, model3d: unit.model3d, parts } },
        location.origin,
      )
    })().catch((e) => alive && setError(e instanceof Error ? e.message : String(e)))
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, loadKey])

  if (!def) return <p className="p-8 text-center text-sub">找不到這個現場檢查</p>
  if (data === undefined) return null
  if (data === null) return <p className="p-8 text-center text-sub">這筆場勘不存在或已刪除</p>

  const label = unit ? `示意圖，以現場丈量為準｜${unit.label}　寬 ${unit.w} × 深 ${unit.d} × 高 ${unit.h} cm` : ''
  const exportImage = () => new Promise<Exported>((ok, no) => {
    const rid = crypto.randomUUID()
    waiting.current.set(rid, { ok, no })
    setTimeout(() => { if (waiting.current.delete(rid)) no(new Error('產生圖片逾時，請再試一次')) }, 20000)
    frame.current?.contentWindow?.postMessage({ hsp: 1, type: 'export', id: rid, label }, location.origin)
  })
  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    try { await fn() } catch (e) { if (!(e instanceof Error && e.name === 'AbortError')) toast(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  const save = () => run(async () => {
    const x = await exportImage()
    const pid = await addPhoto(photo!.area_id, x, SIM_SHOT_KEY)
    await updatePhotoCaption(pid, `模擬圖 ${unit!.label}（示意，以現場丈量為準）`)
    toast('模擬圖已存到場勘，報告會一起附上')
  })
  const share = () => run(async () => {
    const x = await exportImage()
    const file = new File([x.blob], `模擬圖-${unit!.label.replace(/[^\w-]+/g, '-')}.jpg`, { type: 'image/jpeg' })
    if (navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file] })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(x.blob); a.download = file.name; a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 10000)
  })
  const chip = (on: boolean) => `h-10 shrink-0 rounded-full px-4 text-[14px] ${on ? 'glass-dark' : 'glass text-ink'}`

  return (
    <div className="fixed inset-0 z-30 flex flex-col bg-canvas">
      <header className="flex items-center gap-3 px-3 pb-2 pt-[calc(env(safe-area-inset-top)+0.6rem)]">
        <button type="button" onClick={() => nav(-1)} aria-label="返回" className="glass flex h-11 w-11 shrink-0 items-center justify-center rounded-full">{Icon.back}</button>
        <h1 className="min-w-0 flex-1 truncate text-[18px]">現場模擬圖</h1>
        <button type="button" onClick={() => setPicking(true)} className="glass h-11 shrink-0 rounded-full px-4 text-[14px] text-ink">選型號</button>
      </header>
      {(units.length > 1 || photos.length > 1) && (
        <div className="flex gap-2 overflow-x-auto px-3 pb-2">
          {units.length > 1 && units.map((u) => <button key={u.key} type="button" aria-pressed={u.key === unit?.key} onClick={() => setUnitKey(u.key)} className={chip(u.key === unit?.key)}>{u.label}</button>)}
          {photos.length > 1 && photos.map((p, i) => <button key={p.id} type="button" aria-pressed={p.id === photo?.id} onClick={() => setPhotoId(p.id)} className={chip(p.id === photo?.id)}>照片 {photos.length - i}</button>)}
        </div>
      )}
      {missing.length > 0 && <p className="px-4 pb-2 text-[13px] text-[#f6c27a]">{missing.join('、')} 缺少寬高深，無法模擬。請到「產品與資料」修正規格。</p>}
      {error && <p className="px-4 pb-2 text-[13px] text-[#ff8a8a]" role="alert">{error}</p>}

      {active ? (
        <>
          <iframe ref={frame} src={SRC} title="現場模擬圖" className="min-h-0 w-full flex-1 border-0 bg-canvas" data-testid="sim-frame" data-loaded={loaded ? 1 : 0} />
          {!calibrating && (
            <div className="flex gap-2 px-4 pb-[calc(env(safe-area-inset-bottom)+0.8rem)] pt-3">
              <Button variant="secondary" className="h-14 shrink-0 px-6" disabled={!loaded || busy} onClick={() => void share()}>分享</Button>
              <Button className="h-14 min-w-0 flex-1" disabled={!loaded || busy} onClick={() => void save()}>{busy ? '處理中…' : '存到場勘'}</Button>
            </div>
          )}
        </>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 px-8 text-center">
          <p className="text-[17px]">{!unit ? '先選要擺的型號' : '先拍一張安裝空間正面的照片'}</p>
          {!unit
            ? <Button className="h-14 px-8" onClick={() => setPicking(true)}>選型號</Button>
            : <Button className="h-14 px-8" onClick={() => nav(`/survey/${id}/field/${def.id}?step=0`)}>{Icon.camera} 去拍照</Button>}
        </div>
      )}
      {picking && (
        <ProductPicker
          selected={data.products.map((p) => p.catalog_product_id).filter((x): x is string => !!x)}
          onClose={() => setPicking(false)}
          onPick={(p) => void run(async () => {
            const had = data.products.some((x) => x.catalog_product_id === p.id)
            if (!had) await addSurveyProduct(id!, p)
            setUnitKey(p.model_code)
            setPicking(false)
            if (!had) toast(`已把 ${p.model_code} 加入這筆場勘`)
          })}
        />
      )}
    </div>
  )
}
