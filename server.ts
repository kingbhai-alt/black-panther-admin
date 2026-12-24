import dotenv from 'dotenv';
dotenv.config();

import express, { type Request, type Response } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import {
  claimInitialAdminPassword,
  createAdminSession,
  extractBearerToken,
  getPasswordSource,
  isSetupRequired,
  isValidSessionToken,
  requireAdminAuth,
  revokeAdminSession,
  verifyAdminPassword,
} from './server/auth';
import {
  isValidDuration,
  isValidFormat,
  isValidTier,
  mintBP1Key,
  mintKLPKey,
  validateAndCleanDeviceId,
} from './server/crypto';
import { loadAndReconcileKeys, saveKeysFile } from './server/store';
import {
  callMainApp,
  checkMainAppStatus,
  getSigningSecretInfo,
  mergeRemoteKeyStates,
} from './server/syncBridge';
import type { IssuedKeyRecord, LicenseStatus } from './src/types/license';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '128kb' }));

// Baseline security headers without wildcard CORS
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  next();
});

// Simple in-memory rate limit for admin login attempts
const loginAttempts = new Map<string, { count: number; resetAt: number }>();
function checkLoginRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now >= entry.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (entry.count >= 12) {
    return false;
  }
  entry.count += 1;
  return true;
}

// ---------- Auth Gate Routes ----------

app.get('/api/auth/state', (req: Request, res: Response) => {
  const token = extractBearerToken(req);
  res.json({
    authenticated: isValidSessionToken(token),
    setupRequired: isSetupRequired(),
    passwordSource: getPasswordSource(),
  });
});

app.post('/api/auth/setup', (req: Request, res: Response) => {
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const result = claimInitialAdminPassword(password);
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  const session = createAdminSession();
  res.status(201).json({
    token: session.token,
    expiresAt: session.expiresAt,
    passwordSource: getPasswordSource(),
  });
});

app.post('/api/auth/login', (req: Request, res: Response) => {
  const ip = req.ip || 'unknown';
  if (!checkLoginRateLimit(ip)) {
    res.status(429).json({ error: 'Too many login attempts. Please wait a minute.' });
    return;
  }

  if (isSetupRequired()) {
    res.status(409).json({
      error: 'Vault admin password has not been configured yet. Complete initial setup first.',
    });
    return;
  }

  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!verifyAdminPassword(password)) {
    res.status(401).json({ error: 'Invalid admin password.' });
    return;
  }

  const session = createAdminSession();
  res.json({
    token: session.token,
    expiresAt: session.expiresAt,
    passwordSource: getPasswordSource(),
  });
});

app.post('/api/auth/logout', (req: Request, res: Response) => {
  const token = extractBearerToken(req);
  revokeAdminSession(token);
  res.json({ ok: true });
});

// ---------- Local Key Vault Routes (Protected) ----------

app.get('/api/keys', requireAdminAuth, (_req: Request, res: Response) => {
  const keys = loadAndReconcileKeys();
  const sorted = [...keys].sort((a, b) => b.createdAt - a.createdAt);
  res.json({ keys: sorted });
});

app.post('/api/keys/generate', requireAdminAuth, async (req: Request, res: Response) => {
  try {
    const { tier, duration, targetDeviceId, format, label, registerOnMainApp } = req.body ?? {};

    if (!isValidTier(tier)) {
      res.status(400).json({ error: 'Invalid license tier selected.' });
      return;
    }
    if (!isValidDuration(duration)) {
      res.status(400).json({ error: 'Invalid license duration selected.' });
      return;
    }
    const chosenFormat = isValidFormat(format) ? format : 'BP1';

    let cleanDeviceId: string | null = null;
    try {
      cleanDeviceId = validateAndCleanDeviceId(
        typeof targetDeviceId === 'string' ? targetDeviceId : null
      );
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Invalid Device ID format.',
      });
      return;
    }

    if (chosenFormat === 'KLP' && !cleanDeviceId) {
      res.status(400).json({
        error: 'Compact (KLP) format requires a valid Target Device ID (DEV-XXXX-XXXX-XXXX-XXXX).',
      });
      return;
    }

    const cleanLabel =
      typeof label === 'string' ? label.trim().slice(0, 80) : '';

    const { secret } = getSigningSecretInfo();
    const now = Date.now();
    const minted =
      chosenFormat === 'KLP'
        ? mintKLPKey({ tier, duration, targetDeviceId: cleanDeviceId }, secret, now)
        : mintBP1Key({ tier, duration, targetDeviceId: cleanDeviceId }, secret, now);

    const record: IssuedKeyRecord = {
      id: minted.keyId,
      licenseKey: minted.licenseKey,
      keyId: minted.keyId,
      format: minted.format,
      tier: minted.tier,
      duration: minted.duration,
      status: minted.targetDeviceId ? 'LOCKED' : 'ACTIVE',
      label: cleanLabel,
      targetDeviceId: minted.targetDeviceId,
      boundDeviceId: minted.targetDeviceId,
      createdAt: now,
      expiresAt: minted.expiresAt,
      burnedAt: null,
      revokedReason: null,
      mainAppSynced: false,
      lastSyncedAt: null,
      syncError: null,
      expiredPermanently: false,
      remainingMs: minted.duration === 'LIFETIME' ? null : minted.expiresAt - now,
    };

    let syncResult = {
      attempted: false,
      synced: false,
      message: 'Stored in local vault.',
    };

    if (registerOnMainApp !== false) {
      syncResult.attempted = true;
      const upstream = await callMainApp('/api/sync/register-key', {
        method: 'POST',
        body: {
          licenseKey: record.licenseKey,
          keyId: record.keyId,
          tier: record.tier,
          duration: record.duration,
          expiresAt: record.expiresAt,
          targetDeviceId: record.targetDeviceId,
        },
      });

      if (upstream.ok) {
        record.mainAppSynced = true;
        record.lastSyncedAt = Date.now();
        record.syncError = null;
        syncResult = {
          attempted: true,
          synced: true,
          message: 'Registered on main app.',
        };
      } else {
        record.mainAppSynced = false;
        record.syncError = upstream.error ?? 'Main app sync pending.';
        syncResult = {
          attempted: true,
          synced: false,
          message: upstream.configured
            ? `Saved locally. Main app registration failed: ${upstream.error}`
            : 'Saved in local vault (main app bridge not yet configured).',
        };
      }
    }

    const existing = loadAndReconcileKeys(now);
    saveKeysFile([record, ...existing]);

    res.status(201).json({ record, syncResult });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to generate license key.',
    });
  }
});

app.post('/api/keys/:keyId/revoke', requireAdminAuth, async (req: Request, res: Response) => {
  const keyId = String(req.params.keyId || '').trim();
  const reason =
    typeof req.body?.reason === 'string' && req.body.reason.trim()
      ? req.body.reason.trim().slice(0, 120)
      : 'Manually revoked by admin';

  const keys = loadAndReconcileKeys();
  const idx = keys.findIndex((k) => k.keyId === keyId);
  if (idx === -1) {
    res.status(404).json({ error: 'License key not found.' });
    return;
  }

  const target = keys[idx];
  const now = Date.now();
  const upstream = await callMainApp('/api/sync/revoke-key', {
    method: 'POST',
    body: {
      licenseKey: target.licenseKey,
      keyId: target.keyId,
    },
  });

  // Never delete — permanently mark REVOKED & burned
  const updated: IssuedKeyRecord = {
    ...target,
    status: 'REVOKED' as LicenseStatus,
    expiredPermanently: true,
    burnedAt: target.burnedAt ?? now,
    revokedReason: target.revokedReason ?? reason,
    mainAppSynced: upstream.ok ? true : target.mainAppSynced,
    lastSyncedAt: upstream.ok ? now : target.lastSyncedAt,
    syncError: upstream.ok ? null : upstream.configured ? upstream.error : target.syncError,
  };

  keys[idx] = updated;
  saveKeysFile(keys);

  res.json({
    record: updated,
    syncMessage: upstream.ok
      ? 'Revoked and permanently burned on main app.'
      : upstream.configured
        ? `Burned locally; main app sync failed: ${upstream.error}`
        : 'Revoked and permanently burned in local vault.',
  });
});

app.post('/api/keys/:keyId/unbind', requireAdminAuth, async (req: Request, res: Response) => {
  const keyId = String(req.params.keyId || '').trim();
  const keys = loadAndReconcileKeys();
  const idx = keys.findIndex((k) => k.keyId === keyId);
  if (idx === -1) {
    res.status(404).json({ error: 'License key not found.' });
    return;
  }

  const target = keys[idx];
  const now = Date.now();
  const isExpired = target.duration !== 'LIFETIME' && now >= target.expiresAt;
  if (
    target.status === 'REVOKED' ||
    target.status === 'EXPIRED_BURNED' ||
    target.expiredPermanently ||
    isExpired
  ) {
    res.status(409).json({
      error: 'Cannot unbind a permanently burned, revoked, or expired license key.',
    });
    return;
  }

  const upstream = await callMainApp('/api/sync/unbind-device', {
    method: 'POST',
    body: {
      licenseKey: target.licenseKey,
      keyId: target.keyId,
    },
  });

  if (upstream.configured && !upstream.ok) {
    res.status(upstream.status ?? 502).json({
      error: upstream.error ?? 'Main app rejected unbind request.',
    });
    return;
  }

  const updated: IssuedKeyRecord = {
    ...target,
    status: 'ACTIVE',
    targetDeviceId: null,
    boundDeviceId: null,
    mainAppSynced: upstream.ok ? true : target.mainAppSynced,
    lastSyncedAt: upstream.ok ? now : target.lastSyncedAt,
    syncError: upstream.ok ? null : target.syncError,
  };

  keys[idx] = updated;
  saveKeysFile(keys);

  res.json({
    record: updated,
    syncMessage: upstream.ok
      ? 'Device unbound on main app and local vault.'
      : 'Device unbound in local vault (main app bridge not configured).',
  });
});

// ---------- Live Sync Bridge Proxy Routes (Protected) ----------

app.get('/api/sync/status', requireAdminAuth, async (_req: Request, res: Response) => {
  const status = await checkMainAppStatus();
  res.json(status);
});

app.post('/api/sync/verify-device', requireAdminAuth, async (req: Request, res: Response) => {
  let deviceId: string | null = null;
  try {
    deviceId = validateAndCleanDeviceId(
      typeof req.body?.deviceId === 'string' ? req.body.deviceId : null
    );
  } catch (err) {
    res.status(400).json({
      ok: false,
      deviceId: String(req.body?.deviceId ?? ''),
      message: err instanceof Error ? err.message : 'Invalid Device ID format.',
    });
    return;
  }

  if (!deviceId) {
    res.status(400).json({
      ok: false,
      deviceId: '',
      message: 'Please enter a Device ID in format DEV-XXXX-XXXX-XXXX-XXXX.',
    });
    return;
  }

  const upstream = await callMainApp('/api/sync/verify-device', {
    method: 'POST',
    body: { deviceId },
  });

  if (!upstream.ok) {
    res.status(upstream.configured ? upstream.status ?? 502 : 503).json({
      ok: false,
      deviceId,
      message: upstream.error ?? 'Device verification unavailable.',
    });
    return;
  }

  res.json({
    ok: true,
    deviceId,
    exists:
      upstream.data && typeof upstream.data.exists === 'boolean'
        ? upstream.data.exists
        : undefined,
    message:
      upstream.data && typeof upstream.data.message === 'string'
        ? upstream.data.message
        : `Device ${deviceId} verified on main app.`,
    details: upstream.data ?? undefined,
  });
});

app.post('/api/sync/register-key', requireAdminAuth, async (req: Request, res: Response) => {
  const { licenseKey, keyId, tier, duration, expiresAt, targetDeviceId } = req.body ?? {};
  if (
    typeof licenseKey !== 'string' ||
    typeof keyId !== 'string' ||
    !isValidTier(tier) ||
    !isValidDuration(duration) ||
    typeof expiresAt !== 'number'
  ) {
    res.status(400).json({ error: 'Invalid register-key payload.' });
    return;
  }

  let cleanDeviceId: string | null = null;
  try {
    cleanDeviceId = validateAndCleanDeviceId(
      typeof targetDeviceId === 'string' ? targetDeviceId : null
    );
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid Device ID.' });
    return;
  }

  const upstream = await callMainApp('/api/sync/register-key', {
    method: 'POST',
    body: {
      licenseKey,
      keyId,
      tier,
      duration,
      expiresAt,
      targetDeviceId: cleanDeviceId,
    },
  });

  if (!upstream.ok) {
    res.status(upstream.configured ? upstream.status ?? 502 : 503).json({
      error: upstream.error ?? 'Failed to register key on main app.',
    });
    return;
  }

  // Update local sync flag if key exists locally
  const keys = loadAndReconcileKeys();
  const idx = keys.findIndex((k) => k.keyId === keyId);
  if (idx !== -1) {
    keys[idx] = {
      ...keys[idx],
      mainAppSynced: true,
      lastSyncedAt: Date.now(),
      syncError: null,
    };
    saveKeysFile(keys);
  }

  res.json({ ok: true, data: upstream.data });
});

app.post('/api/sync/revoke-key', requireAdminAuth, async (req: Request, res: Response) => {
  const { licenseKey, keyId } = req.body ?? {};
  if (typeof licenseKey !== 'string' || typeof keyId !== 'string') {
    res.status(400).json({ error: 'licenseKey and keyId are required.' });
    return;
  }

  const upstream = await callMainApp('/api/sync/revoke-key', {
    method: 'POST',
    body: { licenseKey, keyId },
  });

  if (!upstream.ok) {
    res.status(upstream.configured ? upstream.status ?? 502 : 503).json({
      error: upstream.error ?? 'Failed to revoke key on main app.',
    });
    return;
  }

  res.json({ ok: true, data: upstream.data });
});

app.post('/api/sync/unbind-device', requireAdminAuth, async (req: Request, res: Response) => {
  const { licenseKey, keyId } = req.body ?? {};
  if (typeof licenseKey !== 'string' || typeof keyId !== 'string') {
    res.status(400).json({ error: 'licenseKey and keyId are required.' });
    return;
  }

  const keys = loadAndReconcileKeys();
  const local = keys.find((k) => k.keyId === keyId);
  if (
    local &&
    (local.status === 'REVOKED' ||
      local.status === 'EXPIRED_BURNED' ||
      local.expiredPermanently ||
      (local.duration !== 'LIFETIME' && Date.now() >= local.expiresAt))
  ) {
    res.status(409).json({
      error: 'Cannot unbind a permanently burned, revoked, or expired key.',
    });
    return;
  }

  const upstream = await callMainApp('/api/sync/unbind-device', {
    method: 'POST',
    body: { licenseKey, keyId },
  });

  if (!upstream.ok) {
    res.status(upstream.configured ? upstream.status ?? 502 : 503).json({
      error: upstream.error ?? 'Failed to unbind device on main app.',
    });
    return;
  }

  res.json({ ok: true, data: upstream.data });
});

app.get('/api/sync/list-keys', requireAdminAuth, async (_req: Request, res: Response) => {
  const localKeys = loadAndReconcileKeys();
  const upstream = await callMainApp('/api/sync/list-keys', { method: 'GET' });

  if (!upstream.ok) {
    const sorted = [...localKeys].sort((a, b) => b.createdAt - a.createdAt);
    res.status(upstream.configured ? upstream.status ?? 502 : 200).json({
      synced: false,
      configured: upstream.configured,
      message: upstream.error ?? 'Local vault loaded.',
      keys: sorted,
    });
    return;
  }

  const { keys: merged, updatedCount } = mergeRemoteKeyStates(localKeys, upstream.data);
  if (updatedCount > 0) {
    saveKeysFile(merged);
  }
  const sorted = [...merged].sort((a, b) => b.createdAt - a.createdAt);
  res.json({
    synced: true,
    configured: true,
    updatedCount,
    message: `Synced live state for ${updatedCount} key(s) from main app.`,
    keys: sorted,
  });
});

// ---------- Vite Middleware / Static Serving ----------

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production' && fs.existsSync(path.resolve(process.cwd(), 'dist'));

async function startServer() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`BLACK PANTHER KEY VAULT listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
