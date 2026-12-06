import { describe, it, expect, beforeAll } from 'vitest';

import { TEST_API_URL } from '../helpers/env.js';
const API_URL = TEST_API_URL;

async function login() {
  const res = await fetch(`${API_URL}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'owner@nkuku.local', password: 'change_me' }),
  });
  const data = await res.json();
  return data.accessToken as string;
}

async function api(path: string, token: string, options: RequestInit = {}) {
  return fetch(`${API_URL}${path}`, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...options.headers },
  });
}

describe('Feed Projection & Purchases API', () => {
  let token: string;
  let supplierId: string;
  let flockId: string;
  let purchaseId: string;

  beforeAll(async () => {
    token = await login();

    // Find a supplier that has feed stages
    const suppliersRes = await api('/api/v1/suppliers', token);
    const suppliers = await suppliersRes.json();
    const supplierWithFeed = suppliers.find((s: any) =>
      s.feedStages && s.feedStages.some((fs: any) => fs.stageType === 'feed')
    );
    expect(supplierWithFeed).toBeDefined();
    supplierId = supplierWithFeed.id;

    // Create a test flock linked to this supplier
    const breedsRes = await api('/api/v1/breeds', token);
    const breeds = await breedsRes.json();
    const breedId = breeds.find((b: any) => b.name === 'Ross 308').id;

    const flockRes = await api('/api/v1/broiler-flocks', token, {
      method: 'POST',
      body: JSON.stringify({
        name: 'Feed Projection Test Flock',
        breedId,
        supplierId,
        orderDate: '2026-08-01',
        initialCount: 1000,
        targetWeight: 2.5,
        targetAge: 42,
        feedTransitionDay: 11,
        collectionDate: '2026-08-05',
      }),
    });
    const flock = await flockRes.json();
    expect(flock.id).toBeDefined();
    flockId = flock.id;
    await api(`/api/v1/broiler-flocks/${flockId}/collect`, token, { method: 'POST', body: '{}' });
  });

  describe('GET /api/v1/broiler-flocks/:id/feed-projection', () => {
    it('returns per-stage feed projection with required/purchased/remaining', async () => {
      const res = await api(`/api/v1/broiler-flocks/${flockId}/feed-projection`, token);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.flockId).toBe(flockId);
      expect(data.stages).toBeDefined();
      expect(data.stages.length).toBeGreaterThan(0);
      expect(data.totals).toBeDefined();
      expect(data.totals.bagsRequired).toBeGreaterThan(0);
      expect(data.totals.bagsPurchased).toBe(0); // no purchases yet
      // bagsRemaining is physical stock on hand (purchased bags not yet
      // finished) — with nothing purchased, nothing is left.
      expect(data.totals.bagsRemaining).toBe(0);

      // Each stage should have the required fields
      const stage = data.stages[0];
      expect(stage.stageName).toBeDefined();
      expect(stage.bagsRequired).toBeGreaterThan(0);
      expect(stage.bagsPurchased).toBe(0);
      expect(stage.bagsRemaining).toBe(0); // no physical stock on hand
      expect(stage.status).toBe('not_started');
      expect(stage.bagSizeKg).toBeGreaterThan(0);
      expect(stage.unitPriceZmw).toBeGreaterThanOrEqual(0);
    });

    it('returns 404 for non-existent flock', async () => {
      const res = await api('/api/v1/broiler-flocks/00000000-0000-0000-0000-000000000000/feed-projection', token);
      expect(res.status).toBe(404);
    });
  });

  describe('POST /api/v1/feed-purchases', () => {
    it('creates a feed purchase and auto-creates a FinancialRecord', async () => {
      // First get the feed stage details to know the bag size and price
      const projRes = await api(`/api/v1/broiler-flocks/${flockId}/feed-projection`, token);
      const proj = await projRes.json();
      const stage = proj.stages[0];

      // Use a fixed unit price to ensure totalCostZmw > 0 (some seeded stages may have 0 price)
      const unitPrice = stage.unitPriceZmw > 0 ? stage.unitPriceZmw : 750;
      const bagsToBuy = Math.min(5, Math.max(1, stage.bagsRequired));

      const res = await api('/api/v1/feed-purchases', token, {
        method: 'POST',
        body: JSON.stringify({
          flockId,
          feedStageId: stage.feedStageId,
          stageName: stage.stageName,
          bagSizeKg: stage.bagSizeKg,
          bagsPurchased: bagsToBuy,
          unitPriceZmw: unitPrice,
          purchaseDate: '2026-08-10',
          notes: 'Test purchase',
        }),
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.id).toBeDefined();
      purchaseId = data.id; // Set before assertions so subsequent tests can use it
      expect(data.bagsPurchased).toBe(bagsToBuy);
      expect(Number(data.totalCostZmw)).toBeGreaterThan(0);
    });

    it('updates the projection to reflect the purchase', async () => {
      const res = await api(`/api/v1/broiler-flocks/${flockId}/feed-projection`, token);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.totals.bagsPurchased).toBeGreaterThan(0);
      expect(data.totals.bagsRemaining).toBeLessThan(data.totals.bagsRequired);

      const stage = data.stages[0];
      expect(stage.bagsPurchased).toBeGreaterThan(0);
      // Status should be partial or complete depending on how many we bought
      expect(['partial', 'complete']).toContain(stage.status);
    });

    it('verifies a FinancialRecord was auto-created', async () => {
      const res = await api(`/api/v1/financial-records?flockId=${flockId}`, token);
      expect(res.status).toBe(200);
      const records = await res.json();
      const feedPurchaseFR = records.find((r: any) =>
        r.sourceTable === 'feed_purchases' && r.sourceRecordId === purchaseId
      );
      expect(feedPurchaseFR).toBeDefined();
      expect(feedPurchaseFR.category).toBe('feed');
      expect(feedPurchaseFR.isIncome).toBe(false);
      expect(Number(feedPurchaseFR.amountZmw)).toBeGreaterThan(0);
    });
  });

  describe('GET /api/v1/feed-purchases', () => {
    it('lists purchases for a flock', async () => {
      const res = await api(`/api/v1/feed-purchases?flockId=${flockId}`, token);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.length).toBeGreaterThan(0);
      expect(data.some((p: any) => p.id === purchaseId)).toBe(true);
    });
  });

  describe('PATCH /api/v1/feed-purchases/:id', () => {
    it('updates a feed purchase', async () => {
      const res = await api(`/api/v1/feed-purchases/${purchaseId}`, token, {
        method: 'PATCH',
        body: JSON.stringify({ bagsPurchased: 10, notes: 'Updated test purchase' }),
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.bagsPurchased).toBe(10);
      expect(data.notes).toBe('Updated test purchase');
    });
  });

  describe('Flock list includes feed projection summary', () => {
    it('returns feedProjection array on each flock in the list', async () => {
      const res = await api('/api/v1/broiler-flocks', token);
      expect(res.status).toBe(200);
      const flocks = await res.json();
      const testFlock = flocks.find((f: any) => f.id === flockId);
      expect(testFlock).toBeDefined();
      expect(testFlock.feedProjection).toBeDefined();
      expect(Array.isArray(testFlock.feedProjection)).toBe(true);
      if (testFlock.feedProjection.length > 0) {
        const fp = testFlock.feedProjection[0];
        expect(fp.stageName).toBeDefined();
        expect(fp.bagsRequired).toBeGreaterThan(0);
        expect(fp.bagsPurchased).toBeGreaterThanOrEqual(0);
        expect(fp.status).toBeDefined();
      }
    });
  });

  describe('DELETE /api/v1/feed-purchases/:id', () => {
    it('deletes a feed purchase and reverses the journal entry', async () => {
      const res = await api(`/api/v1/feed-purchases/${purchaseId}`, token, {
        method: 'DELETE',
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.deleted).toBe(true);

      // Verify projection no longer counts this purchase
      const projRes = await api(`/api/v1/broiler-flocks/${flockId}/feed-projection`, token);
      const proj = await projRes.json();
      // bagsPurchased should be 0 again (or reduced) after deletion
      const stage = proj.stages[0];
      expect(stage.bagsPurchased).toBe(0);
    });
  });

  describe('Grouped types view (25kg/50kg variants share one requirement)', () => {
    let typeFlockId: string;
    let stage50: any;
    let stage25: any;

    beforeAll(async () => {
      // Dedicated supplier with one feed type offered in 50kg and 25kg variants
      const supRes = await api('/api/v1/suppliers', token, {
        method: 'POST',
        body: JSON.stringify({ name: `Variant Feeds Test Co ${Date.now()}`, chickenType: 'broiler' }),
      });
      const sup = await supRes.json();
      expect(sup.id).toBeDefined();

      const mkStage = (name: string, unitSizeKg: number, unitPriceZmw: number, sortOrder: number) =>
        api('/api/v1/feed-stages', token, {
          method: 'POST',
          body: JSON.stringify({
            supplierId: sup.id,
            stageName: name,
            stageType: 'feed',
            dayRangeStart: 0,
            dayRangeEnd: 10,
            unitSizeKg,
            unitPriceZmw,
            intakePerBirdKg: 1.0,
            sortOrder,
          }),
        }).then((r) => r.json());

      stage50 = await mkStage('TestStart', 50, 600, 0);
      stage25 = await mkStage('TestStart (25kg)', 25, 340, 1);
      expect(stage50.id).toBeDefined();
      expect(stage25.id).toBeDefined();

      const breedsRes = await api('/api/v1/breeds', token);
      const breeds = await breedsRes.json();
      const breedId = breeds.find((b: any) => b.name === 'Ross 308').id;

      const flockRes = await api('/api/v1/broiler-flocks', token, {
        method: 'POST',
        body: JSON.stringify({
          name: 'Variant Projection Test Flock',
          breedId,
          supplierId: sup.id,
          orderDate: '2026-09-01',
          initialCount: 1000,
          targetWeight: 2.5,
          targetAge: 42,
          feedTransitionDay: 11,
            collectionDate: '2026-09-05',
        }),
      });
      const flock = await flockRes.json();
      expect(flock.id).toBeDefined();
      typeFlockId = flock.id;
      await api(`/api/v1/broiler-flocks/${typeFlockId}/collect`, token, { method: 'POST', body: '{}' });
    });

    const getType = async () => {
      const res = await api(`/api/v1/broiler-flocks/${typeFlockId}/feed-projection`, token);
      expect(res.status).toBe(200);
      const data = await res.json();
      const t = data.types.find((x: any) => x.typeName === 'TestStart');
      return { data, t };
    };

    it('groups variant sizes into one type row with per-size required bags', async () => {
      const { t } = await getType();
      expect(t).toBeDefined();
      expect(t.requiredKg).toBeCloseTo(1000); // 1000 birds × 1.0 kg
      expect(t.sizes.map((s: any) => s.unitKg)).toEqual([50, 25]);
      const s50 = t.sizes.find((s: any) => s.unitKg === 50);
      const s25 = t.sizes.find((s: any) => s.unitKg === 25);
      expect(s50.requiredBags).toBe(20);
      expect(s25.requiredBags).toBe(40);
      expect(s50.projectedCostZmw).toBe(20 * 600);
      expect(s25.projectedCostZmw).toBe(40 * 340);
      expect(t.coveragePct).toBe(0);
      expect(t.status).toBe('not_started');
    });

    it('a 50kg purchase credits the type in kg and shrinks the 25kg remaining too', async () => {
      const res = await api('/api/v1/feed-purchases', token, {
        method: 'POST',
        body: JSON.stringify({
          flockId: typeFlockId,
          feedStageId: stage50.id,
          stageName: 'TestStart',
          bagSizeKg: 50,
          bagsPurchased: 2,
          unitPriceZmw: 600,
          purchaseDate: '2026-09-02',
        }),
      });
      expect(res.status).toBe(200);

      const { t } = await getType();
      const s50 = t.sizes.find((s: any) => s.unitKg === 50);
      const s25 = t.sizes.find((s: any) => s.unitKg === 25);
      expect(t.purchasedKg).toBeCloseTo(100);
      expect(s50.purchasedBags).toBe(2);
      // In stock = physical unfinished bags of THAT size — a 50kg purchase
      // does not create 25kg bags on the shelf.
      expect(s50.remainingBags).toBe(2);
      expect(s25.purchasedBags).toBe(0);
      expect(s25.remainingBags).toBe(0);
      // To buy = procurement deficit (1000kg required − 100kg purchased =
      // 900kg) expressed per bag size.
      expect(s50.bagsToPurchase).toBe(18); // 900kg ÷ 50
      expect(s25.bagsToPurchase).toBe(36); // 900kg ÷ 25
      expect(t.coveragePct).toBeCloseTo(10);
      expect(t.status).toBe('partial');
    });

    it('over-purchasing leaves the surplus as physical stock on hand', async () => {
      const res = await api('/api/v1/feed-purchases', token, {
        method: 'POST',
        body: JSON.stringify({
          flockId: typeFlockId,
          feedStageId: stage50.id,
          stageName: 'TestStart',
          bagSizeKg: 50,
          bagsPurchased: 25,
          unitPriceZmw: 600,
          purchaseDate: '2026-09-03',
        }),
      });
      expect(res.status).toBe(200);

      const { t } = await getType();
      const s50 = t.sizes.find((s: any) => s.unitKg === 50);
      const s25 = t.sizes.find((s: any) => s.unitKg === 25);
      // 1350kg purchased across 27 physical 50kg bags, none finished →
      // 27 bags of 50kg stock, 0 physical 25kg bags.
      expect(s50.remainingBags).toBe(27);
      expect(s25.remainingBags).toBe(0);
      expect(s50.bagsToPurchase).toBe(0); // requirement already exceeded
      expect(s25.bagsToPurchase).toBe(0);
      expect(t.overPurchasedKg).toBeCloseTo(350); // 1350kg bought vs 1000kg needed
      expect(t.coveragePct).toBe(100);
      expect(t.status).toBe('complete');
    });
  });

  describe('Physical stock remaining (purchased bags not finished)', () => {
    let stockFlockId: string;
    let growerStageId: string;

    beforeAll(async () => {
      // Dedicated supplier with a single "Grower" feed stage (50kg bags)
      const supRes = await api('/api/v1/suppliers', token, {
        method: 'POST',
        body: JSON.stringify({ name: `Stock Test Feeds ${Date.now()}`, chickenType: 'broiler' }),
      });
      const sup = await supRes.json();
      expect(sup.id).toBeDefined();

      const stageRes = await api('/api/v1/feed-stages', token, {
        method: 'POST',
        body: JSON.stringify({
          supplierId: sup.id,
          stageName: 'Grower',
          stageType: 'feed',
          dayRangeStart: 0,
          dayRangeEnd: 35,
          unitSizeKg: 50,
          unitPriceZmw: 700,
          intakePerBirdKg: 1.0,
          sortOrder: 0,
        }),
      });
      const stage = await stageRes.json();
      expect(stage.id).toBeDefined();
      growerStageId = stage.id;

      const breedsRes = await api('/api/v1/breeds', token);
      const breeds = await breedsRes.json();
      const breedId = breeds.find((b: any) => b.name === 'Ross 308').id;

      const flockRes = await api('/api/v1/broiler-flocks', token, {
        method: 'POST',
        body: JSON.stringify({
          name: 'Stock Remaining Test Flock',
          breedId,
          supplierId: sup.id,
          orderDate: '2026-10-01',
          initialCount: 1000,
          targetWeight: 2.5,
          targetAge: 42,
          feedTransitionDay: 11,
            collectionDate: '2026-10-05',
        }),
      });
      const flock = await flockRes.json();
      expect(flock.id).toBeDefined();
      stockFlockId = flock.id;
      await api(`/api/v1/broiler-flocks/${stockFlockId}/collect`, token, { method: 'POST', body: '{}' });

      // Buy exactly 4 Grower bags — no consumption recorded.
      const buyRes = await api('/api/v1/feed-purchases', token, {
        method: 'POST',
        body: JSON.stringify({
          flockId: stockFlockId,
          feedStageId: growerStageId,
          stageName: 'Grower',
          bagSizeKg: 50,
          bagsPurchased: 4,
          unitPriceZmw: 700,
          purchaseDate: '2026-10-06',
        }),
      });
      expect(buyRes.status).toBe(200);
    });

    it('reports 4 bags remaining on the detailed projection', async () => {
      const res = await api(`/api/v1/broiler-flocks/${stockFlockId}/feed-projection`, token);
      expect(res.status).toBe(200);
      const data = await res.json();

      const stage = data.stages.find((s: any) => s.feedStageId === growerStageId);
      expect(stage).toBeDefined();
      expect(stage.bagsPurchased).toBe(4);
      expect(stage.bagsRemaining).toBe(4); // 4 purchased bags, none finished
      expect(stage.bagsToPurchase).toBe(16); // 1000kg required − 200kg bought = 800kg ÷ 50
      expect(stage.consumedKg).toBe(0);

      expect(data.totals.bagsPurchased).toBe(4);
      expect(data.totals.bagsRemaining).toBe(4);
      expect(data.totals.purchasedKg).toBeCloseTo(200);
      expect(data.totals.consumedKg).toBe(0);
      expect(data.totals.remainingKg).toBeCloseTo(200);
      // Required is still the full projection (1000 birds × 1.0 kg = 1000kg → 20 bags)
      expect(data.totals.bagsRequired).toBe(20);
      expect(data.totals.requiredKg).toBeCloseTo(1000);
    });

    it('drops in-stock count when a bag is marked finished', async () => {
      // Find one of the flock's Grower bags and finish it.
      const bagsRes = await api(`/api/v1/feed-bags?flockId=${stockFlockId}`, token);
      expect(bagsRes.status).toBe(200);
      const bags = await bagsRes.json();
      const bag = bags.find((b: any) => b.status !== 'finished');
      expect(bag).toBeDefined();

      const finishRes = await api(`/api/v1/feed-bags/${bag.id}/finish`, token, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      expect(finishRes.status).toBe(200);

      const res = await api(`/api/v1/broiler-flocks/${stockFlockId}/feed-projection`, token);
      const data = await res.json();
      const stage = data.stages.find((s: any) => s.feedStageId === growerStageId);
      expect(stage.bagsRemaining).toBe(3); // one bag finished → 3 left
      expect(data.totals.bagsRemaining).toBe(3);
      // Purchased/required unchanged — finishing is consumption, not a
      // change to what was bought.
      expect(stage.bagsPurchased).toBe(4);
      expect(data.totals.bagsPurchased).toBe(4);
    });

    it('reports in-stock count on the flock list mini-projection', async () => {
      // Runs after the finish test above — one of the 4 bags is finished,
      // so 3 remain in stock and 50kg shows as consumed.
      const res = await api('/api/v1/broiler-flocks', token);
      expect(res.status).toBe(200);
      const flocks = await res.json();
      const flock = flocks.find((f: any) => f.id === stockFlockId);
      expect(flock).toBeDefined();
      const fp = flock.feedProjection.find((s: any) => s.feedStageId === growerStageId);
      expect(fp).toBeDefined();
      expect(fp.bagsPurchased).toBe(4);
      expect(fp.bagsRemaining).toBe(3);
      expect(fp.bagsToPurchase).toBe(16); // 20 required − 4 purchased
      expect(fp.consumedKg).toBe(50);
    });
  });
});
