-- One-time, explicitly authorized replacement. Run only through the full backup gate.
-- Prerequisite: 4 independently copied and byte-verified private source LOGOs.
-- No mode column, runtime/protocol change, CASCADE, trigger disable or unrelated write.
BEGIN;
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '60s';
LOCK TABLE public.products, public.teacher_product_experience_quotas,
  public.teacher_experience_quota_configuration_events,
  public.teacher_experience_quota_resets, public.verification_ble_qualifications,
  public.verification_ble_authorizations IN SHARE ROW EXCLUSIVE MODE;
DO $replace$
DECLARE
  original public.products%ROWTYPE;
  replacement public.products%ROWTYPE;
  item record;
  dependency record;
  n bigint;
  other_products jsonb;
  other_quotas jsonb;
  other_events jsonb;
  other_resets jsonb;
  other_qualifications jsonb;
  names text[] := ARRAY[
    '肌肉抗衰','胶原抗衰','筋膜抗衰','综合抗衰'];
BEGIN
  SELECT * INTO STRICT original FROM public.products WHERE product_name='海洋之蕴';
  IF original.product_status<>'ACTIVE'
    OR md5(to_jsonb(original)::text)<>'6dd8d3fef8910a55e8a61f89ec100514' THEN
    RAISE EXCEPTION 'HYZY99_SOURCE_CHANGED';
  END IF;
  IF EXISTS(SELECT 1 FROM public.products WHERE product_name=ANY(
      ARRAY(SELECT '海洋之韵-'||name FROM unnest(names) name)))
    OR EXISTS(SELECT 1 FROM public.products WHERE idempotency_key LIKE 'hyzy4-20261203-%') THEN
    RAISE EXCEPTION 'HYZY99_TARGET_ALREADY_EXISTS';
  END IF;
  IF (SELECT count(*) FROM public.teacher_product_experience_quotas WHERE product_id=original.id)<>1
    OR (SELECT count(*) FROM public.teacher_experience_quota_configuration_events WHERE product_id=original.id)<>3 THEN
    RAISE EXCEPTION 'HYZY99_CONFIGURATION_INVENTORY_CHANGED';
  END IF;
  -- Only the two fingerprinted, automatic, unused configuration rollovers.
  IF (SELECT jsonb_agg(md5(to_jsonb(r)::text) ORDER BY r.id)
      FROM public.teacher_experience_quota_resets r
      JOIN public.teacher_product_experience_quotas q ON q.id=r.quota_id
      WHERE q.product_id=original.id) IS DISTINCT FROM '["b92dfc471912e3fbeb3b2036333eeb4a","66ed54835b9901935b1a7b32bf91ac8d"]'::jsonb
    OR EXISTS(SELECT 1 FROM public.teacher_experience_quota_resets r
      JOIN public.teacher_product_experience_quotas q ON q.id=r.quota_id
      WHERE q.product_id=original.id AND (r.reset_by_account_id IS NOT NULL OR r.available_before_count<>r.monthly_allowance))
    OR EXISTS(SELECT 1 FROM public.teacher_product_experience_quotas q WHERE q.product_id=original.id
      AND (q.used_count<>0 OR q.manual_recharge_count<>0 OR q.available_count<>q.monthly_allowance)) THEN
    RAISE EXCEPTION 'HYZY99_RESET_CONFIGURATION_CHANGED';
  END IF;
  -- Refuse newly appeared business history instead of deleting or moving it.
  FOR dependency IN
    SELECT c.conrelid::regclass AS rel,a.attname AS col
    FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1]
    WHERE c.contype='f' AND c.confrelid='public.products'::regclass
      AND c.conrelid NOT IN ('public.teacher_product_experience_quotas'::regclass,
                            'public.teacher_experience_quota_configuration_events'::regclass,
                            'public.verification_ble_qualifications'::regclass)
  LOOP
    EXECUTE format('SELECT count(*) FROM %s WHERE %I=$1',dependency.rel,dependency.col)
      INTO n USING original.id;
    IF n<>0 THEN RAISE EXCEPTION 'HYZY99_BUSINESS_DEPENDENCY_EXISTS: %',dependency.rel; END IF;
  END LOOP;
  FOR dependency IN
    SELECT c.conrelid::regclass AS rel,a.attname AS col
    FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1]
    WHERE c.contype='f' AND c.confrelid='public.teacher_product_experience_quotas'::regclass
      AND c.conrelid NOT IN ('public.teacher_experience_quota_configuration_events'::regclass,
                            'public.teacher_experience_quota_resets'::regclass)
  LOOP
    EXECUTE format('SELECT count(*) FROM %s WHERE %I IN (SELECT id FROM public.teacher_product_experience_quotas WHERE product_id=$1)',dependency.rel,dependency.col)
      INTO n USING original.id;
    IF n<>0 THEN RAISE EXCEPTION 'HYZY99_QUOTA_HISTORY_EXISTS: %',dependency.rel; END IF;
  END LOOP;
  IF (SELECT count(*) FROM public.verification_ble_qualifications WHERE product_id=original.id)<>1
    OR NOT EXISTS(SELECT 1 FROM public.verification_ble_qualifications q WHERE q.product_id=original.id
      AND md5(to_jsonb(q)::text)='9707e49ee7692431cdef3f6e2a53e738'
      AND q.expires_at<now() AND q.qualification_status='PENDING' AND q.verification_id IS NULL) THEN
    RAISE EXCEPTION 'HYZY99_EXPIRED_UNUSED_QUALIFICATION_CHANGED';
  END IF;
  FOR dependency IN
    SELECT c.conrelid::regclass AS rel,a.attname AS col
    FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1]
    WHERE c.contype='f' AND c.confrelid='public.verification_ble_qualifications'::regclass
  LOOP
    EXECUTE format('SELECT count(*) FROM %s WHERE %I IN (SELECT id FROM public.verification_ble_qualifications WHERE product_id=$1)',dependency.rel,dependency.col)
      INTO n USING original.id;
    IF n<>0 THEN RAISE EXCEPTION 'HYZY99_AUTHORIZATION_HISTORY_EXISTS: %',dependency.rel; END IF;
  END LOOP;
  IF EXISTS(SELECT 1 FROM public.teacher_experience_quota_configuration_events e
    WHERE e.product_id=original.id AND NOT EXISTS(
      SELECT 1 FROM public.teacher_product_experience_quotas q WHERE q.id=e.quota_id AND q.product_id=original.id)) THEN
    RAISE EXCEPTION 'HYZY99_CONFIGURATION_LINK_MISMATCH';
  END IF;
  SELECT jsonb_agg(to_jsonb(p) ORDER BY id) INTO other_products FROM public.products p WHERE id<>original.id;
  SELECT jsonb_agg(to_jsonb(q) ORDER BY id) INTO other_quotas FROM public.teacher_product_experience_quotas q WHERE product_id<>original.id;
  SELECT jsonb_agg(to_jsonb(e) ORDER BY id) INTO other_events FROM public.teacher_experience_quota_configuration_events e WHERE product_id<>original.id;
  SELECT jsonb_agg(to_jsonb(r) ORDER BY id) INTO other_resets FROM public.teacher_experience_quota_resets r
    WHERE quota_id NOT IN(SELECT id FROM public.teacher_product_experience_quotas WHERE product_id=original.id);
  SELECT jsonb_agg(to_jsonb(q) ORDER BY id) INTO other_qualifications FROM public.verification_ble_qualifications q WHERE product_id<>original.id;
  FOR item IN SELECT name,ord FROM unnest(names) WITH ORDINALITY AS t(name,ord) ORDER BY ord LOOP
    replacement:=original;
    replacement.id:=nextval(pg_get_serial_sequence('public.products','id'));
    replacement.product_code:=public.next_product_code();
    replacement.product_name:='海洋之韵-'||item.name;
    replacement.idempotency_key:='hyzy4-20261203-'||lpad(item.ord::text,2,'0');
    replacement.created_at:=now();
    replacement.updated_at:=now();
    replacement.receipt_logo_file_id:=regexp_replace(original.receipt_logo_file_id,'[^/]+$',
      'haiyangzhiyun-4-20261203-'||lpad(item.ord::text,2,'0')||'.jpg');
    INSERT INTO public.products OVERRIDING SYSTEM VALUE SELECT (replacement).*;
    IF (SELECT to_jsonb(p)-ARRAY['id','product_code','product_name','idempotency_key','created_at','updated_at','receipt_logo_file_id']
        FROM public.products p WHERE id=replacement.id)
      IS DISTINCT FROM to_jsonb(original)-ARRAY['id','product_code','product_name','idempotency_key','created_at','updated_at','receipt_logo_file_id'] THEN
      RAISE EXCEPTION 'HYZY99_CONFIGURATION_COPY_MISMATCH';
    END IF;
  END LOOP;
  DELETE FROM public.verification_ble_qualifications WHERE product_id=original.id;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'HYZY99_QUALIFICATION_DELETE_COUNT'; END IF;
  DELETE FROM public.teacher_experience_quota_resets WHERE quota_id IN(
    SELECT id FROM public.teacher_product_experience_quotas WHERE product_id=original.id);
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>2 THEN RAISE EXCEPTION 'HYZY99_RESET_DELETE_COUNT'; END IF;
  DELETE FROM public.teacher_experience_quota_configuration_events WHERE product_id=original.id;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>3 THEN RAISE EXCEPTION 'HYZY99_EVENT_DELETE_COUNT'; END IF;
  DELETE FROM public.teacher_product_experience_quotas WHERE product_id=original.id;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'HYZY99_QUOTA_DELETE_COUNT'; END IF;
  DELETE FROM public.products WHERE id=original.id AND product_name='海洋之蕴';
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'HYZY99_PROJECT_DELETE_COUNT'; END IF;
  IF other_products IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM public.products p WHERE idempotency_key NOT LIKE 'hyzy4-20261203-%' OR idempotency_key IS NULL)
    OR other_quotas IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(q) ORDER BY id) FROM public.teacher_product_experience_quotas q)
    OR other_events IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(e) ORDER BY id) FROM public.teacher_experience_quota_configuration_events e)
    OR other_resets IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM public.teacher_experience_quota_resets r)
    OR other_qualifications IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(q) ORDER BY id) FROM public.verification_ble_qualifications q) THEN
    RAISE EXCEPTION 'HYZY99_UNRELATED_PROJECT_OR_CONFIGURATION_CHANGED';
  END IF;
  IF (SELECT count(*) FROM public.products WHERE idempotency_key LIKE 'hyzy4-20261203-%' AND product_status='ACTIVE')<>4 THEN
    RAISE EXCEPTION 'HYZY99_NEW_PROJECT_COUNT';
  END IF;
END
$replace$;
COMMIT;
