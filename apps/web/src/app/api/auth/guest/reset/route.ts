import crypto from 'crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { createAdminClient } from '@/lib/supabase/server';
import { getGuestDemoEmail, resolveAndSyncGuestUser } from '@/lib/guestUser';
import { seedGuestWorkspace } from '@/lib/seedGuestWorkspace';

export const dynamic = 'force-dynamic';

function isValidSecret(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Operator-only destructive reset for the shared guest demo workspace.
 * Protected by the x-reset-secret header matched against GUEST_RESET_SECRET.
 * Not called by any UI.
 */
export async function POST(request: NextRequest) {
  const expectedSecret = process.env.GUEST_RESET_SECRET;
  if (!expectedSecret || !expectedSecret.trim()) {
    return NextResponse.json(
      {
        success: false,
        error: 'Server misconfiguration: GUEST_RESET_SECRET environment variable is not set.',
        code: 'MISSING_GUEST_RESET_SECRET',
      },
      { status: 503 },
    );
  }

  const providedSecret = request.headers.get('x-reset-secret') || '';
  if (!providedSecret || !isValidSecret(providedSecret, expectedSecret)) {
    return NextResponse.json(
      {
        success: false,
        error: 'Unauthorized',
        code: 'UNAUTHORIZED',
      },
      { status: 401 },
    );
  }

  const guestEmail = getGuestDemoEmail();
  const guestPassword = process.env.GUEST_DEMO_PASSWORD;
  if (!guestPassword || !guestPassword.trim()) {
    return NextResponse.json(
      {
        success: false,
        error: 'Server misconfiguration: GUEST_DEMO_PASSWORD environment variable is not set.',
        code: 'MISSING_GUEST_DEMO_PASSWORD',
      },
      { status: 500 },
    );
  }

  try {
    const adminSupabase = createAdminClient();
    const guestUserId = await resolveAndSyncGuestUser(adminSupabase, guestEmail, guestPassword);
    const seedResult = await seedGuestWorkspace(adminSupabase, guestUserId, true);

    return NextResponse.json({
      success: true,
      org_id: seedResult.orgId,
      seeded: seedResult.seeded,
      customer_count: seedResult.customerCount,
    });
  } catch (err: unknown) {
    console.error('[GuestAuthReset] Failed to reset guest workspace:', err);
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      {
        success: false,
        error: msg || 'Failed to reset guest workspace',
        code: 'RESET_FAILED',
      },
      { status: 500 },
    );
  }
}
