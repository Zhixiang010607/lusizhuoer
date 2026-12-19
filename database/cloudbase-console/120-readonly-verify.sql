-- No writes or business requests. Run independently after SQL 120.
SELECT current_database() AS db,
  (SELECT count(*) FROM public.verification_records) AS records,
  (SELECT count(*) FROM public.teacher_experience_quota_usages) AS uses,
  (SELECT count(*) FROM public.device_signal_outbox) AS signals,
  (SELECT count(*) FROM public.direct_experience_requests_v120) AS requests,
  (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.assert_experience_verification_complete()'::regprocedure)
      ='290d6e5cb7606fa2a03dadbb84653403' AS scan_guard_unchanged,
  (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.finalize_experience_without_face_v107(varchar,bigint)'::regprocedure)
      ='145f79a28a1f0ab54918e1f07124f642' AS scan_finalizer_unchanged,
  (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.reserve_verification_ble_units(bigint)'::regprocedure)
      ='949f56a9208799d19191fd3d3089e4ff' AS reservation_unchanged,
  (SELECT count(*)=2 FROM pg_trigger WHERE tgrelid='public.verification_records'::regclass
     AND tgenabled='O' AND tgtype=5 AND tgdeferrable AND tginitdeferred AND tgqual IS NOT NULL
     AND ((tgname='trg_assert_experience_verification_complete'
           AND tgfoid='public.assert_experience_verification_complete()'::regprocedure
           AND pg_get_triggerdef(oid) LIKE '%IS DISTINCT FROM %dx:%')
       OR (tgname='trg_direct_experience_v120' AND tgfoid='public.assert_direct_experience_v120()'::regprocedure
           AND pg_get_triggerdef(oid) LIKE '%= %dx:%'))) AS guards_ready,
  (SELECT NOT prosecdef AND NOT has_function_privilege('anon',oid,'EXECUTE')
     AND NOT has_function_privilege('authenticated',oid,'EXECUTE')
     AND has_function_privilege('service_role',oid,'EXECUTE')
     FROM pg_proc WHERE oid='public.direct_experience_v120(bigint,bigint,bigint,text,boolean,text,bigint,integer,text)'::regprocedure) AS server_only,
  (SELECT relrowsecurity AND NOT has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE')
   FROM pg_class WHERE oid='public.direct_experience_requests_v120'::regclass) AS receipts_private,
  NOT EXISTS (SELECT FROM public.verification_records v
    LEFT JOIN public.direct_experience_requests_v120 r ON r.verification_id=v.id
    LEFT JOIN public.teacher_experience_quota_usages u ON u.verification_id=v.id
    WHERE left(v.idempotency_key,3)='dx:' AND
     (r.request_key IS DISTINCT FROM v.idempotency_key OR v.verification_type IS DISTINCT FROM 'EXPERIENCE'
      OR v.record_status IS DISTINCT FROM 'APPROVED' OR v.experience_no_face IS NOT TRUE
      OR u.unit_count IS DISTINCT FROM v.unit_count OR u.teacher_id IS DISTINCT FROM v.teacher_id
      OR u.product_id IS DISTINCT FROM v.product_id
      OR EXISTS (SELECT FROM public.device_signal_outbox WHERE verification_id=v.id)
      OR EXISTS (SELECT FROM public.verification_ble_authorizations WHERE verification_id=v.id))) AS consistent;
