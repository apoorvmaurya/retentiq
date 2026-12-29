-- =============================================================================
-- Migration: 20261229000100_rls_hardening.sql
-- Purpose: Fix audit finding C2 (RLS privilege escalation, SECURITY DEFINER
--          lockdown, role-gated sensitive tables, anon revoke + keep_alive RPC,
--          per-row initplan optimization).
-- Target: Supabase project hcbihthxmzgivzyjpnzo (Postgres 17.6)
-- Note: Idempotent. Do not run `supabase db reset` against hosted prod.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Helper SECURITY DEFINER functions (get_user_org_id, get_user_role, keep_alive)
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_user_org_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT org_id FROM public.users WHERE id = (SELECT auth.uid());
$$;

CREATE OR REPLACE FUNCTION public.get_user_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.users WHERE id = (SELECT auth.uid());
$$;

CREATE OR REPLACE FUNCTION public.keep_alive()
RETURNS integer
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT count(*)::int FROM public.organizations;
$$;

-- Trigger function preventing client-role modification of role, org_id, or id
CREATE OR REPLACE FUNCTION public.prevent_user_privilege_escalation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND (
    NEW.role IS DISTINCT FROM OLD.role
    OR NEW.org_id IS DISTINCT FROM OLD.org_id
    OR NEW.id IS DISTINCT FROM OLD.id
  ) THEN
    RAISE EXCEPTION 'Cannot modify org_id or role directly'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

-- Lock down ALL public SECURITY DEFINER functions (including rls_auto_enable()
-- which exists on the hosted project outside repo migrations).
DO $$
DECLARE
  fn record;
BEGIN
  FOR fn IN
    SELECT p.oid, p.oid::regprocedure AS sig, p.proname
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.prosecdef
    ORDER BY p.proname, p.oid
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', fn.sig);

    IF fn.proname IN ('get_user_org_id', 'get_user_role') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn.sig);
      RAISE NOTICE 'Hardened SECURITY DEFINER function % (revoked PUBLIC/anon; granted authenticated/service_role)', fn.sig;
    ELSIF fn.proname = 'keep_alive' THEN
      -- keep_alive is intentionally callable by anon ONLY for the keep-alive workflow
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM authenticated', fn.sig);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon', fn.sig);
      RAISE NOTICE 'Hardened SECURITY DEFINER function % (revoked PUBLIC/authenticated; granted anon only)', fn.sig;
    ELSE
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM authenticated', fn.sig);
      RAISE NOTICE 'Hardened SECURITY DEFINER function % (revoked PUBLIC/anon/authenticated)', fn.sig;
    END IF;
  END LOOP;
END;
$$;

-- -----------------------------------------------------------------------------
-- 2. Stop public.users privilege escalation (RLS + column grants + trigger)
-- -----------------------------------------------------------------------------

DROP POLICY IF EXISTS users_self_policy ON public.users;
DROP POLICY IF EXISTS users_update_own_profile ON public.users;
DROP POLICY IF EXISTS users_select_policy ON public.users;

CREATE POLICY users_select_policy
  ON public.users
  FOR SELECT
  TO authenticated
  USING (org_id = (SELECT public.get_user_org_id()));

CREATE POLICY users_update_own_profile
  ON public.users
  FOR UPDATE
  TO authenticated
  USING (id = (SELECT auth.uid()))
  WITH CHECK (id = (SELECT auth.uid()));

-- No INSERT or DELETE policy on public.users (all writes go via service_role / API).
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.users FROM authenticated, anon;
GRANT UPDATE (name, avatar_url) ON public.users TO authenticated;

DROP TRIGGER IF EXISTS trg_prevent_user_escalation ON public.users;
CREATE TRIGGER trg_prevent_user_escalation
  BEFORE UPDATE ON public.users
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_user_privilege_escalation();

-- -----------------------------------------------------------------------------
-- 3. Stop viewers/members from updating or deleting public.organizations
-- -----------------------------------------------------------------------------

DROP POLICY IF EXISTS org_select_policy ON public.organizations;
DROP POLICY IF EXISTS org_write_policy ON public.organizations;
DROP POLICY IF EXISTS org_update_policy ON public.organizations;
DROP POLICY IF EXISTS org_delete_policy ON public.organizations;

CREATE POLICY org_select_policy
  ON public.organizations
  FOR SELECT
  TO authenticated
  USING (id = (SELECT public.get_user_org_id()));

CREATE POLICY org_update_policy
  ON public.organizations
  FOR UPDATE
  TO authenticated
  USING (id = (SELECT public.get_user_org_id()))
  WITH CHECK (
    id = (SELECT public.get_user_org_id())
    AND (SELECT public.get_user_role()) IN ('owner', 'admin')
  );

CREATE POLICY org_delete_policy
  ON public.organizations
  FOR DELETE
  TO authenticated
  USING (
    id = (SELECT public.get_user_org_id())
    AND (SELECT public.get_user_role()) = 'owner'
  );

-- -----------------------------------------------------------------------------
-- 4. Gate sensitive tables (invites, integrations) by role
-- -----------------------------------------------------------------------------

-- public.invites
DROP POLICY IF EXISTS invites_policy ON public.invites;
DROP POLICY IF EXISTS invites_select_policy ON public.invites;
DROP POLICY IF EXISTS invites_insert_policy ON public.invites;
DROP POLICY IF EXISTS invites_update_policy ON public.invites;
DROP POLICY IF EXISTS invites_delete_policy ON public.invites;

CREATE POLICY invites_select_policy
  ON public.invites
  FOR SELECT
  TO authenticated
  USING (org_id = (SELECT public.get_user_org_id()));

CREATE POLICY invites_insert_policy
  ON public.invites
  FOR INSERT
  TO authenticated
  WITH CHECK (
    org_id = (SELECT public.get_user_org_id())
    AND (SELECT public.get_user_role()) IN ('owner', 'admin')
  );

CREATE POLICY invites_update_policy
  ON public.invites
  FOR UPDATE
  TO authenticated
  USING (
    org_id = (SELECT public.get_user_org_id())
    AND (SELECT public.get_user_role()) IN ('owner', 'admin')
  )
  WITH CHECK (
    org_id = (SELECT public.get_user_org_id())
    AND (SELECT public.get_user_role()) IN ('owner', 'admin')
  );

CREATE POLICY invites_delete_policy
  ON public.invites
  FOR DELETE
  TO authenticated
  USING (
    org_id = (SELECT public.get_user_org_id())
    AND (SELECT public.get_user_role()) IN ('owner', 'admin')
  );

-- public.integrations
DROP POLICY IF EXISTS integrations_policy ON public.integrations;
DROP POLICY IF EXISTS integrations_select_policy ON public.integrations;
DROP POLICY IF EXISTS integrations_insert_policy ON public.integrations;
DROP POLICY IF EXISTS integrations_update_policy ON public.integrations;
DROP POLICY IF EXISTS integrations_delete_policy ON public.integrations;

CREATE POLICY integrations_select_policy
  ON public.integrations
  FOR SELECT
  TO authenticated
  USING (org_id = (SELECT public.get_user_org_id()));

CREATE POLICY integrations_insert_policy
  ON public.integrations
  FOR INSERT
  TO authenticated
  WITH CHECK (
    org_id = (SELECT public.get_user_org_id())
    AND (SELECT public.get_user_role()) IN ('owner', 'admin')
  );

CREATE POLICY integrations_update_policy
  ON public.integrations
  FOR UPDATE
  TO authenticated
  USING (
    org_id = (SELECT public.get_user_org_id())
    AND (SELECT public.get_user_role()) IN ('owner', 'admin')
  )
  WITH CHECK (
    org_id = (SELECT public.get_user_org_id())
    AND (SELECT public.get_user_role()) IN ('owner', 'admin')
  );

CREATE POLICY integrations_delete_policy
  ON public.integrations
  FOR DELETE
  TO authenticated
  USING (
    org_id = (SELECT public.get_user_org_id())
    AND (SELECT public.get_user_role()) IN ('owner', 'admin')
  );

-- -----------------------------------------------------------------------------
-- 5. Per-row initplan optimization on all remaining org-scoped policies
-- -----------------------------------------------------------------------------

DROP POLICY IF EXISTS alert_configs_policy ON public.alert_configs;
CREATE POLICY alert_configs_policy
  ON public.alert_configs
  FOR ALL
  TO authenticated
  USING (org_id = (SELECT public.get_user_org_id()))
  WITH CHECK (org_id = (SELECT public.get_user_org_id()));

DROP POLICY IF EXISTS alert_rules_policy ON public.alert_rules;
CREATE POLICY alert_rules_policy
  ON public.alert_rules
  FOR ALL
  TO authenticated
  USING (org_id = (SELECT public.get_user_org_id()))
  WITH CHECK (org_id = (SELECT public.get_user_org_id()));

DROP POLICY IF EXISTS alerts_policy ON public.alerts;
CREATE POLICY alerts_policy
  ON public.alerts
  FOR ALL
  TO authenticated
  USING (org_id = (SELECT public.get_user_org_id()))
  WITH CHECK (org_id = (SELECT public.get_user_org_id()));

DROP POLICY IF EXISTS customers_policy ON public.customers;
CREATE POLICY customers_policy
  ON public.customers
  FOR ALL
  TO authenticated
  USING (org_id = (SELECT public.get_user_org_id()))
  WITH CHECK (org_id = (SELECT public.get_user_org_id()));

DROP POLICY IF EXISTS email_templates_policy ON public.email_templates;
CREATE POLICY email_templates_policy
  ON public.email_templates
  FOR ALL
  TO authenticated
  USING (org_id = (SELECT public.get_user_org_id()))
  WITH CHECK (org_id = (SELECT public.get_user_org_id()));

DROP POLICY IF EXISTS events_policy ON public.events;
CREATE POLICY events_policy
  ON public.events
  FOR ALL
  TO authenticated
  USING (org_id = (SELECT public.get_user_org_id()))
  WITH CHECK (org_id = (SELECT public.get_user_org_id()));

DROP POLICY IF EXISTS groq_usage_policy ON public.groq_usage;
CREATE POLICY groq_usage_policy
  ON public.groq_usage
  FOR ALL
  TO authenticated
  USING (org_id = (SELECT public.get_user_org_id()))
  WITH CHECK (org_id = (SELECT public.get_user_org_id()));

DROP POLICY IF EXISTS health_scores_policy ON public.health_scores;
CREATE POLICY health_scores_policy
  ON public.health_scores
  FOR ALL
  TO authenticated
  USING (org_id = (SELECT public.get_user_org_id()))
  WITH CHECK (org_id = (SELECT public.get_user_org_id()));

DROP POLICY IF EXISTS jobs_policy ON public.jobs;
CREATE POLICY jobs_policy
  ON public.jobs
  FOR ALL
  TO authenticated
  USING (org_id = (SELECT public.get_user_org_id()))
  WITH CHECK (org_id = (SELECT public.get_user_org_id()));

DROP POLICY IF EXISTS playbooks_policy ON public.playbooks;
CREATE POLICY playbooks_policy
  ON public.playbooks
  FOR ALL
  TO authenticated
  USING (org_id = (SELECT public.get_user_org_id()))
  WITH CHECK (org_id = (SELECT public.get_user_org_id()));

DROP POLICY IF EXISTS retention_actions_policy ON public.retention_actions;
CREATE POLICY retention_actions_policy
  ON public.retention_actions
  FOR ALL
  TO authenticated
  USING (org_id = (SELECT public.get_user_org_id()))
  WITH CHECK (org_id = (SELECT public.get_user_org_id()));

DROP POLICY IF EXISTS roi_aggregates_policy ON public.roi_aggregates;
CREATE POLICY roi_aggregates_policy
  ON public.roi_aggregates
  FOR ALL
  TO authenticated
  USING (org_id = (SELECT public.get_user_org_id()))
  WITH CHECK (org_id = (SELECT public.get_user_org_id()));

DROP POLICY IF EXISTS score_weights_policy ON public.score_weights;
CREATE POLICY score_weights_policy
  ON public.score_weights
  FOR ALL
  TO authenticated
  USING (org_id = (SELECT public.get_user_org_id()))
  WITH CHECK (org_id = (SELECT public.get_user_org_id()));

DROP POLICY IF EXISTS tasks_policy ON public.tasks;
CREATE POLICY tasks_policy
  ON public.tasks
  FOR ALL
  TO authenticated
  USING (org_id = (SELECT public.get_user_org_id()))
  WITH CHECK (org_id = (SELECT public.get_user_org_id()));

-- -----------------------------------------------------------------------------
-- 6. Revoke anon from the public data plane (tables & sequences)
-- -----------------------------------------------------------------------------

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon;
