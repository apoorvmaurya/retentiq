-- =============================================================================
-- Cleanup Script (MANUAL REVIEW ONLY — outside supabase/migrations/)
-- File: supabase/cleanup/20261229_orphan_cleanup.sql
-- Purpose: Inspect orphaned auth.users rows and leftover test organizations.
-- Safety: All DELETE statements are commented out and explicitly exclude
--         slug = 'acme-sample-workspace' and 'guest.recruiter@retentiq.io'.
--         Delete public.users rows before auth.users rows.
-- =============================================================================

-- 1. Inspect every auth.users row with no matching public.users row
SELECT
  a.id,
  a.email,
  a.created_at,
  a.last_sign_in_at
FROM auth.users a
LEFT JOIN public.users u ON u.id = a.id
WHERE u.id IS NULL
ORDER BY a.created_at;

-- 2. Inspect leftover test organizations (and all orgs for comparison)
SELECT
  o.id,
  o.name,
  o.slug,
  o.created_at,
  count(DISTINCT u.id) AS member_count,
  count(DISTINCT c.id) AS customer_count
FROM public.organizations o
LEFT JOIN public.users u ON u.org_id = o.id
LEFT JOIN public.customers c ON c.org_id = o.id
GROUP BY o.id, o.name, o.slug, o.created_at
ORDER BY o.created_at;

-- =============================================================================
-- COMMENTED-OUT DELETES — DO NOT RUN UNTIL ROWS ARE EXPLICITLY APPROVED
-- =============================================================================

-- Always delete any public.users rows referencing a target org/user BEFORE auth.users:
-- BEGIN;
--
-- -- Example A: Delete explicitly selected public.users rows (excluding guest demo)
-- -- DELETE FROM public.users
-- -- WHERE id IN ('<USER_UUID_HERE>')
-- --   AND email <> 'guest.recruiter@retentiq.io'
-- --   AND org_id NOT IN (
-- --     SELECT id FROM public.organizations WHERE slug = 'acme-sample-workspace'
-- --   );
--
-- -- Example B: Delete explicitly selected orphaned auth.users rows (excluding guest demo)
-- -- DELETE FROM auth.users
-- -- WHERE id IN ('<ORPHAN_AUTH_USER_UUID_HERE>')
-- --   AND email <> 'guest.recruiter@retentiq.io'
-- --   AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.users.id);
--
-- -- Example C: Delete explicitly selected leftover test organizations (cascades customers/events/etc.)
-- -- DELETE FROM public.organizations
-- -- WHERE slug IN ('another-org-slug', 'test-org-slug-test')
-- --   AND slug <> 'acme-sample-workspace'
-- --   AND NOT EXISTS (
-- --     SELECT 1 FROM public.users u
-- --     WHERE u.org_id = organizations.id
-- --       AND u.email = 'guest.recruiter@retentiq.io'
-- --   );
--
-- COMMIT;
