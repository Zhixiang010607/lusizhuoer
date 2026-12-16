-- Permit active store subaccounts to transfer only their bound store's customers.
-- Do not replace the transfer writer, order guards, ledgers, histories or clients.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SELECT 'public.store_account_bindings_v102'::regclass,
 'public.can_transfer_customer_v118(text,bigint,bigint,bigint)'::regprocedure;
CREATE OR REPLACE FUNCTION public.can_transfer_customer_v118(p_uid text,p_customer bigint,p_source bigint,p_brand bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.staff_accounts a
 JOIN public.customers c ON c.id=p_customer
 JOIN public.stores s ON s.id=p_source AND s.store_status='ACTIVE'
 JOIN public.distributor_store_assignments x ON x.store_id=s.id AND x.distributor_id=p_brand
 JOIN public.staff_accounts brand ON brand.id=x.distributor_id AND brand.role_code='distributor' AND brand.account_status='ACTIVE'
 LEFT JOIN public.teachers t ON t.staff_account_id=a.id AND t.teacher_status='ACTIVE'
 WHERE a.auth_uid=p_uid AND a.account_status='ACTIVE' AND (
  a.role_code='hq'
  OR (a.role_code='store' AND EXISTS(SELECT 1 FROM public.store_account_bindings_v102 binding
   WHERE binding.staff_account_id=a.id AND binding.store_id=p_source))
  OR (a.role_code='distributor' AND a.id=p_brand)
  OR (a.role_code='teacher' AND t.id IS NOT NULL AND (
    c.created_by_account_id = a.id::bigint
    OR EXISTS (
      SELECT 1 FROM public.verification_records teacher_verification
       WHERE teacher_verification.customer_id = c.id
         AND (
    teacher_verification.teacher_id = t.id::bigint
    AND EXISTS (
    SELECT 1
      FROM public.staff_accounts attribution_submitter
 LEFT JOIN public.teachers attribution_submitter_teacher
        ON attribution_submitter_teacher.staff_account_id = attribution_submitter.id
     WHERE attribution_submitter.id = teacher_verification.submitted_by_account_id
       AND (
         (
           attribution_submitter.role_code = 'store'
           AND teacher_verification.verification_type IN ('NORMAL', 'SUPPLEMENT')
         )
         OR (
           attribution_submitter.role_code = 'teacher'
           AND attribution_submitter_teacher.id = teacher_verification.teacher_id
           AND teacher_verification.verification_type IN ('NORMAL', 'SUPPLEMENT', 'EXPERIENCE')
         )
       )
  )
  )
         AND teacher_verification.record_status = 'APPROVED'
         AND teacher_verification.verification_type IN ('NORMAL', 'SUPPLEMENT', 'EXPERIENCE')
    )
    OR EXISTS (
      SELECT 1 FROM public.recharge_records teacher_recharge
       WHERE teacher_recharge.customer_id = c.id
         AND (
    teacher_recharge.teacher_id = t.id::bigint
    AND EXISTS (
    SELECT 1
      FROM public.staff_accounts attribution_submitter
 LEFT JOIN public.teachers attribution_submitter_teacher
        ON attribution_submitter_teacher.staff_account_id = attribution_submitter.id
     WHERE attribution_submitter.id = teacher_recharge.submitted_by_account_id
       AND (
         (
           attribution_submitter.role_code = 'store'
           AND teacher_recharge.recharge_type IN ('NEW', 'REFUND')
         )
         OR (
           attribution_submitter.role_code = 'teacher'
           AND attribution_submitter_teacher.id = teacher_recharge.teacher_id
           AND teacher_recharge.recharge_type IN ('NEW', 'REFUND')
         )
       )
  )
  )
         AND teacher_recharge.record_status = 'APPROVED'
         AND teacher_recharge.recharge_type IN ('NEW', 'REFUND')
    )
    OR EXISTS (
      SELECT 1 FROM public.retail_product_purchase_records teacher_purchase
       WHERE teacher_purchase.customer_id = c.id
         AND teacher_purchase.teacher_id = t.id::bigint
         AND teacher_purchase.submitted_by_account_id = a.id::bigint
         AND teacher_purchase.record_status = 'APPROVED'
    )
  ))
 ) AND NOT EXISTS(SELECT 1 FROM public.distributor_operations op WHERE op.target_staff_id=p_brand
  AND op.state IN ('PREPARED','APPLYING') AND op.kind IN ('STATUS','ASSIGN')))
$$;
REVOKE ALL ON FUNCTION public.can_transfer_customer_v118(text,bigint,bigint,bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.can_transfer_customer_v118(text,bigint,bigint,bigint) TO service_role;

COMMIT;
