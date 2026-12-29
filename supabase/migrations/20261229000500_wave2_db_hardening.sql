-- Wave 2: Role-gated RLS, missing CHECK/UNIQUE constraints, composite tenant FKs, and indexes.
-- Idempotent and safe against existing live data on hcbihthxmzgivzyjpnzo.

-- 1. Deduplicate duplicate integration rows (keep most recently created/synced row per org+provider)
WITH ranked AS (
  SELECT
    id,
    row_number() OVER (
      PARTITION BY org_id, provider
      ORDER BY last_synced_at DESC NULLS LAST, created_at DESC NULLS LAST, id DESC
    ) AS rn
  FROM public.integrations
)
DELETE FROM public.integrations
WHERE id IN (SELECT id FROM ranked WHERE rn > 1);

-- 2. Tighten invites & integrations SELECT policies (prevent viewers/members reading token hashes or encrypted configs)
DROP POLICY IF EXISTS invites_select_policy ON public.invites;
CREATE POLICY invites_select_policy ON public.invites
  FOR SELECT TO authenticated
  USING (
    org_id = (SELECT public.get_user_org_id())
    AND (SELECT public.get_user_role()) IN ('owner', 'admin')
  );

REVOKE SELECT ON public.invites FROM authenticated, anon;
GRANT SELECT (id, org_id, email, role, status, expires_at, created_at) ON public.invites TO authenticated;

DROP POLICY IF EXISTS integrations_select_policy ON public.integrations;
CREATE POLICY integrations_select_policy ON public.integrations
  FOR SELECT TO authenticated
  USING (
    org_id = (SELECT public.get_user_org_id())
    AND (SELECT public.get_user_role()) IN ('owner', 'admin')
  );

-- 3. Replace FOR ALL policies on the 14 remaining org-scoped tables with role-gated policies.
--    Admin/config tables: SELECT for org members; writes for owner/admin only.
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'alert_configs',
    'alert_rules',
    'score_weights',
    'email_templates',
    'roi_aggregates'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_policy', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_select_policy', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_insert_policy', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_update_policy', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_delete_policy', tbl);

    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (org_id = (SELECT public.get_user_org_id()))',
      tbl || '_select_policy', tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (org_id = (SELECT public.get_user_org_id()) AND (SELECT public.get_user_role()) IN (''owner'', ''admin''))',
      tbl || '_insert_policy', tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (org_id = (SELECT public.get_user_org_id()) AND (SELECT public.get_user_role()) IN (''owner'', ''admin'')) WITH CHECK (org_id = (SELECT public.get_user_org_id()) AND (SELECT public.get_user_role()) IN (''owner'', ''admin''))',
      tbl || '_update_policy', tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (org_id = (SELECT public.get_user_org_id()) AND (SELECT public.get_user_role()) IN (''owner'', ''admin''))',
      tbl || '_delete_policy', tbl
    );
  END LOOP;
END $$;

--    Operational tables: SELECT for org members; writes for owner/admin/member (blocks viewer).
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'customers',
    'health_scores',
    'events',
    'alerts',
    'retention_actions',
    'tasks',
    'playbooks',
    'jobs'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_policy', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_select_policy', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_insert_policy', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_update_policy', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_delete_policy', tbl);

    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (org_id = (SELECT public.get_user_org_id()))',
      tbl || '_select_policy', tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (org_id = (SELECT public.get_user_org_id()) AND (SELECT public.get_user_role()) IN (''owner'', ''admin'', ''member''))',
      tbl || '_insert_policy', tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (org_id = (SELECT public.get_user_org_id()) AND (SELECT public.get_user_role()) IN (''owner'', ''admin'', ''member'')) WITH CHECK (org_id = (SELECT public.get_user_org_id()) AND (SELECT public.get_user_role()) IN (''owner'', ''admin'', ''member''))',
      tbl || '_update_policy', tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (org_id = (SELECT public.get_user_org_id()) AND (SELECT public.get_user_role()) IN (''owner'', ''admin'', ''member''))',
      tbl || '_delete_policy', tbl
    );
  END LOOP;
END $$;

--    groq_usage: read-only for authenticated org members (backend writes via service role/DATABASE_URL).
DROP POLICY IF EXISTS groq_usage_policy ON public.groq_usage;
DROP POLICY IF EXISTS groq_usage_select_policy ON public.groq_usage;
CREATE POLICY groq_usage_select_policy ON public.groq_usage
  FOR SELECT TO authenticated
  USING (org_id = (SELECT public.get_user_org_id()));

-- 4. Restore missing repo CHECK constraints & non-negative MRR guard
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE public.users ADD CONSTRAINT users_role_check
  CHECK (role = ANY (ARRAY['owner', 'admin', 'member', 'viewer']));

ALTER TABLE public.customers DROP CONSTRAINT IF EXISTS customers_mrr_non_negative_check;
ALTER TABLE public.customers ADD CONSTRAINT customers_mrr_non_negative_check
  CHECK (mrr >= 0);

ALTER TABLE public.health_scores DROP CONSTRAINT IF EXISTS health_scores_score_check;
ALTER TABLE public.health_scores ADD CONSTRAINT health_scores_score_check
  CHECK (score >= 0 AND score <= 100);

ALTER TABLE public.health_scores DROP CONSTRAINT IF EXISTS health_scores_churn_probability_check;
ALTER TABLE public.health_scores ADD CONSTRAINT health_scores_churn_probability_check
  CHECK (churn_probability >= 0.00 AND churn_probability <= 1.00);

ALTER TABLE public.health_scores DROP CONSTRAINT IF EXISTS health_scores_risk_tier_check;
ALTER TABLE public.health_scores ADD CONSTRAINT health_scores_risk_tier_check
  CHECK (risk_tier = ANY (ARRAY['low', 'medium', 'high', 'critical']));

ALTER TABLE public.health_scores DROP CONSTRAINT IF EXISTS health_scores_confidence_check;
ALTER TABLE public.health_scores ADD CONSTRAINT health_scores_confidence_check
  CHECK (confidence >= 0.00 AND confidence <= 1.00);

ALTER TABLE public.alerts DROP CONSTRAINT IF EXISTS alerts_score_at_trigger_check;
ALTER TABLE public.alerts ADD CONSTRAINT alerts_score_at_trigger_check
  CHECK (score_at_trigger >= 0 AND score_at_trigger <= 100);

ALTER TABLE public.alert_configs DROP CONSTRAINT IF EXISTS alert_configs_threshold_check;
ALTER TABLE public.alert_configs ADD CONSTRAINT alert_configs_threshold_check
  CHECK (threshold >= 0 AND threshold <= 100);

ALTER TABLE public.groq_usage DROP CONSTRAINT IF EXISTS groq_usage_tokens_used_check;
ALTER TABLE public.groq_usage ADD CONSTRAINT groq_usage_tokens_used_check
  CHECK (tokens_used >= 0);

ALTER TABLE public.jobs DROP CONSTRAINT IF EXISTS jobs_status_check;
ALTER TABLE public.jobs ADD CONSTRAINT jobs_status_check
  CHECK (status = ANY (ARRAY['queued', 'processing', 'completed', 'failed']));

-- 5. Add missing UNIQUE constraints for tenant integrity & atomic upserts
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customers_id_org_id_unique') THEN
    ALTER TABLE public.customers ADD CONSTRAINT customers_id_org_id_unique UNIQUE (id, org_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customers_org_id_email_unique') THEN
    ALTER TABLE public.customers ADD CONSTRAINT customers_org_id_email_unique UNIQUE (org_id, email);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'integrations_org_id_provider_unique') THEN
    ALTER TABLE public.integrations ADD CONSTRAINT integrations_org_id_provider_unique UNIQUE (org_id, provider);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'roi_aggregates_org_id_month_unique') THEN
    ALTER TABLE public.roi_aggregates ADD CONSTRAINT roi_aggregates_org_id_month_unique UNIQUE (org_id, month);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'email_templates_org_id_name_unique') THEN
    ALTER TABLE public.email_templates ADD CONSTRAINT email_templates_org_id_name_unique UNIQUE (org_id, name);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invites_token_unique') THEN
    ALTER TABLE public.invites ADD CONSTRAINT invites_token_unique UNIQUE (token);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS invites_org_email_pending_unique
  ON public.invites (org_id, lower(email))
  WHERE status = 'pending';

-- 6. Composite tenant foreign keys (prevents referencing another org's customer_id)
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'health_scores',
    'events',
    'alerts',
    'retention_actions',
    'tasks'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT IF EXISTS %I', tbl, tbl || '_customer_org_fk');
    EXECUTE format(
      'ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (customer_id, org_id) REFERENCES public.customers(id, org_id) ON DELETE CASCADE',
      tbl, tbl || '_customer_org_fk'
    );
  END LOOP;
END $$;

-- 7. Targeted composite indexes for hot query paths
CREATE INDEX IF NOT EXISTS idx_health_scores_org_customer_scored_at
  ON public.health_scores (org_id, customer_id, scored_at DESC);

CREATE INDEX IF NOT EXISTS idx_events_org_customer_occurred_at
  ON public.events (org_id, customer_id, occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_jobs_status_created_at
  ON public.jobs (status, created_at);
