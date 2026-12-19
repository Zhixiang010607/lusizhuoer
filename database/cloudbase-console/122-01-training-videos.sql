-- 122. Private training videos, independent of the 100 MiB PDF bucket.
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types, created_at, updated_at)
VALUES ('training-videos', 'training-videos', FALSE, 524288000,
        ARRAY['video/mp4','video/quicktime']::text[], NOW(), NOW())
ON CONFLICT (id) DO NOTHING;

DO $training$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM storage.buckets
     WHERE id = 'training-videos' AND name = id AND public IS FALSE
       AND file_size_limit = 524288000
       AND allowed_mime_types = ARRAY['video/mp4','video/quicktime']::text[]
  ) OR to_regprocedure('public.finalize_training_material_deletion(bigint,text)') IS NULL THEN
    RAISE EXCEPTION 'Check the private training-videos bucket and migration 087 before continuing';
  END IF;
END
$training$;

ALTER TABLE public.training_materials DROP CONSTRAINT IF EXISTS training_materials_file_bytes_check;
ALTER TABLE public.training_materials ADD CONSTRAINT training_materials_file_bytes_check CHECK (
  CASE WHEN file_reference LIKE 'pg://training-videos/%'
    THEN file_bytes BETWEEN 16 AND 524288000
      AND file_reference ~ '^pg://training-videos/training-videos/[1-9][0-9]*/[A-Za-z0-9_-]{16,64}[.](mp4|mov)$'
    ELSE file_bytes BETWEEN 8 AND 104857600
  END
);
COMMENT ON TABLE public.training_materials IS 'Private PDF and video learning. HQ publishes. Active teachers read published items.';
COMMIT;
