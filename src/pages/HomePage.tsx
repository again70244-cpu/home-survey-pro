import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import { useUserId } from '../auth/AuthProvider'
import { formatDate, normalize } from '../lib/format'
import { BottomBar, Button, Icon, SettingsButton, StickySearch, TabHeader } from '../components/ui'
import { RowSync } from '../components/SyncBadge'
import { SyncStatusBar } from '../components/SyncStatusBar'

export function HomePage() {
  const userId = useUserId()
  const nav = useNavigate()
  const [q, setQ] = useState('')

  const surveys = useLiveQuery(
    () =>
      db.surveys
        .where('user_id')
        .equals(userId)
        .filter((s) => !s.deleted_at)
        .toArray()
        .then((rows) =>
          rows.sort((a, b) => (b.survey_date ?? '').localeCompare(a.survey_date ?? '') || b.updated_at.localeCompare(a.updated_at)),
        ),
    [userId],
  )

  const conflictIds = useLiveQuery(
    () => db.conflicts.where('userId').equals(userId).toArray().then((cs) => new Set(cs.map((c) => (c.table === 'surveys' ? c.rowId : (c.local.survey_id as string))))),
    [userId],
  )

  // 每筆場勘的照片數（清單上直接看到進度）
  const photoCounts = useLiveQuery(async () => {
    const m = new Map<string, number>()
    await db.survey_photos.where('user_id').equals(userId).each((p) => { if (!p.deleted_at) m.set(p.survey_id, (m.get(p.survey_id) ?? 0) + 1) })
    return m
  }, [userId])

  const filtered = useMemo(() => {
    const k = normalize(q)
    if (!surveys || !k) return surveys
    return surveys.filter((s) =>
      [s.customer_name, s.customer_phone, s.customer_address, s.product_model].some((f) => normalize(f).includes(k)),
    )
  }, [surveys, q])

  return (
    <div className="min-h-dvh pb-28">
      <TabHeader
        title="場勘紀錄"
        meta={<><span>{surveys?.length ?? 0} 筆</span><SyncStatusBar compact /></>}
        right={<SettingsButton onClick={() => nav('/settings')} />}
      />
      <StickySearch value={q} onChange={setQ} placeholder="搜尋姓名、電話、地址、型號" label="搜尋場勘紀錄" />
      <main className="mx-auto max-w-2xl px-6">
        <div className="mt-2"><SyncStatusBar alertsOnly /></div>

        {filtered === undefined ? (
          <p className="py-10 text-center text-sub">讀取中…</p>
        ) : filtered.length === 0 ? (
          <div className="py-16 text-center">
            {q ? (
              <p className="text-sub">找不到符合「{q}」的場勘紀錄</p>
            ) : (
              <>
                <p className="text-lg font-light text-ink">還沒有場勘紀錄</p>
                <p className="mt-1 text-sm text-sub">點下方「新增場勘」開始第一筆</p>
              </>
            )}
          </div>
        ) : (
          <ul className="glass-card mt-4 px-4">
            {filtered.map((s) => (
              <li key={s.id} className="border-b border-line">
                <Link to={`/survey/${s.id}`} className="flex items-center gap-3 py-3.5 active:bg-sand">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="truncate text-[17px] text-ink">{s.customer_name || '（未填姓名）'}</span>
                      <span className="shrink-0 text-[12px] tabular-nums text-sub">{formatDate(s.survey_date)}</span>
                    </div>
                    <div className="mt-1 flex items-center gap-3 text-[13px] text-ink/75">
                      <span className="shrink-0">{s.product_model || '未填型號'}</span>
                      <span className="shrink-0 text-sub" data-testid="row-photos">照片 {photoCounts?.get(s.id) ?? 0}</span>
                      {s.customer_address && <span className="truncate text-sub">{s.customer_address}</span>}
                    </div>
                    {(s._dirty || s._syncError || conflictIds?.has(s.id)) && (
                      <div className="mt-2">
                        <RowSync row={s} hasConflict={conflictIds?.has(s.id)} />
                      </div>
                    )}
                  </div>
                  <span className="text-ink/40">{Icon.chevron}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </main>

      <BottomBar raised>
        <Button className="h-14 w-full" onClick={() => nav('/survey/new')}>
          {Icon.plus} 新增場勘
        </Button>
      </BottomBar>
    </div>
  )
}
