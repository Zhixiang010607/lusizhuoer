-- Store business access only. Never change, delete or reassign phone/Auth identities.
-- Requires 102 and 104. Only future ACTIVE -> ARCHIVED transitions are affected.
BEGIN;

CREATE TABLE public.store_child_archive_events_v111 (
  store_id bigint NOT NULL REFERENCES public.stores(id),
  staff_account_id bigint NOT NULL REFERENCES public.store_subaccounts(staff_account_id),
  archive_txid bigint NOT NULL DEFAULT txid_current(),
  archived_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (archive_txid, store_id, staff_account_id)
);
ALTER TABLE public.store_child_archive_events_v111 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.store_child_archive_events_v111 FROM PUBLIC, anon, authenticated, service_role;

-- Keep the existing per-account operation guard and the 104 edit guard.
-- Only this exact transaction's store archive may also turn off its own active child.
DO $patch$
DECLARE
  definition text := pg_get_functiondef('public.guard_store_subaccount_v102()'::regprocedure);
  needle text := 'IF NEW.account_status IS DISTINCT FROM OLD.account_status AND NOT EXISTS(';
  replacement text := $body$IF NEW.account_status IS DISTINCT FROM OLD.account_status AND NOT (
        OLD.account_status='ACTIVE' AND NEW.account_status='ARCHIVED'
        AND OLD.role_code='store' AND NEW.id=OLD.id AND pg_trigger_depth()>1
        AND EXISTS (
          SELECT 1 FROM public.store_child_archive_events_v111 e
          JOIN public.store_subaccounts b ON b.staff_account_id=e.staff_account_id AND b.store_id=e.store_id
          JOIN public.stores s ON s.id=e.store_id
          WHERE e.archive_txid=txid_current() AND e.staff_account_id=OLD.id AND s.store_status='ARCHIVED'
        )
      ) AND NOT EXISTS($body$;
BEGIN
  IF position('store_subaccount_profile_changes' IN definition)=0 OR
     array_length(string_to_array(definition,needle),1)<>2 THEN
    RAISE EXCEPTION 'Unexpected subaccount guard. Check migrations 102 and 104.';
  END IF;
  EXECUTE replace(definition,needle,replacement);
END $patch$;

CREATE FUNCTION public.archive_store_children_v111() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE recorded integer; changed integer;
BEGIN
  -- The store update holds the same row lock used by both 102 and 104.
  -- Do not strand a partially applied Auth change behind a disabled manager.
  IF EXISTS (SELECT 1 FROM public.store_subaccount_operations
             WHERE store_id=NEW.id AND state IN ('PREPARED','APPLYING'))
     OR EXISTS (SELECT 1 FROM public.store_subaccount_profile_changes
                WHERE store_id=NEW.id AND state IN ('PREPARED','APPLYING')) THEN
    RAISE EXCEPTION '门店未封存，请先完成正在处理的子账号操作。';
  END IF;
  INSERT INTO public.store_child_archive_events_v111(store_id,staff_account_id)
    SELECT NEW.id,a.id FROM public.store_subaccounts b
    JOIN public.staff_accounts a ON a.id=b.staff_account_id
    WHERE b.store_id=NEW.id AND a.account_status='ACTIVE' AND a.role_code='store'
    ORDER BY a.id FOR UPDATE OF a;
  GET DIAGNOSTICS recorded=ROW_COUNT;
  UPDATE public.staff_accounts a SET account_status='ARCHIVED',updated_at=clock_timestamp()
    FROM public.store_child_archive_events_v111 e
    WHERE e.archive_txid=txid_current() AND e.store_id=NEW.id AND e.staff_account_id=a.id
      AND a.role_code='store' AND a.account_status='ACTIVE';
  GET DIAGNOSTICS changed=ROW_COUNT;
  IF changed<>recorded OR EXISTS (
    SELECT 1 FROM public.store_subaccounts b JOIN public.staff_accounts a ON a.id=b.staff_account_id
    WHERE b.store_id=NEW.id AND (a.account_status<>'ARCHIVED' OR a.role_code<>'store')
  ) THEN RAISE EXCEPTION '子账号状态未同步，门店封存已撤销。'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.archive_store_children_v111() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER archive_store_children_v111 AFTER UPDATE OF store_status ON public.stores
  FOR EACH ROW WHEN (OLD.store_status='ACTIVE' AND NEW.store_status='ARCHIVED')
  EXECUTE FUNCTION public.archive_store_children_v111();
COMMIT;
