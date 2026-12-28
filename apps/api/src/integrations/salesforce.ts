import { Router, Request, Response } from 'express';
import { db, schema } from '../lib/db.js';
import { eq, and } from 'drizzle-orm';
import { computeAndTriggerRescore } from '../lib/featureEngine.js';

const router = Router();

const handleWebhook = async (req: Request, res: Response): Promise<void> => {
  const payload = req.body;
  console.log('[Salesforce webhook] Received sync trigger');

  try {
    const email = payload.email || payload.contact_email || '';
    let customer = null;

    const paramOrgId = req.params.orgId as string | undefined;
    if (email) {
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
      console.warn(
        '[Salesforce webhook] Ignored event: could not resolve tenant organization (customer not found and no orgId in path).',
      );
      res.status(400).json({ error: 'Tenant organization could not be resolved.' });
      return;
    }

    // Auto-create customer if they don't exist
    if (!customer) {
      if (!email) {
        res.status(400).json({ error: 'Customer email is required for auto-creation.' });
        return;
      }

      // Check if organization exists
      const orgExists = await db
        .select()
        .from(schema.organizations)
        .where(eq(schema.organizations.id, orgId))
        .limit(1)
        .then((rows) => rows[0]);

      if (!orgExists) {
        console.warn(`[Salesforce webhook] Organization ${orgId} not found in DB.`);
        res.status(400).json({ error: 'Tenant organization not found.' });
        return;
      }

      const name = payload.name || payload.firstName || email.split('@')[0];
      const company = payload.company?.name || payload.company || `${name}'s Company`;

      const [newCustomer] = await db
        .insert(schema.customers)
        .values({
          orgId,
          name,
          email,
          company,
          planTier: 'Pro',
          mrr: '0.00',
        })
        .returning();

      customer = newCustomer;
      console.log(`[Salesforce webhook] Auto-created customer ${customer.id} for email ${email}`);
    }

    const nps = payload.nps ?? payload.nps_score ?? 8;
    const renewalDate =
      payload.renewal_date || new Date(Date.now() + 50 * 24 * 60 * 60 * 1000).toISOString(); // 50 days from now
    const dealStage = payload.deal_stage || 'Closed Won';

    // Insert CRM events
    await db.insert(schema.events).values({
      customerId: customer.id,
      orgId: customer.orgId,
      eventType: 'crm_sync',
      source: 'salesforce',
      payload: {
        nps_score: Number(nps),
        renewal_date: renewalDate,
        deal_stage: dealStage,
      },
    });

    await computeAndTriggerRescore(customer.id, customer.orgId);
    res.json({ success: true });
  } catch (err: any) {
    console.error('[Salesforce sync error]', err.message);
    res.status(500).json({ error: err.message });
  }
};

router.post('/webhook', handleWebhook);
router.post('/webhook/:orgId', handleWebhook);

export default router;
