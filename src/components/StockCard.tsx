/** 產品頁的「集雅社到貨」：資料只來自每週庫存表；沒有權限時不顯示 */
import { useUserId } from '../auth/AuthProvider'
import { becameDiscontinued, findStock, firstArrival, shortDate, useStock } from '../stock/stock'
import { NewEolChip, StatusChip, WeekBars } from './StockCharts'

export function StockCard({ model }: { model: string }) {
  const userId = useUserId()
  const { state, data } = useStock(userId)
  if (state !== 'ready' || !data?.reportDate) return null
  const rows = findStock(data, model)
  return (
    <section className="glass-card mb-6 p-5" aria-label="集雅社到貨">
      <div className="flex items-baseline justify-between">
        <h2 className="text-xs font-medium tracking-[0.18em] text-sub">集雅社到貨</h2>
        <span className="text-[12px] text-sub">{shortDate(data.reportDate)} 庫存表・預計</span>
      </div>
      {rows.length === 0 && <p className="mt-2 text-[14px] text-ink/75">庫存表中沒有這個型號</p>}
      {rows.map((r) => {
        const fi = firstArrival(r)
        return (
          <div key={r.model} className="mt-3" data-stock-model={r.model}>
            <div className="flex items-center gap-2">
              {rows.length > 1 && <span className="text-[14px] text-ink">{r.model}</span>}
              <StatusChip status={r.status} />
              {becameDiscontinued(r) && <NewEolChip />}
              <span className={`text-[14px] ${fi >= 0 ? 'text-accent' : 'text-sub'}`}>{fi >= 0 ? `最快 ${shortDate(data.weekDates[fi])} 到 ${r.arrivals[fi]} 台` : '未來幾週沒有預計到貨'}</span>
            </div>
            {becameDiscontinued(r) && <p className="mt-2 text-[13px] text-[#fca5a5]" data-testid="new-eol-note">本週起停產{data.prevReportDate ? `（${shortDate(data.prevReportDate)} 庫存表還是${r.prev_status}）` : `（上週還是${r.prev_status}）`}</p>}
            <WeekBars weekDates={data.weekDates} values={r.arrivals} label={`${r.model} 各週預計到店`} />
            {r.next_ship && <p className="mt-2 text-[13px] text-sub">新下單預計可出貨：{shortDate(r.next_ship)}</p>}
          </div>
        )
      })}
    </section>
  )
}
