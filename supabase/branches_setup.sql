-- RP portal: полное разделение содержимого по веткам РП.
-- Выполнить один раз в Supabase Dashboard -> SQL Editor.
-- Существующие материалы переносятся в первую (основную) ветку.

create table if not exists public.rp_branches (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 100),
  description text not null default '',
  started_on date,
  status text not null default 'active' check (status in ('active','archived')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.rp_branches enable row level security;
grant select on public.rp_branches to anon, authenticated;
grant insert, update, delete on public.rp_branches to authenticated;
drop policy if exists "RP branches are publicly readable" on public.rp_branches;
drop policy if exists "Admins manage RP branches" on public.rp_branches;
create policy "RP branches are publicly readable" on public.rp_branches
  for select to anon, authenticated using (true);
create policy "Admins manage RP branches" on public.rp_branches
  for all to authenticated using ((select public.is_admin()))
  with check ((select public.is_admin()));

-- Создаём основную ветку, только если веток ещё нет.
insert into public.rp_branches (name, description, status)
select 'Основная ветка', 'Первоначальная ветка портала RP-проекта.', 'active'
where not exists (select 1 from public.rp_branches);

-- Все таблицы с данными РП получают branch_id.
alter table public.news add column if not exists branch_id uuid;
alter table public.encyclopedia_entries add column if not exists branch_id uuid;
alter table public.documents add column if not exists branch_id uuid;
alter table public.enterprises add column if not exists branch_id uuid;
alter table public.military_units add column if not exists branch_id uuid;
alter table public.state_metrics add column if not exists branch_id uuid;
alter table public.calculation_records add column if not exists branch_id uuid;
alter table public.portal_settings add column if not exists branch_id uuid;

-- Старые данные сохраняются в первой созданной ветке.
DO $$
DECLARE first_branch uuid;
BEGIN
  SELECT id INTO first_branch FROM public.rp_branches ORDER BY created_at, id LIMIT 1;
  UPDATE public.news SET branch_id = first_branch WHERE branch_id IS NULL;
  UPDATE public.encyclopedia_entries SET branch_id = first_branch WHERE branch_id IS NULL;
  UPDATE public.documents SET branch_id = first_branch WHERE branch_id IS NULL;
  UPDATE public.enterprises SET branch_id = first_branch WHERE branch_id IS NULL;
  UPDATE public.military_units SET branch_id = first_branch WHERE branch_id IS NULL;
  UPDATE public.state_metrics SET branch_id = first_branch WHERE branch_id IS NULL;
  UPDATE public.calculation_records SET branch_id = first_branch WHERE branch_id IS NULL;
  UPDATE public.portal_settings SET branch_id = first_branch WHERE branch_id IS NULL;
END $$;

-- У каждой записи теперь обязательно должна быть ветка. Удаление ветки каскадно
-- удаляет только её содержимое.
ALTER TABLE public.news ALTER COLUMN branch_id SET NOT NULL;
ALTER TABLE public.encyclopedia_entries ALTER COLUMN branch_id SET NOT NULL;
ALTER TABLE public.documents ALTER COLUMN branch_id SET NOT NULL;
ALTER TABLE public.enterprises ALTER COLUMN branch_id SET NOT NULL;
ALTER TABLE public.military_units ALTER COLUMN branch_id SET NOT NULL;
ALTER TABLE public.state_metrics ALTER COLUMN branch_id SET NOT NULL;
ALTER TABLE public.calculation_records ALTER COLUMN branch_id SET NOT NULL;
ALTER TABLE public.portal_settings ALTER COLUMN branch_id SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='news_branch_id_fkey') THEN
    ALTER TABLE public.news ADD CONSTRAINT news_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.rp_branches(id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='encyclopedia_entries_branch_id_fkey') THEN
    ALTER TABLE public.encyclopedia_entries ADD CONSTRAINT encyclopedia_entries_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.rp_branches(id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='documents_branch_id_fkey') THEN
    ALTER TABLE public.documents ADD CONSTRAINT documents_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.rp_branches(id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='enterprises_branch_id_fkey') THEN
    ALTER TABLE public.enterprises ADD CONSTRAINT enterprises_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.rp_branches(id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='military_units_branch_id_fkey') THEN
    ALTER TABLE public.military_units ADD CONSTRAINT military_units_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.rp_branches(id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='state_metrics_branch_id_fkey') THEN
    ALTER TABLE public.state_metrics ADD CONSTRAINT state_metrics_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.rp_branches(id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='calculation_records_branch_id_fkey') THEN
    ALTER TABLE public.calculation_records ADD CONSTRAINT calculation_records_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.rp_branches(id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='portal_settings_branch_id_fkey') THEN
    ALTER TABLE public.portal_settings ADD CONSTRAINT portal_settings_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.rp_branches(id) ON DELETE CASCADE;
  END IF;
END $$;

-- Настройки становятся уникальными внутри ветки, а не глобально для всего портала.
DO $$
DECLARE pk_name text;
BEGIN
  SELECT conname INTO pk_name
  FROM pg_constraint
  WHERE conrelid='public.portal_settings'::regclass AND contype='p';
  IF pk_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.portal_settings DROP CONSTRAINT %I', pk_name);
  END IF;
END $$;
ALTER TABLE public.portal_settings ADD CONSTRAINT portal_settings_pkey PRIMARY KEY (branch_id, key);

-- Показатели статистики уникальны в пределах ветки, ключа и года.
ALTER TABLE public.state_metrics DROP CONSTRAINT IF EXISTS state_metrics_key_year_key;
ALTER TABLE public.state_metrics DROP CONSTRAINT IF EXISTS state_metrics_branch_key_year_key;
ALTER TABLE public.state_metrics ADD CONSTRAINT state_metrics_branch_key_year_key UNIQUE (branch_id, key, year);

CREATE INDEX IF NOT EXISTS news_branch_status_created_idx ON public.news(branch_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS encyclopedia_entries_branch_idx ON public.encyclopedia_entries(branch_id);
CREATE INDEX IF NOT EXISTS documents_branch_idx ON public.documents(branch_id);
CREATE INDEX IF NOT EXISTS enterprises_branch_idx ON public.enterprises(branch_id);
CREATE INDEX IF NOT EXISTS military_units_branch_idx ON public.military_units(branch_id);
CREATE INDEX IF NOT EXISTS state_metrics_branch_category_idx ON public.state_metrics(branch_id, category, label);
CREATE INDEX IF NOT EXISTS calculation_records_branch_user_idx ON public.calculation_records(branch_id, created_by, created_at DESC);

-- Для старых версий клиента оставляем автоподстановку первой ветки в новости.
create or replace function public.set_default_news_branch()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.branch_id is null then
    select id into new.branch_id from public.rp_branches order by created_at, id limit 1;
  end if;
  return new;
end;
$$;
drop trigger if exists news_default_branch on public.news;
create trigger news_default_branch before insert on public.news
for each row execute function public.set_default_news_branch();

notify pgrst, 'reload schema';
