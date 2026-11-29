-- 活動（產品知識庫）：在 App 內新增活動文字與圖片，可指定適用產品
-- 只新增資料表、儲存空間與規則，不修改既有資料表。
--
-- 安全
-- - 每筆活動屬於建立的帳號；只有本人能讀、新增、修改（其他帳號讀到 0 筆）
-- - 刪除採「標記刪除」（deleted_at），資料表不開放 DELETE
-- - 圖片放在私人儲存空間 promo-media，路徑第一層必須是本人的帳號 ID

create table if not exists public.promotions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 100),
  body text check (body is null or length(body) <= 4000),
  start_date date,
  end_date date,
  model_codes text[] not null default '{}' check (cardinality(model_codes) <= 200),
  image_paths text[] not null default '{}' check (cardinality(image_paths) <= 20),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (start_date is null or end_date is null or start_date <= end_date)
);
create index if not exists promotions_user on public.promotions (user_id, updated_at desc);

alter table public.promotions enable row level security;
drop policy if exists promotions_select on public.promotions;
create policy promotions_select on public.promotions for select to authenticated using (user_id = auth.uid());
drop policy if exists promotions_insert on public.promotions;
create policy promotions_insert on public.promotions for insert to authenticated with check (user_id = auth.uid());
drop policy if exists promotions_update on public.promotions;
create policy promotions_update on public.promotions for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

revoke all on public.promotions from anon, authenticated;
grant select, insert, update on public.promotions to authenticated;

-- 圖片：私人儲存空間（單檔 10MB，只收圖片）
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('promo-media', 'promo-media', false, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists promo_media_select on storage.objects;
create policy promo_media_select on storage.objects for select to authenticated
  using (bucket_id = 'promo-media' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists promo_media_insert on storage.objects;
create policy promo_media_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'promo-media' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists promo_media_delete on storage.objects;
create policy promo_media_delete on storage.objects for delete to authenticated
  using (bucket_id = 'promo-media' and (storage.foldername(name))[1] = auth.uid()::text);
