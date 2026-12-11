-- Rename exactly the existing project; preserve ID, configuration and device command.
BEGIN;
DO $$
DECLARE matches INTEGER;
BEGIN
  SELECT COUNT(*) INTO matches FROM public.products
    WHERE product_code = 'PRD049' AND product_name = '露思康辰-综合养护' AND product_status = 'ACTIVE';
  IF matches <> 1 OR EXISTS (SELECT 1 FROM public.products WHERE product_name = '露思康辰-一卡通') THEN
    RAISE EXCEPTION 'project rename preview changed; recheck exact targets';
  END IF;
  UPDATE public.products SET product_name = '露思康辰-一卡通', updated_at = CLOCK_TIMESTAMP()
    WHERE product_code = 'PRD049' AND product_name = '露思康辰-综合养护';
END $$;
COMMIT;
