-- Extend customer transfer roles only. Existing order guards, ledgers and BLE functions stay unchanged.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SELECT 'public.transfer_customer_store_v115(text,text,bigint,bigint,bigint,bigint,text)'::regprocedure;
ALTER TABLE public.customer_store_transfers DROP CONSTRAINT customer_store_transfers_actor_role_check;
ALTER TABLE public.customer_store_transfers ADD CONSTRAINT customer_store_transfers_actor_role_check CHECK(actor_role IN ('store','distributor','hq','teacher'));
CREATE FUNCTION public.can_transfer_customer_v118(p_uid text,p_customer bigint,p_source bigint,p_brand bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.staff_accounts a
 JOIN public.customers c ON c.id=p_customer
 JOIN public.stores s ON s.id=p_source AND s.store_status='ACTIVE'
 JOIN public.distributor_store_assignments x ON x.store_id=s.id AND x.distributor_id=p_brand
 JOIN public.staff_accounts brand ON brand.id=x.distributor_id AND brand.role_code='distributor' AND brand.account_status='ACTIVE'
 LEFT JOIN public.teachers t ON t.staff_account_id=a.id AND t.teacher_status='ACTIVE'
 WHERE a.auth_uid=p_uid AND a.account_status='ACTIVE' AND (
  a.role_code='hq'
  OR (a.role_code='store' AND s.store_account_id=a.id)
  OR (a.role_code='distributor' AND a.id=p_brand)
  OR (a.role_code='teacher' AND t.id IS NOT NULL AND (
    c.created_by_account_id = a.id::bigint
    OR EXISTS (
      SELECT 1 FROM public.verification_records teacher_verification
       WHERE teacher_verification.customer_id = c.id
         AND (
    teacher_verification.teacher_id = t.id::bigint
    AND EXISTS (
    SELECT 1
      FROM public.staff_accounts attribution_submitter
 LEFT JOIN public.teachers attribution_submitter_teacher
        ON attribution_submitter_teacher.staff_account_id = attribution_submitter.id
     WHERE attribution_submitter.id = teacher_verification.submitted_by_account_id
       AND (
         (
           attribution_submitter.role_code = 'store'
           AND teacher_verification.verification_type IN ('NORMAL', 'SUPPLEMENT')
         )
         OR (
           attribution_submitter.role_code = 'teacher'
           AND attribution_submitter_teacher.id = teacher_verification.teacher_id
           AND teacher_verification.verification_type IN ('NORMAL', 'SUPPLEMENT', 'EXPERIENCE')
         )
       )
  )
  )
         AND teacher_verification.record_status = 'APPROVED'
         AND teacher_verification.verification_type IN ('NORMAL', 'SUPPLEMENT', 'EXPERIENCE')
    )
    OR EXISTS (
      SELECT 1 FROM public.recharge_records teacher_recharge
       WHERE teacher_recharge.customer_id = c.id
         AND (
    teacher_recharge.teacher_id = t.id::bigint
    AND EXISTS (
    SELECT 1
      FROM public.staff_accounts attribution_submitter
 LEFT JOIN public.teachers attribution_submitter_teacher
        ON attribution_submitter_teacher.staff_account_id = attribution_submitter.id
     WHERE attribution_submitter.id = teacher_recharge.submitted_by_account_id
       AND (
         (
           attribution_submitter.role_code = 'store'
           AND teacher_recharge.recharge_type IN ('NEW', 'REFUND')
         )
         OR (
           attribution_submitter.role_code = 'teacher'
           AND attribution_submitter_teacher.id = teacher_recharge.teacher_id
           AND teacher_recharge.recharge_type IN ('NEW', 'REFUND')
         )
       )
  )
  )
         AND teacher_recharge.record_status = 'APPROVED'
         AND teacher_recharge.recharge_type IN ('NEW', 'REFUND')
    )
    OR EXISTS (
      SELECT 1 FROM public.retail_product_purchase_records teacher_purchase
       WHERE teacher_purchase.customer_id = c.id
         AND teacher_purchase.teacher_id = t.id::bigint
         AND teacher_purchase.submitted_by_account_id = a.id::bigint
         AND teacher_purchase.record_status = 'APPROVED'
    )
  ))
 ) AND NOT EXISTS(SELECT 1 FROM public.distributor_operations op WHERE op.target_staff_id=p_brand
  AND op.state IN ('PREPARED','APPLYING') AND op.kind IN ('STATUS','ASSIGN')))
$$;
REVOKE ALL ON FUNCTION public.can_transfer_customer_v118(text,bigint,bigint,bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.can_transfer_customer_v118(text,bigint,bigint,bigint) TO service_role;

CREATE OR REPLACE FUNCTION public.transfer_customer_store_v115(p_uid text,p_code text,p_source bigint,p_target bigint,
 p_brand bigint,p_revision bigint,p_request text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE actor public.staff_accounts%ROWTYPE; client public.customers%ROWTYPE;
 previous public.customer_store_transfers%ROWTYPE; origin text; dest text;
BEGIN
 IF p_source IS NULL OR p_target IS NULL OR p_brand IS NULL OR p_source=p_target
  OR p_request IS NULL OR p_request !~ '^[a-zA-Z0-9_-]{12,80}$' THEN RETURN 'INVALID'; END IF;
 SELECT * INTO actor FROM public.staff_accounts WHERE auth_uid=p_uid AND account_status='ACTIVE'
  AND role_code IN ('store','distributor','hq','teacher');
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
   AND public.can_transfer_customer_v118(p_uid,(SELECT c.id FROM public.customers c WHERE c.customer_code=p_code),p_source,p_brand)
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

REVOKE ALL ON FUNCTION public.transfer_customer_store_v115(text,text,bigint,bigint,bigint,bigint,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.transfer_customer_store_v115(text,text,bigint,bigint,bigint,bigint,text) TO service_role;
COMMIT;
