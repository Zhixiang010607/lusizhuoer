-- Edit a bound child in place. Never change ownership, UID, role or status.
BEGIN;
CREATE TABLE public.store_subaccount_profile_changes (
 request_id varchar(96) PRIMARY KEY CHECK(request_id ~ '^[A-Za-z0-9_-]{8,96}$'),
 store_id bigint NOT NULL REFERENCES public.stores(id),
 account_id bigint NOT NULL REFERENCES public.staff_accounts(id),
 actor_id bigint NOT NULL REFERENCES public.staff_accounts(id),
 kind varchar(8) NOT NULL CHECK(kind IN ('PROFILE','PASSWORD')),
 before_profile jsonb NOT NULL, after_profile jsonb NOT NULL, auth_before jsonb,
 state varchar(12) NOT NULL CHECK(state IN ('PREPARED','APPLYING','COMPLETED','FAILED')),
 completed_txid bigint, created_at timestamptz NOT NULL DEFAULT clock_timestamp(), completed_at timestamptz
);
CREATE UNIQUE INDEX child_profile_pending_v112 ON public.store_subaccount_profile_changes(account_id) WHERE state IN ('PREPARED','APPLYING');
CREATE UNIQUE INDEX child_profile_phone_v112 ON public.store_subaccount_profile_changes((after_profile->>'phone')) WHERE kind='PROFILE' AND state IN ('PREPARED','APPLYING');
ALTER TABLE public.store_subaccount_profile_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.store_subaccount_profile_changes FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.store_subaccount_profile_changes TO service_role;
CREATE FUNCTION public.store_subaccount_profile_snapshot_v112(p_store bigint,p_staff bigint) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object('storeId',b.store_id::text,'staffId',a.id::text,'authUid',a.auth_uid,
   'name',a.staff_name,'phone',a.phone::text,'status',a.account_status,'passwordChangedAt',a.password_changed_at)
 FROM public.store_subaccounts b JOIN public.staff_accounts a ON a.id=b.staff_account_id
 WHERE b.store_id=p_store AND a.id=p_staff AND a.role_code='store';
$$;
CREATE FUNCTION public.change_store_subaccount_profile_v112(p_uid text,p_store bigint,p_staff bigint,p_request text,p_phase text,
 p_kind text DEFAULT 'PROFILE',p_revision text DEFAULT '',p_fields jsonb DEFAULT '{}'::jsonb,p_auth jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE actor bigint; snapshot jsonb; desired jsonb; entry public.store_subaccount_profile_changes%ROWTYPE;
BEGIN
 IF NOT public.can_manage_store_subaccounts_v102(p_uid,p_store) THEN RAISE EXCEPTION 'CHILD_EDIT_MANAGER_ONLY'; END IF;
 SELECT id INTO actor FROM public.staff_accounts WHERE auth_uid=p_uid AND account_status='ACTIVE' FOR SHARE;
 PERFORM 1 FROM public.stores WHERE id=p_store FOR UPDATE;
 PERFORM 1 FROM public.staff_accounts WHERE id=p_staff FOR UPDATE;
 snapshot:=public.store_subaccount_profile_snapshot_v112(p_store,p_staff);
 IF snapshot IS NULL THEN RAISE EXCEPTION 'CHILD_EDIT_NOT_FOUND'; END IF;
 IF p_request !~ '^[A-Za-z0-9_-]{8,96}$' THEN RAISE EXCEPTION 'CHILD_EDIT_INVALID'; END IF;
 SELECT * INTO entry FROM public.store_subaccount_profile_changes WHERE request_id=p_request FOR UPDATE;
 IF FOUND AND (entry.account_id<>p_staff OR entry.store_id<>p_store OR entry.actor_id<>actor) THEN RAISE EXCEPTION 'CHILD_EDIT_REQUEST_CONFLICT'; END IF;
 IF p_phase='PREPARE' THEN
  IF p_kind='PROFILE' THEN
   IF jsonb_typeof(p_fields) IS DISTINCT FROM 'object' OR
    (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(p_fields) k) IS DISTINCT FROM ARRAY['name','phone']::text[] OR
    jsonb_typeof(p_fields->'name') IS DISTINCT FROM 'string' OR btrim(p_fields->>'name')='' OR
    p_fields->>'name'<>btrim(p_fields->>'name') OR length(p_fields->>'name')>64 OR
    jsonb_typeof(p_fields->'phone') IS DISTINCT FROM 'string' OR p_fields->>'phone' !~ '^1[3-9][0-9]{9}$' THEN RAISE EXCEPTION 'CHILD_EDIT_INVALID'; END IF;
   desired:=snapshot||p_fields;
  ELSIF p_kind='PASSWORD' AND p_fields='{}'::jsonb THEN desired:=snapshot;
  ELSE RAISE EXCEPTION 'CHILD_EDIT_INVALID'; END IF;
  IF entry.request_id IS NOT NULL THEN
   IF entry.kind<>p_kind OR (p_kind='PROFILE' AND entry.after_profile-ARRAY['storeId','staffId','authUid','status','passwordChangedAt']<>p_fields) THEN RAISE EXCEPTION 'CHILD_EDIT_REQUEST_CONFLICT'; END IF;
   RETURN to_jsonb(entry);
  END IF;
  IF md5(snapshot::text) IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'CHILD_EDIT_STALE'; END IF;
  IF EXISTS(SELECT 1 FROM public.store_subaccount_profile_changes WHERE account_id=p_staff AND state IN ('PREPARED','APPLYING')) OR
   EXISTS(SELECT 1 FROM public.store_subaccount_operations WHERE target_staff_id=p_staff AND state IN ('PREPARED','APPLYING')) THEN RAISE EXCEPTION 'CHILD_EDIT_PENDING'; END IF;
  IF p_kind='PROFILE' THEN
   PERFORM pg_advisory_xact_lock(hashtextextended('store-phone:'||(desired->>'phone'),0));
   IF EXISTS(SELECT 1 FROM public.staff_accounts WHERE phone=desired->>'phone' AND id<>p_staff) OR
    EXISTS(SELECT 1 FROM public.store_contacts WHERE contact_phone=desired->>'phone' AND contact_status='ACTIVE') OR
    EXISTS(SELECT 1 FROM public.store_profile_changes WHERE after_profile->>'contactPhone'=desired->>'phone' AND state IN ('PREPARED','APPLYING')) OR
    EXISTS(SELECT 1 FROM public.teacher_profile_changes WHERE after_profile->>'phone'=desired->>'phone' AND state IN ('PREPARED','APPLYING')) OR
    EXISTS(SELECT 1 FROM public.store_subaccount_operations WHERE kind='CREATE' AND fields->>'phone'=desired->>'phone' AND state IN ('PREPARED','APPLYING')) OR
    EXISTS(SELECT 1 FROM public.store_subaccount_profile_changes WHERE kind='PROFILE' AND after_profile->>'phone'=desired->>'phone' AND state IN ('PREPARED','APPLYING')) THEN RAISE EXCEPTION 'CHILD_EDIT_PHONE_TAKEN'; END IF;
  END IF;
  INSERT INTO public.store_subaccount_profile_changes(request_id,store_id,account_id,actor_id,kind,before_profile,after_profile,state)
   VALUES(p_request,p_store,p_staff,actor,p_kind,snapshot,desired,'PREPARED') RETURNING * INTO entry;
  RETURN to_jsonb(entry);
 END IF;
 IF entry.request_id IS NULL THEN RAISE EXCEPTION 'CHILD_EDIT_NOT_FOUND'; END IF;
 IF entry.state IN ('COMPLETED','FAILED') THEN RETURN to_jsonb(entry); END IF;
 IF snapshot<>entry.before_profile THEN RAISE EXCEPTION 'CHILD_EDIT_STALE'; END IF;
 IF p_phase='CLAIM' THEN
  IF entry.state<>'PREPARED' THEN RETURN to_jsonb(entry)||jsonb_build_object('claimed',false); END IF;
  IF p_auth->>'uid' IS DISTINCT FROM snapshot->>'authUid' OR p_auth->>'phone' IS DISTINCT FROM snapshot->>'phone' OR jsonb_typeof(p_auth->'name') IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'CHILD_EDIT_BINDING'; END IF;
  UPDATE public.store_subaccount_profile_changes SET state='APPLYING',auth_before=p_auth WHERE request_id=p_request RETURNING * INTO entry;
  RETURN to_jsonb(entry)||jsonb_build_object('claimed',true);
 ELSIF p_phase='FAIL' THEN
  IF entry.state<>'PREPARED' THEN RAISE EXCEPTION 'CHILD_EDIT_PENDING'; END IF;
  UPDATE public.store_subaccount_profile_changes SET state='FAILED',completed_at=clock_timestamp() WHERE request_id=p_request RETURNING * INTO entry;
  RETURN to_jsonb(entry);
 ELSIF p_phase='COMPLETE' THEN
  IF entry.state<>'APPLYING' THEN RAISE EXCEPTION 'CHILD_EDIT_PENDING'; END IF;
  UPDATE public.store_subaccount_profile_changes SET state='COMPLETED',completed_at=clock_timestamp(),completed_txid=txid_current() WHERE request_id=p_request;
  IF entry.kind='PROFILE' THEN
   UPDATE public.staff_accounts SET staff_name=entry.after_profile->>'name',phone=entry.after_profile->>'phone',updated_at=clock_timestamp() WHERE id=p_staff;
  ELSE
   UPDATE public.staff_accounts SET password_changed_at=clock_timestamp(),password_change_required=true,updated_at=clock_timestamp() WHERE id=p_staff;
   INSERT INTO public.credential_events(target_staff_account_id,actor_staff_account_id,event_type) VALUES(p_staff,actor,'STORE_SUBACCOUNT_PASSWORD_RESET');
  END IF;
  IF entry.kind='PASSWORD' THEN
   UPDATE public.store_subaccount_profile_changes SET after_profile=public.store_subaccount_profile_snapshot_v112(p_store,p_staff) WHERE request_id=p_request;
  ELSIF public.store_subaccount_profile_snapshot_v112(p_store,p_staff) IS DISTINCT FROM entry.after_profile THEN RAISE EXCEPTION 'CHILD_EDIT_BINDING'; END IF;
  SELECT * INTO entry FROM public.store_subaccount_profile_changes WHERE request_id=p_request;RETURN to_jsonb(entry);
 END IF;
 RAISE EXCEPTION 'CHILD_EDIT_INVALID';
END $$;

-- Only a completed edit in this same transaction may change a child's name/phone.
DO $guard$
DECLARE definition text; original text; replacement text;
BEGIN
 definition:=pg_get_functiondef('public.guard_store_subaccount_v102()'::regprocedure);
 original:='IF ROW(NEW.phone,NEW.staff_name) IS DISTINCT FROM ROW(OLD.phone,OLD.staff_name) THEN RAISE EXCEPTION ''SUBACCOUNT_BINDING_IMMUTABLE''; END IF;';
 replacement:='IF ROW(NEW.phone,NEW.staff_name) IS DISTINCT FROM ROW(OLD.phone,OLD.staff_name) AND NOT EXISTS(
  SELECT 1 FROM public.store_subaccount_profile_changes c WHERE c.account_id=OLD.id AND c.kind=''PROFILE'' AND c.state=''COMPLETED'' AND c.completed_txid=txid_current()
   AND c.before_profile->>''authUid''=OLD.auth_uid AND c.before_profile->>''name''=OLD.staff_name AND c.before_profile->>''phone''=OLD.phone
   AND c.after_profile->>''name''=NEW.staff_name AND c.after_profile->>''phone''=NEW.phone
   AND NEW.auth_uid=OLD.auth_uid AND NEW.role_code=OLD.role_code AND NEW.account_status=OLD.account_status
   AND EXISTS(SELECT 1 FROM public.store_subaccounts b WHERE b.staff_account_id=OLD.id AND b.store_id=c.store_id))
  THEN RAISE EXCEPTION ''SUBACCOUNT_BINDING_IMMUTABLE''; END IF;';
 IF position(original IN definition)=0 THEN RAISE EXCEPTION 'CHILD_EDIT_GUARD_BASELINE_MISMATCH'; END IF;
 EXECUTE replace(definition,original,replacement);
END $guard$;

CREATE FUNCTION public.guard_child_profile_pending_v112() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE target bigint; reserved text;
BEGIN
 IF TG_TABLE_NAME='staff_accounts' THEN
  IF TG_OP='UPDATE' THEN
   IF ROW(NEW.staff_name,NEW.phone,NEW.auth_uid,NEW.role_code,NEW.account_status) IS NOT DISTINCT FROM ROW(OLD.staff_name,OLD.phone,OLD.auth_uid,OLD.role_code,OLD.account_status) THEN RETURN NEW; END IF;
   target:=OLD.id;
  END IF;
  reserved:=NEW.phone;
 ELSIF TG_TABLE_NAME='store_contacts' THEN reserved:=NEW.contact_phone;
 ELSIF TG_TABLE_NAME='store_profile_changes' THEN reserved:=NEW.after_profile->>'contactPhone';
 ELSIF TG_TABLE_NAME='teacher_profile_changes' THEN reserved:=NEW.after_profile->>'phone';
 ELSIF NEW.kind='CREATE' THEN reserved:=NEW.fields->>'phone';
 ELSE target:=NEW.target_staff_id; END IF;
 IF reserved IS NOT NULL THEN PERFORM pg_advisory_xact_lock(hashtextextended('store-phone:'||reserved,0)); END IF;
 IF EXISTS(SELECT 1 FROM public.store_subaccount_profile_changes WHERE state IN ('PREPARED','APPLYING') AND (account_id=target OR (kind='PROFILE' AND after_profile->>'phone'=reserved))) THEN RAISE EXCEPTION 'CHILD_EDIT_PENDING'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER child_profile_staff_guard_v112 BEFORE INSERT OR UPDATE ON public.staff_accounts FOR EACH ROW EXECUTE FUNCTION public.guard_child_profile_pending_v112();
CREATE TRIGGER child_profile_contact_guard_v112 BEFORE INSERT OR UPDATE ON public.store_contacts FOR EACH ROW EXECUTE FUNCTION public.guard_child_profile_pending_v112();
CREATE TRIGGER child_profile_store_guard_v112 BEFORE INSERT ON public.store_profile_changes FOR EACH ROW EXECUTE FUNCTION public.guard_child_profile_pending_v112();
CREATE TRIGGER child_profile_teacher_guard_v112 BEFORE INSERT ON public.teacher_profile_changes FOR EACH ROW EXECUTE FUNCTION public.guard_child_profile_pending_v112();
CREATE TRIGGER child_profile_operation_guard_v112 BEFORE INSERT ON public.store_subaccount_operations FOR EACH ROW EXECUTE FUNCTION public.guard_child_profile_pending_v112();

ALTER TABLE public.credential_events DROP CONSTRAINT credential_events_event_type_check;
ALTER TABLE public.credential_events ADD CONSTRAINT credential_events_event_type_check CHECK(event_type IN ('ACCOUNT_CREATED','HQ_PASSWORD_RESET','SELF_PASSWORD_CHANGED','STORE_SUBACCOUNT_PASSWORD_RESET'));
REVOKE ALL ON FUNCTION public.store_subaccount_profile_snapshot_v112(bigint,bigint),public.change_store_subaccount_profile_v112(text,bigint,bigint,text,text,text,text,jsonb,jsonb),public.guard_child_profile_pending_v112() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.store_subaccount_profile_snapshot_v112(bigint,bigint),public.change_store_subaccount_profile_v112(text,bigint,bigint,text,text,text,text,jsonb,jsonb) TO service_role;
COMMIT;
