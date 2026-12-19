SELECT current_database() db,
 (SELECT count(*) FROM pg_attribute WHERE attrelid='public.recharge_records'::regclass AND attname IN ('parent_recharge_id','order_items','order_units','order_summary') AND NOT attisdropped) installed_columns,
 (SELECT count(*) FROM pg_trigger WHERE tgrelid='public.recharge_records'::regclass AND tgenabled='O' AND tgname IN ('enqueue_recharge_review_sms','trg_recharge_refresh_customer_balance','trg_058_recharge_integrity','current_customer_recharge_v115','refund_approve_v117','guard_recharge_items_v121','apply_recharge_items_v121')) prerequisites,
 (SELECT count(*) FROM public.hq_review_sms_outbox WHERE status IN ('PENDING','CLAIMED','SENDING')) open_jobs,
 (SELECT enabled FROM public.hq_review_sms_delivery_state WHERE singleton) enabled,
 (SELECT count(*) FROM public.hq_review_sms_preferences) preferences,
 (SELECT count(*) FROM public.recharge_records) ledger,
 (SELECT count(*) FROM public.verification_records) verifications,
 (SELECT count(*) FROM public.recharge_product_gifts) gifts,
 (SELECT count(*) FROM public.customer_product_balances) balances,
 (SELECT sum(remaining_count) FROM public.customer_product_balances) units,
 (SELECT count(*) FROM public.hq_review_sms_outbox) sms,
 (SELECT count(*) FROM public.products WHERE product_status='ACTIVE') active_products,
 (SELECT count(*) FROM public.recharge_records WHERE order_items IS NOT NULL OR parent_recharge_id IS NOT NULL) grouped,
 has_function_privilege('service_role','public.claim_review_event_v121(text,bigint,text)','EXECUTE')
 AND NOT has_function_privilege('authenticated','public.claim_review_event_v121(text,bigint,text)','EXECUTE')
 AND NOT has_function_privilege('anon','public.claim_review_event_v121(text,bigint,text)','EXECUTE') AS event_ready;
