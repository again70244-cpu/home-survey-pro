-- 「本週變停產」提示：匯入新庫存表時，記下每個型號在上一份庫存表的狀態
-- 只新增欄位，不改既有資料。上一份庫存表仍然在匯入後刪除（只保留最新一份）。
-- 同一天的庫存表重送（例如先手動匯入、之後主管又寄信）→ 沿用原本記下的上一份狀態

alter table public.stock_items add column if not exists prev_status text check (prev_status is null or length(prev_status) <= 20);
alter table public.stock_snapshots add column if not exists prev_report_date date;

create or replace function public.stock_apply_snapshot(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  sid uuid;
  n int;
  weeks date[];
  rd date := (p->>'report_date')::date;
  pid uuid;
  prd date;
  pprd date;
begin
  if exists (select 1 from stock_snapshots where message_id = p->>'message_id') then
    insert into stock_sync_runs (request_id, status, report_date, item_count) values (p->>'request_id', 'duplicate', rd, 0);
    return jsonb_build_object('status', 'duplicate');
  end if;
  if exists (select 1 from stock_snapshots where report_date > rd) then
    insert into stock_sync_runs (request_id, status, report_date, item_count, error) values (p->>'request_id', 'duplicate', rd, 0, '比現有庫存表舊，略過');
    return jsonb_build_object('status', 'older');
  end if;
  select coalesce(array_agg(x::date order by o), '{}') into weeks from jsonb_array_elements_text(p->'week_dates') with ordinality as t(x, o);
  n := jsonb_array_length(p->'items');
  -- 目前保留的那一份（匯入前）
  select id, report_date, prev_report_date into pid, prd, pprd from stock_snapshots order by report_date desc, created_at desc limit 1;
  insert into stock_snapshots (report_date, message_id, request_id, week_dates, item_count, received_at)
  values (rd, p->>'message_id', p->>'request_id', weeks, n, nullif(p->>'received_at', '')::timestamptz)
  returning id into sid;
  insert into stock_items (snapshot_id, model_code, status, next_ship_date, arrivals)
  select sid, i->>'model', nullif(i->>'status', ''), nullif(i->>'next_ship', '')::date,
         array(select (a)::int from jsonb_array_elements_text(i->'arrivals') as a)
  from jsonb_array_elements(p->'items') as i;
  if pid is not null and prd < rd then
    -- 上一份是較早的庫存表：它的狀態就是「上週狀態」
    update stock_items ni set prev_status = oi.status
      from stock_items oi where ni.snapshot_id = sid and oi.snapshot_id = pid and oi.model_code = ni.model_code;
    update stock_snapshots set prev_report_date = prd where id = sid;
  elsif pid is not null and prd = rd then
    -- 同一天的庫存表重送：沿用原本的上週狀態
    update stock_items ni set prev_status = oi.prev_status
      from stock_items oi where ni.snapshot_id = sid and oi.snapshot_id = pid and oi.model_code = ni.model_code;
    update stock_snapshots set prev_report_date = pprd where id = sid;
  end if;
  delete from stock_snapshots where id <> sid;
  delete from stock_sync_runs where created_at < now() - interval '90 days';
  insert into stock_sync_runs (request_id, status, report_date, item_count) values (p->>'request_id', 'success', rd, n);
  return jsonb_build_object('status', 'success', 'snapshot_id', sid, 'items', n);
end $$;
revoke all on function public.stock_apply_snapshot(jsonb) from public, anon, authenticated;
grant execute on function public.stock_apply_snapshot(jsonb) to service_role;
