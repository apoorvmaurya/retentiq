import { Router, Request, Response } from 'express';
import Stripe from 'stripe';
import { db, schema } from '../lib/db.js';
import { eq, and } from 'drizzle-orm';
import { decryptConfig } from '../lib/crypto.js';
import { isValidUuid } from '../lib/security.js';
const router = Router();

const handleWebhook = async (req: Request, res: Response): Promise<void> => {
  const sig = req.headers['stripe-signature'] as string;
  const paramOrgId = req.params.orgId as string | undefined;

  if (paramOrgId !== undefined && !isValidUuid(paramOrgId)) {
    res.status(400).json({ error: 'Invalid organization ID format' });
    return;
  }

  // Never fall back to global platform secret when targeting a specific tenant org
  let stripeSecretKey = paramOrgId ? '' : process.env.STRIPE_SECRET_KEY || '';
  let webhookSecret = paramOrgId ? '' : process.env.STRIPE_WEBHOOK_SECRET || '';

  if (paramOrgId) {
    try {
      const integration = await db
        .select()
        .from(schema.integrations)
        .where(
          and(
            eq(schema.integrations.orgId, paramOrgId),
            eq(schema.integrations.provider, 'stripe'),
          ),
        )
        .limit(1)
        .then((rows) => rows[0]);

      if (integration && integration.config) {
        const decryptedConfig = decryptConfig(integration.config as Record<string, any>);
        if (decryptedConfig.stripeSecretKey) {
          stripeSecretKey = decryptedConfig.stripeSecretKey;
        }
        if (decryptedConfig.stripeWebhookSecret) {
          webhookSecret = decryptedConfig.stripeWebhookSecret;
        }
      }
    } catch (err) {
      console.error('[Stripe webhook] Error resolving integration config:', err);
      res.status(503).json({ error: 'Webhook configuration unavailable' });
      return;
    }
  }

  const stripe = new Stripe(stripeSecretKey || 'sk_unconfigured', {
    apiVersion: '2025-01-27.acacia' as any,
  });

  let event: any;

  try {
    if (process.env.NODE_ENV !== 'test') {
      const rawBody = (req as any).rawBody as Buffer | undefined;
      if (!sig || !webhookSecret || !(rawBody instanceof Buffer) || rawBody.length === 0) {
        res.status(401).json({ error: 'Invalid or missing webhook signature' });
        return;
      }
      event = stripe.webhooks.constructEvent(rawBody, sig, webhookSecret);
    } else if (sig && webhookSecret && (req as any).rawBody) {
      event = stripe.webhooks.constructEvent((req as any).rawBody, sig, webhookSecret);
    } else {
      event = req.body;
    }
  } catch (err) {
    console.error('[Stripe webhook] Error verifying signature:', err);
    res.status(401).json({ error: 'Invalid webhook signature' });
    return;
  }

  console.log(`[Stripe webhook] Received event type: ${String(event?.type || 'unknown')}`);

  try {
    let customerId: string | null = null;
    let email: string | null = null;
    let subscription: any = null;
    let invoice: any = null;

    if (typeof event?.type === 'string' && event.type.startsWith('customer.subscription')) {
      subscription = event.data.object;
      email = subscription.customer_email || null;
      customerId =
        ((subscription.metadata?.customer_id || subscription.metadata?.customerId) as string) ||
        null;
    } else if (typeof event?.type === 'string' && event.type.startsWith('invoice')) {
      invoice = event.data.object;
      email = invoice.customer_email || null;
      customerId = invoice.subscription?.metadata?.customer_id || null;
    }

    let customer: any = null;
    if (customerId && isValidUuid(customerId)) {
      customer = await db
        .select()
        .from(schema.customers)
        .where(
          paramOrgId
            ? and(eq(schema.customers.id, customerId), eq(schema.customers.orgId, paramOrgId))
            : eq(schema.customers.id, customerId),
        )
        .limit(1)
        .then((rows) => rows[0]);
    }

    if (!customer && email) {
      customer = await db
        .select()
        .from(schema.customers)
        .where(
          paramOrgId
            ? and(eq(schema.customers.email, email), eq(schema.customers.orgId, paramOrgId))
            : eq(schema.customers.email, email),
        )
        .limit(1)
        .then((rows) => rows[0]);
    }

    const orgId = paramOrgId || customer?.orgId;

    if (!orgId) {
      res.status(400).json({ error: 'Tenant organization could not be resolved.' });
      return;
    }

    await db.insert(schema.jobs).values({
      orgId,
      type: 'stripe',
      payload: event,
      status: 'queued',
    });

    res.json({ received: true, queued: true });
  } catch (err) {
    console.error('[Stripe webhook error]', err);
    res.status(500).json({ error: 'Webhook processing failed' });
  }
};

router.post('/webhook', handleWebhook);
router.post('/webhook/:orgId', handleWebhook);

export default router;
