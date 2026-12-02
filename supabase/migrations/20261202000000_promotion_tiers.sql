-- 活動對照表：一個活動底下多列「型號 → 贈品」（同一活動不同型號送不同東西）
-- 只新增欄位，不修改既有欄位；model_codes 仍保留（= 所有列的型號聯集，用來比對產品）
alter table public.promotions add column if not exists tiers jsonb not null default '[]'::jsonb;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'promotions_tiers_check') then
    alter table public.promotions add constraint promotions_tiers_check
      check (jsonb_typeof(tiers) = 'array' and jsonb_array_length(tiers) <= 100 and length(tiers::text) <= 20000);
  end if;
end $$;

-- 一次性整理：同一帳號、同名稱、同期間、還沒有對照表的多筆活動 → 合併成一筆
-- - 每筆說明裡「所有筆都有」的行（例如「12/31前實銷」）→ 共同說明
-- - 其餘的行 → 該筆型號的贈品；贈品相同的型號合併成同一列
-- - 保留最早建立的那筆，其他標記刪除（deleted_at，不真的刪，可還原）
with grp as (
  select user_id, title, start_date, end_date, array_agg(id order by created_at) ids
  from public.promotions
  where deleted_at is null and tiers = '[]'::jsonb
  group by user_id, title, start_date, end_date
  having count(*) > 1
),
lines as (
  select g.ids[1] keep_id, p.id, p.model_codes, btrim(l) line, cardinality(g.ids) n
  from grp g join public.promotions p on p.id = any (g.ids)
  cross join lateral regexp_split_to_table(coalesce(p.body, ''), E'\n') as l
  where btrim(l) <> ''
),
common as (
  select keep_id, line from lines group by keep_id, line having count(distinct id) = max(n)
),
gifts as (
  select l.keep_id, l.id, l.model_codes, coalesce(string_agg(l.line, ' ' order by l.line) filter (where c.line is null), '') gift
  from lines l left join common c on c.keep_id = l.keep_id and c.line = l.line
  group by l.keep_id, l.id, l.model_codes
),
rows as (
  -- 沒有說明的筆也要算進來（贈品空白）
  select g.ids[1] keep_id, p.id, p.model_codes, p.created_at, coalesce(x.gift, '') gift
  from grp g join public.promotions p on p.id = any (g.ids)
  left join gifts x on x.id = p.id
),
tiers as (
  select keep_id, jsonb_agg(jsonb_build_object('models', to_jsonb(models), 'gift', gift) order by first_seen) tiers,
         array(select distinct m from rows r2, unnest(r2.model_codes) m where r2.keep_id = t.keep_id order by m) all_models
  from (
    select keep_id, gift, min(created_at) first_seen, array(select distinct m from rows r1, unnest(r1.model_codes) m where r1.keep_id = r.keep_id and r1.gift = r.gift order by m) models
    from rows r group by keep_id, gift
  ) t group by keep_id
),
imgs as (
  select g.ids[1] keep_id, array(select distinct i from public.promotions p, unnest(p.image_paths) i where p.id = any (g.ids)) image_paths
  from grp g
),
upd as (
  update public.promotions p
  set tiers = t.tiers, model_codes = t.all_models,
      body = nullif((select string_agg(line, E'\n' order by line) from common c where c.keep_id = p.id), ''),
      image_paths = (select image_paths from imgs where imgs.keep_id = p.id)[1:20],
      updated_at = now()
  from tiers t where t.keep_id = p.id
  returning p.id
)
update public.promotions p
set deleted_at = now(), updated_at = now()
from grp g
where p.id = any (g.ids[2:]) and exists (select 1 from upd);
