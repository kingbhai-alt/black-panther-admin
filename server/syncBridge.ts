import crypto from 'node:crypto';
import type { IssuedKeyRecord, SyncStatusResponse } from '../src/types/license';
import { getPasswordSource } from './auth';

const UPSTREAM_TIMEOUT_MS = 8000;

// Ephemeral fallback strictly in memory when LICENSE_SIGNING_SECRET is not configured yet.
// Surfaced clearly via signingSecretConfigured: false so admins set the env secret for production.
const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

export function getSigningSecretInfo(): { secret: string; configured: boolean } {
  const configured = (process.env.LICENSE_SIGNING_SECRET ?? '').trim();
  if (configured.length > 0) {
    return { secret: configured, configured: true };
  }
  return { secret: EPHEMERAL_FALLBACK_SECRET, configured: false };
}

export function getSyncToken(): string {
  return (process.env.ADMIN_PANEL_SYNC_TOKEN ?? '').trim();
}

export function parseValidatedMainAppUrl(): { baseUrl: string; host: string } | { error: string } | null {
  const raw = (process.env.MAIN_APP_URL ?? '').trim();
  if (!raw) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { error: 'MAIN_APP_URL is not a valid URL.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { error: 'MAIN_APP_URL must use http:// or https://.' };
  }
  if (parsed.username || parsed.password) {
    return { error: 'MAIN_APP_URL must not contain embedded credentials.' };
  }

  // Strip trailing slash for consistent route joining
  const baseUrl = `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
  return { baseUrl, host: parsed.host };
}

export interface UpstreamCallResult<T = Record<string, unknown>> {
  ok: boolean;
  configured: boolean;
  status: number | null;
  latencyMs: number | null;
  data: T | null;
  error: string | null;
}

export async function callMainApp<T = Record<string, unknown>>(
  endpointPath: string,
  options: { method: 'GET' | 'POST'; body?: Record<string, unknown> }
): Promise<UpstreamCallResult<T>> {
  const urlInfo = parseValidatedMainAppUrl();
  if (urlInfo === null) {
    return {
      ok: false,
      configured: false,
      status: null,
      latencyMs: null,
      data: null,
      error: 'MAIN_APP_URL is not configured in server environment variables.',
    };
  }
  if ('error' in urlInfo) {
    return {
      ok: false,
      configured: false,
      status: null,
      latencyMs: null,
      data: null,
      error: urlInfo.error,
    };
  }

  const syncToken = getSyncToken();
  if (!syncToken) {
    return {
      ok: false,
      configured: false,
      status: null,
      latencyMs: null,
      data: null,
      error: 'ADMIN_PANEL_SYNC_TOKEN is not configured in server environment variables.',
    };
  }

  const normalizedPath = endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`;
  const targetUrl = `${urlInfo.baseUrl}${normalizedPath}`;
  const startedAt = Date.now();

  try {
    const response = await fetch(targetUrl, {
      method: options.method,
      headers: {
        Authorization: `Bearer ${syncToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: options.method === 'POST' ? JSON.stringify(options.body ?? {}) : undefined,
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      redirect: 'manual',
    });

    const latencyMs = Date.now() - startedAt;
    let parsedBody: T | null = null;
    const rawText = await response.text();
    if (rawText) {
      try {
        parsedBody = JSON.parse(rawText) as T;
      } catch {
        parsedBody = null;
      }
    }

    if (!response.ok) {
      const upstreamError =
        parsedBody &&
        typeof parsedBody === 'object' &&
        'error' in parsedBody &&
        typeof (parsedBody as Record<string, unknown>).error === 'string'
          ? ((parsedBody as Record<string, unknown>).error as string)
          : `Main app responded with HTTP ${response.status}.`;
      return {
        ok: false,
        configured: true,
        status: response.status,
        latencyMs,
        data: parsedBody,
        error: upstreamError,
      };
    }

    return {
      ok: true,
      configured: true,
      status: response.status,
      latencyMs,
      data: parsedBody,
      error: null,
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const message =
      err instanceof Error && err.name === 'TimeoutError'
        ? `Main app connection timed out after ${UPSTREAM_TIMEOUT_MS}ms.`
        : 'Unable to reach main app endpoint.';
    return {
      ok: false,
      configured: true,
      status: null,
      latencyMs,
      data: null,
      error: message,
    };
  }
}

export async function checkMainAppStatus(): Promise<SyncStatusResponse> {
  const urlInfo = parseValidatedMainAppUrl();
  const { configured: signingSecretConfigured } = getSigningSecretInfo();
  const syncTokenConfigured = getSyncToken().length > 0;
  const passwordSource = getPasswordSource();
  const adminPasswordConfigured = passwordSource !== 'none';
  const checkedAt = Date.now();

  if (urlInfo === null || 'error' in urlInfo || !syncTokenConfigured) {
    const missing: string[] = [];
    if (urlInfo === null) missing.push('MAIN_APP_URL');
    if (urlInfo !== null && 'error' in urlInfo) missing.push('valid MAIN_APP_URL');
    if (!syncTokenConfigured) missing.push('ADMIN_PANEL_SYNC_TOKEN');
    if (!signingSecretConfigured) missing.push('LICENSE_SIGNING_SECRET');

    return {
      connected: false,
      configured: false,
      mainAppHost: urlInfo && !('error' in urlInfo) ? urlInfo.host : null,
      signingSecretConfigured,
      syncTokenConfigured,
      adminPasswordConfigured,
      passwordSource,
      latencyMs: null,
      checkedAt,
      message: `Local Vault mode. Configure ${missing.join(', ')} in server secrets to enable live sync.`,
      upstreamStatus: null,
    };
  }

  const probe = await callMainApp('/api/sync/status', { method: 'GET' });
  return {
    connected: probe.ok,
    configured: true,
    mainAppHost: urlInfo.host,
    signingSecretConfigured,
    syncTokenConfigured,
    adminPasswordConfigured,
    passwordSource,
    latencyMs: probe.latencyMs,
    checkedAt,
    message: probe.ok
      ? `Connected to ${urlInfo.host} (${probe.latencyMs}ms)`
      : probe.error ?? `Disconnected from ${urlInfo.host}`,
    upstreamStatus: probe.status,
  };
}

interface RemoteKeyItem {
  licenseKey?: string;
  keyId?: string;
  boundDeviceId?: string | null;
  targetDeviceId?: string | null;
  status?: string;
  expiredPermanently?: boolean;
  revoked?: boolean;
  revokedReason?: string | null;
  burnedAt?: number | null;
  remainingMs?: number | null;
  expiresAt?: number;
}

/**
 * Merges live status from MAIN_APP_URL into local issued keys without ever deleting
 * or reactivating burned/revoked keys.
 */
export function mergeRemoteKeyStates(
  localKeys: IssuedKeyRecord[],
  remotePayload: unknown,
  nowMs: number = Date.now()
): { keys: IssuedKeyRecord[]; updatedCount: number } {
  const remoteList: RemoteKeyItem[] = Array.isArray(remotePayload)
    ? (remotePayload as RemoteKeyItem[])
    : remotePayload &&
        typeof remotePayload === 'object' &&
        Array.isArray((remotePayload as { keys?: unknown[] }).keys)
      ? ((remotePayload as { keys: RemoteKeyItem[] }).keys)
      : [];

  if (remoteList.length === 0) {
    return { keys: localKeys, updatedCount: 0 };
  }

  const byKeyId = new Map<string, RemoteKeyItem>();
  const byLicenseKey = new Map<string, RemoteKeyItem>();
  for (const item of remoteList) {
    if (typeof item.keyId === 'string') {
      byKeyId.set(item.keyId, item);
    }
    if (typeof item.licenseKey === 'string') {
      byLicenseKey.set(item.licenseKey, item);
    }
  }

  let updatedCount = 0;
  const merged = localKeys.map((local) => {
    const remote = byKeyId.get(local.keyId) ?? byLicenseKey.get(local.licenseKey);
    if (!remote) {
      return local;
    }

    updatedCount += 1;
    const isAlreadyBurned =
      local.status === 'REVOKED' ||
      local.status === 'EXPIRED_BURNED' ||
      local.expiredPermanently;

    const remoteRevoked = remote.revoked === true || remote.status === 'REVOKED';
    const remoteExpired =
      remote.expiredPermanently === true || remote.status === 'EXPIRED_BURNED';
    const boundDeviceId =
      typeof remote.boundDeviceId === 'string' && remote.boundDeviceId.length > 0
        ? remote.boundDeviceId
        : remote.boundDeviceId === null
          ? null
          : local.boundDeviceId;

    let nextStatus = local.status;
    let nextBurnedAt = local.burnedAt;
    let nextExpiredPerm = local.expiredPermanently;
    let nextRevokedReason = local.revokedReason;

    if (isAlreadyBurned) {
      // Never reactivate a permanently burned or revoked key.
      nextStatus = local.status;
    } else if (remoteRevoked) {
      nextStatus = 'REVOKED';
      nextExpiredPerm = true;
      nextBurnedAt = remote.burnedAt ?? local.burnedAt ?? nowMs;
      nextRevokedReason = remote.revokedReason ?? local.revokedReason ?? 'Revoked on main app';
    } else if (remoteExpired) {
      nextStatus = 'EXPIRED_BURNED';
      nextExpiredPerm = true;
      nextBurnedAt = remote.burnedAt ?? local.burnedAt ?? nowMs;
      nextRevokedReason = remote.revokedReason ?? local.revokedReason;
    } else if (boundDeviceId || local.targetDeviceId) {
      nextStatus = 'LOCKED';
    } else {
      nextStatus = 'ACTIVE';
    }

    return {
      ...local,
      status: nextStatus,
      boundDeviceId,
      expiredPermanently: nextExpiredPerm,
      burnedAt: nextBurnedAt,
      revokedReason: nextRevokedReason,
      remainingMs: typeof remote.remainingMs === 'number' ? remote.remainingMs : local.remainingMs,
      mainAppSynced: true,
      lastSyncedAt: nowMs,
      syncError: null,
    };
  });

  return { keys: merged, updatedCount };
}
