-- Additive only. Leave notes, messages, orders and existing role grants intact.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE public.customers
  ADD COLUMN care_plan text NOT NULL DEFAULT '' CHECK (char_length(care_plan) <= 5000),
  ADD COLUMN operation_steps text NOT NULL DEFAULT '' CHECK (char_length(operation_steps) <= 5000);
COMMIT;
