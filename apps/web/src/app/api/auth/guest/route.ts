import { NextResponse, type NextRequest } from 'next/server';
import { createAdminClient, createClient } from '@/lib/supabase/server';
import { getGuestDemoEmail, resolveAndSyncGuestUser } from '@/lib/guestUser';
import { seedGuestWorkspace } from '@/lib/seedGuestWorkspace';
import { verifyBotRequest } from '@/lib/botid';

export const dynamic = 'force-dynamic';

const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const RATE_LIMIT_MAX_REQUESTS = 6;

// Note: On Vercel serverless this rate-limit map is per-instance and therefore best-effort.
const ipRequestTimestamps = new Map<string, number[]>();

interface InitSeedResult {
  orgId: string | null;
  seeded: boolean;
  customerCount: number | null;
}

// Module-level in-flight promise so concurrent clicks share a single user-sync + seed run.
let inFlightSeedPromise: Promise<InitSeedResult> | null = null;

function getClientIp(request: NextRequest): string {
  const vercelIp = request.headers.get('x-vercel-forwarded-for');
  if (vercelIp) {
    return vercelIp.split(',')[0].trim();
  }
  const realIp = request.headers.get('x-real-ip')?.trim();
  if (realIp) {
    return realIp;
  }
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    return forwarded.split(',')[0].trim();
  }
  return 'unknown';
}

function checkRateLimit(ip: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - RATE_LIMIT_WINDOW_MS;

  // Prune stale entries across all tracked IPs on each call to prevent unbounded growth
  for (const [key, timestamps] of ipRequestTimestamps.entries()) {
    const fresh = timestamps.filter((t) => t > cutoff);
    if (fresh.length === 0) {
      ipRequestTimestamps.delete(key);
    } else {
      ipRequestTimestamps.set(key, fresh);
    }
  }

  const current = ipRequestTimestamps.get(ip) ?? [];
  if (current.length >= RATE_LIMIT_MAX_REQUESTS) {
    const oldest = current[0];
    const retryAfterSec = Math.max(1, Math.ceil((oldest + RATE_LIMIT_WINDOW_MS - now) / 1000));
    return { allowed: false, retryAfterSec };
  }

  current.push(now);
  ipRequestTimestamps.set(ip, current);
  return { allowed: true, retryAfterSec: 0 };
}

function isPausedError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes('fetch failed') ||
    lower.includes('fetcherror') ||
    lower.includes('timeout') ||
    lower.includes('econnrefused') ||
    lower.includes('econnreset') ||
    lower.includes('503') ||
    lower.includes('paused') ||
    lower.includes('inactive')
  );
}

/**
 * Non-destructive guest demo initializer.
 * Seeds only when the demo org is missing/under-populated, then signs the caller in
 * server-side via SSR auth cookies. Never accepts reset flags and never returns credentials.
 */
export async function POST(request: NextRequest) {
  const botCheck = await verifyBotRequest();
  if (botCheck.isBot) {
    return NextResponse.json(
      { success: false, error: 'Access denied', code: 'BOT_DETECTED' },
      { status: 403 },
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

  const ip = getClientIp(request);
  const rateCheck = checkRateLimit(ip);
  if (!rateCheck.allowed) {
    return NextResponse.json(
      {
        success: false,
        error: 'Too many guest login attempts. Please wait a few minutes and try again.',
        code: 'RATE_LIMITED',
      },
      {
        status: 429,
        headers: { 'Retry-After': String(rateCheck.retryAfterSec) },
      },
    );
  }

  try {
    const adminSupabase = createAdminClient();

    // Share one resolve/sync/seed pass across concurrent guest requests
    let pending = inFlightSeedPromise;
    if (!pending) {
      pending = (async () => {
        const guestUserId = await resolveAndSyncGuestUser(adminSupabase, guestEmail, guestPassword);
        return seedGuestWorkspace(adminSupabase, guestUserId, false);
      })().finally(() => {
        inFlightSeedPromise = null;
      });
      inFlightSeedPromise = pending;
    }

    const seedResult = await pending;

    // Sign in on the per-request SSR client so auth cookies are set on the response
    const supabase = await createClient();
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email: guestEmail,
      password: guestPassword,
    });

    if (signInError) {
      console.error('[GuestAuth] Server-side sign-in failed:', signInError);
      const paused = isPausedError(signInError.message || '');
      return NextResponse.json(
        {
          success: false,
          error: paused
            ? 'Database is currently paused or inactive. Please retry in a few moments.'
            : 'Unable to authenticate guest demo session. Please retry shortly.',
          code: paused ? 'DB_PAUSED' : 'AUTH_SIGN_IN_FAILED',
        },
        { status: paused ? 503 : 500 },
      );
    }

    return NextResponse.json({
      success: true,
      org_id: seedResult.orgId,
      seeded: seedResult.seeded,
      customer_count: seedResult.customerCount,
    });
  } catch (err: unknown) {
    console.error('[GuestAuth] Exception in guest login route:', err);
    const msg = err instanceof Error ? err.message : String(err);
    const paused = isPausedError(msg);

    return NextResponse.json(
      {
        success: false,
        error: paused
          ? 'Database is currently paused or inactive. Please retry in a few moments.'
          : 'Unable to initialize guest demo session. Please retry shortly.',
        code: paused ? 'DB_PAUSED' : 'INTERNAL_ERROR',
      },
      { status: 503 },
    );
  }
}
