SELECT
 to_regclass('public.store_subaccount_profile_changes') IS NOT NULL AS child_edit_table_ready,
 to_regprocedure('public.change_store_subaccount_profile_v112(text,bigint,bigint,text,text,text,text,jsonb,jsonb)') IS NOT NULL AS child_edit_function_ready,
 NOT has_table_privilege('authenticated','public.store_subaccount_profile_changes','SELECT,INSERT,UPDATE,DELETE') AS private_audit_ready,
 NOT has_function_privilege('authenticated','public.change_store_subaccount_profile_v112(text,bigint,bigint,text,text,text,text,jsonb,jsonb)','EXECUTE') AS function_scope_ready,
 (SELECT count(*)=5 FROM pg_trigger WHERE tgname IN ('child_profile_staff_guard_v112','child_profile_contact_guard_v112','child_profile_store_guard_v112','child_profile_teacher_guard_v112','child_profile_operation_guard_v112') AND NOT tgisinternal) AS reservation_guards_ready,
 (SELECT pg_get_constraintdef(oid) LIKE '%STORE_SUBACCOUNT_PASSWORD_RESET%' FROM pg_constraint WHERE conrelid='public.credential_events'::regclass AND conname='credential_events_event_type_check') AS password_audit_ready;
