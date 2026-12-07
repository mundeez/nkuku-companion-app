// Pending-status guard: async providers (Lenco 'pay-offline', Flutterwave
// 'pending') must not flip a trialing subscription to past_due or emit a
// terminal-failure staff alert when verification is re-queried mid-flight.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

// Stub provider whose verifyTransaction reports a pending collection.
const pendingProvider = {
  name: 'lenco',
  isMock: false,
  initiateCheckout: vi.fn(),
  verifyTransaction: vi.fn(async () => ({
    success: false,
    status: 'pay-offline',
    amount: 0,
    currency: 'ZMW',
    txRef: 'nkuku_pending_test',
    message: 'Awaiting customer approval',
  })),
  verifyWebhookSignature: () => 'requery' as const,
};

vi.mock('../../src/core/billing/providers/index.js', () => ({
  getProvider: () => pendingProvider,
  providerForCurrency: () => pendingProvider,
  allProvidersMock: false,
}));

import { processPaymentEvent } from '../../src/core/billing/billing.service.js';

const RUN = `pend_${Date.now()}`;
let orgId: string;
let subId: string;
let invoiceId: string;

beforeAll(async () => {
  const org = await prisma.organization.create({
    data: { name: `PendingTest ${RUN}`, country: 'ZM', currency: 'ZMW', isDemo: false },
  });
  orgId = org.id;
  const sub = await prisma.subscription.create({
    data: {
      organizationId: orgId,
      planCode: 'basic',
      billingCycle: 'monthly',
      status: 'trialing',
      provider: 'lenco',
      currentPeriodStart: new Date(),
    },
  });
  subId = sub.id;
  const invoice = await prisma.invoice.create({
    data: {
      invoiceNumber: `INV-${RUN}`,
      organizationId: orgId,
      subscriptionId: subId,
      planCode: 'basic',
      billingCycle: 'monthly',
      currency: 'ZMW',
      amountDue: 100,
      amountPaid: 0,
      status: 'open',
      provider: 'lenco',
      providerRef: 'nkuku_pending_test',
      periodStart: new Date(),
      periodEnd: new Date(Date.now() + 30 * 86400000),
      dueDate: new Date(Date.now() + 3 * 86400000),
    },
  });
  invoiceId = invoice.id;
});

afterAll(async () => {
  await prisma.paymentEvent.deleteMany({ where: { invoiceId } });
  await prisma.invoice.delete({ where: { id: invoiceId } });
  await prisma.subscription.delete({ where: { id: subId } });
  await prisma.organization.delete({ where: { id: orgId } });
  await prisma.$disconnect();
});

describe('processPaymentEvent pending guard', () => {
  it('returns pending without flipping trialing → past_due', async () => {
    const result = await processPaymentEvent(prisma, { txRef: 'nkuku_pending_test' });
    expect(result.success).toBe(false);
    expect(result.pending).toBe(true);

    const sub = await prisma.subscription.findUnique({ where: { id: subId } });
    expect(sub?.status).toBe('trialing');

    // The verification attempt is still recorded for audit.
    const events = await prisma.paymentEvent.findMany({ where: { invoiceId } });
    expect(events).toHaveLength(1);
    expect(events[0].status).toBe('pay-offline');
  });

  it('is idempotent across repeated pending requeries', async () => {
    await processPaymentEvent(prisma, { txRef: 'nkuku_pending_test' });
    await processPaymentEvent(prisma, { txRef: 'nkuku_pending_test' });
    const sub = await prisma.subscription.findUnique({ where: { id: subId } });
    expect(sub?.status).toBe('trialing');
    const events = await prisma.paymentEvent.findMany({ where: { invoiceId } });
    expect(events).toHaveLength(3);
  });
});
