-- 123. Small private JPEGs follow the material's RLS, status and physical deletion.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $$
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.training_materials'::regclass)
     OR has_table_privilege('anon','public.training_materials','SELECT')
     OR has_table_privilege('authenticated','public.training_materials','SELECT')
     OR to_regprocedure('public.finalize_training_material_deletion(bigint,text)') IS NULL
     OR (SELECT count(*) FROM storage.buckets
         WHERE id IN ('training-materials','training-videos') AND public IS FALSE) <> 2 THEN
    RAISE EXCEPTION 'Verify training migrations 086, 087 and 122 first';
  END IF;
END $$;
ALTER TABLE public.training_materials
  ADD COLUMN IF NOT EXISTS cover_jpeg bytea,
  ADD COLUMN IF NOT EXISTS cover_claimed_at timestamptz;
DO $$
BEGIN
  IF (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public'
      AND table_name = 'training_materials' AND is_nullable = 'YES' AND column_default IS NULL
      AND ((column_name = 'cover_jpeg' AND udt_name = 'bytea')
        OR (column_name = 'cover_claimed_at' AND udt_name = 'timestamptz'))) <> 2 THEN
    RAISE EXCEPTION 'Unexpected training cover columns';
  END IF;
END $$;
ALTER TABLE public.training_materials DROP CONSTRAINT IF EXISTS training_materials_cover_123_check;
ALTER TABLE public.training_materials ADD CONSTRAINT training_materials_cover_123_check
  CHECK (cover_jpeg IS NULL OR (
    octet_length(cover_jpeg) BETWEEN 32 AND 24576
    AND substring(cover_jpeg FROM 1 FOR 3) = decode('ffd8ff','hex')
    AND substring(cover_jpeg FROM octet_length(cover_jpeg)-1) = decode('ffd9','hex')
  ));
COMMIT;
