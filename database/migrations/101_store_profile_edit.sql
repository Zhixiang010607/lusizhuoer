-- HQ store-profile editing. No existing store/account/business rows are changed.
BEGIN;
CREATE TABLE public.store_profile_changes (
  request_id varchar(96) PRIMARY KEY CHECK (request_id ~ '^[A-Za-z0-9_-]{8,96}$'),
  store_id bigint NOT NULL REFERENCES public.stores(id),
  account_id bigint NOT NULL REFERENCES public.staff_accounts(id),
  actor_id bigint NOT NULL REFERENCES public.staff_accounts(id),
  before_profile jsonb NOT NULL,
  after_profile jsonb NOT NULL,
  auth_before jsonb,
  state varchar(16) NOT NULL CHECK (state IN ('PREPARED','APPLYING','COMPLETED','FAILED')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  completed_at timestamptz
);
CREATE UNIQUE INDEX store_profile_one_pending_v110 ON public.store_profile_changes(store_id)
  WHERE state IN ('PREPARED','APPLYING');
CREATE UNIQUE INDEX store_profile_reserved_phone_v110 ON public.store_profile_changes((after_profile->>'contactPhone'))
  WHERE state IN ('PREPARED','APPLYING');
ALTER TABLE public.store_profile_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.store_profile_changes FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.store_profile_changes TO service_role;

CREATE FUNCTION public.store_profile_snapshot_v110(p_store bigint) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object('storeId',s.id::text,'storeCode',s.store_code,
    'accountId',a.id::text,'authUid',a.auth_uid,'contactId',c.id::text,
    'storeName',s.store_name,'province',s.province,'city',s.city,'district',s.district,
    'addressDetail',s.address_detail,'contactName',c.contact_name,'contactPhone',a.phone::text)
  FROM public.stores s JOIN public.staff_accounts a ON a.id=s.store_account_id
  JOIN public.store_contacts c ON c.store_id=s.id AND c.contact_status='ACTIVE'
  WHERE s.id=p_store AND a.role_code='store' AND c.contact_phone=a.phone
    AND (SELECT count(*) FROM public.store_contacts x WHERE x.store_id=s.id AND x.contact_status='ACTIVE')=1;
$$;

CREATE FUNCTION public.change_store_profile_v110(p_uid text,p_store bigint,p_request text,
  p_phase text,p_revision text DEFAULT '',p_fields jsonb DEFAULT '{}'::jsonb,p_auth jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  actor bigint; snapshot jsonb; desired jsonb; entry public.store_profile_changes%ROWTYPE;
  field text; max_len int;
BEGIN
  SELECT id INTO actor FROM public.staff_accounts
    WHERE auth_uid=p_uid AND role_code='hq' AND account_status='ACTIVE' FOR SHARE;
  IF actor IS NULL THEN RAISE EXCEPTION 'STORE_EDIT_HQ_ONLY'; END IF;
  IF p_request !~ '^[A-Za-z0-9_-]{8,96}$' THEN RAISE EXCEPTION 'STORE_EDIT_INVALID'; END IF;
  -- Same lock order for preparation and finalization; other profile writers
  -- are rejected by the pending-change guards below.
  PERFORM 1 FROM public.stores WHERE id=p_store FOR UPDATE;
  PERFORM 1 FROM public.staff_accounts WHERE id=(SELECT store_account_id FROM public.stores WHERE id=p_store) FOR UPDATE;
  PERFORM 1 FROM public.store_contacts WHERE store_id=p_store AND contact_status='ACTIVE' ORDER BY id FOR UPDATE;
  snapshot := public.store_profile_snapshot_v110(p_store);
  IF snapshot IS NULL THEN RAISE EXCEPTION 'STORE_EDIT_BINDING'; END IF;
  SELECT * INTO entry FROM public.store_profile_changes WHERE request_id=p_request FOR UPDATE;
  IF FOUND AND (entry.store_id<>p_store OR entry.actor_id<>actor) THEN RAISE EXCEPTION 'STORE_EDIT_REQUEST_CONFLICT'; END IF;

  IF p_phase='PREPARE' THEN
    IF jsonb_typeof(p_fields) IS DISTINCT FROM 'object' OR
      (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(p_fields) k) IS DISTINCT FROM
      ARRAY['addressDetail','city','contactName','contactPhone','district','province','storeName']::text[] THEN
      RAISE EXCEPTION 'STORE_EDIT_INVALID';
    END IF;
    FOREACH field IN ARRAY ARRAY['storeName','province','city','district','addressDetail','contactName','contactPhone'] LOOP
      max_len := CASE field WHEN 'storeName' THEN 100 WHEN 'addressDetail' THEN 255 WHEN 'contactName' THEN 64 WHEN 'contactPhone' THEN 11 ELSE 32 END;
      IF jsonb_typeof(p_fields->field) IS DISTINCT FROM 'string' OR btrim(p_fields->>field)='' OR
        p_fields->>field<>btrim(p_fields->>field) OR length(p_fields->>field)>max_len THEN RAISE EXCEPTION 'STORE_EDIT_INVALID'; END IF;
    END LOOP;
    IF p_fields->>'contactPhone' !~ '^1[3-9][0-9]{9}$' THEN RAISE EXCEPTION 'STORE_EDIT_INVALID'; END IF;
    IF entry.request_id IS NOT NULL THEN
      IF entry.after_profile - ARRAY['storeId','storeCode','accountId','authUid','contactId'] <> p_fields THEN
        RAISE EXCEPTION 'STORE_EDIT_REQUEST_CONFLICT';
      END IF;
      RETURN to_jsonb(entry);
    END IF;
    IF md5(snapshot::text) IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'STORE_EDIT_STALE'; END IF;
    IF EXISTS(SELECT 1 FROM public.store_profile_changes WHERE store_id=p_store AND state IN ('PREPARED','APPLYING')) THEN
      RAISE EXCEPTION 'STORE_EDIT_PENDING';
    END IF;
    IF EXISTS(SELECT 1 FROM public.staff_accounts WHERE phone=p_fields->>'contactPhone' AND id<>(snapshot->>'accountId')::bigint)
      OR EXISTS(SELECT 1 FROM public.store_contacts WHERE contact_phone=p_fields->>'contactPhone' AND store_id<>p_store AND contact_status='ACTIVE')
      OR EXISTS(SELECT 1 FROM public.store_profile_changes WHERE after_profile->>'contactPhone'=p_fields->>'contactPhone' AND state IN ('PREPARED','APPLYING')) THEN
      RAISE EXCEPTION 'STORE_EDIT_PHONE_TAKEN';
    END IF;
    desired := snapshot || p_fields;
    INSERT INTO public.store_profile_changes(request_id,store_id,account_id,actor_id,before_profile,after_profile,state)
      VALUES(p_request,p_store,(snapshot->>'accountId')::bigint,actor,snapshot,desired,'PREPARED') RETURNING * INTO entry;
    RETURN to_jsonb(entry);
  END IF;

  IF entry.request_id IS NULL THEN RAISE EXCEPTION 'STORE_EDIT_NOT_FOUND'; END IF;
  IF entry.state IN ('COMPLETED','FAILED') THEN RETURN to_jsonb(entry); END IF;
  IF snapshot<>entry.before_profile THEN RAISE EXCEPTION 'STORE_EDIT_STALE'; END IF;
  IF p_phase='CLAIM' THEN
    IF entry.state<>'PREPARED' THEN RETURN to_jsonb(entry)||jsonb_build_object('claimed',false); END IF;
    IF p_auth->>'uid' IS DISTINCT FROM entry.before_profile->>'authUid' OR
      p_auth->>'phone' IS DISTINCT FROM entry.before_profile->>'contactPhone' OR
      jsonb_typeof(p_auth->'name') IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'STORE_EDIT_BINDING'; END IF;
    UPDATE public.store_profile_changes SET state='APPLYING',auth_before=p_auth WHERE request_id=p_request RETURNING * INTO entry;
    RETURN to_jsonb(entry)||jsonb_build_object('claimed',true);
  ELSIF p_phase='FAIL' THEN
    -- Only an unused preparation can be cancelled. An uncertain Auth write
    -- is never unlocked by a timeout, a client flag or an old-phone read.
    IF entry.state<>'PREPARED' THEN RAISE EXCEPTION 'STORE_EDIT_PENDING'; END IF;
    UPDATE public.store_profile_changes SET state='FAILED',completed_at=clock_timestamp() WHERE request_id=p_request RETURNING * INTO entry;
    RETURN to_jsonb(entry);
  ELSIF p_phase='COMPLETE' THEN
    IF entry.before_profile->>'contactPhone'<>entry.after_profile->>'contactPhone' AND entry.state<>'APPLYING' THEN
      RAISE EXCEPTION 'STORE_EDIT_PENDING';
    END IF;
    -- Receipt + all three business masters commit together; no historical
    -- work orders, customer links, money or quotas are touched.
    UPDATE public.store_profile_changes SET state='COMPLETED',completed_at=clock_timestamp() WHERE request_id=p_request;
    UPDATE public.stores SET store_name=entry.after_profile->>'storeName',province=entry.after_profile->>'province',
      city=entry.after_profile->>'city',district=entry.after_profile->>'district',address_detail=entry.after_profile->>'addressDetail',updated_at=clock_timestamp()
      WHERE id=p_store;
    UPDATE public.staff_accounts SET staff_name=entry.after_profile->>'contactName',phone=entry.after_profile->>'contactPhone',updated_at=clock_timestamp()
      WHERE id=entry.account_id;
    UPDATE public.store_contacts SET contact_name=entry.after_profile->>'contactName',contact_phone=entry.after_profile->>'contactPhone',updated_at=clock_timestamp()
      WHERE id=(entry.before_profile->>'contactId')::bigint;
    IF public.store_profile_snapshot_v110(p_store) IS DISTINCT FROM entry.after_profile THEN RAISE EXCEPTION 'STORE_EDIT_BINDING'; END IF;
    SELECT * INTO entry FROM public.store_profile_changes WHERE request_id=p_request;
    RETURN to_jsonb(entry);
  END IF;
  RAISE EXCEPTION 'STORE_EDIT_INVALID';
END $$;

CREATE FUNCTION public.guard_pending_store_profile_v110() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE target bigint; reserved text;
BEGIN
  IF TG_TABLE_NAME='stores' THEN
    IF TG_OP='UPDATE' AND ROW(NEW.store_name,NEW.province,NEW.city,NEW.district,NEW.address_detail,NEW.store_account_id,NEW.store_code)
      IS NOT DISTINCT FROM ROW(OLD.store_name,OLD.province,OLD.city,OLD.district,OLD.address_detail,OLD.store_account_id,OLD.store_code) THEN RETURN NEW; END IF;
    target:=OLD.id;
  ELSIF TG_TABLE_NAME='staff_accounts' THEN
    IF TG_OP='UPDATE' AND ROW(NEW.phone,NEW.staff_name,NEW.auth_uid,NEW.role_code)
      IS NOT DISTINCT FROM ROW(OLD.phone,OLD.staff_name,OLD.auth_uid,OLD.role_code) THEN RETURN NEW; END IF;
    IF TG_OP IN ('INSERT','UPDATE') THEN reserved:=NEW.phone; END IF;
    IF TG_OP<>'INSERT' THEN SELECT id INTO target FROM public.stores WHERE store_account_id=OLD.id; END IF;
  ELSE
    IF TG_OP='UPDATE' AND ROW(NEW.store_id,NEW.contact_name,NEW.contact_phone,NEW.contact_status)
      IS NOT DISTINCT FROM ROW(OLD.store_id,OLD.contact_name,OLD.contact_phone,OLD.contact_status) THEN RETURN NEW; END IF;
    target:=CASE WHEN TG_OP='INSERT' THEN NEW.store_id ELSE OLD.store_id END;
    IF TG_OP IN ('INSERT','UPDATE') THEN reserved:=NEW.contact_phone; END IF;
  END IF;
  IF EXISTS(SELECT 1 FROM public.store_profile_changes WHERE state IN ('PREPARED','APPLYING')
    AND (store_id=target OR after_profile->>'contactPhone'=reserved)) THEN RAISE EXCEPTION 'STORE_EDIT_PENDING'; END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER store_profile_pending_guard_v110 BEFORE UPDATE OR DELETE ON public.stores
  FOR EACH ROW EXECUTE FUNCTION public.guard_pending_store_profile_v110();
CREATE TRIGGER store_account_pending_guard_v110 BEFORE INSERT OR UPDATE OR DELETE ON public.staff_accounts
  FOR EACH ROW EXECUTE FUNCTION public.guard_pending_store_profile_v110();
CREATE TRIGGER store_contact_pending_guard_v110 BEFORE INSERT OR UPDATE OR DELETE ON public.store_contacts
  FOR EACH ROW EXECUTE FUNCTION public.guard_pending_store_profile_v110();
REVOKE ALL ON FUNCTION public.store_profile_snapshot_v110(bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.store_profile_snapshot_v110(bigint) TO service_role;
REVOKE ALL ON FUNCTION public.change_store_profile_v110(text,bigint,text,text,text,jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.change_store_profile_v110(text,bigint,text,text,text,jsonb,jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.guard_pending_store_profile_v110() FROM PUBLIC,anon,authenticated;
COMMIT;
