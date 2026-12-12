SELECT current_database() AS environment_database,current_user AS database_role,
 (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='public.verification_ble_authorizations'::regclass AND conname='verification_ble_authorizations_qr_sn_check') AS current_constraint,
 (SELECT count(*) FROM public.verification_ble_authorizations) AS authorization_rows,
 (SELECT count(*) FROM public.verification_ble_authorizations WHERE qr_sn !~ '^([A-Z]{2}[0-9A-F]{12}|NCM[0-9A-F]{11})$') AS incompatible_rows,
 (SELECT count(*) FROM public.verification_ble_authorizations WHERE device_id IS DISTINCT FROM qr_sn) AS differing_identity_rows,
 (SELECT md5(string_agg(p.oid::regprocedure::text||':'||md5(pg_get_functiondef(p.oid)),E'\n' ORDER BY p.oid::regprocedure::text)) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.prokind='f') AS original_function_fingerprint;
