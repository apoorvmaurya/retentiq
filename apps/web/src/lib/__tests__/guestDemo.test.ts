import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { startGuestSession } from '../guestDemo';

describe('startGuestSession', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.useFakeTimers();
    global.fetch = vi.fn();
  });

  afterEach(() => {
    vi.useRealTimers();
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('calls POST /api/auth/guest without reset flag and returns success', async () => {
    const mockFetch = vi.mocked(global.fetch);
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        org_id: 'org-123',
        seeded: false,
        customer_count: 50,
      }),
    } as Response);

    const result = await startGuestSession();
    expect(result).toEqual({
      success: true,
      org_id: 'org-123',
      seeded: false,
      customer_count: 50,
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch).toHaveBeenCalledWith(
      '/api/auth/guest',
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: expect.any(AbortSignal),
      }),
    );
  });

  it('does not retry on 429 rate limit responses', async () => {
    const mockFetch = vi.mocked(global.fetch);
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 429,
      statusText: 'Too Many Requests',
      json: async () => ({ success: false, error: 'Too many guest login attempts.' }),
    } as Response);

    const result = await startGuestSession();
    expect(result).toEqual({ success: false, error: 'Too many guest login attempts.' });
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('retries transient failures with backoff up to 3 attempts', async () => {
    const mockFetch = vi.mocked(global.fetch);
    const statuses: string[] = [];
    mockFetch.mockRejectedValueOnce(new Error('network blip')).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ success: true, org_id: 'org-1', seeded: false, customer_count: 50 }),
    } as Response);

    const promise = startGuestSession((msg) => statuses.push(msg));
    await vi.runAllTimersAsync();
    const result = await promise;

    expect(result.success).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(statuses[0]).toContain('2/3');
  });
});
