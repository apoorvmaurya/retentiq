import crypto from 'crypto';
import { describe, expect, it } from 'vitest';
import {
  hashInviteToken,
  isValidSlackWebhookUrl,
  isValidUuid,
  redactLogUrl,
  verifyHmacSignature,
} from '../security.js';
import { decrypt, encrypt, isEncrypted } from '../crypto.js';

describe('security helpers', () => {
  it('validates Slack webhook URLs strictly', () => {
    expect(isValidSlackWebhookUrl('https://hooks.slack.com/services/T00/B00/XXXX')).toBe(true);
    expect(isValidSlackWebhookUrl('https://hooks.gov.slack.com/services/T00/B00/XXXX')).toBe(true);
    expect(isValidSlackWebhookUrl('http://hooks.slack.com/services/T00/B00/XXXX')).toBe(false);
    expect(isValidSlackWebhookUrl('https://evil.example/services/T00/B00/XXXX')).toBe(false);
    expect(isValidSlackWebhookUrl('https://hooks.slack.com/other/path')).toBe(false);
    expect(isValidSlackWebhookUrl('http://169.254.169.254/latest/meta-data/')).toBe(false);
  });

  it('redacts invite accept tokens in log URLs', () => {
    expect(redactLogUrl('/api/users/invites/accept/12345-secret-token')).toBe(
      '/api/users/invites/accept/[REDACTED]',
    );
    expect(redactLogUrl('/api/customers?page=1')).toBe('/api/customers?page=1');
  });

  it('validates UUIDs and hashes invite tokens deterministically', () => {
    expect(isValidUuid('550e8400-e29b-41d4-a716-446655440000')).toBe(true);
    expect(isValidUuid('not-a-uuid')).toBe(false);
    expect(hashInviteToken('abc')).toBe(hashInviteToken('abc'));
    expect(hashInviteToken('abc')).not.toBe('abc');
    expect(hashInviteToken('abc')).toHaveLength(64);
  });

  it('verifies HMAC signatures in constant time', () => {
    const body = Buffer.from('{"hello":"world"}');
    const secret = 'test-secret';
    const sig = 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex');
    expect(verifyHmacSignature(sig, secret, body, 'sha256', 'sha256=')).toBe(true);
    expect(verifyHmacSignature(sig + '0', secret, body, 'sha256', 'sha256=')).toBe(false);
    expect(verifyHmacSignature(sig, 'wrong', body, 'sha256', 'sha256=')).toBe(false);
  });
});

describe('crypto v2 and fail-closed behavior', () => {
  it('encrypts with v2 random-salt envelope and decrypts cleanly', () => {
    const ct1 = encrypt('sk_live_test_123');
    const ct2 = encrypt('sk_live_test_123');
    expect(ct1.startsWith('v2:')).toBe(true);
    expect(ct1).not.toBe(ct2);
    expect(isEncrypted(ct1)).toBe(true);
    expect(decrypt(ct1)).toBe('sk_live_test_123');
    expect(decrypt(ct2)).toBe('sk_live_test_123');
  });

  it('still decrypts legacy 3-part iv:tag:ct payloads', () => {
    const legacyKey = crypto.scryptSync(
      process.env.ENCRYPTION_KEY || 'dev-only-local-encryption-key-not-for-prod-32b',
      'retentiq-salt',
      32,
    );
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', legacyKey, iv);
    let encrypted = cipher.update('legacy-secret-val', 'utf8', 'hex');
    encrypted += cipher.final('hex');
    const tag = cipher.getAuthTag().toString('hex');
    const legacyPayload = `${iv.toString('hex')}:${tag}:${encrypted}`;
    expect(isEncrypted(legacyPayload)).toBe(true);
    expect(decrypt(legacyPayload)).toBe('legacy-secret-val');
  });

  it('throws on malformed or tampered ciphertext instead of returning plaintext', () => {
    expect(() => decrypt('not-encrypted-plaintext')).toThrow();
    const ct = encrypt('secret-value');
    const tampered = ct.slice(0, -2) + (ct.endsWith('aa') ? 'bb' : 'aa');
    expect(() => decrypt(tampered)).toThrow();
  });
});
