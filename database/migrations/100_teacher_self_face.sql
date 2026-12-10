-- 100: teacher account creation without face; self enrollment and private HQ view.
-- No historical attendance, customer, balance, quota or device data is rewritten.
BEGIN;
ALTER TABLE public.teachers
  ADD COLUMN creation_request_id VARCHAR(96),
  ADD COLUMN created_by_account_id BIGINT REFERENCES public.staff_accounts(id);
CREATE UNIQUE INDEX teacher_creation_request_v100 ON public.teachers (creation_request_id)
  WHERE creation_request_id IS NOT NULL;
CREATE TABLE public.teacher_face_enrollment_receipts (
  id BIGSERIAL PRIMARY KEY,
  teacher_id BIGINT NOT NULL REFERENCES public.teachers(id),
  staff_account_id BIGINT NOT NULL REFERENCES public.staff_accounts(id),
  actor_account_id BIGINT NOT NULL REFERENCES public.staff_accounts(id),
  client_request_id VARCHAR(96) NOT NULL CHECK (client_request_id ~ '^[A-Za-z0-9_-]{8,96}$'),
  image_sha256 VARCHAR(64) NOT NULL CHECK (image_sha256 ~ '^[0-9a-f]{64}$'),
  enrollment_kind VARCHAR(7) NOT NULL CHECK (enrollment_kind IN ('INITIAL', 'REPLACE')),
  previous_face_person_id VARCHAR(96),
  previous_photo_reference TEXT,
  new_face_person_id VARCHAR(96) NOT NULL UNIQUE,
  new_photo_reference TEXT NOT NULL CHECK (new_photo_reference LIKE 'pg://%/attendance-teachers/%'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CLOCK_TIMESTAMP(),
  UNIQUE (teacher_id, client_request_id),
  CHECK ((enrollment_kind = 'INITIAL' AND previous_face_person_id IS NULL AND previous_photo_reference IS NULL)
    OR (enrollment_kind = 'REPLACE' AND previous_face_person_id IS NOT NULL AND previous_photo_reference IS NOT NULL
      AND previous_face_person_id <> new_face_person_id AND previous_photo_reference <> new_photo_reference))
);
CREATE FUNCTION public.guard_teacher_face_receipt_v100() RETURNS TRIGGER LANGUAGE plpgsql
  SET search_path = public, pg_temp AS $$ BEGIN
  RAISE EXCEPTION 'teacher face completion receipts are immutable' USING ERRCODE = '23514';
END $$;
CREATE TRIGGER teacher_face_receipt_immutable BEFORE UPDATE OR DELETE ON public.teacher_face_enrollment_receipts
  FOR EACH ROW EXECUTE FUNCTION public.guard_teacher_face_receipt_v100();
REVOKE ALL ON public.teacher_face_enrollment_receipts FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.teacher_face_enrollment_receipts_id_seq FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_teacher_face_receipt_v100() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.teacher_face_enrollment_receipts FROM service_role;
GRANT SELECT, INSERT ON public.teacher_face_enrollment_receipts TO service_role;
REVOKE ALL ON SEQUENCE public.teacher_face_enrollment_receipts_id_seq FROM service_role;
GRANT USAGE, SELECT ON SEQUENCE public.teacher_face_enrollment_receipts_id_seq TO service_role;
CREATE OR REPLACE FUNCTION public.enforce_teacher_attendance_insert_v78()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY INVOKER
SET search_path = public, pg_temp AS $$
DECLARE
  server_now TIMESTAMPTZ := CLOCK_TIMESTAMP();
  clock_in_at TIMESTAMPTZ;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'teacher attendance records are immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.attendance_date IS DISTINCT FROM (server_now AT TIME ZONE 'Asia/Shanghai')::date
     OR NEW.attendance_type NOT IN ('CLOCK_IN', 'CLOCK_OUT') THEN
    RAISE EXCEPTION 'attendance requires current Shanghai date and valid punch type' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.staff_accounts a JOIN public.teachers t
      ON t.staff_account_id = a.id AND t.id = NEW.teacher_id
      WHERE a.id = NEW.staff_account_id AND a.role_code = 'teacher'
        AND a.account_status = 'ACTIVE' AND t.teacher_status = 'ACTIVE') THEN
    RAISE EXCEPTION 'attendance is restricted to active teachers' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
      SELECT 1 FROM public.teacher_attendance_face_profiles
      WHERE teacher_id = NEW.teacher_id AND staff_account_id = NEW.staff_account_id) THEN
    RAISE EXCEPTION '请先录入人脸' USING ERRCODE = '23514';
  END IF;
  IF NEW.attendance_type = 'CLOCK_OUT' THEN
    SELECT checked_in_at INTO clock_in_at FROM public.teacher_attendance_records
      WHERE teacher_id = NEW.teacher_id AND staff_account_id = NEW.staff_account_id
        AND attendance_date = NEW.attendance_date AND attendance_type = 'CLOCK_IN';
    IF clock_in_at IS NULL OR server_now <= clock_in_at THEN
      RAISE EXCEPTION 'clock-out requires an earlier same-day clock-in' USING ERRCODE = '23514';
    END IF;
  END IF;
  NEW.checked_in_at := server_now;
  NEW.created_at := server_now;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.enforce_teacher_attendance_insert_v78() FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.teacher_face_enrollment_receipts IS
  '100: immutable synchronous enrollment/update receipts; teacher self or active HQ. Prior resources retained.';
COMMIT;
