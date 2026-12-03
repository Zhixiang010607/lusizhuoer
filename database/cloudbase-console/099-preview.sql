SELECT product_name,product_status,product_type FROM public.products WHERE product_name IN ('海洋之蕴','海洋之韵','魔法柔肤') OR product_name LIKE '海洋之韵-%' ORDER BY product_name;
