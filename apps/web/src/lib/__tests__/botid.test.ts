import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const mockCheckBotId = vi.fn();

vi.mock('botid/server', () => ({
  checkBotId: (...args: any[]) => mockCheckBotId(...args),
}));

// Keep heavy DB/auth modules out of unit test module graph while exercising route BotID guards
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
  createAdminClient: vi.fn(),
}));
vi.mock('@/lib/guestUser', () => ({
  getGuestDemoEmail: vi.fn(() => 'guest@example.com'),
  resolveAndSyncGuestUser: vi.fn(),
}));
vi.mock('@/lib/seedGuestWorkspace', () => ({
  seedGuestWorkspace: vi.fn(),
}));

import { verifyBotRequest } from '../botid';
import { PROTECTED_BOTID_ROUTES } from '../botidRoutes';
import { POST as contactPost } from '@/app/api/contact/route';
import { POST as chatPost } from '@/app/api/chat/route';
import { POST as guestPost } from '@/app/api/auth/guest/route';
import { completeOnboarding } from '@/app/onboarding/actions';

describe('Vercel BotID integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckBotId.mockResolvedValue({ isBot: false, isHuman: true, bypassed: true });
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('VERCEL', '');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('registers all sensitive frontend POST routes and server actions', () => {
    expect(PROTECTED_BOTID_ROUTES).toEqual([
      { path: '/api/auth/guest', method: 'POST' },
      { path: '/api/chat', method: 'POST' },
      { path: '/api/contact', method: 'POST' },
      { path: '/onboarding', method: 'POST' },
    ]);
  });

  it('bypasses cleanly when running in production outside Vercel', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('VERCEL', '');

    const result = await verifyBotRequest();
    expect(result).toEqual({ isBot: false });
    expect(mockCheckBotId).not.toHaveBeenCalled();
  });

  it('calls checkBotId and fails closed on Vercel production errors', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('VERCEL', '1');
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    mockCheckBotId.mockResolvedValueOnce({ isBot: true, isHuman: false });
    expect(await verifyBotRequest()).toEqual({ isBot: true });

    mockCheckBotId.mockRejectedValueOnce(new Error('VERCEL_OIDC_TOKEN missing'));
    expect(await verifyBotRequest()).toEqual({ isBot: true });
    errSpy.mockRestore();
  });

  it('blocks bot requests across protected API routes and onboarding action', async () => {
    mockCheckBotId.mockResolvedValue({ isBot: true, isHuman: false });

    const contactRes = await contactPost(
      new Request('http://localhost/api/contact', {
        method: 'POST',
        body: JSON.stringify({ email: 'a@b.com', message: 'Hello world' }),
      }),
    );
    expect(contactRes.status).toBe(403);

    const chatRes = await chatPost(
      new Request('http://localhost/api/chat', {
        method: 'POST',
        body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }),
      }),
    );
    expect(chatRes.status).toBe(403);

    const guestRes = await guestPost(
      new NextRequest('http://localhost/api/auth/guest', { method: 'POST' }),
    );
    expect(guestRes.status).toBe(403);

    const onboardingRes = await completeOnboarding({
      orgName: 'Bot Org',
      teamSize: '1-10',
      productCategory: 'B2B',
      integration: 'csv',
      teamEmails: [],
    });
    expect(onboardingRes.success).toBe(false);
    expect(onboardingRes.error).toMatch(/Automated requests/i);
  });
});
