// Free-cycle monetization billing core (docs/designs/free-cycle-monetization.md)
// Covers: activation-anchored trial shape, 7-day tier pass purchase/status,
// entitlement grant via payment + revocation via refund event, add-on
// retirement, and the daily-cron free_cycle transition/termination.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';

import { TEST_API_URL, TEST_DATABASE_URL } from '../helpers/env.js';
import { runDailyBillingCron, processPaymentEvent } from '../../src/core/billing/billing.service.js';
import { ENTITLEMENT_KIND_TIER_PASS } from '../../src/core/entitlements/entitlement.service.js';

const API_URL = TEST_API_URL;
const prisma = new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } } });

async function registerUser(suffix: string) {
  const res = await fetch(`${API_URL}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: `fcp-${suffix}@example.com`,
      password: 'TestPass123!',
      name: `FreeCycle ${suffix}`,
      organizationName: `FC Farm ${suffix}`,
      country: 'ZM',
      currency: 'ZMW',
      consent: true,
    }),
  });
  return res.json();
}

async function authed(path: string, options: any = {}, token?: string) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${API_URL}${path}`, { ...options, headers });
  return { status: res.status, data: await res.json() };
}

async function newestSubscription(orgId: string) {
  return prisma.subscription.findFirst({
    where: { organizationId: orgId, planCode: { in: ['trial', 'basic', 'grower', 'business', 'free_cycle', 'free'] } },
    orderBy: { createdAt: 'desc' },
  });
}

describe('Free-cycle billing core', () => {
  beforeAll(async () => {
    // Force the activation-trial flag ON for this file (seed default is
    // OFF until the collect endpoint + archive sweep ship — see
    // seed-plans.ts). update: (not update:{}) so a stale row can't keep
    // it disabled; afterAll restores the safe default.
    await prisma.featureFlag.upsert({
      where: { key: 'ACTIVATION_TRIAL_ENABLED' },
      update: { enabledByDefault: true },
      create: {
        key: 'ACTIVATION_TRIAL_ENABLED',
        description: 'test',
        enabledByDefault: true,
        planOverrides: {},
        orgOverrides: {},
      },
    });
  });

  afterAll(async () => {
    await prisma.featureFlag.updateMany({
      where: { key: 'ACTIVATION_TRIAL_ENABLED' },
      data: { enabledByDefault: false },
    });
    await prisma.$disconnect();
  });

  describe('activation-anchored trial', () => {
    it('creates an untimed trial subscription when ACTIVATION_TRIAL_ENABLED is on', async () => {
      // The flag cache is per-process with a 60s TTL — poll briefly in case
      // the API loaded its cache before the upsert above.
      let sub: any = null;
      for (let attempt = 0; attempt < 24; attempt++) {
        const reg = await registerUser(`trial-${Date.now()}-${attempt}`);
        expect(reg.accessToken).toBeTruthy();
        sub = await newestSubscription(reg.organization.id);
        if (sub && sub.trialEndsAt === null) break;
        await new Promise((r) => setTimeout(r, 5000));
      }
      expect(sub).toBeTruthy();
      expect(sub.status).toBe('trialing');
      expect(sub.planCode).toBe('trial');
      expect(sub.trialEndsAt).toBeNull();
      expect(sub.currentPeriodStart).toBeNull();
      expect(sub.currentPeriodEnd).toBeNull();
    }, 150000);
  });

  describe('tier pass purchase + entitlement', () => {
    let token: string;
    let orgId: string;
    let passInvoice: any;
    let txRef: string;

    beforeAll(async () => {
      const reg = await registerUser(`pass-${Date.now()}`);
      token = reg.accessToken;
      orgId = reg.organization.id;

      // Passes are free_cycle-only — flip the org's trial sub directly.
      const sub = await newestSubscription(orgId);
      await prisma.subscription.update({
        where: { id: sub!.id },
        data: {
          planCode: 'free_cycle',
          status: 'active',
          currentPeriodStart: new Date(),
          currentPeriodEnd: new Date(Date.now() + 70 * 86400000),
        },
      });
      await prisma.organization.update({ where: { id: orgId }, data: { planCode: 'free_cycle' } });
    });

    it('rejects pass purchase for non-free_cycle orgs', async () => {
      const reg = await registerUser(`guard-${Date.now()}`);
      const res = await authed('/api/v1/billing/pass/purchase', {
        method: 'POST',
        body: JSON.stringify({ planCode: 'basic' }),
      }, reg.accessToken);
      expect(res.status).toBe(400);
      expect(res.data.error).toBe('PASS_REQUIRES_FREE_CYCLE');
    });

    it('GET /pass/status returns null before purchase', async () => {
      const res = await authed('/api/v1/billing/pass/status', {}, token);
      expect(res.status).toBe(200);
      expect(res.data.activePass).toBeNull();
    });

    it('creates a pass invoice without touching the subscription', async () => {
      const res = await authed('/api/v1/billing/pass/purchase', {
        method: 'POST',
        body: JSON.stringify({ planCode: 'business' }),
      }, token);
      expect(res.status).toBe(200);
      passInvoice = res.data.invoice;
      txRef = res.data.checkout?.txRef;

      expect(passInvoice.planCode).toBe('tier_pass_7d');
      expect(passInvoice.billingCycle).toBe('pass_7d');
      expect(passInvoice.status).toBe('open');
      expect(passInvoice.metadata.entitlementPlanCode).toBe('business');
      expect(passInvoice.metadata.entitlementKind).toBe(ENTITLEMENT_KIND_TIER_PASS);
      // 7-day window
      const days = (new Date(passInvoice.periodEnd).getTime() - new Date(passInvoice.periodStart).getTime()) / 86400000;
      expect(days).toBeCloseTo(7, 1);
      expect(txRef).toBeTruthy();

      // Subscription row must remain free_cycle — the pass is not a plan change.
      const sub = await newestSubscription(orgId);
      expect(sub!.planCode).toBe('free_cycle');
      expect(sub!.status).toBe('active');
    });

    it('is idempotent while a pass invoice is still open', async () => {
      const res = await authed('/api/v1/billing/pass/purchase', {
        method: 'POST',
        body: JSON.stringify({ planCode: 'grower' }),
      }, token);
      expect(res.status).toBe(200);
      expect(res.data.invoice.id).toBe(passInvoice.id);
    });

    it('grants the entitlement on payment and leaves the subscription alone', async () => {
      const pay = await authed(`/api/v1/billing/dev/mock-pay?txRef=${txRef}`, { method: 'GET' }, token);
      expect(pay.status).toBe(200);
      expect(pay.data.success).toBe(true);

      const entitlement = await prisma.entitlement.findUnique({ where: { invoiceId: passInvoice.id } });
      expect(entitlement).toBeTruthy();
      expect(entitlement!.kind).toBe(ENTITLEMENT_KIND_TIER_PASS);
      expect(entitlement!.planCode).toBe('business');
      expect(entitlement!.expiresAt.getTime()).toBeGreaterThan(Date.now());

      const sub = await newestSubscription(orgId);
      expect(sub!.planCode).toBe('free_cycle');
      expect(sub!.status).toBe('active');

      const status = await authed('/api/v1/billing/pass/status', {}, token);
      expect(status.data.activePass.planCode).toBe('business');
      expect(status.data.activePass.daysRemaining).toBeGreaterThanOrEqual(6);
    });

    it('rejects a second pass while one is active', async () => {
      const res = await authed('/api/v1/billing/pass/purchase', {
        method: 'POST',
        body: JSON.stringify({ planCode: 'basic' }),
      }, token);
      expect(res.status).toBe(400);
      expect(res.data.error).toBe('PASS_ALREADY_ACTIVE');
    });

    it('extends the active pass when a duplicate payable invoice settles', async () => {
      // A second pass invoice paid while one is active must not leave the
      // customer paid-but-ungranted — the running pass extends instead.
      const sub = await newestSubscription(orgId);
      const dupRef = `dup-pass-${Date.now()}`;
      await prisma.invoice.create({
        data: {
          organizationId: orgId,
          subscriptionId: sub!.id,
          invoiceNumber: `INV-DUP-${Date.now()}`,
          planCode: 'tier_pass_7d',
          billingCycle: 'pass_7d',
          amountDue: 44,
          amountPaid: 0,
          currency: 'ZMW',
          status: 'open',
          periodStart: new Date(),
          periodEnd: new Date(Date.now() + 7 * 86400000),
          dueDate: new Date(Date.now() + 3 * 86400000),
          provider: 'flutterwave',
          providerRef: dupRef,
          metadata: { entitlementPlanCode: 'basic', entitlementKind: ENTITLEMENT_KIND_TIER_PASS },
        },
      });

      const before = await prisma.entitlement.findUnique({ where: { invoiceId: passInvoice.id } });
      const result = await processPaymentEvent(prisma, { txRef: dupRef });
      expect(result.success).toBe(true);

      // Still exactly one entitlement row for the org's pass — extended.
      const ents = await prisma.entitlement.findMany({
        where: { organizationId: orgId, kind: ENTITLEMENT_KIND_TIER_PASS },
      });
      expect(ents).toHaveLength(1);
      expect(ents[0].id).toBe(before!.id);
      expect(ents[0].expiresAt.getTime()).toBeGreaterThan(before!.expiresAt.getTime());

      const extended = await prisma.orgLifecycleEvent.findFirst({
        where: { organizationId: orgId, event: 'pass_extended' },
      });
      expect(extended).toBeTruthy();
    });

    it('revokes the entitlement on a refund event', async () => {
      const result = await processPaymentEvent(prisma, {
        txRef,
        eventType: 'charge.refunded',
        rawPayload: { event: 'charge.refunded' },
      });
      expect(result.success).toBe(true);

      const entitlement = await prisma.entitlement.findUnique({ where: { invoiceId: passInvoice.id } });
      expect(entitlement!.expiresAt.getTime()).toBeLessThanOrEqual(Date.now());

      const status = await authed('/api/v1/billing/pass/status', {}, token);
      expect(status.data.activePass).toBeNull();

      const lifecycle = await prisma.orgLifecycleEvent.findFirst({
        where: { organizationId: orgId, event: 'pass_revoked' },
      });
      expect(lifecycle).toBeTruthy();
    });
  });

  describe('remove_ads_addon retirement', () => {
    it('rejects new add-on purchases with ADDON_RETIRED', async () => {
      const reg = await registerUser(`addon-${Date.now()}`);
      const res = await authed('/api/v1/billing/addons/remove_ads_addon/subscribe', {
        method: 'POST',
        body: JSON.stringify({}),
      }, reg.accessToken);
      expect(res.status).toBe(400);
      expect(res.data.error).toBe('ADDON_RETIRED');
    });
  });

  describe('cron free_cycle transitions', () => {
    it('moves an activated expired trial into free_cycle, then suspends past the outer bound', async () => {
      const reg = await registerUser(`cron-${Date.now()}`);
      const orgId = reg.organization.id;

      const sub = await newestSubscription(orgId);
      // Force an expired, activated trial regardless of flag state.
      await prisma.subscription.update({
        where: { id: sub!.id },
        data: { trialEndsAt: new Date(Date.now() - 86400000), status: 'trialing' },
      });
      await prisma.organization.update({
        where: { id: orgId },
        data: { firstFlockActivatedAt: new Date(Date.now() - 15 * 86400000) },
      });

      await runDailyBillingCron(prisma);

      const transitioned = await prisma.subscription.findUnique({ where: { id: sub!.id } });
      expect(transitioned!.planCode).toBe('free_cycle');
      expect(transitioned!.status).toBe('active');
      // 10-week outer bound
      const weeks = (transitioned!.currentPeriodEnd!.getTime() - Date.now()) / (7 * 86400000);
      expect(weeks).toBeGreaterThan(9.5);
      expect(weeks).toBeLessThan(10.5);

      const org = await prisma.organization.findUnique({ where: { id: orgId } });
      expect(org!.planCode).toBe('free_cycle');

      const entered = await prisma.orgLifecycleEvent.findFirst({
        where: { organizationId: orgId, event: 'free_cycle_entered' },
      });
      expect(entered).toBeTruthy();

      // Push currentPeriodEnd 11 weeks into the past → past outer bound +
      // 4-week grace → next cron run suspends.
      await prisma.subscription.update({
        where: { id: sub!.id },
        data: { currentPeriodEnd: new Date(Date.now() - 11 * 7 * 86400000) },
      });
      await runDailyBillingCron(prisma);

      const suspended = await prisma.subscription.findUnique({ where: { id: sub!.id } });
      expect(suspended!.status).toBe('suspended');
      const orgAfter = await prisma.organization.findUnique({ where: { id: orgId } });
      expect(orgAfter!.planCode).toBe('basic');
    }, 60000);

    it('keeps never-activated expired trials on the pay-or-lock path', async () => {
      const reg = await registerUser(`cron-na-${Date.now()}`);
      const orgId = reg.organization.id;
      const sub = await newestSubscription(orgId);
      await prisma.subscription.update({
        where: { id: sub!.id },
        data: { trialEndsAt: new Date(Date.now() - 86400000), status: 'trialing' },
      });
      // firstFlockActivatedAt stays null

      await runDailyBillingCron(prisma);

      const after = await prisma.subscription.findUnique({ where: { id: sub!.id } });
      expect(after!.planCode).toBe('trial');
      expect(after!.status).toBe('past_due');
    }, 60000);
  });
});
