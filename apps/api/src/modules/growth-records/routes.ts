import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, requireRole } from '../auth/routes.js';
import { getOrganizationId } from '../../core/tenancy/scope.js';
import { bulkRateLimit } from '../../core/security/rate-limiter.js';
import { checkFlockWritable, assertFlockWritable, evaluateFlockWrite } from '../broiler-flocks/check-flock-locked.js';
import { clientSuppliedIdSchema } from '../../core/idempotency.js';

const GrowthRecordCreateSchema = z.object({
  id: clientSuppliedIdSchema,
  flockId: z.string().uuid(),
  recordDate: z.string().datetime().or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)),
  sampleSize: z.number().int().min(1),
  avgWeight: z.number().positive(),
  notes: z.string().optional(),
});

export async function buildGrowthRecordModule(app: FastifyInstance) {
  const prisma = (app as any).prisma;
  const flockLock = checkFlockWritable(prisma);

  app.get('/', { preHandler: [authenticate] }, async (request) => {
    const { flockId } = z.object({
      flockId: z.string().uuid().optional(),
    }).parse(request.query);
    const _authUser = (request as any).authUser;
    const organizationId = getOrganizationId(request);

    if (flockId) {
      // Verify flock ownership
      const flock = await prisma.broilerFlock.findFirst({
        where: { id: flockId, organizationId },
      });
      if (!flock) return { error: 'NOT_FOUND' };

      return prisma.growthRecord.findMany({
        where: { flockId },
        orderBy: { recordDate: 'asc' },
      });
    }

    // No flockId provided — return all growth records for the user's flocks
    return prisma.growthRecord.findMany({
      where: { flock: { organizationId } },
      orderBy: { recordDate: 'asc' },
    });
  });

  app.get('/analysis', { preHandler: [authenticate] }, async (request) => {
    const { flockId } = z.object({
      flockId: z.string().uuid(),
    }).parse(request.query);
    const _authUser = (request as any).authUser;
    const organizationId = getOrganizationId(request);

    const flock = await prisma.broilerFlock.findFirst({
      where: { id: flockId, organizationId },
      include: { breed: true },
    });
    if (!flock) return { error: 'NOT_FOUND' };

    const records = await prisma.growthRecord.findMany({
      where: { flockId },
      orderBy: { recordDate: 'asc' },
    });

    const today = new Date();
    const ageDays = flock.startDate
      ? Math.floor((today.getTime() - new Date(flock.startDate).getTime()) / (1000 * 60 * 60 * 24))
      : null;

    // Get performance targets for comparison
    const targets = await prisma.performanceTarget.findMany({
      where: { breedId: flock.breedId },
      orderBy: { ageDays: 'asc' },
    });

    // Calculate FCR if feed data exists
    const totalFeed = await prisma.feedRecord.aggregate({
      where: { flockId },
      _sum: { quantityKg: true },
    });

    const latestRecord = records[records.length - 1];
    let fcr = null;
    let fcrEstimated = false;
    if (totalFeed._sum.quantityKg && flock.currentCount > 0) {
      const totalFeedKg = Number(totalFeed._sum.quantityKg);
      let avgWeightG = latestRecord ? Number(latestRecord.avgWeight) : null;
      if (avgWeightG == null && ageDays != null) {
        // No weigh-in yet — estimate biomass from the breed target weight
        // at the flock's current age so FCR still shows something useful.
        const eligible = targets.filter((t: any) => t.ageDays <= ageDays);
        const t = eligible[eligible.length - 1];
        if (t?.targetWeight != null) {
          avgWeightG = Number(t.targetWeight);
          fcrEstimated = true;
        }
      }
      if (avgWeightG != null) {
        const totalWeightGain = (avgWeightG * flock.currentCount) / 1000;
        if (totalWeightGain > 0) {
          fcr = totalFeedKg / totalWeightGain;
        }
      }
    }

    const hasFeed = (totalFeed._sum.quantityKg ?? 0) > 0;
    const fcrHint = fcr != null
      ? null
      : !hasFeed
        ? 'no_feed'
        : !latestRecord
          ? 'no_weight'
          : 'unavailable';

    return {
      records,
      ageDays,
      targets,
      fcr,
      fcrEstimated,
      fcrHint,
      currentCount: flock.currentCount,
    };
  });

  app.post('/', { preHandler: [authenticate, requireRole('owner', 'manager'), flockLock] }, async (request) => {
    const { flockId, ...data } = GrowthRecordCreateSchema.parse(request.body);
    const _authUser = (request as any).authUser;
    const organizationId = getOrganizationId(request);

    const flock = await prisma.broilerFlock.findFirst({
      where: { id: flockId, organizationId },
    });
    if (!flock) return { error: 'NOT_FOUND' };

    // Idempotent create: a replayed offline-sync create carries the same
    // client-supplied id — return the existing row instead of duplicating.
    if (data.id) {
      const existing = await prisma.growthRecord.findFirst({
        where: { id: data.id, flock: { organizationId } },
      });
      if (existing) return existing;
    }

    return prisma.growthRecord.create({
      data: {
        ...data,
        recordDate: new Date(data.recordDate),
        flockId,
      },
    });
  });



  app.patch('/:id', { preHandler: [authenticate, requireRole('owner', 'manager')] }, async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const data = GrowthRecordCreateSchema.partial().omit({ flockId: true, id: true }).parse(request.body);
    const _authUser = (request as any).authUser;
    const organizationId = getOrganizationId(request);

    const record = await prisma.growthRecord.findFirst({
      where: { id },
      include: { flock: true },
    });
    if (!record || record.flock.organizationId !== organizationId) {
      return reply.status(404).send({ error: 'NOT_FOUND' });
    }

    if (await assertFlockWritable(prisma, request, reply, record.flockId)) return;

    return prisma.growthRecord.update({
      where: { id },
      data: {
        ...data,
        recordDate: data.recordDate ? new Date(data.recordDate) : undefined,
      },
    });
  });

  app.delete('/:id', { preHandler: [authenticate, requireRole('owner')] }, async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const _authUser = (request as any).authUser;
    const organizationId = getOrganizationId(request);

    const record = await prisma.growthRecord.findFirst({
      where: { id },
      include: { flock: true },
    });
    if (!record || record.flock.organizationId !== organizationId) {
      return reply.status(404).send({ error: 'NOT_FOUND' });
    }

    if (await assertFlockWritable(prisma, request, reply, record.flockId)) return;

    await prisma.growthRecord.delete({ where: { id } });
    return { deleted: true };
  });

  // POST /bulk — bulk create or bulk delete growth records
  app.post('/bulk', { preHandler: [authenticate, requireRole('owner', 'manager'), bulkRateLimit] }, async (request, reply) => {
    const body = z.object({
      action: z.enum(['create', 'delete']),
      records: z.array(GrowthRecordCreateSchema).max(500).optional(),
      ids: z.array(z.string().uuid()).min(1).max(500).optional(),
    }).parse(request.body);
    const _authUser = (request as any).authUser;
    const organizationId = getOrganizationId(request);

    if (body.action === 'create') {
      if (!body.records?.length) return reply.status(400).send({ error: 'RECORDS_REQUIRED' });

      // Collect unique flockIds and verify ownership in one query
      const flockIds = [...new Set(body.records.map((r) => r.flockId))];
      const flocks = await prisma.broilerFlock.findMany({
        where: { id: { in: flockIds }, organizationId },
        select: { id: true, status: true },
      });
      const validFlockIds = new Set(flocks.map((f: any) => f.id));

      // Flock write gate — evaluate each unique target flock; first denial wins.
      for (const flockId of flockIds) {
        const decision = await evaluateFlockWrite(prisma, request, flockId);
        if (!decision.allow) {
          return reply.status(decision.status).send({ error: decision.error, message: decision.message });
        }
      }

      const created = await prisma.$transaction(
        body.records
          .filter((r) => validFlockIds.has(r.flockId))
          .map((r) =>
            prisma.growthRecord.create({
              data: {
                flockId: r.flockId,
                recordDate: new Date(r.recordDate),
                sampleSize: r.sampleSize,
                avgWeight: r.avgWeight,
                notes: r.notes,
              },
            })
          )
      );
      return { action: 'create', affected: created.length, skipped: body.records.length - created.length, records: created };
    }

    if (body.action === 'delete') {
      if (!body.ids?.length) return reply.status(400).send({ error: 'IDS_REQUIRED' });

      // owner-only for delete
      if (_authUser.role !== 'owner') {
        return reply.status(403).send({ error: 'FORBIDDEN' });
      }

      const records = await prisma.growthRecord.findMany({
        where: { id: { in: body.ids } },
        include: { flock: { select: { organizationId: true } } },
      });

      // Flock write gate — bulk delete evaluates as DELETE per unique
      // org-owned flock; first denial wins.
      const delFlockIds = [
        ...new Set<string>(
          records
            .filter((r: any) => r.flock.organizationId === organizationId)
            .map((r: any) => r.flockId),
        ),
      ];
      for (const flockId of delFlockIds) {
        const decision = await evaluateFlockWrite(prisma, request, flockId, 'DELETE');
        if (!decision.allow) {
          return reply.status(decision.status).send({ error: decision.error, message: decision.message });
        }
      }

      const validIds = records
        .filter((r: any) => r.flock.organizationId === organizationId)
        .map((r: any) => r.id);

      const result = await prisma.growthRecord.deleteMany({
        where: { id: { in: validIds } },
      });
      return { action: 'delete', affected: result.count, skipped: body.ids.length - result.count };
    }

    return reply.status(400).send({ error: 'INVALID_ACTION' });
  });
}
