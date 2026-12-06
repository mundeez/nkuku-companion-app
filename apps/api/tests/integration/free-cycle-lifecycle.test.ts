// Free-cycle Phase 3 — gates & enforcement
// (docs/designs/free-cycle-monetization.md): pending-flock permission set,
// chicksCollected read-only, collect/uncollect transitions, free_cycle
// pick endpoint + pick gate, minimal-write mode, archive sweep, and the
// lifecycle payload on /me/access.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';

import { TEST_API_URL, TEST_DATABASE_URL } from '../helpers/env.js';
import { runDailyBillingCron } from '../../src/core/billing/billing.service.js';

const API_URL = TEST_API_URL;
const prisma = new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } } });

async function registerUser(suffix: string) {
  const res = await fetch(`${API_URL}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: `fcl-${suffix}@example.com`,
      password: 'TestPass123!',
      name: `FreeCycleLifecycle ${suffix}`,
      organizationName: `FCL Farm ${suffix}`,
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

async function breedId(token: string) {
  const res = await authed('/api/v1/breeds', {}, token);
  const list = Array.isArray(res.data) ? res.data : res.data.data ?? [];
  return list.find((b: any) => b.name === 'Ross 308')?.id ?? list[0].id;
}

async function createFlock(token: string, bid: string, name: string) {
  return authed('/api/v1/broiler-flocks', {
    method: 'POST',
    body: JSON.stringify({
      name,
      breedId: bid,
      orderDate: '2026-12-01',
      initialCount: 100,
    }),
  }, token);
}

async function collect(token: string, flockId: string, collectionDate?: string) {
  return authed(`/api/v1/broiler-flocks/${flockId}/collect`, {
    method: 'POST',
    body: JSON.stringify(collectionDate ? { collectionDate } : {}),
  }, token);
}

describe('Free-cycle lifecycle — gates & enforcement', () => {
  beforeAll(async () => {
    // Activation-anchored trial ON for this file (same pattern as
    // free-cycle-billing.test.ts — flag seeds OFF until rollout).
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

  describe('pending flock permission set', () => {
    it('creates pending flocks, rejects chicksCollected payloads, enforces the allowlist', async () => {
      const reg = await registerUser(`pend-${Date.now()}`);
      const token = reg.accessToken;
      const bid = await breedId(token);

      // chicksCollected is read-only in create + update payloads.
      const badCreate = await authed('/api/v1/broiler-flocks', {
        method: 'POST',
        body: JSON.stringify({ name: 'Bad', breedId: bid, orderDate: '2026-12-01', initialCount: 10, chicksCollected: true }),
      }, token);
      expect(badCreate.status).toBe(400);
      expect(badCreate.data.error).toBe('CHICKS_COLLECTED_READ_ONLY');

      const created = await createFlock(token, bid, 'Pending Flock');
      expect(created.status).toBe(200);
      const flock = created.data;
      expect(flock.chicksCollected).toBe(false);

      const badPatch = await authed(`/api/v1/broiler-flocks/${flock.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ chicksCollected: true }),
      }, token);
      expect(badPatch.status).toBe(400);
      expect(badPatch.data.error).toBe('CHICKS_COLLECTED_READ_ONLY');

      // Outside the pending allowlist → 402 PENDING_FLOCK.
      const growth = await authed('/api/v1/growth-records', {
        method: 'POST',
        body: JSON.stringify({ flockId: flock.id, recordDate: '2026-12-05', sampleSize: 10, avgWeight: 0.5 }),
      }, token);
      expect(growth.status).toBe(402);
      expect(growth.data.error).toBe('PENDING_FLOCK');

      // Pending flock can't be sold/completed pre-collection.
      const sold = await authed(`/api/v1/broiler-flocks/${flock.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'sold' }),
      }, token);
      expect(sold.status).toBe(402);
      expect(sold.data.error).toBe('PENDING_FLOCK');

      // Inside the allowlist: chick additions + status→cancelled.
      const chick = await authed(`/api/v1/broiler-flocks/${flock.id}/chick-additions`, {
        method: 'POST',
        body: JSON.stringify({ count: 5, reason: 'hatchery_extra', additionDate: '2026-12-02' }),
      }, token);
      expect(chick.status).toBe(200);

      const cancelled = await authed(`/api/v1/broiler-flocks/${flock.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'cancelled' }),
      }, token);
      expect(cancelled.status).toBe(200);
    }, 60000);

    it('collect activates the flock, anchors the trial, and uncollect rolls back', async () => {
      const reg = await registerUser(`coll-${Date.now()}`);
      const token = reg.accessToken;
      const orgId = reg.organization.id;
      const bid = await breedId(token);
      const created = await createFlock(token, bid, 'Collect Flock');
      const flockId = created.data.id;

      // The trial row exists (untimed when the flag cache is warm, timed
      // otherwise — the 60s flag-cache TTL makes either possible here).
      const subBefore = await prisma.subscription.findFirst({
        where: { organizationId: orgId, planCode: 'trial' },
      });
      expect(subBefore).toBeTruthy();

      const res = await collect(token, flockId, '2026-12-03');
      expect(res.status).toBe(200);
      expect(res.data.chicksCollected).toBe(true);
      expect(res.data.collectionDate?.startsWith('2026-12-03')).toBe(true);
      expect(res.data.startDate?.startsWith('2026-12-03')).toBe(true);

      const org = await prisma.organization.findUnique({ where: { id: orgId } });
      expect(org!.firstFlockActivatedAt).not.toBeNull();

      const subAfter = await prisma.subscription.findUnique({ where: { id: subBefore!.id } });
      expect(subAfter!.trialEndsAt).not.toBeNull();
      const days = (subAfter!.trialEndsAt!.getTime() - Date.now()) / 86400000;
      expect(days).toBeGreaterThan(13);
      expect(days).toBeLessThan(15);

      // Idempotent re-collect.
      const again = await collect(token, flockId);
      expect(again.status).toBe(200);
      expect(again.data.chicksCollected).toBe(true);

      // Lifecycle event written (trial_started only fires when anchoring
      // an untimed trial — flag-cache dependent; first_flock_activated
      // is unconditional on first activation).
      const evt = await prisma.orgLifecycleEvent.findFirst({
        where: { organizationId: orgId, event: 'first_flock_activated' },
      });
      expect(evt).toBeTruthy();

      // Un-collect: this flock has no child records, so the window check
      // passes regardless of the collectionDate age.
      const un = await authed(`/api/v1/broiler-flocks/${flockId}/uncollect`, { method: 'POST', body: '{}' }, token);
      expect(un.status).toBe(200);
      const org2 = await prisma.organization.findUnique({ where: { id: orgId } });
      expect(org2!.firstFlockActivatedAt).toBeNull();
      // trialEndsAt rollback depends on the API's flag cache state —
      // assert only the deterministic org-level rollback here.
    }, 60000);

    it('post-activation pending flocks are read-only (cancel-only)', async () => {
      const reg = await registerUser(`post-${Date.now()}`);
      const token = reg.accessToken;
      const bid = await breedId(token);

      // Activate org with flock A.
      const a = await createFlock(token, bid, 'Active Flock');
      await collect(token, a.data.id);

      // Create pending flock B — post-activation pending = read-only.
      const b = await createFlock(token, bid, 'Pending Flock B');
      expect(b.status).toBe(200);
      const growth = await authed('/api/v1/growth-records', {
        method: 'POST',
        body: JSON.stringify({ flockId: b.data.id, recordDate: '2026-12-05', sampleSize: 10, avgWeight: 0.5 }),
      }, token);
      expect(growth.status).toBe(402);
      expect(growth.data.error).toBe('PENDING_FLOCK');

      // status→cancelled still allowed for cleanup.
      const cancel = await authed(`/api/v1/broiler-flocks/${b.data.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'cancelled' }),
      }, token);
      expect(cancel.status).toBe(200);
    }, 60000);
  });

  describe('free_cycle pick gate', () => {
    it('enforces pick, allows re-pick until first non-minimal record, then locks', async () => {
      const reg = await registerUser(`pick-${Date.now()}`);
      const token = reg.accessToken;
      const orgId = reg.organization.id;
      const bid = await breedId(token);

      // Two collected flocks.
      const f1 = await createFlock(token, bid, 'Pick Flock 1');
      await collect(token, f1.data.id, '2026-12-01');
      const f2 = await createFlock(token, bid, 'Pick Flock 2');
      await collect(token, f2.data.id, '2026-12-02');
      const f3 = await createFlock(token, bid, 'Pick Flock 3');
      await collect(token, f3.data.id, '2026-12-03');

      // Flip org into free_cycle (what the cron does at trial expiry).
      const sub = await prisma.subscription.findFirst({ where: { organizationId: orgId, planCode: { in: ['trial', 'free_cycle'] } }, orderBy: { createdAt: 'desc' } });
      await prisma.subscription.update({
        where: { id: sub!.id },
        data: {
          planCode: 'free_cycle',
          status: 'active',
          currentPeriodStart: new Date(),
          currentPeriodEnd: new Date(Date.now() + 70 * 86400000),
        },
      });
      await prisma.organization.update({
        where: { id: orgId },
        data: { planCode: 'free_cycle', freeCycleFlockId: f1.data.id },
      });

      // Non-picked flock: growth denied, welfare allowed.
      const growthDenied = await authed('/api/v1/growth-records', {
        method: 'POST',
        body: JSON.stringify({ flockId: f2.data.id, recordDate: '2026-12-05', sampleSize: 10, avgWeight: 0.5 }),
      }, token);
      expect(growthDenied.status).toBe(402);
      expect(growthDenied.data.error).toBe('FLOCK_NOT_PICKED');

      const mortalityOk = await authed('/api/v1/mortality-events', {
        method: 'POST',
        body: JSON.stringify({ flockId: f2.data.id, eventDate: '2026-12-05', count: 2, cause: 'test' }),
      }, token);
      expect(mortalityOk.status).toBe(200);

      // Re-pick f1 → f2.
      const pick = await authed('/api/v1/organizations/free-cycle-pick', {
        method: 'POST',
        body: JSON.stringify({ flockId: f2.data.id }),
      }, token);
      expect(pick.status).toBe(200);
      expect(pick.data.freeCyclePickCount).toBe(1);

      // Old pick f1 now gated; new pick f2 writable.
      const growthF1 = await authed('/api/v1/growth-records', {
        method: 'POST',
        body: JSON.stringify({ flockId: f1.data.id, recordDate: '2026-12-05', sampleSize: 10, avgWeight: 0.5 }),
      }, token);
      expect(growthF1.status).toBe(402);
      expect(growthF1.data.error).toBe('FLOCK_NOT_PICKED');

      const growthF2 = await authed('/api/v1/growth-records', {
        method: 'POST',
        body: JSON.stringify({ flockId: f2.data.id, recordDate: '2026-12-05', sampleSize: 10, avgWeight: 0.6 }),
      }, token);
      expect(growthF2.status).toBe(200);

      // First non-minimal record on f2 → pick is now locked.
      const pickLocked = await authed('/api/v1/organizations/free-cycle-pick', {
        method: 'POST',
        body: JSON.stringify({ flockId: f3.data.id }),
      }, token);
      expect(pickLocked.status).toBe(409);
      expect(pickLocked.data.error).toBe('PICK_LOCKED');

      // /me/access exposes the lifecycle payload.
      const access = await authed('/api/v1/organizations/me/access', {}, token);
      expect(access.status).toBe(200);
      expect(access.data.state).toBe('free_cycle');
      expect(access.data.lifecycleState).toBe('free_cycle');
      expect(access.data.freeCycleFlockId).toBe(f2.data.id);
      expect(access.data.freeCyclePickCount).toBe(1);
      expect(access.data.showAds).toBe(true);
    }, 90000);

    it('minimal-write mode after the outer bound: welfare only', async () => {
      const reg = await registerUser(`min-${Date.now()}`);
      const token = reg.accessToken;
      const orgId = reg.organization.id;
      const bid = await breedId(token);

      const f1 = await createFlock(token, bid, 'Min Flock');
      await collect(token, f1.data.id);

      const sub = await prisma.subscription.findFirst({ where: { organizationId: orgId }, orderBy: { createdAt: 'desc' } });
      await prisma.subscription.update({
        where: { id: sub!.id },
        data: {
          planCode: 'free_cycle',
          status: 'active',
          currentPeriodStart: new Date(Date.now() - 80 * 86400000),
          currentPeriodEnd: new Date(Date.now() - 86400000), // bound passed
        },
      });
      await prisma.organization.update({
        where: { id: orgId },
        data: { planCode: 'free_cycle', freeCycleFlockId: f1.data.id },
      });

      const access = await authed('/api/v1/organizations/me/access', {}, token);
      expect(access.data.state).toBe('minimal_write');
      expect(access.data.minimalWrite).toBe(true);

      // Even the picked flock: growth denied, feed/mortality/water allowed.
      const growth = await authed('/api/v1/growth-records', {
        method: 'POST',
        body: JSON.stringify({ flockId: f1.data.id, recordDate: '2026-12-05', sampleSize: 10, avgWeight: 0.5 }),
      }, token);
      expect(growth.status).toBe(402);
      expect(growth.data.error).toBe('MINIMAL_WRITE');

      const feed = await authed('/api/v1/feed-records', {
        method: 'POST',
        body: JSON.stringify({ flockId: f1.data.id, recordDate: '2026-12-05', feedType: 'starter', quantityKg: 5 }),
      }, token);
      expect(feed.status).toBe(200);
    }, 60000);
  });

  describe('setup archive sweep', () => {
    it('archives never-activated orgs inactive >180d; login reactivates', async () => {
      const reg = await registerUser(`arch-${Date.now()}`);
      const token = reg.accessToken;
      const orgId = reg.organization.id;

      // Simulate 200 days of inactivity, never activated.
      await prisma.organization.update({
        where: { id: orgId },
        data: { lastActiveAt: new Date(Date.now() - 200 * 86400000) },
      });

      await runDailyBillingCron(prisma);

      const org = await prisma.organization.findUnique({ where: { id: orgId } });
      expect(org!.archivedAt).not.toBeNull();
      expect(org!.setupWarnedAt).not.toBeNull();

      const evt = await prisma.orgLifecycleEvent.findFirst({
        where: { organizationId: orgId, event: 'archived' },
      });
      expect(evt).toBeTruthy();

      // Mutations blocked with ORG_ARCHIVED; reads still work.
      const bid = await breedId(token);
      const blocked = await createFlock(token, bid, 'Archived Flock');
      expect(blocked.status).toBe(402);
      expect(blocked.data.error).toBe('ORG_ARCHIVED');
      expect((await authed('/api/v1/broiler-flocks', {}, token)).status).toBe(200);

      // First successful login clears archivedAt (self-serve reactivation).
      const member = await prisma.organizationMember.findFirst({
        where: { organizationId: orgId },
        include: { user: { select: { email: true } } },
      });
      const loginRes = await fetch(`${API_URL}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: member!.user.email, password: 'TestPass123!' }),
      });
      expect(loginRes.status).toBe(200);
      const orgAfter = await prisma.organization.findUnique({ where: { id: orgId } });
      expect(orgAfter!.archivedAt).toBeNull();
      expect(orgAfter!.lastActiveAt!.getTime()).toBeGreaterThan(Date.now() - 60000);
    }, 90000);

    it('warns at >90d without archiving', async () => {
      const reg = await registerUser(`warn-${Date.now()}`);
      const orgId = reg.organization.id;
      await prisma.organization.update({
        where: { id: orgId },
        data: { lastActiveAt: new Date(Date.now() - 100 * 86400000) },
      });

      await runDailyBillingCron(prisma);

      const org = await prisma.organization.findUnique({ where: { id: orgId } });
      expect(org!.setupWarnedAt).not.toBeNull();
      expect(org!.archivedAt).toBeNull();
    }, 60000);
  });
});
