SELECT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'training-videos' AND name = id AND public IS FALSE
                 AND file_size_limit = 524288000 AND allowed_mime_types = ARRAY['video/mp4','video/quicktime']::text[]) AS private_video_ready,
       EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'training-materials' AND public IS FALSE
                 AND file_size_limit = 104857600 AND allowed_mime_types = ARRAY['application/pdf']::text[]) AS pdf_unchanged,
       EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.training_materials'::regclass
                 AND conname = 'training_materials_file_bytes_check' AND convalidated
                 AND pg_get_constraintdef(oid) LIKE '%524288000%' AND pg_get_constraintdef(oid) LIKE '%104857600%') AS limits_ready,
       (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.training_materials'::regclass) AS rls_enabled,
       to_regprocedure('public.finalize_training_material_deletion(bigint,text)') IS NOT NULL AS deletion_ready,
       (SELECT count(*) FROM public.training_materials) AS materials;
