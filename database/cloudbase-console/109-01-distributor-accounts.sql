-- Fourth business role; read-only assigned-store scope. No verification writer is changed.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
ALTER TABLE public.staff_accounts DROP CONSTRAINT staff_accounts_role_code_check;
ALTER TABLE public.staff_accounts ADD CONSTRAINT staff_accounts_role_code_check CHECK(role_code IN ('hq','store','teacher','distributor') OR role_code='operation' AND account_status='ARCHIVED');
-- Optional legacy registry: current production uses staff_accounts directly.
DO $legacy_roles$
BEGIN
 IF to_regclass('public.access_roles') IS NOT NULL THEN
  EXECUTE 'INSERT INTO public.access_roles(role_code) VALUES(''distributor'') ON CONFLICT DO NOTHING';
 END IF;
END $legacy_roles$;
CREATE SEQUENCE public.distributor_account_code_seq;
REVOKE ALL ON SEQUENCE public.distributor_account_code_seq FROM PUBLIC,anon,authenticated;
CREATE TABLE public.distributor_store_assignments (
 distributor_id bigint NOT NULL REFERENCES public.staff_accounts(id),
 store_id bigint NOT NULL REFERENCES public.stores(id),
 assigned_by bigint NOT NULL REFERENCES public.staff_accounts(id),
 assigned_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(distributor_id,store_id),
 UNIQUE(store_id)
);
CREATE INDEX distributor_stores_by_store_v109 ON public.distributor_store_assignments(store_id,distributor_id);
CREATE TABLE public.distributor_profiles (
 staff_account_id bigint PRIMARY KEY REFERENCES public.staff_accounts(id),
 contact_name varchar(64) NOT NULL CHECK(btrim(contact_name)<>''),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE public.distributor_operations (
 request_id varchar(96) PRIMARY KEY CHECK(request_id ~ '^[A-Za-z0-9_-]{8,96}$'),
 actor_id bigint NOT NULL REFERENCES public.staff_accounts(id),
 kind varchar(12) NOT NULL CHECK(kind IN ('CREATE','PROFILE','PASSWORD','STATUS','ASSIGN')),
 fields jsonb NOT NULL,
 target_uid text NOT NULL,
 target_staff_id bigint REFERENCES public.staff_accounts(id),
 before_profile jsonb,auth_before jsonb,
 state varchar(12) NOT NULL CHECK(state IN ('PREPARED','APPLYING','COMPLETED','FAILED')),
 completed_txid bigint,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),completed_at timestamptz
);
CREATE INDEX distributor_scope_history_v109 ON public.distributor_operations(target_staff_id) WHERE kind='ASSIGN' AND state='COMPLETED';
CREATE UNIQUE INDEX distributor_pending_target_v109 ON public.distributor_operations(target_staff_id) WHERE state IN ('PREPARED','APPLYING');
CREATE UNIQUE INDEX distributor_pending_phone_v109 ON public.distributor_operations((fields->>'phone')) WHERE kind IN ('CREATE','PROFILE') AND state IN ('PREPARED','APPLYING');
ALTER TABLE public.distributor_store_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.distributor_operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.distributor_profiles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.distributor_store_assignments,public.distributor_operations,public.distributor_profiles FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.distributor_store_assignments,public.distributor_operations,public.distributor_profiles TO service_role;

CREATE FUNCTION public.distributor_can_read_store_v109(p_uid text,p_store bigint) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.staff_accounts a JOIN public.distributor_store_assignments s ON s.distributor_id=a.id
 WHERE a.auth_uid=p_uid AND a.role_code='distributor' AND a.account_status='ACTIVE' AND s.store_id=p_store
 AND NOT EXISTS(SELECT 1 FROM public.distributor_operations o WHERE o.target_staff_id=a.id AND o.kind='STATUS'
  AND o.fields->>'status'='ARCHIVED' AND o.state IN ('PREPARED','APPLYING')));
$$;
CREATE FUNCTION public.distributor_snapshot_v109(p_staff bigint) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object('staffId',a.id::text,'authUid',a.auth_uid,'name',a.staff_name,'phone',a.phone::text,
 'contactName',p.contact_name,'status',a.account_status,'passwordChangedAt',a.password_changed_at,'storeIds',COALESCE((SELECT jsonb_agg(s.store_id::text ORDER BY s.store_id)
 FROM public.distributor_store_assignments s WHERE s.distributor_id=a.id),'[]'::jsonb))
 FROM public.staff_accounts a JOIN public.distributor_profiles p ON p.staff_account_id=a.id WHERE a.id=p_staff AND a.role_code='distributor';
$$;
CREATE FUNCTION public.distributor_operation_v109(p_uid text,p_request text,p_phase text,p_kind text DEFAULT '',
 p_staff bigint DEFAULT NULL,p_revision text DEFAULT '',p_fields jsonb DEFAULT '{}'::jsonb,p_auth jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE actor bigint; entry public.distributor_operations%ROWTYPE; snapshot jsonb; target bigint; number text;
BEGIN
 SELECT id INTO actor FROM public.staff_accounts WHERE auth_uid=p_uid AND role_code='hq' AND account_status='ACTIVE' FOR SHARE;
 IF actor IS NULL THEN RAISE EXCEPTION 'DISTRIBUTOR_HQ_ONLY'; END IF;
 IF p_request !~ '^[A-Za-z0-9_-]{8,96}$' THEN RAISE EXCEPTION 'DISTRIBUTOR_INVALID'; END IF;
 -- Management is low volume. One lock serializes target/phone/assignment changes consistently.
 PERFORM pg_advisory_xact_lock(hashtextextended('distributor-admin-v109',0));
 SELECT * INTO entry FROM public.distributor_operations WHERE request_id=p_request FOR UPDATE;
 IF FOUND AND entry.actor_id<>actor THEN RAISE EXCEPTION 'DISTRIBUTOR_REQUEST_CONFLICT'; END IF;
 IF p_phase='PREPARE' THEN
  IF entry.request_id IS NOT NULL THEN
   IF entry.kind<>p_kind OR entry.target_staff_id IS DISTINCT FROM p_staff AND entry.kind<>'CREATE' OR entry.fields<>p_fields THEN RAISE EXCEPTION 'DISTRIBUTOR_REQUEST_CONFLICT'; END IF;
   RETURN to_jsonb(entry);
  END IF;
  IF jsonb_typeof(p_fields) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'DISTRIBUTOR_INVALID'; END IF;
  IF p_kind<>'CREATE' THEN
   PERFORM 1 FROM public.staff_accounts WHERE id=p_staff FOR UPDATE;
   snapshot:=public.distributor_snapshot_v109(p_staff);
   IF snapshot IS NULL THEN RAISE EXCEPTION 'DISTRIBUTOR_NOT_FOUND'; END IF;
   IF md5(snapshot::text) IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'DISTRIBUTOR_STALE'; END IF;
   IF EXISTS(SELECT 1 FROM public.distributor_operations WHERE target_staff_id=p_staff AND state IN ('PREPARED','APPLYING')) THEN RAISE EXCEPTION 'DISTRIBUTOR_PENDING'; END IF;
  END IF;
  IF p_kind IN ('CREATE','PROFILE') THEN
   IF (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(p_fields) k) IS DISTINCT FROM
    (CASE WHEN p_kind='CREATE' THEN ARRAY['contactName','name','phone','uid'] ELSE ARRAY['contactName','name','phone'] END) OR
    jsonb_typeof(p_fields->'contactName') IS DISTINCT FROM 'string' OR btrim(p_fields->>'contactName')='' OR p_fields->>'contactName'<>btrim(p_fields->>'contactName') OR length(p_fields->>'contactName')>64 OR
    jsonb_typeof(p_fields->'name') IS DISTINCT FROM 'string' OR btrim(p_fields->>'name')='' OR p_fields->>'name'<>btrim(p_fields->>'name') OR length(p_fields->>'name')>64 OR
    jsonb_typeof(p_fields->'phone') IS DISTINCT FROM 'string' OR p_fields->>'phone' !~ '^1[3-9][0-9]{9}$' OR
    (p_kind='CREATE' AND p_fields->>'uid' !~ '^lsgdealer_[a-f0-9]{40}$') THEN RAISE EXCEPTION 'DISTRIBUTOR_INVALID'; END IF;
   number:=p_fields->>'phone';PERFORM pg_advisory_xact_lock(hashtextextended('store-phone:'||number,0));
   IF EXISTS(SELECT 1 FROM public.staff_accounts WHERE phone=number AND (p_staff IS NULL OR id<>p_staff)) OR
    EXISTS(SELECT 1 FROM public.store_contacts WHERE contact_phone=number AND contact_status='ACTIVE') OR
    EXISTS(SELECT 1 FROM public.store_profile_changes WHERE after_profile->>'contactPhone'=number AND state IN ('PREPARED','APPLYING')) OR
    EXISTS(SELECT 1 FROM public.teacher_profile_changes WHERE after_profile->>'phone'=number AND state IN ('PREPARED','APPLYING')) OR
    EXISTS(SELECT 1 FROM public.store_subaccount_operations WHERE kind='CREATE' AND fields->>'phone'=number AND state IN ('PREPARED','APPLYING')) OR
    EXISTS(SELECT 1 FROM public.store_subaccount_profile_changes WHERE kind='PROFILE' AND after_profile->>'phone'=number AND state IN ('PREPARED','APPLYING')) OR
    EXISTS(SELECT 1 FROM public.distributor_operations WHERE kind IN ('CREATE','PROFILE') AND fields->>'phone'=number AND state IN ('PREPARED','APPLYING')) THEN RAISE EXCEPTION 'DISTRIBUTOR_PHONE_TAKEN'; END IF;
  ELSIF p_kind='STATUS' THEN
   IF (SELECT array_agg(k) FROM jsonb_object_keys(p_fields) k) IS DISTINCT FROM ARRAY['status'] OR p_fields->>'status' NOT IN ('ACTIVE','ARCHIVED') THEN RAISE EXCEPTION 'DISTRIBUTOR_INVALID'; END IF;
  ELSIF p_kind='PASSWORD' THEN
   IF p_fields<>'{}'::jsonb THEN RAISE EXCEPTION 'DISTRIBUTOR_INVALID'; END IF;
  ELSIF p_kind='ASSIGN' THEN
   IF (SELECT array_agg(k) FROM jsonb_object_keys(p_fields) k) IS DISTINCT FROM ARRAY['storeIds'] OR jsonb_typeof(p_fields->'storeIds') IS DISTINCT FROM 'array' OR jsonb_array_length(p_fields->'storeIds')>10000 OR
    EXISTS(SELECT 1 FROM jsonb_array_elements(p_fields->'storeIds') x WHERE jsonb_typeof(x)<>'string' OR x#>>'{}' !~ '^[1-9][0-9]{0,17}$') THEN RAISE EXCEPTION 'DISTRIBUTOR_INVALID'; END IF;
   IF (SELECT count(*) FROM jsonb_array_elements_text(p_fields->'storeIds'))<>(SELECT count(DISTINCT x) FROM jsonb_array_elements_text(p_fields->'storeIds') x) OR
    EXISTS(SELECT 1 FROM jsonb_array_elements_text(p_fields->'storeIds') x WHERE NOT EXISTS(SELECT 1 FROM public.stores WHERE id=x::bigint)) THEN RAISE EXCEPTION 'DISTRIBUTOR_INVALID'; END IF;
   IF EXISTS(SELECT 1 FROM public.distributor_store_assignments s WHERE s.distributor_id<>p_staff AND s.store_id IN (SELECT x::bigint FROM jsonb_array_elements_text(p_fields->'storeIds') x)) THEN RAISE EXCEPTION 'DISTRIBUTOR_STORE_TAKEN'; END IF;
  ELSE RAISE EXCEPTION 'DISTRIBUTOR_INVALID'; END IF;
  INSERT INTO public.distributor_operations(request_id,actor_id,kind,fields,target_uid,target_staff_id,before_profile,state)
   VALUES(p_request,actor,p_kind,p_fields,CASE WHEN p_kind='CREATE' THEN p_fields->>'uid' ELSE snapshot->>'authUid' END,p_staff,snapshot,'PREPARED') RETURNING * INTO entry;
  IF p_kind='ASSIGN' THEN
   UPDATE public.distributor_operations SET state='APPLYING' WHERE request_id=p_request;
   RETURN public.distributor_operation_v109(p_uid,p_request,'COMPLETE');
  END IF;
  RETURN to_jsonb(entry);
 END IF;
 IF entry.request_id IS NULL THEN RAISE EXCEPTION 'DISTRIBUTOR_NOT_FOUND'; END IF;
 IF entry.state IN ('COMPLETED','FAILED') THEN RETURN to_jsonb(entry); END IF;
 IF entry.kind<>'CREATE' AND public.distributor_snapshot_v109(entry.target_staff_id) IS DISTINCT FROM entry.before_profile THEN RAISE EXCEPTION 'DISTRIBUTOR_STALE'; END IF;
 IF p_phase='CLAIM' THEN
  IF entry.state<>'PREPARED' THEN RETURN to_jsonb(entry)||jsonb_build_object('claimed',false); END IF;
  IF entry.kind<>'CREATE' AND entry.kind<>'ASSIGN' AND (p_auth->>'uid' IS DISTINCT FROM entry.target_uid OR p_auth->>'phone' IS DISTINCT FROM entry.before_profile->>'phone') THEN RAISE EXCEPTION 'DISTRIBUTOR_BINDING'; END IF;
  UPDATE public.distributor_operations SET state='APPLYING',auth_before=p_auth WHERE request_id=p_request RETURNING * INTO entry;
  RETURN to_jsonb(entry)||jsonb_build_object('claimed',true);
 ELSIF p_phase='FAIL' THEN
  IF entry.state<>'PREPARED' THEN RAISE EXCEPTION 'DISTRIBUTOR_PENDING'; END IF;
  UPDATE public.distributor_operations SET state='FAILED',completed_at=clock_timestamp() WHERE request_id=p_request RETURNING * INTO entry;RETURN to_jsonb(entry);
 ELSIF p_phase='COMPLETE' THEN
  IF entry.state<>'APPLYING' THEN RAISE EXCEPTION 'DISTRIBUTOR_PENDING'; END IF;
  UPDATE public.distributor_operations SET state='COMPLETED',completed_at=clock_timestamp(),completed_txid=txid_current() WHERE request_id=p_request;
  target:=entry.target_staff_id;
  IF entry.kind='CREATE' THEN
   number:=nextval('public.distributor_account_code_seq')::text;
   INSERT INTO public.staff_accounts(staff_code,auth_uid,phone,staff_name,role_code,account_status,password_initialized_at,password_change_required)
    VALUES('DLR'||lpad(number,greatest(3,length(number)),'0'),entry.target_uid,entry.fields->>'phone',entry.fields->>'name','distributor','ACTIVE',clock_timestamp(),true) RETURNING id INTO target;
   INSERT INTO public.distributor_profiles(staff_account_id,contact_name) VALUES(target,entry.fields->>'contactName');
   INSERT INTO public.credential_events(target_staff_account_id,actor_staff_account_id,event_type) VALUES(target,actor,'ACCOUNT_CREATED');
   UPDATE public.distributor_operations SET target_staff_id=target WHERE request_id=p_request;
  ELSIF entry.kind='PROFILE' THEN
   UPDATE public.staff_accounts SET staff_name=entry.fields->>'name',phone=entry.fields->>'phone',updated_at=clock_timestamp() WHERE id=target;
   UPDATE public.distributor_profiles SET contact_name=entry.fields->>'contactName' WHERE staff_account_id=target;
  ELSIF entry.kind='PASSWORD' THEN
   UPDATE public.staff_accounts SET password_changed_at=clock_timestamp(),password_change_required=true,updated_at=clock_timestamp() WHERE id=target;
   INSERT INTO public.credential_events(target_staff_account_id,actor_staff_account_id,event_type) VALUES(target,actor,'HQ_PASSWORD_RESET');
  ELSIF entry.kind='STATUS' THEN
   UPDATE public.staff_accounts SET account_status=entry.fields->>'status',updated_at=clock_timestamp() WHERE id=target;
  ELSIF entry.kind='ASSIGN' THEN
   DELETE FROM public.distributor_store_assignments WHERE distributor_id=target;
   INSERT INTO public.distributor_store_assignments(distributor_id,store_id,assigned_by)
    SELECT target,x::bigint,actor FROM jsonb_array_elements_text(entry.fields->'storeIds') x;
  END IF;
  SELECT * INTO entry FROM public.distributor_operations WHERE request_id=p_request;RETURN to_jsonb(entry);
 END IF;
 RAISE EXCEPTION 'DISTRIBUTOR_INVALID';
END $$;

-- Reserve new numbers against every existing creation/edit path, without changing those paths.
CREATE FUNCTION public.guard_distributor_pending_phone_v109() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE reserved text; target bigint;
BEGIN
 IF TG_TABLE_NAME='staff_accounts' THEN
  IF TG_OP='UPDATE' THEN target:=OLD.id; END IF;
  reserved:=NEW.phone;
 ELSIF TG_TABLE_NAME='store_contacts' THEN reserved:=NEW.contact_phone;
 ELSIF TG_TABLE_NAME='store_profile_changes' THEN reserved:=NEW.after_profile->>'contactPhone';
 ELSIF TG_TABLE_NAME='teacher_profile_changes' THEN reserved:=NEW.after_profile->>'phone';
 ELSIF TG_TABLE_NAME='store_subaccount_profile_changes' THEN reserved:=NEW.after_profile->>'phone';
 ELSE reserved:=NEW.fields->>'phone'; END IF;
 IF reserved IS NOT NULL THEN PERFORM pg_advisory_xact_lock(hashtextextended('store-phone:'||reserved,0)); END IF;
 IF EXISTS(SELECT 1 FROM public.distributor_operations o WHERE o.state IN ('PREPARED','APPLYING') AND
  ((o.kind IN ('CREATE','PROFILE') AND o.fields->>'phone'=reserved) OR o.target_staff_id=target)) THEN RAISE EXCEPTION 'DISTRIBUTOR_PENDING'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER distributor_phone_staff_v109 BEFORE INSERT OR UPDATE ON public.staff_accounts FOR EACH ROW EXECUTE FUNCTION public.guard_distributor_pending_phone_v109();
CREATE TRIGGER distributor_phone_contact_v109 BEFORE INSERT OR UPDATE ON public.store_contacts FOR EACH ROW EXECUTE FUNCTION public.guard_distributor_pending_phone_v109();
CREATE TRIGGER distributor_phone_store_edit_v109 BEFORE INSERT ON public.store_profile_changes FOR EACH ROW EXECUTE FUNCTION public.guard_distributor_pending_phone_v109();
CREATE TRIGGER distributor_phone_teacher_edit_v109 BEFORE INSERT ON public.teacher_profile_changes FOR EACH ROW EXECUTE FUNCTION public.guard_distributor_pending_phone_v109();
CREATE TRIGGER distributor_phone_child_edit_v109 BEFORE INSERT ON public.store_subaccount_profile_changes FOR EACH ROW EXECUTE FUNCTION public.guard_distributor_pending_phone_v109();
CREATE TRIGGER distributor_phone_child_create_v109 BEFORE INSERT ON public.store_subaccount_operations FOR EACH ROW EXECUTE FUNCTION public.guard_distributor_pending_phone_v109();

CREATE FUNCTION public.guard_distributor_account_v109() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF TG_OP='UPDATE' AND (NEW.role_code='distributor' OR OLD.role_code='distributor') THEN
  IF NEW.auth_uid IS DISTINCT FROM OLD.auth_uid OR NEW.role_code IS DISTINCT FROM OLD.role_code THEN RAISE EXCEPTION 'DISTRIBUTOR_BINDING'; END IF;
  IF ROW(NEW.staff_name,NEW.phone,NEW.account_status,NEW.password_changed_at,NEW.password_change_required) IS DISTINCT FROM ROW(OLD.staff_name,OLD.phone,OLD.account_status,OLD.password_changed_at,OLD.password_change_required)
   AND NOT EXISTS(SELECT 1 FROM public.distributor_operations WHERE target_staff_id=OLD.id AND state='COMPLETED' AND completed_txid=txid_current())
   AND NOT (NEW.password_change_required=false AND NEW.password_changed_at IS DISTINCT FROM OLD.password_changed_at AND NEW.phone=OLD.phone AND NEW.staff_name=OLD.staff_name AND NEW.account_status=OLD.account_status)
   THEN RAISE EXCEPTION 'DISTRIBUTOR_PENDING'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER distributor_account_guard_v109 BEFORE UPDATE ON public.staff_accounts FOR EACH ROW EXECUTE FUNCTION public.guard_distributor_account_v109();
CREATE FUNCTION public.guard_distributor_assignment_v109() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.staff_accounts WHERE id=NEW.distributor_id AND role_code='distributor') THEN RAISE EXCEPTION 'DISTRIBUTOR_BINDING'; END IF;
 RETURN COALESCE(NEW,OLD);
END $$;
CREATE TRIGGER distributor_assignment_guard_v109 BEFORE INSERT OR UPDATE ON public.distributor_store_assignments FOR EACH ROW EXECUTE FUNCTION public.guard_distributor_assignment_v109();
-- Reading originals retains the existing evidence audit, without touching any
-- business writer or authorization/qualification/deduction state.
CREATE FUNCTION public.distributor_log_photo_read_v109(p_uid text,p_record bigint,p_slot smallint) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE actor bigint;
BEGIN
 SELECT a.id INTO actor FROM public.staff_accounts a JOIN public.verification_records v ON v.id=p_record
 WHERE a.auth_uid=p_uid AND a.account_status='ACTIVE' AND
 (a.role_code='hq' OR a.role_code='distributor' AND public.distributor_can_read_store_v109(p_uid,v.store_id))
 AND EXISTS(SELECT 1 FROM public.verification_photos p WHERE p.verification_id=v.id AND p.photo_slot=p_slot);
 IF actor IS NULL THEN RAISE EXCEPTION 'DISTRIBUTOR_PHOTO_FORBIDDEN'; END IF;
 INSERT INTO public.verification_photo_events(verification_id,photo_slot,event_type,actor_account_id) VALUES(p_record,p_slot,'VIEW_ORIGINAL',actor);
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.distributor_log_photo_read_v109(text,bigint,smallint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.distributor_log_photo_read_v109(text,bigint,smallint) TO service_role;
REVOKE ALL ON FUNCTION public.distributor_can_read_store_v109(text,bigint),public.distributor_snapshot_v109(bigint),public.distributor_operation_v109(text,text,text,text,bigint,text,jsonb,jsonb),public.guard_distributor_pending_phone_v109(),public.guard_distributor_account_v109(),public.guard_distributor_assignment_v109() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.distributor_can_read_store_v109(text,bigint),public.distributor_snapshot_v109(bigint),public.distributor_operation_v109(text,text,text,text,bigint,text,jsonb,jsonb) TO service_role;
COMMIT;
