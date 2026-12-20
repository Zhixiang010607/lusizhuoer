SELECT current_database() AS database_name,
       md5(p.prosrc)='f7dc6499918d715b114cadbe0aacb4c2' AS writer_updated,
       p.prosecdef AS definer,
       has_function_privilege('service_role',p.oid,'EXECUTE') AND NOT has_function_privilege('authenticated',p.oid,'EXECUTE')
         AND NOT has_function_privilege('anon',p.oid,'EXECUTE') AS server_only,
       (SELECT count(*) FROM public.teacher_profile_changes WHERE state IN ('PREPARED','APPLYING')) AS pending,
       (SELECT count(*) FROM public.teachers t JOIN public.staff_accounts a ON a.id=t.staff_account_id
          WHERE a.role_code='teacher' AND a.account_status='ACTIVE' AND t.teacher_status='ACTIVE') AS active_teachers,
       (SELECT count(*) FROM pg_trigger WHERE tgrelid='public.teacher_profile_changes'::regclass AND NOT tgisinternal AND tgenabled='O') AS reservations
FROM pg_proc p WHERE p.oid='public.change_teacher_profile_v111(text,bigint,text,text,text,jsonb,jsonb)'::regprocedure;
