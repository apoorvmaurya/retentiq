import { createClient } from './supabase/client';

/**
 * Centrally managed and optimized fetch utility for calling the Express API.
 * Automatically injects the Supabase JWT access token for authentication.
 * Includes cold-start event broadcasting and transient retry capability.
 */
export async function fetchFromApi(
  endpoint: string,
  options: RequestInit = {},
  retries = 0,
  timeoutMs = 30_000,
): Promise<any> {
  const supabase = createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const token = session?.access_token;

  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const headers: Record<string, string> = {
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...(options.headers as any),
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  let baseUrl = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api').replace(
    /\/+$/,
    '',
  );
  if (!baseUrl.endsWith('/api')) {
    baseUrl = `${baseUrl}/api`;
  }

  const normalizedEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const method = (options.method || 'GET').toUpperCase();
  const isIdempotent = method === 'GET' || method === 'HEAD';

  let slowTimer: NodeJS.Timeout | null = null;
  if (typeof window !== 'undefined' && retries === 0) {
    slowTimer = setTimeout(() => {
      window.dispatchEvent(new CustomEvent('retentiq-db-slow-query', { detail: { endpoint } }));
    }, 2500);
  }

  const controller = !options.signal ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const response = await fetch(`${baseUrl}${normalizedEndpoint}`, {
      ...options,
      signal: options.signal ?? controller?.signal,
      headers,
    });

    if (!response.ok) {
      // Retry gateway cold-start errors once only for idempotent requests
      if (
        isIdempotent &&
        (response.status === 502 || response.status === 503 || response.status === 504) &&
        retries < 1 &&
        process.env.NODE_ENV !== 'test'
      ) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        return fetchFromApi(endpoint, options, retries + 1, timeoutMs);
      }
      let message = `API error: ${response.status}`;
      let code: string | undefined;
      try {
        const errBody = await response.json();
        if (errBody?.error && typeof errBody.error === 'string') {
          message = errBody.error;
        }
        if (errBody?.code && typeof errBody.code === 'string') {
          code = errBody.code;
        }
      } catch {
        // Ignore non-JSON error body
      }
      const err = new Error(message) as Error & { code?: string; status?: number };
      err.status = response.status;
      if (code) err.code = code;
      throw err;
    }
    return response.json();
  } catch (err: any) {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('retentiq-db-query-error', { detail: { endpoint, error: err.message } }),
      );
    }
    throw err;
  } finally {
    if (slowTimer) {
      clearTimeout(slowTimer);
    }
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
  }
}
