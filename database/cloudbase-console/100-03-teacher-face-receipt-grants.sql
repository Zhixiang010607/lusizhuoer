-- 100 part 3: narrow inherited default grants on the new completion receipts.
-- No account, face profile, photo, attendance or customer row is modified.
BEGIN;
REVOKE ALL ON public.teacher_face_enrollment_receipts FROM service_role;
GRANT SELECT, INSERT ON public.teacher_face_enrollment_receipts TO service_role;
REVOKE ALL ON SEQUENCE public.teacher_face_enrollment_receipts_id_seq FROM service_role;
GRANT USAGE, SELECT ON SEQUENCE public.teacher_face_enrollment_receipts_id_seq TO service_role;
COMMIT;
