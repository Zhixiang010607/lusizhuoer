-- Schema-only reproduction of the live staff-code requirement, without account data.
ALTER TABLE public.staff_accounts ADD COLUMN staff_code varchar(32);
UPDATE public.staff_accounts SET staff_code='QA'||id;
ALTER TABLE public.staff_accounts ALTER COLUMN staff_code SET NOT NULL;
ALTER TABLE public.staff_accounts ADD UNIQUE(staff_code);
CREATE SEQUENCE public.hq_account_code_seq;
CREATE SEQUENCE public.operation_account_code_seq;
CREATE SEQUENCE public.teacher_account_code_seq;
CREATE SEQUENCE public.store_account_code_seq;
CREATE FUNCTION public.assign_staff_code() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND NEW.role_code IS DISTINCT FROM OLD.role_code THEN RAISE EXCEPTION 'account role cannot be changed'; END IF;
 IF NEW.staff_code IS NULL OR btrim(NEW.staff_code)='' THEN
  NEW.staff_code=CASE NEW.role_code
   WHEN 'hq' THEN 'HQ'||lpad(nextval('public.hq_account_code_seq')::text,3,'0')
   WHEN 'operation' THEN 'OP'||lpad(nextval('public.operation_account_code_seq')::text,3,'0')
   WHEN 'teacher' THEN 'TCH'||lpad(nextval('public.teacher_account_code_seq')::text,3,'0')
   WHEN 'store' THEN 'STA'||lpad(nextval('public.store_account_code_seq')::text,3,'0') END;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER trg_assign_staff_code BEFORE INSERT OR UPDATE ON public.staff_accounts FOR EACH ROW EXECUTE FUNCTION public.assign_staff_code();
