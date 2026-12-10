-- 100 part 2: run only after part 1 succeeds. No historical rows are updated.
BEGIN;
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
COMMIT;
