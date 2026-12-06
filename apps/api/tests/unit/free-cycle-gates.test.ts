// Free-cycle gates unit tests (docs/designs/free-cycle-monetization.md)
// Covers evaluateFlockWrite (pending allowlist, post-activation pending
// read-only, free_cycle pick gate, derived minimal-write, suspended
// welfare-only, completed-flock lock, impersonation bypass) and the
// resolveAdPolicy matrix (raw-status reads — never effective plan code).

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { evaluateFlockWrite } from '../../src/modules/broiler-flocks/check-flock-locked.js';
import { resolveAdPolicy } from '../../src/core/ads/policy.js';
import { ENTITLEMENT_KIND_TIER_PASS } from '../../src/core/entitlements/entitlement.service.js';

const prisma = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });

const RUN = Date.now().toString(36);
let breedId: string;

function req(orgId: string, method: string, url: string, role = 'owner', impersonation = false) {
  return {
    authUser: { userId: 'u', organizationId: orgId, role, impersonation },
    method,
    url,
    body: {},
    params: {},
  } as any;
}

async function mkOrg(suffix: string, opts: {
  firstActivated?: Date | null;
  freeCycleFlockId?: string | null;
  archivedAt?: Date | null;
  isDemo?: boolean;
  sub?: { planCode: string; status: string; currentPeriodEnd?: Date | null; priceOverride?: number | null } | null;
} = {}) {
  const org = await prisma.organization.create({
    data: {
      name: `Gate ${suffix} ${RUN}`,
      country: 'ZM',
      currency: 'ZMW',
      isDemo: opts.isDemo ?? false,
      firstFlockActivatedAt: opts.firstActivated ?? null,
      freeCycleFlockId: opts.freeCycleFlockId ?? null,
      archivedAt: opts.archivedAt ?? null,
    },
  });
  if (opts.sub !== null) {
    const s = opts.sub ?? { planCode: 'trial', status: 'trialing' };
    await prisma.subscription.create({
      data: {
        organizationId: org.id,
        planCode: s.planCode,
        billingCycle: 'monthly',
        status: s.status,
        currentPeriodStart: new Date(),
        currentPeriodEnd: s.currentPeriodEnd ?? null,
        priceOverride: s.priceOverride ?? null,
      },
    });
    await prisma.organization.update({ where: { id: org.id }, data: { planCode: s.planCode } });
  }
  return org;
}

async function mkFlock(orgId: string, suffix: string, opts: {
  chicksCollected?: boolean;
  status?: 'active' | 'sold' | 'completed' | 'cancelled';
  collectionDate?: Date | null;
} = {}) {
  return prisma.broilerFlock.create({
    data: {
      organizationId: orgId,
      name: `Flock ${suffix} ${RUN}`,
      breedId,
      initialCount: 100,
      currentCount: 100,
      chicksCollected: opts.chicksCollected ?? false,
      collectionDate: opts.collectionDate ?? null,
      status: opts.status ?? 'active',
    },
  });
}

beforeAll(async () => {
  const breed = await prisma.breed.upsert({
    where: { name: `Gate Breed ${RUN}` },
    update: {},
    create: { name: `Gate Breed ${RUN}`, supplier: 'Test' },
  });
  breedId = breed.id;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('evaluateFlockWrite — pending flock (pre-activation)', () => {
  it('allows the pending permission set and denies everything else', async () => {
    const org = await mkOrg('pend', { sub: { planCode: 'trial', status: 'trialing' } });
    const flock = await mkFlock(org.id, 'pend');

    // Allowed: chick additions, feed-record create, feed-purchase create,
    // collect/uncollect transitions.
    for (const [method, url] of [
      ['POST', `/api/v1/broiler-flocks/${flock.id}/chick-additions`],
      ['DELETE', `/api/v1/broiler-flocks/${flock.id}/chick-additions/x`],
      ['POST', '/api/v1/feed-records'],
      ['POST', '/api/v1/feed-records/bulk'],
      ['POST', '/api/v1/feed-purchases'],
      ['POST', `/api/v1/broiler-flocks/${flock.id}/collect`],
    ] as const) {
      const d = await evaluateFlockWrite(prisma, req(org.id, method, url), flock.id);
      expect(d.allow, `${method} ${url}`).toBe(true);
    }

    // Denied: growth records, feed-record PATCH/DELETE, procurement
    // reads/writes outside the allowlist, water/mortality (not pending-allowed).
    for (const [method, url] of [
      ['POST', '/api/v1/growth-records'],
      ['PATCH', '/api/v1/feed-records/some-id'],
      ['DELETE', '/api/v1/feed-records/some-id'],
      ['GET', '/api/v1/feed-purchases'],
      ['PATCH', '/api/v1/feed-purchases/some-id'],
      ['POST', '/api/v1/water-records'],
      ['POST', '/api/v1/mortality-events'],
      ['POST', '/api/v1/feed-bags'],
    ] as const) {
      const d = await evaluateFlockWrite(prisma, req(org.id, method, url), flock.id);
      expect(d.allow, `${method} ${url}`).toBe(false);
      if (!d.allow) {
        expect(d.status).toBe(402);
        expect(d.error).toBe('PENDING_FLOCK');
      }
    }
  });

  it('denies the 21st pending feed purchase org-wide', async () => {
    const org = await mkOrg('cap', { sub: { planCode: 'trial', status: 'trialing' } });
    const flock = await mkFlock(org.id, 'cap');
    // Seed 20 feed purchases for the org (feedStageId is optional).
    for (let i = 0; i < 20; i++) {
      await prisma.feedPurchase.create({
        data: {
          organizationId: org.id,
          flockId: flock.id,
          purchaseDate: new Date(),
          stageName: 'Starter',
          bagSizeKg: 50,
          bagsPurchased: 1,
          unitPriceZmw: 50,
          totalCostZmw: 50,
        },
      });
    }
    const d = await evaluateFlockWrite(
      prisma,
      req(org.id, 'POST', '/api/v1/feed-purchases'),
      flock.id,
    );
    expect(d.allow).toBe(false);
    if (!d.allow) expect(d.error).toBe('PENDING_PURCHASE_LIMIT');
  });

  it('post-activation pending flocks are fully read-only', async () => {
    const org = await mkOrg('postact', {
      firstActivated: new Date(Date.now() - 20 * 86400000),
      sub: { planCode: 'trial', status: 'trialing' },
    });
    const flock = await mkFlock(org.id, 'postact');
    for (const [method, url] of [
      ['POST', `/api/v1/broiler-flocks/${flock.id}/chick-additions`],
      ['POST', '/api/v1/feed-records'],
      ['POST', `/api/v1/broiler-flocks/${flock.id}/collect`],
    ] as const) {
      const d = await evaluateFlockWrite(prisma, req(org.id, method, url), flock.id);
      expect(d.allow, `${method} ${url}`).toBe(false);
      if (!d.allow) expect(d.error).toBe('PENDING_FLOCK');
    }
  });
});

describe('evaluateFlockWrite — free_cycle pick gate + minimal-write', () => {
  async function freeCycleOrg(suffix: string, periodEnd: Date) {
    const org = await mkOrg(suffix, {
      firstActivated: new Date(Date.now() - 30 * 86400000),
      sub: { planCode: 'free_cycle', status: 'active', currentPeriodEnd: periodEnd },
    });
    return org;
  }

  it('non-picked collected flock: welfare writes only', async () => {
    const org = await freeCycleOrg('fc1', new Date(Date.now() + 30 * 86400000));
    const pickedFlock = await mkFlock(org.id, 'picked', { chicksCollected: true, collectionDate: new Date() });
    const other = await mkFlock(org.id, 'other', { chicksCollected: true, collectionDate: new Date() });
    await prisma.organization.update({ where: { id: org.id }, data: { freeCycleFlockId: pickedFlock.id } });

    // Non-picked: growth denied, mortality/feed/water POST allowed.
    let d = await evaluateFlockWrite(prisma, req(org.id, 'POST', '/api/v1/growth-records'), other.id);
    expect(d.allow).toBe(false);
    if (!d.allow) expect(d.error).toBe('FLOCK_NOT_PICKED');

    for (const url of ['/api/v1/mortality-events', '/api/v1/feed-records', '/api/v1/water-records']) {
      d = await evaluateFlockWrite(prisma, req(org.id, 'POST', url), other.id);
      expect(d.allow, url).toBe(true);
    }
    // Welfare DELETE stays locked (create + amend only).
    d = await evaluateFlockWrite(prisma, req(org.id, 'DELETE', '/api/v1/feed-records/x'), other.id);
    expect(d.allow).toBe(false);

    // Picked flock: full writes.
    d = await evaluateFlockWrite(prisma, req(org.id, 'POST', '/api/v1/growth-records'), pickedFlock.id);
    expect(d.allow).toBe(true);
  });

  it('bulk delete evaluates as DELETE — POST /bulk {action:delete} cannot ride welfare POST semantics', async () => {
    const org = await freeCycleOrg('fc-bulk', new Date(Date.now() - 86400000)); // minimal-write
    const pickedFlock = await mkFlock(org.id, 'bulkpick', { chicksCollected: true, collectionDate: new Date() });
    await prisma.organization.update({ where: { id: org.id }, data: { freeCycleFlockId: pickedFlock.id } });

    // Same URL + POST as a welfare create — but the bulk delete branch
    // passes methodOverride 'DELETE', so minimal-write must deny it.
    const bulkDelete = await evaluateFlockWrite(
      prisma,
      req(org.id, 'POST', '/api/v1/feed-records/bulk'),
      pickedFlock.id,
      'DELETE',
    );
    expect(bulkDelete.allow).toBe(false);
    if (!bulkDelete.allow) expect(bulkDelete.error).toBe('MINIMAL_WRITE');

    // And on a non-picked flock in NORMAL mode, bulk delete is denied
    // while the welfare create stays allowed.
    const org2 = await freeCycleOrg('fc-bulk2', new Date(Date.now() + 30 * 86400000));
    const pick2 = await mkFlock(org2.id, 'bulknp-pick', { chicksCollected: true, collectionDate: new Date() });
    const other2 = await mkFlock(org2.id, 'bulknp-other', { chicksCollected: true, collectionDate: new Date() });
    await prisma.organization.update({ where: { id: org2.id }, data: { freeCycleFlockId: pick2.id } });

    const create = await evaluateFlockWrite(prisma, req(org2.id, 'POST', '/api/v1/feed-records/bulk'), other2.id);
    expect(create.allow).toBe(true);
    const del = await evaluateFlockWrite(prisma, req(org2.id, 'POST', '/api/v1/feed-records/bulk'), other2.id, 'DELETE');
    expect(del.allow).toBe(false);
    if (!del.allow) expect(del.error).toBe('FLOCK_NOT_PICKED');
  });

  it('past currentPeriodEnd → minimal-write on every flock', async () => {
    const org = await freeCycleOrg('fc2', new Date(Date.now() - 86400000));
    const pickedFlock = await mkFlock(org.id, 'picked2', { chicksCollected: true, collectionDate: new Date() });
    await prisma.organization.update({ where: { id: org.id }, data: { freeCycleFlockId: pickedFlock.id } });

    // Even the PICKED flock drops to minimal-write after the outer bound.
    let d = await evaluateFlockWrite(prisma, req(org.id, 'POST', '/api/v1/growth-records'), pickedFlock.id);
    expect(d.allow).toBe(false);
    if (!d.allow) expect(d.error).toBe('MINIMAL_WRITE');

    d = await evaluateFlockWrite(prisma, req(org.id, 'POST', '/api/v1/feed-records'), pickedFlock.id);
    expect(d.allow).toBe(true);
  });

  it('an active tier pass lifts the org off free_cycle gating', async () => {
    const org = await freeCycleOrg('fc3', new Date(Date.now() + 30 * 86400000));
    const pickedFlock = await mkFlock(org.id, 'picked3', { chicksCollected: true, collectionDate: new Date() });
    const other = await mkFlock(org.id, 'other3', { chicksCollected: true, collectionDate: new Date() });
    await prisma.organization.update({ where: { id: org.id }, data: { freeCycleFlockId: pickedFlock.id } });
    await prisma.entitlement.create({
      data: {
        organizationId: org.id,
        kind: ENTITLEMENT_KIND_TIER_PASS,
        planCode: 'business',
        expiresAt: new Date(Date.now() + 7 * 86400000),
      },
    });

    const d = await evaluateFlockWrite(prisma, req(org.id, 'POST', '/api/v1/growth-records'), other.id);
    expect(d.allow).toBe(true);
  });
});

describe('evaluateFlockWrite — suspended + completed + impersonation', () => {
  it('suspended org: welfare writes on active flocks only', async () => {
    const org = await mkOrg('susp', { sub: { planCode: 'basic', status: 'suspended' } });
    const active = await mkFlock(org.id, 'act', { chicksCollected: true, status: 'active' });
    const done = await mkFlock(org.id, 'done', { chicksCollected: true, status: 'completed' });

    let d = await evaluateFlockWrite(prisma, req(org.id, 'POST', '/api/v1/growth-records'), active.id);
    expect(d.allow).toBe(false);
    if (!d.allow) expect(d.error).toBe('ORG_LOCKED');

    d = await evaluateFlockWrite(prisma, req(org.id, 'POST', '/api/v1/feed-records'), active.id);
    expect(d.allow).toBe(true);

    // Welfare writes need status='active' — completed flock stays locked.
    d = await evaluateFlockWrite(prisma, req(org.id, 'POST', '/api/v1/feed-records'), done.id);
    expect(d.allow).toBe(false);
  });

  it('completed flock: non-owner 403, owner bypass', async () => {
    const org = await mkOrg('comp', { sub: { planCode: 'basic', status: 'active' } });
    const flock = await mkFlock(org.id, 'comp', { chicksCollected: true, status: 'completed' });

    let d = await evaluateFlockWrite(prisma, req(org.id, 'POST', '/api/v1/growth-records', 'manager'), flock.id);
    expect(d.allow).toBe(false);
    if (!d.allow) expect(d.error).toBe('FLOCK_COMPLETED');

    d = await evaluateFlockWrite(prisma, req(org.id, 'POST', '/api/v1/growth-records', 'owner'), flock.id);
    expect(d.allow).toBe(true);
  });

  it('impersonation bypasses every rule', async () => {
    const org = await mkOrg('imp', {
      firstActivated: null,
      sub: { planCode: 'free_cycle', status: 'active', currentPeriodEnd: new Date(Date.now() - 86400000) },
    });
    const flock = await mkFlock(org.id, 'imp');
    const d = await evaluateFlockWrite(prisma, req(org.id, 'POST', '/api/v1/growth-records', 'viewer', true), flock.id);
    expect(d.allow).toBe(true);
  });
});

describe('resolveAdPolicy matrix', () => {
  async function policyFor(orgId: string) {
    return resolveAdPolicy(prisma, orgId);
  }

  it('free_cycle → house ads', async () => {
    const org = await mkOrg('adfc', {
      firstActivated: new Date(),
      sub: { planCode: 'free_cycle', status: 'active', currentPeriodEnd: new Date(Date.now() + 86400000) },
    });
    expect(await policyFor(org.id)).toEqual({ banner: true, native: true });
  });

  it('suspended free_cycle → house ads (raw status, not aliased basic)', async () => {
    const org = await mkOrg('adsusfc', {
      firstActivated: new Date(),
      sub: { planCode: 'free_cycle', status: 'suspended' },
    });
    expect(await policyFor(org.id)).toEqual({ banner: true, native: true });
  });

  it('suspended paid plan → house ads', async () => {
    const org = await mkOrg('adsusb', {
      firstActivated: new Date(),
      sub: { planCode: 'business', status: 'suspended' },
    });
    expect(await policyFor(org.id)).toEqual({ banner: true, native: true });
  });

  it('priceOverride=0 grandfathered → house ads', async () => {
    const org = await mkOrg('adgrand', {
      firstActivated: new Date(),
      sub: { planCode: 'basic', status: 'active', priceOverride: 0 },
    });
    expect(await policyFor(org.id)).toEqual({ banner: true, native: true });
  });

  it('active tier pass → no ads', async () => {
    const org = await mkOrg('adpass', {
      firstActivated: new Date(),
      sub: { planCode: 'free_cycle', status: 'active', currentPeriodEnd: new Date(Date.now() + 86400000) },
    });
    await prisma.entitlement.create({
      data: {
        organizationId: org.id,
        kind: ENTITLEMENT_KIND_TIER_PASS,
        planCode: 'business',
        expiresAt: new Date(Date.now() + 86400000),
      },
    });
    expect(await policyFor(org.id)).toEqual({ banner: false, native: false });
  });

  it('trialing / paying / setup / archived / demo → no ads', async () => {
    const cases: [string, any][] = [
      ['adtrial', { firstActivated: new Date(), sub: { planCode: 'trial', status: 'trialing' } }],
      ['adpaid', { firstActivated: new Date(), sub: { planCode: 'grower', status: 'active' } }],
      ['adsetup', { sub: { planCode: 'trial', status: 'trialing' } }],
      ['adarch', { firstActivated: new Date(), archivedAt: new Date(), sub: { planCode: 'free_cycle', status: 'active' } }],
      ['addemo', { isDemo: true, firstActivated: new Date(), sub: { planCode: 'free_cycle', status: 'active' } }],
    ];
    for (const [suffix, opts] of cases) {
      const org = await mkOrg(suffix, opts);
      expect(await policyFor(org.id), suffix).toEqual({ banner: false, native: false });
    }
  });
});
