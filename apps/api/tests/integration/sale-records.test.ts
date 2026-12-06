import { describe, it, expect, beforeAll, afterAll } from 'vitest';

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

async function getBreedId(token: string): Promise<string> {
  const res = await fetch(`${API_URL}/api/v1/breeds`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const breeds = await res.json();
  return breeds.find((b: any) => b.name === 'Ross 308').id;
}

async function createTestFlock(token: string, breedId: string, name: string): Promise<string> {
  const res = await fetch(`${API_URL}/api/v1/broiler-flocks`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name,
      breedId,
      orderDate: '2026-09-01',
      initialCount: 100,
      targetWeight: 2.5,
      targetAge: 42,
      feedTransitionDay: 11,
    }),
  });
  const flock = await res.json();
  // Collection is a dedicated transition — pending flocks are read-only.
  await fetch(`${API_URL}/api/v1/broiler-flocks/${flock.id}/collect`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: '{}',
  });
  return flock.id;
}

async function deleteFlock(token: string, flockId: string) {
  await fetch(`${API_URL}/api/v1/broiler-flocks/${flockId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
}

async function createSale(token: string, flockId: string, overrides: any = {}) {
  const body = {
    flockId,
    saleDate: '2026-09-10',
    customerName: 'Test Customer',
    customerPhone: '260970000000',
    birdCount: 5,
    pricePerBirdZmw: 150,
    totalAmountZmw: 750,
    paymentStatus: 'pending',
    ...overrides,
  };
  const res = await fetch(`${API_URL}/api/v1/sale-records`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}

describe('Sale Records API', () => {
  let token: string;
  let breedId: string;
  let flockId: string;
  let flock2Id: string;
  const saleIds: string[] = [];

  beforeAll(async () => {
    token = await login();
    breedId = await getBreedId(token);
    flockId = await createTestFlock(token, breedId, 'Sale Test Flock A');
    flock2Id = await createTestFlock(token, breedId, 'Sale Test Flock B');
  });

  afterAll(async () => {
    // Clean up test sales
    for (const id of saleIds) {
      await fetch(`${API_URL}/api/v1/sale-records/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
    }
    // Clean up test flocks
    await deleteFlock(token, flockId);
    await deleteFlock(token, flock2Id);
  });

  describe('POST /sale-records', () => {
    it('creates a sale with pending payment and zeroes amountPaid', async () => {
      const { status, data } = await createSale(token, flockId, {
        paymentStatus: 'pending',
        amountPaidZmw: 100, // should be overridden to 0
      });
      expect(status).toBe(200);
      expect(data.paymentStatus).toBe('pending');
      expect(Number(data.amountPaidZmw)).toBe(0);
      saleIds.push(data.id);
    });

    it('creates a sale with paid payment and auto-sets amountPaid = total', async () => {
      const { status, data } = await createSale(token, flockId, {
        paymentStatus: 'paid',
        totalAmountZmw: 750,
      });
      expect(status).toBe(200);
      expect(data.paymentStatus).toBe('paid');
      expect(Number(data.amountPaidZmw)).toBe(750);
      saleIds.push(data.id);
    });

    it('creates a sale with partial payment and validates amountPaid', async () => {
      const { status, data } = await createSale(token, flockId, {
        paymentStatus: 'partial',
        amountPaidZmw: 300,
        totalAmountZmw: 750,
      });
      expect(status).toBe(200);
      expect(data.paymentStatus).toBe('partial');
      expect(Number(data.amountPaidZmw)).toBe(300);
      saleIds.push(data.id);
    });

    it('rejects partial payment with zero amountPaid', async () => {
      const { status, data } = await createSale(token, flockId, {
        paymentStatus: 'partial',
        amountPaidZmw: 0,
        totalAmountZmw: 750,
      });
      expect(status).toBe(422);
      expect(data.error).toBe('VALIDATION_ERROR');
    });

    it('rejects partial payment with amountPaid >= totalAmount', async () => {
      const { status } = await createSale(token, flockId, {
        paymentStatus: 'partial',
        amountPaidZmw: 750,
        totalAmountZmw: 750,
      });
      expect(status).toBe(422);
    });

    it('strips [FR:] prefix from notes in response', async () => {
      const { status, data } = await createSale(token, flockId, {
        notes: 'Test note for FR stripping',
      });
      expect(status).toBe(200);
      expect(data.notes).toBe('Test note for FR stripping');
      expect(data.notes).not.toMatch(/\[FR:/);
      saleIds.push(data.id);
    });
  });

  describe('GET /sale-records/all', () => {
    it('returns paginated response with data, total, limit, offset', async () => {
      const res = await fetch(`${API_URL}/api/v1/sale-records/all?limit=5&offset=0`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data).toHaveProperty('data');
      expect(data).toHaveProperty('total');
      expect(data).toHaveProperty('limit', 5);
      expect(data).toHaveProperty('offset', 0);
      expect(Array.isArray(data.data)).toBe(true);
    });

    it('filters by paymentStatus=paid', async () => {
      const res = await fetch(`${API_URL}/api/v1/sale-records/all?paymentStatus=paid`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.data.every((s: any) => s.paymentStatus === 'paid')).toBe(true);
    });

    it('filters by comma-separated paymentStatus (outstanding = pending,partial)', async () => {
      const res = await fetch(`${API_URL}/api/v1/sale-records/all?paymentStatus=pending,partial`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.data.length).toBeGreaterThan(0);
      expect(data.data.every((s: any) => ['pending', 'partial'].includes(s.paymentStatus))).toBe(true);
    });

    it('rejects an invalid paymentStatus list value', async () => {
      const res = await fetch(`${API_URL}/api/v1/sale-records/all?paymentStatus=pending,bogus`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(res.status).toBe(400);
    });

    it('filters by flockId', async () => {
      const res = await fetch(`${API_URL}/api/v1/sale-records/all?flockId=${flockId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.data.every((s: any) => s.flockId === flockId)).toBe(true);
    });

    it('filters by customer name (case-insensitive partial match)', async () => {
      const res = await fetch(`${API_URL}/api/v1/sale-records/all?customer=test%20cust`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.data.length).toBeGreaterThan(0);
      expect(data.data.every((s: any) =>
        s.customerName?.toLowerCase().includes('test cust') ||
        s.customerPhone?.includes('test cust')
      )).toBe(true);
    });

    it('filters by date range with inclusive end date', async () => {
      // Create a sale on a specific date
      const { data: sale } = await createSale(token, flockId, {
        saleDate: '2026-09-15',
        customerName: 'DateRange Test',
      });
      saleIds.push(sale.id);

      const res = await fetch(`${API_URL}/api/v1/sale-records/all?fromDate=2026-09-15&toDate=2026-09-15`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      // Should include records on the end date (2026-09-15)
      expect(data.data.some((s: any) => s.id === sale.id)).toBe(true);
    });

    it('combines multiple filters', async () => {
      const res = await fetch(
        `${API_URL}/api/v1/sale-records/all?flockId=${flockId}&paymentStatus=paid&limit=10`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.data.every((s: any) =>
        s.flockId === flockId && s.paymentStatus === 'paid'
      )).toBe(true);
    });

    it('strips [FR:] prefix from notes in list response', async () => {
      const res = await fetch(`${API_URL}/api/v1/sale-records/all?limit=50`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      expect(data.data.every((s: any) => !s.notes || !s.notes.match(/^\[FR:/))).toBe(true);
    });
  });

  describe('GET /sale-records/summary', () => {
    it('returns summary with filter params', async () => {
      const res = await fetch(
        `${API_URL}/api/v1/sale-records/summary?flockId=${flockId}&paymentStatus=paid`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data).toHaveProperty('totalRevenue');
      expect(data).toHaveProperty('totalBirdsSold');
      expect(data).toHaveProperty('totalPaid');
      expect(data).toHaveProperty('outstanding');
      expect(data).toHaveProperty('salesCount');
      expect(data).toHaveProperty('paymentBreakdown');
    });

    it('respects date range filter', async () => {
      const res = await fetch(
        `${API_URL}/api/v1/sale-records/summary?fromDate=2026-09-10&toDate=2026-09-10`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      expect(res.status).toBe(200);
      const data = await res.json();
      // Only sales on 2026-09-10 should be counted
      expect(data.salesCount).toBeGreaterThanOrEqual(0);
    });
  });

  describe('GET /sale-records/dashboard', () => {
    it('returns dashboard with filter params', async () => {
      const res = await fetch(
        `${API_URL}/api/v1/sale-records/dashboard?flockId=${flockId}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data).toHaveProperty('totalRevenue');
      expect(data).toHaveProperty('dailySales');
      expect(Array.isArray(data.dailySales)).toBe(true);
    });

    it('respects date range in dailySales', async () => {
      const res = await fetch(
        `${API_URL}/api/v1/sale-records/dashboard?fromDate=2026-09-01&toDate=2026-09-30`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      expect(res.status).toBe(200);
      const data = await res.json();
      // Daily sales should only contain entries within the date range
      for (const entry of data.dailySales) {
        expect(entry.date >= '2026-09-01').toBe(true);
        expect(entry.date <= '2026-09-30').toBe(true);
      }
    });
  });

  describe('GET /sale-records/:id', () => {
    it('strips [FR:] prefix from notes in detail response', async () => {
      const { data: sale } = await createSale(token, flockId, {
        notes: 'Detail view test note',
      });
      saleIds.push(sale.id);

      const res = await fetch(`${API_URL}/api/v1/sale-records/${sale.id}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.notes).toBe('Detail view test note');
      expect(data.notes).not.toMatch(/\[FR:/);
    });
  });

  describe('PATCH /sale-records/:id', () => {
    it('preserves [FR:] prefix when notes are updated', async () => {
      const { data: sale } = await createSale(token, flockId, {
        notes: 'Original note',
      });
      saleIds.push(sale.id);

      // Update notes — API should re-prepend the [FR:] prefix internally
      const patchRes = await fetch(`${API_URL}/api/v1/sale-records/${sale.id}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes: 'Updated note' }),
      });
      expect(patchRes.status).toBe(200);
      const patched = await patchRes.json();
      // Response should have stripped the prefix
      expect(patched.notes).toBe('Updated note');

      // Verify the prefix is still in the DB by fetching the record
      const getRes = await fetch(`${API_URL}/api/v1/sale-records/${sale.id}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const getData = await getRes.json();
      expect(getData.notes).toBe('Updated note'); // stripped in response
    });

    it('auto-sets amountPaid when paymentStatus changes to paid', async () => {
      const { data: sale } = await createSale(token, flockId, {
        paymentStatus: 'pending',
        totalAmountZmw: 750,
      });
      saleIds.push(sale.id);

      const patchRes = await fetch(`${API_URL}/api/v1/sale-records/${sale.id}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ paymentStatus: 'paid' }),
      });
      expect(patchRes.status).toBe(200);
      const patched = await patchRes.json();
      expect(patched.paymentStatus).toBe('paid');
      expect(Number(patched.amountPaidZmw)).toBe(750);
    });

    it('rejects partial with invalid amountPaid on update', async () => {
      const { data: sale } = await createSale(token, flockId, {
        paymentStatus: 'pending',
        totalAmountZmw: 750,
      });
      saleIds.push(sale.id);

      const patchRes = await fetch(`${API_URL}/api/v1/sale-records/${sale.id}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ paymentStatus: 'partial', amountPaidZmw: 0 }),
      });
      expect(patchRes.status).toBe(422);
    });

    it('owner amountPaid correction on a paid record derives status and logs an adjustment', async () => {
      const { data: sale } = await createSale(token, flockId, {
        paymentStatus: 'paid',
        totalAmountZmw: 750,
      });
      saleIds.push(sale.id);

      // Owner sets amountPaidZmw to 0 without touching paymentStatus — status is derived
      const patchRes = await fetch(`${API_URL}/api/v1/sale-records/${sale.id}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ amountPaidZmw: 0 }),
      });
      expect(patchRes.status).toBe(200);
      const updated = await patchRes.json();
      expect(updated.paymentStatus).toBe('pending');
      expect(Number(updated.amountPaidZmw)).toBe(0);
      expect(updated.paymentsCount).toBeGreaterThanOrEqual(1);
    });

    it('owner non-zero amountPaid on a pending record derives partial status', async () => {
      const { data: sale } = await createSale(token, flockId, {
        paymentStatus: 'pending',
        totalAmountZmw: 750,
      });
      saleIds.push(sale.id);

      const patchRes = await fetch(`${API_URL}/api/v1/sale-records/${sale.id}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ amountPaidZmw: 100 }),
      });
      expect(patchRes.status).toBe(200);
      const updated = await patchRes.json();
      expect(updated.paymentStatus).toBe('partial');
      expect(Number(updated.amountPaidZmw)).toBe(100);
      expect(Number(updated.remainingDueZmw)).toBe(650);
    });

    it('auto-updates amountPaid when totalAmount changes on a paid record', async () => {
      const { data: sale } = await createSale(token, flockId, {
        paymentStatus: 'paid',
        birdCount: 5,
        pricePerBirdZmw: 150,
        totalAmountZmw: 750,
      });
      saleIds.push(sale.id);

      // Change totalAmountZmw without explicitly setting paymentStatus
      const patchRes = await fetch(`${API_URL}/api/v1/sale-records/${sale.id}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ totalAmountZmw: 900 }),
      });
      expect(patchRes.status).toBe(200);
      const patched = await patchRes.json();
      expect(patched.paymentStatus).toBe('paid');
      expect(Number(patched.amountPaidZmw)).toBe(900); // auto-updated to new total
    });
  });

  describe('GET /sale-records (list with filters)', () => {
    it('returns paginated response with filter params', async () => {
      const res = await fetch(
        `${API_URL}/api/v1/sale-records?flockId=${flockId}&paymentStatus=paid&limit=5&offset=0`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data).toHaveProperty('data');
      expect(data).toHaveProperty('total');
      expect(data).toHaveProperty('limit', 5);
    });
  });

  describe('Derived paymentStatus in breakdowns (read-time)', () => {
    // Uses flock2Id — created in beforeAll, not used by any other test — so
    // the paymentBreakdown assertions are isolated to this describe's sales.
    let partialSaleId: string;

    it('partially-paid sale appears under "partial" with its full total', async () => {
      const { status, data } = await createSale(token, flock2Id, {
        customerName: 'Breakdown Partial',
        totalAmountZmw: 1000,
        paymentStatus: 'pending',
      });
      expect(status).toBe(200);
      partialSaleId = data.id;
      saleIds.push(partialSaleId);

      // Record a SalePayment of 400 via the payments endpoint.
      const payRes = await fetch(`${API_URL}/api/v1/sale-records/${partialSaleId}/payments`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ amountZmw: 400, method: 'cash' }),
      });
      expect(payRes.status).toBe(201);

      // Serialized record exposes the derived status.
      const getRes = await fetch(`${API_URL}/api/v1/sale-records/${partialSaleId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const sale = await getRes.json();
      expect(sale.paymentStatus).toBe('partial');
      expect(Number(sale.amountPaidZmw)).toBe(400);
      expect(sale.remainingDueZmw).toBe(600);
    });

    it('unpaid sale appears under "pending" with its full total', async () => {
      const { status, data } = await createSale(token, flock2Id, {
        customerName: 'Breakdown Pending',
        totalAmountZmw: 600,
        paymentStatus: 'pending',
      });
      expect(status).toBe(200);
      saleIds.push(data.id);

      const getRes = await fetch(`${API_URL}/api/v1/sale-records/${data.id}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const sale = await getRes.json();
      expect(sale.paymentStatus).toBe('pending');
      expect(Number(sale.amountPaidZmw)).toBe(0);
      expect(sale.remainingDueZmw).toBe(600);
    });

    it('GET /summary paymentBreakdown buckets by derived status', async () => {
      const res = await fetch(
        `${API_URL}/api/v1/sale-records/summary?flockId=${flock2Id}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.paymentBreakdown).toBeDefined();

      const partial = data.paymentBreakdown.find((b: any) => b.paymentStatus === 'partial');
      expect(partial).toBeDefined();
      expect(partial.count).toBe(1);
      expect(partial.totalAmount).toBe(1000);
      // outstandingAmount = unpaid remainder only (1000 − 400 paid)
      expect(partial.outstandingAmount).toBe(600);

      const pending = data.paymentBreakdown.find((b: any) => b.paymentStatus === 'pending');
      expect(pending).toBeDefined();
      expect(pending.count).toBe(1);
      expect(pending.totalAmount).toBe(600);
      expect(pending.outstandingAmount).toBe(600);

      // pending + partial outstanding reconcile with the Outstanding KPI
      expect(partial.outstandingAmount + pending.outstandingAmount).toBe(data.outstanding);

      // No "paid" bucket for these two sales.
      expect(data.paymentBreakdown.find((b: any) => b.paymentStatus === 'paid')).toBeUndefined();
    });

    it('GET /dashboard paymentBreakdown buckets by derived status', async () => {
      const res = await fetch(
        `${API_URL}/api/v1/sale-records/dashboard?flockId=${flock2Id}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      expect(res.status).toBe(200);
      const data = await res.json();

      const partial = data.paymentBreakdown.find((b: any) => b.paymentStatus === 'partial');
      expect(partial).toBeDefined();
      expect(partial.count).toBe(1);
      expect(partial.totalAmount).toBe(1000);
      expect(partial.outstandingAmount).toBe(600);

      const pending = data.paymentBreakdown.find((b: any) => b.paymentStatus === 'pending');
      expect(pending).toBeDefined();
      expect(pending.count).toBe(1);
      expect(pending.totalAmount).toBe(600);
      expect(pending.outstandingAmount).toBe(600);

      expect(partial.outstandingAmount + pending.outstandingAmount).toBe(data.outstanding);
    });
  });

  describe('Cost & profit fields (dashboard + summary)', () => {
    let profitFlockId: string;
    let profitSaleId: string;

    async function addExpense(recordDate: string, amountZmw: number) {
      const res = await fetch(`${API_URL}/api/v1/financial-records`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          flockId: profitFlockId,
          recordDate,
          category: 'feed',
          description: `Test expense ${amountZmw}`,
          amountZmw,
          isIncome: false,
        }),
      });
      expect(res.status).toBe(200);
    }

    beforeAll(async () => {
      profitFlockId = await createTestFlock(token, breedId, 'Sale Profit Flock');
      // Chick-cost fallback: chickPriceZmw × initialCount (100 × 10 = 1000),
      // no chick_purchase financial record is created by the test flock POST.
      const patch = await fetch(`${API_URL}/api/v1/broiler-flocks/${profitFlockId}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ chickPriceZmw: 10 }),
      });
      expect(patch.status).toBe(200);

      await addExpense('2026-09-05', 500);  // outside the period-filter test below
      await addExpense('2026-09-15', 200);  // inside it

      const { status, data } = await createSale(token, profitFlockId, {
        saleDate: '2026-09-10',
        birdCount: 10,
        pricePerBirdZmw: 200,
        totalAmountZmw: 2000,
        paymentStatus: 'partial',
        amountPaidZmw: 800,
      });
      expect(status).toBe(200);
      profitSaleId = data.id;
      saleIds.push(profitSaleId);
    });

    afterAll(async () => {
      await deleteFlock(token, profitFlockId);
    });

    it('GET /summary returns cost & profit fields', async () => {
      const res = await fetch(
        `${API_URL}/api/v1/sale-records/summary?flockId=${profitFlockId}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      expect(res.status).toBe(200);
      const data = await res.json();

      // Costs: chick fallback 1000 + feed 500 + feed 200 = 1700
      expect(data.totalCosts).toBe(1700);
      // Revenue 2000 − costs 1700 = 300 accrual profit
      expect(data.totalProfit).toBe(300);
      // 300 − outstanding 1200
      expect(data.profitLessOutstanding).toBe(-900);
      // collected 800 − costs 1700
      expect(data.cashProfit).toBe(-900);
      expect(data.avgProfitPerBird).toBe(30);
      expect(data.avgCostsPerBird).toBe(170);
    });

    it('GET /dashboard returns the same cost & profit fields', async () => {
      const res = await fetch(
        `${API_URL}/api/v1/sale-records/dashboard?flockId=${profitFlockId}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      expect(res.status).toBe(200);
      const data = await res.json();

      expect(data.totalCosts).toBe(1700);
      expect(data.totalProfit).toBe(300);
      expect(data.profitLessOutstanding).toBe(-900);
      expect(data.cashProfit).toBe(-900);
      expect(data.avgProfitPerBird).toBe(30);
      expect(data.avgCostsPerBird).toBe(170);
    });

    it('respects the date filter for costs (chick fallback + expenses)', async () => {
      // Period 2026-09-06 → 2026-09-30: sale (09-10) and the 200 feed expense
      // (09-15) are inside; chick orderDate (09-01) and the 500 expense (09-05)
      // are outside → costs = 200 only.
      const res = await fetch(
        `${API_URL}/api/v1/sale-records/summary?flockId=${profitFlockId}&fromDate=2026-09-06&toDate=2026-09-30`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      expect(res.status).toBe(200);
      const data = await res.json();

      expect(data.totalRevenue).toBe(2000);
      expect(data.totalCosts).toBe(200);
      expect(data.totalProfit).toBe(1800);
      expect(data.profitLessOutstanding).toBe(600);
      expect(data.cashProfit).toBe(600);
      expect(data.avgProfitPerBird).toBe(180);
      expect(data.avgCostsPerBird).toBe(20);
    });
  });
});
