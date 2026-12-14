SELECT current_database() AS target_database,
 (SELECT count(*) FROM public.recharge_records WHERE record_status='PENDING' AND recharge_type='REFUND') AS pending_refunds,
 (SELECT count(*) FROM public.verification_ble_qualifications q
  WHERE q.verification_type='NORMAL' AND q.verification_id IS NULL
   AND (q.expires_at>clock_timestamp() OR EXISTS (SELECT FROM public.verification_ble_authorizations a
    WHERE a.qualification_id=q.id AND (a.authorization_status='DEVICE_WORKING' OR
    (a.authorization_status='ISSUED' AND a.expires_at>clock_timestamp()))))) AS in_flight,
 to_regprocedure('public.reserve_verification_ble_units(bigint)') IS NOT NULL AS reserve_ready,
 to_regprocedure('public.guard_customer_order_store_v115()') IS NOT NULL AS transfer_ready,
 to_regprocedure('public.guard_frozen_units_v117()') IS NOT NULL AS already_installed;
