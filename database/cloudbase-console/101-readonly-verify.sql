SELECT to_regclass('public.store_profile_changes') IS NOT NULL AS receipt_table,
  to_regprocedure('public.store_profile_snapshot_v110(bigint)') IS NOT NULL AS snapshot_function,
  to_regprocedure('public.change_store_profile_v110(text,bigint,text,text,text,jsonb,jsonb)') IS NOT NULL AS edit_function,
  (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgname IN ('store_profile_pending_guard_v110','store_account_pending_guard_v110','store_contact_pending_guard_v110'))=3 AS guards,
  NOT has_table_privilege('authenticated','public.store_profile_changes','SELECT,INSERT,UPDATE,DELETE') AS client_table_private,
  NOT has_function_privilege('authenticated','public.change_store_profile_v110(text,bigint,text,text,text,jsonb,jsonb)','EXECUTE') AS client_execute_denied,
  (SELECT count(*) FROM public.store_profile_changes) AS request_count;
