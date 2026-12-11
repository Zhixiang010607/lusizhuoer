SELECT current_database() AS database_name,
       CASE WHEN to_regclass('public.customer_face_enrollment_receipts') IS NOT NULL
         AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = to_regclass('public.customer_face_enrollment_receipts')
           AND tgname = 'customer_face_receipt_immutable' AND tgenabled = 'O')
         THEN 'READY' ELSE 'MISSING' END AS receipt_and_immutable_guard;
SELECT relrowsecurity AS rls_enabled FROM pg_class
 WHERE oid = to_regclass('public.customer_face_enrollment_receipts');
SELECT (has_table_privilege('service_role', 'public.customer_face_enrollment_receipts', 'SELECT') AND has_table_privilege('service_role', 'public.customer_face_enrollment_receipts', 'INSERT')) AS service_read_insert,
       NOT has_table_privilege('service_role', 'public.customer_face_enrollment_receipts', 'UPDATE,DELETE') AS no_service_update_delete,
       NOT has_table_privilege('anon', 'public.customer_face_enrollment_receipts', 'SELECT,INSERT,UPDATE,DELETE') AS anon_denied,
       NOT has_table_privilege('authenticated', 'public.customer_face_enrollment_receipts', 'SELECT,INSERT,UPDATE,DELETE') AS authenticated_denied;
SELECT column_name, is_nullable FROM information_schema.columns WHERE table_schema='public'
 AND table_name='customers' AND column_name IN ('profile_photo_file_id','face_person_id');
