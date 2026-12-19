-- Global search and tags for RP publications.
-- Run after the base schema, branches_setup, economy/GIS and history migrations.
-- Idempotent: adds nullable RP release dates and empty tag arrays without changing existing content.
DO $$
DECLARE
 table_name text;
 tables text[] := ARRAY[
  'news','encyclopedia_entries','documents','enterprises','military_units',
  'government_bodies','government_appointments','legislation','state_programs',
  'state_calendar_events','state_budgets','trade_records','investment_projects',
  'history_timeline','history_events','history_biographies'
 ];
BEGIN
 FOREACH table_name IN ARRAY tables LOOP
  IF to_regclass(format('public.%I', table_name)) IS NOT NULL THEN
   EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS rp_date date', table_name);
   EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT ARRAY[]::text[]', table_name);
   IF EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_schema='public' AND c.table_name=table_name AND c.column_name='branch_id') THEN
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I (branch_id, rp_date DESC)', table_name || '_branch_rp_date_idx', table_name);
   END IF;
   EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I USING gin(tags)', table_name || '_tags_gin_idx', table_name);
  END IF;
 END LOOP;
END $$;
NOTIFY pgrst, 'reload schema';
