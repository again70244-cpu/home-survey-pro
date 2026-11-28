-- 集雅社到貨資訊（每週庫存表）
-- 只新增資料表與函式，不修改既有資料表。
--
-- 安全
-- - 只有 stock_readers 白名單中的帳號能讀取；其他登入帳號（含測試帳號、日後自行註冊者）讀到 0 筆
-- - 一般使用者不能新增、修改、刪除任何資料；寫入只透過 stock-sync Edge Function（service role）呼叫 stock_apply_snapshot
-- - 只存：型號、狀態、新下單預計可出貨日、各週預計到店量（集雅社分配量）。
--   不存客戶、收貨人、地址、其他通路、價格等資料

create table if not exists public.stock_readers (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.stock_snapshots (
  id uuid primary key default gen_random_uuid(),
  report_date date not null,                 -- 庫存表日期（信件主旨 LGyymmdd → 日期）
  message_id text not null unique,           -- Gmail 郵件 ID：同一封信不重複匯入
  request_id text not null unique,           -- 防重放
  week_dates date[] not null,                -- 各週預計到店日（與 stock_items.arrivals 對應）
  item_count int not null,
  received_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists stock_snapshots_report_date on public.stock_snapshots (report_date desc, created_at desc);

create table if not exists public.stock_items (
  snapshot_id uuid not null references public.stock_snapshots (id) on delete cascade,
  model_code text not null check (length(model_code) between 1 and 60),
  status text check (status is null or length(status) <= 20),
  next_ship_date date,                       -- 新下單預計可出貨日
  arrivals int[] not null,                   -- 各週預計到店量（集雅社分配量），順序同 week_dates
  primary key (snapshot_id, model_code)
);

create table if not exists public.stock_sync_runs (
  id uuid primary key default gen_random_uuid(),
  request_id text,
  status text not null check (status in ('success', 'duplicate', 'failed')),
  report_date date,
  item_count int,
  error text,
  created_at timestamptz not null default now()
);
create index if not exists stock_sync_runs_created on public.stock_sync_runs (created_at desc);

alter table public.stock_readers enable row level security;
alter table public.stock_snapshots enable row level security;
alter table public.stock_items enable row level security;
alter table public.stock_sync_runs enable row level security;

-- 白名單判斷（security definer：不讓一般使用者列出白名單）
create or replace function public.is_stock_reader() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.stock_readers where user_id = auth.uid())
$$;
revoke all on function public.is_stock_reader() from public;
grant execute on function public.is_stock_reader() to authenticated;

drop policy if exists stock_readers_self on public.stock_readers;
create policy stock_readers_self on public.stock_readers for select to authenticated using (user_id = auth.uid());
drop policy if exists stock_snapshots_read on public.stock_snapshots;
create policy stock_snapshots_read on public.stock_snapshots for select to authenticated using (public.is_stock_reader());
drop policy if exists stock_items_read on public.stock_items;
create policy stock_items_read on public.stock_items for select to authenticated using (public.is_stock_reader());
drop policy if exists stock_runs_read on public.stock_sync_runs;
create policy stock_runs_read on public.stock_sync_runs for select to authenticated using (public.is_stock_reader());

-- 一般角色只能讀（且受上面的 RLS 限制）
revoke all on public.stock_readers, public.stock_snapshots, public.stock_items, public.stock_sync_runs from anon, authenticated;
grant select on public.stock_readers, public.stock_snapshots, public.stock_items, public.stock_sync_runs to authenticated;

-- 寫入：單一交易；同一封信（message_id）重複送出不會重複匯入；只保留最近 26 週
create or replace function public.stock_apply_snapshot(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  sid uuid;
  n int;
  weeks date[];
begin
  if exists (select 1 from stock_snapshots where message_id = p->>'message_id') then
    insert into stock_sync_runs (request_id, status, report_date, item_count) values (p->>'request_id', 'duplicate', (p->>'report_date')::date, 0);
    return jsonb_build_object('status', 'duplicate');
  end if;
  select coalesce(array_agg(x::date order by o), '{}') into weeks from jsonb_array_elements_text(p->'week_dates') with ordinality as t(x, o);
  n := jsonb_array_length(p->'items');
  insert into stock_snapshots (report_date, message_id, request_id, week_dates, item_count, received_at)
  values ((p->>'report_date')::date, p->>'message_id', p->>'request_id', weeks, n, nullif(p->>'received_at', '')::timestamptz)
  returning id into sid;
  insert into stock_items (snapshot_id, model_code, status, next_ship_date, arrivals)
  select sid, i->>'model', nullif(i->>'status', ''), nullif(i->>'next_ship', '')::date,
         array(select (a)::int from jsonb_array_elements_text(i->'arrivals') as a)
  from jsonb_array_elements(p->'items') as i;
  delete from stock_snapshots where id in (
    select id from stock_snapshots order by report_date desc, created_at desc offset 26
  );
  insert into stock_sync_runs (request_id, status, report_date, item_count) values (p->>'request_id', 'success', (p->>'report_date')::date, n);
  return jsonb_build_object('status', 'success', 'snapshot_id', sid, 'items', n);
end $$;

create or replace function public.stock_record_failed_run(p jsonb) returns void
language sql security definer set search_path = public as $$
  insert into stock_sync_runs (request_id, status, error) values (left(p->>'request_id', 80), 'failed', left(p->>'error', 500));
$$;

revoke all on function public.stock_apply_snapshot(jsonb) from public, anon, authenticated;
revoke all on function public.stock_record_failed_run(jsonb) from public, anon, authenticated;
grant execute on function public.stock_apply_snapshot(jsonb) to service_role;
grant execute on function public.stock_record_failed_run(jsonb) to service_role;

-- 匿名不能呼叫（只有登入帳號能查詢自己是否在白名單）
revoke execute on function public.is_stock_reader() from anon;
