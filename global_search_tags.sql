-- Global search and tags for RP publications.
-- Run after the base schema, branches_setup, economy/GIS and history migrations.
-- Idempotent: adds nullable RP release dates and empty tag arrays without changing existing content.
DO $$
DECLARE
 tbl text;
 table_names text[] := ARRAY[
  'news','encyclopedia_entries','documents','enterprises','military_units',
  'government_bodies','government_appointments','legislation','state_programs',
  'state_calendar_events','state_budgets','trade_records','investment_projects',
  'history_timeline','history_events','history_biographies'
 ];
BEGIN
 FOREACH tbl IN ARRAY table_names LOOP
  IF to_regclass(format('public.%I', tbl)) IS NOT NULL THEN
   EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS rp_date date', tbl);
   EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT ARRAY[]::text[]', tbl);
   IF EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_schema='public' AND c.table_name=tbl AND c.column_name='branch_id') THEN
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I (branch_id, rp_date DESC)', tbl || '_branch_rp_date_idx', tbl);
   END IF;
   EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I USING gin(tags)', tbl || '_tags_gin_idx', tbl);
  END IF;
 END LOOP;
END $$;
NOTIFY pgrst, 'reload schema';
