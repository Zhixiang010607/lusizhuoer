SELECT 'old ocean removed' AS check_name,CASE WHEN count(*)=0 THEN 'READY' ELSE 'FAILED' END AS status FROM public.products WHERE product_name IN ('海洋之蕴','海洋之韵')
UNION ALL SELECT 'four active replacements',CASE WHEN count(*)=4 THEN 'READY' ELSE 'FAILED' END FROM public.products WHERE idempotency_key LIKE 'hyzy4-20261203-%' AND product_status='ACTIVE'
UNION ALL SELECT 'Magic and 13 LSKC retained',CASE WHEN count(*)=14 THEN 'READY' ELSE 'FAILED' END FROM public.products WHERE product_status='ACTIVE' AND (product_name='魔法柔肤' OR idempotency_key LIKE 'lskc13-20261203-%');
