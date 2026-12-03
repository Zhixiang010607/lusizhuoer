SELECT 'original project removed' AS check_name,
 CASE WHEN count(*)=0 THEN 'READY' ELSE 'FAILED' END AS status
 FROM public.products WHERE product_name='露思康辰'
UNION ALL SELECT '13 active replacements',
 CASE WHEN count(*)=13 THEN 'READY' ELSE 'FAILED' END
 FROM public.products WHERE idempotency_key LIKE 'lskc13-20261203-%' AND product_status='ACTIVE'
UNION ALL SELECT 'original Magic project active',
 CASE WHEN count(*)=1 THEN 'READY' ELSE 'FAILED' END
 FROM public.products WHERE product_name='魔法柔肤' AND product_status='ACTIVE';
