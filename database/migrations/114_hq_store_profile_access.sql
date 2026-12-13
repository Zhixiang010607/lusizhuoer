-- Preserve SQL 101 HQ profile editing even when the brand and store are archived.
-- Activation and child writes remain subject to SQL 113. Never change an account or binding here.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SELECT pg_advisory_xact_lock(hashtextextended('distributor-admin-v109',0));
LOCK TABLE public.store_profile_changes IN SHARE ROW EXCLUSIVE MODE;
DO $check$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_trigger
  WHERE tgrelid='public.store_profile_changes'::regclass AND tgname='brand_store_pending_v113'
   AND tgenabled='O' AND tgfoid='public.guard_store_during_brand_archive_v113()'::regprocedure)
 OR EXISTS (SELECT 1 FROM public.store_profile_changes WHERE state IN ('PREPARED','APPLYING'))
 OR EXISTS (SELECT 1 FROM public.distributor_operations WHERE state IN ('PREPARED','APPLYING'))
 THEN RAISE EXCEPTION 'Check SQL 113 and complete pending store and brand operations first'; END IF;
END $check$;

-- The existing HQ-only procedure checks actor, revision, and phone binding.
-- Serialize only with an unfinished brand archive, never with a completed one.
CREATE FUNCTION public.guard_store_profile_archive_v114() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 PERFORM 1 FROM public.stores WHERE id=NEW.store_id FOR UPDATE;
 IF EXISTS (
  SELECT 1 FROM public.distributor_store_assignments x
  JOIN public.distributor_operations o ON o.target_staff_id=x.distributor_id
  WHERE x.store_id=NEW.store_id AND o.kind='STATUS' AND o.fields->>'status'='ARCHIVED'
   AND o.state IN ('PREPARED','APPLYING')
 ) THEN RAISE EXCEPTION '所属品牌商正在封存，请完成后再保存门店资料。'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_store_profile_archive_v114() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER brand_store_pending_v113 ON public.store_profile_changes;
CREATE TRIGGER brand_store_pending_v113 BEFORE INSERT ON public.store_profile_changes
 FOR EACH ROW EXECUTE FUNCTION public.guard_store_profile_archive_v114();
COMMIT;
