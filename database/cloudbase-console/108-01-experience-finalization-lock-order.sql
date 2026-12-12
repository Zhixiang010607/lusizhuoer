-- CANDIDATE ONLY: isolated PostgreSQL validated; NOT executed in production.
-- Preview + fresh verified full backup gate required before applying.
-- Preserve v107 finalizer contract; take project lock before customer update lock.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $baseline$ BEGIN IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.finalize_experience_without_face_v107(character varying,bigint)'::regprocedure) NOT IN ('09ed8e0a490149dacd15f9bf82d5b4d5','145f79a28a1f0ab54918e1f07124f642') THEN RAISE EXCEPTION '108 finalizer baseline mismatch'; END IF; END $baseline$;
CREATE OR REPLACE FUNCTION public.finalize_experience_without_face_v107(p_authorization_token VARCHAR, p_actor BIGINT)
RETURNS BIGINT LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  ble_auth public.verification_ble_authorizations%ROWTYPE;
  qualification public.verification_ble_qualifications%ROWTYPE;
  quota public.teacher_product_experience_quotas%ROWTYPE;
  created public.verification_records%ROWTYPE;
  before_count INTEGER;
BEGIN
  SELECT * INTO ble_auth FROM public.verification_ble_authorizations
    WHERE authorization_token = p_authorization_token FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'BLE ble_auth missing' USING ERRCODE = '42501'; END IF;
  SELECT * INTO qualification FROM public.verification_ble_qualifications WHERE id = ble_auth.qualification_id FOR UPDATE;
  IF NOT qualification.experience_no_face OR qualification.verification_type <> 'EXPERIENCE'
     OR qualification.submitted_by_account_id <> p_actor OR qualification.units_reserved_at IS NULL
     OR ble_auth.unit_count <> qualification.unit_count THEN
    RAISE EXCEPTION 'matching reserved photo-free experience required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.staff_accounts account JOIN public.teachers teacher ON teacher.staff_account_id = account.id
    WHERE account.id = p_actor AND account.role_code = 'teacher' AND account.account_status = 'ACTIVE'
      AND teacher.id = qualification.teacher_id AND teacher.teacher_status = 'ACTIVE' FOR SHARE OF account, teacher;
  IF NOT FOUND THEN RAISE EXCEPTION 'active self-bound teacher required' USING ERRCODE = '42501'; END IF;
  IF ble_auth.verification_id IS NOT NULL THEN
    SELECT * INTO created FROM public.verification_records WHERE id = ble_auth.verification_id;
    IF created.experience_no_face AND created.idempotency_key = qualification.idempotency_key
       AND created.submitted_by_account_id = p_actor THEN RETURN created.id; END IF;
    RAISE EXCEPTION 'BLE finalization conflict' USING ERRCODE = '23505';
  END IF;
  IF ble_auth.authorization_status <> 'DEVICE_WORKING' OR qualification.unit_count NOT BETWEEN 1 AND 9 THEN
    RAISE EXCEPTION 'device working receipt required before quota deduction' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('BLE_EXPERIENCE:' || qualification.teacher_id::TEXT || ':' || qualification.product_id::TEXT));
  PERFORM 1 FROM public.stores WHERE id = qualification.store_id AND store_status = 'ACTIVE' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'store not active'; END IF;
  PERFORM 1 FROM public.customers WHERE id = qualification.customer_id AND created_store_id = qualification.store_id
    AND customer_status = 'ACTIVE' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'customer not active in store'; END IF;
  PERFORM 1 FROM public.products WHERE id = qualification.product_id AND product_status = 'ACTIVE' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'product not active'; END IF;
  SELECT * INTO quota FROM public.teacher_product_experience_quotas WHERE teacher_id = qualification.teacher_id
    AND product_id = qualification.product_id AND quota_status = 'ACTIVE' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'teacher has no active configured experience quota'; END IF;
  quota := public.reset_teacher_experience_quota(quota.id, public.teacher_experience_quota_month(), NULL);
  IF quota.quota_status <> 'ACTIVE' OR quota.available_count < qualification.unit_count THEN
    RAISE EXCEPTION 'insufficient teacher experience quota' USING ERRCODE = '23514';
  END IF;
  before_count := quota.available_count;
  UPDATE public.teacher_product_experience_quotas SET available_count = available_count - qualification.unit_count,
    used_count = used_count + qualification.unit_count, updated_at = CLOCK_TIMESTAMP()
    WHERE id = quota.id RETURNING * INTO quota;
  INSERT INTO public.verification_records
    (verification_type, store_id, teacher_id, customer_id, product_id, unit_count, record_status,
     submitted_by_account_id, message, supplement_note, face_request_id, idempotency_key, experience_no_face)
    VALUES ('EXPERIENCE', qualification.store_id, qualification.teacher_id, qualification.customer_id,
      qualification.product_id, qualification.unit_count, 'APPROVED', p_actor, qualification.message,
      '', NULL, qualification.idempotency_key, TRUE) RETURNING * INTO created;
  INSERT INTO public.teacher_experience_quota_usages
    (verification_id, quota_id, teacher_id, product_id, quota_month, unit_count, available_before_count, available_after_count)
    VALUES (created.id, quota.id, qualification.teacher_id, qualification.product_id, quota.quota_month,
      qualification.unit_count, before_count, quota.available_count);
  INSERT INTO public.device_signal_outbox (verification_id, store_id, customer_id, product_id, teacher_id)
    VALUES (created.id, created.store_id, created.customer_id, created.product_id, created.teacher_id);
  UPDATE public.verification_ble_authorizations SET authorization_status = 'FINALIZED', verification_id = created.id,
    updated_at = CLOCK_TIMESTAMP() WHERE id = ble_auth.id;
  UPDATE public.verification_ble_qualifications SET qualification_status = 'COMPLETED', verification_id = created.id,
    updated_at = CLOCK_TIMESTAMP() WHERE id = qualification.id;
  RETURN created.id;
END $$;
COMMIT;
