import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  decryptBP1Key,
  deriveAes256GcmKey,
  mintBP1Key,
  mintKLPKey,
  validateAndCleanDeviceId,
  verifyKLPKey,
} from './crypto';
import {
  canUnbindKey,
  formatCountdown,
  getEffectiveStatus,
  getStatusLabel,
  isValidDeviceId,
} from '../src/utils/licenseFormat';

const TEST_SECRET = 'bp-unit-test-signing-secret-0123456789abcdef';
const VALID_DEVICE = 'DEV-A1B2-C3D4-E5F6-7890';

test('deriveAes256GcmKey matches sha256(secret + ":BLACK_PANTHER_AES256GCM_V1")', () => {
  const expected = crypto
    .createHash('sha256')
    .update(`${TEST_SECRET}:BLACK_PANTHER_AES256GCM_V1`, 'utf8')
    .digest();
  const actual = deriveAes256GcmKey(TEST_SECRET);
  assert.equal(actual.length, 32);
  assert.deepEqual(actual, expected);
});

test('BP1 AES-256-GCM mint and decrypt roundtrip (unbound key)', () => {
  const fixedNow = 1_760_000_000_000;
  const minted = mintBP1Key(
    { tier: 'VIP', duration: '7D', targetDeviceId: '' },
    TEST_SECRET,
    fixedNow
  );

  assert.ok(minted.licenseKey.startsWith('BP1.'));
  assert.equal(minted.licenseKey.split('.').length, 4);
  assert.match(minted.keyId, /^BPK-[A-F0-9]{8}$/);
  assert.equal(minted.targetDeviceId, null);

  const decrypted = decryptBP1Key(minted.licenseKey, TEST_SECRET);
  assert.equal(decrypted.v, 1);
  assert.equal(decrypted.k, minted.keyId);
  assert.equal(decrypted.t, 'VIP');
  assert.equal(decrypted.d, '7D');
  assert.equal(decrypted.e, fixedNow + 7 * 24 * 60 * 60 * 1000);
  assert.equal(decrypted.dev, null);
  assert.equal(decrypted.b, 0);
});

test('BP1 AES-256-GCM mint and decrypt roundtrip (pre-locked LIFETIME key)', () => {
  const fixedNow = 1_760_000_000_000;
  const minted = mintBP1Key(
    {
      tier: 'ENTERPRISE',
      duration: 'LIFETIME',
      targetDeviceId: VALID_DEVICE.toLowerCase(),
    },
    TEST_SECRET,
    fixedNow
  );

  const decrypted = decryptBP1Key(minted.licenseKey, TEST_SECRET);
  assert.equal(decrypted.t, 'ENTERPRISE');
  assert.equal(decrypted.d, 'LIFETIME');
  assert.equal(decrypted.dev, VALID_DEVICE);
  assert.equal(decrypted.b, 1);
  assert.equal(decrypted.e, fixedNow + 100 * 365 * 24 * 60 * 60 * 1000);
});

test('BP1 token rejects ciphertext, IV, and auth-tag tampering', () => {
  const minted = mintBP1Key({ tier: 'PREMIUM', duration: '1D' }, TEST_SECRET);
  const parts = minted.licenseKey.split('.');

  const flipChar = (segment: string): string => {
    const ch = segment[0];
    const next = ch === 'A' ? 'B' : 'A';
    return next + segment.slice(1);
  };

  // Tamper IV
  const tamperedIv = [parts[0], flipChar(parts[1]), parts[2], parts[3]].join('.');
  assert.throws(() => decryptBP1Key(tamperedIv, TEST_SECRET));

  // Tamper ciphertext
  const tamperedCt = [parts[0], parts[1], flipChar(parts[2]), parts[3]].join('.');
  assert.throws(() => decryptBP1Key(tamperedCt, TEST_SECRET));

  // Tamper auth tag
  const tamperedTag = [parts[0], parts[1], parts[2], flipChar(parts[3])].join('.');
  assert.throws(() => decryptBP1Key(tamperedTag, TEST_SECRET));

  // Reject uppercasing (base64url is case-sensitive)
  assert.throws(() => decryptBP1Key(minted.licenseKey.toUpperCase(), TEST_SECRET));
});

test('BP1 token rejects wrong signing secret', () => {
  const minted = mintBP1Key({ tier: 'ADMIN', duration: '12H' }, TEST_SECRET);
  assert.throws(() => decryptBP1Key(minted.licenseKey, 'completely-different-secret'));
});

test('Device ID validation accepts valid format and rejects malformed IDs', () => {
  assert.equal(validateAndCleanDeviceId(''), null);
  assert.equal(validateAndCleanDeviceId('   '), null);
  assert.equal(validateAndCleanDeviceId(VALID_DEVICE), VALID_DEVICE);
  assert.equal(validateAndCleanDeviceId('  dev-a1b2-c3d4-e5f6-7890  '), VALID_DEVICE);
  assert.equal(isValidDeviceId(VALID_DEVICE), true);
  assert.equal(isValidDeviceId('DEV-123-4567-89AB-CDEF'), false);
  assert.equal(isValidDeviceId('USR-A1B2-C3D4-E5F6-7890'), false);
  assert.equal(isValidDeviceId('DEV-A1B2-C3D4-E5F6-789!'), false);

  assert.throws(() => validateAndCleanDeviceId('INVALID-ID'));
  assert.throws(() =>
    mintBP1Key({ tier: 'USER', duration: '1H', targetDeviceId: 'BAD-FORMAT' }, TEST_SECRET)
  );
});

test('KLP compact HMAC-SHA256 mint requires Device ID and verifies cleanly', () => {
  assert.throws(() =>
    mintKLPKey({ tier: 'VIP', duration: '30D', targetDeviceId: '' }, TEST_SECRET)
  );

  const timed = mintKLPKey(
    { tier: 'VIP', duration: '30D', targetDeviceId: VALID_DEVICE },
    TEST_SECRET
  );
  assert.match(timed.licenseKey, /^KLP-V30D-[A-Z0-9]+-[A-F0-9]{4}-[A-F0-9]{8}$/);
  assert.equal(verifyKLPKey(timed.licenseKey, VALID_DEVICE, TEST_SECRET), true);
  assert.equal(
    verifyKLPKey(timed.licenseKey, 'DEV-FFFF-FFFF-FFFF-FFFF', TEST_SECRET),
    false
  );
  assert.equal(verifyKLPKey(timed.licenseKey, VALID_DEVICE, 'wrong-secret'), false);

  const life = mintKLPKey(
    { tier: 'ADMIN', duration: 'LIFETIME', targetDeviceId: VALID_DEVICE },
    TEST_SECRET
  );
  assert.match(life.licenseKey, /^KLP-ALF-[A-F0-9]{4}-[A-F0-9]{8}$/);
  assert.equal(verifyKLPKey(life.licenseKey, VALID_DEVICE, TEST_SECRET), true);
});

test('licenseFormat status, burn locking, and countdown helpers behave accurately', () => {
  const now = 1_760_000_000_000;
  const activeKey = {
    status: 'LOCKED' as const,
    expiredPermanently: false,
    duration: '1H' as const,
    expiresAt: now + 3_665_000,
    boundDeviceId: VALID_DEVICE,
    targetDeviceId: VALID_DEVICE,
  };

  assert.equal(getEffectiveStatus(activeKey, now), 'LOCKED');
  assert.equal(getStatusLabel(activeKey, now), `LOCKED (${VALID_DEVICE})`);
  assert.equal(canUnbindKey(activeKey, now), true);
  assert.equal(formatCountdown(activeKey.expiresAt, now, '1H', 'LOCKED'), '01:01:05');

  const expiredKey = { ...activeKey, expiresAt: now - 1000 };
  assert.equal(getEffectiveStatus(expiredKey, now), 'EXPIRED_BURNED');
  assert.equal(getStatusLabel(expiredKey, now), 'EXPIRED (BURNED)');
  assert.equal(canUnbindKey(expiredKey, now), false);

  const revokedKey = { ...activeKey, status: 'REVOKED' as const };
  assert.equal(getEffectiveStatus(revokedKey, now), 'REVOKED');
  assert.equal(getStatusLabel(revokedKey, now), 'REVOKED (BURNED)');
  assert.equal(canUnbindKey(revokedKey, now), false);
});
