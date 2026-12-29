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
        and(eq(schema.integrations.orgId, paramOrgId), eq(schema.integrations.provider, 'segment')),
      )
      .limit(1)
      .then((rows) => rows[0]);

    if (integration?.config) {
      const decrypted = decryptConfig(integration.config as Record<string, any>);
      if (typeof decrypted.segmentWebhookSecret === 'string') {
        webhookSecret = decrypted.segmentWebhookSecret.trim();
      }
    }
  } catch (err) {
    console.error('[Segment webhook] Error resolving integration config:', err);
    res.status(503).json({ error: 'Webhook configuration unavailable' });
    return;
  }

  if (process.env.NODE_ENV !== 'test') {
    const sig = req.headers['x-signature'];
    const rawBody = (req as any).rawBody as Buffer | undefined;
    const sharedSecret = req.headers['x-webhook-secret'];
    const hasValidHmac =
      typeof sig === 'string' &&
      rawBody instanceof Buffer &&
      rawBody.length > 0 &&
      verifyHmacSignature(sig, webhookSecret, rawBody, 'sha1');
    const hasValidSharedSecret =
      typeof sharedSecret === 'string' &&
      webhookSecret.length > 0 &&
      timingSafeEqualStrings(sharedSecret, webhookSecret);

    if (!webhookSecret || (!hasValidHmac && !hasValidSharedSecret)) {
      res.status(401).json({ error: 'Invalid or missing webhook signature' });
      return;
    }
  }

  const event = req.body;
  if (!event || typeof event !== 'object') {
    res.status(400).json({ error: 'Invalid webhook payload' });
    return;
  }

  console.log(`[Segment webhook] Received event type: ${String(event.type || 'unknown')}`);

  try {
    const distinctId =
      typeof event.userId === 'string'
        ? event.userId
        : typeof event.anonymousId === 'string'
          ? event.anonymousId
          : '';
    if (!distinctId) {
      res.status(400).json({ error: 'Missing userId or anonymousId' });
      return;
    }

    const emailFromProps =
      typeof event.properties?.email === 'string' ? event.properties.email.trim() : '';

    // Resolve customer strictly within paramOrgId
    let customer = isValidUuid(distinctId)
      ? await db
          .select()
          .from(schema.customers)
          .where(and(eq(schema.customers.id, distinctId), eq(schema.customers.orgId, paramOrgId)))
          .limit(1)
          .then((rows) => rows[0])
      : undefined;

    if (!customer && emailFromProps) {
      customer = await db
        .select()
        .from(schema.customers)
        .where(
          and(eq(schema.customers.email, emailFromProps), eq(schema.customers.orgId, paramOrgId)),
        )
        .limit(1)
        .then((rows) => rows[0]);
    }

    // Auto-create customer if they don't exist (never trust client-supplied PK id)
    if (!customer) {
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

      const email = emailFromProps || `${distinctId.slice(0, 8)}@segment.placeholder`;
      const name =
        (typeof event.properties?.name === 'string' && event.properties.name) ||
        (typeof event.properties?.firstName === 'string' && event.properties.firstName) ||
        email.split('@')[0];
      const company =
        (typeof event.properties?.company?.name === 'string' && event.properties.company.name) ||
        (typeof event.properties?.company === 'string' && event.properties.company) ||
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

    const customerId = customer.id;
    const payload =
      event.properties && typeof event.properties === 'object' ? { ...event.properties } : {};
    let eventType = '';

    if (event.type === 'identify') {
      eventType = 'identify';
    } else if (event.type === 'track') {
      const eventName = typeof event.event === 'string' ? event.event : 'custom_event';
      if (eventName === 'login' || eventName === 'user.login' || eventName === '$login') {
        eventType = 'login';
      } else if (eventName.startsWith('feature_') || payload.feature) {
        eventType = 'feature_use';
        payload.feature = payload.feature || eventName;
      } else {
        eventType = eventName;
      }
    } else {
      eventType = typeof event.type === 'string' ? event.type : 'track';
    }

    let occurredAt = new Date();
    if (event.timestamp) {
      const parsed = new Date(event.timestamp);
      if (!Number.isNaN(parsed.getTime())) {
        occurredAt = parsed;
      }
    }

    await db.insert(schema.events).values({
      customerId,
      orgId: paramOrgId,
      eventType,
      source: 'segment',
      payload,
      occurredAt,
    });

    await computeAndTriggerRescore(customerId, paramOrgId);

    res.json({ received: true });
  } catch (err) {
    console.error('[Segment webhook error]', err);
    res.status(500).json({ error: 'Webhook processing failed' });
  }
};

router.post('/webhook', handleWebhook);
router.post('/webhook/:orgId', handleWebhook);

export default router;
