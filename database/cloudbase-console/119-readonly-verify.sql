SELECT
 (SELECT position('public.store_account_bindings_v102 binding' IN pg_get_functiondef(oid))>0
  FROM pg_proc WHERE oid='public.can_transfer_customer_v118(text,bigint,bigint,bigint)'::regprocedure) AS bound_subaccount_scope_ready,
 (SELECT position('public.can_transfer_customer_v118' IN pg_get_functiondef(oid))>0
  FROM pg_proc WHERE oid='public.transfer_customer_store_v115(text,text,bigint,bigint,bigint,bigint,text)'::regprocedure) AS existing_writer_uses_scope,
 NOT (has_function_privilege('anon','public.can_transfer_customer_v118(text,bigint,bigint,bigint)','execute')
 OR has_function_privilege('authenticated','public.can_transfer_customer_v118(text,bigint,bigint,bigint)','execute')
 OR has_function_privilege('anon','public.transfer_customer_store_v115(text,text,bigint,bigint,bigint,bigint,text)','execute')
 OR has_function_privilege('authenticated','public.transfer_customer_store_v115(text,text,bigint,bigint,bigint,bigint,text)','execute')) AS client_execute_blocked,
 (SELECT count(*)=4 FROM pg_trigger WHERE tgfoid='public.guard_customer_order_store_v115()'::regprocedure AND NOT tgisinternal AND tgenabled='O') AS existing_order_guards_preserved;
