export type GuestSessionResult =
  | { success: true; org_id?: string; seeded?: boolean; customer_count?: number }
  | { success: false; error: string };

const MAX_ATTEMPTS = 3;
const REQUEST_TIMEOUT_MS = 20_000;

/**
 * Starts a non-destructive guest demo session via POST /api/auth/guest.
 * Auth cookies are set server-side by the route handler; no credentials ever touch the browser.
 */
export async function startGuestSession(
  onStatus?: (message: string) => void,
): Promise<GuestSessionResult> {
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      if (attempt > 1) {
        onStatus?.(`Database is waking up... retrying connection (${attempt}/${MAX_ATTEMPTS})...`);
      }

      const res = await fetch('/api/auth/guest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      const data = await res.json().catch(() => ({}));

      if (!res.ok || !data.success) {
        const message =
          data.error || `Server returned ${res.status}: ${res.statusText || 'Unknown error'}`;
        // Do not retry non-transient client errors (e.g. 429 rate limit) or misconfiguration (500)
        if (
          res.status === 429 ||
          res.status === 400 ||
          res.status === 401 ||
          res.status === 403 ||
          res.status === 500
        ) {
          return { success: false, error: message };
        }
        throw new Error(message);
      }

      return {
        success: true,
        org_id: data.org_id,
        seeded: data.seeded,
        customer_count: data.customer_count,
      };
    } catch (err: unknown) {
      clearTimeout(timeoutId);
      const errorObj = err instanceof Error ? err : new Error(String(err));
      lastError =
        errorObj.name === 'AbortError'
          ? new Error('Request timed out while server was waking up (20s limit).')
          : errorObj;

      console.warn(`[GuestLogin] Attempt ${attempt} failed:`, lastError.message);

      if (attempt < MAX_ATTEMPTS) {
        const delay = attempt * 2000;
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  }

  return {
    success: false,
    error:
      lastError?.message ||
      'Unable to initialize guest session. The cloud database may be paused or waking up.',
  };
}
