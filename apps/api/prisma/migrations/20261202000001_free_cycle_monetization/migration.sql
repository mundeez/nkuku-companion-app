-- Free-cycle monetization (docs/designs/free-cycle-monetization.md):
-- activation-anchored trial fields on organizations, 7-day tier-pass
-- billing shape (BillingCycle 'pass_7d' + Invoice.metadata tier carrier),
-- Entitlement grants, OrgLifecycleEvent analytics sink, and the
-- firstFlockActivatedAt backfill for pre-deploy orgs with collected flocks.

-- AlterTable: organizations — lifecycle/hygiene columns (all additive,
-- nullable or defaulted).
ALTER TABLE "organizations"
  ADD COLUMN "first_flock_activated_at" TIMESTAMPTZ(6),
  ADD COLUMN "free_cycle_flock_id" UUID,
  ADD COLUMN "free_cycle_pick_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "setup_warned_at" TIMESTAMPTZ(6),
  ADD COLUMN "archived_at" TIMESTAMPTZ(6),
  ADD COLUMN "last_active_at" TIMESTAMPTZ(6);

-- AlterTable: invoices — pass tier carrier for billingCycle='pass_7d'.
ALTER TABLE "invoices" ADD COLUMN "metadata" JSONB;

-- AlterEnum: pass_7d is used ONLY by PlanPrice/Invoice rows — no
-- Subscription ever carries it. IF NOT EXISTS keeps this idempotent.
ALTER TYPE "BillingCycle" ADD VALUE IF NOT EXISTS 'pass_7d';

-- CreateTable: entitlements — time-boxed tier grants (7-day passes).
-- invoice_id UNIQUE makes webhook retries/double-submits idempotent.
-- One-active-pass-per-org is enforced in the service layer: temporal
-- uniqueness (expires_at > now()) is not expressible as an index
-- predicate in PostgreSQL.
CREATE TABLE "entitlements" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "kind" VARCHAR(50) NOT NULL,
    "plan_code" VARCHAR(30) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "invoice_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "entitlements_pkey" PRIMARY KEY ("id")
);

-- CreateTable: org_lifecycle_events — analytics sink for lifecycle
-- transitions; DPA export/purge scope.
CREATE TABLE "org_lifecycle_events" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "event" VARCHAR(50) NOT NULL,
    "metadata" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "org_lifecycle_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "entitlements_invoice_id_key" ON "entitlements"("invoice_id");
CREATE INDEX "entitlements_organization_id_kind_expires_at_idx" ON "entitlements"("organization_id", "kind", "expires_at");
CREATE INDEX "org_lifecycle_events_organization_id_created_at_idx" ON "org_lifecycle_events"("organization_id", "created_at");

-- AddForeignKey
ALTER TABLE "organizations"
  ADD CONSTRAINT "organizations_free_cycle_flock_id_fkey"
  FOREIGN KEY ("free_cycle_flock_id") REFERENCES "broiler_flocks"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "entitlements"
  ADD CONSTRAINT "entitlements_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "entitlements"
  ADD CONSTRAINT "entitlements_invoice_id_fkey"
  FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "org_lifecycle_events"
  ADD CONSTRAINT "org_lifecycle_events_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill: orgs with ≥1 collected flock get firstFlockActivatedAt =
-- earliest collected flock's collection_date (fallback created_at).
-- Without this, every pre-deploy org has NULL and in-flight activated
-- trials would misroute to the pay-or-lock path at expiry.
UPDATE "organizations" o
SET "first_flock_activated_at" = sub."first_activated"
FROM (
  SELECT bf."organization_id",
         MIN(COALESCE(bf."collection_date"::timestamptz, bf."created_at")) AS "first_activated"
  FROM "broiler_flocks" bf
  WHERE bf."chicks_collected" = true
  GROUP BY bf."organization_id"
) sub
WHERE o."id" = sub."organization_id"
  AND o."first_flock_activated_at" IS NULL;
