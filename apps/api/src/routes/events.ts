import { Router, Request, Response, NextFunction } from 'express';
import { db, schema } from '../lib/db.js';
import { eq, desc, and, lt } from 'drizzle-orm';
import { z } from 'zod';

const router = Router();

import { validateBody } from '../middleware/validate.js';
import { requireRole } from '../middleware/auth.js';

const eventInputSchema = z.object({
  customer_id: z.string().uuid(),
  event_type: z.string().min(1),
  source: z.string().min(1),
  payload: z.record(z.string(), z.any()).optional().default({}),
  occurred_at: z.string().datetime().optional(),
});

const ingestSchema = z.object({
  events: z.array(eventInputSchema).min(1).max(500, 'Maximum 500 events per call'),
});

/**
 * POST /api/events/ingest
 * Bulk ingest events. Validated with Zod (max 500 per call).
 * Returns { inserted, skipped }.
 */
router.post(
  '/ingest',
  requireRole('owner', 'admin', 'member'),
  validateBody(ingestSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const orgId = req.user!.org_id;
      const data = req.body;

      const eventsToInsert = data.events.map((event: any) => ({
        customerId: event.customer_id,
        orgId,
        eventType: event.event_type,
        source: event.source,
        payload: event.payload,
        occurredAt: event.occurred_at ? new Date(event.occurred_at) : new Date(),
      }));

      // Check which customer IDs are valid for this org to prevent foreign key errors
      const validCustomers = await db
        .select({ id: schema.customers.id })
        .from(schema.customers)
        .where(eq(schema.customers.orgId, orgId));
      const validCustomerIds = new Set(validCustomers.map((c) => c.id));

      const validEvents = eventsToInsert.filter((e: any) => validCustomerIds.has(e.customerId));
      const skipped = data.events.length - validEvents.length;

      let inserted = 0;
      if (validEvents.length > 0) {
        await db.insert(schema.events).values(validEvents);
        inserted = validEvents.length;

        // Trigger a background bulk rescore for the affected customers
        const affectedCustomerIds = Array.from(new Set(validEvents.map((e: any) => e.customerId)));
        const aiServiceUrl = (process.env.AI_SERVICE_URL || 'http://localhost:8000').replace(
          /\/+$/,
          '',
        );
        const aiHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
        if (process.env.AI_INTERNAL_KEY) {
          aiHeaders['X-Internal-API-Key'] = process.env.AI_INTERNAL_KEY;
        }
        fetch(`${aiServiceUrl}/score/bulk`, {
          method: 'POST',
          headers: aiHeaders,
          body: JSON.stringify({
            customers: affectedCustomerIds.map((cid) => ({
              customer_id: cid,
              org_id: orgId,
            })),
          }),
          signal: AbortSignal.timeout(15000),
        }).catch((err) => {
          console.error('[EventsIngest] Failed to trigger background bulk rescoring:', err);
        });
      }

      res.json({ inserted, skipped });
    } catch (err) {
      next(err);
    }
  },
);

const uuidSchema = z.string().uuid();

/**
 * GET /api/events/:customer_id
 * Paginated event stream for a customer with cursor-based pagination.
 * @query limit - Number of events (default 50)
 * @query before_cursor - ISO timestamp cursor for pagination
 */
router.get('/:customer_id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const customer_id = req.params.customer_id as string;
    if (!uuidSchema.safeParse(customer_id).success) {
      res.status(400).json({ error: 'Invalid customer ID format', code: 'INVALID_ID' });
      return;
    }
    const orgId = req.user!.org_id;
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit as string) || 50));
    const beforeCursor = req.query.before_cursor as string | undefined;

    const conditions = [eq(schema.events.customerId, customer_id), eq(schema.events.orgId, orgId)];

    if (beforeCursor) {
      const cursorDate = new Date(beforeCursor);
      if (Number.isNaN(cursorDate.getTime())) {
        res.status(400).json({ error: 'Invalid before_cursor timestamp', code: 'INVALID_CURSOR' });
        return;
      }
      conditions.push(lt(schema.events.occurredAt, cursorDate));
    }

    const eventsList = await db
      .select()
      .from(schema.events)
      .where(and(...conditions))
      .orderBy(desc(schema.events.occurredAt))
      .limit(limit);

    const nextCursor =
      eventsList.length > 0
        ? (eventsList[eventsList.length - 1].occurredAt as Date)?.toISOString() || null
        : null;

    res.json({
      data: eventsList,
      next_cursor: nextCursor,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
