-- Apply this combined file once through the verified backup gate. Do not also run individual files.
BEGIN;
-- Source: 105-01-customer-face-receipts.sql
-- Only adds completion receipts. Existing customers, photos and orders stay intact.
CREATE TABLE public.customer_face_enrollment_receipts (
  id BIGSERIAL PRIMARY KEY,
  customer_id BIGINT NOT NULL REFERENCES public.customers(id),
  actor_account_id BIGINT NOT NULL REFERENCES public.staff_accounts(id),
  client_request_id VARCHAR(96) NOT NULL CHECK (client_request_id ~ '^[A-Za-z0-9_-]{8,96}$'),
  image_sha256 VARCHAR(64) NOT NULL CHECK (image_sha256 ~ '^[0-9a-f]{64}$'),
  enrollment_kind VARCHAR(7) NOT NULL CHECK (enrollment_kind IN ('INITIAL', 'REPLACE')),
  previous_face_person_id VARCHAR(128),
  previous_photo_reference TEXT,
  new_face_person_id VARCHAR(128) NOT NULL UNIQUE,
  new_photo_reference TEXT NOT NULL CHECK (new_photo_reference LIKE 'pg://%'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CLOCK_TIMESTAMP(),
  UNIQUE (customer_id, client_request_id)
);
CREATE FUNCTION public.guard_customer_face_receipt_v105() RETURNS TRIGGER
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$ BEGIN
    RAISE EXCEPTION 'customer face completion receipts are immutable' USING ERRCODE = '23514';
  END $$;
CREATE TRIGGER customer_face_receipt_immutable BEFORE UPDATE OR DELETE
  ON public.customer_face_enrollment_receipts FOR EACH ROW
  EXECUTE FUNCTION public.guard_customer_face_receipt_v105();
ALTER TABLE public.customer_face_enrollment_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_face_enrollment_receipts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.customer_face_enrollment_receipts TO service_role;
REVOKE ALL ON SEQUENCE public.customer_face_enrollment_receipts_id_seq FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE, SELECT ON SEQUENCE public.customer_face_enrollment_receipts_id_seq TO service_role;
REVOKE ALL ON FUNCTION public.guard_customer_face_receipt_v105() FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.customer_face_enrollment_receipts IS
  'v105: atomic customer photo and face update receipts; prior private resources retained.';

-- Source: 106-01-rename-universal-project.sql
-- Rename exactly the existing project; preserve ID, configuration and device command.
DO $$
DECLARE matches INTEGER;
BEGIN
  SELECT COUNT(*) INTO matches FROM public.products
    WHERE product_code = 'PRD049' AND product_name = '露思康辰-综合养护' AND product_status = 'ACTIVE';
  IF matches <> 1 OR EXISTS (SELECT 1 FROM public.products WHERE product_name = '露思康辰-一卡通') THEN
    RAISE EXCEPTION 'project rename preview changed; recheck exact targets';
  END IF;
  UPDATE public.products SET product_name = '露思康辰-一卡通', updated_at = CLOCK_TIMESTAMP()
    WHERE product_code = 'PRD049' AND product_name = '露思康辰-综合养护';
END $$;

-- Source: 107-01-experience-without-face.sql
-- New teacher-only EXPERIENCE path, finalized only by a confirmed BLE ble_auth.
-- Existing FACE paths and historical records retain their original guards.
ALTER TABLE public.verification_ble_qualifications ADD COLUMN experience_no_face BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.verification_ble_qualifications ALTER COLUMN face_request_id DROP NOT NULL;
ALTER TABLE public.verification_ble_qualifications ALTER COLUMN face_evidence_token DROP NOT NULL;
ALTER TABLE public.verification_ble_qualifications ADD CONSTRAINT qualification_face_mode_v107 CHECK (
  (NOT experience_no_face AND face_request_id IS NOT NULL AND face_evidence_token IS NOT NULL)
  OR (experience_no_face AND verification_type = 'EXPERIENCE' AND teacher_id IS NOT NULL
      AND face_request_id IS NULL AND face_evidence_token IS NULL));
ALTER TABLE public.verification_records ADD COLUMN experience_no_face BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.verification_records ADD CONSTRAINT verification_face_mode_v107 CHECK (
  NOT experience_no_face OR (verification_type = 'EXPERIENCE' AND teacher_id IS NOT NULL AND face_request_id IS NULL));
CREATE FUNCTION public.guard_experience_face_mode_v107() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.experience_no_face IS DISTINCT FROM OLD.experience_no_face THEN
    RAISE EXCEPTION 'verification identity mode is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER qualification_face_mode_immutable BEFORE UPDATE ON public.verification_ble_qualifications
  FOR EACH ROW EXECUTE FUNCTION public.guard_experience_face_mode_v107();
CREATE TRIGGER verification_face_mode_immutable BEFORE UPDATE ON public.verification_records
  FOR EACH ROW EXECUTE FUNCTION public.guard_experience_face_mode_v107();

CREATE OR REPLACE FUNCTION public.assert_experience_verification_complete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.experience_no_face THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.verification_ble_authorizations ble_auth
      JOIN public.verification_ble_qualifications qualification ON qualification.id = ble_auth.qualification_id
      JOIN public.teacher_experience_quota_usages usage ON usage.verification_id = NEW.id
      WHERE ble_auth.verification_id = NEW.id AND ble_auth.authorization_status = 'FINALIZED'
        AND qualification.verification_id = NEW.id AND qualification.experience_no_face
        AND qualification.verification_type = 'EXPERIENCE'
        AND qualification.store_id = NEW.store_id AND qualification.teacher_id = NEW.teacher_id
        AND qualification.customer_id = NEW.customer_id AND qualification.product_id = NEW.product_id
        AND qualification.unit_count = NEW.unit_count AND qualification.submitted_by_account_id = NEW.submitted_by_account_id
        AND usage.teacher_id = NEW.teacher_id AND usage.product_id = NEW.product_id AND usage.unit_count = NEW.unit_count
    ) OR EXISTS (SELECT 1 FROM public.verification_photos WHERE verification_id = NEW.id AND photo_slot IN (0, 1)) THEN
      RAISE EXCEPTION 'photo-free experience requires a finalized matching BLE ble_auth and quota audit'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.verification_type = 'EXPERIENCE' AND (
    NOT EXISTS (
      SELECT 1 FROM public.teacher_experience_quota_usages AS usage
       WHERE usage.verification_id = NEW.id
         AND usage.teacher_id = NEW.teacher_id
         AND usage.product_id = NEW.product_id
         AND usage.unit_count = NEW.unit_count
    )
    OR NOT EXISTS (
      SELECT 1 FROM public.verification_photos AS photo
       WHERE photo.verification_id = NEW.id AND photo.photo_slot = 0
         AND photo.photo_kind = 'PROFILE'
         AND photo.face_subject_type = 'CUSTOMER'
         AND photo.face_subject_teacher_id IS NULL
    )
    OR NOT EXISTS (
      SELECT 1 FROM public.verification_photos AS photo
       WHERE photo.verification_id = NEW.id AND photo.photo_slot = 1
         AND photo.photo_kind = 'FACE'
         AND photo.face_subject_type = 'CUSTOMER'
         AND photo.face_subject_teacher_id IS NULL
    )
  ) THEN
    RAISE EXCEPTION 'EXPERIENCE verification requires teacher quota usage and two customer face photos'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE FUNCTION public.finalize_experience_without_face_v107(p_authorization_token VARCHAR, p_actor BIGINT)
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
  PERFORM 1 FROM public.stores WHERE id = qualification.store_id AND store_status = 'ACTIVE' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'store not active'; END IF;
  PERFORM 1 FROM public.customers WHERE id = qualification.customer_id AND created_store_id = qualification.store_id
    AND customer_status = 'ACTIVE' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'customer not active in store'; END IF;
  PERFORM 1 FROM public.products WHERE id = qualification.product_id AND product_status = 'ACTIVE' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'product not active'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('BLE_EXPERIENCE:' || qualification.teacher_id::TEXT || ':' || qualification.product_id::TEXT));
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
REVOKE ALL ON FUNCTION public.finalize_experience_without_face_v107(VARCHAR, BIGINT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_experience_without_face_v107(VARCHAR, BIGINT) TO service_role;
REVOKE ALL ON FUNCTION public.guard_experience_face_mode_v107() FROM PUBLIC, anon, authenticated;
COMMIT;
