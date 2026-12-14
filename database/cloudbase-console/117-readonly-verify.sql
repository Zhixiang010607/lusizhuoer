SELECT (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgenabled='O'
 AND tgname IN ('refund_create_v117','refund_approve_v117','paid_units_v117','reserved_units_v117')
 AND tgfoid='public.guard_frozen_units_v117()'::regprocedure) AS enabled_guards,
 to_regclass('public.pending_refunds_v117') IS NOT NULL AS hold_index,
 (SELECT count(*) FROM (SELECT customer_id,product_id,sum(unit_count) units FROM public.recharge_records
   WHERE recharge_type='REFUND' AND record_status='PENDING' GROUP BY customer_id,product_id) h
   LEFT JOIN public.customer_product_balances b USING(customer_id,product_id)
   WHERE h.units>COALESCE(b.remaining_count,0)) AS invalid_holds;
