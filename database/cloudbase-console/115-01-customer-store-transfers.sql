-- A transfer changes the customer's current store only. Prior ledger rows stay put.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SELECT 'public.store_account_bindings_v102'::regclass, 'public.distributor_store_assignments'::regclass;
CREATE TABLE public.customer_store_transfers (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 customer_id bigint NOT NULL REFERENCES public.customers(id),
 from_store_id bigint NOT NULL REFERENCES public.stores(id),
 to_store_id bigint NOT NULL REFERENCES public.stores(id),
 brand_id bigint NOT NULL REFERENCES public.staff_accounts(id),
 actor_id bigint NOT NULL REFERENCES public.staff_accounts(id),
 actor_role text NOT NULL CHECK(actor_role IN ('store','distributor')),
 actor_name text NOT NULL, from_name text NOT NULL, to_name text NOT NULL,
 request_id text NOT NULL CHECK(request_id ~ '^[a-zA-Z0-9_-]{12,80}$'),
 transferred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(from_store_id<>to_store_id), UNIQUE(actor_id,request_id)
);
CREATE INDEX customer_transfer_history_v115 ON public.customer_store_transfers(customer_id,id DESC);
ALTER TABLE public.customer_store_transfers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_store_transfers FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON SEQUENCE public.customer_store_transfers_id_seq FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.customer_store_transfers TO service_role;

-- A stale form cannot insert under the previous owner, including a teacher's form.
-- The same customer row serializes order creation and the transfer.
CREATE FUNCTION public.guard_customer_order_store_v115() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 PERFORM 1 FROM public.customers c WHERE c.id=NEW.customer_id AND c.created_store_id=NEW.store_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CUSTOMER_STORE_CHANGED' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER current_customer_recharge_v115 BEFORE INSERT ON public.recharge_records
 FOR EACH ROW EXECUTE FUNCTION public.guard_customer_order_store_v115();
CREATE TRIGGER current_customer_verification_v115 BEFORE INSERT ON public.verification_records
 FOR EACH ROW EXECUTE FUNCTION public.guard_customer_order_store_v115();
CREATE TRIGGER current_customer_purchase_v115 BEFORE INSERT ON public.retail_product_purchase_records
 FOR EACH ROW EXECUTE FUNCTION public.guard_customer_order_store_v115();
CREATE TRIGGER current_customer_qualification_v115 BEFORE INSERT ON public.verification_ble_qualifications
 FOR EACH ROW EXECUTE FUNCTION public.guard_customer_order_store_v115();

CREATE FUNCTION public.transfer_customer_store_v115(p_uid text,p_code text,p_source bigint,p_target bigint,
 p_brand bigint,p_revision bigint,p_request text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE actor public.staff_accounts%ROWTYPE; client public.customers%ROWTYPE;
 previous public.customer_store_transfers%ROWTYPE; origin text; dest text;
BEGIN
 IF p_source IS NULL OR p_target IS NULL OR p_brand IS NULL OR p_source=p_target
  OR p_request IS NULL OR p_request !~ '^[a-zA-Z0-9_-]{12,80}$' THEN RETURN 'INVALID'; END IF;
 SELECT * INTO actor FROM public.staff_accounts WHERE auth_uid=p_uid AND account_status='ACTIVE'
  AND role_code IN ('store','distributor');
 IF NOT FOUND THEN RETURN 'DENIED'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('customer-transfer:'||actor.id||':'||p_request,0));
 SELECT * INTO previous FROM public.customer_store_transfers WHERE actor_id=actor.id AND request_id=p_request;
 IF FOUND THEN
  IF previous.from_store_id=p_source AND previous.to_store_id=p_target AND previous.brand_id=p_brand
   AND EXISTS(SELECT 1 FROM public.customers WHERE id=previous.customer_id AND customer_code=p_code)
   THEN RETURN 'COMPLETED'; END IF;
  RETURN 'INVALID';
 END IF;
 PERFORM 1 FROM public.staff_accounts WHERE id=p_brand AND role_code='distributor' AND account_status='ACTIVE' FOR SHARE;
 IF NOT FOUND THEN RETURN 'DENIED'; END IF;
 PERFORM 1 FROM public.distributor_store_assignments WHERE distributor_id=p_brand
  AND store_id IN (p_source,p_target) ORDER BY store_id FOR SHARE;
 PERFORM 1 FROM public.stores WHERE id IN (p_source,p_target) ORDER BY id FOR SHARE;
 -- Match archive order: brand, stores, then the store login.
 PERFORM 1 FROM public.staff_accounts a WHERE a.id=actor.id AND a.auth_uid=p_uid
   AND a.account_status='ACTIVE' AND a.role_code=actor.role_code FOR SHARE;
 IF NOT FOUND THEN RETURN 'DENIED'; END IF;
 SELECT s.store_name,t.store_name INTO origin,dest
  FROM public.stores s JOIN public.stores t ON t.id=p_target
  JOIN public.distributor_store_assignments x ON x.store_id=s.id AND x.distributor_id=p_brand
  JOIN public.distributor_store_assignments y ON y.store_id=t.id AND y.distributor_id=p_brand
  WHERE s.id=p_source AND s.store_status='ACTIVE' AND t.store_status='ACTIVE'
   AND ((actor.role_code='store' AND s.store_account_id=actor.id) OR (actor.role_code='distributor' AND actor.id=p_brand))
   AND NOT EXISTS(SELECT 1 FROM public.distributor_operations WHERE target_staff_id=p_brand
    AND state IN ('PREPARED','APPLYING') AND kind IN ('STATUS','ASSIGN'));
 IF NOT FOUND THEN RETURN 'DENIED'; END IF;
 SELECT * INTO client FROM public.customers WHERE customer_code=p_code AND created_store_id=p_source
  AND customer_status='ACTIVE' FOR UPDATE;
 IF NOT FOUND THEN RETURN 'CHANGED'; END IF;
 IF p_revision IS DISTINCT FROM COALESCE((SELECT max(id) FROM public.customer_store_transfers WHERE customer_id=client.id),0)
 THEN RETURN 'CHANGED'; END IF;
 -- Submitted orders keep their original store, even when approved later.
 IF EXISTS(SELECT 1 FROM public.verification_ble_qualifications q
    LEFT JOIN public.verification_ble_authorizations a ON a.qualification_id=q.id
    WHERE q.customer_id=client.id AND q.verification_id IS NULL
    AND (a.authorization_status='DEVICE_WORKING' OR
     (a.authorization_status='ISSUED' AND a.expires_at>clock_timestamp()) OR
     (q.qualification_status IN ('PENDING','AUTHORIZED') AND q.expires_at>clock_timestamp())))
 THEN RETURN 'BUSY'; END IF;
 UPDATE public.customers SET created_store_id=p_target,updated_at=clock_timestamp() WHERE id=client.id;
 INSERT INTO public.customer_store_transfers(customer_id,from_store_id,to_store_id,brand_id,actor_id,actor_role,actor_name,from_name,to_name,request_id)
  VALUES(client.id,p_source,p_target,p_brand,actor.id,actor.role_code,COALESCE(actor.staff_name,''),origin,dest,p_request);
 RETURN 'COMPLETED';
END $$;
REVOKE ALL ON FUNCTION public.guard_customer_order_store_v115(),public.transfer_customer_store_v115(text,text,bigint,bigint,bigint,bigint,text)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.transfer_customer_store_v115(text,text,bigint,bigint,bigint,bigint,text) TO service_role;
COMMIT;
