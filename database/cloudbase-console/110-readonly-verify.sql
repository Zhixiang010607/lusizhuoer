WITH rule AS (
 SELECT pg_get_expr(conbin,conrelid) AS expression,convalidated
 FROM pg_constraint WHERE conrelid='public.verification_ble_authorizations'::regclass AND conname='verification_ble_authorizations_qr_sn_check'
), prefixes AS (SELECT chr(a)||chr(b) AS prefix FROM generate_series(65,90)a CROSS JOIN generate_series(65,90)b)
SELECT current_database() AS environment_database,
 (SELECT count(*)=1 AND bool_and(convalidated) AND bool_and(strpos(expression,'[A-Z]{2}[0-9A-F]{12}')>0 AND strpos(expression,'NCM[0-9A-F]{11}')>0) FROM rule) AS identity_constraint_ready,
 (SELECT count(*) FROM prefixes WHERE prefix||'001122334455' ~ '^([A-Z]{2}[0-9A-F]{12}|NCM[0-9A-F]{11})$') AS supported_two_letter_prefixes,
 'NCM00112233445' ~ '^([A-Z]{2}[0-9A-F]{12}|NCM[0-9A-F]{11})$' AS legacy_ncm_ready,
 (SELECT count(*) FROM public.verification_ble_authorizations WHERE qr_sn !~ '^([A-Z]{2}[0-9A-F]{12}|NCM[0-9A-F]{11})$') AS incompatible_rows,
 (SELECT md5(string_agg(p.oid::regprocedure::text||':'||md5(pg_get_functiondef(p.oid)),E'\n' ORDER BY p.oid::regprocedure::text)) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.prokind='f') AS original_function_fingerprint;
