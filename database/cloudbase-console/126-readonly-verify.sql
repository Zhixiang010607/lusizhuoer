SELECT current_database(),
  (SELECT count(*) FROM information_schema.columns WHERE table_schema='public'
    AND table_name='training_materials' AND is_nullable='NO'
    AND ((column_name IN ('teacher_visible','partner_visible','watermark_enabled') AND data_type='boolean')
       OR (column_name='settings_version' AND data_type='integer'))),
  count(*),count(*) FILTER (WHERE teacher_visible AND NOT partner_visible AND watermark_enabled AND settings_version=1),
  count(*) FILTER (WHERE material_status='PUBLISHED'),
  (SELECT relrowsecurity FROM pg_class WHERE oid='public.training_materials'::regclass),
  has_table_privilege('authenticated','public.training_materials','SELECT'),
  has_table_privilege('anon','public.training_materials','SELECT'),
  (SELECT count(*) FROM storage.buckets WHERE id IN ('training-materials','training-videos') AND public IS FALSE),
  (SELECT count(*) FROM pg_sequences WHERE schemaname='public')
FROM public.training_materials;
