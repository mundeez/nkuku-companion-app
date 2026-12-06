import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, requireRole } from '../auth/routes.js';
import { getOrganizationId } from '../../core/tenancy/scope.js';
import { ListQuerySchema, searchWhere, dateRange, orderBy } from '../../core/list-query.js';
import { bulkRateLimit } from '../../core/security/rate-limiter.js';
import { getLightingTemperatureScheduleForFlock } from '../../core/lighting-temperature-schedule.service.js';
import { checkFlockWritable, assertFlockWritable, evaluateFlockWrite } from '../broiler-flocks/check-flock-locked.js';

function publishNtfy(topic: string, title: string, message: string, priority: 'default' | 'urgent') {
  const baseUrl = process.env.NTFY_BASE_URL || 'http://ntfy';
  const token = process.env.NTFY_AUTH_TOKEN || '';
  fetch(`${baseUrl}/${topic}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/plain',
      'Title': title,
      'Priority': priority,
      'Tags': 'bell',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: message,
  }).catch((err) => {
    // Best-effort notifications: never throw
    console.error('ntfy publish failed:', err);
  });
}

const AlertCreateSchema = z.object({
  flockId: z.string().uuid(),
  alertType: z.enum(['temperature_adjustment', 'vaccination_due', 'feed_transition', 'weight_check', 'mortality_threshold', 'environmental', 'financial', 'medication_due', 'withdrawal_due', 'vaccine_expiry', 'environmental_threshold', 'task_due', 'disease_risk']),
  title: z.string().min(1).max(200),
  message: z.string().min(1),
  severity: z.enum(['info', 'warning', 'critical']).optional(),
  dueDate: z.string().datetime().or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)),
});

export async function buildAlertModule(app: FastifyInstance) {
  const prisma = (app as any).prisma;
  const flockLock = checkFlockWritable(prisma);

  app.get('/', { preHandler: [authenticate] }, async (request) => {
    const _authUser = (request as any).authUser;
    const organizationId = getOrganizationId(request);
    const query = z.object({
      status: z.enum(['open', 'resolved']).optional(),
      severity: z.enum(['info', 'warning', 'critical']).optional(),
    }).extend(ListQuerySchema.shape).parse(request.query);

    const where: any = {
      flock: { organizationId },
    };

    if (query.status === 'open') where.isResolved = false;
    if (query.status === 'resolved') where.isResolved = true;
    if (query.severity) where.severity = query.severity;
    const qOr = searchWhere(query.q, ['title', 'message', 'flock.name']);
    if (qOr) where.OR = qOr;
    dateRange(where, 'dueDate', query.fromDate, query.toDate);

    return prisma.alert.findMany({
      where,
      include: { flock: { select: { name: true } }, disease: { select: { id: true, name: true } } },
      orderBy: orderBy(query.sortBy, query.sortDir, ['dueDate', 'severity', 'createdAt', 'title'], [
        { isResolved: 'asc' },
        { dueDate: 'asc' },
      ]),
      ...(query.limit ? { take: query.limit, skip: query.offset } : {}),
    });
  });

  app.get('/:id', { preHandler: [authenticate] }, async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const _authUser = (request as any).authUser;
    const organizationId = getOrganizationId(request);

    const alert = await prisma.alert.findFirst({
      where: { id, flock: { organizationId } },
      include: { flock: { select: { name: true } }, disease: { select: { id: true, name: true } } },
    });
    if (!alert) return reply.status(404).send({ error: 'NOT_FOUND' });
    return alert;
  });

  app.post('/', { preHandler: [authenticate, requireRole('owner', 'manager'), flockLock] }, async (request) => {
    const data = AlertCreateSchema.parse(request.body);
    const _authUser = (request as any).authUser;
    const organizationId = getOrganizationId(request);

    // Verify flock ownership
    const flock = await prisma.broilerFlock.findFirst({
      where: { id: data.flockId, organizationId },
    });
    if (!flock) return { error: 'NOT_FOUND' };

    return prisma.alert.create({
      data: {
        ...data,
        dueDate: new Date(data.dueDate),
      },
    });
  });

  app.patch('/:id', { preHandler: [authenticate] }, async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const data = z.object({
      isRead: z.boolean().optional(),
      isResolved: z.boolean().optional(),
    }).parse(request.body);
    const _authUser = (request as any).authUser;
    const organizationId = getOrganizationId(request);

    const alert = await prisma.alert.findFirst({
      where: { id, flock: { organizationId } },
    });
    if (!alert) return reply.status(404).send({ error: 'NOT_FOUND' });

    if (await assertFlockWritable(prisma, request, reply, alert.flockId)) return;

    return prisma.alert.update({
      where: { id },
      data,
    });
  });

  // DELETE /:id — delete an alert (owner/manager only)
  app.delete('/:id', { preHandler: [authenticate, requireRole('owner', 'manager')] }, async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const _authUser = (request as any).authUser;
    const organizationId = getOrganizationId(request);

    const alert = await prisma.alert.findFirst({
      where: { id, flock: { organizationId } },
    });
    if (!alert) return reply.status(404).send({ error: 'NOT_FOUND' });

    if (await assertFlockWritable(prisma, request, reply, alert.flockId)) return;

    await prisma.alert.delete({ where: { id } });
    return { deleted: true };
  });

  // POST /api/v1/alerts/bulk — bulk mark read / mark resolved / delete
  app.post('/bulk', { preHandler: [authenticate, bulkRateLimit] }, async (request, reply) => {
    const body = z.object({
      action: z.enum(['mark_read', 'mark_resolved', 'delete']),
      ids: z.array(z.string().uuid()).min(1).max(500),
    }).parse(request.body);
    const _authUser = (request as any).authUser;
    const organizationId = getOrganizationId(request);

    // Fetch all alerts owned by the org
    const alerts = await prisma.alert.findMany({
      where: { id: { in: body.ids }, flock: { organizationId } },
    });
    const validIds = alerts.map((a: any) => a.id);
    const skipped = body.ids.length - validIds.length;

    // Flock write gate — alerts carry a flockId; evaluate each unique target
    // flock and reject the whole bulk action on the first denial.
    for (const flockId of new Set<string>(alerts.map((a: any) => a.flockId))) {
      const decision = await evaluateFlockWrite(prisma, request, flockId);
      if (!decision.allow) {
        return reply.status(decision.status).send({ error: decision.error, message: decision.message });
      }
    }

    if (body.action === 'delete') {
      // owner-only (consistent with all other bulk delete endpoints)
      if (_authUser.role !== 'owner') {
        return reply.status(403).send({ error: 'FORBIDDEN' });
      }
      await prisma.alert.deleteMany({ where: { id: { in: validIds } } });
      return { action: 'delete', affected: validIds.length, skipped };
    }

    if (body.action === 'mark_read') {
      await prisma.alert.updateMany({
        where: { id: { in: validIds } },
        data: { isRead: true },
      });
      return { action: 'mark_read', affected: validIds.length, skipped };
    }

    if (body.action === 'mark_resolved') {
      await prisma.alert.updateMany({
        where: { id: { in: validIds } },
        data: { isResolved: true },
      });
      return { action: 'mark_resolved', affected: validIds.length, skipped };
    }

    return reply.status(400).send({ error: 'INVALID_ACTION' });
  });

  // POST /api/v1/alerts/generate - Generate alerts for active flocks
  app.post('/generate', { preHandler: [authenticate] }, async (request) => {
    const _authUser = (request as any).authUser;
    const organizationId = getOrganizationId(request);
    const today = new Date();
    const todayStr = today.toISOString().split('T')[0];

    const flocks = await prisma.broilerFlock.findMany({
      where: { organizationId, status: 'active' },
      include: { breed: true },
    });

    const generatedAlerts = [];

    for (const flock of flocks) {
      // Wrap each flock in a try/catch so a FK violation on one flock (e.g.
      // deleted mid-request by a concurrent operation) doesn't abort the
      // entire generate pass for all other flocks.
      try {
      if (!flock.startDate) continue; // skip flocks not yet collected
      const startDate = new Date(flock.startDate);
      const ageDays = Math.floor((today.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24));
      const targetAge = flock.targetAge || 42;
      const finisherDay = flock.finisherDay || 29;

      // Temperature adjustment alert (weekly)
      if (ageDays <= 28 && ageDays % 7 === 0) {
        const temp = ageDays <= 7 ? 32 : ageDays <= 14 ? 30 : ageDays <= 21 ? 28 : 26;
        const existingTempAlert = await prisma.alert.findFirst({
          where: { flockId: flock.id, alertType: 'temperature_adjustment', dueDate: today },
        });
        if (!existingTempAlert) {
          generatedAlerts.push(
            await prisma.alert.create({
              data: {
                flockId: flock.id,
                alertType: 'temperature_adjustment',
                title: 'Temperature Adjustment Required',
                message: `Week ${Math.ceil(ageDays / 7)}: Adjust brooder temperature to ${temp}°C`,
                severity: 'warning',
                dueDate: today,
              },
            })
          );
        }
      }

      // Vaccination alerts using Zambia schedule for Ross 308
      const vaccinations = await prisma.vaccinationEvent.findMany({
        where: { flockId: flock.id },
      });
      const scheduleName = flock.breed?.name === 'Ross 308' ? 'Ross 308 Comprehensive Schedule' : 'Standard Broiler Schedule';
      const upcomingVaccines = await prisma.vaccinationScheduleItem.findMany({
        where: {
          schedule: { name: scheduleName },
          ageDays: { gt: ageDays - 2, lte: ageDays + 2 },
        },
      });

      for (const vaccine of upcomingVaccines) {
        const alreadyDone = vaccinations.some((v: any) =>
          v.vaccineName === vaccine.vaccineName &&
          Math.abs(v.ageDays - vaccine.ageDays) <= 2
        );
        if (!alreadyDone) {
          generatedAlerts.push(
            await prisma.alert.create({
              data: {
                flockId: flock.id,
                alertType: 'vaccination_due',
                title: `Vaccination Due: ${vaccine.vaccineName}`,
                message: `Administer ${vaccine.vaccineName} via ${vaccine.adminMethod} at day ${vaccine.ageDays}`,
                severity: 'critical',
                dueDate: new Date(startDate.getTime() + vaccine.ageDays * 24 * 60 * 60 * 1000),
              },
            })
          );
        }
      }

      // Feed transition alerts
      if (flock.feedTransitionDay && ageDays === flock.feedTransitionDay) {
        generatedAlerts.push(
          await prisma.alert.create({
            data: {
              flockId: flock.id,
              alertType: 'feed_transition',
              title: 'Feed Transition: Starter to Grower',
              message: `Transition flock from Starter to Grower feed (Day ${flock.feedTransitionDay})`,
              severity: 'warning',
              dueDate: today,
            },
          })
        );
      }
      if (ageDays === finisherDay && finisherDay <= targetAge) {
        generatedAlerts.push(
          await prisma.alert.create({
            data: {
              flockId: flock.id,
              alertType: 'feed_transition',
              title: 'Feed Transition: Grower to Finisher',
              message: `Transition flock from Grower to Finisher feed (Day ${finisherDay})`,
              severity: 'warning',
              dueDate: today,
            },
          })
        );
      }

      // Medication withdrawal alerts
      const tomorrow = new Date(today.getTime() + 24 * 60 * 60 * 1000);
      const medications = await prisma.medicationRecord.findMany({
        where: {
          flockId: flock.id,
          withdrawalDate: { gte: today, lte: tomorrow },
        },
      });
      for (const med of medications) {
        generatedAlerts.push(
          await prisma.alert.create({
            data: {
              flockId: flock.id,
              alertType: 'withdrawal_due',
              title: `Withdrawal Due: ${med.productName}`,
              message: `Medication ${med.productName} withdrawal period ends today. Do not slaughter before ${med.withdrawalDate?.toISOString().split('T')[0]}.`,
              severity: 'critical',
              dueDate: today,
            },
          })
        );
      }

      // Environmental threshold alerts (schedule-driven)
      const latestEnv = await prisma.environmentalRecord.findFirst({
        where: { flockId: flock.id },
        orderBy: { recordDate: 'desc' },
      });
      if (latestEnv && latestEnv.recordDate.toISOString().split('T')[0] === todayStr) {
        const envSchedule = await getLightingTemperatureScheduleForFlock(prisma, flock, _authUser.userId);
        const envItem = envSchedule?.items?.find((i: any) => i.ageDays === ageDays);

        if (envItem) {
          const temp = latestEnv.temperatureC ? Number(latestEnv.temperatureC) : null;
          const tempMin = envItem.targetTempMinC ? Number(envItem.targetTempMinC) : (envItem.targetTempC ? Number(envItem.targetTempC) - 2 : null);
          const tempMax = envItem.targetTempMaxC ? Number(envItem.targetTempMaxC) : (envItem.targetTempC ? Number(envItem.targetTempC) + 2 : null);
          if (temp !== null && tempMin !== null && tempMax !== null && (temp < tempMin || temp > tempMax)) {
            generatedAlerts.push(
              await prisma.alert.create({
                data: {
                  flockId: flock.id,
                  alertType: 'environmental_threshold',
                  title: 'Temperature Out of Range',
                  message: `Current temperature ${temp}°C is outside target range ${tempMin}–${tempMax}°C for day ${ageDays}.`,
                  severity: 'warning',
                  dueDate: today,
                },
              })
            );
          }

          const humidity = latestEnv.humidityPct ? Number(latestEnv.humidityPct) : null;
          const rhMin = envItem.targetRhMinPct ?? null;
          const rhMax = envItem.targetRhMaxPct ?? null;
          if (humidity !== null && rhMin !== null && rhMax !== null && (humidity < rhMin || humidity > rhMax)) {
            generatedAlerts.push(
              await prisma.alert.create({
                data: {
                  flockId: flock.id,
                  alertType: 'environmental_threshold',
                  title: 'Humidity Out of Range',
                  message: `Current humidity ${humidity}% is outside target range ${rhMin}–${rhMax}%.`,
                  severity: 'warning',
                  dueDate: today,
                },
              })
            );
          }

          const lightHours = latestEnv.lightHours ? Number(latestEnv.lightHours) : null;
          const targetLightHours = envItem.lightHours ? Number(envItem.lightHours) : null;
          if (lightHours !== null && targetLightHours !== null && Math.abs(lightHours - targetLightHours) > 0.5) {
            generatedAlerts.push(
              await prisma.alert.create({
                data: {
                  flockId: flock.id,
                  alertType: 'environmental_threshold',
                  title: 'Light Hours Out of Range',
                  message: `Recorded light hours ${lightHours}h differs from target ${targetLightHours}h for day ${ageDays}.`,
                  severity: 'info',
                  dueDate: today,
                },
              })
            );
          }
        }
      }

      // Daily pending tasks
      const pendingTasks = await prisma.flockTask.findMany({
        where: {
          flockId: flock.id,
          taskDate: { lte: today },
          isCompleted: false,
          isSkipped: false,
        },
      });
      for (const task of pendingTasks) {
        generatedAlerts.push(
          await prisma.alert.create({
            data: {
              flockId: flock.id,
              alertType: 'task_due',
              title: `Task Due: ${task.title}`,
              message: task.description || task.title,
              severity: 'info',
              dueDate: today,
            },
          })
        );
      }

      // Disease-risk alerts (Phase F): mortality events linked to a disease
      // in the last 7 days raise a warning, with a 14-day cooldown per
      // (flock, disease) measured on createdAt regardless of resolution.
      // The partial unique index alerts_disease_risk_unique_idx backstops
      // unresolved duplicates (P2002 → skip).
      const recentDiseaseMortality = await prisma.mortalityEvent.findMany({
        where: {
          flockId: flock.id,
          diseaseId: { not: null },
          eventDate: { gte: new Date(today.getTime() - 7 * 24 * 60 * 60 * 1000) },
        },
        select: { diseaseId: true },
        distinct: ['diseaseId'],
      });
      const riskDiseaseIds = recentDiseaseMortality.map((m: any) => m.diseaseId).filter(Boolean);
      if (riskDiseaseIds.length > 0) {
        const riskDiseases = await prisma.disease.findMany({
          where: { id: { in: riskDiseaseIds } },
          select: { id: true, name: true, prevention: true },
        });
        const diseaseById = new Map(riskDiseases.map((d: any) => [d.id, d]));
        const cooldownSince = new Date(today.getTime() - 14 * 24 * 60 * 60 * 1000);
        const recentAlerts = await prisma.alert.findMany({
          where: {
            flockId: flock.id,
            alertType: 'disease_risk',
            diseaseId: { in: riskDiseaseIds },
            createdAt: { gte: cooldownSince },
          },
          select: { diseaseId: true },
        });
        const cooledDown = new Set(recentAlerts.map((a: any) => a.diseaseId));
        const dueDate = new Date(today.getTime() + 3 * 24 * 60 * 60 * 1000);

        for (const diseaseId of riskDiseaseIds) {
          if (cooledDown.has(diseaseId)) continue;
          const disease = diseaseById.get(diseaseId) as any;
          if (!disease) continue;
          const firstSentence = (disease.prevention || '').split(/(?<=[.!?])\s/)[0] || '';
          try {
            generatedAlerts.push(
              await prisma.alert.create({
                data: {
                  flockId: flock.id,
                  alertType: 'disease_risk',
                  title: `Disease risk: ${disease.name}`,
                  message: `Mortality events linked to ${disease.name} were recorded in the last 7 days. ${firstSentence} Review flock health and biosecurity (see disease details for prevention guidance).`,
                  severity: 'warning',
                  dueDate,
                  diseaseId,
                  isRead: false,
                },
              })
            );
          } catch (err: any) {
            // P2002 = unresolved disease_risk alert already exists for this
            // (flock, disease) — the partial unique index did its job.
            if (err?.code !== 'P2002') throw err;
          }
        }
      }
      } catch (err) {
        // Skip flocks that fail (e.g. deleted mid-request); continue with others
        request.log.warn({ err, flockId: flock.id }, 'alerts/generate: skipping flock due to error');
      }
    }

    // Vaccine inventory expiry alerts (global, not flock-specific)
    const expiringVaccines = await prisma.vaccineInventory.findMany({
      where: {
        expiryDate: { lte: new Date(today.getTime() + 7 * 24 * 60 * 60 * 1000) },
        status: { in: ['available', 'in_use'] },
      },
    });
    for (const vaccine of expiringVaccines) {
      // Attach to the user's first active flock, or skip if none
      const targetFlock = flocks[0];
      if (targetFlock) {
        generatedAlerts.push(
          await prisma.alert.create({
            data: {
              flockId: targetFlock.id,
              alertType: 'vaccine_expiry',
              title: `Vaccine Expiring: ${vaccine.name}`,
              message: `Batch ${vaccine.batchNumber} expires on ${vaccine.expiryDate.toISOString().split('T')[0]}.`,
              severity: 'warning',
              dueDate: vaccine.expiryDate,
            },
          })
        );
      }
    }

    if (generatedAlerts.length > 0) {
      const criticalCount = generatedAlerts.filter((a: any) => a.severity === 'critical').length;
      const message = `Generated ${generatedAlerts.length} alert(s) for your active flocks. ${criticalCount} critical.`;
      const priority = criticalCount > 0 ? 'urgent' : 'default';
      const topic = process.env.NTFY_DEFAULT_TOPIC || 'nkuku-alerts';
      publishNtfy(topic, 'Nkuku Alerts', message, priority);
    }

    return { generated: generatedAlerts.length, alerts: generatedAlerts };
  });
}
