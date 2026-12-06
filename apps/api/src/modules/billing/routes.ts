import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, requireRole, denyImpersonation } from '../auth/routes.js';
import { getOrganizationId } from '../../core/tenancy/scope.js';
import { getPlan, type PlanCode } from '../../core/billing/plans.js';
import { getSelfServePlans } from '../../core/billing/plan-store.js';
import {
  getSubscriptionInfo,
  subscribeToPlan,
  purchaseTierPass,
  cancelSubscription,
  processPaymentEvent,
  verifyPaymentRedirect,
} from '../../core/billing/billing.service.js';
import { ENTITLEMENT_KIND_TIER_PASS, getActiveEntitlement } from '../../core/entitlements/entitlement.service.js';
import { verifyWebhookSignature } from '../../core/billing/flutterwave.service.js';
import { allProvidersMock } from '../../core/billing/providers/index.js';
import { getPlanLimitsForOrg, getOrgLifecycleInfo, shouldShowAds } from '../../core/billing/feature-gate.js';
import { ADDONS, hasActiveAddon, subscribeToAddon, cancelAddon, type AddonCode } from '../../core/billing/addons.js';

// P4: 'free' stays in the enum for back-compat — it aliases to 'basic'
// inside subscribeToPlan. 'trial' is auto-assigned at signup (not
// purchasable); 'enterprise' is sales-assisted. Both are additionally
// rejected by the isSelfServe check even if bypassed via aliases.
const SubscribeSchema = z.object({
  planCode: z.enum(['free', 'basic', 'grower', 'business']),
  billingCycle: z.enum(['monthly', 'cycle_3mo', 'annual']).default('monthly'),
  // Mobile-money operator for ZMW push collections (lenco provider)
  momoOperator: z.enum(['mtn', 'airtel', 'zamtel']).optional(),
  redirectUrl: z.string().url().optional(),
});

const VerifyPaymentSchema = z.object({
  txRef: z.string().min(1),
  txnId: z.string().optional(),
  status: z.string().optional(),
});

// 7-day tier pass purchase (free_cycle orgs only). planCode is the TIER
// being pass-activated (basic | grower | business) — the invoice itself is
// recorded as planCode='tier_pass_7d' internally.
const PassPurchaseSchema = z.object({
  planCode: z.string().min(1),
  momoOperator: z.enum(['mtn', 'airtel', 'zamtel']).optional(),
  redirectUrl: z.string().url().optional(),
  idempotencyKey: z.string().max(100).optional(),
});

// Validates a caller-supplied redirectUrl is same-origin or from an
// explicitly allowed origin, to prevent the post-checkout redirect from
// being used as an open redirect (Flutterwave sends the user back to this
// URL with invoice/tx details in the query string). Shared by both plan
// and add-on checkout flows. Returns an error message if invalid, or null.
function validateRedirectUrl(redirectUrl: string | undefined): string | null {
  if (!redirectUrl) return null;
  const allowedOrigins = (process.env.CORS_ORIGINS || '').split(',').map((s) => s.trim().replace(/\/$/, ''));
  const webBaseUrl = (process.env.WEB_BASE_URL || 'http://localhost:30000').replace(/\/$/, '');
  const allowedRedirects = [webBaseUrl, ...allowedOrigins].filter(Boolean);
  const isAllowed = allowedRedirects.some((origin) => redirectUrl.startsWith(origin + '/') || redirectUrl === origin);
  return isAllowed ? null : 'Redirect URL must be same-origin or from an allowed domain';
}

export async function buildBillingModule(app: FastifyInstance) {
  const prisma = (app as any).prisma;

  // ── GET /plans — list self-serve plans with pricing ──
  // P4: DB-backed via plan-store (staff edits at /platform/plans apply);
  // 'trial' and 'enterprise' are excluded by isSelfServe.
  app.get('/plans', async () => {
    const plans = await getSelfServePlans(prisma);
    return {
      plans: plans.map((p) => ({
        code: p.code,
        name: p.name,
        description: p.description,
        pricing: p.pricing,
        limits: p.limits,
        isSelfServe: p.isSelfServe,
        sortOrder: p.sortOrder,
      })),
    };
  });

  // ── GET /subscription — current subscription + plan limits + usage ──
  app.get('/subscription', { preHandler: [authenticate] }, async (request) => {
    const organizationId = getOrganizationId(request);
    const [info, limits, adsShown, adsRemoved, lifecycle] = await Promise.all([
      getSubscriptionInfo(prisma, organizationId),
      getPlanLimitsForOrg(prisma, organizationId),
      shouldShowAds(prisma, organizationId),
      hasActiveAddon(prisma, organizationId, 'remove_ads_addon'),
      getOrgLifecycleInfo(prisma, organizationId),
    ]);
    return { ...info, ...limits, ...lifecycle, adsShown, addons: { remove_ads_addon: adsRemoved } };
  });

  // ── GET /addons — list available add-ons ──
  app.get('/addons', async () => {
    return { addons: Object.values(ADDONS) };
  });

  // ── POST /addons/:code/subscribe — purchase an add-on ──
  // denyImpersonation: billing checkout is on the P2 impersonation denylist.
  app.post('/addons/:code/subscribe', { preHandler: [authenticate, denyImpersonation, requireRole('owner')] }, async (request, reply) => {
    const organizationId = getOrganizationId(request);
    const _authUser = (request as any).authUser;
    const { code } = z.object({ code: z.enum(['remove_ads_addon']) }).parse(request.params);
    const { redirectUrl } = z.object({ redirectUrl: z.string().url().optional() }).parse(request.body ?? {});

    const user = await prisma.user.findUnique({ where: { id: _authUser.userId } });
    if (!user) return reply.status(404).send({ error: 'USER_NOT_FOUND' });

    const redirectError = validateRedirectUrl(redirectUrl);
    if (redirectError) {
      return reply.status(400).send({ error: 'INVALID_REDIRECT_URL', message: redirectError });
    }
    const resolvedRedirect = redirectUrl || `${process.env.WEB_BASE_URL || 'http://localhost:30000'}/billing/callback`;

    try {
      const result = await subscribeToAddon(prisma, {
        organizationId,
        addonCode: code as AddonCode,
        customerEmail: user.email || '',
        customerName: user.name || undefined,
        customerPhone: user.phone || undefined,
        redirectUrl: resolvedRedirect,
      });
      return reply.status(200).send({
        subscription: result.subscription,
        invoice: result.invoice,
        checkout: result.checkout
          ? { success: result.checkout.success, paymentLink: result.checkout.paymentLink, txRef: result.checkout.txRef, message: result.checkout.message }
          : null,
      });
    } catch (err: any) {
      return reply.status(400).send({ error: err.message || 'ADDON_SUBSCRIBE_FAILED' });
    }
  });

  // ── POST /addons/:code/cancel — cancel an add-on ──
  // denyImpersonation: billing cancellation is on the P2 impersonation denylist.
  app.post('/addons/:code/cancel', { preHandler: [authenticate, denyImpersonation, requireRole('owner')] }, async (request, reply) => {
    const organizationId = getOrganizationId(request);
    const { code } = z.object({ code: z.enum(['remove_ads_addon']) }).parse(request.params);
    try {
      const result = await cancelAddon(prisma, organizationId, code as AddonCode);
      return { success: true, subscription: result };
    } catch (err: any) {
      return reply.status(400).send({ error: err.message || 'ADDON_CANCEL_FAILED' });
    }
  });

  // ── POST /subscribe — subscribe to a plan (or change plans) ──
  // denyImpersonation: plan checkout/change is on the P2 impersonation denylist.
  app.post('/subscribe', { preHandler: [authenticate, denyImpersonation, requireRole('owner')] }, async (request, reply) => {
    const organizationId = getOrganizationId(request);
    const _authUser = (request as any).authUser;

    let body;
    try {
      body = SubscribeSchema.parse(request.body);
    } catch (err: any) {
      return reply.status(400).send({ error: 'VALIDATION_ERROR', message: err.errors?.[0]?.message || 'Invalid request' });
    }

    // Get user email for Flutterwave customer
    const user = await prisma.user.findUnique({ where: { id: _authUser.userId } });
    if (!user) return reply.status(404).send({ error: 'USER_NOT_FOUND' });

    // Get org for currency
    const org = await prisma.organization.findUnique({ where: { id: organizationId } });
    if (!org) return reply.status(404).send({ error: 'ORG_NOT_FOUND' });

    const plan = getPlan(body.planCode as PlanCode);
    if (!plan) return reply.status(400).send({ error: 'INVALID_PLAN' });
    if (!plan.isSelfServe) return reply.status(400).send({ error: 'PLAN_NOT_SELF_SERVE' });

    const redirectUrl = body.redirectUrl || `${process.env.WEB_BASE_URL || 'http://localhost:30000'}/billing/callback`;

    const redirectError = validateRedirectUrl(body.redirectUrl);
    if (redirectError) {
      return reply.status(400).send({ error: 'INVALID_REDIRECT_URL', message: redirectError });
    }

    try {
      const result = await subscribeToPlan(prisma, {
        organizationId,
        planCode: body.planCode as PlanCode,
        billingCycle: body.billingCycle,
        customerEmail: user.email || '',
        customerName: user.name || undefined,
        customerPhone: user.phone || undefined,
        momoOperator: body.momoOperator,
        redirectUrl,
      });

      return reply.status(200).send({
        subscription: result.subscription,
        invoice: result.invoice,
        checkout: result.checkout
          ? {
              success: result.checkout.success,
              paymentLink: result.checkout.paymentLink,
              txRef: result.checkout.txRef,
              message: result.checkout.message,
            }
          : null,
      });
    } catch (err: any) {
      return reply.status(400).send({ error: err.message || 'SUBSCRIPTION_FAILED' });
    }
  });

  // ── POST /pass/purchase — buy a 7-day tier pass (free_cycle orgs only) ──
  // denyImpersonation + owner role: same billing-write policy as /subscribe.
  app.post('/pass/purchase', { preHandler: [authenticate, denyImpersonation, requireRole('owner')] }, async (request, reply) => {
    const organizationId = getOrganizationId(request);
    const _authUser = (request as any).authUser;

    let body;
    try {
      body = PassPurchaseSchema.parse(request.body);
    } catch (err: any) {
      return reply.status(400).send({ error: 'VALIDATION_ERROR', message: err.errors?.[0]?.message || 'Invalid request' });
    }

    const user = await prisma.user.findUnique({ where: { id: _authUser.userId } });
    if (!user) return reply.status(404).send({ error: 'USER_NOT_FOUND' });

    const redirectUrl = body.redirectUrl || `${process.env.WEB_BASE_URL || 'http://localhost:30000'}/billing/callback`;
    const redirectError = validateRedirectUrl(body.redirectUrl);
    if (redirectError) {
      return reply.status(400).send({ error: 'INVALID_REDIRECT_URL', message: redirectError });
    }

    try {
      const result = await purchaseTierPass(prisma, {
        organizationId,
        planCode: body.planCode,
        customerEmail: user.email || '',
        customerName: user.name || undefined,
        customerPhone: user.phone || undefined,
        momoOperator: body.momoOperator,
        redirectUrl,
      });
      return reply.status(200).send({
        invoice: result.invoice,
        checkout: result.checkout
          ? {
              success: result.checkout.success,
              paymentLink: result.checkout.paymentLink,
              txRef: result.checkout.txRef,
              message: result.checkout.message,
            }
          : null,
      });
    } catch (err: any) {
      return reply.status(400).send({ error: err.message || 'PASS_PURCHASE_FAILED' });
    }
  });

  // ── GET /pass/status — active tier pass + days remaining ──
  app.get('/pass/status', { preHandler: [authenticate] }, async (request) => {
    const organizationId = getOrganizationId(request);
    const pass = await getActiveEntitlement(prisma, organizationId, ENTITLEMENT_KIND_TIER_PASS);
    return {
      activePass: pass
        ? {
            planCode: pass.planCode,
            expiresAt: pass.expiresAt.toISOString(),
            daysRemaining: Math.max(0, Math.ceil((pass.expiresAt.getTime() - Date.now()) / 86400000)),
          }
        : null,
    };
  });

  // ── POST /cancel — cancel subscription (downgrade to basic @ K0) ──
  // denyImpersonation: cancellation is on the P2 impersonation denylist.
  // P4: lands on 'basic' with priceOverride=0 — same "free forever"
  // semantics the old 'free' tier had.
  app.post('/cancel', { preHandler: [authenticate, denyImpersonation, requireRole('owner')] }, async (request, reply) => {
    const organizationId = getOrganizationId(request);
    try {
      const result = await cancelSubscription(prisma, organizationId);
      return { success: true, subscription: result, message: 'Subscription cancelled. You have been moved to the Basic plan (no charge).' };
    } catch (err: any) {
      return reply.status(400).send({ error: err.message || 'CANCEL_FAILED' });
    }
  });

  // ── GET /invoices — list invoices for the organization ──
  app.get('/invoices', { preHandler: [authenticate, requireRole('owner', 'manager')] }, async (request) => {
    const organizationId = getOrganizationId(request);
    const invoices = await prisma.invoice.findMany({
      where: { organizationId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        invoiceNumber: true,
        planCode: true,
        billingCycle: true,
        amountDue: true,
        amountPaid: true,
        currency: true,
        status: true,
        periodStart: true,
        periodEnd: true,
        dueDate: true,
        paidAt: true,
        paymentLink: true,
        createdAt: true,
      },
    });
    return invoices;
  });

  // ── GET /invoices/:id — get a single invoice with payment events ──
  app.get('/invoices/:id', { preHandler: [authenticate, requireRole('owner', 'manager')] }, async (request, reply) => {
    const organizationId = getOrganizationId(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);

    const invoice = await prisma.invoice.findFirst({
      where: { id, organizationId },
      include: {
        paymentEvents: {
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!invoice) return reply.status(404).send({ error: 'NOT_FOUND' });
    return invoice;
  });

  // ── POST /verify-payment — verify a payment after redirect ──
  // denyImpersonation: completes a checkout — P2 impersonation denylist.
  app.post('/verify-payment', { preHandler: [authenticate, denyImpersonation, requireRole('owner')] }, async (request, reply) => {
    const organizationId = getOrganizationId(request);
    const body = VerifyPaymentSchema.parse(request.body);
    const result = await verifyPaymentRedirect(prisma, { ...body, organizationId });
    return reply.status(result.success ? 200 : 400).send(result);
  });

  // ── POST /webhook — Flutterwave webhook (public, verified by signature) ──
  // This endpoint is NOT behind authenticate — it's verified by the
  // Flutterwave webhook hash header instead.
  app.post('/webhook', async (request, reply) => {
    const signature = request.headers['verif-hash'] as string;

    if (!verifyWebhookSignature(signature)) {
      return reply.status(401).send({ error: 'INVALID_SIGNATURE' });
    }

    const body = request.body as any;
    if (!body || !body.event) {
      return reply.status(400).send({ error: 'INVALID_WEBHOOK' });
    }

    // Process charge completions and refund/chargeback events (the latter
    // revoke tier-pass entitlements — see processPaymentEvent).
    if (body.event !== 'charge.completed' && !/refund|chargeback/i.test(body.event)) {
      return reply.status(200).send({ success: true, message: `Ignored event: ${body.event}` });
    }

    // Flutterwave webhook payload structure:
    // { event: "charge.completed", data: { tx_ref, id, amount, currency, status, ... } }
    const data = body.data || {};
    const txRef = data.tx_ref;

    if (!txRef) {
      return reply.status(400).send({ error: 'NO_TX_REF' });
    }

    // Process the payment event (webhook is not org-scoped — it comes from Flutterwave)
    const result = await processPaymentEvent(prisma, {
      txRef,
      txnId: data.id?.toString(),
      rawPayload: body,
      eventType: body.event,
    });

    // Flutterwave expects a 200 response
    return reply.status(200).send({ success: result.success, message: result.message });
  });

  // ── GET /dev/mock-pay — dev-only endpoint to simulate a successful payment ──
  // Only available when FLUTTERWAVE_SECRET_KEY is not set (mock mode)
  // denyImpersonation: simulates a payment — P2 impersonation denylist.
  app.get('/dev/mock-pay', { preHandler: [authenticate, denyImpersonation, requireRole('owner')] }, async (request, reply) => {
    if (!allProvidersMock) {
      return reply.status(404).send({ error: 'NOT_FOUND' });
    }

    const organizationId = getOrganizationId(request);
    const { txRef } = request.query as any;
    if (!txRef) return reply.status(400).send({ error: 'MISSING_TX_REF' });

    // Org-scoped to prevent IDOR — can only mock-pay invoices for your own org
    const result = await processPaymentEvent(prisma, { txRef, organizationId });
    return reply.status(result.success ? 200 : 400).send(result);
  });
}
