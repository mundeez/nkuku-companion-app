import { z } from 'zod';

/**
 * Offline-sync idempotency helpers.
 *
 * Mobile clients generate a UUID v4 client-side for every create and send
 * it as `id`. The API accepts it (Prisma `@default(uuid())` ids can be
 * supplied explicitly), so a replayed create — e.g. a sync-queue entry
 * retried after a timeout — hits the same primary key instead of
 * duplicating the record and its side effects (auto financial records,
 * journal entries, bag materialization, flock count mutations).
 *
 * POST handlers should:
 *   1. parse the body with a schema that includes `clientSuppliedIdSchema`,
 *   2. look up `findFirst({ where: { id: data.id, <org scope> } })` BEFORE
 *      any side effects and return the existing row on a hit (HTTP 200),
 *   3. pass `id` through to `prisma.<model>.create` (usually via `...data`).
 */

/** Optional client-supplied UUID for idempotent record creation. */
export const clientSuppliedIdSchema = z.string().uuid().optional();

/** Prisma P2002 unique-constraint violation. */
export function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: string } | null | undefined)?.code === 'P2002';
}
