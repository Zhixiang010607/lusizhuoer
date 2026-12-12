-- Read-only, one result set so both Console and CLI preserve every readiness check.
SELECT current_database() AS environment_database,current_user AS database_role,
 to_regclass('public.access_roles') IS NOT NULL AS optional_legacy_registry_present,
 to_regclass('public.distributor_store_assignments') IS NOT NULL AS already_installed,
 (SELECT count(*) FROM public.staff_accounts) AS staff_count,
 (SELECT count(*) FROM public.stores) AS store_count,
 (SELECT count(*) FROM public.staff_accounts WHERE role_code NOT IN('hq','store','teacher') AND NOT(role_code='operation' AND account_status='ARCHIVED')) AS unexpected_roles,
 (SELECT count(*) FROM public.staff_accounts WHERE role_code='operation' AND account_status='ARCHIVED') AS preserved_retired_accounts,
 NOT EXISTS(SELECT 1 FROM unnest(ARRAY['staff_accounts','stores','store_contacts','store_profile_changes','teacher_profile_changes','store_subaccount_operations','store_subaccount_profile_changes','credential_events']) required(name) WHERE to_regclass('public.'||name) IS NULL) AS prerequisite_tables_ready,
 (SELECT count(*)=1 FROM pg_constraint WHERE conrelid='public.staff_accounts'::regclass AND conname='staff_accounts_role_code_check') AS role_constraint_ready,
 (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='public.staff_accounts'::regclass AND conname='staff_accounts_role_code_check') AS current_role_constraint,
 (SELECT jsonb_agg(jsonb_build_object('name',trigger_name,'event',event_manipulation,'action',action_statement) ORDER BY trigger_name,event_manipulation) FROM information_schema.triggers WHERE event_object_schema='public' AND event_object_table='staff_accounts') AS current_staff_triggers,
 COALESCE((SELECT md5(prosrc)='145f79a28a1f0ab54918e1f07124f642' FROM pg_proc WHERE oid=to_regprocedure('public.finalize_experience_without_face_v107(character varying,bigint)')),false) AS protected_108_unchanged;
