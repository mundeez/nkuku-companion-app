// ── FEATURE GATING MIDDLEWARE ────────────────────────────
// Fastify preHandler hooks that enforce plan limits (flock count, user
// count, document count, feature flags) per the organization's current
// subscription tier.

import type { FastifyReply, FastifyRequest } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import {
  getActiveTenantOverride,
  getEffectivePlanCode,
  getOrCreateSubscription,
} from './billing.service.js';
import { resolvePlanCode, getPlan, type PlanCode } from './plans.js';
import { getPlanByCode } from './plan-store.js';
import { ENTITLEMENT_KIND_TIER_PASS, getActiveEntitlement, hasActiveEntitlement } from '../entitlements/entitlement.service.js';
import { resolveAdPolicy } from '../ads/policy.js';

/**
 * Whether ads should be shown to this organization — now a lookup into
 * the per-state ad policy matrix (core/ads/policy.ts,
 * docs/designs/free-cycle-monetization.md OQ-8). ON for free_cycle,
 * grandfathered priceOverride=0, and locked/suspended orgs; OFF for
 * setup/pending, trial, paying tiers, active pass/add-on, isDemo.
 */
export async function shouldShowAds(prisma: PrismaClient, organizationId: string): Promise<boolean> {
  const policy = await resolveAdPolicy(prisma, organizationId);
  return policy.banner || policy.native;
}

/**
 * Setup-tier gate (free-cycle monetization): orgs with zero collected
 * flocks (firstFlockActivatedAt IS NULL) get a reduced mutation surface
 * until they collect their first flock. Enforced inside authenticate()
 * as a URL-prefix allowlist — DEFAULT DENY for unlisted mutation
 * surfaces. Orgs with paid access (active/past_due paid plan or an
 * active entitlement) are exempt: a paying customer mid-setup keeps
 * full access.
 */
export const SETUP_TIER_EXEMPT_PREFIXES = [
  '/api/v1/auth/',
  '/api/v1/me',
  '/api/v1/organizations/',
  '/api/v1/broiler-flocks',
  '/api/v1/billing/',
  '/api/v1/account',
  '/api/v1/announcements/',
  '/api/v1/suppliers',
  // Flock-scoped record modules — the per-flock write gate
  // (check-flock-writable) applies the finer pending allowlist, so
  // these must pass the coarse org-level gate first.
  '/api/v1/mortality-events',
  '/api/v1/feed-records',
  '/api/v1/feed-purchases',
  '/api/v1/feed-bags',
  '/api/v1/water-records',
  '/api/v1/growth-records',
  '/api/v1/vaccination-events',
  '/api/v1/financial-records',
  '/api/v1/medication-records',
  '/api/v1/environmental-records',
  '/api/v1/flock-tasks',
  '/api/v1/sale-records',
];

/**
 * Segment-boundary prefix match: '/api/v1/me' must NOT match
 * '/api/v1/media', and '/api/v1/account' must NOT match '/api/v1/accounts'.
 */
export function pathPrefixMatch(url: string, prefix: string): boolean {
  const path = url.split('?')[0];
  if (prefix.endsWith('/')) return path.startsWith(prefix);
  return path === prefix || path.startsWith(`${prefix}/`);
}

export function isSetupTierExemptPath(url: string): boolean {
  return SETUP_TIER_EXEMPT_PREFIXES.some((p) => pathPrefixMatch(url, p));
}

/**
 * Does the org hold paid access? Active/past_due subscription on a paid
 * plan tier, or an active tier-pass entitlement. Used to exempt paying
 * customers from the pre-activation setup gate.
 */
export async function orgHasPaidAccess(prisma: PrismaClient, organizationId: string): Promise<boolean> {
  const paidPlanCodes = ['basic', 'grower', 'business', 'enterprise'];
  const [paidSub, pass] = await Promise.all([
    prisma.subscription.findFirst({
      where: {
        organizationId,
        planCode: { in: paidPlanCodes },
        status: { in: ['active', 'past_due'] },
      },
      select: { id: true },
    }),
    hasActiveEntitlement(prisma, organizationId, ENTITLEMENT_KIND_TIER_PASS),
  ]);
  return !!paidSub || pass;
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
 * Org lifecycle payload shared by GET /organizations/me/access and
 * GET /billing/subscription (free-cycle monetization). `state` keeps the
 * P4 values ('active'|'trialing'|'locked') plus 'free_cycle' and
 * 'minimal_write'; `lifecycleState` is the finer-grained machine state.
 */
export async function getOrgLifecycleInfo(prisma: PrismaClient, organizationId: string) {
  const [org, sub, pass, tier] = await Promise.all([
    prisma.organization.findUnique({
      where: { id: organizationId },
      select: {
        suspendedAt: true,
        firstFlockActivatedAt: true,
        freeCycleFlockId: true,
        freeCyclePickCount: true,
        setupWarnedAt: true,
        archivedAt: true,
        currency: true,
      },
    }),
    getOrCreateSubscription(prisma, organizationId),
    getActiveEntitlement(prisma, organizationId, ENTITLEMENT_KIND_TIER_PASS),
    effectiveTierCode(prisma, organizationId),
  ]);

  const freeCycleActive = tier === 'free_cycle';
  const minimalWrite =
    freeCycleActive && !!sub.currentPeriodEnd && sub.currentPeriodEnd.getTime() < Date.now();
  const locked = !!org?.suspendedAt || sub.status === 'suspended' || !!org?.archivedAt;

  const state = locked
    ? 'locked'
    : freeCycleActive
      ? minimalWrite
        ? 'minimal_write'
        : 'free_cycle'
      : sub.status === 'trialing'
        ? 'trialing'
        : 'active';

  const lifecycleState = org?.archivedAt
    ? 'archived'
    : org?.suspendedAt || sub.status === 'suspended'
      ? 'suspended'
      : freeCycleActive
        ? minimalWrite
          ? 'free_cycle_minimal_write'
          : 'free_cycle'
        : org?.firstFlockActivatedAt == null
          ? 'setup'
          : sub.status === 'trialing'
            ? 'trialing'
            : sub.status === 'past_due'
              ? 'past_due'
              : 'active';

  return {
    state,
    lifecycleState,
    firstFlockActivatedAt: org?.firstFlockActivatedAt?.toISOString() ?? null,
    freeCycleFlockId: org?.freeCycleFlockId ?? null,
    freeCyclePickCount: org?.freeCyclePickCount ?? 0,
    minimalWrite,
    setupWarnedAt: org?.setupWarnedAt?.toISOString() ?? null,
    archivedAt: org?.archivedAt?.toISOString() ?? null,
    currency: org?.currency ?? 'ZMW',
    activePass: pass
      ? {
          planCode: pass.planCode,
          expiresAt: pass.expiresAt.toISOString(),
          daysRemaining: Math.max(0, Math.ceil((pass.expiresAt.getTime() - Date.now()) / 86400000)),
        }
      : null,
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

  const planCode = await effectiveTierCode(prisma, organizationId);
  const plan = (await getPlanByCode(prisma, planCode)) ?? getPlan(planCode);
  if (!plan) return;

  const limits = await effectiveTierLimits(prisma, organizationId);

  // Free Cycle: maxActiveFlocks counts COLLECTED flocks only and the
  // pick-gate (check-flock-writable) — not this count — enforces
  // writability. Pending flocks are capped at 3/org so a free_cycle org
  // can stage re-pick candidates without collecting them.
  if (planCode === 'free_cycle') {
    const pendingCount = await (prisma as PrismaClient).broilerFlock.count({
      where: { organizationId, status: 'active', chicksCollected: false },
    });
    if (pendingCount >= 3) {
      return reply.status(402).send({
        error: 'PLAN_LIMIT_REACHED',
        message: 'Free Cycle allows up to 3 pending flocks. Collect or cancel one before creating another.',
        limit: 'pendingFlocks',
        current: pendingCount,
        max: 3,
        currentPlan: planCode,
      });
    }
    return;
  }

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

  const planCode = await effectiveTierCode(prisma, organizationId);
  const plan = (await getPlanByCode(prisma, planCode)) ?? getPlan(planCode);
  if (!plan) return;

  const limits = await effectiveTierLimits(prisma, organizationId);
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
  const planCode = await effectiveTierCode(prisma, organizationId);
  const plan = (await getPlanByCode(prisma, planCode)) ?? getPlan(planCode);
  const sub = await getOrCreateSubscription(prisma, organizationId);
  const limits = await effectiveTierLimits(prisma, organizationId);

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
