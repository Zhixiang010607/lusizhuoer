-- Read-only readiness checks after migration 100, before uploading clients.
SELECT 'creation_request_fields' AS check_name,
  CASE WHEN (SELECT COUNT(*) FROM information_schema.columns
    WHERE table_schema='public' AND table_name='teachers'
      AND column_name IN ('creation_request_id','created_by_account_id') AND is_nullable='YES')=2
    THEN 'READY' ELSE 'NOT_READY' END AS status
UNION ALL
SELECT 'immutable_private_completion_receipts',
  CASE WHEN to_regclass('public.teacher_face_enrollment_receipts') IS NOT NULL
    AND NOT has_table_privilege('authenticated','public.teacher_face_enrollment_receipts','SELECT')
    AND NOT has_table_privilege('service_role','public.teacher_face_enrollment_receipts','UPDATE')
    AND NOT has_table_privilege('service_role','public.teacher_face_enrollment_receipts','DELETE')
    AND has_table_privilege('service_role','public.teacher_face_enrollment_receipts','INSERT')
    AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.teacher_face_enrollment_receipts'::regclass
      AND tgname='teacher_face_receipt_immutable' AND tgenabled='O')
    THEN 'READY' ELSE 'NOT_READY' END
UNION ALL
SELECT 'new_punch_enrollment_guard',
  CASE WHEN POSITION('请先录入人脸' IN pg_get_functiondef('public.enforce_teacher_attendance_insert_v78()'::regprocedure))>0
    AND EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.teacher_attendance_records'::regclass
      AND conname='teacher_attendance_method_check_v90' AND convalidated)
    AND (SELECT COUNT(*) FROM pg_trigger WHERE tgrelid='public.teacher_attendance_records'::regclass
      AND NOT tgisinternal AND tgenabled='O')=2
    THEN 'READY' ELSE 'NOT_READY' END;
