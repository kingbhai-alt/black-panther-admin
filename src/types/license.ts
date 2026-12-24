export type LicenseTier = 'VIP' | 'PREMIUM' | 'ENTERPRISE' | 'ADMIN' | 'USER';

export type LicenseDuration = '1H' | '6H' | '12H' | '1D' | '7D' | '30D' | 'LIFETIME';

export type LicenseFormat = 'BP1' | 'KLP';

export type LicenseStatus = 'ACTIVE' | 'LOCKED' | 'EXPIRED_BURNED' | 'REVOKED';

export interface BP1Payload {
  v: 1;
  k: string;
  t: LicenseTier;
  d: LicenseDuration;
  e: number;
  dev: string | null;
  b: 0 | 1;
}

export interface IssuedKeyRecord {
  id: string;
  licenseKey: string;
  keyId: string;
  format: LicenseFormat;
  tier: LicenseTier;
  duration: LicenseDuration;
  status: LicenseStatus;
  label: string;
  targetDeviceId: string | null;
  boundDeviceId: string | null;
  createdAt: number;
  expiresAt: number;
  burnedAt: number | null;
  revokedReason: string | null;
  mainAppSynced: boolean;
  lastSyncedAt: number | null;
  syncError: string | null;
  expiredPermanently: boolean;
  remainingMs?: number | null;
}

export interface AuthStateResponse {
  authenticated: boolean;
  setupRequired: boolean;
  passwordSource: 'env' | 'claimed' | 'none';
}

export interface SyncStatusResponse {
  connected: boolean;
  configured: boolean;
  mainAppHost: string | null;
  signingSecretConfigured: boolean;
  syncTokenConfigured: boolean;
  adminPasswordConfigured: boolean;
  passwordSource: 'env' | 'claimed' | 'none';
  latencyMs: number | null;
  checkedAt: number;
  message: string;
  upstreamStatus: number | null;
}

export interface GenerateKeyRequest {
  tier: LicenseTier;
  duration: LicenseDuration;
  targetDeviceId?: string;
  format: LicenseFormat;
  label?: string;
  registerOnMainApp?: boolean;
}

export interface GenerateKeyResponse {
  record: IssuedKeyRecord;
  syncResult: {
    attempted: boolean;
    synced: boolean;
    message: string;
  };
}

export interface VerifyDeviceResponse {
  ok: boolean;
  deviceId: string;
  exists?: boolean;
  message: string;
  details?: Record<string, unknown>;
}
