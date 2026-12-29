import crypto from 'crypto';

// List of configuration fields that contain sensitive credentials
export const SENSITIVE_KEYS = [
  'stripeSecretKey',
  'stripeWebhookSecret',
  'mixpanelServiceAccountSecret',
  'intercomClientSecret',
  'intercomAccessToken',
  'hubspotAccessToken',
  'hubspotWebhookSecret',
  'salesforceClientSecret',
  'salesforceWebhookSecret',
  'slackWebhookUrl',
  'segmentWebhookSecret',
];

// Dedicated encryption secret (never falls back to SUPABASE_SERVICE_ROLE_KEY)
const ENCRYPTION_SECRET =
  process.env.ENCRYPTION_KEY ||
  (process.env.NODE_ENV === 'production'
    ? (() => {
        throw new Error('ENCRYPTION_KEY must be set in production');
      })()
    : 'dev-only-local-encryption-key-not-for-prod-32b');

const LEGACY_DERIVED_KEY = crypto.scryptSync(ENCRYPTION_SECRET, 'retentiq-salt', 32);
const ALGORITHM = 'aes-256-gcm';

/**
 * Encrypts a plaintext string using AES-256-GCM with a random per-ciphertext salt.
 * Format: v2:<saltHex>:<ivHex>:<authTagHex>:<ciphertextHex>
 * Fails closed by throwing on encryption errors.
 */
export function encrypt(text: string): string {
  if (!text) return '';
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(ENCRYPTION_SECRET, salt, 32);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

  let encrypted = cipher.update(text, 'utf8', 'hex');
  encrypted += cipher.final('hex');

  const authTag = cipher.getAuthTag().toString('hex');
  return `v2:${salt.toString('hex')}:${iv.toString('hex')}:${authTag}:${encrypted}`;
}

/**
 * Decrypts an AES-256-GCM encrypted string (supports v2 random-salt envelope
 * and legacy 3-part iv:tag:ciphertext format for existing DB rows).
 * Throws on invalid format or authentication failure (fail closed).
 */
export function decrypt(encryptedText: string): string {
  if (!encryptedText) return '';
  const parts = encryptedText.split(':');

  if (parts.length === 5 && parts[0] === 'v2') {
    const [, saltHex, ivHex, authTagHex, ciphertextHex] = parts;
    const salt = Buffer.from(saltHex, 'hex');
    const iv = Buffer.from(ivHex, 'hex');
    const authTag = Buffer.from(authTagHex, 'hex');
    const key = crypto.scryptSync(ENCRYPTION_SECRET, salt, 32);

    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(authTag);

    let decrypted = decipher.update(ciphertextHex, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return decrypted;
  }

  if (parts.length === 3) {
    const [ivHex, authTagHex, ciphertextHex] = parts;
    const iv = Buffer.from(ivHex, 'hex');
    const authTag = Buffer.from(authTagHex, 'hex');

    const decipher = crypto.createDecipheriv(ALGORITHM, LEGACY_DERIVED_KEY, iv);
    decipher.setAuthTag(authTag);

    let decrypted = decipher.update(ciphertextHex, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return decrypted;
  }

  throw new Error('Invalid encrypted payload format');
}

/**
 * Utility to check if a string is encrypted using either the v2 or legacy format
 */
export function isEncrypted(text: string): boolean {
  if (typeof text !== 'string') return false;
  const parts = text.split(':');
  if (
    parts.length === 5 &&
    parts[0] === 'v2' &&
    parts[1].length === 32 &&
    parts[2].length === 24 &&
    parts[3].length === 32
  ) {
    return true;
  }
  return parts.length === 3 && parts[0].length === 24 && parts[1].length === 32;
}

/**
 * Utility to check if a string is a visual mask (e.g., starts with •)
 */
export function isMasked(text: string): boolean {
  if (typeof text !== 'string') return false;
  return text.startsWith('•');
}

/**
 * Encrypts all sensitive keys in a config object
 */
export function encryptConfig(config: Record<string, any>): Record<string, any> {
  const result = { ...config };
  for (const key of Object.keys(result)) {
    if (
      SENSITIVE_KEYS.includes(key) &&
      typeof result[key] === 'string' &&
      result[key].trim() !== ''
    ) {
      const value = result[key].trim();
      // Only encrypt if it's not already encrypted and not masked
      if (!isEncrypted(value) && !isMasked(value)) {
        result[key] = encrypt(value);
      }
    }
  }
  return result;
}

/**
 * Decrypts all sensitive keys in a config object
 */
export function decryptConfig(config: Record<string, any>): Record<string, any> {
  const result = { ...config };
  for (const key of Object.keys(result)) {
    if (
      SENSITIVE_KEYS.includes(key) &&
      typeof result[key] === 'string' &&
      result[key].trim() !== ''
    ) {
      const value = result[key].trim();
      if (isEncrypted(value)) {
        result[key] = decrypt(value);
      }
    }
  }
  return result;
}

/**
 * Replaces sensitive keys in a config object with visual masks for safety in API responses.
 * If the config contains encrypted secrets, they are decrypted first before creating the mask.
 */
export function maskConfig(config: Record<string, any>): Record<string, any> {
  const decrypted = decryptConfig(config);
  const result = { ...decrypted };
  for (const key of Object.keys(result)) {
    if (
      SENSITIVE_KEYS.includes(key) &&
      typeof result[key] === 'string' &&
      result[key].trim() !== ''
    ) {
      const val = result[key].trim();
      if (val.length > 8) {
        result[key] = `••••••••${val.slice(-4)}`;
      } else {
        result[key] = '••••••••';
      }
    }
  }
  return result;
}
