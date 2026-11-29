-- 產品圖片（App 內上傳）：一張圖片可套用到多個型號；取代試算表裡的 imgbb 圖片網址
-- 只新增資料表、儲存空間與規則，不修改既有資料表。
--
-- 安全
-- - 每張圖片屬於上傳的帳號；只有本人能讀、新增、修改（其他帳號讀到 0 筆）
-- - 刪除採「標記刪除」（deleted_at），資料表不開放 DELETE
-- - 圖片放在私人儲存空間 product-media，路徑第一層必須是本人的帳號 ID
-- - source_url：從試算表（imgbb）搬進來的圖片記住原網址，同一網址不重複搬

create table if not exists public.product_images (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  model_codes text[] not null default '{}' check (cardinality(model_codes) <= 500),
  path text not null check (length(path) between 1 and 300),
  source_url text check (source_url is null or length(source_url) <= 1000),
  width int check (width is null or width between 1 and 20000),
  height int check (height is null or height between 1 and 20000),
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists product_images_user on public.product_images (user_id, updated_at desc);
create unique index if not exists product_images_source on public.product_images (user_id, source_url) where source_url is not null and deleted_at is null;

alter table public.product_images enable row level security;
drop policy if exists product_images_select on public.product_images;
create policy product_images_select on public.product_images for select to authenticated using (user_id = auth.uid());
drop policy if exists product_images_insert on public.product_images;
create policy product_images_insert on public.product_images for insert to authenticated with check (user_id = auth.uid());
drop policy if exists product_images_update on public.product_images;
create policy product_images_update on public.product_images for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

revoke all on public.product_images from anon, authenticated;
grant select, insert, update on public.product_images to authenticated;

-- 圖片：私人儲存空間（單檔 15MB，只收圖片）
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('product-media', 'product-media', false, 15728640, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists product_media_select on storage.objects;
create policy product_media_select on storage.objects for select to authenticated
  using (bucket_id = 'product-media' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists product_media_insert on storage.objects;
create policy product_media_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'product-media' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists product_media_delete on storage.objects;
create policy product_media_delete on storage.objects for delete to authenticated
  using (bucket_id = 'product-media' and (storage.foldername(name))[1] = auth.uid()::text);
