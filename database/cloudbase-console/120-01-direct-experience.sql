-- Apply once via cloudbase-pg-change.js. No historical DML or device writes.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '25s';
DO $baseline$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.assert_experience_verification_complete()'::regprocedure)
        IS DISTINCT FROM '290d6e5cb7606fa2a03dadbb84653403'
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.finalize_experience_without_face_v107(varchar,bigint)'::regprocedure)
        IS DISTINCT FROM '145f79a28a1f0ab54918e1f07124f642'
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.reserve_verification_ble_units(bigint)'::regprocedure)
        IS DISTINCT FROM '949f56a9208799d19191fd3d3089e4ff'
     OR NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid='public.verification_records'::regclass
        AND tgname='trg_assert_experience_verification_complete' AND tgenabled='O'
        AND tgfoid='public.assert_experience_verification_complete()'::regprocedure
        AND tgdeferrable AND tginitdeferred AND tgqual IS NULL AND tgtype=5)
     OR EXISTS (SELECT FROM public.verification_records WHERE left(idempotency_key,3)='dx:')
     OR EXISTS (SELECT FROM public.verification_ble_qualifications WHERE left(idempotency_key,3)='dx:')
  THEN RAISE EXCEPTION 'SQL 120 baseline mismatch'; END IF;
END $baseline$;

-- The existing BLE key grammar excludes colons. Never infer a direct order from
-- a missing machine number. A terminal row with no verification seals a lost request.
CREATE TABLE public.direct_experience_requests_v120 (
  request_key varchar(64) PRIMARY KEY CHECK (request_key ~ '^dx:[A-Za-z0-9_-]{12,60}$'),
  actor_id bigint NOT NULL REFERENCES public.staff_accounts(id),
  store_id bigint NOT NULL REFERENCES public.stores(id),
  verification_id bigint UNIQUE REFERENCES public.verification_records(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.direct_experience_requests_v120 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.direct_experience_requests_v120 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT, INSERT ON TABLE public.direct_experience_requests_v120 TO service_role;

CREATE FUNCTION public.assert_direct_experience_v120() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF NEW.verification_type IS DISTINCT FROM 'EXPERIENCE' OR NEW.experience_no_face IS NOT TRUE
     OR NEW.face_request_id IS NOT NULL OR NEW.record_status IS DISTINCT FROM 'APPROVED'
     OR NEW.unit_count NOT BETWEEN 1 AND 9
     OR NOT EXISTS (
       SELECT FROM public.direct_experience_requests_v120 r
       JOIN public.teacher_experience_quota_usages u ON u.verification_id=r.verification_id
       JOIN public.teachers t ON t.id=u.teacher_id AND t.staff_account_id=r.actor_id
       WHERE r.request_key=NEW.idempotency_key AND r.verification_id=NEW.id
         AND r.actor_id=NEW.submitted_by_account_id AND r.store_id=NEW.store_id
         AND u.teacher_id=NEW.teacher_id AND u.product_id=NEW.product_id AND u.unit_count=NEW.unit_count
         AND u.available_after_count>=0 AND u.available_before_count-u.available_after_count=NEW.unit_count
     ) OR EXISTS (SELECT FROM public.verification_photos WHERE verification_id=NEW.id AND photo_slot IN (0,1))
       OR EXISTS (SELECT FROM public.device_signal_outbox WHERE verification_id=NEW.id)
       OR EXISTS (SELECT FROM public.verification_ble_authorizations WHERE verification_id=NEW.id)
       OR EXISTS (SELECT FROM public.verification_ble_qualifications WHERE idempotency_key=NEW.idempotency_key OR verification_id=NEW.id)
  THEN RAISE EXCEPTION 'DIRECT_INCOMPLETE' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.assert_direct_experience_v120() FROM PUBLIC,anon,authenticated;

-- Existing deferred function stays byte-identical, including legacy NULL keys.
-- The immutable idempotency key routes only the new namespace to its own check.
DROP TRIGGER trg_assert_experience_verification_complete ON public.verification_records;
CREATE CONSTRAINT TRIGGER trg_assert_experience_verification_complete
 AFTER INSERT ON public.verification_records DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
 WHEN (left(NEW.idempotency_key,3) IS DISTINCT FROM 'dx:')
 EXECUTE FUNCTION public.assert_experience_verification_complete();
CREATE CONSTRAINT TRIGGER trg_direct_experience_v120
 AFTER INSERT ON public.verification_records DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
 WHEN (left(NEW.idempotency_key,3)='dx:')
 EXECUTE FUNCTION public.assert_direct_experience_v120();

CREATE FUNCTION public.direct_experience_v120(
 p_actor bigint,p_teacher bigint,p_store bigint,p_key text,p_resolve boolean,
 p_customer text,p_product bigint,p_count integer,p_note text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
  prior public.direct_experience_requests_v120%ROWTYPE;
  item public.verification_records%ROWTYPE;
  quota public.teacher_product_experience_quotas%ROWTYPE;
  customer_key bigint;
  held bigint;
  previous integer;
  remaining integer;
BEGIN
  IF p_key IS NULL OR p_key !~ '^dx:[A-Za-z0-9_-]{12,60}$' OR p_resolve IS NULL
    OR p_store IS NULL OR (NOT p_resolve AND (p_customer IS NULL OR btrim(p_customer)=''
    OR p_product IS NULL OR p_count IS NULL OR p_count NOT BETWEEN 1 AND 9
    OR p_note IS NULL OR length(p_note)>500)) THEN RAISE EXCEPTION 'DIRECT_INVALID'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_key,120));
  PERFORM 1 FROM public.staff_accounts a JOIN public.teachers t ON t.staff_account_id=a.id
   WHERE a.id=p_actor AND a.role_code='teacher' AND a.account_status='ACTIVE'
    AND t.id=p_teacher AND t.teacher_status='ACTIVE' FOR SHARE OF a,t;
  IF NOT FOUND THEN RAISE EXCEPTION 'DIRECT_FORBIDDEN'; END IF;
  SELECT * INTO prior FROM public.direct_experience_requests_v120 WHERE request_key=p_key;
  IF FOUND THEN
    IF prior.actor_id<>p_actor OR prior.store_id<>p_store THEN RAISE EXCEPTION 'DIRECT_CONFLICT'; END IF;
    IF prior.verification_id IS NULL THEN RETURN jsonb_build_object('closed',true); END IF;
    SELECT * INTO STRICT item FROM public.verification_records WHERE id=prior.verification_id;
    IF item.teacher_id IS DISTINCT FROM p_teacher OR item.idempotency_key IS DISTINCT FROM p_key
       OR item.submitted_by_account_id IS DISTINCT FROM p_actor OR item.store_id IS DISTINCT FROM p_store
       OR (NOT p_resolve AND (item.product_id IS DISTINCT FROM p_product OR item.unit_count IS DISTINCT FROM p_count
         OR item.message IS DISTINCT FROM p_note OR NOT EXISTS
          (SELECT FROM public.customers WHERE id=item.customer_id AND customer_code=p_customer)))
    THEN RAISE EXCEPTION 'DIRECT_CONFLICT'; END IF;
    SELECT available_after_count INTO STRICT remaining FROM public.teacher_experience_quota_usages
     WHERE verification_id=item.id AND teacher_id=p_teacher AND product_id=item.product_id AND unit_count=item.unit_count;
  ELSIF p_resolve THEN
    -- A delayed submit must see this terminal marker before the UI is unlocked.
    INSERT INTO public.direct_experience_requests_v120(request_key,actor_id,store_id) VALUES(p_key,p_actor,p_store);
    RETURN jsonb_build_object('closed',true);
  ELSE
    -- Same lock and order as SQL 108. Do not lock BLE rows while holding this lock.
    PERFORM pg_advisory_xact_lock(hashtext('BLE_EXPERIENCE:'||p_teacher::text||':'||p_product::text));
    PERFORM 1 FROM public.stores WHERE id=p_store AND store_status='ACTIVE' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'DIRECT_STORE'; END IF;
    SELECT id INTO customer_key FROM public.customers WHERE customer_code=p_customer
      AND created_store_id=p_store AND customer_status='ACTIVE' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'DIRECT_CUSTOMER'; END IF;
    PERFORM 1 FROM public.products WHERE id=p_product AND product_status='ACTIVE' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'DIRECT_PRODUCT'; END IF;
    SELECT * INTO quota FROM public.teacher_product_experience_quotas WHERE teacher_id=p_teacher
      AND product_id=p_product AND quota_status='ACTIVE' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'DIRECT_QUOTA'; END IF;
    quota := public.reset_teacher_experience_quota(quota.id,public.teacher_experience_quota_month(),NULL);
    SELECT coalesce(sum(q.unit_count),0) INTO held FROM public.verification_ble_qualifications q
      WHERE q.verification_type='EXPERIENCE' AND q.teacher_id=p_teacher AND q.product_id=p_product
       AND q.units_reserved_at IS NOT NULL AND q.verification_id IS NULL
       AND ((q.qualification_status NOT IN ('COMPLETED','EXPIRED','CANCELLED') AND q.expires_at>clock_timestamp())
         OR EXISTS (SELECT FROM public.verification_ble_authorizations a WHERE a.qualification_id=q.id
            AND (a.authorization_status='DEVICE_WORKING' OR (a.authorization_status='ISSUED' AND a.expires_at>clock_timestamp()))));
    IF quota.quota_status IS DISTINCT FROM 'ACTIVE' OR quota.available_count IS NULL
       OR quota.available_count-held<p_count THEN RAISE EXCEPTION 'DIRECT_QUOTA'; END IF;
    previous := quota.available_count;
    UPDATE public.teacher_product_experience_quotas SET available_count=available_count-p_count,
       used_count=used_count+p_count,updated_at=clock_timestamp() WHERE id=quota.id
       RETURNING available_count INTO STRICT remaining;
    INSERT INTO public.verification_records
      (verification_type,store_id,teacher_id,customer_id,product_id,unit_count,record_status,
       submitted_by_account_id,message,supplement_note,face_request_id,idempotency_key,experience_no_face)
      VALUES ('EXPERIENCE',p_store,p_teacher,customer_key,p_product,p_count,'APPROVED',
         p_actor,p_note,'',NULL,p_key,TRUE) RETURNING * INTO STRICT item;
    INSERT INTO public.teacher_experience_quota_usages
      (verification_id,quota_id,teacher_id,product_id,quota_month,unit_count,available_before_count,available_after_count)
      VALUES(item.id,quota.id,p_teacher,p_product,quota.quota_month,p_count,previous,remaining);
    INSERT INTO public.direct_experience_requests_v120(request_key,actor_id,store_id,verification_id)
      VALUES(p_key,p_actor,p_store,item.id);
  END IF;
  RETURN jsonb_build_object('complete',true,'verificationId',item.id::text,'verificationCode',item.verification_code,
    'verificationType','EXPERIENCE','recordStatus',item.record_status,'unitCount',item.unit_count,'availableAfterCount',remaining);
END $$;
REVOKE ALL ON FUNCTION public.direct_experience_v120(bigint,bigint,bigint,text,boolean,text,bigint,integer,text)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.direct_experience_v120(bigint,bigint,bigint,text,boolean,text,bigint,integer,text)
 TO service_role;
COMMIT;
