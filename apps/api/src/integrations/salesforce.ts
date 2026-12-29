import { Router, Request, Response } from 'express';
import { db, schema } from '../lib/db.js';
import { eq, and } from 'drizzle-orm';
import { computeAndTriggerRescore } from '../lib/featureEngine.js';
import { decryptConfig } from '../lib/crypto.js';
import { isValidUuid, timingSafeEqualStrings, verifyHmacSignature } from '../lib/security.js';

const router = Router();

const handleWebhook = async (req: Request, res: Response): Promise<void> => {
  const paramOrgId = req.params.orgId as string | undefined;

  if (!paramOrgId || !isValidUuid(paramOrgId)) {
    res.status(400).json({ error: 'Valid organization ID is required in webhook path' });
    return;
  }

  let webhookSecret = '';
  try {
    const integration = await db
      .select()
      .from(schema.integrations)
      .where(
        and(
          eq(schema.integrations.orgId, paramOrgId),
          eq(schema.integrations.provider, 'salesforce'),
        ),
      )
      .limit(1)
      .then((rows) => rows[0]);

    if (integration?.config) {
      const decrypted = decryptConfig(integration.config as Record<string, any>);
      if (typeof decrypted.salesforceWebhookSecret === 'string') {
        webhookSecret = decrypted.salesforceWebhookSecret.trim();
      }
    }
  } catch (err) {
    console.error('[Salesforce webhook] Error resolving integration config:', err);
    res.status(503).json({ error: 'Webhook configuration unavailable' });
    return;
  }

  if (process.env.NODE_ENV !== 'test') {
    const sig = req.headers['x-salesforce-signature'];
    const sharedSecret = req.headers['x-webhook-secret'];
    const rawBody = (req as any).rawBody as Buffer | undefined;
    const hasValidHmac =
      typeof sig === 'string' &&
      rawBody instanceof Buffer &&
      rawBody.length > 0 &&
      verifyHmacSignature(sig, webhookSecret, rawBody, 'sha256');
    const hasValidSharedSecret =
      typeof sharedSecret === 'string' &&
      webhookSecret.length > 0 &&
      timingSafeEqualStrings(sharedSecret, webhookSecret);

    if (!webhookSecret || (!hasValidHmac && !hasValidSharedSecret)) {
      res.status(401).json({ error: 'Invalid or missing webhook signature' });
      return;
    }
  }

  const payload = req.body;
  if (!payload || typeof payload !== 'object') {
    res.status(400).json({ error: 'Invalid webhook payload' });
    return;
  }

  console.log('[Salesforce webhook] Received sync trigger');

  try {
    const rawEmail = payload.email || payload.contact_email || '';
    const email = typeof rawEmail === 'string' ? rawEmail.trim() : '';

    let customer = email
      ? await db
          .select()
          .from(schema.customers)
          .where(and(eq(schema.customers.email, email), eq(schema.customers.orgId, paramOrgId)))
          .limit(1)
          .then((rows) => rows[0])
      : undefined;

    if (!customer) {
      if (!email) {
        res.status(400).json({ error: 'Customer email is required for auto-creation.' });
        return;
      }

      const orgExists = await db
        .select({ id: schema.organizations.id })
        .from(schema.organizations)
        .where(eq(schema.organizations.id, paramOrgId))
        .limit(1)
        .then((rows) => rows[0]);

      if (!orgExists) {
        res.status(400).json({ error: 'Tenant organization not found.' });
        return;
      }

      const name =
        (typeof payload.name === 'string' && payload.name) ||
        (typeof payload.firstName === 'string' && payload.firstName) ||
        email.split('@')[0];
      const company =
        (typeof payload.company?.name === 'string' && payload.company.name) ||
        (typeof payload.company === 'string' && payload.company) ||
        `${name}'s Company`;

      const [newCustomer] = await db
        .insert(schema.customers)
        .values({
          orgId: paramOrgId,
          name,
          email,
          company,
          planTier: 'Pro',
          mrr: '0.00',
        })
        .returning();

      customer = newCustomer;
    }

    const parsedNps = Number(payload.nps ?? payload.nps_score ?? 8);
    const npsScore = Number.isFinite(parsedNps) ? Math.max(0, Math.min(10, parsedNps)) : 8;
    const renewalDate =
      typeof payload.renewal_date === 'string'
        ? payload.renewal_date
        : new Date(Date.now() + 50 * 24 * 60 * 60 * 1000).toISOString();
    const dealStage = typeof payload.deal_stage === 'string' ? payload.deal_stage : 'Closed Won';

    await db.insert(schema.events).values({
      customerId: customer.id,
      orgId: customer.orgId,
      eventType: 'crm_sync',
      source: 'salesforce',
      payload: {
        nps_score: npsScore,
        renewal_date: renewalDate,
        deal_stage: dealStage,
      },
    });

    await computeAndTriggerRescore(customer.id, customer.orgId);
    res.json({ success: true });
  } catch (err) {
    console.error('[Salesforce sync error]', err);
    res.status(500).json({ error: 'Webhook processing failed' });
  }
};

router.post('/webhook', handleWebhook);
router.post('/webhook/:orgId', handleWebhook);

export default router;
