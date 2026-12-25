SELECT (SELECT count(*) FROM pg_trigger t WHERE t.tgrelid='public.recharge_records'::regclass
   AND t.tgenabled IN ('O','A') AND t.tgname IN ('guard_recharge_items_v121','apply_recharge_items_v121',
   'refund_create_v117','refund_approve_v117','current_customer_recharge_v115')) AS order_triggers, (SELECT count(*) FROM pg_trigger t WHERE t.tgenabled IN ('O','A')
  AND t.tgfoid='public.guard_frozen_units_v117()'::regprocedure
  AND t.tgname IN ('paid_units_v117','reserved_units_v117','refund_create_v117','refund_approve_v117')) AS freeze_triggers,
 (SELECT convalidated FROM pg_constraint WHERE conname='recharge_group_shape_v121'
    AND conrelid='public.recharge_records'::regclass) AS valid_shape,
 (SELECT pg_get_constraintdef(oid) LIKE '%REFUND%' FROM pg_constraint WHERE conname='recharge_group_shape_v121'
    AND conrelid='public.recharge_records'::regclass) AS multi_refund,
 (SELECT count(*) FROM public.recharge_records WHERE recharge_type='REFUND' AND record_status='PENDING') AS pending_lines,
 (SELECT count(*) FROM public.recharge_records WHERE order_items IS NOT NULL) AS groups,
 (SELECT count(*) FROM public.recharge_records) AS ledger_rows,
 (SELECT md5(pg_get_functiondef('public.guard_frozen_units_v117()'::regprocedure))) AS freeze_definition,
 (SELECT count(*) FROM public.recharge_records c JOIN public.recharge_records r ON r.id=c.parent_recharge_id
   WHERE c.recharge_type<>r.recharge_type OR c.record_status<>r.record_status OR c.store_id<>r.store_id
   OR c.customer_id<>r.customer_id) AS inconsistent_lines,
 pg_get_functiondef('public.apply_recharge_items_v121()'::regprocedure) LIKE '%pos::text,NEW.recharge_type,%' AS child_type,
 pg_get_functiondef('public.guard_recharge_items_v121()'::regprocedure) LIKE '%NOT IN (''NEW'',''REFUND'')%' AS guard_type,
 (SELECT count(*) FROM public.recharge_records r WHERE r.order_items IS NOT NULL AND
   (r.order_units<>r.unit_count+COALESCE((SELECT sum(c.unit_count) FROM public.recharge_records c WHERE c.parent_recharge_id=r.id),0)
    OR jsonb_array_length(r.order_items)<>1+(SELECT count(*) FROM public.recharge_records c WHERE c.parent_recharge_id=r.id))) AS incomplete_groups;
