SELECT current_database() AS database_name,
       to_regprocedure('public.finalize_training_material_deletion(bigint,text)') IS NOT NULL AS deletion_ready,
       (SELECT count(*) FROM public.training_materials) AS materials,
       (SELECT count(*) FROM public.training_materials WHERE file_reference LIKE 'pg://training-videos/%') AS videos,
       (SELECT count(*) FROM storage.objects WHERE bucket_id = 'training-videos') AS video_objects,
       (SELECT count(*) FROM storage.buckets WHERE id = 'training-videos') AS existing_video_bucket,
       (SELECT count(*) FROM storage.buckets WHERE id = 'training-materials' AND public IS FALSE
         AND file_size_limit = 104857600 AND allowed_mime_types = ARRAY['application/pdf']::text[]) AS private_pdf_bucket;
