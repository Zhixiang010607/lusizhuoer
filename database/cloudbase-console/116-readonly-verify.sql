SELECT (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgenabled='O' AND tgname IN
  ('archive_store_customers_v116','archive_brand_subjects_v116','require_active_customer_store_v116')) AS customer_guards,
 (SELECT count(*) FROM public.customers c JOIN public.stores s ON s.id=c.created_store_id
    WHERE s.store_status='ARCHIVED' AND c.customer_status='ACTIVE') AS preexisting_active_customers_in_archived_stores;
