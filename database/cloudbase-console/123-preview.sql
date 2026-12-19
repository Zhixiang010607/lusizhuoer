SELECT current_database() AS database_name,
       (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.training_materials'::regclass) AS rls_enabled,
       NOT has_table_privilege('anon','public.training_materials','SELECT')
         AND NOT has_table_privilege('authenticated','public.training_materials','SELECT') AS private_only,
       to_regprocedure('public.finalize_training_material_deletion(bigint,text)') IS NOT NULL AS deletion_ready,
       (SELECT count(*) FROM storage.buckets WHERE id IN ('training-materials','training-videos') AND public IS FALSE) AS private_buckets,
       (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='training_materials'
         AND column_name IN ('cover_jpeg','cover_claimed_at')) AS cover_columns,
       (SELECT count(*) FROM public.training_materials) AS materials;
