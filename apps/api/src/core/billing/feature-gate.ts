// ── FEATURE GATING MIDDLEWARE ────────────────────────────
// Fastify preHandler hooks that enforce plan limits (flock count, user
// count, document count, feature flags) per the organization's current
// subscription tier.

import type { FastifyReply, FastifyRequest } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import {
  getActiveTenantOverride,
  getEffectivePlanCode,
  getEffectivePlanLimits,
  getOrCreateSubscription,
} from './billing.service.js';
import { resolvePlanCode, getPlan, type PlanCode } from './plans.js';
import { getPlanByCode } from './plan-store.js';
import { hasActiveAddon } from './addons.js';
import { ENTITLEMENT_KIND_TIER_PASS, getActiveEntitlement } from '../entitlements/entitlement.service.js';

/**
 * Whether ads should be shown to this organization: Free tier only, and
 * only if it hasn't purchased the "remove_ads_addon". See
 * docs/ADVERTISING_PLAN.md.
 */
export async function shouldShowAds(prisma: PrismaClient, organizationId: string): Promise<boolean> {
  const planCode = await getEffectivePlanCode(prisma, organizationId);
  // Ads are shown on the entry tier only ('basic' — the retired 'free'
  // resolves to it via PLAN_CODE_ALIASES). Trial is ad-free: it's a
  // sales funnel, not an ad surface.
  if (planCode !== 'basic') return false;
  const adsRemoved = await hasActiveAddon(prisma, organizationId, 'remove_ads_addon');
  return !adsRemoved;
}

/**
 * Restrict a route to platform administrators (cross-organization admin
 * surfaces, e.g. ad campaign management). Not part of the org-scoped RBAC
 * system — checked via a dedicated `User.isPlatformAdmin` flag.
 *
 * Deprecation shim (P1, kept for one release while /api/v1/admin/* alias
 * routes exist): a valid platform staff JWT (aud 'platform', accepted by
 * authenticate() on that surface only) with role super_admin also passes.
 * New platform endpoints use requireStaff()/requirePermission() instead.
 */
export async function requirePlatformAdmin(request: FastifyRequest, reply: FastifyReply) {
  const prisma = (request as any).server?.prisma ?? (reply as any).server?.prisma;

  // Staff JWT path — set by authenticate() for /api/v1/admin/* requests.
  const staffClaims = (request as any).staffUser;
  if (staffClaims?.role === 'super_admin' && prisma) {
    try {
      const staffUser = await (prisma as PrismaClient).staffUser.findUnique({
        where: { id: staffClaims.staffId },
        select: { isActive: true },
      });
      if (staffUser?.isActive) return;
    } catch {
      // staff_users table may not exist yet on un-migrated DBs — fall
      // through to the legacy isPlatformAdmin check.
    }
  }

  // Legacy tenant-user path (User.isPlatformAdmin — deprecated).
  const userId = (request as any).authUser?.userId;
  if (!prisma || !userId) {
    return reply.status(403).send({ error: 'FORBIDDEN' });
  }
  const user = await (prisma as PrismaClient).user.findUnique({ where: { id: userId } });
  if (!user?.isPlatformAdmin) {
    return reply.status(403).send({ error: 'FORBIDDEN', message: 'Platform admin access required' });
  }
}

/**
 * The plan tier an organization effectively runs under for gating
 * (free-cycle monetization): an active tier-pass Entitlement's planCode
 * wins over the subscription's plan code, while a staff TenantOverride
 * planCode still wins over both (explicit staff comp intent).
 */
export async function effectiveTierCode(prisma: PrismaClient, organizationId: string): Promise<string> {
  const override = await getActiveTenantOverride(prisma, organizationId);
  if (override?.planCode) {
    return (resolvePlanCode(override.planCode) ?? 'basic') as PlanCode;
  }
  const pass = await getActiveEntitlement(prisma, organizationId, ENTITLEMENT_KIND_TIER_PASS);
  if (pass?.planCode) return pass.planCode;
  return getEffectivePlanCode(prisma, organizationId);
}

/**
 * Effective plan limits resolved against the EFFECTIVE tier (active pass
 * included), with the same TenantOverride.limitsJson merge
 * getEffectivePlanLimits applies.
 */
export async function effectiveTierLimits(prisma: PrismaClient, organizationId: string) {
  const planCode = await effectiveTierCode(prisma, organizationId);
  const dbPlan = await getPlanByCode(prisma, planCode);
  const plan = dbPlan ?? getPlan(planCode);
  const limits: any = { ...(plan?.limits ?? {}) };
  const override = await getActiveTenantOverride(prisma, organizationId);
  if (override?.limitsJson && typeof override.limitsJson === 'object' && !Array.isArray(override.limitsJson)) {
    Object.assign(limits, override.limitsJson);
  }
  return limits;
}

/**
 * Feature list of the effective tier (pass-aware), after the
 * TenantOverride.limitsJson merge — `features` key replaces outright.
 */
export async function effectivePlanFeatures(prisma: PrismaClient, organizationId: string): Promise<string[]> {
  const limits = await effectiveTierLimits(prisma, organizationId);
  return Array.isArray(limits?.features) ? limits.features : [];
}

/**
 * Check if the organization's current plan includes a feature.
 * Returns 403 if the feature is not available on the current tier.
 */
export function requireFeature(feature: string) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const prisma = (request as any).server?.prisma ?? (reply as any).server?.prisma;
    const organizationId = (request as any).authUser?.organizationId;
    if (!prisma || !organizationId) {
      return reply.status(403).send({ error: 'FORBIDDEN', message: 'No organization context' });
    }

    const planCode = await effectiveTierCode(prisma, organizationId);
    // Pass-aware: an active tier pass lifts the feature set to its tier.
    const enabled = (await effectivePlanFeatures(prisma, organizationId)).includes(feature);
    if (!enabled) {
      const plan = (await getPlanByCode(prisma, planCode)) ?? getPlan(planCode);
      return reply.status(402).send({
        error: 'PLAN_LIMIT_REACHED',
        message: `This feature requires a higher plan. Your current plan (${plan?.name}) does not include "${feature}".`,
        feature,
        currentPlan: planCode,
      });
    }
  };
}

/**
 * Check if the organization can create a new flock (respects maxActiveFlocks limit).
 * Use as a preHandler on POST flock endpoints.
 */
export async function checkFlockLimit(request: FastifyRequest, reply: FastifyReply) {
  const prisma = (request as any).server?.prisma ?? (reply as any).server?.prisma;
  const organizationId = (request as any).authUser?.organizationId;
  if (!prisma || !organizationId) return;

  const planCode = await getEffectivePlanCode(prisma, organizationId);
  const plan = (await getPlanByCode(prisma, planCode)) ?? getPlan(planCode);
  if (!plan) return;

  const limits = await getEffectivePlanLimits(prisma, organizationId);
  const maxFlocks = limits.maxActiveFlocks ?? plan.limits.maxActiveFlocks;
  if (maxFlocks === -1) return; // unlimited

  const activeCount = await (prisma as PrismaClient).broilerFlock.count({
    where: { organizationId, status: 'active' },
  });

  if (activeCount >= maxFlocks) {
    return reply.status(402).send({
      error: 'PLAN_LIMIT_REACHED',
      message: `Your plan (${plan.name}) allows up to ${maxFlocks} active flock(s). Upgrade to create more.`,
      limit: 'maxActiveFlocks',
      current: activeCount,
      max: maxFlocks,
      currentPlan: planCode,
    });
  }
}

/**
 * Check if the organization can add another user (respects maxUsers limit).
 * Use as a preHandler on invite creation endpoints.
 */
export async function checkUserLimit(request: FastifyRequest, reply: FastifyReply) {
  const prisma = (request as any).server?.prisma ?? (reply as any).server?.prisma;
  const organizationId = (request as any).authUser?.organizationId;
  if (!prisma || !organizationId) return;

  const planCode = await getEffectivePlanCode(prisma, organizationId);
  const plan = (await getPlanByCode(prisma, planCode)) ?? getPlan(planCode);
  if (!plan) return;

  const limits = await getEffectivePlanLimits(prisma, organizationId);
  const maxUsers = limits.maxUsers ?? plan.limits.maxUsers;
  if (maxUsers === -1) return; // unlimited

  const memberCount = await (prisma as PrismaClient).organizationMember.count({
    where: { organizationId },
  });
  // Also count pending invites
  const inviteCount = await (prisma as PrismaClient).invite.count({
    where: { organizationId, acceptedAt: null },
  });

  const total = memberCount + inviteCount;
  if (total >= maxUsers) {
    return reply.status(402).send({
      error: 'PLAN_LIMIT_REACHED',
      message: `Your plan (${plan.name}) allows up to ${maxUsers} user(s). Upgrade to invite more.`,
      limit: 'maxUsers',
      current: total,
      max: maxUsers,
      currentPlan: planCode,
    });
  }
}

/**
 * Check if the organization can attach another document to a record
 * (respects maxDocumentsPerRecord limit).
 * Call manually (not as preHandler) — needs the record type + ID.
 */
export async function checkDocumentLimit(
  prisma: PrismaClient,
  organizationId: string,
  currentDocCount: number,
): Promise<{ allowed: boolean; reason?: string; currentPlan?: string }> {
  const planCode = await effectiveTierCode(prisma, organizationId);
  const plan = (await getPlanByCode(prisma, planCode)) ?? getPlan(planCode);
  if (!plan) return { allowed: false, reason: 'Unknown plan' };

  const limits = await effectiveTierLimits(prisma, organizationId);
  const max = limits.maxDocumentsPerRecord ?? plan.limits.maxDocumentsPerRecord;
  if (max === -1) return { allowed: true };
  if (max === 0) {
    return {
      allowed: false,
      reason: `Your plan (${plan.name}) does not include document attachments. Upgrade to attach documents.`,
      currentPlan: planCode,
    };
  }
  if (currentDocCount >= max) {
    return {
      allowed: false,
      reason: `Your plan (${plan.name}) allows up to ${max} document(s) per record. Upgrade to attach more.`,
      currentPlan: planCode,
    };
  }
  return { allowed: true };
}

/**
 * Get the current plan limits for an organization (for display in UI).
 */
export async function getPlanLimitsForOrg(prisma: PrismaClient, organizationId: string) {
  const planCode = await getEffectivePlanCode(prisma, organizationId);
  const plan = (await getPlanByCode(prisma, planCode)) ?? getPlan(planCode);
  const sub = await getOrCreateSubscription(prisma, organizationId);
  const limits = await getEffectivePlanLimits(prisma, organizationId);

  // Get current usage
  const [activeFlocks, members, pendingInvites] = await Promise.all([
    prisma.broilerFlock.count({ where: { organizationId, status: 'active' } }),
    prisma.organizationMember.count({ where: { organizationId } }),
    prisma.invite.count({ where: { organizationId, acceptedAt: null } }),
  ]);

  return {
    planCode,
    planName: plan?.name || planCode,
    subscriptionStatus: sub.status,
    limits,
    usage: {
      activeFlocks,
      users: members + pendingInvites,
    },
  };
}
