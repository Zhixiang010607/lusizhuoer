SELECT count(*) AS customers, count(*) FILTER (WHERE coalesce(notes,'') <> '') AS noted,
       count(*) FILTER (WHERE care_plan = '' AND operation_steps = '') AS initialized,
       (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='customers'
          AND column_name IN ('care_plan','operation_steps') AND data_type='text' AND is_nullable='NO') AS columns_ready,
       (SELECT count(*) FROM information_schema.role_table_grants WHERE table_schema='public' AND table_name='customers'
          AND grantee IN ('anon','authenticated','PUBLIC')) AS direct_grants
FROM public.customers
