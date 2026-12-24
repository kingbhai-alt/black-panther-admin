import fs from 'node:fs';
import path from 'node:path';
import type { IssuedKeyRecord, LicenseStatus } from '../src/types/license';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const KEYS_FILE = path.resolve(DATA_DIR, 'issued_keys.json');
const ADMIN_AUTH_FILE = path.resolve(DATA_DIR, 'admin_auth.json');

function assertConfinedPath(targetPath: string): void {
  const resolved = path.resolve(targetPath);
  if (!resolved.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Refusing filesystem access outside data directory.');
  }
}

export function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
  try {
    fs.chmodSync(DATA_DIR, 0o700);
  } catch {
    // Ignore chmod failures on filesystems that do not support POSIX mode bits.
  }
}

export function atomicWriteJson(targetPath: string, data: unknown): void {
  assertConfinedPath(targetPath);
  ensureDataDir();

  const tmpPath = path.resolve(
    DATA_DIR,
    `.${path.basename(targetPath)}.${process.pid}.${Date.now()}.${Math.random()
      .toString(36)
      .slice(2, 8)}.tmp`
  );
  assertConfinedPath(tmpPath);

  const payload = `${JSON.stringify(data, null, 2)}\n`;
  const fd = fs.openSync(tmpPath, 'w', 0o600);
  try {
    fs.writeFileSync(fd, payload, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }

  fs.renameSync(tmpPath, targetPath);
  try {
    fs.chmodSync(targetPath, 0o600);
  } catch {
    // Ignore chmod errors on non-POSIX environments.
  }
}

export interface StoredKeysFile {
  version: 1;
  updatedAt: number;
  keys: IssuedKeyRecord[];
}

export function readKeysFile(): IssuedKeyRecord[] {
  assertConfinedPath(KEYS_FILE);
  if (!fs.existsSync(KEYS_FILE)) {
    return [];
  }

  try {
    const raw = fs.readFileSync(KEYS_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StoredKeysFile>;
    if (Array.isArray(parsed.keys)) {
      return parsed.keys;
    }
    return [];
  } catch {
    return [];
  }
}

export function saveKeysFile(keys: IssuedKeyRecord[]): void {
  const payload: StoredKeysFile = {
    version: 1,
    updatedAt: Date.now(),
    keys,
  };
  atomicWriteJson(KEYS_FILE, payload);
}

/**
 * Transitions expired non-burned keys to EXPIRED_BURNED permanently.
 * Never deletes any key record.
 */
export function reconcileExpiredKeys(
  keys: IssuedKeyRecord[],
  nowMs: number = Date.now()
): { keys: IssuedKeyRecord[]; changed: boolean } {
  let changed = false;
  const next = keys.map((item) => {
    if (
      item.status !== 'REVOKED' &&
      item.status !== 'EXPIRED_BURNED' &&
      !item.expiredPermanently &&
      item.duration !== 'LIFETIME' &&
      nowMs >= item.expiresAt
    ) {
      changed = true;
      return {
        ...item,
        status: 'EXPIRED_BURNED' as LicenseStatus,
        expiredPermanently: true,
        burnedAt: item.burnedAt ?? nowMs,
      };
    }
    return item;
  });

  return { keys: next, changed };
}

export function loadAndReconcileKeys(nowMs: number = Date.now()): IssuedKeyRecord[] {
  const current = readKeysFile();
  const { keys, changed } = reconcileExpiredKeys(current, nowMs);
  if (changed) {
    saveKeysFile(keys);
  }
  return keys;
}

export interface AdminAuthRecord {
  version: 1;
  salt: string;
  hash: string;
  claimedAt: number;
}

export function readClaimedAdminAuth(): AdminAuthRecord | null {
  assertConfinedPath(ADMIN_AUTH_FILE);
  if (!fs.existsSync(ADMIN_AUTH_FILE)) {
    return null;
  }
  try {
    const raw = fs.readFileSync(ADMIN_AUTH_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<AdminAuthRecord>;
    if (
      parsed &&
      typeof parsed.salt === 'string' &&
      typeof parsed.hash === 'string' &&
      parsed.salt.length > 0 &&
      parsed.hash.length > 0
    ) {
      return {
        version: 1,
        salt: parsed.salt,
        hash: parsed.hash,
        claimedAt: typeof parsed.claimedAt === 'number' ? parsed.claimedAt : Date.now(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveClaimedAdminAuth(record: AdminAuthRecord): void {
  atomicWriteJson(ADMIN_AUTH_FILE, record);
}
