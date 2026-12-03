SELECT product_name, product_type, product_status
FROM public.products
WHERE product_name='露思康辰' OR product_name LIKE '露思康辰-%'
   OR product_name LIKE '%魔法柔肤%'
ORDER BY id;
