import crypto from 'node:crypto';
import type {
  BP1Payload,
  LicenseDuration,
  LicenseFormat,
  LicenseTier,
} from '../src/types/license';

export const LICENSE_TIERS: readonly LicenseTier[] = [
  'VIP',
  'PREMIUM',
  'ENTERPRISE',
  'ADMIN',
  'USER',
];

export const LICENSE_DURATIONS: readonly LicenseDuration[] = [
  '1H',
  '6H',
  '12H',
  '1D',
  '7D',
  '30D',
  'LIFETIME',
];

export const LICENSE_FORMATS: readonly LicenseFormat[] = ['BP1', 'KLP'];

export const DEVICE_ID_REGEX = /^DEV-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/;

const BASE64URL_REGEX = /^[A-Za-z0-9_-]+$/;

const TIER_CODE_MAP: Record<LicenseTier, string> = {
  VIP: 'V',
  PREMIUM: 'P',
  ENTERPRISE: 'E',
  ADMIN: 'A',
  USER: 'U',
};

const DURATION_MS_MAP: Record<LicenseDuration, number> = {
  '1H': 60 * 60 * 1000,
  '6H': 6 * 60 * 60 * 1000,
  '12H': 12 * 60 * 60 * 1000,
  '1D': 24 * 60 * 60 * 1000,
  '7D': 7 * 24 * 60 * 60 * 1000,
  '30D': 30 * 24 * 60 * 60 * 1000,
  LIFETIME: 100 * 365 * 24 * 60 * 60 * 1000,
};

export function isValidTier(value: unknown): value is LicenseTier {
  return typeof value === 'string' && (LICENSE_TIERS as readonly string[]).includes(value);
}

export function isValidDuration(value: unknown): value is LicenseDuration {
  return (
    typeof value === 'string' && (LICENSE_DURATIONS as readonly string[]).includes(value)
  );
}

export function isValidFormat(value: unknown): value is LicenseFormat {
  return typeof value === 'string' && (LICENSE_FORMATS as readonly string[]).includes(value);
}

export function validateAndCleanDeviceId(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  const trimmed = raw.trim().toUpperCase();
  if (trimmed === '') {
    return null;
  }
  if (!DEVICE_ID_REGEX.test(trimmed)) {
    throw new Error(
      'Invalid Device ID format. Expected DEV-XXXX-XXXX-XXXX-XXXX (uppercase letters and digits).'
    );
  }
  return trimmed;
}

export function computeExpiresAt(duration: LicenseDuration, nowMs: number = Date.now()): number {
  return nowMs + DURATION_MS_MAP[duration];
}

/**
 * Exact AES-256-GCM key derivation matching the BLACK PANTHER main web app:
 * sha256(LICENSE_SIGNING_SECRET + ":BLACK_PANTHER_AES256GCM_V1") -> 32-byte Buffer
 */
export function deriveAes256GcmKey(signingSecret: string): Buffer {
  if (!signingSecret || typeof signingSecret !== 'string') {
    throw new Error('Signing secret is required.');
  }
  return crypto
    .createHash('sha256')
    .update(`${signingSecret}:BLACK_PANTHER_AES256GCM_V1`, 'utf8')
    .digest();
}

export interface MintKeyInput {
  tier: LicenseTier;
  duration: LicenseDuration;
  targetDeviceId?: string | null;
  keyId?: string;
}

export interface MintedKeyResult {
  licenseKey: string;
  keyId: string;
  format: LicenseFormat;
  tier: LicenseTier;
  duration: LicenseDuration;
  expiresAt: number;
  targetDeviceId: string | null;
  payload: BP1Payload | null;
}

/**
 * Mints a case-sensitive AES-256-GCM encrypted key:
 * BP1.<iv_base64url>.<ciphertext_base64url>.<tag_base64url>
 */
export function mintBP1Key(
  input: MintKeyInput,
  signingSecret: string,
  nowMs: number = Date.now()
): MintedKeyResult {
  if (!isValidTier(input.tier)) {
    throw new Error(`Invalid tier: ${String(input.tier)}`);
  }
  if (!isValidDuration(input.duration)) {
    throw new Error(`Invalid duration: ${String(input.duration)}`);
  }

  const cleanTargetDeviceId = validateAndCleanDeviceId(input.targetDeviceId);
  const keyId = input.keyId ?? `BPK-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const expiresAtMs = computeExpiresAt(input.duration, nowMs);

  const payload: BP1Payload = {
    v: 1,
    k: keyId,
    t: input.tier,
    d: input.duration,
    e: expiresAtMs,
    dev: cleanTargetDeviceId,
    b: cleanTargetDeviceId ? 1 : 0,
  };

  const aesKey = deriveAes256GcmKey(signingSecret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', aesKey, iv);

  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();

  // Strictly preserve base64url case sensitivity — never uppercase BP1 tokens.
  const licenseKey = [
    'BP1',
    iv.toString('base64url'),
    ciphertext.toString('base64url'),
    authTag.toString('base64url'),
  ].join('.');

  return {
    licenseKey,
    keyId,
    format: 'BP1',
    tier: input.tier,
    duration: input.duration,
    expiresAt: expiresAtMs,
    targetDeviceId: cleanTargetDeviceId,
    payload,
  };
}

/**
 * Decrypts and strictly validates a BP1 AES-256-GCM license key token.
 */
export function decryptBP1Key(token: string, signingSecret: string): BP1Payload {
  if (typeof token !== 'string' || !token.startsWith('BP1.')) {
    throw new Error('Malformed BP1 license key prefix.');
  }

  const parts = token.split('.');
  if (parts.length !== 4) {
    throw new Error('Malformed BP1 license key segment count.');
  }

  const [, ivB64, ctB64, tagB64] = parts;
  if (
    !ivB64 ||
    !ctB64 ||
    !tagB64 ||
    !BASE64URL_REGEX.test(ivB64) ||
    !BASE64URL_REGEX.test(ctB64) ||
    !BASE64URL_REGEX.test(tagB64)
  ) {
    throw new Error('Invalid base64url encoding in BP1 license key.');
  }

  const iv = Buffer.from(ivB64, 'base64url');
  const ciphertext = Buffer.from(ctB64, 'base64url');
  const authTag = Buffer.from(tagB64, 'base64url');

  if (iv.length !== 12) {
    throw new Error('Invalid IV length in BP1 license key.');
  }
  if (authTag.length !== 16) {
    throw new Error('Invalid auth tag length in BP1 license key.');
  }
  if (ciphertext.length === 0) {
    throw new Error('Empty ciphertext in BP1 license key.');
  }
  if (
    iv.toString('base64url') !== ivB64 ||
    ciphertext.toString('base64url') !== ctB64 ||
    authTag.toString('base64url') !== tagB64
  ) {
    throw new Error('Non-canonical base64url encoding in BP1 license key.');
  }

  const aesKey = deriveAes256GcmKey(signingSecret);
  const decipher = crypto.createDecipheriv('aes-256-gcm', aesKey, iv);
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  const parsed: unknown = JSON.parse(decrypted.toString('utf8'));

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid decrypted BP1 payload.');
  }

  const p = parsed as Record<string, unknown>;
  if (p.v !== 1) {
    throw new Error('Unsupported BP1 payload version.');
  }
  if (typeof p.k !== 'string' || !/^BPK-[A-F0-9]{8}$/.test(p.k)) {
    throw new Error('Invalid key ID in BP1 payload.');
  }
  if (!isValidTier(p.t)) {
    throw new Error('Invalid tier in BP1 payload.');
  }
  if (!isValidDuration(p.d)) {
    throw new Error('Invalid duration in BP1 payload.');
  }
  if (typeof p.e !== 'number' || !Number.isFinite(p.e)) {
    throw new Error('Invalid expiry timestamp in BP1 payload.');
  }
  if (p.dev !== null && (typeof p.dev !== 'string' || !DEVICE_ID_REGEX.test(p.dev))) {
    throw new Error('Invalid device binding in BP1 payload.');
  }
  if (p.b !== 0 && p.b !== 1) {
    throw new Error('Invalid binding flag in BP1 payload.');
  }
  if ((p.b === 1) !== (p.dev !== null)) {
    throw new Error('Inconsistent binding state in BP1 payload.');
  }

  return {
    v: 1,
    k: p.k,
    t: p.t,
    d: p.d,
    e: p.e,
    dev: p.dev,
    b: p.b,
  };
}

/**
 * Mints a compact HMAC-SHA256 fallback key (requires a valid Device ID):
 * - Timed:    KLP-<T><DUR>-<EXP36>-<KID4>-<SIG8>
 * - Lifetime: KLP-<T>LF-<KID4>-<SIG8>
 */
export function mintKLPKey(
  input: MintKeyInput,
  signingSecret: string,
  nowMs: number = Date.now()
): MintedKeyResult {
  if (!isValidTier(input.tier)) {
    throw new Error(`Invalid tier: ${String(input.tier)}`);
  }
  if (!isValidDuration(input.duration)) {
    throw new Error(`Invalid duration: ${String(input.duration)}`);
  }
  if (!signingSecret || typeof signingSecret !== 'string') {
    throw new Error('Signing secret is required.');
  }

  const cleanTargetDeviceId = validateAndCleanDeviceId(input.targetDeviceId);
  if (!cleanTargetDeviceId) {
    throw new Error('Compact (KLP) format requires a valid Target Device ID.');
  }

  const tierCode = TIER_CODE_MAP[input.tier];
  const kid4 = crypto.randomBytes(2).toString('hex').toUpperCase();
  const keyId = input.keyId ?? `BPK-${kid4}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const expiresAtMs = computeExpiresAt(input.duration, nowMs);

  let body: string;
  if (input.duration === 'LIFETIME') {
    body = `KLP-${tierCode}LF-${kid4}`;
  } else {
    const exp36 = Math.floor(expiresAtMs / 1000)
      .toString(36)
      .toUpperCase();
    body = `KLP-${tierCode}${input.duration}-${exp36}-${kid4}`;
  }

  const sig8 = crypto
    .createHmac('sha256', signingSecret)
    .update(`${body}|${cleanTargetDeviceId}`, 'utf8')
    .digest('hex')
    .slice(0, 8)
    .toUpperCase();

  return {
    licenseKey: `${body}-${sig8}`,
    keyId,
    format: 'KLP',
    tier: input.tier,
    duration: input.duration,
    expiresAt: expiresAtMs,
    targetDeviceId: cleanTargetDeviceId,
    payload: null,
  };
}

/**
 * Verifies a compact KLP HMAC-SHA256 fallback key for a specific Device ID.
 */
export function verifyKLPKey(
  token: string,
  deviceId: string,
  signingSecret: string
): boolean {
  const cleanDeviceId = validateAndCleanDeviceId(deviceId);
  if (!cleanDeviceId || typeof token !== 'string' || !token.startsWith('KLP-')) {
    return false;
  }

  const lastDash = token.lastIndexOf('-');
  if (lastDash <= 4) {
    return false;
  }

  const body = token.slice(0, lastDash);
  const sig = token.slice(lastDash + 1);
  if (!/^[A-F0-9]{8}$/.test(sig)) {
    return false;
  }

  const expected = crypto
    .createHmac('sha256', signingSecret)
    .update(`${body}|${cleanDeviceId}`, 'utf8')
    .digest('hex')
    .slice(0, 8)
    .toUpperCase();

  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
