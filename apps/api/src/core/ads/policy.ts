// ── AD ELIGIBILITY POLICY ─────────────────────────────────
// Per-state ad eligibility matrix (docs/designs/free-cycle-monetization.md,
// OQ-8). Replaces the boolean shouldShowAds internals: callers that only
// need "any ads?" keep using shouldShowAds (feature-gate.ts); placement-
// aware callers use resolveAdPolicy() and read policy.banner/policy.native.
//
// CRITICAL: this resolver reads RAW Subscription.status + planCode +
// Organization fields + active Entitlement — NEVER getEffectivePlanCode,
// which aliases suspended→'basic' and would silently strip ads from
// suspended free_cycle orgs (the bug this matrix exists to fix).

import type { PrismaClient } from '@prisma/client';
import { PLAN_CODES, resolvePlanCode } from '../billing/plans.js';
import { hasActiveAddon } from '../billing/addons.js';
import { ENTITLEMENT_KIND_TIER_PASS, getActiveEntitlement } from '../entitlements/entitlement.service.js';

export interface AdPolicy {
  banner: boolean;
  native: boolean;
}

const NO_ADS: AdPolicy = { banner: false, native: false };
const HOUSE_ADS: AdPolicy = { banner: true, native: true };

/**
 * Resolve the ad policy for an organization.
 *
 * Matrix (approved, OQ-8):
 *   ON  — free_cycle orgs, grandfathered priceOverride=0 orgs,
 *         locked/suspended orgs (reactivation inventory)
 *   OFF — setup/pending (no collected flock yet), trial, paying tiers,
 *         active tier pass, active legacy remove_ads_addon, isDemo,
 *         archived orgs
 */
export async function resolveAdPolicy(prisma: PrismaClient, organizationId: string): Promise<AdPolicy> {
  const [org, planSub, pass, adsRemoved] = await Promise.all([
    prisma.organization.findUnique({
      where: { id: organizationId },
      select: { isDemo: true, archivedAt: true, firstFlockActivatedAt: true },
    }),
    prisma.subscription.findFirst({
      where: {
        organizationId,
        planCode: { in: PLAN_CODES },
        status: { in: ['trialing', 'active', 'past_due', 'suspended'] },
      },
      orderBy: { createdAt: 'desc' },
      select: { status: true, planCode: true, priceOverride: true },
    }),
    getActiveEntitlement(prisma, organizationId, ENTITLEMENT_KIND_TIER_PASS),
    hasActiveAddon(prisma, organizationId, 'remove_ads_addon'),
  ]);

  if (!org || org.isDemo) return NO_ADS;
  if (org.archivedAt) return NO_ADS;
  // Active tier pass or legacy ad-removal add-on → ad-free.
  if (pass) return NO_ADS;
  if (adsRemoved) return NO_ADS;

  const priceOverride = planSub?.priceOverride != null ? Number(planSub.priceOverride) : null;

  // Grandfathered free-forever orgs keep house ads.
  if (priceOverride === 0) return HOUSE_ADS;

  // Locked/suspended orgs see house ads (reactivation inventory) —
  // checked on RAW status, never the effective (aliased) plan code.
  if (planSub?.status === 'suspended') return HOUSE_ADS;

  // Setup/pending: no collected flock yet → no ad surface.
  if (org.firstFlockActivatedAt == null) return NO_ADS;

  // Free Cycle tier → house ads.
  if (resolvePlanCode(planSub?.planCode) === 'free_cycle') return HOUSE_ADS;

  // Everything else (trial, paying tiers, past_due, unknown) → no ads.
  return NO_ADS;
}
