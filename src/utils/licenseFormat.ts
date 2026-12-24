import type { IssuedKeyRecord, LicenseDuration, LicenseStatus } from '../types/license';

export const DEVICE_ID_PATTERN = /^DEV-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/;

export function normalizeDeviceIdInput(value: string): string {
  return value.trim().toUpperCase();
}

export function isValidDeviceId(value: string): boolean {
  const normalized = normalizeDeviceIdInput(value);
  return DEVICE_ID_PATTERN.test(normalized);
}

/**
 * Computes effective display status taking live clock expiration into account.
 */
export function getEffectiveStatus(
  record: Pick<IssuedKeyRecord, 'status' | 'expiredPermanently' | 'duration' | 'expiresAt'>,
  nowMs: number = Date.now()
): LicenseStatus {
  if (record.status === 'REVOKED') {
    return 'REVOKED';
  }
  if (record.status === 'EXPIRED_BURNED' || record.expiredPermanently) {
    return 'EXPIRED_BURNED';
  }
  if (record.duration !== 'LIFETIME' && nowMs >= record.expiresAt) {
    return 'EXPIRED_BURNED';
  }
  return record.status;
}

export function getStatusLabel(
  record: Pick<
    IssuedKeyRecord,
    'status' | 'expiredPermanently' | 'duration' | 'expiresAt' | 'boundDeviceId' | 'targetDeviceId'
  >,
  nowMs: number = Date.now()
): string {
  const status = getEffectiveStatus(record, nowMs);
  if (status === 'REVOKED') {
    return 'REVOKED (BURNED)';
  }
  if (status === 'EXPIRED_BURNED') {
    return 'EXPIRED (BURNED)';
  }
  const bound = record.boundDeviceId ?? record.targetDeviceId;
  if (status === 'LOCKED' || bound) {
    return `LOCKED (${bound})`;
  }
  return 'ACTIVE (WAITING DEVICE)';
}

export function canUnbindKey(
  record: Pick<
    IssuedKeyRecord,
    'status' | 'expiredPermanently' | 'duration' | 'expiresAt' | 'boundDeviceId' | 'targetDeviceId'
  >,
  nowMs: number = Date.now()
): boolean {
  const status = getEffectiveStatus(record, nowMs);
  if (status === 'REVOKED' || status === 'EXPIRED_BURNED') {
    return false;
  }
  return Boolean(record.boundDeviceId || record.targetDeviceId);
}

export function formatCountdown(
  expiresAtMs: number,
  nowMs: number,
  duration: LicenseDuration,
  status: LicenseStatus
): string {
  if (status === 'REVOKED') {
    return 'Burned (Revoked)';
  }
  if (status === 'EXPIRED_BURNED') {
    return 'Burned (Expired)';
  }
  if (duration === 'LIFETIME') {
    return 'Lifetime (100y)';
  }

  const diff = Math.max(0, expiresAtMs - nowMs);
  if (diff === 0) {
    return '00:00:00';
  }

  const totalSeconds = Math.floor(diff / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const hh = String(hours).padStart(2, '0');
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');

  if (days > 0) {
    return `${days}d ${hh}:${mm}:${ss}`;
  }
  return `${hh}:${mm}:${ss}`;
}

export function formatTimestamp(ms: number | null): string {
  if (!ms) return '—';
  return new Date(ms).toLocaleString(undefined, {
    month: 'short',
    day: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function buildShareMessage(record: IssuedKeyRecord): string {
  const bound = record.boundDeviceId ?? record.targetDeviceId;
  const expiryText =
    record.duration === 'LIFETIME'
      ? 'Lifetime Access'
      : `Expires: ${new Date(record.expiresAt).toUTCString()}`;
  const bindingLine = bound
    ? `Locked Device: ${bound}`
    : 'Device Lock: Locks automatically on first login';

  return [
    'BLACK PANTHER ACCESS KEY',
    `Key ID: ${record.keyId}`,
    `Tier: ${record.tier} (${record.duration})`,
    bindingLine,
    expiryText,
    '',
    'License Key (case-sensitive — copy exact):',
    record.licenseKey,
  ].join('\n');
}

export function truncateKey(key: string, head = 16, tail = 10): string {
  if (key.length <= head + tail + 3) {
    return key;
  }
  return `${key.slice(0, head)}…${key.slice(-tail)}`;
}
