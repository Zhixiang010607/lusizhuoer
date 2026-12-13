-- Brand administration and cascading business archive. Identity bindings never change.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SELECT pg_advisory_xact_lock(hashtextextended('distributor-admin-v109',0));
LOCK TABLE public.store_subaccount_operations,public.store_subaccount_profile_changes IN SHARE ROW EXCLUSIVE MODE;
DO $preflight$
BEGIN
 IF EXISTS (SELECT 1 FROM public.store_subaccount_operations WHERE state IN ('PREPARED','APPLYING'))
 OR EXISTS (SELECT 1 FROM public.store_subaccount_profile_changes WHERE state IN ('PREPARED','APPLYING'))
 OR EXISTS (SELECT 1 FROM public.distributor_operations WHERE state IN ('PREPARED','APPLYING'))
 THEN RAISE EXCEPTION 'Finish pending account changes before migrating'; END IF;
END $preflight$;

-- Both existing child operation functions check this on every phase, including recovery.
CREATE OR REPLACE FUNCTION public.can_manage_store_subaccounts_v102(p_uid text,p_store bigint)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.staff_accounts WHERE auth_uid=p_uid AND role_code='distributor') THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('distributor-admin-v109',0));
  RETURN public.distributor_can_read_store_v109(p_uid,p_store)
    AND EXISTS(SELECT 1 FROM public.stores WHERE id=p_store AND store_status='ACTIVE');
 END IF;
 RETURN EXISTS(SELECT 1 FROM public.staff_accounts a JOIN public.stores s ON s.store_account_id=a.id
  WHERE a.auth_uid=p_uid AND a.account_status='ACTIVE' AND a.role_code='store'
    AND s.id=p_store AND s.store_status='ACTIVE');
END;
$$;

REVOKE ALL ON FUNCTION public.can_manage_store_subaccounts_v102(text,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.can_manage_store_subaccounts_v102(text,bigint) TO service_role;

-- A prepared operation can span an external identity change. Keep its owner until it resolves.
CREATE FUNCTION public.guard_brand_child_changes_v113() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF NEW.kind='STATUS' AND NEW.fields->>'status'='ARCHIVED' THEN
  IF left(NEW.request_id,12) IS DISTINCT FROM 'archiveTree_' THEN RAISE EXCEPTION 'DISTRIBUTOR_CONFIRM_TREE'; END IF;
  -- Serialize with 101/102/104 before any external identity change.
  PERFORM 1 FROM public.stores s JOIN public.distributor_store_assignments x ON x.store_id=s.id
   WHERE x.distributor_id=NEW.target_staff_id ORDER BY s.id FOR UPDATE OF s;
  IF EXISTS(SELECT 1 FROM public.distributor_store_assignments x WHERE x.distributor_id=NEW.target_staff_id AND (
   EXISTS(SELECT 1 FROM public.store_profile_changes WHERE store_id=x.store_id AND state IN ('PREPARED','APPLYING')) OR
   EXISTS(SELECT 1 FROM public.store_subaccount_operations WHERE store_id=x.store_id AND state IN ('PREPARED','APPLYING')) OR
   EXISTS(SELECT 1 FROM public.store_subaccount_profile_changes WHERE store_id=x.store_id AND state IN ('PREPARED','APPLYING'))
  )) THEN RAISE EXCEPTION 'DISTRIBUTOR_CHILD_PENDING'; END IF;
 ELSIF NEW.kind='ASSIGN' AND EXISTS(SELECT 1 FROM public.staff_accounts WHERE id=NEW.target_staff_id AND account_status='ARCHIVED')
 AND EXISTS(SELECT 1 FROM jsonb_array_elements_text(NEW.fields->'storeIds') AS t(id)
    WHERE NOT EXISTS(SELECT 1 FROM public.distributor_store_assignments WHERE store_id=t.id::bigint AND distributor_id=NEW.target_staff_id))
 THEN RAISE EXCEPTION 'DISTRIBUTOR_ARCHIVED'; END IF;
 IF NEW.kind='ASSIGN' OR (NEW.kind='STATUS' AND NEW.fields->>'status'='ARCHIVED') THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('distributor-admin-v109',0));
  IF EXISTS (
   SELECT 1 FROM (
    SELECT store_id FROM public.store_subaccount_operations WHERE actor_id=NEW.target_staff_id AND state IN ('PREPARED','APPLYING')
    UNION ALL
    SELECT store_id FROM public.store_subaccount_profile_changes WHERE actor_id=NEW.target_staff_id AND state IN ('PREPARED','APPLYING')
   ) pending WHERE NEW.kind='STATUS' OR NOT (NEW.fields->'storeIds' ? pending.store_id::text)
  ) THEN RAISE EXCEPTION 'DISTRIBUTOR_CHILD_PENDING'; END IF;
 END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_brand_child_changes_v113() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER brand_child_pending_v113 BEFORE INSERT ON public.distributor_operations
 FOR EACH ROW EXECUTE FUNCTION public.guard_brand_child_changes_v113();


-- The store lock orders new child operations against the brand PREPARE check.
CREATE FUNCTION public.guard_store_during_brand_archive_v113() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE sid bigint;
BEGIN
 IF TG_TABLE_NAME='stores' THEN sid:=NEW.id;
 ELSE
  sid:=NEW.store_id;
  PERFORM 1 FROM public.stores WHERE id=sid FOR UPDATE;
 END IF;
 IF EXISTS(SELECT 1 FROM public.distributor_store_assignments x JOIN public.staff_accounts a ON a.id=x.distributor_id
  WHERE x.store_id=sid AND (a.account_status='ARCHIVED' OR EXISTS(
   SELECT 1 FROM public.distributor_operations o WHERE o.target_staff_id=a.id AND o.kind='STATUS'
    AND o.fields->>'status'='ARCHIVED' AND o.state IN ('PREPARED','APPLYING'))))
 THEN RAISE EXCEPTION '所属品牌商已封存或正在封存，请先确认品牌商状态。'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_store_during_brand_archive_v113() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER brand_store_activation_v113 BEFORE UPDATE OF store_status ON public.stores
 FOR EACH ROW WHEN (NEW.store_status='ACTIVE') EXECUTE FUNCTION public.guard_store_during_brand_archive_v113();
CREATE TRIGGER brand_store_pending_v113 BEFORE INSERT ON public.store_profile_changes
 FOR EACH ROW EXECUTE FUNCTION public.guard_store_during_brand_archive_v113();
CREATE TRIGGER brand_child_create_v113 BEFORE INSERT ON public.store_subaccount_operations
 FOR EACH ROW EXECUTE FUNCTION public.guard_store_during_brand_archive_v113();
CREATE TRIGGER brand_child_edit_v113 BEFORE INSERT ON public.store_subaccount_profile_changes
 FOR EACH ROW EXECUTE FUNCTION public.guard_store_during_brand_archive_v113();

-- Only business permissions change. Keep the store bindings, phone identities and work orders.
CREATE FUNCTION public.archive_brand_stores_v113() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE shop record;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('distributor-admin-v109',0));
 FOR shop IN SELECT s.id,s.store_account_id FROM public.distributor_store_assignments x
  JOIN public.stores s ON s.id=x.store_id WHERE x.distributor_id=NEW.id ORDER BY s.id FOR UPDATE OF s
 LOOP
  -- SQL 111 archives active children and verifies their state inside the same transaction.
  UPDATE public.stores SET store_status='ARCHIVED',updated_at=clock_timestamp()
   WHERE id=shop.id AND store_status='ACTIVE';
  IF shop.store_account_id IS NOT NULL THEN
   UPDATE public.staff_accounts SET account_status='ARCHIVED',updated_at=clock_timestamp()
    WHERE id=shop.store_account_id AND role_code='store' AND account_status='ACTIVE';
   IF NOT EXISTS(SELECT 1 FROM public.staff_accounts WHERE id=shop.store_account_id AND role_code='store' AND account_status='ARCHIVED')
    THEN RAISE EXCEPTION '门店账号绑定异常，封存已撤销。'; END IF;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.stores WHERE id=shop.id AND store_status='ARCHIVED')
   OR EXISTS(SELECT 1 FROM public.store_subaccounts b LEFT JOIN public.staff_accounts a ON a.id=b.staff_account_id
    WHERE b.store_id=shop.id AND a.account_status IS DISTINCT FROM 'ARCHIVED')
   THEN RAISE EXCEPTION '门店账号封存未完成，封存已撤销。'; END IF;
 END LOOP;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.archive_brand_stores_v113() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER archive_brand_stores_v113 AFTER UPDATE OF account_status ON public.staff_accounts
 FOR EACH ROW WHEN (NEW.role_code='distributor' AND OLD.account_status='ACTIVE' AND NEW.account_status='ARCHIVED')
 EXECUTE FUNCTION public.archive_brand_stores_v113();
COMMIT;
