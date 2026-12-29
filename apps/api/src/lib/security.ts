import crypto from 'crypto';

const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

const ALLOWED_SLACK_HOSTS = new Set(['hooks.slack.com', 'hooks.gov.slack.com']);

export function isValidUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

/**
 * Returns the primary frontend origin when NEXT_PUBLIC_APP_URL contains
 * a comma-separated CORS allowlist.
 */
export function getPrimaryAppUrl(): string {
  const raw = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
  const first = raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)[0];
  return (first || 'http://localhost:3000').replace(/\/+$/, '');
}

/**
 * Computes a deterministic SHA-256 hex digest of an invite token so plaintext
 * tokens are never persisted in Postgres.
 */
export function hashInviteToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/**
 * Strictly validates a Slack incoming webhook URL to prevent SSRF.
 * Allows only https://hooks.slack.com/services/... and https://hooks.gov.slack.com/services/...
 */
export function isValidSlackWebhookUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (parsed.port && parsed.port !== '443') return false;
    if (!ALLOWED_SLACK_HOSTS.has(parsed.hostname.toLowerCase())) return false;
    if (!parsed.pathname.startsWith('/services/')) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * Constant-time string comparison for secrets and HMAC signatures.
 */
export function timingSafeEqualStrings(a: string, b: string): boolean {
  const aBuf = Buffer.from(a, 'utf8');
  const bBuf = Buffer.from(b, 'utf8');
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

/**
 * Verifies an HMAC signature against rawBody with constant-time comparison.
 * Accepts optional prefix (e.g. 'sha256=', 'sha1=').
 */
export function verifyHmacSignature(
  headerSig: string,
  secret: string,
  rawBody: Buffer,
  algo: 'sha1' | 'sha256',
  prefix = '',
): boolean {
  if (!headerSig || !secret || !rawBody || rawBody.length === 0) return false;
  const computed = `${prefix}${crypto.createHmac(algo, secret).update(rawBody).digest('hex')}`;
  return timingSafeEqualStrings(headerSig, computed);
}

/**
 * Sanitizes a request path for HTTP logging so sensitive tokens in paths
 * (such as invite accept tokens) are never written to logs.
 */
export function redactLogUrl(url: string): string {
  return url.replace(/(\/users\/invites\/accept\/)[^/?#]+/i, '$1[REDACTED]');
}
