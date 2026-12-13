SELECT
 (SELECT count(*) FROM pg_trigger WHERE tgenabled='O' AND NOT tgisinternal AND tgname IN
  ('archive_store_children_v111','brand_store_activation_v113','brand_store_pending_v113',
   'brand_child_create_v113','brand_child_edit_v113','archive_brand_stores_v113','brand_child_pending_v113')) AS enabled_guards,
 (SELECT count(*) FROM public.distributor_store_assignments x JOIN public.staff_accounts a ON a.id=x.distributor_id
  JOIN public.stores s ON s.id=x.store_id WHERE a.account_status='ARCHIVED' AND s.store_status<>'ARCHIVED') AS active_under_archived_brand,
 (SELECT count(*) FROM public.stores s JOIN public.staff_accounts a ON a.id=s.store_account_id
  WHERE s.store_status='ARCHIVED' AND a.account_status<>'ARCHIVED') AS active_store_owners,
 (SELECT count(*) FROM public.stores s JOIN public.store_subaccounts b ON b.store_id=s.id
  JOIN public.staff_accounts a ON a.id=b.staff_account_id WHERE s.store_status='ARCHIVED' AND a.account_status<>'ARCHIVED') AS active_store_children,
 EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.distributor_operations'::regclass
  AND tgname='brand_child_pending_v113' AND tgenabled='O') AS pending_guard,
 (SELECT count(*) FROM public.staff_accounts a CROSS JOIN public.stores s
  WHERE a.role_code='hq' AND public.can_manage_store_subaccounts_v102(a.auth_uid,s.id)) AS hq_writable,
 (SELECT count(*) FROM public.staff_accounts a CROSS JOIN public.stores s
  WHERE a.role_code='distributor' AND public.can_manage_store_subaccounts_v102(a.auth_uid,s.id)
    IS DISTINCT FROM (s.store_status='ACTIVE' AND public.distributor_can_read_store_v109(a.auth_uid,s.id))) AS scope_mismatches,
 (SELECT count(*) FROM public.store_subaccounts b JOIN public.staff_accounts a ON a.id=b.staff_account_id
  WHERE public.can_manage_store_subaccounts_v102(a.auth_uid,b.store_id)) AS child_managers,
 (SELECT count(*) FROM public.store_subaccounts) AS child_accounts,
 has_function_privilege('authenticated','public.can_manage_store_subaccounts_v102(text,bigint)','EXECUTE') AS client_execute;
