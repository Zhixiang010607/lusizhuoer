SELECT (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public'
          AND table_name = 'training_materials' AND is_nullable = 'YES' AND column_default IS NULL
          AND ((column_name = 'cover_jpeg' AND udt_name = 'bytea')
            OR (column_name = 'cover_claimed_at' AND udt_name = 'timestamptz'))) = 2 AS columns_ready,
       EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.training_materials'::regclass
               AND conname = 'training_materials_cover_123_check' AND convalidated
               AND pg_get_constraintdef(oid) LIKE '%24576%') AS limit_ready,
       (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.training_materials'::regclass)
         AND NOT has_column_privilege('anon','public.training_materials','cover_jpeg','SELECT')
         AND NOT has_column_privilege('authenticated','public.training_materials','cover_jpeg','SELECT') AS private_only,
       (SELECT count(*) FROM public.training_materials) AS materials;
