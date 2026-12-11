-- Only adds completion receipts. Existing customers, photos and orders stay intact.
BEGIN;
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
COMMIT;
