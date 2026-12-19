/** 交期延後清單、已取消清單：表格內容（CSV／Excel 共用） */
import type { DelayedOrder, ShipRow } from './riskCalc'
import { md } from './riskCalc'

type Rows = (string | number | null)[][]

export function delayRows(list: DelayedOrder[]): Rows {
  return [
    ['型號', '通路', '訂單編號-項次', '數量', '下單日', '預計到貨日歷程', '延後次數', '約定到貨日', '逾期未約定', '狀態', '最新來源'],
    ...list.map((o) => [
      o.model, o.channel, o.key, o.qty, o.orderDate, o.history.map((h) => `${md(h.date)}（${md(h.at)}）`).join(' → '),
      o.postponed, o.appointment, o.overdue ? '是' : '', o.state, o.history[o.history.length - 1]?.source ?? '',
    ]),
  ]
}

export function cancelledRows(list: (ShipRow & { file: string })[]): Rows {
  return [
    ['型號', '店別', '出貨單號', '順序', '數量', '訂單編號', '貨況', '預計到貨日期', '出貨狀況日期'],
    ...list.map((r) => [r.model, r.store, r.shipNo, r.seq, r.qty, r.orderNo, r.status, r.eta, r.file]),
  ]
}
