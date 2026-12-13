SELECT (SELECT count(*) FROM pg_trigger WHERE tgfoid='public.guard_customer_order_store_v115()'::regprocedure
 AND NOT tgisinternal AND tgenabled='O') AS order_guards,
 (SELECT relrowsecurity FROM pg_class WHERE oid='public.customer_store_transfers'::regclass) AS history_rls,
 has_function_privilege('authenticated','public.transfer_customer_store_v115(text,text,bigint,bigint,bigint,bigint,text)','execute')
 OR has_function_privilege('anon','public.transfer_customer_store_v115(text,text,bigint,bigint,bigint,bigint,text)','execute') AS client_execute,
 (SELECT count(*) FROM public.customer_store_transfers) AS transfer_count;
