SELECT to_regclass('public.teacher_profile_changes') IS NOT NULL AS table_ready,
 to_regprocedure('public.teacher_profile_snapshot_v111(bigint)') IS NOT NULL AS snapshot_ready,
 to_regprocedure('public.change_teacher_profile_v111(text,bigint,text,text,text,jsonb,jsonb)') IS NOT NULL AS change_ready,
 NOT has_table_privilege('authenticated','public.teacher_profile_changes','SELECT,INSERT,UPDATE,DELETE') AS table_private,
 NOT has_function_privilege('authenticated','public.change_teacher_profile_v111(text,bigint,text,text,text,jsonb,jsonb)','EXECUTE') AS direct_client_denied,
 (SELECT count(*) FROM public.teacher_profile_changes) AS profile_change_count;
