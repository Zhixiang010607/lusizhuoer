-- Apply to future archive actions. Do not rewrite previous orders or customer balances.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
SELECT 'public.archive_store_children_v111()'::regprocedure, 'public.archive_brand_stores_v113()'::regprocedure;

CREATE FUNCTION public.archive_store_customers_v116() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'stores' THEN
    UPDATE public.customers SET customer_status='ARCHIVED', updated_at=clock_timestamp()
      WHERE created_store_id=NEW.id AND customer_status='ACTIVE';
  ELSE
    -- Brand archive also covers previously archived shops from before this migration.
    UPDATE public.customers c SET customer_status='ARCHIVED', updated_at=clock_timestamp()
      FROM public.distributor_store_assignments a
      WHERE a.distributor_id=NEW.id AND a.store_id=c.created_store_id AND c.customer_status='ACTIVE';
  END IF;
  RETURN NEW;
END $$;

-- The store lock serializes new customers, transfers and manual reactivation with archive.
-- Do not wait for an archiving store while holding an existing customer row.
CREATE FUNCTION public.require_active_customer_store_v116() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF NEW.customer_status='ACTIVE' THEN
    PERFORM 1 FROM public.stores WHERE id=NEW.created_store_id AND store_status='ACTIVE' FOR SHARE NOWAIT;
    IF NOT FOUND THEN RAISE EXCEPTION '门店已封存，请先激活门店。' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
EXCEPTION WHEN lock_not_available THEN
  RAISE EXCEPTION '门店状态正在变更，请刷新后重试。' USING ERRCODE='55P03';
END $$;
REVOKE ALL ON FUNCTION public.archive_store_customers_v116(),public.require_active_customer_store_v116()
  FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER archive_store_customers_v116 AFTER UPDATE OF store_status ON public.stores
 FOR EACH ROW WHEN (OLD.store_status='ACTIVE' AND NEW.store_status='ARCHIVED')
 EXECUTE FUNCTION public.archive_store_customers_v116();
CREATE TRIGGER archive_brand_subjects_v116 AFTER UPDATE OF account_status ON public.staff_accounts
 FOR EACH ROW WHEN (NEW.role_code='distributor' AND OLD.account_status='ACTIVE' AND NEW.account_status='ARCHIVED')
 EXECUTE FUNCTION public.archive_store_customers_v116();
CREATE TRIGGER require_active_customer_store_v116 BEFORE INSERT OR UPDATE OF customer_status,created_store_id ON public.customers
 FOR EACH ROW EXECUTE FUNCTION public.require_active_customer_store_v116();
COMMIT;
