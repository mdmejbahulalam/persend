ALTER TABLE "subscription_plans"
  ADD COLUMN "stripe_price_monthly_id" TEXT,
  ADD COLUMN "stripe_price_yearly_id" TEXT,
  ADD COLUMN "trial_days" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "subscriptions" ADD COLUMN "billing_interval" TEXT;

-- The four plans. No prices and no limits (null = unlimited) until the operator sets them.
INSERT INTO subscription_plans (id, key, name, limits, features, sort_order, updated_at)
SELECT gen_random_uuid(), p.key, p.name, '{"members":null,"storageGb":null,"projects":null}'::jsonb, '{"meetings":true}'::jsonb, p.sort, now()
FROM (VALUES ('free', 'Free', 0), ('starter', 'Starter', 1), ('business', 'Business', 2), ('enterprise', 'Enterprise', 3)) AS p(key, name, sort)
ON CONFLICT (key) DO NOTHING;
