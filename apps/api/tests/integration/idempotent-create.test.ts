import { describe, it, expect, beforeAll } from 'vitest';
import { randomUUID } from 'node:crypto';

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

const auth = (token: string) => ({
  Authorization: `Bearer ${token}`,
  'Content-Type': 'application/json',
});

// Offline-sync hardening: creates accept a client-supplied UUID `id` so a
// replayed sync-queue entry returns the existing row instead of duplicating
// it (and its side effects — financial records, journal entries, count
// mutations). Each case posts the same body twice and asserts a single row.
describe('Idempotent create (client-supplied id)', () => {
  let token: string;
  let breedId: string;
  let flockId: string;

  beforeAll(async () => {
    token = await login();
    const breedsRes = await fetch(`${API_URL}/api/v1/breeds`, { headers: auth(token) });
    const breeds = await breedsRes.json();
    breedId = breeds.find((b: any) => b.name === 'Ross 308').id;
  });

  it('broiler-flocks: duplicate id returns the same flock once', async () => {
    const id = randomUUID();
    const body = {
      id,
      name: 'Idempotent Flock',
      breedId,
      orderDate: '2026-05-28',
      initialCount: 100,
    };
    const res1 = await fetch(`${API_URL}/api/v1/broiler-flocks`, {
      method: 'POST',
      headers: auth(token),
      body: JSON.stringify(body),
    });
    expect(res1.status).toBe(200);
    const flock1 = await res1.json();
    expect(flock1.id).toBe(id);
    flockId = id;

    const res2 = await fetch(`${API_URL}/api/v1/broiler-flocks`, {
      method: 'POST',
      headers: auth(token),
      body: JSON.stringify(body),
    });
    expect(res2.status).toBe(200);
    const flock2 = await res2.json();
    expect(flock2.id).toBe(id);

    const listRes = await fetch(`${API_URL}/api/v1/broiler-flocks`, { headers: auth(token) });
    const flocks = await listRes.json();
    expect(flocks.filter((f: any) => f.id === id)).toHaveLength(1);

    // Record mutations are gated on flock activation (402 PENDING_FLOCK) —
    // collect the chicks so the child-record tests below can write.
    const collectRes = await fetch(`${API_URL}/api/v1/broiler-flocks/${id}/collect`, {
      method: 'POST',
      headers: auth(token),
      body: '{}',
    });
    expect(collectRes.status).toBe(200);
  });

  it('growth-records: duplicate id creates a single record', async () => {
    const id = randomUUID();
    const body = {
      id,
      flockId,
      recordDate: '2026-06-10',
      sampleSize: 10,
      avgWeight: 500,
    };
    for (let i = 0; i < 2; i++) {
      const res = await fetch(`${API_URL}/api/v1/growth-records`, {
        method: 'POST',
        headers: auth(token),
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(200);
      const record = await res.json();
      expect(record.id).toBe(id);
    }

    const listRes = await fetch(`${API_URL}/api/v1/growth-records?flockId=${flockId}`, {
      headers: auth(token),
    });
    const records = await listRes.json();
    expect(records.filter((r: any) => r.id === id)).toHaveLength(1);
  });

  it('financial-records: duplicate id creates a single record', async () => {
    const id = randomUUID();
    const body = {
      id,
      flockId,
      recordDate: '2026-06-10',
      category: 'other',
      description: 'Idempotency test expense',
      amountZmw: 12.5,
      isIncome: false,
    };
    for (let i = 0; i < 2; i++) {
      const res = await fetch(`${API_URL}/api/v1/financial-records`, {
        method: 'POST',
        headers: auth(token),
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(200);
      const record = await res.json();
      expect(record.id).toBe(id);
    }

    const listRes = await fetch(`${API_URL}/api/v1/financial-records?flockId=${flockId}`, {
      headers: auth(token),
    });
    const records = await listRes.json();
    expect(records.filter((r: any) => r.id === id)).toHaveLength(1);
  });

  it('sale-records: duplicate id creates a single sale (no double journal side-effects)', async () => {
    const id = randomUUID();
    const body = {
      id,
      flockId,
      saleDate: '2026-06-15',
      birdCount: 5,
      pricePerBirdZmw: 50,
      totalAmountZmw: 250,
      paymentStatus: 'pending',
    };
    for (let i = 0; i < 2; i++) {
      const res = await fetch(`${API_URL}/api/v1/sale-records`, {
        method: 'POST',
        headers: auth(token),
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(200);
      const record = await res.json();
      expect(record.id).toBe(id);
    }

    const listRes = await fetch(`${API_URL}/api/v1/sale-records?flockId=${flockId}&limit=100`, {
      headers: auth(token),
    });
    const data = await listRes.json();
    const items = Array.isArray(data) ? data : data.data;
    expect(items.filter((r: any) => r.id === id)).toHaveLength(1);
  });
});
