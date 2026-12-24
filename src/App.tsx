import { useCallback, useEffect, useMemo, useState } from 'react';
import { Lock } from 'lucide-react';
import { AuthGate } from './components/AuthGate';
import { ConfirmDialog } from './components/ConfirmDialog';
import { ConnectionPanel } from './components/ConnectionPanel';
import { KeyGeneratorPanel } from './components/KeyGeneratorPanel';
import { KeysTable } from './components/KeysTable';
import { QrCodeModal } from './components/QrCodeModal';
import type {
  AuthStateResponse,
  GenerateKeyRequest,
  GenerateKeyResponse,
  IssuedKeyRecord,
  SyncStatusResponse,
  VerifyDeviceResponse,
} from './types/license';
import { getEffectiveStatus } from './utils/licenseFormat';

interface ToastMessage {
  id: number;
  tone: 'success' | 'error' | 'info';
  text: string;
}

export default function App() {
  // Strictly in-memory admin session token (never localStorage or sessionStorage).
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [setupRequired, setSetupRequired] = useState(false);
  const [passwordSource, setPasswordSource] = useState<'env' | 'claimed' | 'none'>('none');

  const [keys, setKeys] = useState<IssuedKeyRecord[]>([]);
  const [keysLoading, setKeysLoading] = useState(false);
  const [syncingKeys, setSyncingKeys] = useState(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatusResponse | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [busyKeyId, setBusyKeyId] = useState<string | null>(null);

  const [qrRecord, setQrRecord] = useState<IssuedKeyRecord | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<IssuedKeyRecord | null>(null);
  const [revoking, setRevoking] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  // Live 1-second tick for real-time countdown timers
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const showToast = useCallback((tone: ToastMessage['tone'], text: string) => {
    const id = Date.now();
    setToast({ id, tone, text });
    window.setTimeout(() => {
      setToast((prev) => (prev && prev.id === id ? null : prev));
    }, 4000);
  }, []);

  // Check initial auth gate state on mount
  useEffect(() => {
    let active = true;
    fetch('/api/auth/state')
      .then((res) => res.json())
      .then((data: AuthStateResponse) => {
        if (!active) return;
        setSetupRequired(Boolean(data.setupRequired));
        setPasswordSource(data.passwordSource ?? 'none');
      })
      .catch(() => {
        if (!active) return;
        showToast('error', 'Unable to reach vault server.');
      })
      .finally(() => {
        if (active) setAuthLoading(false);
      });
    return () => {
      active = false;
    };
  }, [showToast]);

  const authFetch = useCallback(
    async (url: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      if (sessionToken) {
        headers.set('Authorization', `Bearer ${sessionToken}`);
      }
      if (init.body && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      const res = await fetch(url, { ...init, headers });
      if (res.status === 401) {
        setSessionToken(null);
        showToast('error', 'Session expired. Please sign in again.');
      }
      return res;
    },
    [sessionToken, showToast]
  );

  const loadKeys = useCallback(async () => {
    if (!sessionToken) return;
    setKeysLoading(true);
    try {
      const res = await authFetch('/api/keys');
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.keys)) {
        setKeys(data.keys);
      }
    } catch {
      showToast('error', 'Failed to load license keys.');
    } finally {
      setKeysLoading(false);
    }
  }, [sessionToken, authFetch, showToast]);

  const loadSyncStatus = useCallback(async () => {
    if (!sessionToken) return;
    setStatusLoading(true);
    try {
      const res = await authFetch('/api/sync/status');
      if (!res.ok) return;
      const data: SyncStatusResponse = await res.json();
      setSyncStatus(data);
    } catch {
      showToast('error', 'Unable to check main app sync status.');
    } finally {
      setStatusLoading(false);
    }
  }, [sessionToken, authFetch, showToast]);

  useEffect(() => {
    if (sessionToken) {
      loadKeys();
      loadSyncStatus();
    }
  }, [sessionToken, loadKeys, loadSyncStatus]);

  async function handleLogout() {
    const token = sessionToken;
    setSessionToken(null);
    setKeys([]);
    setSyncStatus(null);
    setQrRecord(null);
    setRevokeTarget(null);
    if (token) {
      fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {});
    }
  }

  async function handleGenerateKey(payload: GenerateKeyRequest): Promise<GenerateKeyResponse> {
    const res = await authFetch('/api/keys/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(typeof data.error === 'string' ? data.error : 'Key generation failed.');
    }
    const result = data as GenerateKeyResponse;
    setKeys((prev) => [result.record, ...prev]);
    showToast(
      result.syncResult.synced ? 'success' : 'info',
      `Minted ${result.record.keyId} · ${result.syncResult.message}`
    );
    return result;
  }

  async function handleSyncAllKeys() {
    setSyncingKeys(true);
    try {
      const res = await authFetch('/api/sync/list-keys');
      const data = await res.json().catch(() => ({}));
      if (Array.isArray(data.keys)) {
        setKeys(data.keys);
      }
      if (data.synced) {
        showToast('success', data.message ?? 'Synced keys with main app.');
      } else {
        showToast('info', data.message ?? 'Local vault refreshed.');
      }
      loadSyncStatus();
    } catch {
      showToast('error', 'Failed to sync keys from main app.');
    } finally {
      setSyncingKeys(false);
    }
  }

  async function handleVerifyDevice(deviceId: string): Promise<VerifyDeviceResponse> {
    const res = await authFetch('/api/sync/verify-device', {
      method: 'POST',
      body: JSON.stringify({ deviceId }),
    });
    const data = (await res.json().catch(() => ({}))) as VerifyDeviceResponse;
    return {
      ok: Boolean(data.ok),
      deviceId,
      exists: data.exists,
      message: data.message ?? 'Device verification completed.',
      details: data.details,
    };
  }

  async function handleConfirmRevoke() {
    if (!revokeTarget) return;
    setRevoking(true);
    setBusyKeyId(revokeTarget.keyId);
    try {
      const res = await authFetch(
        `/api/keys/${encodeURIComponent(revokeTarget.keyId)}/revoke`,
        {
          method: 'POST',
          body: JSON.stringify({ reason: 'Revoked via Admin Key Vault' }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast('error', typeof data.error === 'string' ? data.error : 'Revoke failed.');
        return;
      }
      if (data.record) {
        setKeys((prev) =>
          prev.map((item) => (item.keyId === data.record.keyId ? data.record : item))
        );
      }
      showToast('info', data.syncMessage ?? 'Key permanently revoked and burned.');
      setRevokeTarget(null);
    } catch {
      showToast('error', 'Unable to revoke key right now.');
    } finally {
      setRevoking(false);
      setBusyKeyId(null);
    }
  }

  async function handleUnbindDevice(record: IssuedKeyRecord) {
    setBusyKeyId(record.keyId);
    try {
      const res = await authFetch(
        `/api/keys/${encodeURIComponent(record.keyId)}/unbind`,
        { method: 'POST' }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast('error', typeof data.error === 'string' ? data.error : 'Unbind failed.');
        return;
      }
      if (data.record) {
        setKeys((prev) =>
          prev.map((item) => (item.keyId === data.record.keyId ? data.record : item))
        );
      }
      showToast('success', data.syncMessage ?? 'Device unbound.');
    } catch {
      showToast('error', 'Unable to unbind device right now.');
    } finally {
      setBusyKeyId(null);
    }
  }

  const metrics = useMemo(() => {
    let active = 0;
    let locked = 0;
    let burned = 0;
    for (const k of keys) {
      const s = getEffectiveStatus(k, nowMs);
      if (s === 'ACTIVE') active += 1;
      else if (s === 'LOCKED') locked += 1;
      else burned += 1;
    }
    return { total: keys.length, active, locked, burned };
  }, [keys, nowMs]);

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#09080E] flex items-center justify-center">
        <div className="text-sm text-[#A59BB8]">Loading vault…</div>
      </div>
    );
  }

  if (!sessionToken) {
    return (
      <AuthGate
        setupRequired={setupRequired}
        passwordSource={passwordSource}
        onAuthenticated={(token, source) => {
          setSetupRequired(false);
          setPasswordSource(source);
          setSessionToken(token);
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#09080E] text-[#F4F1FA] flex flex-col">
      {/* Top Bar Contract: 3 clean zones, single-line controls */}
      <header className="sticky top-0 z-30 bg-[#09080E]/92 backdrop-blur-md border-b border-[#1D172E]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="text-base sm:text-lg font-bold tracking-tight text-[#F4F1FA] whitespace-nowrap shrink-0"
          >
            BLACK PANTHER KEY VAULT
          </a>

          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-6 text-sm font-medium text-[#A59BB8]"
          >
            <a
              href="#overview"
              className="hover:text-[#F4F1FA] transition-colors whitespace-nowrap shrink-0"
            >
              Overview
            </a>
            <a
              href="#generator"
              className="hover:text-[#F4F1FA] transition-colors whitespace-nowrap shrink-0"
            >
              Generator
            </a>
            <a
              href="#keys"
              className="hover:text-[#F4F1FA] transition-colors whitespace-nowrap shrink-0"
            >
              Keys
            </a>
            <a
              href="#bridge"
              className="hover:text-[#F4F1FA] transition-colors whitespace-nowrap shrink-0"
            >
              Bridge
            </a>
          </nav>

          <button
            type="button"
            onClick={handleLogout}
            className="h-9 px-3.5 rounded-lg border border-[#2E2448] hover:border-[#9333EA] text-xs font-medium text-[#D6CEE6] hover:text-white flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
          >
            <Lock className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Lock Vault</span>
          </button>
        </div>
      </header>

      <main
        id="top"
        className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8"
      >
        {/* Overview KPI Row */}
        <section id="overview" aria-label="Vault summary">
          <div className="mb-6">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#F4F1FA] text-balance">
              Encrypted License Control Panel
            </h1>
            <p className="mt-1.5 text-sm text-[#A59BB8]">
              AES-256-GCM key minting, device-lock enforcement, and permanent burn ledger.
            </p>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-[#0D0A16] border border-[#241D38] rounded-xl p-5">
              <div className="text-xs font-medium text-[#A59BB8]">Total Issued</div>
              <div className="mt-2 font-mono tabular-nums text-2xl sm:text-3xl font-semibold text-[#F4F1FA]">
                {metrics.total}
              </div>
              <div className="mt-1 text-xs text-[#8B80A1]">Permanent audit ledger</div>
            </div>

            <div className="bg-[#0D0A16] border border-[#241D38] rounded-xl p-5">
              <div className="text-xs font-medium text-[#A59BB8]">Active (Waiting Device)</div>
              <div className="mt-2 font-mono tabular-nums text-2xl sm:text-3xl font-semibold text-[#34D399]">
                {metrics.active}
              </div>
              <div className="mt-1 text-xs text-[#8B80A1]">Ready for first login</div>
            </div>

            <div className="bg-[#0D0A16] border border-[#241D38] rounded-xl p-5">
              <div className="text-xs font-medium text-[#A59BB8]">Device Locked</div>
              <div className="mt-2 font-mono tabular-nums text-2xl sm:text-3xl font-semibold text-[#C084FC]">
                {metrics.locked}
              </div>
              <div className="mt-1 text-xs text-[#8B80A1]">Bound to hardware ID</div>
            </div>

            <div className="bg-[#0D0A16] border border-[#241D38] rounded-xl p-5">
              <div className="text-xs font-medium text-[#A59BB8]">Burned (Expired / Revoked)</div>
              <div className="mt-2 font-mono tabular-nums text-2xl sm:text-3xl font-semibold text-[#FCA5A5]">
                {metrics.burned}
              </div>
              <div className="mt-1 text-xs text-[#8B80A1]">Cannot be reactivated</div>
            </div>
          </div>
        </section>

        {/* Generator + Connection Bridge Grid */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <div className="xl:col-span-7">
            <KeyGeneratorPanel
              onGenerate={handleGenerateKey}
              onOpenQr={setQrRecord}
              signingSecretConfigured={syncStatus ? syncStatus.signingSecretConfigured : true}
            />
          </div>
          <div className="xl:col-span-5">
            <ConnectionPanel
              status={syncStatus}
              loading={statusLoading}
              onRefresh={loadSyncStatus}
              onVerifyDevice={handleVerifyDevice}
            />
          </div>
        </div>

        {/* Live Keys Table / Mobile Cards */}
        <KeysTable
          keys={keys}
          loading={keysLoading}
          syncing={syncingKeys}
          nowMs={nowMs}
          busyKeyId={busyKeyId}
          onSyncAll={handleSyncAllKeys}
          onOpenQr={setQrRecord}
          onRequestRevoke={setRevokeTarget}
          onUnbindDevice={handleUnbindDevice}
        />
      </main>

      <footer className="border-t border-[#1D172E] py-6 px-4 sm:px-6 lg:px-8">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[#8B80A1]">
          <span>Black Panther Key Vault</span>
          <span>AES-256-GCM encrypted licensing · Atomic local persistence</span>
        </div>
      </footer>

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 right-5 z-40 max-w-sm rounded-lg border px-4 py-3 text-sm font-medium shadow-lg ${
            toast.tone === 'success'
              ? 'bg-[#0D1A15] border-[#34D399]/40 text-[#A7F3D0]'
              : toast.tone === 'error'
                ? 'bg-[#1F0E14] border-[#F87171]/40 text-[#FECACA]'
                : 'bg-[#141022] border-[#9333EA]/40 text-[#E9D5FF]'
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* Modals */}
      <QrCodeModal record={qrRecord} onClose={() => setQrRecord(null)} />
      <ConfirmDialog
        open={Boolean(revokeTarget)}
        title="Revoke & Permanently Burn Key?"
        description={
          revokeTarget
            ? `This will permanently burn ${revokeTarget.keyId} (${revokeTarget.tier} · ${revokeTarget.duration}) on both the local vault and main app. Burned keys remain in the audit log and can never be unbound or reactivated.`
            : ''
        }
        confirmLabel="Revoke & Burn Key"
        busy={revoking}
        onConfirm={handleConfirmRevoke}
        onCancel={() => {
          if (!revoking) setRevokeTarget(null);
        }}
      />
    </div>
  );
}
