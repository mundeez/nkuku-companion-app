import { getOrganizationId } from '../../core/tenancy/scope.js';
import { effectiveTierCode } from '../../core/billing/feature-gate.js';
import { PLAN_CODES } from '../../core/billing/plans.js';

/**
 * Flock write gate (free-cycle monetization,
 * docs/designs/free-cycle-monetization.md).
 *
 * `checkFlockWritable` is the preHandler form — it resolves the target
 * flock from body.flockId / params.id / body.id (in that order) and
 * delegates to `evaluateFlockWrite`. `assertFlockWritable` is the inline
 * form for routes whose params.id is a RECORD id (growth/feed/water/…
 * PATCH+DELETE) — call it after loading the record's flockId.
 *
 * Decision order (first match wins):
 *   1. billing-suspended org      → welfare writes (mortality/feed/water
 *      records, POST+PATCH) on flocks with status='active' only; all
 *      else 402. This is the minimal-write channel that survives the
 *      paywall — the authenticate() allowlist already lets those
 *      prefixes through, this enforces the flock-status half.
 *   2. pending flock (chicksCollected=false):
 *      a. org pre-activation (firstFlockActivatedAt IS NULL) → pending
 *         permission set: chick-additions any method, feed-records
 *         POST, feed-purchases POST (20/org cap), collect/uncollect.
 *      b. post-activation → read-only (flock status→cancelled is handled
 *         in broiler-flocks routes, not here).
 *   3. free_cycle org + collected flock → pick gate: only
 *      Organization.freeCycleFlockId is fully writable; non-picked
 *      flocks get welfare minimal-write only. After the subscription's
 *      currentPeriodEnd (=transition+10wk) the whole org drops to
 *      minimal-write-only until the cron suspends it (+4wk).
 *   4. legacy completed-flock lock — non-owner 403 (owner bypass kept
 *      for THIS rule only; every rule above has no role bypass).
 *
 * Impersonation tokens bypass everything (staff repair), matching the
 * authenticate() lock exemptions.
 */

export const PENDING_FLOCK_MESSAGE =
  'This flock needs to be changed from pending to collected before it can be accessed.';
const PICKED_FLOCK_MESSAGE =
  'This flock is not selected for your Free Cycle. Select it under Free Cycle or upgrade to unlock all flocks.';
export const MINIMAL_WRITE_MESSAGE =
  'Your Free Cycle write window has ended. Only mortality, feed, and water records can be updated — upgrade to restore full access.';
const LOCKED_MESSAGE =
  'Your subscription is suspended. Only mortality, feed, and water records on active flocks remain writable.';
const PENDING_PURCHASE_MESSAGE =
  'Pending flocks are limited to 20 feed purchase records. Collect a flock to unlock purchasing.';

const PENDING_PURCHASE_LIMIT = 20;

// Welfare record surfaces — the ONLY flock-child writes allowed in
// minimal-write / non-picked / suspended modes. Records only: feed
// purchases and feed-bag operations are procurement and stay locked.
const WELFARE_PREFIXES = [
  '/api/v1/mortality-events',
  '/api/v1/feed-records',
  '/api/v1/water-records',
];

function requestPath(request: any): string {
  return String(request.url || '').split('?')[0];
}

function isWelfarePath(path: string): boolean {
  return WELFARE_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`));
}

/**
 * Pending-flock permission set (pre-activation orgs only). Returns
 * 'allow', 'feed-purchase' (allow subject to the 20/org cap), or 'deny'.
 */
function pendingAllowance(path: string, method: string): 'allow' | 'feed-purchase' | 'deny' {
  // Chick additions (full CRUD) and the collect/uncollect transitions
  // live under /broiler-flocks/:id/…
  if (/^\/api\/v1\/broiler-flocks\/[^/]+\/chick-additions(\/|$)/.test(path)) return 'allow';
  if (/^\/api\/v1\/broiler-flocks\/[^/]+\/(collect|uncollect)$/.test(path)) return 'allow';
  // Feed consumption records — create only (bulk create counts as create)
  if (path === '/api/v1/feed-records' || path === '/api/v1/feed-records/bulk') {
    return method === 'POST' ? 'allow' : 'deny';
  }
  // Feed purchases — create only, capped at 20 records per org while pending
  if (path === '/api/v1/feed-purchases') {
    return method === 'POST' ? 'feed-purchase' : 'deny';
  }
  return 'deny';
}

type Decision =
  | { allow: true }
  | { allow: false; status: number; error: string; message: string };

const ALLOW: Decision = { allow: true };
function deny(status: number, error: string, message: string): Decision {
  return { allow: false, status, error, message };
}

export interface OrgWriteContext {
  organizationId: string;
  preActivation: boolean;
  billingSuspended: boolean;
  freeCycleActive: boolean;
  minimalWrite: boolean;
  pickedFlockId: string | null;
}

/**
 * Org-level write context, memoized per request (every flock-child
 * mutation in one request shares it). effectiveTierCode resolves the
 * pass-aware tier — an active tier pass or staff override lifts the
 * free_cycle gates exactly like it lifts feature gates.
 */
export async function getWriteContext(prisma: any, request: any): Promise<OrgWriteContext> {
  if (request.__flockWriteCtx) return request.__flockWriteCtx;
  const organizationId = getOrganizationId(request);
  const [org, planSub, tier] = await Promise.all([
    prisma.organization.findUnique({
      where: { id: organizationId },
      select: { firstFlockActivatedAt: true, freeCycleFlockId: true },
    }),
    prisma.subscription.findFirst({
      where: {
        organizationId,
        planCode: { in: PLAN_CODES },
        status: { in: ['trialing', 'active', 'past_due', 'suspended'] },
      },
      orderBy: { createdAt: 'desc' },
      select: { status: true, planCode: true, currentPeriodEnd: true },
    }),
    effectiveTierCode(prisma, organizationId),
  ]);
  const freeCycleActive = tier === 'free_cycle';
  const ctx: OrgWriteContext = {
    organizationId,
    preActivation: org?.firstFlockActivatedAt == null,
    billingSuspended: planSub?.status === 'suspended',
    freeCycleActive,
    minimalWrite:
      freeCycleActive &&
      !!planSub?.currentPeriodEnd &&
      planSub.currentPeriodEnd.getTime() < Date.now(),
    pickedFlockId: org?.freeCycleFlockId ?? null,
  };
  request.__flockWriteCtx = ctx;
  return ctx;
}

/**
 * Core decision. `flockId` must belong to the caller's org — a flock
 * from another org (or a nonexistent id) returns ALLOW so the route
 * handler can produce its normal 404 (no information leak about other
 * tenants' flock states).
 */
export async function evaluateFlockWrite(
  prisma: any,
  request: any,
  flockId: string,
  methodOverride?: string,
): Promise<Decision> {
  const authUser = request.authUser;
  if (!authUser || authUser.impersonation) return ALLOW;
  if (!flockId) return ALLOW;

  const organizationId = getOrganizationId(request);
  const flock = await prisma.broilerFlock.findFirst({
    where: { id: flockId, organizationId },
    select: { id: true, status: true, chicksCollected: true },
  });
  if (!flock) return ALLOW;

  const ctx = await getWriteContext(prisma, request);
  // methodOverride lets bulk endpoints report their semantic action —
  // POST /bulk {action:'delete'} must evaluate as DELETE or welfare-path
  // POST semantics would wrongly allow it.
  const method = String(methodOverride ?? request.method ?? 'GET').toUpperCase();
  const path = requestPath(request);
  const welfareWrite =
    isWelfarePath(path) && (method === 'POST' || method === 'PATCH');

  // 1. Billing-suspended org — welfare writes on live flocks only.
  if (ctx.billingSuspended) {
    if (welfareWrite && flock.status === 'active') return ALLOW;
    return deny(402, 'ORG_LOCKED', LOCKED_MESSAGE);
  }

  // 2. Pending flock.
  if (!flock.chicksCollected) {
    if (ctx.preActivation) {
      const allowance = pendingAllowance(path, method);
      if (allowance === 'allow') return ALLOW;
      if (allowance === 'feed-purchase') {
        const purchases = await prisma.feedPurchase.count({ where: { organizationId } });
        if (purchases >= PENDING_PURCHASE_LIMIT) {
          return deny(402, 'PENDING_PURCHASE_LIMIT', PENDING_PURCHASE_MESSAGE);
        }
        return ALLOW;
      }
    }
    // Post-activation pending flocks are read-only; pre-activation
    // pending flocks outside the allowlist get the same treatment.
    return deny(402, 'PENDING_FLOCK', PENDING_FLOCK_MESSAGE);
  }

  // 3. Free Cycle pick gate + derived minimal-write mode.
  if (ctx.freeCycleActive) {
    const welfareOk = welfareWrite && flock.status === 'active';
    if (ctx.minimalWrite) {
      if (welfareOk) return ALLOW;
      return deny(402, 'MINIMAL_WRITE', MINIMAL_WRITE_MESSAGE);
    }
    if (flock.id !== ctx.pickedFlockId) {
      if (welfareOk) return ALLOW;
      return deny(402, 'FLOCK_NOT_PICKED', PICKED_FLOCK_MESSAGE);
    }
  }

  // 4. Legacy completed-flock lock — owner bypass preserved (only here).
  if (flock.status === 'completed' && authUser.role !== 'owner') {
    return deny(403, 'FLOCK_COMPLETED', 'This flock is completed. Only the owner can modify records.');
  }

  return ALLOW;
}

/**
 * Send the denial reply if the decision blocks; returns true when the
 * request was rejected. Shared by the preHandler and inline asserts.
 */
export async function checkFlockWritableForRequest(
  prisma: any,
  request: any,
  reply: any,
  flockId: string,
): Promise<boolean> {
  const decision = await evaluateFlockWrite(prisma, request, flockId);
  if (decision.allow) return false;
  return reply.status(decision.status).send({
    error: decision.error,
    message: decision.message,
  });
}

/**
 * preHandler for routes where flockId is in the request (body.flockId,
 * params.id, or body.id — in that order). Replaces checkFlockNotLocked.
 */
export function checkFlockWritable(prisma: any) {
  return async (request: any, reply: any) => {
    const authUser = request.authUser;
    if (!authUser) return; // authenticate preHandler handles 401
    if (authUser.impersonation) return; // staff repair bypass

    const flockId = request.body?.flockId
      ?? request.params?.id
      ?? request.body?.id;
    if (!flockId) return; // no flock context — route handler validates

    await checkFlockWritableForRequest(prisma, request, reply, flockId);
  };
}

/**
 * Inline form for record-id routes (PATCH/DELETE /:id where params.id is
 * the record, not the flock). Call after resolving the record's flockId.
 * Returns true if the request was rejected (reply already sent).
 */
export async function assertFlockWritable(
  prisma: any,
  request: any,
  reply: any,
  flockId: string,
): Promise<boolean> {
  return checkFlockWritableForRequest(prisma, request, reply, flockId);
}

/** @deprecated Use assertFlockWritable — kept for call sites not yet migrated. */
export function assertFlockNotCompleted(
  reply: any,
  flockStatus: string,
  userRole: string,
): boolean {
  if (flockStatus !== 'completed') return false;
  if (userRole === 'owner') return false; // Owner bypasses
  reply.status(403).send({
    error: 'FLOCK_COMPLETED',
    message: 'This flock is completed. Only the owner can modify records.',
  });
  return true;
}
