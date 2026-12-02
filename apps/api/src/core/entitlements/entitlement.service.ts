// ── ENTITLEMENTS: time-boxed tier grants ────────────────
// docs/designs/free-cycle-monetization.md — an Entitlement grants a plan
// tier's features/limits for a fixed window WITHOUT touching the org's
// Subscription row. Currently only 7-day tier passes
// (kind='tier_pass_7d'), purchased by free_cycle orgs.
//
// invoiceId @unique makes webhook retries/double-submits idempotent.
// One-active-pass-per-org is enforced here in the service layer —
// temporal uniqueness (expiresAt > now()) is not expressible as a
// Prisma/SQL index predicate.

import type { PrismaClient } from '@prisma/client';

export const ENTITLEMENT_KIND_TIER_PASS = 'tier_pass_7d';

export interface EntitlementGrant {
  organizationId: string;
  kind: string;
  planCode: string; // tier granted
  expiresAt: Date;
  invoiceId?: string | null;
}

/** The org's currently-active entitlement of the given kind, or null. */
export async function getActiveEntitlement(
  prisma: PrismaClient,
  organizationId: string,
  kind: string,
) {
  return prisma.entitlement.findFirst({
    where: { organizationId, kind, expiresAt: { gt: new Date() } },
    orderBy: { expiresAt: 'desc' },
  });
}

export async function hasActiveEntitlement(
  prisma: PrismaClient,
  organizationId: string,
  kind: string,
): Promise<boolean> {
  return !!(await getActiveEntitlement(prisma, organizationId, kind));
}

/**
 * Grant an entitlement. For tier passes, rejects when the org already
 * holds an unexpired pass (PASS_ALREADY_ACTIVE). Idempotent on invoiceId:
 * a repeat grant for the same invoice returns the existing row.
 */
export async function grantEntitlement(prisma: PrismaClient, grant: EntitlementGrant) {
  if (grant.invoiceId) {
    const byInvoice = await prisma.entitlement.findUnique({ where: { invoiceId: grant.invoiceId } });
    if (byInvoice) return byInvoice;
  }

  if (grant.kind === ENTITLEMENT_KIND_TIER_PASS) {
    const active = await getActiveEntitlement(prisma, grant.organizationId, grant.kind);
    if (active) throw new Error('PASS_ALREADY_ACTIVE');
  }

  try {
    return await prisma.entitlement.create({
      data: {
        organizationId: grant.organizationId,
        kind: grant.kind,
        planCode: grant.planCode,
        expiresAt: grant.expiresAt,
        invoiceId: grant.invoiceId ?? null,
      },
    });
  } catch (err: any) {
    // Concurrent double-grant on the same invoice — the unique index wins.
    if (err?.code === 'P2002' && grant.invoiceId) {
      const existing = await prisma.entitlement.findUnique({ where: { invoiceId: grant.invoiceId } });
      if (existing) return existing;
    }
    throw err;
  }
}

/**
 * Revoke the entitlement granted by a given invoice (refund/chargeback).
 * Expires it immediately rather than deleting — the row stays for audit.
 */
export async function revokeEntitlementForInvoice(prisma: PrismaClient, invoiceId: string) {
  return prisma.entitlement.updateMany({
    where: { invoiceId, expiresAt: { gt: new Date() } },
    data: { expiresAt: new Date() },
  });
}
