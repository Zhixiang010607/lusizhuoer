-- Pending REFUND rows are the holds. No second ledger or balance backfill.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
LOCK TABLE public.recharge_records, public.verification_records,
 public.verification_ble_qualifications IN SHARE ROW EXCLUSIVE MODE;
DO $$
BEGIN
 IF EXISTS(SELECT FROM public.recharge_records WHERE recharge_type='REFUND' AND record_status='PENDING') THEN
  RAISE EXCEPTION 'Review existing pending refunds before installing SQL 117';
 END IF;
 IF to_regprocedure('public.reserve_verification_ble_units(bigint)') IS NULL OR
    to_regprocedure('public.guard_customer_order_store_v115()') IS NULL THEN
  RAISE EXCEPTION 'SQL 072 and 115 are required';
 END IF;
END $$;

CREATE INDEX pending_refunds_v117 ON public.recharge_records(customer_id,product_id)
 INCLUDE (unit_count) WHERE recharge_type='REFUND' AND record_status='PENDING';

-- All writers serialize on the same customer as SQL 063, 072 and 115.
-- Read the holds AFTER locking, in a fresh READ COMMITTED snapshot. Never
-- lock a second application or qualification while holding the customer.
CREATE FUNCTION public.guard_frozen_units_v117() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
 customer_key bigint := NEW.customer_id;
 product_key bigint := NEW.product_id;
 frozen bigint;
 booked bigint;
 remaining bigint;
 requested bigint := 0;
 own_key text;
BEGIN
 IF TG_TABLE_NAME='verification_records' THEN
  IF TG_OP='UPDATE' AND OLD.record_status='APPROVED' THEN RETURN NEW; END IF;
  requested := NEW.unit_count;
  IF NEW.verification_type='NORMAL' THEN own_key := NEW.idempotency_key; END IF;
 ELSIF TG_TABLE_NAME='verification_ble_qualifications' THEN
  requested := NEW.unit_count;
  own_key := NEW.idempotency_key;
 END IF;

 PERFORM 1 FROM public.customers WHERE id=customer_key FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'customer does not exist' USING ERRCODE='23503'; END IF;
 -- AFTER INSERT sees the new hold, BEFORE approval still sees it as pending.
 -- ON CONFLICT DO NOTHING never creates or validates a second hold.
 SELECT COALESCE(sum(r.unit_count),0) INTO frozen FROM public.recharge_records r
  WHERE r.customer_id=customer_key AND r.product_id=product_key
    AND r.recharge_type='REFUND' AND r.record_status='PENDING';
 IF frozen=0 AND TG_TABLE_NAME='verification_ble_qualifications' THEN RETURN NEW; END IF;

 SELECT COALESCE(sum(q.unit_count),0) INTO booked
 FROM public.verification_ble_qualifications q
 LEFT JOIN public.verification_ble_authorizations a ON a.qualification_id=q.id
 WHERE q.customer_id=customer_key AND q.product_id=product_key AND q.verification_type='NORMAL'
   AND q.verification_id IS NULL AND q.units_reserved_at IS NOT NULL
   AND (own_key IS NULL OR q.idempotency_key IS DISTINCT FROM own_key)
   AND ((q.qualification_status NOT IN ('COMPLETED','EXPIRED','CANCELLED') AND q.expires_at>clock_timestamp())
        OR a.authorization_status='DEVICE_WORKING'
        OR (a.authorization_status='ISSUED' AND a.expires_at>clock_timestamp()))
   AND NOT EXISTS (SELECT FROM public.verification_records v
     WHERE v.idempotency_key=q.idempotency_key AND v.customer_id=customer_key
       AND v.product_id=product_key AND v.verification_type='NORMAL' AND v.record_status='APPROVED');
 IF frozen+booked=0 THEN RETURN NEW; END IF;
 SELECT b.remaining_count INTO remaining FROM public.customer_product_balances b
  WHERE b.customer_id=customer_key AND b.product_id=product_key;
 IF TG_TABLE_NAME='recharge_records' THEN
  -- Also verify the underlying ledger, including when a balance cache is stale.
  remaining := LEAST(COALESCE(remaining,0),
   (SELECT COALESCE(sum(CASE WHEN recharge_type='NEW' THEN unit_count ELSE -unit_count END),0)
    FROM public.recharge_records WHERE customer_id=customer_key AND product_id=product_key AND record_status='APPROVED')
   - (SELECT COALESCE(sum(unit_count),0) FROM public.verification_records WHERE customer_id=customer_key
       AND product_id=product_key AND verification_type IN ('NORMAL','SUPPLEMENT') AND record_status='APPROVED'));
 END IF;
 IF COALESCE(remaining,0)<frozen+booked+requested THEN
  IF TG_TABLE_NAME='recharge_records' THEN
   RAISE EXCEPTION 'REFUND_AVAILABLE_UNITS_EXCEEDED' USING ERRCODE='23514';
  ELSIF TG_TABLE_NAME='verification_ble_qualifications' THEN
   RAISE EXCEPTION 'insufficient purchased units for BLE authorization' USING ERRCODE='23514';
  ELSE
   RAISE EXCEPTION 'insufficient purchased units for paid verification' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_frozen_units_v117() FROM PUBLIC,anon,authenticated,service_role;

CREATE TRIGGER refund_create_v117 AFTER INSERT ON public.recharge_records
 FOR EACH ROW WHEN (NEW.recharge_type='REFUND' AND NEW.record_status='PENDING')
 EXECUTE FUNCTION public.guard_frozen_units_v117();
CREATE TRIGGER refund_approve_v117 BEFORE UPDATE OF record_status ON public.recharge_records
 FOR EACH ROW WHEN (OLD.record_status='PENDING' AND NEW.recharge_type='REFUND' AND NEW.record_status='APPROVED')
 EXECUTE FUNCTION public.guard_frozen_units_v117();
CREATE TRIGGER paid_units_v117 BEFORE INSERT OR UPDATE OF record_status ON public.verification_records
 FOR EACH ROW WHEN (NEW.verification_type IN ('NORMAL','SUPPLEMENT') AND NEW.record_status='APPROVED')
 EXECUTE FUNCTION public.guard_frozen_units_v117();
CREATE TRIGGER reserved_units_v117 BEFORE UPDATE OF units_reserved_at ON public.verification_ble_qualifications
 FOR EACH ROW WHEN (NEW.verification_type='NORMAL' AND OLD.units_reserved_at IS NULL AND NEW.units_reserved_at IS NOT NULL)
 EXECUTE FUNCTION public.guard_frozen_units_v117();
COMMIT;
