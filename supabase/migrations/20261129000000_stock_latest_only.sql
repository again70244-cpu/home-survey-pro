-- 只保留最近一份庫存表：比現有資料舊的不匯入；匯入新的後刪除舊的
create or replace function public.stock_apply_snapshot(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  sid uuid;
  n int;
  weeks date[];
  rd date := (p->>'report_date')::date;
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
  insert into stock_snapshots (report_date, message_id, request_id, week_dates, item_count, received_at)
  values (rd, p->>'message_id', p->>'request_id', weeks, n, nullif(p->>'received_at', '')::timestamptz)
  returning id into sid;
  insert into stock_items (snapshot_id, model_code, status, next_ship_date, arrivals)
  select sid, i->>'model', nullif(i->>'status', ''), nullif(i->>'next_ship', '')::date,
         array(select (a)::int from jsonb_array_elements_text(i->'arrivals') as a)
  from jsonb_array_elements(p->'items') as i;
  delete from stock_snapshots where id <> sid;
  delete from stock_sync_runs where created_at < now() - interval '90 days';
  insert into stock_sync_runs (request_id, status, report_date, item_count) values (p->>'request_id', 'success', rd, n);
  return jsonb_build_object('status', 'success', 'snapshot_id', sid, 'items', n);
end $$;
revoke all on function public.stock_apply_snapshot(jsonb) from public, anon, authenticated;
grant execute on function public.stock_apply_snapshot(jsonb) to service_role;
