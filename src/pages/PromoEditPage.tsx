/** 新增／編輯活動：標題、期間、說明、圖片（拍照或從相簿選）、適用產品 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import { useUserId } from '../auth/AuthProvider'
import { Button, ErrorBox, Field, Icon, IconButton, PageTitle, TextArea, TextInput, TopBar } from '../components/ui'
import { ProductPicker } from '../components/ProductPicker'
import { useToast } from '../components/Toast'
import { deletePromo, removePromoImages, savePromo, uploadPromoImage, usePromoImageUrls, usePromos } from '../promo/promo'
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
  const [models, setModels] = useState<string[]>([])
  const [imgs, setImgs] = useState<Img[]>([])
  const [loaded, setLoaded] = useState(isNew)
  const [picking, setPicking] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (loaded || !existing) return
    setTitle(existing.title); setBody(existing.body ?? ''); setStart(existing.start_date ?? ''); setEnd(existing.end_date ?? '')
    setModels(existing.model_codes); setImgs(existing.image_paths.map((p) => ({ key: p, path: p }))); setLoaded(true)
  }, [existing, loaded])
  useEffect(() => () => imgs.forEach((i) => i.preview && URL.revokeObjectURL(i.preview)), []) // eslint-disable-line react-hooks/exhaustive-deps

  const urls = usePromoImageUrls(imgs.filter((i) => i.path).map((i) => i.path!))
  const catalog = useLiveQuery(() => db.catalog_products.toArray(), [])
  const selectedIds = useMemo(() => {
    const keys = new Set(models.map(modelKey))
    return (catalog ?? []).filter((p) => keys.has(modelKey(p.model_code))).map((p) => p.id)
  }, [catalog, models])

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
      await savePromo(userId, id, { title, body, start_date: start || null, end_date: end || null, model_codes: models, image_paths: paths }, isNew)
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
          <Field label="活動說明" hint="選填">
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

        <section className="glass-card mt-3 p-5" aria-label="適用產品">
          <h2 className="text-xs font-medium tracking-[0.18em] text-sub">適用產品（{models.length}）</h2>
          {models.length > 0 && (
            <ul className="mt-2 divide-y divide-line">
              {models.map((m) => (
                <li key={m} className="flex items-center justify-between py-2.5">
                  <span className="text-[16px] text-ink">{m}</span>
                  <button type="button" aria-label={`移除產品 ${m}`} onClick={() => setModels((x) => x.filter((y) => y !== m))} className="glass inline-flex h-9 items-center rounded-full px-3 text-[13px] text-red-700">移除</button>
                </li>
              ))}
            </ul>
          )}
          <Button type="button" variant="secondary" className="mt-3 w-full" onClick={() => setPicking(true)}>{Icon.plus} 從產品知識庫選擇</Button>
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

      {picking && (
        <ProductPicker
          selected={selectedIds}
          onClose={() => setPicking(false)}
          onPick={(p) => setModels((x) => (x.some((m) => modelKey(m) === modelKey(p.model_code)) ? x : [...x, p.model_code]))}
        />
      )}
    </div>
  )
}
