/** 新增／編輯活動：標題、期間、說明、圖片（拍照或從相簿選）、適用產品 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import { useUserId } from '../auth/AuthProvider'
import { Button, ErrorBox, Field, Icon, IconButton, PageTitle, TextArea, TextInput, TopBar } from '../components/ui'
import { ProductPicker } from '../components/ProductPicker'
import { useToast } from '../components/Toast'
import { deletePromo, promoTiers, removePromoImages, savePromo, uploadPromoImage, usePromoImageUrls, usePromos, type PromoTier } from '../promo/promo'
import { modelKey } from '../stock/stock'

const MAX_IMAGES = 20
type Img = { key: string; path?: string; file?: File; preview?: string }

export function PromoEditPage() {
  const { pid } = useParams()
  const isNew = !pid
  const userId = useUserId()
  const nav = useNavigate()
  const toast = useToast()
  const promos = usePromos(userId)
  const existing = promos?.find((x) => x.id === pid)
  const id = useMemo(() => pid ?? crypto.randomUUID(), [pid])

  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  // 對照表：每列「型號 → 贈品」
  const [tiers, setTiers] = useState<PromoTier[]>([{ models: [], gift: '' }])
  const [imgs, setImgs] = useState<Img[]>([])
  const [loaded, setLoaded] = useState(isNew)
  const [picking, setPicking] = useState<number | null>(null) // 正在幫第幾列選型號
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (loaded || !existing) return
    setTitle(existing.title); setBody(existing.body ?? ''); setStart(existing.start_date ?? ''); setEnd(existing.end_date ?? '')
    setTiers(promoTiers(existing).length ? promoTiers(existing).map((t) => ({ models: [...t.models], gift: t.gift })) : [{ models: [], gift: '' }]); setImgs(existing.image_paths.map((p) => ({ key: p, path: p }))); setLoaded(true)
  }, [existing, loaded])
  useEffect(() => () => imgs.forEach((i) => i.preview && URL.revokeObjectURL(i.preview)), []) // eslint-disable-line react-hooks/exhaustive-deps

  const urls = usePromoImageUrls(imgs.filter((i) => i.path).map((i) => i.path!))
  const catalog = useLiveQuery(() => db.catalog_products.toArray(), [])
  const allModels = tiers.flatMap((t) => t.models)
  const selectedIds = useMemo(() => {
    const keys = new Set((picking === null ? [] : tiers[picking]?.models ?? []).map(modelKey))
    return (catalog ?? []).filter((p) => keys.has(modelKey(p.model_code))).map((p) => p.id)
  }, [catalog, tiers, picking])
  const setTier = (i: number, t: Partial<PromoTier>) => setTiers((x) => x.map((y, k) => (k === i ? { ...y, ...t } : y)))

  function addFiles(list: FileList | null) {
    if (!list) return
    const room = MAX_IMAGES - imgs.length
    const files = [...list].filter((f) => f.type.startsWith('image/')).slice(0, room)
    if (list.length > room) toast(`每個活動最多 ${MAX_IMAGES} 張圖片`)
    setImgs((x) => [...x, ...files.map((f) => ({ key: crypto.randomUUID(), file: f, preview: URL.createObjectURL(f) }))])
  }

  async function save() {
    setError('')
    if (!title.trim()) return setError('請填寫活動名稱')
    if (start && end && start > end) return setError('結束日期不能早於開始日期')
    if (!navigator.onLine) return setError('目前離線，連上網路後再儲存')
    try {
      const paths: string[] = []
      const fresh = imgs.filter((i) => i.file)
      let n = 0
      for (const i of imgs) {
        if (i.path) { paths.push(i.path); continue }
        setBusy(`上傳圖片 ${++n} / ${fresh.length}…`)
        paths.push(await uploadPromoImage(userId, id, i.file!))
      }
      setBusy('儲存中…')
      await savePromo(userId, id, { title, body, start_date: start || null, end_date: end || null, tiers, image_paths: paths }, isNew)
      // 編輯時刪掉的舊圖片：儲存成功後才移除檔案
      if (existing) await removePromoImages(existing.image_paths.filter((p) => !paths.includes(p)))
      toast('活動已儲存')
      nav(`/catalog/promo/${id}`, { replace: true })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy('')
    }
  }

  async function remove() {
    if (!existing || !confirm(`確定要刪除活動「${existing.title}」？圖片也會一起刪除。`)) return
    try {
      setBusy('刪除中…')
      await deletePromo(userId, existing)
      toast('已刪除活動')
      nav('/catalog', { replace: true })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy('')
    }
  }

  if (!isNew && !existing) return <div className="min-h-dvh p-8 text-center text-sub">{promos === undefined ? '讀取中…' : '找不到這個活動'}</div>

  return (
    <div className="min-h-dvh pb-32">
      <TopBar left={<IconButton label="返回" onClick={() => nav(-1)}>{Icon.back}取消</IconButton>} />
      <main className="mx-auto max-w-2xl px-6">
        <PageTitle eyebrow="PROMOTION" title={isNew ? '新增活動' : '編輯活動'} />
        <section className="glass-card space-y-5 p-5">
          <Field label="活動名稱">
            <TextInput value={title} onChange={(e) => setTitle(e.target.value)} maxLength={100} placeholder="例如：年終洗衣機加購優惠" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="開始日期" hint="選填">
              <TextInput type="date" value={start} onChange={(e) => setStart(e.target.value)} />
            </Field>
            <Field label="結束日期" hint="選填">
              <TextInput type="date" value={end} onChange={(e) => setEnd(e.target.value)} />
            </Field>
          </div>
          <Field label="共同說明" hint="選填，所有型號都適用的條件，例如「12/31前實銷」">
            <TextArea value={body} onChange={(e) => setBody(e.target.value)} maxLength={4000} rows={5} placeholder="活動內容、條件、注意事項" />
          </Field>
        </section>

        <section className="glass-card mt-3 p-5" aria-label="活動圖片">
          <div className="flex items-baseline justify-between">
            <h2 className="text-xs font-medium tracking-[0.18em] text-sub">圖片（{imgs.length} / {MAX_IMAGES}）</h2>
          </div>
          {imgs.length > 0 && (
            <ul className="mt-3 grid grid-cols-3 gap-2">
              {imgs.map((i, idx) => (
                <li key={i.key} className="relative aspect-square overflow-hidden rounded-xl bg-white/[0.06]" data-img={i.path ? 'saved' : 'new'}>
                  {(i.preview || (i.path && urls[i.path])) && <img src={i.preview ?? urls[i.path!]} alt="" className="h-full w-full object-cover" />}
                  <button type="button" aria-label={`移除第 ${idx + 1} 張圖片`} onClick={() => setImgs((x) => x.filter((y) => y.key !== i.key))} className="absolute right-1 top-1 flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-[18px] text-white">×</button>
                </li>
              ))}
            </ul>
          )}
          <Button type="button" variant="secondary" className="mt-3 w-full" disabled={imgs.length >= MAX_IMAGES} onClick={() => fileRef.current?.click()}>
            {Icon.camera} 拍照或選擇圖片
          </Button>
          <input ref={fileRef} type="file" accept="image/*" multiple className="hidden" data-testid="promo-file" onChange={(e) => { addFiles(e.target.files); e.target.value = '' }} />
          <p className="mt-2 text-xs text-sub">圖片會自動壓縮後存到你的私人空間，只有你的帳號看得到。</p>
        </section>

        <section className="glass-card mt-3 p-5" aria-label="型號與贈品">
          <h2 className="text-xs font-medium tracking-[0.18em] text-sub">型號與贈品（{allModels.length} 款）</h2>
          <p className="mt-1 text-[12px] text-sub">一列＝哪些型號送什麼。送一樣東西的型號放同一列；儲存時贈品相同的列會自動合併。</p>
          <ul className="mt-3 space-y-3">
            {tiers.map((t, i) => (
              <li key={i} className="rounded-xl border border-white/[0.1] bg-white/[0.03] p-3" data-tier-row={i}>
                <div className="flex flex-wrap gap-1.5">
                  {t.models.map((m) => (
                    <span key={m} className="inline-flex h-8 items-center gap-1 rounded-full border border-white/15 pl-3 pr-1 text-[13px] text-ink">
                      {m}
                      <button type="button" aria-label={`移除 ${m}`} onClick={() => setTier(i, { models: t.models.filter((x) => x !== m) })} className="h-6 w-6 rounded-full text-sub active:bg-white/10">×</button>
                    </span>
                  ))}
                  <button type="button" onClick={() => setPicking(i)} className="glass inline-flex h-8 items-center gap-1 rounded-full px-3 text-[13px] text-ink">{Icon.plus} 選型號</button>
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <span className="shrink-0 text-[14px] text-sub">送</span>
                  <TextInput value={t.gift} onChange={(e) => setTier(i, { gift: e.target.value })} maxLength={200} placeholder="例如：即享券 6000" aria-label={`第 ${i + 1} 列贈品`} />
                  {tiers.length > 1 && <button type="button" aria-label={`刪除第 ${i + 1} 列`} onClick={() => setTiers((x) => x.filter((_, k) => k !== i))} className="glass h-9 shrink-0 rounded-full px-3 text-[13px] text-red-700">刪除</button>}
                </div>
              </li>
            ))}
          </ul>
          <Button type="button" variant="secondary" className="mt-3 w-full" onClick={() => setTiers((x) => [...x, { models: [], gift: '' }])}>{Icon.plus} 新增一列</Button>
        </section>

        <ErrorBox>{error}</ErrorBox>
        {!isNew && (
          <button type="button" onClick={() => void remove()} disabled={!!busy} className="glass mt-8 h-12 w-full rounded-full text-sm text-red-700">刪除這個活動</button>
        )}
      </main>

      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-20 px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-3">
        <div className="pointer-events-auto mx-auto max-w-2xl">
          <Button type="button" disabled={!!busy || !loaded} onClick={() => void save()} className="h-14 w-full">{busy || (isNew ? '建立活動' : '儲存修改')}</Button>
        </div>
      </div>

      {picking !== null && (
        <ProductPicker
          selected={selectedIds}
          onClose={() => setPicking(null)}
          onPick={(p) => setTiers((x) => x.map((t, k) => {
            const has = t.models.some((m) => modelKey(m) === modelKey(p.model_code))
            if (k === picking) return has ? t : { ...t, models: [...t.models, p.model_code] }
            // 同一型號只會在一列：從其他列移除
            return has ? { ...t, models: t.models.filter((m) => modelKey(m) !== modelKey(p.model_code)) } : t
          }))}
        />
      )}
    </div>
  )
}
