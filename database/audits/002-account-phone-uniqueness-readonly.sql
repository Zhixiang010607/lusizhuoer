-- Aggregate-only account audit. Includes archived accounts; no identity values.
WITH normalized AS (
 SELECT id,auth_uid,role_code,account_status,
 CASE WHEN regexp_replace(phone::text,'[^0-9]','','g') ~ '^861[3-9][0-9]{9}$'
 THEN right(regexp_replace(phone::text,'[^0-9]','','g'),11)
 ELSE regexp_replace(phone::text,'[^0-9]','','g') END AS phone
 FROM public.staff_accounts
), pending AS (
 SELECT 'teacher' family,request_id,after_profile->>'phone' AS phone FROM public.teacher_profile_changes WHERE state IN ('PREPARED','APPLYING')
 UNION ALL SELECT 'store',request_id,after_profile->>'contactPhone' FROM public.store_profile_changes WHERE state IN ('PREPARED','APPLYING')
 UNION ALL SELECT 'child_create',request_id,fields->>'phone' FROM public.store_subaccount_operations WHERE kind='CREATE' AND state IN ('PREPARED','APPLYING')
 UNION ALL SELECT 'child_edit',request_id,after_profile->>'phone' FROM public.store_subaccount_profile_changes WHERE kind='PROFILE' AND state IN ('PREPARED','APPLYING')
)
SELECT jsonb_build_object(
 'environment_database',current_database(),
 'invalid_staff_phones',(SELECT count(*) FROM normalized WHERE phone !~ '^1[3-9][0-9]{9}$'),
 'duplicate_normalized_phones',(SELECT count(*) FROM (SELECT phone FROM normalized GROUP BY phone HAVING count(*)>1) d),
 'duplicate_auth_uids',(SELECT count(*) FROM (SELECT auth_uid FROM normalized GROUP BY auth_uid HAVING count(*)>1) d),
 'overlapping_pending_phone_reservations',(SELECT count(*) FROM (SELECT phone FROM pending GROUP BY phone HAVING count(*)>1) d),
 'archived_accounts_still_counted',(SELECT count(*) FROM normalized WHERE account_status='ARCHIVED'),
 'global_phone_unique_index',(SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND tablename='staff_accounts' AND indexdef ILIKE 'CREATE UNIQUE INDEX%' AND indexdef ~ '\(phone\)'),
 'pending_guard_triggers',(SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgname IN ('teacher_phone_reserved_v111','store_teacher_phone_reserved_v111','subaccount_teacher_phone_reserved_v111','child_profile_staff_guard_v112','child_profile_contact_guard_v112','child_profile_store_guard_v112','child_profile_teacher_guard_v112','child_profile_operation_guard_v112'))
) AS audit;
