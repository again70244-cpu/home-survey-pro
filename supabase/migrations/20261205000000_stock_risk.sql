-- 型號到貨風險判斷：每週 LG 庫存表的型號層級數字 + 未出貨訂單的交期追蹤
-- 只新增資料表與函式，不修改既有資料表。
--
-- 安全
-- - 只有 stock_readers 白名單中的帳號能讀（沿用 is_stock_reader）；其他帳號、匿名讀到 0 筆
-- - 一般使用者不能寫入；寫入只透過 risk-sync Edge Function（service role）呼叫 risk_apply_snapshot
-- - 不存客戶姓名、收貨地址、電話、備註；已出貨訂單不存訂單編號（只有型號 × 通路 × 發票日的數量合計，放在 models 裡）
-- - 未出貨訂單存 LG 訂單編號（追蹤交期延後）：出貨或取消（下一期不再出現）即刪除；90 天沒更新也刪除

create table if not exists public.risk_snapshots (
  id uuid primary key default gen_random_uuid(),
  report_date date not null,                 -- 快照日期（信件主旨 / 檔名 LGyymmdd）
  sheet_date date,                           -- 主表名稱 LGmmdd 推得的日期（與 report_date 不同時，畫面提示）
  message_id text not null unique,
  request_id text not null unique,
  week_dates date[] not null,                -- 主表 5 個「預計到店日」
  model_count int not null,
  models jsonb not null,                     -- 每個型號的數字（主表、庫存表、供貨計劃表、分配量、集雅社庫存、訂單合計）
  received_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists risk_snapshots_report_date on public.risk_snapshots (report_date desc, created_at desc);

create table if not exists public.risk_orders (
  order_key text primary key check (order_key ~ '^[0-9]{4,12}-[0-9]{1,6}$'),  -- Sales Document No-Item
  model_code text not null check (length(model_code) between 1 and 60),
  channel text not null check (length(channel) between 1 and 40),         -- Sold-to Name
  qty int not null,
  sub_status text check (sub_status is null or length(sub_status) <= 20),
  state text check (state is null or length(state) <= 10),
  order_date date,
  appointment_date date,
  promised_dates date[] not null default '{}',    -- 每期的預計到貨日（有變動才追加）
  promised_reports date[] not null default '{}',  -- 對應的快照日期
  first_report date not null,
  last_report date not null,
  updated_at timestamptz not null default now()
);
create index if not exists risk_orders_model on public.risk_orders (model_code);

create table if not exists public.risk_sync_runs (
  id uuid primary key default gen_random_uuid(),
  request_id text,
  status text not null check (status in ('success', 'duplicate', 'failed')),
  report_date date,
  model_count int,
  order_count int,
  error text,
  created_at timestamptz not null default now()
);
create index if not exists risk_sync_runs_created on public.risk_sync_runs (created_at desc);

alter table public.risk_snapshots enable row level security;
alter table public.risk_orders enable row level security;
alter table public.risk_sync_runs enable row level security;

drop policy if exists risk_snapshots_read on public.risk_snapshots;
create policy risk_snapshots_read on public.risk_snapshots for select to authenticated using (public.is_stock_reader());
drop policy if exists risk_orders_read on public.risk_orders;
create policy risk_orders_read on public.risk_orders for select to authenticated using (public.is_stock_reader());
drop policy if exists risk_runs_read on public.risk_sync_runs;
create policy risk_runs_read on public.risk_sync_runs for select to authenticated using (public.is_stock_reader());

revoke all on public.risk_snapshots, public.risk_orders, public.risk_sync_runs from anon, authenticated;
grant select on public.risk_snapshots, public.risk_orders, public.risk_sync_runs to authenticated;

-- 寫入：單一交易
-- - 同一封信重送：略過；比最新一份還舊：略過（Apps Script 由舊到新依序匯入）
-- - 同一天重送：取代那一天的快照
-- - 訂單：預計到貨日有變動才追加到歷程；這一期沒出現的單（已出貨／取消）刪除
-- - 只保留最近 8 期快照
create or replace function public.risk_apply_snapshot(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  sid uuid;
  rd date := (p->>'report_date')::date;
  weeks date[];
  nm int := jsonb_array_length(p->'models');
  no int := jsonb_array_length(p->'orders');
begin
  if exists (select 1 from risk_snapshots where message_id = p->>'message_id') then
    insert into risk_sync_runs (request_id, status, report_date, model_count, order_count) values (p->>'request_id', 'duplicate', rd, 0, 0);
    return jsonb_build_object('status', 'duplicate');
  end if;
  if exists (select 1 from risk_snapshots where report_date > rd) then
    insert into risk_sync_runs (request_id, status, report_date, model_count, order_count, error) values (p->>'request_id', 'duplicate', rd, 0, 0, '比現有快照舊，略過');
    return jsonb_build_object('status', 'older');
  end if;
  select coalesce(array_agg(x::date order by o), '{}') into weeks from jsonb_array_elements_text(p->'week_dates') with ordinality as t(x, o);
  delete from risk_snapshots where report_date = rd;
  insert into risk_snapshots (report_date, sheet_date, message_id, request_id, week_dates, model_count, models, received_at)
  values (rd, nullif(p->>'sheet_date', '')::date, p->>'message_id', p->>'request_id', weeks, nm, p->'models', nullif(p->>'received_at', '')::timestamptz)
  returning id into sid;

  insert into risk_orders as r (order_key, model_code, channel, qty, sub_status, state, order_date, appointment_date,
                                promised_dates, promised_reports, first_report, last_report, updated_at)
  select o->>'k', o->>'model', o->>'ch', (o->>'qty')::int, nullif(o->>'sub', ''), nullif(o->>'st', ''),
         nullif(o->>'od', '')::date, nullif(o->>'ap', '')::date,
         case when nullif(o->>'pa', '') is null then '{}'::date[] else array[(o->>'pa')::date] end,
         case when nullif(o->>'pa', '') is null then '{}'::date[] else array[rd] end,
         rd, rd, now()
  from jsonb_array_elements(p->'orders') as o
  on conflict (order_key) do update set
    model_code = excluded.model_code, channel = excluded.channel, qty = excluded.qty,
    sub_status = excluded.sub_status, state = excluded.state, order_date = excluded.order_date,
    appointment_date = excluded.appointment_date,
    promised_dates = case
      when cardinality(excluded.promised_dates) = 0 then r.promised_dates
      when cardinality(r.promised_dates) > 0 and r.promised_dates[cardinality(r.promised_dates)] = excluded.promised_dates[1] then r.promised_dates
      else r.promised_dates || excluded.promised_dates end,
    promised_reports = case
      when cardinality(excluded.promised_dates) = 0 then r.promised_reports
      when cardinality(r.promised_dates) > 0 and r.promised_dates[cardinality(r.promised_dates)] = excluded.promised_dates[1] then r.promised_reports
      else r.promised_reports || rd end,
    last_report = rd, updated_at = now();

  -- 這一期沒出現的單（已出貨、取消，或同一天重送時被拿掉）＝不再是未出貨訂單 → 刪除
  delete from risk_orders where order_key not in (select o->>'k' from jsonb_array_elements(p->'orders') as o)
    or updated_at < now() - interval '90 days';
  delete from risk_snapshots where id in (select id from risk_snapshots order by report_date desc, created_at desc offset 8);
  delete from risk_sync_runs where created_at < now() - interval '90 days';
  insert into risk_sync_runs (request_id, status, report_date, model_count, order_count) values (p->>'request_id', 'success', rd, nm, no);
  return jsonb_build_object('status', 'success', 'snapshot_id', sid, 'models', nm, 'orders', no);
end $$;

create or replace function public.risk_record_failed_run(p jsonb) returns void
language sql security definer set search_path = public as $$
  insert into risk_sync_runs (request_id, status, error) values (left(p->>'request_id', 80), 'failed', left(p->>'error', 500));
$$;

revoke all on function public.risk_apply_snapshot(jsonb) from public, anon, authenticated;
revoke all on function public.risk_record_failed_run(jsonb) from public, anon, authenticated;
grant execute on function public.risk_apply_snapshot(jsonb) to service_role;
grant execute on function public.risk_record_failed_run(jsonb) to service_role;
