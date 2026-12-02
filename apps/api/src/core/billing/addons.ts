// ── BILLING ADD-ONS ──────────────────────────────────────
// Small recurring add-ons that stack on top of an org's existing plan
// subscription without changing its tier/limits. Modeled as a second,
// independent `Subscription` row (same table, same Flutterwave checkout
// flow) rather than a new billing subsystem — see docs/ADVERTISING_PLAN.md.
//
// RETIRED (free-cycle monetization): remove_ads_addon is no longer
// purchasable — ad removal is now a property of the plan tier / tier
// pass. Existing subscribers are honored until their currentPeriodEnd;
// runDailyBillingCron lapses the subscription row instead of invoicing
// renewal. hasActiveAddon keeps working for the honor window.

import type { PrismaClient } from '@prisma/client';

export type AddonCode = 'remove_ads_addon';

export interface AddonPricing {
  monthly: { ZMW: number; BWP: number; USD: number };
}

export interface Addon {
  code: AddonCode;
  name: string;
  description: string;
  pricing: AddonPricing;
  // Add-ons only make sense for orgs on a plan that would otherwise show ads.
  eligiblePlans: string[];
}

export const ADDONS: Record<AddonCode, Addon> = {
  remove_ads_addon: {
    code: 'remove_ads_addon',
    name: 'Remove Ads',
    description: 'Remove all advertising from your Free plan without upgrading tiers.',
    pricing: {
      monthly: { ZMW: 40, BWP: 15, USD: 2 },
    },
    // 'free' covers un-migrated legacy rows; 'basic' is its canonical
    // replacement (free→basic alias, P4). Trial/paid tiers never see ads.
    eligiblePlans: ['free', 'basic'],
  },
};

export function getAddon(code: string): Addon | undefined {
  return ADDONS[code as AddonCode];
}

export function getAddonPrice(addonCode: AddonCode, currency: string): number {
  const addon = ADDONS[addonCode];
  if (!addon) return 0;
  const curr = currency as keyof typeof addon.pricing.monthly;
  return addon.pricing.monthly[curr] ?? addon.pricing.monthly.USD;
}

/**
 * Whether the organization currently holds an active instance of the given
 * add-on (a second, independent Subscription row with planCode = addon code).
 */
export async function hasActiveAddon(
  prisma: PrismaClient,
  organizationId: string,
  addonCode: AddonCode,
): Promise<boolean> {
  const sub = await prisma.subscription.findFirst({
    where: {
      organizationId,
      planCode: addonCode,
      // Retired add-on: an 'active' row only counts while its paid period
      // is still running — the cron lapses it at currentPeriodEnd.
      OR: [
        { status: 'trialing' },
        { status: 'active', currentPeriodEnd: { gt: new Date() } },
      ],
    },
  });
  return !!sub;
}

/**
 * Subscribe an organization to an add-on. Creates a second, independent
 * `Subscription` row (planCode = addon code) alongside the org's real plan
 * subscription — never touches `Organization.planCode` or the main plan
 * subscription row. Reuses the existing Flutterwave checkout flow.
 */
export async function subscribeToAddon(_prisma: PrismaClient, _params: {
  organizationId: string;
  addonCode: AddonCode;
  customerEmail: string;
  customerName?: string;
  customerPhone?: string;
  redirectUrl: string;
}): Promise<{ subscription: any; invoice: any; checkout: any }> {
  // Retired: new purchases are rejected — ad removal now comes with the
  // plan tier or a 7-day tier pass (POST /billing/pass/purchase).
  throw new Error('ADDON_RETIRED');
}

/**
 * Cancel an active add-on subscription for an organization.
 */
export async function cancelAddon(prisma: PrismaClient, organizationId: string, addonCode: AddonCode): Promise<any> {
  const sub = await prisma.subscription.findFirst({
    where: { organizationId, planCode: addonCode, status: { in: ['trialing', 'active', 'past_due'] } },
    orderBy: { createdAt: 'desc' },
  });
  if (!sub) throw new Error('ADDON_NOT_ACTIVE');

  const updated = await prisma.subscription.update({
    where: { id: sub.id },
    data: { canceledAt: new Date(), status: 'cancelled' },
  });
  await prisma.invoice.updateMany({ where: { subscriptionId: sub.id, status: 'open' }, data: { status: 'void' } });
  return updated;
}
