import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import crypto from 'crypto';
import { authenticate, requireRole, verifyRestoreToken, denyImpersonation } from '../auth/routes.js';
import { getOrganizationId } from '../../core/tenancy/scope.js';
import { checkUserLimit, effectiveTierCode, getOrgLifecycleInfo, shouldShowAds } from '../../core/billing/feature-gate.js';
import { getEffectivePlanCode, getOrCreateSubscription } from '../../core/billing/billing.service.js';
import { getPlanByCode } from '../../core/billing/plan-store.js';
import { sendInviteEmail } from '../../core/security/email.service.js';
import { exportOrganization, requestDeletion, cancelDeletion } from './lifecycle.service.js';

const OrgUpdateSchema = z.object({
  name: z.string().min(1).max(150).optional(),
  country: z.string().length(2).optional(),
  currency: z.string().length(3).optional(),
  defaultVaccinationScheduleId: z.string().uuid().nullable().optional(),
  ambientTempC: z.number().min(10).max(45).optional(),
  // 'day1' = hatch day counts as Day 1 (default, current display behavior);
  // 'day0' = hatch day counts as Day 0 (raw elapsed-days display).
  hatchDayConvention: z.enum(['day0', 'day1']).optional(),
});

const InviteCreateSchema = z.object({
  email: z.string().email(),
  role: z.enum(['owner', 'manager', 'flock_minder', 'sales_person', 'viewer']),
});

const INVITE_EXPIRY_DAYS = 7;

export async function buildOrganizationModule(app: FastifyInstance) {
  const prisma = (app as any).prisma;

  // GET /api/v1/organizations/me — current organization's settings
  app.get('/me', { preHandler: [authenticate] }, async (request, reply) => {
    const organizationId = getOrganizationId(request);
    const org = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: {
        id: true, name: true, country: true, currency: true, planCode: true,
        isActive: true, createdAt: true,
        defaultVaccinationScheduleId: true,
        ambientTempC: true,
        hatchDayConvention: true,
        _count: { select: { members: true } },
      },
    });
    if (!org) return reply.status(404).send({ error: 'NOT_FOUND' });
    return org;
  });

  // GET /api/v1/organizations/me/access — the org's access state (P4).
  // Drives the trial banner, lock shell, and ad surfaces on web+mobile:
  //   state: 'active' | 'trialing' | 'locked'
  // 'locked' = org suspended by platform staff OR newest plan-tier
  // subscription row is 'suspended' (dunning exhausted, read-only mode).
  app.get('/me/access', { preHandler: [authenticate] }, async (request) => {
    const organizationId = getOrganizationId(request);
    const [sub, planCode, ads, lifecycle] = await Promise.all([
      getOrCreateSubscription(prisma, organizationId),
      getEffectivePlanCode(prisma, organizationId),
      shouldShowAds(prisma, organizationId),
      getOrgLifecycleInfo(prisma, organizationId),
    ]);
    const plan = await getPlanByCode(prisma, planCode);
    const trialEndsAt = sub.trialEndsAt?.toISOString() ?? null;
    const daysLeftInTrial =
      sub.status === 'trialing' && sub.trialEndsAt
        ? Math.max(0, Math.ceil((sub.trialEndsAt.getTime() - Date.now()) / 86_400_000))
        : null;
    return {
      ...lifecycle,
      planCode,
      planName: plan?.name ?? planCode,
      trialEndsAt,
      daysLeftInTrial,
      showAds: ads,
    };
  });

  // POST /api/v1/organizations/free-cycle-pick — switch which collected
  // flock the free_cycle pick-gate treats as fully writable
  // (docs/designs/free-cycle-monetization.md). Re-pick is allowed only
  // until the first NON-minimal flock-child record (anything outside
  // mortality/feed/water records — growth, vaccination, financial,
  // medication, environmental, tasks, sales, procurement, chick
  // additions) is written against the CURRENT pick; each re-pick
  // increments freeCyclePickCount for analytics/support.
  app.post('/free-cycle-pick', { preHandler: [authenticate, requireRole('owner', 'manager')] }, async (request, reply) => {
    const organizationId = getOrganizationId(request);
    const { flockId } = z.object({ flockId: z.string().uuid() }).parse(request.body);

    // Pass/override-aware: an active tier pass lifts the org off
    // free_cycle — there is no pick to change.
    const tier = await effectiveTierCode(prisma, organizationId);
    if (tier !== 'free_cycle') {
      return reply.status(400).send({
        error: 'NOT_FREE_CYCLE',
        message: 'Flock selection only applies while your organization is on the Free Cycle.',
      });
    }

    const org = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { freeCycleFlockId: true, freeCyclePickCount: true },
    });
    if (!org?.freeCycleFlockId) {
      return reply.status(409).send({ error: 'NO_PICK', message: 'No flock is currently selected.' });
    }
    if (org.freeCycleFlockId === flockId) {
      return { freeCycleFlockId: flockId, freeCyclePickCount: org.freeCyclePickCount, unchanged: true };
    }

    // The pick locks once the current pick has real (non-welfare) data.
    const nonMinimalChecks = await Promise.all([
      prisma.flockChickAddition.findFirst({ where: { flockId: org.freeCycleFlockId }, select: { id: true } }),
      prisma.growthRecord.findFirst({ where: { flockId: org.freeCycleFlockId }, select: { id: true } }),
      prisma.feedPurchase.findFirst({ where: { flockId: org.freeCycleFlockId }, select: { id: true } }),
      prisma.feedBag.findFirst({ where: { flockId: org.freeCycleFlockId }, select: { id: true } }),
      prisma.vaccinationEvent.findFirst({ where: { flockId: org.freeCycleFlockId }, select: { id: true } }),
      // System-generated financial rows (chick purchase at flock
      // create, sale auto-entries) aren't user activity.
      prisma.financialRecord.findFirst({ where: { flockId: org.freeCycleFlockId, isSystemGenerated: false }, select: { id: true } }),
      prisma.medicationRecord.findFirst({ where: { flockId: org.freeCycleFlockId }, select: { id: true } }),
      prisma.environmentalRecord.findFirst({ where: { flockId: org.freeCycleFlockId }, select: { id: true } }),
      prisma.flockTask.findFirst({ where: { flockId: org.freeCycleFlockId }, select: { id: true } }),
      prisma.saleRecord.findFirst({ where: { flockId: org.freeCycleFlockId }, select: { id: true } }),
    ]);
    if (nonMinimalChecks.some(Boolean)) {
      return reply.status(409).send({
        error: 'PICK_LOCKED',
        message: 'Your selected flock already has records, so the selection can no longer be changed. Record data on another flock only after upgrading.',
      });
    }

    // Target must be a live flock in this org. Pending flocks are
    // pickable too — the design lets a free_cycle org stage a pending
    // flock and pick it (it stays read-only until collected).
    const target = await prisma.broilerFlock.findFirst({
      where: { id: flockId, organizationId },
      select: { id: true, status: true },
    });
    if (!target) return reply.status(404).send({ error: 'NOT_FOUND' });
    if (target.status !== 'active') {
      return reply.status(400).send({
        error: 'FLOCK_NOT_PICKABLE',
        message: 'Only an active flock can be selected for the Free Cycle.',
      });
    }

    const pickCount = org.freeCyclePickCount + 1;
    await prisma.$transaction(async (tx: any) => {
      await tx.organization.update({
        where: { id: organizationId },
        data: { freeCycleFlockId: flockId, freeCyclePickCount: pickCount },
      });
      await tx.orgLifecycleEvent.create({
        data: {
          organizationId,
          event: 'free_cycle_pick',
          metadata: { from: org.freeCycleFlockId, to: flockId, pickCount },
        },
      });
    });

    return { freeCycleFlockId: flockId, freeCyclePickCount: pickCount };
  });

  // PATCH /api/v1/organizations/me — update org settings (owner only)
  app.patch('/me', { preHandler: [authenticate, requireRole('owner')] }, async (request) => {
    const organizationId = getOrganizationId(request);
    const data = OrgUpdateSchema.parse(request.body);
    const updateData: any = { ...data };
    if (updateData.country) updateData.country = updateData.country.toUpperCase();
    if (updateData.currency) updateData.currency = updateData.currency.toUpperCase();
    if (data.defaultVaccinationScheduleId) {
      const schedule = await prisma.vaccinationSchedule.findUnique({ where: { id: data.defaultVaccinationScheduleId } });
      if (!schedule) return { error: 'VACCINATION_SCHEDULE_NOT_FOUND' };
    }
    return prisma.organization.update({ where: { id: organizationId }, data: updateData });
  });

  // GET /api/v1/organizations/members — list members of current org
  app.get('/members', { preHandler: [authenticate, requireRole('owner', 'manager')] }, async (request) => {
    const organizationId = getOrganizationId(request);
    const members = await prisma.organizationMember.findMany({
      where: { organizationId },
      include: { user: { select: { id: true, email: true, name: true, isActive: true } } },
      orderBy: { joinedAt: 'asc' },
    });
    return members.map((m: any) => ({
      membershipId: m.id,
      role: m.role,
      joinedAt: m.joinedAt,
      user: m.user,
    }));
  });

  // DELETE /api/v1/organizations/members/:id — remove a member (owner only)
  app.delete('/members/:id', { preHandler: [authenticate, denyImpersonation, requireRole('owner')] }, async (request, reply) => {
    const organizationId = getOrganizationId(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const _authUser = (request as any).authUser;

    const membership = await prisma.organizationMember.findFirst({ where: { id, organizationId } });
    if (!membership) return reply.status(404).send({ error: 'NOT_FOUND' });
    if (membership.userId === _authUser.userId) {
      return reply.status(400).send({ error: 'CANNOT_REMOVE_SELF' });
    }
    await prisma.organizationMember.delete({ where: { id } });
    return { removed: true };
  });

  // POST /api/v1/organizations/invites — invite a user to the current org (owner/manager)
  app.post('/invites', { preHandler: [authenticate, requireRole('owner', 'manager'), checkUserLimit] }, async (request) => {
    const organizationId = getOrganizationId(request);
    const _authUser = (request as any).authUser;
    const data = InviteCreateSchema.parse(request.body);

    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + INVITE_EXPIRY_DAYS * 24 * 60 * 60 * 1000);

    const invite = await prisma.invite.create({
      data: {
        organizationId,
        email: data.email,
        role: data.role,
        token,
        invitedBy: _authUser.userId,
        expiresAt,
      },
    });

    const webBaseUrl = process.env.WEB_BASE_URL || '';
    const inviteUrl = `${webBaseUrl}/accept-invite?token=${token}`;

    // Send invite email via nodemailer (falls back to console log if EMAIL_DISABLED)
    const org = await prisma.organization.findUnique({ where: { id: organizationId } });
    const inviter = await prisma.user.findUnique({ where: { id: _authUser.userId } });
    const emailResult = await sendInviteEmail(
      data.email,
      inviteUrl,
      org?.name || 'your organization',
      inviter?.name || 'A team member',
      { organizationId, userId: _authUser.userId },
    );

    return {
      id: invite.id,
      email: invite.email,
      role: invite.role,
      expiresAt: invite.expiresAt,
      inviteUrl,
      emailSent: emailResult.success,
      emailMessage: emailResult.message,
    };
  });

  // GET /api/v1/organizations/invites — list pending invites (owner/manager)
  app.get('/invites', { preHandler: [authenticate, requireRole('owner', 'manager')] }, async (request) => {
    const organizationId = getOrganizationId(request);
    return prisma.invite.findMany({
      where: { organizationId, acceptedAt: null },
      select: { id: true, email: true, role: true, expiresAt: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
  });

  // DELETE /api/v1/organizations/invites/:id — revoke a pending invite
  app.delete('/invites/:id', { preHandler: [authenticate, requireRole('owner', 'manager')] }, async (request, reply) => {
    const organizationId = getOrganizationId(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const invite = await prisma.invite.findFirst({ where: { id, organizationId } });
    if (!invite) return reply.status(404).send({ error: 'NOT_FOUND' });
    await prisma.invite.delete({ where: { id } });
    return { revoked: true };
  });

  // GET /api/v1/organizations/export — full tenant data export (owner only).
  // gzip'd JSON of every org-scoped table; satisfies DPA data portability.
  app.get('/export', { preHandler: [authenticate, requireRole('owner')] }, async (request, reply) => {
    const organizationId = getOrganizationId(request);
    const { buffer, filename } = await exportOrganization(prisma, organizationId);
    reply.header('Content-Type', 'application/gzip');
    reply.header('Content-Disposition', `attachment; filename="${filename}"`);
    return reply.send(buffer);
  });

  // POST /api/v1/organizations/delete — soft-delete the org (owner only).
  // Requires the exact org name as confirmation. Data is purged by cron
  // after 30 days; the org is deactivated immediately.
  app.post('/delete', { preHandler: [authenticate, denyImpersonation, requireRole('owner')] }, async (request, reply) => {
    const organizationId = getOrganizationId(request);
    const { confirmName } = z.object({ confirmName: z.string() }).parse(request.body);
    const org = await prisma.organization.findUnique({ where: { id: organizationId } });
    if (!org) return reply.status(404).send({ error: 'NOT_FOUND' });
    if (org.name !== confirmName) {
      return reply.status(400).send({ error: 'CONFIRMATION_MISMATCH' });
    }
    const updated = await requestDeletion(prisma, organizationId);
    return { deleted: true, purgeAfter: updated.purgeAfter };
  });

  // POST /api/v1/organizations/restore — cancel a pending deletion.
  // Unauthenticated: the user can't log in while the org is deleted, so the
  // login response hands owners a 15-minute restore token instead.
  app.post('/restore', async (request, reply) => {
    const { restoreToken } = z.object({ restoreToken: z.string() }).parse(request.body);
    let claims: { userId: string; organizationId: string };
    try {
      claims = verifyRestoreToken(restoreToken);
    } catch {
      return reply.status(401).send({ error: 'INVALID_RESTORE_TOKEN' });
    }
    const membership = await prisma.organizationMember.findFirst({
      where: { userId: claims.userId, organizationId: claims.organizationId, role: 'owner' },
      include: { organization: { select: { deletedAt: true, purgeAfter: true } } },
    });
    if (!membership) return reply.status(403).send({ error: 'FORBIDDEN' });
    if (!membership.organization.deletedAt) return { restored: true, alreadyActive: true };
    if (membership.organization.purgeAfter && membership.organization.purgeAfter < new Date()) {
      return reply.status(410).send({ error: 'PURGE_WINDOW_PASSED' });
    }
    await cancelDeletion(prisma, claims.organizationId);
    return { restored: true };
  });
}
