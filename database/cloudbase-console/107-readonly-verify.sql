SELECT CASE WHEN to_regprocedure('public.finalize_experience_without_face_v107(character varying,bigint)') IS NOT NULL
 AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='verification_records' AND column_name='experience_no_face')
 AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='verification_ble_qualifications' AND column_name='experience_no_face') THEN 'READY' ELSE 'MISSING' END AS photo_free_experience;
SELECT has_function_privilege('service_role','public.finalize_experience_without_face_v107(character varying,bigint)','EXECUTE') AS service_execute,
 NOT has_function_privilege('anon','public.finalize_experience_without_face_v107(character varying,bigint)','EXECUTE') AS anon_denied,
 NOT has_function_privilege('authenticated','public.finalize_experience_without_face_v107(character varying,bigint)','EXECUTE') AS authenticated_denied;
SELECT product_code,product_name,product_status FROM public.products WHERE product_code='PRD049';
