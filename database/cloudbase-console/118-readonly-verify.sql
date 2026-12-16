SELECT
 to_regprocedure('public.can_transfer_customer_v118(text,bigint,bigint,bigint)') IS NOT NULL AS scope_ready,
 (SELECT pg_get_constraintdef(oid) LIKE '%hq%' AND pg_get_constraintdef(oid) LIKE '%teacher%'
 FROM pg_constraint WHERE conrelid='public.customer_store_transfers'::regclass AND conname='customer_store_transfers_actor_role_check') AS audit_roles_ready,
 NOT (has_function_privilege('anon','public.can_transfer_customer_v118(text,bigint,bigint,bigint)','execute')
 OR has_function_privilege('authenticated','public.can_transfer_customer_v118(text,bigint,bigint,bigint)','execute')
 OR has_function_privilege('anon','public.transfer_customer_store_v115(text,text,bigint,bigint,bigint,bigint,text)','execute')
 OR has_function_privilege('authenticated','public.transfer_customer_store_v115(text,text,bigint,bigint,bigint,bigint,text)','execute')) AS client_execute_blocked,
 (SELECT count(*)=4 FROM pg_trigger WHERE tgfoid='public.guard_customer_order_store_v115()'::regprocedure AND NOT tgisinternal AND tgenabled='O') AS existing_order_guards_preserved;
