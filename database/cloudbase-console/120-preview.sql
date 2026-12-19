SELECT current_database() AS db,
 (SELECT count(*) FROM public.verification_records) AS records,
 (SELECT count(*) FROM public.verification_records WHERE left(idempotency_key,3)='dx:') AS direct_records,
 (SELECT count(*) FROM public.verification_ble_qualifications WHERE left(idempotency_key,3)='dx:') AS conflicting_keys,
 (SELECT count(*) FROM public.verification_ble_qualifications WHERE verification_id IS NULL AND expires_at>clock_timestamp()) AS live_scans,
 (SELECT count(*) FROM public.teacher_experience_quota_usages) AS uses,
 (SELECT count(*) FROM public.device_signal_outbox) AS signals,
 (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.assert_experience_verification_complete()'::regprocedure) AS scan_guard,
 (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.reserve_verification_ble_units(bigint)'::regprocedure) AS reservation,
 (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.finalize_experience_without_face_v107(varchar,bigint)'::regprocedure) AS finalizer,
 (SELECT count(*) FROM public.verification_ble_authorizations WHERE authorization_status='DEVICE_WORKING'
   OR (authorization_status='ISSUED' AND expires_at>clock_timestamp())) AS active_devices,
 (SELECT count(*) FROM pg_roles WHERE rolname IN ('service_role','authenticated','anon')) AS access_roles,
 (SELECT count(*) FROM pg_trigger WHERE tgrelid='public.verification_records'::regclass
    AND tgname='trg_assert_experience_verification_complete' AND tgenabled='O'
    AND tgfoid='public.assert_experience_verification_complete()'::regprocedure
    AND tgdeferrable AND tginitdeferred AND tgqual IS NULL AND tgtype=5) AS existing_guard,
 (SELECT coalesce(rolsuper OR rolbypassrls, false) FROM pg_roles WHERE rolname=current_user) AS manager_rls_bypass,
 to_regclass('public.direct_experience_requests_v120') IS NOT NULL AS installed;
