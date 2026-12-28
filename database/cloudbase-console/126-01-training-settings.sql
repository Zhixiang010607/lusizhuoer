-- Existing materials and in-flight legacy uploads retain their previous audience.
BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE public.training_materials IN ACCESS EXCLUSIVE MODE;
DO $check$
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.training_materials'::regclass)
     OR has_table_privilege('anon','public.training_materials','SELECT')
     OR has_table_privilege('authenticated','public.training_materials','SELECT')
     OR (SELECT count(*) FROM storage.buckets WHERE id IN ('training-materials','training-videos') AND public IS FALSE) <> 2
     OR (SELECT count(*) FROM information_schema.columns WHERE table_schema='public'
         AND table_name='training_materials' AND column_name IN ('cover_jpeg','cover_claimed_at')) <> 2 THEN
    RAISE EXCEPTION 'Check private training tables and buckets before 126';
  END IF;
END $check$;
ALTER TABLE public.training_materials
  ADD COLUMN teacher_visible boolean NOT NULL DEFAULT TRUE,
  ADD COLUMN partner_visible boolean NOT NULL DEFAULT FALSE,
  ADD COLUMN watermark_enabled boolean NOT NULL DEFAULT TRUE,
  ADD COLUMN settings_version integer NOT NULL DEFAULT 1 CHECK (settings_version > 0);
COMMENT ON TABLE public.training_materials IS 'HQ-managed private PDF and video library. Active readers require published status and per-item audience.';
DO $check$
BEGIN
  IF EXISTS(SELECT FROM public.training_materials WHERE NOT teacher_visible OR partner_visible
              OR NOT watermark_enabled OR settings_version <> 1) THEN
    RAISE EXCEPTION 'Unexpected change to existing materials';
  END IF;
END $check$;
COMMIT;
