import { Router, Request, Response, NextFunction } from 'express';
import { db, schema } from '../lib/db.js';
import { eq, desc, asc, and, or, ilike, sql, count } from 'drizzle-orm';
import { z } from 'zod';
import { validateBody } from '../middleware/validate.js';
import { requireRole } from '../middleware/auth.js';
import { getAiServiceHeaders, getAiServiceUrl } from '../lib/aiService.js';

const router = Router();
const uuidSchema = z.string().uuid();
const riskTierEnum = z.enum(['low', 'medium', 'high', 'critical']);

/**
 * GET /api/customers
 * List customers with latest health scores, paginated and filterable.
 * @query page - Page number (default 1)
 * @query limit - Items per page (default 25)
 * @query sort - Sort field: 'score' | 'name' | 'last_seen' (default 'name')
 * @query order - Sort direction: 'asc' | 'desc' (default 'asc')
 * @query risk_tier - Filter by risk tier: 'low' | 'medium' | 'high' | 'critical'
 * @query plan_tier - Filter by plan tier
 * @query search - Case-insensitive search across name, email, and company
 */
router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const orgId = req.user!.org_id;
    const page = Math.max(1, parseInt(req.query.page as string) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string) || 25));
    const sort = (req.query.sort as string) || 'name';
    const order = (req.query.order as string) === 'desc' ? 'desc' : 'asc';
    const riskTierRaw = req.query.risk_tier as string | undefined;
    const planTier = (req.query.plan_tier as string | undefined)?.trim();
    const search = (req.query.search as string | undefined)?.trim();

    let riskTier: 'low' | 'medium' | 'high' | 'critical' | undefined;
    if (riskTierRaw) {
      const parsedRisk = riskTierEnum.safeParse(riskTierRaw);
      if (!parsedRisk.success) {
        res.status(400).json({ error: 'Invalid risk_tier filter', code: 'VALIDATION_ERROR' });
        return;
      }
      riskTier = parsedRisk.data;
    }

    const offset = (page - 1) * limit;

    // Subquery scoped to orgId to get latest health score without scanning other tenants
    const hsSub = db
      .select({
        id: schema.healthScores.id,
        customerId: schema.healthScores.customerId,
        score: schema.healthScores.score,
        riskTier: schema.healthScores.riskTier,
        scoredAt: schema.healthScores.scoredAt,
        churnProbability: schema.healthScores.churnProbability,
        topRiskFactors: schema.healthScores.topRiskFactors,
        recommendedAction: schema.healthScores.recommendedAction,
        confidence: schema.healthScores.confidence,
        rowNum:
          sql<number>`ROW_NUMBER() OVER (PARTITION BY ${schema.healthScores.customerId} ORDER BY ${schema.healthScores.scoredAt} DESC)`.as(
            'row_num',
          ),
      })
      .from(schema.healthScores)
      .where(eq(schema.healthScores.orgId, orgId))
      .as('hs_sub');

    const conditionParts = [eq(schema.customers.orgId, orgId)];
    if (riskTier) {
      conditionParts.push(eq(hsSub.riskTier, riskTier));
    }
    if (planTier && planTier.toLowerCase() !== 'all') {
      conditionParts.push(eq(schema.customers.planTier, planTier));
    }
    if (search) {
      const escapedSearch = search.replace(/[\\%_]/g, '\\$&');
      const pattern = `%${escapedSearch}%`;
      const searchCond = or(
        ilike(schema.customers.name, pattern),
        ilike(schema.customers.email, pattern),
        ilike(schema.customers.company, pattern),
      );
      if (searchCond) conditionParts.push(searchCond);
    }
    const conditions = and(...conditionParts);

    let orderByFn;
    if (sort === 'score') {
      orderByFn = order === 'desc' ? desc(hsSub.score) : asc(hsSub.score);
    } else if (sort === 'last_seen') {
      orderByFn = order === 'desc' ? desc(hsSub.scoredAt) : asc(hsSub.scoredAt);
    } else {
      orderByFn = order === 'desc' ? desc(schema.customers.name) : asc(schema.customers.name);
    }

    const [customersList, totalResult] = await Promise.all([
      db
        .select({
          id: schema.customers.id,
          orgId: schema.customers.orgId,
          name: schema.customers.name,
          email: schema.customers.email,
          company: schema.customers.company,
          planTier: schema.customers.planTier,
          mrr: schema.customers.mrr,
          notes: schema.customers.notes,
          createdAt: schema.customers.createdAt,
          healthScore: {
            id: hsSub.id,
            score: hsSub.score,
            riskTier: hsSub.riskTier,
            scoredAt: hsSub.scoredAt,
            churnProbability: hsSub.churnProbability,
            topRiskFactors: hsSub.topRiskFactors,
            recommendedAction: hsSub.recommendedAction,
            confidence: hsSub.confidence,
          },
        })
        .from(schema.customers)
        .leftJoin(hsSub, and(eq(schema.customers.id, hsSub.customerId), eq(hsSub.rowNum, 1)))
        .where(conditions)
        .orderBy(orderByFn)
        .limit(limit)
        .offset(offset),
      db
        .select({ count: count() })
        .from(schema.customers)
        .leftJoin(hsSub, and(eq(schema.customers.id, hsSub.customerId), eq(hsSub.rowNum, 1)))
        .where(conditions),
    ]);

    const data = customersList.map((row) => {
      const healthScore = row.healthScore?.id != null ? row.healthScore : null;
      return {
        ...row,
        healthScore,
      };
    });

    res.json({ data, total: totalResult[0]?.count ?? 0, page });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/customers/:id
 * Get detailed customer profile with latest health score and recent activity.
 */
router.get('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    if (!uuidSchema.safeParse(id).success) {
      res.status(400).json({ error: 'Invalid customer ID format', code: 'INVALID_ID' });
      return;
    }
    const orgId = req.user!.org_id;

    const customer = await db
      .select()
      .from(schema.customers)
      .where(and(eq(schema.customers.id, id), eq(schema.customers.orgId, orgId)))
      .limit(1);

    if (customer.length === 0) {
      res.status(404).json({ error: 'Customer not found', code: 'NOT_FOUND' });
      return;
    }

    const [healthHistory, eventsList, alertsList, retentionActionsList] = await Promise.all([
      db
        .select()
        .from(schema.healthScores)
        .where(and(eq(schema.healthScores.customerId, id), eq(schema.healthScores.orgId, orgId)))
        .orderBy(desc(schema.healthScores.scoredAt))
        .limit(50),
      db
        .select()
        .from(schema.events)
        .where(and(eq(schema.events.customerId, id), eq(schema.events.orgId, orgId)))
        .orderBy(desc(schema.events.occurredAt))
        .limit(20),
      db
        .select()
        .from(schema.alerts)
        .where(and(eq(schema.alerts.customerId, id), eq(schema.alerts.orgId, orgId)))
        .orderBy(desc(schema.alerts.triggeredAt))
        .limit(50),
      db
        .select()
        .from(schema.retentionActions)
        .where(
          and(eq(schema.retentionActions.customerId, id), eq(schema.retentionActions.orgId, orgId)),
        )
        .orderBy(desc(schema.retentionActions.actionedAt))
        .limit(50),
    ]);

    const latestScore = healthHistory[0] || null;

    res.json({
      profile: { ...customer[0], healthScore: latestScore },
      healthHistory,
      events: eventsList,
      alerts: alertsList,
      retentionActions: retentionActionsList,
    });
  } catch (err) {
    next(err);
  }
});

const notesSchema = z.object({
  notes: z.string().max(2000, 'Notes must be 2000 characters or less'),
});

router.put(
  '/:id/notes',
  requireRole('owner', 'admin', 'member'),
  validateBody(notesSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id as string;
      if (!uuidSchema.safeParse(id).success) {
        res.status(400).json({ error: 'Invalid customer ID format', code: 'INVALID_ID' });
        return;
      }
      const orgId = req.user!.org_id;
      const data = req.body;

      const customer = await db
        .update(schema.customers)
        .set({ notes: data.notes })
        .where(and(eq(schema.customers.id, id), eq(schema.customers.orgId, orgId)))
        .returning();

      if (customer.length === 0) {
        res.status(404).json({ error: 'Customer not found', code: 'NOT_FOUND' });
        return;
      }

      res.json(customer[0]);
    } catch (err) {
      next(err);
    }
  },
);

const dispatchAiPlaybookSchema = z.object({
  steps: z
    .array(
      z.object({
        step: z.number().int().positive(),
        headline: z.string().min(1).max(255),
        detail: z.string().max(2000),
      }),
    )
    .min(1, 'Playbook must contain at least one step'),
});

/**
 * POST /api/customers/:id/dispatch-ai-playbook
 * Dispatch an AI churn playbook: creates a retention action and tasks for each playbook step.
 */
router.post(
  '/:id/dispatch-ai-playbook',
  requireRole('owner', 'admin', 'member'),
  validateBody(dispatchAiPlaybookSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id as string;
      if (!uuidSchema.safeParse(id).success) {
        res.status(400).json({ error: 'Invalid customer ID format', code: 'INVALID_ID' });
        return;
      }
      const orgId = req.user!.org_id;
      const { steps } = req.body;

      // 1. Fetch customer
      const customer = await db
        .select()
        .from(schema.customers)
        .where(and(eq(schema.customers.id, id), eq(schema.customers.orgId, orgId)))
        .limit(1)
        .then((rows) => rows[0]);

      if (!customer) {
        res.status(404).json({ error: 'Customer not found', code: 'NOT_FOUND' });
        return;
      }

      const dueDate = new Date();
      dueDate.setDate(dueDate.getDate() + 7);

      const { action, createdTasks } = await db.transaction(async (tx) => {
        const [newAction] = await tx
          .insert(schema.retentionActions)
          .values({
            orgId,
            customerId: id,
            actionType: 'AI Playbook: Churn Mitigation',
            outcome: 'in_progress',
            revenueSaved: customer.mrr,
          })
          .returning();

        const newTasks = await tx
          .insert(schema.tasks)
          .values(
            steps.map((step: { step: number; headline: string; detail: string }) => ({
              orgId,
              customerId: id,
              title: `[AI Playbook] ${step.headline}`,
              description: step.detail,
              dueDate,
              status: 'pending' as const,
            })),
          )
          .returning();

        return { action: newAction, createdTasks: newTasks };
      });

      res.json({
        success: true,
        retentionAction: action,
        tasks: createdTasks,
      });
    } catch (err) {
      next(err);
    }
  },
);

async function proxyCustomerAiRequest(
  req: Request,
  res: Response,
  action: 'explain' | 'playbook',
): Promise<void> {
  const id = req.params.id as string;
  if (!uuidSchema.safeParse(id).success) {
    res.status(400).json({ error: 'Invalid customer ID format', code: 'INVALID_ID' });
    return;
  }

  const orgId = req.user!.org_id;
  const customer = await db
    .select({ id: schema.customers.id })
    .from(schema.customers)
    .where(and(eq(schema.customers.id, id), eq(schema.customers.orgId, orgId)))
    .limit(1);

  if (customer.length === 0) {
    res.status(404).json({ error: 'Customer not found', code: 'NOT_FOUND' });
    return;
  }

  const aiServiceUrl = getAiServiceUrl();
  try {
    const aiRes = await fetch(
      `${aiServiceUrl}/${action}/${id}?org_id=${encodeURIComponent(orgId)}`,
      {
        method: 'POST',
        headers: getAiServiceHeaders(false),
        signal: AbortSignal.timeout(45000),
      },
    );

    if (!aiRes.ok) {
      if (aiRes.status === 404) {
        res.status(404).json({
          error: 'No health score found for customer yet. Score the customer first.',
          code: 'NOT_FOUND',
        });
        return;
      }
      console.error(`[CustomersRoute] AI service ${action} returned status ${aiRes.status}`);
      res.status(503).json({
        error: 'AI service is temporarily unavailable. Please retry in a moment.',
        code: 'AI_UNAVAILABLE',
      });
      return;
    }

    const payload = await aiRes.json();
    res.json(payload);
  } catch (err) {
    console.error(`[CustomersRoute] AI service ${action} request failed:`, err);
    res.status(503).json({
      error: 'AI service is temporarily unavailable. Please retry in a moment.',
      code: 'AI_UNAVAILABLE',
    });
  }
}

/**
 * POST /api/customers/:id/explain
 * Authenticated, org-scoped proxy to the internal AI service explain endpoint.
 */
router.post(
  '/:id/explain',
  requireRole('owner', 'admin', 'member'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      await proxyCustomerAiRequest(req, res, 'explain');
    } catch (err) {
      next(err);
    }
  },
);

/**
 * POST /api/customers/:id/playbook
 * Authenticated, org-scoped proxy to the internal AI service playbook endpoint.
 */
router.post(
  '/:id/playbook',
  requireRole('owner', 'admin', 'member'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      await proxyCustomerAiRequest(req, res, 'playbook');
    } catch (err) {
      next(err);
    }
  },
);

export default router;
