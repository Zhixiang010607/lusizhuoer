SELECT
 EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.store_profile_changes'::regclass
  AND tgname='brand_store_pending_v113' AND tgenabled='O'
  AND tgfoid='public.guard_store_profile_archive_v114()'::regprocedure) AS profile_guard,
 (SELECT count(*) FROM pg_trigger WHERE tgenabled='O' AND tgfoid='public.guard_store_during_brand_archive_v113()'::regprocedure
  AND tgname IN ('brand_store_activation_v113','brand_child_create_v113','brand_child_edit_v113')) AS protected_operations,
 (SELECT count(*) FROM public.staff_accounts a CROSS JOIN public.stores s
  WHERE a.role_code='hq' AND public.can_manage_store_subaccounts_v102(a.auth_uid,s.id)) AS hq_child_writes,
 has_function_privilege('authenticated','public.guard_store_profile_archive_v114()','EXECUTE') AS client_execute,
 (SELECT count(*) FROM public.stores) AS stores,
 (SELECT count(*) FROM public.store_subaccounts) AS children,
 (SELECT count(*) FROM public.staff_accounts WHERE account_status='ARCHIVED') AS archived;
