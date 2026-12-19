-- One public application. The first item and its sibling ledger entries stay
-- in recharge_records so all existing per-product balance readers still agree.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
ALTER TABLE public.recharge_records
 ADD COLUMN parent_recharge_id bigint REFERENCES public.recharge_records(id),
 ADD COLUMN order_items jsonb,
 ADD COLUMN order_units integer,
 ADD COLUMN order_summary text,
 ADD CONSTRAINT recharge_group_shape_v121 CHECK (
  (order_items IS NULL AND order_units IS NULL AND order_summary IS NULL)
  OR (order_items IS NOT NULL AND parent_recharge_id IS NULL AND recharge_type='NEW'
      AND jsonb_typeof(order_items)='array' AND jsonb_array_length(order_items)>=2
      AND order_units IS NOT NULL AND order_summary IS NOT NULL));
CREATE UNIQUE INDEX recharge_group_item_v121 ON public.recharge_records(parent_recharge_id,product_id)
 WHERE parent_recharge_id IS NOT NULL;

CREATE FUNCTION public.guard_recharge_items_v121() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE root public.recharge_records%ROWTYPE; n integer; snapshots jsonb; total integer; summary text;
BEGIN
 IF TG_OP='UPDATE' AND
   ROW(NEW.parent_recharge_id,NEW.order_items,NEW.order_units,NEW.order_summary) IS DISTINCT FROM
   ROW(OLD.parent_recharge_id,OLD.order_items,OLD.order_units,OLD.order_summary) THEN
   RAISE EXCEPTION 'RECHARGE_ITEMS_IMMUTABLE' USING ERRCODE='23514';
 END IF;
 IF NEW.parent_recharge_id IS NOT NULL THEN
   -- A ledger entry cannot be created or reviewed separately.
   IF pg_trigger_depth()<2 THEN RAISE EXCEPTION 'RECHARGE_REVIEW_ROOT_ONLY' USING ERRCODE='23514'; END IF;
   SELECT * INTO root FROM public.recharge_records WHERE id=NEW.parent_recharge_id;
   IF NOT FOUND OR root.order_items IS NULL OR NEW.order_items IS NOT NULL
      OR NEW.product_id=root.product_id OR NEW.idempotency_key IS NOT NULL
      OR ROW(NEW.recharge_type,NEW.customer_id,NEW.store_id,NEW.teacher_id,NEW.submitted_by_account_id,
             NEW.submitted_at,NEW.record_status,NEW.reviewed_by_account_id,NEW.reviewed_at,NEW.review_note,NEW.message)
         IS DISTINCT FROM ROW(root.recharge_type,root.customer_id,root.store_id,root.teacher_id,root.submitted_by_account_id,
             root.submitted_at,root.record_status,root.reviewed_by_account_id,root.reviewed_at,root.review_note,root.message)
      OR NOT (root.order_items @> jsonb_build_array(jsonb_build_object('productId',NEW.product_id::text,'unitCount',NEW.unit_count)))
   THEN RAISE EXCEPTION 'RECHARGE_ITEM_MISMATCH' USING ERRCODE='23514'; END IF;
   RETURN NEW;
 END IF;
 IF TG_OP='UPDATE' OR NEW.order_items IS NULL THEN RETURN NEW; END IF;
 IF NEW.recharge_type<>'NEW' OR NEW.record_status<>'PENDING' OR NULLIF(NEW.idempotency_key,'') IS NULL
    OR jsonb_typeof(NEW.order_items)<>'array' OR jsonb_array_length(NEW.order_items) NOT BETWEEN 2 AND 100
    OR NEW.order_items->0->>'productId' IS DISTINCT FROM NEW.product_id::text
    OR NEW.order_items->0->'unitCount' IS DISTINCT FROM to_jsonb(NEW.unit_count)
    OR EXISTS (SELECT FROM jsonb_array_elements(NEW.order_items) e WHERE
      coalesce(e->>'productId','') !~ '^[1-9][0-9]{0,18}$'
      OR jsonb_typeof(e->'unitCount') IS DISTINCT FROM 'number'
      OR coalesce(e->>'unitCount','') !~ '^[1-9][0-9]{0,2}$')
 THEN RAISE EXCEPTION 'INVALID_RECHARGE_ITEMS' USING ERRCODE='23514'; END IF;
 PERFORM 1 FROM public.products p WHERE p.id IN
   (SELECT (e->>'productId')::bigint FROM jsonb_array_elements(NEW.order_items) e)
   ORDER BY p.id FOR SHARE;
 SELECT count(DISTINCT p.id),sum((e->>'unitCount')::integer),
        jsonb_agg(jsonb_build_object('productId',p.id::text,'productCode',p.product_code,
          'productName',p.product_name,'unitCount',e->'unitCount') ORDER BY pos),
        string_agg(p.product_name||' × '||(e->>'unitCount')||'次','、' ORDER BY pos)
   INTO n,total,snapshots,summary
   FROM jsonb_array_elements(NEW.order_items) WITH ORDINALITY items(e,pos)
   JOIN public.products p ON p.id=(e->>'productId')::bigint AND p.product_status='ACTIVE';
 IF n<>jsonb_array_length(NEW.order_items) THEN
  RAISE EXCEPTION 'DUPLICATE_OR_INACTIVE_RECHARGE_PRODUCT' USING ERRCODE='23514';
 END IF;
 NEW.order_items:=snapshots;
 NEW.order_units:=total;
 NEW.order_summary:=summary;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_recharge_items_v121 BEFORE INSERT OR UPDATE ON public.recharge_records
 FOR EACH ROW EXECUTE FUNCTION public.guard_recharge_items_v121();

CREATE FUNCTION public.apply_recharge_items_v121() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE affected integer;
BEGIN
 IF TG_OP='INSERT' THEN
   -- Internal lines have their own deterministic codes and consume no public order numbers.
   INSERT INTO public.recharge_records
     (parent_recharge_id,recharge_code,recharge_type,store_id,teacher_id,customer_id,product_id,unit_count,
      record_status,submitted_by_account_id,submitted_at,message)
   SELECT NEW.id,'RI'||NEW.id::text||'-'||pos::text,'NEW',NEW.store_id,NEW.teacher_id,NEW.customer_id,(e->>'productId')::bigint,
          (e->>'unitCount')::integer,'PENDING',NEW.submitted_by_account_id,NEW.submitted_at,NEW.message
   FROM jsonb_array_elements(NEW.order_items) WITH ORDINALITY items(e,pos) WHERE pos>1 ORDER BY pos;
 ELSIF NEW.record_status IS DISTINCT FROM OLD.record_status THEN
   IF OLD.record_status<>'PENDING' OR NEW.record_status NOT IN ('APPROVED','REJECTED') THEN
    RAISE EXCEPTION 'INVALID_RECHARGE_GROUP_REVIEW' USING ERRCODE='23514';
   END IF;
   PERFORM 1 FROM public.customers WHERE id=NEW.customer_id FOR UPDATE;
   UPDATE public.recharge_records SET record_status=NEW.record_status,reviewed_at=NEW.reviewed_at,
     reviewed_by_account_id=NEW.reviewed_by_account_id,review_note=NEW.review_note,updated_at=NEW.updated_at
     WHERE parent_recharge_id=NEW.id AND record_status='PENDING';
 ELSE RETURN NEW;
 END IF;
 GET DIAGNOSTICS affected = ROW_COUNT;
 IF affected<>jsonb_array_length(NEW.order_items)-1 THEN
   RAISE EXCEPTION 'INCOMPLETE_RECHARGE_GROUP' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER apply_recharge_items_v121 AFTER INSERT OR UPDATE OF record_status ON public.recharge_records
 FOR EACH ROW WHEN (NEW.order_items IS NOT NULL) EXECUTE FUNCTION public.apply_recharge_items_v121();
REVOKE ALL ON FUNCTION public.guard_recharge_items_v121(),public.apply_recharge_items_v121()
 FROM PUBLIC,anon,authenticated,service_role;

DROP TRIGGER enqueue_recharge_review_sms ON public.recharge_records;
CREATE TRIGGER enqueue_recharge_review_sms AFTER INSERT ON public.recharge_records
 FOR EACH ROW WHEN (NEW.parent_recharge_id IS NULL) EXECUTE FUNCTION public.enqueue_hq_review_sms_v96();

-- Only wake recipients of the committed application. Existing v96 workers
-- share these same leases while the old trigger is being retired.
CREATE FUNCTION public.claim_review_event_v121(p_kind text,p_source bigint,p_token text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE job public.hq_review_sms_outbox%ROWTYPE;
BEGIN
  IF p_token !~ '^[a-f0-9]{32}$' OR p_token IS NULL THEN RAISE EXCEPTION 'SMS_INVALID_LEASE'; END IF;
  -- A crashed sender may already have delivered. Never automatically resend it.
  UPDATE public.hq_review_sms_outbox SET status='UNKNOWN',updated_at=clock_timestamp(),provider_code='SENDER_INTERRUPTED'
   WHERE status='SENDING' AND lease_until<clock_timestamp();
  UPDATE public.hq_review_sms_outbox SET status='PENDING',lease_token=NULL,lease_until=NULL,updated_at=clock_timestamp()
   WHERE status='CLAIMED' AND lease_until<clock_timestamp() AND attempt_count=0;
  -- Bound each call, even if many accounts have opted out or jobs have expired.
  SELECT * INTO job FROM public.hq_review_sms_outbox WHERE status='PENDING' AND category=p_kind AND source_record_id=p_source ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF NOT public.hq_review_sms_eligible_v96(job.id) THEN
    UPDATE public.hq_review_sms_outbox SET status='CANCELLED',updated_at=clock_timestamp() WHERE id=job.id;
    RETURN jsonb_build_object('skipped',true);
  END IF;
  UPDATE public.hq_review_sms_outbox SET status='CLAIMED',lease_token=p_token,lease_until=clock_timestamp()+interval '2 minutes',updated_at=clock_timestamp() WHERE id=job.id;
  RETURN jsonb_build_object('id',job.id::text,'category',job.category,'phone',job.phone_snapshot);
END;
$$;

REVOKE ALL ON FUNCTION public.claim_review_event_v121(text,bigint,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_review_event_v121(text,bigint,text) TO service_role;
COMMIT;
