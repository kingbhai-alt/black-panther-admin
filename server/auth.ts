import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { readClaimedAdminAuth, saveClaimedAdminAuth } from './store';

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

interface SessionEntry {
  token: string;
  createdAt: number;
  expiresAt: number;
}

const activeSessions = new Map<string, SessionEntry>();

function pruneExpiredSessions(nowMs: number = Date.now()): void {
  for (const [token, entry] of activeSessions.entries()) {
    if (nowMs >= entry.expiresAt) {
      activeSessions.delete(token);
    }
  }
}

function constantTimeEquals(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function hashPasswordScrypt(password: string, saltHex: string): string {
  return crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), 64).toString('hex');
}

export function getEnvAdminPassword(): string {
  return (process.env.ADMIN_LOGIN_PASSWORD ?? '').trim();
}

export function getPasswordSource(): 'env' | 'claimed' | 'none' {
  if (getEnvAdminPassword().length > 0) {
    return 'env';
  }
  if (readClaimedAdminAuth() !== null) {
    return 'claimed';
  }
  return 'none';
}

export function isSetupRequired(): boolean {
  return getPasswordSource() === 'none';
}

export function claimInitialAdminPassword(password: string): { ok: true } | { ok: false; error: string } {
  if (getEnvAdminPassword().length > 0) {
    return {
      ok: false,
      error: 'Admin password is already configured via environment variables.',
    };
  }
  if (readClaimedAdminAuth() !== null) {
    return {
      ok: false,
      error: 'Vault admin password has already been claimed.',
    };
  }
  if (typeof password !== 'string' || password.length < 8) {
    return {
      ok: false,
      error: 'Choose a password of at least 8 characters.',
    };
  }

  const salt = crypto.randomBytes(16).toString('hex');
  const hash = hashPasswordScrypt(password, salt);
  saveClaimedAdminAuth({
    version: 1,
    salt,
    hash,
    claimedAt: Date.now(),
  });
  return { ok: true };
}

export function verifyAdminPassword(candidate: string): boolean {
  if (typeof candidate !== 'string' || candidate.length === 0) {
    return false;
  }

  const envPassword = getEnvAdminPassword();
  if (envPassword.length > 0) {
    return constantTimeEquals(candidate, envPassword);
  }

  const claimed = readClaimedAdminAuth();
  if (!claimed) {
    return false;
  }

  const derived = hashPasswordScrypt(candidate, claimed.salt);
  const a = Buffer.from(derived, 'hex');
  const b = Buffer.from(claimed.hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function createAdminSession(): { token: string; expiresAt: number } {
  pruneExpiredSessions();
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;
  activeSessions.set(token, { token, createdAt: now, expiresAt });
  return { token, expiresAt };
}

export function revokeAdminSession(token: string | null): void {
  if (token) {
    activeSessions.delete(token);
  }
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') {
    return null;
  }
  const match = header.match(/^Bearer\s+([A-Za-z0-9._-]+)$/);
  return match ? match[1] : null;
}

export function isValidSessionToken(token: string | null): boolean {
  if (!token) {
    return false;
  }
  pruneExpiredSessions();
  const entry = activeSessions.get(token);
  if (!entry) {
    return false;
  }
  return Date.now() < entry.expiresAt;
}

export function requireAdminAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!isValidSessionToken(token)) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  next();
}
