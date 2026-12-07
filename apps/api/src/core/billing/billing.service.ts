// ── BILLING SERVICE ──────────────────────────────────────
// Core business logic for subscriptions, invoices, and payment processing.
// Orchestrates between the plan definitions, Prisma models, and the
// Flutterwave payment provider abstraction.

import type { PrismaClient } from '@prisma/client';
import { PLANS, PLAN_CODES, getPlan, resolvePlanCode, type PlanCode } from './plans.js';
import { getPlanByCode, getPrice } from './plan-store.js';
import { getAddon, getAddonPrice, type AddonCode } from './addons.js';
import { generateTxRef, verifyWebhookSignature, isMockMode } from './flutterwave.service.js';
import { getProvider, providerForCurrency } from './providers/index.js';
import { sendBillingReminderEmail } from '../security/email.service.js';
import { notifyStaff } from '../comms/staff-notify.js';
import { isEnabled } from '../feature-flags/flag.service.js';
import {
  ENTITLEMENT_KIND_TIER_PASS,
  getActiveEntitlement,
  grantEntitlement,
  revokeEntitlementForInvoice,
} from '../entitlements/entitlement.service.js';

const TRIAL_DAYS = 14;
const GRACE_PERIOD_DAYS = 7; // past_due → suspended after 7 days
const INVOICE_DUE_DAYS = 3; // invoice due 3 days after generation

// Provider verification statuses that mean "still in flight" rather than
// failed — async push payments (Lenco 'pay-offline', Flutterwave 'pending')
// must not trigger the past_due flip or terminal-failure staff alert.
const PENDING_PAYMENT_STATUSES = new Set([
  'pending',
  'pay-offline',
  'processing',
  'requires_action',
  'pending_3ds',
  'incomplete',
]);

export interface SubscriptionInfo {
  planCode: string;
  planName: string;
  billingCycle: string;
  status: string;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  trialEndsAt: string | null;
  canceledAt: string | null;
  limits: any;
}

/**
 * Get or create the active subscription for an organization.
 * Every org should have exactly one subscription. If none exists (legacy
 * org from before billing, or an org created before the trial-subscription
 * rows landed in P4), provision the signup trial (14 days, Business-level
 * features — plan code 'trial').
 *
 * 'suspended' is deliberately IN the status filter: a suspended org must
 * keep surfacing its suspended row — otherwise this function would mint a
 * fresh trial and silently un-lock the account.
 */
export async function getOrCreateSubscription(prisma: PrismaClient, organizationId: string) {
  // IMPORTANT: only consider real plan-tier subscriptions here, never
  // add-ons (e.g. "remove_ads_addon" — see core/billing/addons.ts). An org
  // can hold two independent Subscription rows at once (its plan + an
  // add-on); picking the most recently created one regardless of type
  // would let an add-on purchase silently masquerade as the org's plan.
  let sub = await prisma.subscription.findFirst({
    where: { organizationId, status: { in: ['trialing', 'active', 'past_due', 'suspended'] }, planCode: { in: PLAN_CODES } },
    orderBy: { createdAt: 'desc' },
  });

  if (!sub) {
    // Check for any cancelled subscription (to avoid creating duplicates)
    const _cancelled = await prisma.subscription.findFirst({
      where: { organizationId, status: 'cancelled' },
      orderBy: { createdAt: 'desc' },
    });

    // Provision the signup trial (P4): plan code 'trial', 14 days,
    // Business-level features. Expiry is handled by runDailyBillingCron
    // (trialing → past_due → suspended → read-only lock).
    // ACTIVATION_TRIAL_ENABLED (default on): the trial is anchored to the
    // org's first flock collection, not signup — the row is created
    // untimed (all period/trial fields null) until /collect stamps it.
    const trialDays = await getTrialDays(prisma);
    const now = new Date();
    const activationAnchored = await isEnabled(prisma, 'ACTIVATION_TRIAL_ENABLED', { orgId: organizationId });
    const trialEnd = activationAnchored ? null : addDays(now, trialDays);
    sub = await prisma.subscription.create({
      data: {
        organizationId,
        planCode: 'trial',
        billingCycle: 'monthly',
        status: 'trialing',
        currentPeriodStart: activationAnchored ? null : now,
        currentPeriodEnd: trialEnd,
        trialEndsAt: trialEnd,
      },
    });
    // Keep the org's denormalised plan code in sync for display/filters.
    await prisma.organization.update({
      where: { id: organizationId },
      data: { planCode: 'trial' },
    }).catch(() => {}); // best-effort — sub row is the authority
  }

  return sub;
}

/** Trial length for newly provisioned trial subscriptions. Reads the
 *  staff-editable trial plan row (default 14 days when absent). */
export async function getTrialDays(prisma: PrismaClient): Promise<number> {
  const trialPlan = await getPlanByCode(prisma, 'trial');
  return trialPlan?.trialDays ?? PLANS.trial.trialDays ?? TRIAL_DAYS;
}

/**
 * Provision the signup trial subscription for a brand-new organization
 * (P4): plan code 'trial', status 'trialing', trialEndsAt = now + the
 * trial plan's trialDays, currentPeriod covering the same window.
 * Safe to call inside the org-creation transaction (`tx` is duck-typed
 * PrismaClient). Expiry → past_due → suspended is the billing cron's job.
 */
export async function createSignupTrialSubscription(prisma: any, organizationId: string) {
  const trialDays = await getTrialDays(prisma);
  const now = new Date();
  // Same ACTIVATION_TRIAL_ENABLED shape as getOrCreateSubscription: when
  // on, the trial row is untimed until the first flock collection stamps
  // trialEndsAt = activation + trialDays.
  const activationAnchored = await isEnabled(prisma, 'ACTIVATION_TRIAL_ENABLED', { orgId: organizationId });
  const trialEnd = activationAnchored ? null : addDays(now, trialDays);
  return prisma.subscription.create({
    data: {
      organizationId,
      planCode: 'trial',
      billingCycle: 'monthly',
      status: 'trialing',
      currentPeriodStart: activationAnchored ? null : now,
      currentPeriodEnd: trialEnd,
      trialEndsAt: trialEnd,
    },
  });
}

/**
 * The newest active TenantOverride for an organization, or null.
 * "Active" (P2, plan §5): (compUntil IS NULL OR compUntil > now) AND
 * (expiresAt IS NULL OR expiresAt > now). Rows are never deleted —
 * superseded overrides are expired by setting expiresAt = now.
 */
export async function getActiveTenantOverride(prisma: PrismaClient, organizationId: string) {
  const now = new Date();
  return prisma.tenantOverride.findFirst({
    where: {
      organizationId,
      AND: [
        { OR: [{ compUntil: null }, { compUntil: { gt: now } }] },
        { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      ],
    },
    orderBy: { createdAt: 'desc' },
  });
}

/**
 * Get the effective plan code for an organization (from subscription or org default).
 * An active staff TenantOverride with a planCode wins over the subscription —
 * a comp'd org behaves as the override plan (P2, super-admin console).
 */
export async function getEffectivePlanCode(prisma: PrismaClient, organizationId: string): Promise<PlanCode> {
  const override = await getActiveTenantOverride(prisma, organizationId);
  if (override?.planCode) {
    return (resolvePlanCode(override.planCode) ?? 'basic') as PlanCode;
  }

  const sub = await getOrCreateSubscription(prisma, organizationId);
  // Suspended orgs fall back to the floor tier for feature gating —
  // mutations are already 402-locked by authenticate() (P4 read-only lock).
  if (sub.status === 'suspended') return 'basic';
  return (resolvePlanCode(sub.planCode) ?? 'basic') as PlanCode;
}

/**
 * Effective plan limits for an organization: the plan's declared limits
 * with any active TenantOverride.limitsJson keys merged over the top
 * (a limits-only override can lift e.g. maxActiveFlocks without changing
 * the plan; a `features` key replaces the feature list outright).
 */
export async function getEffectivePlanLimits(prisma: PrismaClient, organizationId: string) {
  const planCode = await getEffectivePlanCode(prisma, organizationId);
  // DB-backed plan store first (staff edits apply), falling back to the
  // static PLANS const when the row is absent (un-seeded DB).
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
 * Get subscription info for display.
 */
export async function getSubscriptionInfo(prisma: PrismaClient, organizationId: string): Promise<SubscriptionInfo> {
  const sub = await getOrCreateSubscription(prisma, organizationId);
  const plan = await getPlanByCode(prisma, sub.planCode);
  return {
    planCode: sub.planCode,
    planName: plan?.name || sub.planCode,
    billingCycle: sub.billingCycle,
    status: sub.status,
    currentPeriodStart: sub.currentPeriodStart?.toISOString() || null,
    currentPeriodEnd: sub.currentPeriodEnd?.toISOString() || null,
    trialEndsAt: sub.trialEndsAt?.toISOString() || null,
    canceledAt: sub.canceledAt?.toISOString() || null,
    limits: plan?.limits || {},
  };
}

/**
 * Subscribe an organization to a plan (or change plans).
 * Creates an invoice and initiates Flutterwave checkout.
 */
export async function subscribeToPlan(prisma: PrismaClient, params: {
  organizationId: string;
  planCode: PlanCode;
  billingCycle: 'monthly' | 'cycle_3mo' | 'annual';
  customerEmail: string;
  customerName?: string;
  customerPhone?: string;
  /** Mobile-money operator for push collections (lenco): mtn|airtel|zamtel */
  momoOperator?: string;
  redirectUrl: string;
}): Promise<{ subscription: any; invoice: any; checkout: any }> {
  const { organizationId, billingCycle, customerEmail, customerName, customerPhone, momoOperator, redirectUrl } = params;
  // Write only canonical codes — 'free' resolves to 'basic' (P4 aliases).
  const planCode = (resolvePlanCode(params.planCode) ?? params.planCode) as PlanCode;

  const plan = await getPlanByCode(prisma, planCode);
  if (!plan || !plan.isActive) throw new Error('INVALID_PLAN');
  if (!plan.isSelfServe || plan.isTrial) throw new Error('PLAN_NOT_SELF_SERVE');

  // Get the org to determine currency
  const org = await prisma.organization.findUnique({ where: { id: organizationId } });
  if (!org) throw new Error('ORGANIZATION_NOT_FOUND');
  const currency = org.currency || 'ZMW';

  const amount = await getPrice(prisma, planCode, billingCycle, currency);

  // Free plan — no checkout needed
  if (amount === 0) {
    const sub = await updateSubscription(prisma, organizationId, {
      planCode,
      billingCycle,
      status: 'active',
      currentPeriodStart: new Date(),
      currentPeriodEnd: computePeriodEnd(new Date(), billingCycle),
    });
    // Update org's planCode
    await prisma.organization.update({ where: { id: organizationId }, data: { planCode } });
    return { subscription: sub, invoice: null, checkout: null };
    }

  // Paid plan — create invoice + checkout
  const periodStart = new Date();
  const periodEnd = computePeriodEnd(periodStart, billingCycle);

  const sub = await updateSubscription(prisma, organizationId, {
    planCode,
    billingCycle,
    status: 'trialing',
    currentPeriodStart: periodStart,
    currentPeriodEnd: periodEnd,
    trialEndsAt: addDays(periodStart, TRIAL_DAYS),
  });

  // Pick the provider for this org's currency. Lenco (ZMW) needs a phone +
  // momo operator for push collection — fall back to flutterwave's hosted
  // checkout when those aren't supplied.
  let provider = providerForCurrency(currency);
  if (provider.name === 'lenco' && (!customerPhone || !momoOperator)) {
    provider = getProvider('flutterwave');
  }

  // Generate invoice
  const invoiceNumber = generateInvoiceNumber();
  const txRef = generateTxRef();

  const invoice = await prisma.invoice.create({
    data: {
      organizationId,
      subscriptionId: sub.id,
      invoiceNumber,
      planCode,
      billingCycle,
      amountDue: amount,
      amountPaid: 0,
      currency,
      status: 'open',
      periodStart,
      periodEnd,
      dueDate: addDays(periodStart, INVOICE_DUE_DAYS),
      provider: provider.name,
      providerRef: txRef,
    },
  });

  // Initiate checkout
  const checkout = await provider.initiateCheckout({
    txRef,
    amount,
    currency,
    customerEmail,
    customerName,
    customerPhone,
    momoOperator,
    redirectUrl: `${redirectUrl}?invoice_id=${invoice.id}&tx_ref=${txRef}`,
    meta: {
      invoice_id: invoice.id,
      organization_id: organizationId,
      plan_code: planCode,
      billing_cycle: billingCycle,
    },
  });

  if (checkout.success && checkout.paymentLink) {
    await prisma.invoice.update({
      where: { id: invoice.id },
      data: { paymentLink: checkout.paymentLink },
    });
  }

  return { subscription: sub, invoice, checkout };
}

/**
 * Purchase a 7-day tier pass (free_cycle monetization, OQ-6).
 * Creates an Invoice with planCode='tier_pass_7d' + billingCycle='pass_7d'
 * whose metadata carries the purchased tier — processPaymentEvent's
 * entitlement branch grants the Entitlement on payment and NEVER touches
 * the org's subscription row. The pass invoice hangs off the org's
 * free_cycle subscription only to satisfy Invoice.subscriptionId (required
 * FK); it is not a subscription charge.
 *
 * Guards: org must be on an ACTIVE free_cycle subscription; tier must be a
 * self-serve paid plan with pass_7d pricing; one active pass at a time.
 * Idempotency: an still-open pass invoice for the same subscription within
 * the last 24 hours is returned instead of creating a duplicate checkout.
 * (Older abandoned checkouts don't block a new purchase — a stale payment
 * link paid alongside a newer one is handled by pass-extension on grant.)
 */
export async function purchaseTierPass(prisma: PrismaClient, params: {
  organizationId: string;
  planCode: string; // tier to activate for 7 days (basic | grower | business)
  customerEmail: string;
  customerName?: string;
  customerPhone?: string;
  momoOperator?: string;
  redirectUrl: string;
}): Promise<{ invoice: any; checkout: any }> {
  const { organizationId, customerEmail, customerName, customerPhone, momoOperator, redirectUrl } = params;

  const org = await prisma.organization.findUnique({ where: { id: organizationId } });
  if (!org) throw new Error('ORGANIZATION_NOT_FOUND');

  // Passes are only purchasable by free_cycle orgs — locked orgs must
  // subscribe (avoids paywall bypass).
  const sub = await prisma.subscription.findFirst({
    where: { organizationId, status: { in: ['trialing', 'active', 'past_due', 'suspended'] }, planCode: { in: PLAN_CODES } },
    orderBy: { createdAt: 'desc' },
  });
  if (!sub || sub.planCode !== 'free_cycle' || sub.status !== 'active') {
    throw new Error('PASS_REQUIRES_FREE_CYCLE');
  }

  const activePass = await getActiveEntitlement(prisma, organizationId, ENTITLEMENT_KIND_TIER_PASS);
  if (activePass) throw new Error('PASS_ALREADY_ACTIVE');

  const tierCode = resolvePlanCode(params.planCode);
  if (!tierCode) throw new Error('INVALID_PLAN');
  const plan = await getPlanByCode(prisma, tierCode);
  if (!plan || !plan.isSelfServe || plan.isTrial) throw new Error('INVALID_PLAN');

  const currency = org.currency || 'ZMW';
  const amount = await getPrice(prisma, tierCode, 'pass_7d', currency);
  if (amount <= 0) throw new Error('PASS_NOT_AVAILABLE_FOR_TIER');

  // Idempotent retry: return the still-open pass invoice rather than
  // minting a second checkout for the same window.
  const openInvoice = await prisma.invoice.findFirst({
    where: {
      subscriptionId: sub.id,
      planCode: 'tier_pass_7d',
      status: 'open',
      createdAt: { gt: addDays(new Date(), -1) }, // same-day retry window
    },
    orderBy: { createdAt: 'desc' },
  });
  if (openInvoice) {
    return { invoice: openInvoice, checkout: null };
  }

  const periodStart = new Date();
  const periodEnd = addDays(periodStart, 7);

  let provider = providerForCurrency(currency);
  if (provider.name === 'lenco' && (!customerPhone || !momoOperator)) {
    provider = getProvider('flutterwave');
  }

  const invoiceNumber = generateInvoiceNumber();
  const txRef = generateTxRef();

  const invoice = await prisma.invoice.create({
    data: {
      organizationId,
      subscriptionId: sub.id,
      invoiceNumber,
      planCode: 'tier_pass_7d',
      billingCycle: 'pass_7d',
      amountDue: amount,
      amountPaid: 0,
      currency,
      status: 'open',
      periodStart,
      periodEnd,
      dueDate: addDays(periodStart, INVOICE_DUE_DAYS),
      provider: provider.name,
      providerRef: txRef,
      metadata: {
        entitlementPlanCode: tierCode,
        entitlementKind: ENTITLEMENT_KIND_TIER_PASS,
      },
    },
  });

  const checkout = await provider.initiateCheckout({
    txRef,
    amount,
    currency,
    customerEmail,
    customerName,
    customerPhone,
    momoOperator,
    redirectUrl: `${redirectUrl}?invoice_id=${invoice.id}&tx_ref=${txRef}`,
    meta: {
      invoice_id: invoice.id,
      organization_id: organizationId,
      plan_code: 'tier_pass_7d',
      billing_cycle: 'pass_7d',
      entitlement_plan_code: tierCode,
    },
  });

  if (checkout.success && checkout.paymentLink) {
    await prisma.invoice.update({
      where: { id: invoice.id },
      data: { paymentLink: checkout.paymentLink },
    });
  }

  return { invoice, checkout };
}

/**
 * Cancel a subscription (downgrade to the floor tier at end of current period).
 * Voids any open invoices to prevent re-activation via stale payment links.
 *
 * P4 note: the 'free' tier is retired — a cancelled org lands on 'basic'
 * with priceOverride = 0 (the same "free forever" representation the
 * grandfathering backfill uses for legacy free orgs). This preserves the
 * pre-P4 behaviour of "cancel → never billed again" while writing only
 * canonical plan codes.
 */
export async function cancelSubscription(prisma: PrismaClient, organizationId: string): Promise<any> {
  const sub = await getOrCreateSubscription(prisma, organizationId);
  const updated = await prisma.subscription.update({
    where: { id: sub.id },
    data: { canceledAt: new Date(), status: 'cancelled' },
  });
  // Void any open invoices for this subscription to prevent re-activation
  await prisma.invoice.updateMany({
    where: { subscriptionId: sub.id, status: 'open' },
    data: { status: 'void' },
  });
  // Downgrade org to basic (canonical code; resolves the retired 'free')
  await prisma.organization.update({ where: { id: organizationId }, data: { planCode: 'basic' } });
  // Create a new basic subscription at a permanent K0 price override —
  // the recurring-invoice cron skips priceOverride=0 rows, so this never
  // bills the org again.
  await prisma.subscription.create({
    data: {
      organizationId,
      planCode: 'basic',
      billingCycle: 'monthly',
      status: 'active',
      priceOverride: 0,
      currentPeriodStart: new Date(),
      currentPeriodEnd: addMonths(new Date(), 1),
    },
  });
  return updated;
}

/**
 * Process a payment webhook/event.
 * Verifies the transaction with Flutterwave, records the payment event,
 * and updates the invoice + subscription status.
 *
 * Security checks:
 * - The verified tx_ref must match the invoice's providerRef
 * - The verified amount and currency must match the invoice
 * - Idempotency: if the invoice is already paid, returns success without
 *   creating a duplicate payment event or re-activating the subscription
 * - Optional organizationId check prevents IDOR (cross-org payment manipulation)
 */
export async function processPaymentEvent(prisma: PrismaClient, params: {
  txRef: string;
  txnId?: string;
  rawPayload?: any;
  organizationId?: string; // when provided, verifies the invoice belongs to this org
  eventType?: string; // webhook event name — refund/chargeback events revoke pass entitlements
}): Promise<{ success: boolean; invoice?: any; message: string; pending?: boolean }> {
  const { txRef, txnId, rawPayload, organizationId, eventType } = params;

  // Find the invoice by providerRef
  const invoice = await prisma.invoice.findFirst({
    where: { providerRef: txRef },
  });

  if (!invoice) {
    return { success: false, message: 'Invoice not found for tx_ref' };
  }

  // IDOR protection: if organizationId is provided, verify ownership
  if (organizationId && invoice.organizationId !== organizationId) {
    return { success: false, message: 'Invoice does not belong to this organization' };
  }

  // ── Tier-pass invoices (billingCycle='pass_7d') take a dedicated path ──
  // They grant an Entitlement, never a subscription change. A refund or
  // chargeback event on a paid pass invoice revokes the entitlement
  // immediately (expiresAt=now — the row stays for audit).
  const isPassInvoice = invoice.billingCycle === 'pass_7d';
  const isRefundEvent = !!eventType && /refund|chargeback/i.test(eventType);
  if (isPassInvoice && isRefundEvent) {
    // Only a SETTLED invoice can be refunded — a refund event on an open
    // pass invoice is recorded for audit but revokes nothing (the invoice
    // can still be paid and grant normally afterward).
    const alreadyRefunded = await prisma.paymentEvent.findFirst({
      where: { invoiceId: invoice.id, status: 'refunded' },
      select: { id: true },
    });
    if (!alreadyRefunded) {
      await prisma.paymentEvent.create({
        data: {
          invoiceId: invoice.id,
          provider: invoice.provider,
          providerRef: txRef,
          providerTxnId: txnId || null,
          amount: invoice.amountPaid || invoice.amountDue,
          currency: invoice.currency,
          status: 'refunded',
          rawPayload: rawPayload || null,
        },
      });
    }
    if (invoice.status === 'paid') {
      await revokeEntitlementForInvoice(prisma, invoice.id);
      if (!alreadyRefunded) {
        await prisma.orgLifecycleEvent.create({
          data: {
            organizationId: invoice.organizationId,
            event: 'pass_revoked',
            metadata: { invoiceId: invoice.id, eventType },
          },
        });
      }
      return { success: true, invoice, message: 'Pass entitlement revoked' };
    }
    return { success: true, invoice, message: 'Refund event recorded (invoice not paid)' };
  }

  // Idempotency: if invoice is already paid, don't process again
  if (invoice.status === 'paid') {
    return { success: true, invoice, message: 'Invoice already paid' };
  }

  // Verify with the provider that owns this invoice
  const provider = getProvider(invoice.provider);
  const verification = await provider.verifyTransaction(txRef, txnId);

  // Cross-check: the verified tx_ref must match the invoice's providerRef
  if (verification.txRef && verification.txRef !== txRef) {
    return { success: false, invoice, message: 'Transaction reference mismatch' };
  }

  // Terminal payment failures page staff on the platform-ops topic —
  // deduped to the FIRST failed event for this tx_ref so provider
  // webhook retries don't re-alert ("once, not per retry", P3 spec).
  // Counted BEFORE inserting this event's row (which may itself be
  // status 'failed').
  let priorFailedCount = 0;
  try {
    priorFailedCount = await prisma.paymentEvent.count({
      where: { providerRef: txRef, status: 'failed' },
    });
  } catch {
    // best-effort — a count failure must not break payment handling
  }
  const notifyTerminalFailure = (message: string) => {
    if (priorFailedCount !== 0) return;
    priorFailedCount++; // belt-and-suspenders: never alert twice in one call
    notifyStaff(
      'Payment verification failed',
      `tx_ref ${txRef} (invoice ${invoice.invoiceNumber}, org ${invoice.organizationId}): ${message}`,
      4,
      ['warning', 'billing'],
    );
  };

  // Record the payment event
  await prisma.paymentEvent.create({
    data: {
      invoiceId: invoice.id,
      provider: provider.name,
      providerRef: txRef,
      providerTxnId: verification.providerTxRef || txnId || null,
      amount: verification.amount || invoice.amountDue,
      currency: invoice.currency,
      status: verification.status,
      rawPayload: rawPayload || null,
    },
  });

  // Async providers (Lenco push collections) report intermediate states.
  // A pending verification must NOT flip the subscription to past_due or
  // page staff — the customer may simply not have approved the prompt yet.
  if (!verification.success && PENDING_PAYMENT_STATUSES.has(verification.status)) {
    return { success: false, invoice, pending: true, message: verification.message || 'Payment is still pending' };
  }

  if (verification.success) {
    // Verify the payment amount matches the invoice amount (unless mock mode, where amount is 0)
    if (!provider.isMock && verification.amount > 0) {
      const invoiceAmount = Number(invoice.amountDue);
      if (Math.abs(verification.amount - invoiceAmount) > 0.01) {
        notifyTerminalFailure(`Amount mismatch: expected ${invoiceAmount}, got ${verification.amount}`);
        return { success: false, invoice, message: `Amount mismatch: expected ${invoiceAmount}, got ${verification.amount}` };
      }
      if (verification.currency && verification.currency !== invoice.currency) {
        notifyTerminalFailure(`Currency mismatch: expected ${invoice.currency}, got ${verification.currency}`);
        return { success: false, invoice, message: `Currency mismatch: expected ${invoice.currency}, got ${verification.currency}` };
      }
    }

    // Payment successful — mark invoice as paid
    await prisma.invoice.update({
      where: { id: invoice.id },
      data: {
        status: 'paid',
        amountPaid: invoice.amountDue,
        paidAt: new Date(),
      },
    });

    // Tier-pass invoice: grant the Entitlement and STOP — the org's
    // subscription row must never be touched by a pass payment.
    if (isPassInvoice) {
      const meta = (invoice.metadata && typeof invoice.metadata === 'object' ? invoice.metadata : {}) as Record<string, any>;
      // A stale payment link paid after the invoice window would grant an
      // already-expired entitlement — honor a fresh 7 days instead.
      const grantExpiry =
        invoice.periodEnd && invoice.periodEnd > new Date() ? invoice.periodEnd : addDays(new Date(), 7);
      try {
        await grantEntitlement(prisma, {
          organizationId: invoice.organizationId,
          kind: meta.entitlementKind || ENTITLEMENT_KIND_TIER_PASS,
          planCode: meta.entitlementPlanCode,
          expiresAt: grantExpiry,
          invoiceId: invoice.id,
        });
        await prisma.orgLifecycleEvent.create({
          data: {
            organizationId: invoice.organizationId,
            event: 'pass_purchased',
            metadata: { invoiceId: invoice.id, planCode: meta.entitlementPlanCode ?? null },
          },
        });
      } catch (err: any) {
        if (err?.message !== 'PASS_ALREADY_ACTIVE') throw err;
        // A second payable pass invoice settled while a pass is active —
        // extend the running pass rather than leave the customer
        // paid-but-ungranted. The active pass keeps its (better-or-equal)
        // tier; only the window extends.
        const active = await getActiveEntitlement(prisma, invoice.organizationId, ENTITLEMENT_KIND_TIER_PASS);
        if (active && grantExpiry > active.expiresAt) {
          await prisma.entitlement.update({ where: { id: active.id }, data: { expiresAt: grantExpiry } });
        }
        await prisma.orgLifecycleEvent.create({
          data: {
            organizationId: invoice.organizationId,
            event: 'pass_extended',
            metadata: { invoiceId: invoice.id, planCode: meta.entitlementPlanCode ?? null },
          },
        });
      }
      return { success: true, invoice, message: 'Pass activated' };
    }

    // Activate the subscription (only if it belongs to the same org and is not cancelled)
    const sub = await prisma.subscription.findUnique({ where: { id: invoice.subscriptionId } });
    if (sub && sub.status !== 'cancelled') {
      await prisma.subscription.update({
        where: { id: sub.id },
        data: {
          status: 'active',
          provider: provider.name,
          providerRef: txRef,
          currentPeriodStart: invoice.periodStart,
          currentPeriodEnd: invoice.periodEnd,
        },
      });
      // Update org planCode — only for real plan tiers, never for add-ons
      // (e.g. "remove_ads_addon" stacks on top of the org's existing plan
      // via a second Subscription row; see core/billing/addons.ts).
      if (getPlan(invoice.planCode)) {
        await prisma.organization.update({
          where: { id: invoice.organizationId },
          data: { planCode: invoice.planCode },
        });
      }
      await prisma.orgLifecycleEvent.create({
        data: {
          organizationId: invoice.organizationId,
          event: 'paid',
          metadata: { invoiceId: invoice.id, planCode: invoice.planCode },
        },
      }).catch(() => {});
    }

    return { success: true, invoice, message: 'Payment processed successfully' };
  }

  // Payment failed — mark subscription as past_due. Pass invoices hang
  // off the free_cycle subscription but are NOT subscription charges —
  // a failed pass payment must never flip the org's plan subscription.
  const sub = await prisma.subscription.findUnique({ where: { id: invoice.subscriptionId } });
  if (!isPassInvoice && sub && sub.status === 'trialing') {
    await prisma.subscription.update({
      where: { id: sub.id },
      data: { status: 'past_due' },
    });
  }

  notifyTerminalFailure(verification.message || 'Payment verification failed');
  return { success: false, invoice, message: verification.message || 'Payment verification failed' };
}

/**
 * Verify a payment after redirect (user returns from Flutterwave checkout).
 */
export async function verifyPaymentRedirect(prisma: PrismaClient, params: {
  txRef: string;
  txnId?: string;
  status?: string; // query param from Flutterwave redirect
  organizationId?: string; // org-scoping for IDOR protection
}): Promise<{ success: boolean; invoice?: any; message: string }> {
  // If status is "cancelled" from the redirect, don't verify
  if (params.status === 'cancelled') {
    return { success: false, message: 'Payment was cancelled' };
  }

  return processPaymentEvent(prisma, params);
}

/**
 * Transition an expired trialing subscription into the free_cycle tier
 * (docs/designs/free-cycle-monetization.md). Only called for orgs with
 * firstFlockActivatedAt set — they have at least one collected flock to
 * pick from. The most recently collected flock becomes the default pick;
 * currentPeriodEnd = now + 10 weeks is the outer bound the termination
 * sweep enforces.
 */
async function transitionToFreeCycle(prisma: PrismaClient, sub: any) {
  const now = new Date();
  const periodEnd = addDays(now, 70); // 10-week outer bound

  const picked = await prisma.broilerFlock.findFirst({
    where: { organizationId: sub.organizationId, chicksCollected: true },
    orderBy: [
      { collectionDate: { sort: 'desc', nulls: 'last' } },
      { createdAt: 'desc' },
    ],
    select: { id: true },
  });

  await prisma.subscription.update({
    where: { id: sub.id },
    data: {
      status: 'active',
      planCode: 'free_cycle',
      currentPeriodStart: now,
      currentPeriodEnd: periodEnd,
    },
  });
  await prisma.organization.update({
    where: { id: sub.organizationId },
    data: {
      planCode: 'free_cycle',
      ...(picked ? { freeCycleFlockId: picked.id } : {}),
    },
  });
  await prisma.orgLifecycleEvent.create({
    data: {
      organizationId: sub.organizationId,
      event: 'free_cycle_entered',
      metadata: { subscriptionId: sub.id, pickedFlockId: picked?.id ?? null },
    },
  });
}

/**
 * Daily cron: check for expired subscriptions, past_due grace periods,
 * and generate recurring invoices for active paid subscriptions.
 */
export async function runDailyBillingCron(prisma: PrismaClient): Promise<{
  invoicesGenerated: number;
  subscriptionsSuspended: number;
  trialsExpired: number;
  remindersSent: number;
}> {
  const now = new Date();
  let invoicesGenerated = 0;
  let subscriptionsSuspended = 0;
  let trialsExpired = 0;
  let remindersSent_ = 0;

  // 1. Expire trials — move trialing subscriptions with past trialEndsAt.
  //    Activated orgs (firstFlockActivatedAt set) transition to free_cycle;
  //    never-activated orgs keep the existing pay-or-lock path (past_due).
  //    Rows with trialEndsAt=null (activation-anchored trials awaiting a
  //    first collection) never match the `lt: now` filter — skipped.
  const expiredTrials = await prisma.subscription.findMany({
    where: {
      status: 'trialing',
      trialEndsAt: { lt: now },
      organization: { isDemo: false, deletedAt: null },
    },
  });
  for (const sub of expiredTrials) {
    const org = await prisma.organization.findUnique({
      where: { id: sub.organizationId },
      select: { firstFlockActivatedAt: true },
    });
    if (org?.firstFlockActivatedAt) {
      await transitionToFreeCycle(prisma, sub);
    } else {
      await prisma.subscription.update({
        where: { id: sub.id },
        data: { status: 'past_due' },
      });
      trialsExpired++;
    }
  }

  // 2. Suspend past_due subscriptions past the grace period
  const pastDue = await prisma.subscription.findMany({
    where: {
      status: 'past_due',
      updatedAt: { lt: addDays(now, -GRACE_PERIOD_DAYS) },
      organization: { isDemo: false, deletedAt: null },
    },
  });
  for (const sub of pastDue) {
    await prisma.subscription.update({
      where: { id: sub.id },
      data: { status: 'suspended' },
    });
    // Downgrade org to basic — only applies to real plan subscriptions.
    // An add-on (e.g. remove_ads_addon) lapsing must not touch the org's
    // actual plan tier.
    if (getPlan(sub.planCode)) {
      await prisma.organization.update({
        where: { id: sub.organizationId },
        data: { planCode: 'basic' },
      });
    }
    subscriptionsSuspended++;
  }

  // 3. Free Cycle lifecycle (docs/designs/free-cycle-monetization.md):
  //    picked flock completed/cancelled/sold → suspend; currentPeriodEnd
  //    (=transition+10wk) + 4wk passed with flock still live → suspend.
  //    currentPeriodEnd passed + flock live in between → derived
  //    minimal-write-only mode (no cron action needed).
  const freeCycleSubs = await prisma.subscription.findMany({
    where: {
      planCode: 'free_cycle',
      status: 'active',
      organization: { isDemo: false, deletedAt: null },
    },
  });
  const FOUR_WEEKS_MS = 28 * 24 * 60 * 60 * 1000;
  for (const sub of freeCycleSubs) {
    const org = await prisma.organization.findUnique({ where: { id: sub.organizationId } });
    if (!org) continue;

    let terminate = false;
    if (org.freeCycleFlockId) {
      const flock = await prisma.broilerFlock.findUnique({
        where: { id: org.freeCycleFlockId },
        select: { status: true },
      });
      if (flock && ['completed', 'cancelled', 'sold'].includes(flock.status)) terminate = true;
    }
    if (!terminate && sub.currentPeriodEnd && now.getTime() > sub.currentPeriodEnd.getTime() + FOUR_WEEKS_MS) {
      terminate = true;
    }
    if (!terminate) continue;

    await prisma.subscription.update({ where: { id: sub.id }, data: { status: 'suspended' } });
    await prisma.organization.update({ where: { id: org.id }, data: { planCode: 'basic' } });
    await prisma.orgLifecycleEvent.create({
      data: {
        organizationId: org.id,
        event: 'suspended',
        metadata: { reason: 'free_cycle_terminated', subscriptionId: sub.id },
      },
    });
    subscriptionsSuspended++;
  }

  // 3b. Pass expiry analytics — tier-pass Entitlements that lapsed in the
  //     last ~36h get a 'pass_expired' lifecycle event (deduped on
  //     metadata.entitlementId so a re-run can't double-write).
  const recentlyExpiredPasses = await prisma.entitlement.findMany({
    where: {
      kind: ENTITLEMENT_KIND_TIER_PASS,
      expiresAt: { lte: now, gt: addDays(now, -2) },
    },
    select: { id: true, organizationId: true, planCode: true, expiresAt: true },
  });
  for (const ent of recentlyExpiredPasses) {
    const already = await prisma.orgLifecycleEvent.findFirst({
      where: {
        organizationId: ent.organizationId,
        event: 'pass_expired',
        metadata: { path: ['entitlementId'], equals: ent.id },
      },
      select: { id: true },
    });
    if (already) continue;
    await prisma.orgLifecycleEvent.create({
      data: {
        organizationId: ent.organizationId,
        event: 'pass_expired',
        metadata: { entitlementId: ent.id, planCode: ent.planCode, expiresAt: ent.expiresAt.toISOString() },
      },
    });
  }

  // 3c. Setup-archive sweep (OQ-5): orgs that NEVER activated a flock
  //     (firstFlockActivatedAt IS NULL) and have been inactive — measured
  //     from lastActiveAt, falling back to createdAt for orgs that have
  //     not logged in since the field shipped — get setupWarnedAt at ~90d
  //     (in-app banner) and archivedAt at ~180d (authenticate() read-only;
  //     first login self-serves reactivation). Orgs with paid access are
  //     exempt — a paying customer mid-setup is never archived.
  const DAY_MS = 24 * 60 * 60 * 1000;
  const setupCandidates = await prisma.organization.findMany({
    where: {
      firstFlockActivatedAt: null,
      archivedAt: null,
      deletedAt: null,
      isDemo: false,
    },
    select: { id: true, lastActiveAt: true, createdAt: true, setupWarnedAt: true },
  });
  for (const cand of setupCandidates) {
    const lastActivity = cand.lastActiveAt ?? cand.createdAt;
    const inactiveDays = (now.getTime() - lastActivity.getTime()) / DAY_MS;
    const needsWarn = inactiveDays > 90 && !cand.setupWarnedAt;
    const needsArchive = inactiveDays > 180;
    if (!needsWarn && !needsArchive) continue;

    // Paid-access exemption (active/past_due paid plan or live pass).
    const [paidSub, livePass] = await Promise.all([
      prisma.subscription.findFirst({
        where: {
          organizationId: cand.id,
          planCode: { in: ['basic', 'grower', 'business', 'enterprise'] },
          status: { in: ['active', 'past_due'] },
        },
        select: { id: true },
      }),
      prisma.entitlement.findFirst({
        where: { organizationId: cand.id, kind: ENTITLEMENT_KIND_TIER_PASS, expiresAt: { gt: now } },
        select: { id: true },
      }),
    ]);
    if (paidSub || livePass) continue;

    if (needsArchive) {
      await prisma.organization.update({
        where: { id: cand.id },
        data: { archivedAt: now, setupWarnedAt: cand.setupWarnedAt ?? now },
      });
      await prisma.orgLifecycleEvent.create({
        data: {
          organizationId: cand.id,
          event: 'archived',
          metadata: { reason: 'setup_inactivity', inactiveDays: Math.floor(inactiveDays) },
        },
      });
    } else {
      await prisma.organization.update({
        where: { id: cand.id },
        data: { setupWarnedAt: now },
      });
    }
  }

  // 4. Generate recurring invoices for active paid subscriptions (plans and
  // add-ons alike) whose period has ended. Trial/free_cycle subs never
  // reach 'active' billing and 'free' only remains on un-migrated rows —
  // exclude all three. The free_cycle exemption MUST precede the
  // currentPeriodEnd comparison: its period end doubles as the 10-week
  // outer bound and must never trigger renewal invoicing.
  const activeSubs = await prisma.subscription.findMany({
    where: {
      status: 'active',
      planCode: { notIn: ['free', 'trial', 'free_cycle'] },
      currentPeriodEnd: { lt: now },
      organization: { isDemo: false, deletedAt: null },
    },
  });
  for (const sub of activeSubs) {
    const org = await prisma.organization.findUnique({ where: { id: sub.organizationId } });
    if (!org) continue;

    // Retired add-on: honor until currentPeriodEnd (which has now passed —
    // that's why this row matched), then lapse. No renewal invoices.
    if (sub.planCode === 'remove_ads_addon') {
      await prisma.subscription.update({ where: { id: sub.id }, data: { status: 'suspended' } });
      continue;
    }

    // Check if there's already an open invoice for the next period
    const periodStart = sub.currentPeriodEnd || now;
    const periodEnd = computePeriodEnd(periodStart, sub.billingCycle as any);
    const existingInvoice = await prisma.invoice.findFirst({
      where: {
        subscriptionId: sub.id,
        periodStart,
      },
    });
    if (existingInvoice) continue; // already generated

    const plan = await getPlanByCode(prisma, sub.planCode);
    const addon = plan ? undefined : getAddon(sub.planCode);
    if (!plan && !addon) continue; // unknown planCode — skip rather than bill 0

    // priceOverride is a flat invoice amount set by staff (P4) — it wins
    // over the plan's price matrix. A 0 override means "free forever":
    // extend the period below but never generate an invoice (a K0 'open'
    // invoice would still trigger dunning reminders).
    const priceOverride = sub.priceOverride != null ? Number(sub.priceOverride) : null;
    if (priceOverride === 0) {
      const periodStart0 = sub.currentPeriodEnd || now;
      await prisma.subscription.update({
        where: { id: sub.id },
        data: {
          currentPeriodStart: periodStart0,
          currentPeriodEnd: computePeriodEnd(periodStart0, sub.billingCycle as any),
        },
      });
      continue;
    }
    const amount = priceOverride ?? (plan
      ? await getPrice(prisma, sub.planCode, sub.billingCycle as any, org.currency)
      : getAddonPrice(sub.planCode as AddonCode, org.currency));
    const txRef = generateTxRef();
    const invoiceNumber = generateInvoiceNumber();
    const provider = providerForCurrency(org.currency);

    const invoice = await prisma.invoice.create({
      data: {
        organizationId: org.id,
        subscriptionId: sub.id,
        invoiceNumber,
        planCode: sub.planCode,
        billingCycle: sub.billingCycle as any,
        amountDue: amount,
        amountPaid: 0,
        currency: org.currency,
        status: 'open',
        periodStart,
        periodEnd,
        dueDate: addDays(now, INVOICE_DUE_DAYS),
        provider: provider.name,
        providerRef: txRef,
      },
    });

    // Extend the subscription period (give them access while invoice is open)
    await prisma.subscription.update({
      where: { id: sub.id },
      data: {
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
      },
    });

    // Initiate a checkout for the renewal invoice so the dunning emails can
    // carry a working payment link instead of a dead invoice.
    const contact = await getOrgBillingContact(prisma, org.id);
    if (contact?.email) {
      const checkout = await provider.initiateCheckout({
        txRef,
        amount,
        currency: org.currency,
        customerEmail: contact.email,
        customerName: contact.name,
        customerPhone: contact.phone,
        redirectUrl: `${process.env.WEB_BASE_URL || 'http://localhost:30000'}/billing/callback?invoice_id=${invoice.id}&tx_ref=${txRef}`,
        meta: { invoice_id: invoice.id, organization_id: org.id, plan_code: sub.planCode, billing_cycle: sub.billingCycle },
      });
      if (checkout.success && checkout.paymentLink) {
        await prisma.invoice.update({ where: { id: invoice.id }, data: { paymentLink: checkout.paymentLink } });
      }
    }

    invoicesGenerated++;
  }

  // 5. Dunning — remind on open invoices at T-7, T-1 (before due) and
  // T+1, T+5 (past due). remindersSent is a bitmask so each sends once.
  const openInvoices = await prisma.invoice.findMany({
    where: { status: 'open', organization: { isDemo: false, deletedAt: null } },
  });
  const DAY = 86_400_000;
  for (const inv of openInvoices) {
    const daysUntilDue = (inv.dueDate.getTime() - now.getTime()) / DAY;
    let bit = 0;
    let kind: 'upcoming' | 'due_tomorrow' | 'overdue' | 'final' | null = null;
    if (daysUntilDue <= 7 && daysUntilDue > 1 && !(inv.remindersSent & 1)) { bit = 1; kind = 'upcoming'; }
    else if (daysUntilDue <= 1 && daysUntilDue > -1 && !(inv.remindersSent & 2)) { bit = 2; kind = 'due_tomorrow'; }
    else if (daysUntilDue <= -1 && daysUntilDue > -5 && !(inv.remindersSent & 4)) { bit = 4; kind = 'overdue'; }
    else if (daysUntilDue <= -5 && !(inv.remindersSent & 8)) { bit = 8; kind = 'final'; }
    if (!bit || !kind) continue;

    const contact = await getOrgBillingContact(prisma, inv.organizationId);
    if (!contact?.email) continue;
    await sendBillingReminderEmail(contact.email, {
      invoiceNumber: inv.invoiceNumber,
      amountDue: Number(inv.amountDue),
      currency: inv.currency,
      dueDate: inv.dueDate,
      daysOverdue: Math.max(0, Math.ceil(-daysUntilDue)),
      paymentLink: inv.paymentLink,
      kind,
    }, { organizationId: inv.organizationId, userId: contact.userId });
    await prisma.invoice.update({
      where: { id: inv.id },
      data: { remindersSent: inv.remindersSent | bit, lastReminderAt: now },
    });
    remindersSent_++;
  }

  return { invoicesGenerated, subscriptionsSuspended, trialsExpired, remindersSent: remindersSent_ };
}

/** Primary billing contact: the org owner's user record. */
async function getOrgBillingContact(prisma: PrismaClient, organizationId: string) {
  const member = await prisma.organizationMember.findFirst({
    where: { organizationId, role: 'owner' },
    include: { user: true },
  });
  if (!member?.user) return null;
  return {
    email: member.user.email,
    name: member.user.name || undefined,
    phone: member.user.phone || undefined,
    userId: member.user.id,
  };
}

// ── Helpers ──

async function updateSubscription(prisma: PrismaClient, organizationId: string, data: any) {
  // Same add-on exclusion as getOrCreateSubscription above — this helper
  // backs subscribeToPlan/cancelSubscription and must never touch an
  // add-on's Subscription row.
  const existing = await prisma.subscription.findFirst({
    where: { organizationId, status: { in: ['trialing', 'active', 'past_due', 'suspended'] }, planCode: { in: PLAN_CODES } },
    orderBy: { createdAt: 'desc' },
  });

  if (existing) {
    return prisma.subscription.update({ where: { id: existing.id }, data });
  }

  return prisma.subscription.create({
    data: { organizationId, ...data },
  });
}

function computePeriodEnd(start: Date, cycle: 'monthly' | 'cycle_3mo' | 'annual'): Date {
  switch (cycle) {
    case 'monthly': return addMonths(start, 1);
    case 'cycle_3mo': return addMonths(start, 3);
    case 'annual': return addMonths(start, 12);
    default: return addMonths(start, 1);
  }
}

function addMonths(date: Date, months: number): Date {
  const d = new Date(date);
  d.setMonth(d.getMonth() + months);
  return d;
}

function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

function generateInvoiceNumber(): string {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const random = Math.random().toString(36).substring(2, 8).toUpperCase();
  return `INV-${year}${month}-${random}`;
}

export { verifyWebhookSignature, isMockMode };
