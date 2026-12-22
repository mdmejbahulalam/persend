ALTER TABLE "users"
  ADD COLUMN "two_factor_recovery" TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN "two_factor_last_step" INTEGER;
ALTER TABLE "user_sessions" ADD COLUMN "sso_organization_id" UUID;
ALTER TABLE "webhook_deliveries" ADD COLUMN "payload" JSONB NOT NULL DEFAULT '{}';
CREATE INDEX "webhook_deliveries_status_next_attempt_at_idx" ON "webhook_deliveries"("status", "next_attempt_at");
