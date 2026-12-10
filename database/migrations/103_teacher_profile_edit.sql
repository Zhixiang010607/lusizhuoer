-- HQ edits identity in place; no existing account or business row is changed here.
BEGIN;
CREATE TABLE public.teacher_profile_changes (
 request_id varchar(96) PRIMARY KEY CHECK(request_id ~ '^[A-Za-z0-9_-]{8,96}$'),
 teacher_id bigint NOT NULL REFERENCES public.teachers(id),
 account_id bigint NOT NULL REFERENCES public.staff_accounts(id),
 actor_id bigint NOT NULL REFERENCES public.staff_accounts(id),
 before_profile jsonb NOT NULL,after_profile jsonb NOT NULL,auth_before jsonb,
 state varchar(16) NOT NULL CHECK(state IN ('PREPARED','APPLYING','COMPLETED','FAILED')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),completed_at timestamptz
);
CREATE UNIQUE INDEX teacher_profile_one_pending_v111 ON public.teacher_profile_changes(teacher_id) WHERE state IN ('PREPARED','APPLYING');
CREATE UNIQUE INDEX teacher_profile_phone_reserved_v111 ON public.teacher_profile_changes((after_profile->>'phone')) WHERE state IN ('PREPARED','APPLYING');
ALTER TABLE public.teacher_profile_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.teacher_profile_changes FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.teacher_profile_changes TO service_role;
CREATE FUNCTION public.teacher_profile_snapshot_v111(p_teacher bigint) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object('teacherId',t.id::text,'teacherCode',t.teacher_code,'accountId',a.id::text,'authUid',a.auth_uid,
  'accountStatus',a.account_status,'teacherStatus',t.teacher_status,'teacherName',a.staff_name,'phone',a.phone::text)
 FROM public.teachers t JOIN public.staff_accounts a ON a.id=t.staff_account_id
 WHERE t.id=p_teacher AND a.role_code='teacher' AND t.teacher_name=a.staff_name;
$$;
CREATE FUNCTION public.change_teacher_profile_v111(p_uid text,p_teacher bigint,p_request text,p_phase text,
 p_revision text DEFAULT '',p_fields jsonb DEFAULT '{}'::jsonb,p_auth jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE actor bigint;snapshot jsonb;entry public.teacher_profile_changes%ROWTYPE;
BEGIN
 SELECT id INTO actor FROM public.staff_accounts WHERE auth_uid=p_uid AND role_code='hq' AND account_status='ACTIVE' FOR SHARE;
 IF actor IS NULL THEN RAISE EXCEPTION 'TEACHER_EDIT_HQ_ONLY'; END IF;
 IF p_request !~ '^[A-Za-z0-9_-]{8,96}$' THEN RAISE EXCEPTION 'TEACHER_EDIT_INVALID'; END IF;
 PERFORM 1 FROM public.staff_accounts WHERE id=(SELECT staff_account_id FROM public.teachers WHERE id=p_teacher) FOR UPDATE;
 PERFORM 1 FROM public.teachers WHERE id=p_teacher FOR UPDATE;
 snapshot:=public.teacher_profile_snapshot_v111(p_teacher);
 IF snapshot IS NULL THEN RAISE EXCEPTION 'TEACHER_EDIT_BINDING'; END IF;
 SELECT * INTO entry FROM public.teacher_profile_changes WHERE request_id=p_request FOR UPDATE;
 IF FOUND AND (entry.teacher_id<>p_teacher OR entry.actor_id<>actor) THEN RAISE EXCEPTION 'TEACHER_EDIT_REQUEST_CONFLICT'; END IF;
 IF p_phase='PREPARE' THEN
  IF jsonb_typeof(p_fields) IS DISTINCT FROM 'object' OR
   (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(p_fields) k) IS DISTINCT FROM ARRAY['phone','teacherName']::text[] OR
   jsonb_typeof(p_fields->'teacherName') IS DISTINCT FROM 'string' OR btrim(p_fields->>'teacherName')='' OR
   p_fields->>'teacherName'<>btrim(p_fields->>'teacherName') OR length(p_fields->>'teacherName')>64 OR
   jsonb_typeof(p_fields->'phone') IS DISTINCT FROM 'string' OR p_fields->>'phone' !~ '^1[3-9][0-9]{9}$' THEN RAISE EXCEPTION 'TEACHER_EDIT_INVALID'; END IF;
  IF entry.request_id IS NOT NULL THEN
   IF entry.after_profile-ARRAY['teacherId','teacherCode','accountId','authUid','accountStatus','teacherStatus']<>p_fields THEN RAISE EXCEPTION 'TEACHER_EDIT_REQUEST_CONFLICT'; END IF;
   RETURN to_jsonb(entry);
  END IF;
  IF md5(snapshot::text) IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'TEACHER_EDIT_STALE'; END IF;
  IF EXISTS(SELECT 1 FROM public.teacher_profile_changes WHERE teacher_id=p_teacher AND state IN ('PREPARED','APPLYING')) THEN RAISE EXCEPTION 'TEACHER_EDIT_PENDING'; END IF;
  IF EXISTS(SELECT 1 FROM public.staff_accounts WHERE phone=p_fields->>'phone' AND id<>(snapshot->>'accountId')::bigint) OR
   EXISTS(SELECT 1 FROM public.store_contacts WHERE contact_phone=p_fields->>'phone' AND contact_status='ACTIVE') THEN RAISE EXCEPTION 'TEACHER_EDIT_PHONE_TAKEN'; END IF;
  INSERT INTO public.teacher_profile_changes(request_id,teacher_id,account_id,actor_id,before_profile,after_profile,state)
   VALUES(p_request,p_teacher,(snapshot->>'accountId')::bigint,actor,snapshot,snapshot||p_fields,'PREPARED') RETURNING * INTO entry;
  RETURN to_jsonb(entry);
 END IF;
 IF entry.request_id IS NULL THEN RAISE EXCEPTION 'TEACHER_EDIT_NOT_FOUND'; END IF;
 IF entry.state IN ('COMPLETED','FAILED') THEN RETURN to_jsonb(entry); END IF;
 IF snapshot<>entry.before_profile THEN RAISE EXCEPTION 'TEACHER_EDIT_STALE'; END IF;
 IF p_phase='CLAIM' THEN
  IF entry.state<>'PREPARED' THEN RETURN to_jsonb(entry)||jsonb_build_object('claimed',false); END IF;
  IF p_auth->>'uid' IS DISTINCT FROM entry.before_profile->>'authUid' OR p_auth->>'phone' IS DISTINCT FROM entry.before_profile->>'phone' OR
   jsonb_typeof(p_auth->'name') IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'TEACHER_EDIT_BINDING'; END IF;
  UPDATE public.teacher_profile_changes SET state='APPLYING',auth_before=p_auth WHERE request_id=p_request RETURNING * INTO entry;
  RETURN to_jsonb(entry)||jsonb_build_object('claimed',true);
 ELSIF p_phase='FAIL' THEN
  IF entry.state<>'PREPARED' THEN RAISE EXCEPTION 'TEACHER_EDIT_PENDING'; END IF;
  UPDATE public.teacher_profile_changes SET state='FAILED',completed_at=clock_timestamp() WHERE request_id=p_request RETURNING * INTO entry;
  RETURN to_jsonb(entry);
 ELSIF p_phase='COMPLETE' THEN
  IF entry.before_profile->>'phone'<>entry.after_profile->>'phone' AND entry.state<>'APPLYING' THEN RAISE EXCEPTION 'TEACHER_EDIT_PENDING'; END IF;
  UPDATE public.teacher_profile_changes SET state='COMPLETED',completed_at=clock_timestamp() WHERE request_id=p_request;
  UPDATE public.staff_accounts SET staff_name=entry.after_profile->>'teacherName',phone=entry.after_profile->>'phone',updated_at=clock_timestamp() WHERE id=entry.account_id;
  UPDATE public.teachers SET teacher_name=entry.after_profile->>'teacherName',updated_at=clock_timestamp() WHERE id=p_teacher;
  IF public.teacher_profile_snapshot_v111(p_teacher) IS DISTINCT FROM entry.after_profile THEN RAISE EXCEPTION 'TEACHER_EDIT_BINDING'; END IF;
  SELECT * INTO entry FROM public.teacher_profile_changes WHERE request_id=p_request;RETURN to_jsonb(entry);
 END IF;
 RAISE EXCEPTION 'TEACHER_EDIT_INVALID';
END $$;
CREATE FUNCTION public.guard_pending_teacher_profile_v111() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE account bigint;reserved text;
BEGIN
 IF TG_TABLE_NAME='teachers' THEN
  IF TG_OP='UPDATE' AND ROW(NEW.teacher_name,NEW.staff_account_id,NEW.teacher_code,NEW.teacher_status) IS NOT DISTINCT FROM ROW(OLD.teacher_name,OLD.staff_account_id,OLD.teacher_code,OLD.teacher_status) THEN RETURN NEW; END IF;
  account:=OLD.staff_account_id;
 ELSIF TG_TABLE_NAME='staff_accounts' THEN
  IF TG_OP='UPDATE' AND ROW(NEW.staff_name,NEW.phone,NEW.auth_uid,NEW.role_code,NEW.account_status) IS NOT DISTINCT FROM ROW(OLD.staff_name,OLD.phone,OLD.auth_uid,OLD.role_code,OLD.account_status) THEN RETURN NEW; END IF;
  IF TG_OP<>'INSERT' THEN account:=OLD.id; END IF;
  IF TG_OP<>'DELETE' THEN reserved:=NEW.phone; END IF;
 ELSE
  IF TG_OP='UPDATE' AND NEW.contact_phone IS NOT DISTINCT FROM OLD.contact_phone THEN RETURN NEW; END IF;
  reserved:=NEW.contact_phone;
 END IF;
 IF EXISTS(SELECT 1 FROM public.teacher_profile_changes WHERE state IN ('PREPARED','APPLYING') AND (account_id=account OR after_profile->>'phone'=reserved)) THEN RAISE EXCEPTION 'TEACHER_EDIT_PENDING'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
CREATE TRIGGER teacher_profile_pending_v111 BEFORE UPDATE OR DELETE ON public.teachers FOR EACH ROW EXECUTE FUNCTION public.guard_pending_teacher_profile_v111();
CREATE TRIGGER teacher_account_pending_v111 BEFORE INSERT OR UPDATE OR DELETE ON public.staff_accounts FOR EACH ROW EXECUTE FUNCTION public.guard_pending_teacher_profile_v111();
CREATE TRIGGER teacher_contact_phone_pending_v111 BEFORE INSERT OR UPDATE ON public.store_contacts FOR EACH ROW EXECUTE FUNCTION public.guard_pending_teacher_profile_v111();
CREATE FUNCTION public.guard_profile_phone_reservation_v111() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE phone text;
BEGIN
 IF TG_TABLE_NAME='teacher_profile_changes' THEN phone:=NEW.after_profile->>'phone';
 ELSIF TG_TABLE_NAME='store_profile_changes' THEN phone:=NEW.after_profile->>'contactPhone';
 ELSIF NEW.kind='CREATE' THEN phone:=NEW.fields->>'phone'; END IF;
 IF phone IS NULL THEN RETURN NEW; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('store-phone:'||phone,0));
 IF EXISTS(SELECT 1 FROM public.teacher_profile_changes WHERE after_profile->>'phone'=phone AND state IN ('PREPARED','APPLYING')) THEN RAISE EXCEPTION 'TEACHER_EDIT_PHONE_TAKEN'; END IF;
 IF TG_TABLE_NAME='teacher_profile_changes' AND (
  EXISTS(SELECT 1 FROM public.store_profile_changes WHERE after_profile->>'contactPhone'=phone AND state IN ('PREPARED','APPLYING')) OR
  EXISTS(SELECT 1 FROM public.store_subaccount_operations WHERE kind='CREATE' AND fields->>'phone'=phone AND state IN ('PREPARED','APPLYING'))) THEN RAISE EXCEPTION 'TEACHER_EDIT_PHONE_TAKEN'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER teacher_phone_reserved_v111 BEFORE INSERT ON public.teacher_profile_changes FOR EACH ROW EXECUTE FUNCTION public.guard_profile_phone_reservation_v111();
CREATE TRIGGER store_teacher_phone_reserved_v111 BEFORE INSERT ON public.store_profile_changes FOR EACH ROW EXECUTE FUNCTION public.guard_profile_phone_reservation_v111();
CREATE TRIGGER subaccount_teacher_phone_reserved_v111 BEFORE INSERT ON public.store_subaccount_operations FOR EACH ROW EXECUTE FUNCTION public.guard_profile_phone_reservation_v111();
REVOKE ALL ON FUNCTION public.teacher_profile_snapshot_v111(bigint),public.change_teacher_profile_v111(text,bigint,text,text,text,jsonb,jsonb),public.guard_pending_teacher_profile_v111(),public.guard_profile_phone_reservation_v111() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.teacher_profile_snapshot_v111(bigint),public.change_teacher_profile_v111(text,bigint,text,text,text,jsonb,jsonb) TO service_role;
COMMIT;
