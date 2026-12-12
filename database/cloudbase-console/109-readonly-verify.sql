-- Independent read-only verification after the gated migration; no real identifiers.
SELECT current_database() AS environment_database,
 to_regclass('public.distributor_store_assignments') IS NOT NULL AS assignments_ready,
 to_regclass('public.distributor_profiles') IS NOT NULL AS profiles_ready,
 to_regclass('public.distributor_operations') IS NOT NULL AS requests_ready,
 to_regclass('public.distributor_scope_history_v109') IS NOT NULL AS scope_history_index_ready,
 to_regprocedure('public.distributor_can_read_store_v109(text,bigint)') IS NOT NULL AS scope_ready,
 to_regprocedure('public.distributor_operation_v109(text,text,text,text,bigint,text,jsonb,jsonb)') IS NOT NULL AS management_ready,
 to_regprocedure('public.distributor_log_photo_read_v109(text,bigint,smallint)') IS NOT NULL AS evidence_audit_ready,
 (SELECT count(*) FROM (SELECT store_id FROM public.distributor_store_assignments GROUP BY store_id HAVING count(*)>1) duplicate) AS duplicate_store_owners,
 (SELECT count(*) FROM public.distributor_store_assignments d LEFT JOIN public.staff_accounts a ON a.id=d.distributor_id WHERE a.id IS NULL OR a.role_code<>'distributor') AS invalid_distributor_owners,
 (SELECT count(*) FROM information_schema.role_table_grants WHERE table_schema='public' AND table_name IN('distributor_store_assignments','distributor_profiles','distributor_operations') AND grantee IN('anon','authenticated','PUBLIC')) AS exposed_client_table_grants,
 (SELECT count(*) FROM information_schema.routine_privileges WHERE routine_schema='public' AND routine_name IN('distributor_can_read_store_v109','distributor_snapshot_v109','distributor_operation_v109','distributor_log_photo_read_v109') AND grantee IN('anon','authenticated','PUBLIC')) AS exposed_client_function_grants,
 COALESCE((SELECT md5(prosrc)='145f79a28a1f0ab54918e1f07124f642' FROM pg_proc WHERE oid=to_regprocedure('public.finalize_experience_without_face_v107(character varying,bigint)')),false) AS protected_108_unchanged;
