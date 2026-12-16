-- 自動測試的資料清理
-- 自動測試會用兩個測試帳號建立場勘、照片、活動等資料；每次跑完測試要清掉，避免越積越多。
-- 一般使用者不能硬刪資料（App 只做軟刪除），所以提供一個只限「測試帳號」呼叫的清除函式：
-- - test_accounts：測試帳號名單。RLS 開啟且沒有任何 policy、沒有授權 → 一般帳號讀不到也改不了
-- - purge_my_test_data()：只刪「呼叫者自己」的資料；呼叫者不在名單 → 直接拒絕（正式帳號無法誤刪）
-- 照片檔案（Storage）由測試帳號自己用 Storage API 刪除（只能刪自己的資料夾）

create table if not exists public.test_accounts (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.test_accounts enable row level security;
revoke all on public.test_accounts from anon, authenticated;

insert into public.test_accounts (user_id)
select id from auth.users where email in ('hsp-test-a@example.com', 'hsp-test-b@example.com')
on conflict do nothing;

create or replace function public.purge_my_test_data() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  n_surveys int; n_photos int; n_templates int; n_pimgs int; n_promos int;
begin
  if uid is null or not exists (select 1 from test_accounts where user_id = uid) then
    raise exception '只有測試帳號可以清除測試資料' using errcode = '42501';
  end if;
  select count(*) into n_photos from survey_photos where user_id = uid;
  delete from survey_templates where user_id = uid;
  get diagnostics n_templates = row_count;
  -- 場勘刪除時，區域、照片、產品紀錄一併刪除（外鍵 on delete cascade）
  delete from surveys where user_id = uid;
  get diagnostics n_surveys = row_count;
  delete from survey_photos where user_id = uid;
  delete from survey_areas where user_id = uid;
  delete from survey_products where user_id = uid;
  delete from product_images where user_id = uid;
  get diagnostics n_pimgs = row_count;
  delete from promotions where user_id = uid;
  get diagnostics n_promos = row_count;
  return jsonb_build_object('surveys', n_surveys, 'photos', n_photos, 'templates', n_templates, 'product_images', n_pimgs, 'promotions', n_promos);
end $$;
revoke all on function public.purge_my_test_data() from public, anon;
grant execute on function public.purge_my_test_data() to authenticated;
