-- Универсальное экономическое расширение: дополнительные поля реестра предприятий.
-- Выполнять после full_portal_setup.sql и branches_setup.sql.
-- Скрипт идемпотентен и не удаляет существующие записи.

alter table public.enterprises
  add column if not exists registration_number text not null default '',
  add column if not exists legal_form text not null default '',
  add column if not exists ownership text not null default '',
  add column if not exists capital numeric not null default 0,
  add column if not exists annual_revenue numeric not null default 0,
  add column if not exists status text not null default 'Действующее';

create index if not exists enterprises_branch_industry_idx
  on public.enterprises(branch_id, industry);
create index if not exists enterprises_branch_status_idx
  on public.enterprises(branch_id, status);

notify pgrst, 'reload schema';
