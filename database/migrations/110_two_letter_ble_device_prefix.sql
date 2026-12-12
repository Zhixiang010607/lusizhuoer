-- Device identity envelope only. No authorization/deduction/finalization function changes.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $$
DECLARE definition text;
BEGIN
 IF to_regclass('public.verification_ble_authorizations') IS NULL THEN
  RAISE EXCEPTION '110 requires the existing BLE authorization table';
 END IF;
 SELECT pg_get_constraintdef(oid) INTO definition FROM pg_constraint
 WHERE conrelid='public.verification_ble_authorizations'::regclass
   AND conname='verification_ble_authorizations_qr_sn_check';
 IF definition IS NULL OR strpos(definition,'LA[0-9A-F]{12}')=0
    OR strpos(definition,'NCM[0-9A-F]{11}')=0 THEN
  RAISE EXCEPTION '110 requires the verified legacy LA/NCM identity constraint; do not rerun';
 END IF;
 IF EXISTS(SELECT 1 FROM public.verification_ble_authorizations
           WHERE qr_sn !~ '^([A-Z]{2}[0-9A-F]{12}|NCM[0-9A-F]{11})$') THEN
  RAISE EXCEPTION '110 found an incompatible historical serial; no rows will be changed';
 END IF;
END $$;
ALTER TABLE public.verification_ble_authorizations
 DROP CONSTRAINT verification_ble_authorizations_qr_sn_check;
ALTER TABLE public.verification_ble_authorizations
 ADD CONSTRAINT verification_ble_authorizations_qr_sn_check
 CHECK(qr_sn ~ '^([A-Z]{2}[0-9A-F]{12}|NCM[0-9A-F]{11})$');
COMMENT ON COLUMN public.verification_ble_authorizations.qr_sn IS
 'Complete device identity: two uppercase English letters plus 12 hex digits; legacy NCM plus 11 hex digits retained. No prefix stripping or historical rewrite.';
COMMIT;
