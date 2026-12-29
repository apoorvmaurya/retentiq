import { Router, Request, Response } from 'express';
import { db, schema } from '../lib/db.js';
import { eq, and } from 'drizzle-orm';
import { decryptConfig } from '../lib/crypto.js';
import { isValidUuid, verifyHmacSignature } from '../lib/security.js';

const router = Router();

const handleWebhook = async (req: Request, res: Response): Promise<void> => {
  const sig = req.headers['x-hub-signature'] as string;
  const paramOrgId = req.params.orgId as string | undefined;

  if (paramOrgId !== undefined && !isValidUuid(paramOrgId)) {
    res.status(400).json({ error: 'Invalid organization ID format' });
    return;
  }

  // Never fall back to global platform secret when targeting a specific tenant org
  let clientSecret = paramOrgId ? '' : process.env.INTERCOM_CLIENT_SECRET || '';

  if (paramOrgId) {
    try {
      const integration = await db
        .select()
        .from(schema.integrations)
        .where(
          and(
            eq(schema.integrations.orgId, paramOrgId),
            eq(schema.integrations.provider, 'intercom'),
          ),
        )
        .limit(1)
        .then((rows) => rows[0]);

      if (integration && integration.config) {
        const decryptedConfig = decryptConfig(integration.config as Record<string, any>);
        if (decryptedConfig.intercomClientSecret) {
          clientSecret = decryptedConfig.intercomClientSecret;
        }
      }
    } catch (err) {
      console.error('[Intercom webhook] Error resolving integration config:', err);
      res.status(503).json({ error: 'Webhook configuration unavailable' });
      return;
    }
  }

  const verifySignature = (headerSig: string, secret: string, body: Buffer): boolean => {
    if (headerSig.startsWith('sha256=')) {
      return verifyHmacSignature(headerSig, secret, body, 'sha256', 'sha256=');
    }
    if (headerSig.startsWith('sha1=')) {
      return verifyHmacSignature(headerSig, secret, body, 'sha1', 'sha1=');
    }
    return false;
  };

  try {
    const rawBody = (req as any).rawBody as Buffer | undefined;
    if (process.env.NODE_ENV !== 'test') {
      if (!sig || !clientSecret || !(rawBody instanceof Buffer) || rawBody.length === 0) {
        res.status(401).json({ error: 'Invalid or missing webhook signature' });
        return;
      }
      if (!verifySignature(sig, clientSecret, rawBody)) {
        res.status(401).json({ error: 'Invalid webhook signature' });
        return;
      }
    } else if (sig && clientSecret && rawBody instanceof Buffer && rawBody.length > 0) {
      if (!verifySignature(sig, clientSecret, rawBody)) {
        res.status(401).json({ error: 'Invalid webhook signature' });
        return;
      }
    }
  } catch (err) {
    console.error('[Intercom webhook] Signature verification failed:', err);
    res.status(401).json({ error: 'Invalid webhook signature' });
    return;
  }

  const payload = req.body;
  if (!payload || typeof payload !== 'object') {
    res.status(400).json({ error: 'Invalid webhook payload' });
    return;
  }

  console.log(`[Intercom webhook] Received event: ${String(payload.topic || payload.type)}`);

  try {
    const item = payload.data?.item || {};
    const email = item.user?.email || item.contacts?.[0]?.email || '';

    const customer = email
      ? await db
          .select()
          .from(schema.customers)
          .where(
            paramOrgId
              ? and(eq(schema.customers.email, email), eq(schema.customers.orgId, paramOrgId))
              : eq(schema.customers.email, email),
          )
          .limit(1)
          .then((rows) => rows[0])
      : undefined;

    const orgId = paramOrgId || customer?.orgId;

    if (!orgId) {
      res.status(400).json({ error: 'Tenant organization could not be resolved.' });
      return;
    }

    await db.insert(schema.jobs).values({
      orgId,
      type: 'intercom',
      payload,
      status: 'queued',
    });

    res.json({ received: true, queued: true });
  } catch (err) {
    console.error('[Intercom webhook error]', err);
    res.status(500).json({ error: 'Webhook processing failed' });
  }
};

router.post('/webhook', handleWebhook);
router.post('/webhook/:orgId', handleWebhook);

export default router;
