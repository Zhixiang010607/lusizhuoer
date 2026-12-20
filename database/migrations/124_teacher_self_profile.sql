-- Staff service only. No account, order, quota or credential data migration.
BEGIN;
DO $guard$
DECLARE writer regprocedure := 'public.change_teacher_profile_v111(text,bigint,text,text,text,jsonb,jsonb)'::regprocedure;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=writer AND prosecdef
      AND md5(prosrc) IN ('bd25a7b54b67d56ad7401d2720c96c15','f7dc6499918d715b114cadbe0aacb4c2'))
    OR has_function_privilege('anon',writer,'EXECUTE')
    OR has_function_privilege('authenticated',writer,'EXECUTE')
    OR NOT has_function_privilege('service_role',writer,'EXECUTE')
    OR EXISTS(SELECT 1 FROM public.teacher_profile_changes WHERE state IN ('PREPARED','APPLYING'))
    OR NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.teacher_profile_changes'::regclass
                   AND tgname='teacher_phone_reserved_v111' AND tgenabled='O') THEN
  RAISE EXCEPTION 'Verify teacher profile writer, grants and pending operations before SQL 124';
 END IF;
END $guard$;
CREATE OR REPLACE FUNCTION public.change_teacher_profile_v111(p_uid text,p_teacher bigint,p_request text,p_phase text,
 p_revision text DEFAULT '',p_fields jsonb DEFAULT '{}'::jsonb,p_auth jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE actor bigint; self_edit boolean;snapshot jsonb;entry public.teacher_profile_changes%ROWTYPE;
BEGIN
 SELECT id INTO actor FROM public.staff_accounts WHERE auth_uid=p_uid AND role_code='hq' AND account_status='ACTIVE' FOR SHARE;
 -- Self edits lock the account for update immediately. Two submissions must
 -- not both hold SHARE on their own row and then try to upgrade the lock.
 self_edit:=actor IS NULL;
 IF self_edit THEN
  SELECT a.id INTO actor FROM public.staff_accounts a JOIN public.teachers t ON t.staff_account_id=a.id
   WHERE a.auth_uid=p_uid AND a.role_code='teacher' AND a.account_status='ACTIVE'
    AND t.id=p_teacher AND t.teacher_status='ACTIVE' FOR UPDATE OF a;
  IF actor IS NULL THEN RAISE EXCEPTION 'TEACHER_EDIT_SELF_ONLY'; END IF;
 END IF;
 IF p_request !~ '^[A-Za-z0-9_-]{8,96}$' THEN RAISE EXCEPTION 'TEACHER_EDIT_INVALID'; END IF;
 PERFORM 1 FROM public.staff_accounts WHERE id=(SELECT staff_account_id FROM public.teachers WHERE id=p_teacher) FOR UPDATE;
 PERFORM 1 FROM public.teachers WHERE id=p_teacher FOR UPDATE;
 snapshot:=public.teacher_profile_snapshot_v111(p_teacher);
 IF snapshot IS NULL THEN RAISE EXCEPTION 'TEACHER_EDIT_BINDING'; END IF;
 -- Recheck the binding after both row locks, including for CLAIM and recovery.
 IF self_edit AND ((snapshot->>'accountId')::bigint IS DISTINCT FROM actor
      OR snapshot->>'authUid' IS DISTINCT FROM p_uid
      OR snapshot->>'accountStatus' IS DISTINCT FROM 'ACTIVE'
      OR snapshot->>'teacherStatus' IS DISTINCT FROM 'ACTIVE') THEN
  RAISE EXCEPTION 'TEACHER_EDIT_INACTIVE';
 END IF;
 SELECT * INTO entry FROM public.teacher_profile_changes WHERE request_id=p_request FOR UPDATE;
 IF FOUND AND (entry.teacher_id<>p_teacher OR entry.actor_id<>actor) THEN RAISE EXCEPTION 'TEACHER_EDIT_REQUEST_CONFLICT'; END IF;
 -- Consume the version read by the password form before the external call.
 -- Only the timestamp changes here. No password or verifier enters PostgreSQL.
 IF self_edit AND p_phase='CLAIM_PASSWORD' THEN
  IF EXISTS(SELECT 1 FROM public.teacher_profile_changes WHERE teacher_id=p_teacher AND state IN ('PREPARED','APPLYING')) THEN
   RAISE EXCEPTION 'TEACHER_EDIT_PENDING';
  END IF;
  UPDATE public.staff_accounts a SET updated_at=clock_timestamp()
   WHERE a.id=actor AND md5(snapshot::text||a.xmin::text)=p_revision;
  IF NOT FOUND THEN RAISE EXCEPTION 'TEACHER_EDIT_STALE'; END IF;
  RETURN jsonb_build_object('claimed',true);
 END IF;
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
  -- Serialize with store, brand and staff reservations before checking availability.
  PERFORM pg_advisory_xact_lock(hashtextextended('store-phone:'||(p_fields->>'phone'),0));
  IF EXISTS(SELECT 1 FROM public.staff_accounts WHERE phone IN (p_fields->>'phone','+86'||(p_fields->>'phone')) AND id<>(snapshot->>'accountId')::bigint) OR
   EXISTS(SELECT 1 FROM public.store_contacts WHERE contact_phone IN (p_fields->>'phone','+86'||(p_fields->>'phone')) AND contact_status='ACTIVE') THEN RAISE EXCEPTION 'TEACHER_EDIT_PHONE_TAKEN'; END IF;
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
REVOKE ALL ON FUNCTION public.change_teacher_profile_v111(text,bigint,text,text,text,jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.change_teacher_profile_v111(text,bigint,text,text,text,jsonb,jsonb) TO service_role;
COMMIT;
