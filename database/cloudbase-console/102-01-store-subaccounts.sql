-- Unlimited store subaccounts; this file does not change verification workflows.
BEGIN;
CREATE TABLE public.store_subaccounts (
  staff_account_id bigint PRIMARY KEY REFERENCES public.staff_accounts(id),
  store_id bigint NOT NULL REFERENCES public.stores(id),
  created_by bigint NOT NULL REFERENCES public.staff_accounts(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX store_subaccounts_store_v102 ON public.store_subaccounts(store_id,staff_account_id);
CREATE TABLE public.store_subaccount_operations (
  request_id varchar(96) PRIMARY KEY CHECK(request_id ~ '^[A-Za-z0-9_-]{8,96}$'),
  store_id bigint NOT NULL REFERENCES public.stores(id),
  actor_id bigint NOT NULL REFERENCES public.staff_accounts(id),
  kind varchar(8) NOT NULL CHECK(kind IN ('CREATE','STATUS')),
  fields jsonb NOT NULL,
  target_uid text NOT NULL,
  target_staff_id bigint REFERENCES public.staff_accounts(id),
  before_status varchar(8),
  state varchar(12) NOT NULL CHECK(state IN ('PREPARED','APPLYING','COMPLETED','FAILED')),
  completed_txid bigint,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  completed_at timestamptz
);
CREATE UNIQUE INDEX store_subaccount_pending_phone_v102 ON public.store_subaccount_operations((fields->>'phone'))
  WHERE kind='CREATE' AND state IN ('PREPARED','APPLYING');
CREATE UNIQUE INDEX store_subaccount_pending_status_v102 ON public.store_subaccount_operations(target_staff_id)
  WHERE kind='STATUS' AND state IN ('PREPARED','APPLYING');
ALTER TABLE public.store_subaccounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.store_subaccount_operations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.store_subaccounts,public.store_subaccount_operations FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.store_subaccounts,public.store_subaccount_operations TO service_role;

-- Canonical identity lookup only: one primary login plus the same-store children.
CREATE VIEW public.store_account_bindings_v102 AS
  SELECT a.id AS staff_account_id,s.id AS store_id,true AS is_primary
    FROM public.stores s JOIN public.staff_accounts a ON a.id=s.store_account_id AND a.role_code='store'
  UNION ALL
  SELECT a.id,b.store_id,false FROM public.store_subaccounts b
    JOIN public.staff_accounts a ON a.id=b.staff_account_id AND a.role_code='store';
REVOKE ALL ON public.store_account_bindings_v102 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.store_account_bindings_v102 TO service_role;

-- Change only the existing store ownership predicate. All order-type,
-- teacher-attribution, face, device, balance and order-processing rules remain.
DO $identity$
DECLARE definition text; original text; replacement text; signature text;
BEGIN
  original := 'store.store_account_id = $2';
  replacement := '(store.store_account_id = $2 OR EXISTS (SELECT 1 FROM public.store_subaccounts child WHERE child.staff_account_id = $2 AND child.store_id = store.id))';
  FOREACH signature IN ARRAY ARRAY['public.enforce_business_teacher_matrix_v65()','public.enforce_verification_teacher_matrix_v79()'] LOOP
    definition := pg_get_functiondef(signature::regprocedure);
    IF position(original IN definition)=0 OR position('store.store_status = ' IN definition)=0 THEN RAISE EXCEPTION 'SUBACCOUNT_SCOPE_BASELINE_MISMATCH: %',signature; END IF;
    EXECUTE replace(definition,original,replacement);
  END LOOP;
END;
$identity$;

-- The retired operation role remains denied. Its obsolete column reference
-- cannot be carried into the replacement of the store scope SQL function.
CREATE OR REPLACE FUNCTION public.has_store_scope(target_store_id bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT CASE WHEN public.current_staff_role()='hq' THEN true
    WHEN public.current_staff_role()='store' THEN EXISTS (
      SELECT 1 FROM public.store_account_bindings_v102 b JOIN public.stores s ON s.id=b.store_id
      WHERE b.staff_account_id=public.current_staff_account_id() AND b.store_id=target_store_id AND s.store_status='ACTIVE')
    ELSE false END;
$$;

CREATE FUNCTION public.can_manage_store_subaccounts_v102(p_uid text,p_store bigint) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT EXISTS(SELECT 1 FROM public.staff_accounts a JOIN public.stores s ON s.id=p_store
    WHERE a.auth_uid=p_uid AND a.account_status='ACTIVE'
      AND (a.role_code='hq' OR (a.role_code='store' AND s.store_account_id=a.id AND s.store_status='ACTIVE')));
$$;

CREATE FUNCTION public.store_subaccount_operation_v102(p_uid text,p_store bigint,p_request text,p_phase text,
  p_kind text DEFAULT '',p_fields jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE actor bigint; entry public.store_subaccount_operations%ROWTYPE; target public.staff_accounts%ROWTYPE; store_state text;
BEGIN
  IF NOT public.can_manage_store_subaccounts_v102(p_uid,p_store) THEN RAISE EXCEPTION 'SUBACCOUNT_MANAGER_ONLY'; END IF;
  SELECT id INTO actor FROM public.staff_accounts WHERE auth_uid=p_uid AND account_status='ACTIVE' FOR SHARE;
  SELECT store_status INTO store_state FROM public.stores WHERE id=p_store FOR UPDATE;
  IF p_request !~ '^[A-Za-z0-9_-]{8,96}$' THEN RAISE EXCEPTION 'SUBACCOUNT_INVALID'; END IF;
  SELECT * INTO entry FROM public.store_subaccount_operations WHERE request_id=p_request FOR UPDATE;
  IF FOUND AND (entry.actor_id<>actor OR entry.store_id<>p_store) THEN RAISE EXCEPTION 'SUBACCOUNT_REQUEST_CONFLICT'; END IF;
  IF p_phase='PREPARE' THEN
    IF entry.request_id IS NOT NULL THEN
      IF entry.kind<>p_kind OR entry.fields<>p_fields THEN RAISE EXCEPTION 'SUBACCOUNT_REQUEST_CONFLICT'; END IF;
      RETURN to_jsonb(entry);
    END IF;
    IF p_kind='CREATE' THEN
      IF store_state<>'ACTIVE' THEN RAISE EXCEPTION 'SUBACCOUNT_STORE_ARCHIVED'; END IF;
      IF jsonb_typeof(p_fields) IS DISTINCT FROM 'object' OR
        (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(p_fields) k) IS DISTINCT FROM ARRAY['name','phone','uid']::text[] OR
        jsonb_typeof(p_fields->'name') IS DISTINCT FROM 'string' OR length(btrim(p_fields->>'name')) NOT BETWEEN 1 AND 64 OR
        p_fields->>'phone' !~ '^1[3-9][0-9]{9}$' OR p_fields->>'uid' !~ '^lsgsub_[a-f0-9]{40}$' THEN RAISE EXCEPTION 'SUBACCOUNT_INVALID'; END IF;
      IF EXISTS(SELECT 1 FROM public.staff_accounts WHERE phone=p_fields->>'phone') OR
        EXISTS(SELECT 1 FROM public.store_contacts WHERE contact_phone=p_fields->>'phone' AND contact_status='ACTIVE') OR
        EXISTS(SELECT 1 FROM public.store_profile_changes WHERE after_profile->>'contactPhone'=p_fields->>'phone' AND state IN ('PREPARED','APPLYING')) THEN
        RAISE EXCEPTION 'SUBACCOUNT_PHONE_TAKEN';
      END IF;
      INSERT INTO public.store_subaccount_operations(request_id,store_id,actor_id,kind,fields,target_uid,state)
        VALUES(p_request,p_store,actor,p_kind,p_fields,p_fields->>'uid','PREPARED') RETURNING * INTO entry;
    ELSIF p_kind='STATUS' THEN
      IF jsonb_typeof(p_fields) IS DISTINCT FROM 'object' OR
        (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(p_fields) k) IS DISTINCT FROM ARRAY['staffId','status']::text[] OR
        p_fields->>'staffId' !~ '^[1-9][0-9]*$' OR p_fields->>'status' NOT IN ('ACTIVE','ARCHIVED') THEN RAISE EXCEPTION 'SUBACCOUNT_INVALID'; END IF;
      SELECT a.* INTO target FROM public.store_subaccounts b JOIN public.staff_accounts a ON a.id=b.staff_account_id
        WHERE b.store_id=p_store AND a.id=(p_fields->>'staffId')::bigint AND a.role_code='store' FOR UPDATE OF a;
      IF target.id IS NULL THEN RAISE EXCEPTION 'SUBACCOUNT_NOT_FOUND'; END IF;
      IF p_fields->>'status'='ACTIVE' AND store_state<>'ACTIVE' THEN RAISE EXCEPTION 'SUBACCOUNT_STORE_ARCHIVED'; END IF;
      INSERT INTO public.store_subaccount_operations(request_id,store_id,actor_id,kind,fields,target_uid,target_staff_id,before_status,state,completed_at)
        VALUES(p_request,p_store,actor,p_kind,p_fields,target.auth_uid,target.id,target.account_status,
          CASE WHEN target.account_status=p_fields->>'status' THEN 'COMPLETED' ELSE 'PREPARED' END,
          CASE WHEN target.account_status=p_fields->>'status' THEN clock_timestamp() END) RETURNING * INTO entry;
    ELSE RAISE EXCEPTION 'SUBACCOUNT_INVALID'; END IF;
    RETURN to_jsonb(entry);
  END IF;
  IF entry.request_id IS NULL THEN RAISE EXCEPTION 'SUBACCOUNT_NOT_FOUND'; END IF;
  IF entry.state IN ('COMPLETED','FAILED') THEN RETURN to_jsonb(entry); END IF;
  IF p_phase='CLAIM' THEN
    IF entry.state<>'PREPARED' THEN RETURN to_jsonb(entry)||jsonb_build_object('claimed',false); END IF;
    UPDATE public.store_subaccount_operations SET state='APPLYING' WHERE request_id=p_request RETURNING * INTO entry;
    RETURN to_jsonb(entry)||jsonb_build_object('claimed',true);
  ELSIF p_phase='FAIL' THEN
    IF entry.state<>'PREPARED' THEN RAISE EXCEPTION 'SUBACCOUNT_PENDING'; END IF;
    UPDATE public.store_subaccount_operations SET state='FAILED',completed_at=clock_timestamp() WHERE request_id=p_request RETURNING * INTO entry;
    RETURN to_jsonb(entry);
  ELSIF p_phase='COMPLETE' THEN
    IF entry.state<>'APPLYING' THEN RAISE EXCEPTION 'SUBACCOUNT_PENDING'; END IF;
    IF (entry.kind='CREATE' OR entry.fields->>'status'='ACTIVE') AND store_state<>'ACTIVE' THEN RAISE EXCEPTION 'SUBACCOUNT_STORE_ARCHIVED'; END IF;
    -- Marking completed and business writes are one transaction; the pending
    -- guards see completion only inside this transaction until commit.
    UPDATE public.store_subaccount_operations SET state='COMPLETED',completed_at=clock_timestamp(),completed_txid=txid_current() WHERE request_id=p_request;
    IF entry.kind='CREATE' THEN
      INSERT INTO public.staff_accounts(auth_uid,phone,staff_name,role_code,account_status,password_initialized_at,password_change_required)
        VALUES(entry.target_uid,entry.fields->>'phone',entry.fields->>'name','store','ACTIVE',clock_timestamp(),true) RETURNING * INTO target;
      INSERT INTO public.store_subaccounts(staff_account_id,store_id,created_by) VALUES(target.id,p_store,actor);
      INSERT INTO public.credential_events(target_staff_account_id,actor_staff_account_id,event_type) VALUES(target.id,actor,'ACCOUNT_CREATED');
      UPDATE public.store_subaccount_operations SET target_staff_id=target.id WHERE request_id=p_request;
    ELSE
      SELECT * INTO target FROM public.staff_accounts WHERE id=entry.target_staff_id FOR UPDATE;
      IF target.account_status<>entry.before_status OR target.auth_uid<>entry.target_uid OR
        NOT EXISTS(SELECT 1 FROM public.store_subaccounts WHERE staff_account_id=target.id AND store_id=p_store) THEN RAISE EXCEPTION 'SUBACCOUNT_STALE'; END IF;
      UPDATE public.staff_accounts SET account_status=entry.fields->>'status',updated_at=clock_timestamp() WHERE id=target.id;
    END IF;
    SELECT * INTO entry FROM public.store_subaccount_operations WHERE request_id=p_request;
    RETURN to_jsonb(entry);
  END IF;
  RAISE EXCEPTION 'SUBACCOUNT_INVALID';
END $$;

CREATE FUNCTION public.guard_store_subaccount_v102() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=public,pg_temp AS $$ BEGIN
  IF TG_TABLE_NAME='store_subaccounts' THEN
    IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'SUBACCOUNT_BINDING_IMMUTABLE'; END IF;
    IF NOT EXISTS(SELECT 1 FROM public.staff_accounts WHERE id=NEW.staff_account_id AND role_code='store') OR
      EXISTS(SELECT 1 FROM public.stores WHERE store_account_id=NEW.staff_account_id) THEN RAISE EXCEPTION 'SUBACCOUNT_INVALID'; END IF;
  ELSIF TG_TABLE_NAME='stores' THEN
    IF NEW.store_account_id IS DISTINCT FROM OLD.store_account_id AND
      EXISTS(SELECT 1 FROM public.store_subaccounts WHERE staff_account_id=NEW.store_account_id) THEN RAISE EXCEPTION 'SUBACCOUNT_PRIMARY_CONFLICT'; END IF;
  ELSIF TG_TABLE_NAME='store_contacts' THEN
    IF EXISTS(SELECT 1 FROM public.store_subaccount_operations WHERE kind='CREATE' AND fields->>'phone'=NEW.contact_phone AND state IN ('PREPARED','APPLYING')) THEN RAISE EXCEPTION 'SUBACCOUNT_PHONE_TAKEN'; END IF;
  ELSE
    IF TG_OP='INSERT' THEN
      IF EXISTS(SELECT 1 FROM public.store_subaccount_operations WHERE kind='CREATE' AND state IN ('PREPARED','APPLYING')
        AND (target_uid=NEW.auth_uid OR fields->>'phone'=NEW.phone)) THEN RAISE EXCEPTION 'SUBACCOUNT_PENDING'; END IF;
      RETURN NEW;
    END IF;
    IF EXISTS(SELECT 1 FROM public.store_subaccounts WHERE staff_account_id=OLD.id) THEN
      IF ROW(NEW.phone,NEW.staff_name) IS DISTINCT FROM ROW(OLD.phone,OLD.staff_name) THEN RAISE EXCEPTION 'SUBACCOUNT_BINDING_IMMUTABLE'; END IF;
      IF NEW.account_status IS DISTINCT FROM OLD.account_status AND NOT EXISTS(
        SELECT 1 FROM public.store_subaccount_operations WHERE target_staff_id=OLD.id AND kind='STATUS' AND state='COMPLETED'
          AND target_uid=OLD.auth_uid AND before_status=OLD.account_status AND fields->>'status'=NEW.account_status AND completed_txid=txid_current()) THEN RAISE EXCEPTION 'SUBACCOUNT_PENDING'; END IF;
    END IF;
    IF NEW.auth_uid IS DISTINCT FROM OLD.auth_uid OR NEW.role_code IS DISTINCT FROM OLD.role_code THEN
      IF EXISTS(SELECT 1 FROM public.store_subaccounts WHERE staff_account_id=OLD.id) THEN RAISE EXCEPTION 'SUBACCOUNT_BINDING_IMMUTABLE'; END IF;
    END IF;
    IF NEW.account_status IS DISTINCT FROM OLD.account_status AND EXISTS(
      SELECT 1 FROM public.store_subaccount_operations WHERE target_staff_id=OLD.id AND kind='STATUS' AND state IN ('PREPARED','APPLYING')) THEN RAISE EXCEPTION 'SUBACCOUNT_PENDING'; END IF;
    IF NEW.phone IS DISTINCT FROM OLD.phone AND EXISTS(
      SELECT 1 FROM public.store_subaccount_operations WHERE kind='CREATE' AND fields->>'phone'=NEW.phone AND state IN ('PREPARED','APPLYING')) THEN RAISE EXCEPTION 'SUBACCOUNT_PHONE_TAKEN'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER store_subaccount_binding_guard_v102 BEFORE INSERT OR UPDATE OR DELETE ON public.store_subaccounts FOR EACH ROW EXECUTE FUNCTION public.guard_store_subaccount_v102();
CREATE TRIGGER store_subaccount_primary_guard_v102 BEFORE UPDATE ON public.stores FOR EACH ROW EXECUTE FUNCTION public.guard_store_subaccount_v102();
CREATE TRIGGER store_subaccount_status_guard_v102 BEFORE INSERT OR UPDATE ON public.staff_accounts FOR EACH ROW EXECUTE FUNCTION public.guard_store_subaccount_v102();
CREATE TRIGGER store_subaccount_contact_guard_v102 BEFORE INSERT OR UPDATE ON public.store_contacts FOR EACH ROW EXECUTE FUNCTION public.guard_store_subaccount_v102();
CREATE FUNCTION public.guard_store_phone_reservation_v102() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=public,pg_temp AS $$ DECLARE phone text; BEGIN
  IF TG_TABLE_NAME='store_profile_changes' THEN phone:=NEW.after_profile->>'contactPhone';
  ELSIF NEW.kind='CREATE' THEN phone:=NEW.fields->>'phone'; END IF;
  IF phone IS NULL THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('store-phone:'||phone,0));
  IF TG_TABLE_NAME='store_profile_changes' THEN
    IF EXISTS(SELECT 1 FROM public.store_subaccount_operations WHERE kind='CREATE' AND fields->>'phone'=phone AND state IN ('PREPARED','APPLYING')) THEN RAISE EXCEPTION 'STORE_EDIT_PHONE_TAKEN'; END IF;
  ELSE
    IF EXISTS(SELECT 1 FROM public.store_profile_changes WHERE after_profile->>'contactPhone'=phone AND state IN ('PREPARED','APPLYING')) THEN RAISE EXCEPTION 'SUBACCOUNT_PHONE_TAKEN'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER store_profile_phone_reservation_v102 BEFORE INSERT ON public.store_profile_changes FOR EACH ROW EXECUTE FUNCTION public.guard_store_phone_reservation_v102();
CREATE TRIGGER store_subaccount_phone_reservation_v102 BEFORE INSERT ON public.store_subaccount_operations FOR EACH ROW EXECUTE FUNCTION public.guard_store_phone_reservation_v102();
REVOKE ALL ON FUNCTION public.guard_store_phone_reservation_v102() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.can_manage_store_subaccounts_v102(text,bigint),public.store_subaccount_operation_v102(text,bigint,text,text,text,jsonb),public.guard_store_subaccount_v102() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.can_manage_store_subaccounts_v102(text,bigint),public.store_subaccount_operation_v102(text,bigint,text,text,text,jsonb) TO service_role;
COMMIT;
