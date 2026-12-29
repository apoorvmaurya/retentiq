import { Router, Request, Response, NextFunction } from 'express';
import { db, schema } from '../lib/db.js';
import { eq, desc } from 'drizzle-orm';
import { z } from 'zod';
import { encryptConfig, maskConfig, decryptConfig, isMasked } from '../lib/crypto.js';
import { requireRole } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { isValidSlackWebhookUrl } from '../lib/security.js';

import stripeRouter from '../integrations/stripe.js';
import intercomRouter from '../integrations/intercom.js';
import mixpanelRouter from '../integrations/mixpanel.js';
import csvRouter from '../integrations/csv.js';
import segmentRouter from '../integrations/segment.js';
import hubspotRouter from '../integrations/hubspot.js';
import salesforceRouter from '../integrations/salesforce.js';

const router = Router();

const upsertIntegrationSchema = z.object({
  provider: z.enum([
    'slack',
    'stripe',
    'intercom',
    'mixpanel',
    'segment',
    'hubspot',
    'salesforce',
    'csv',
  ]),
  status: z.enum(['active', 'inactive', 'degraded']),
  config: z.record(z.string(), z.unknown()).optional(),
});

// Mount integration sub-routes
router.use('/stripe', stripeRouter);
router.use('/intercom', intercomRouter);
router.use('/segment', segmentRouter);
router.use('/hubspot', hubspotRouter);
router.use('/salesforce', salesforceRouter);
router.use('/', mixpanelRouter);
router.use('/', csvRouter);

/**
 * GET /api/integrations
 * List all integrations for the authenticated org.
 * Returns { provider, status, last_synced_at, config }.
 */
router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const orgId = req.user!.org_id;

    const integrationsList = await db
      .select()
      .from(schema.integrations)
      .where(eq(schema.integrations.orgId, orgId));

    const maskedList = integrationsList.map((item) => ({
      ...item,
      config: maskConfig(item.config as Record<string, any>),
    }));

    res.json(maskedList);
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/integrations/jobs
 * Get background ingestion jobs history for the authenticated org.
 */
router.get('/jobs', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const orgId = req.user!.org_id;

    const jobsList = await db
      .select()
      .from(schema.jobs)
      .where(eq(schema.jobs.orgId, orgId))
      .orderBy(desc(schema.jobs.createdAt))
      .limit(50);

    res.json(jobsList);
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/integrations/sync/:provider
 * Trigger a manual data sync for a specific provider.
 * Returns { job_id, status: 'queued' }.
 */
router.post(
  '/sync/:provider',
  requireRole('owner', 'admin', 'member'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const provider = req.params.provider as string;
      const orgId = req.user!.org_id;

      const integration = await db
        .select()
        .from(schema.integrations)
        .where(eq(schema.integrations.orgId, orgId))
        .then((rows) => rows.find((r) => r.provider === provider));

      if (!integration) {
        res.status(404).json({ error: `Integration '${provider}' not found`, code: 'NOT_FOUND' });
        return;
      }

      if (integration.status !== 'active') {
        res
          .status(400)
          .json({ error: `Integration '${provider}' is not active`, code: 'INTEGRATION_INACTIVE' });
        return;
      }

      const newJob = await db
        .insert(schema.jobs)
        .values({
          orgId,
          type: provider,
          payload: { manual: true },
          status: 'queued',
        })
        .returning();

      res.json({ job_id: newJob[0].id, status: 'queued' });
    } catch (err) {
      next(err);
    }
  },
);

/**
 * POST /api/integrations
 * Connect or disconnect an integration provider (owner/admin only).
 */
router.post(
  '/',
  requireRole('owner', 'admin'),
  validateBody(upsertIntegrationSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const orgId = req.user!.org_id;
      const { provider, status, config } = req.body;

      if (
        config &&
        typeof config.slackWebhookUrl === 'string' &&
        config.slackWebhookUrl.trim() !== '' &&
        !isMasked(config.slackWebhookUrl.trim()) &&
        !isValidSlackWebhookUrl(config.slackWebhookUrl)
      ) {
        res.status(400).json({
          error:
            'Invalid Slack webhook URL. Must be an HTTPS URL starting with https://hooks.slack.com/services/',
          code: 'INVALID_SLACK_WEBHOOK_URL',
        });
        return;
      }

      const existing = await db
        .select()
        .from(schema.integrations)
        .where(eq(schema.integrations.orgId, orgId))
        .then((rows) => rows.find((r) => r.provider === provider));

      let finalConfig: Record<string, any> = {};
      if (existing) {
        const decryptedExisting = decryptConfig(existing.config as Record<string, any>);
        const mergedConfig = { ...decryptedExisting };

        if (config) {
          for (const key of Object.keys(config)) {
            const val = config[key];
            if (typeof val === 'string' && isMasked(val)) {
              // Retain the existing decrypted value
            } else if (
              val === null ||
              val === undefined ||
              (typeof val === 'string' && val.trim() === '')
            ) {
              delete mergedConfig[key];
            } else {
              mergedConfig[key] = typeof val === 'string' ? val.trim() : val;
            }
          }
        }
        finalConfig = encryptConfig(mergedConfig);
      } else {
        finalConfig = encryptConfig(config || {});
      }

      let result;
      if (existing) {
        const [updated] = await db
          .update(schema.integrations)
          .set({
            status,
            config: finalConfig,
          })
          .where(eq(schema.integrations.id, existing.id))
          .returning();
        result = updated;
      } else {
        const [inserted] = await db
          .insert(schema.integrations)
          .values({
            orgId,
            provider,
            status,
            config: finalConfig,
            lastSyncedAt: null,
          })
          .returning();
        result = inserted;
      }

      res.json({
        ...result,
        config: maskConfig(result.config as Record<string, any>),
      });
    } catch (err) {
      next(err);
    }
  },
);

export default router;
