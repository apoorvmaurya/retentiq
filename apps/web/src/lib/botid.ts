import { checkBotId } from 'botid/server';

/**
 * Verifies interactive frontend requests with Vercel BotID on Vercel deployments.
 * Self-hosted/Docker runs outside Vercel lack VERCEL_OIDC_TOKEN and bypass cleanly;
 * local dev/test delegates to checkBotId()'s built-in development handling.
 */
export async function verifyBotRequest(): Promise<{ isBot: boolean }> {
  if (process.env.NODE_ENV === 'production' && process.env.VERCEL !== '1') {
    return { isBot: false };
  }

  try {
    const result = await checkBotId();
    return { isBot: Boolean(result?.isBot) };
  } catch (err) {
    console.error('[BotID] Verification error:', err);
    return { isBot: true };
  }
}
