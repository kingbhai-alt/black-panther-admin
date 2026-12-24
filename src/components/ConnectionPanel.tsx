import { useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Link2,
  RefreshCw,
  SearchCheck,
  Unplug,
  XCircle,
} from 'lucide-react';
import type { SyncStatusResponse, VerifyDeviceResponse } from '../types/license';
import { isValidDeviceId, normalizeDeviceIdInput } from '../utils/licenseFormat';

interface ConnectionPanelProps {
  status: SyncStatusResponse | null;
  loading: boolean;
  onRefresh: () => void;
  onVerifyDevice: (deviceId: string) => Promise<VerifyDeviceResponse>;
}

export function ConnectionPanel({
  status,
  loading,
  onRefresh,
  onVerifyDevice,
}: ConnectionPanelProps) {
  const [deviceInput, setDeviceInput] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [verifyResult, setVerifyResult] = useState<VerifyDeviceResponse | null>(null);

  async function handleVerify(e: FormEvent) {
    e.preventDefault();
    setVerifyError(null);
    setVerifyResult(null);

    const normalized = normalizeDeviceIdInput(deviceInput);
    if (!normalized) {
      setVerifyError('Enter a Device ID to verify.');
      return;
    }
    if (!isValidDeviceId(normalized)) {
      setVerifyError('Format must be DEV-XXXX-XXXX-XXXX-XXXX.');
      return;
    }

    setVerifying(true);
    try {
      const res = await onVerifyDevice(normalized);
      setVerifyResult(res);
      if (!res.ok) {
        setVerifyError(res.message);
      }
    } catch {
      setVerifyError('Unable to reach device verification endpoint.');
    } finally {
      setVerifying(false);
    }
  }

  const secretItems = [
    {
      label: 'ADMIN_LOGIN_PASSWORD',
      ok: status ? status.adminPasswordConfigured : false,
      note:
        status?.passwordSource === 'env'
          ? 'Environment secret'
          : status?.passwordSource === 'claimed'
            ? 'Claimed local hash'
            : 'Missing',
    },
    {
      label: 'LICENSE_SIGNING_SECRET',
      ok: status ? status.signingSecretConfigured : false,
      note: status?.signingSecretConfigured ? 'Configured' : 'Ephemeral session key',
    },
    {
      label: 'ADMIN_PANEL_SYNC_TOKEN',
      ok: status ? status.syncTokenConfigured : false,
      note: status?.syncTokenConfigured ? 'Configured' : 'Not set',
    },
    {
      label: 'MAIN_APP_URL',
      ok: status ? Boolean(status.mainAppHost) : false,
      note: status?.mainAppHost ?? 'Not set',
    },
  ];

  return (
    <section
      id="bridge"
      aria-labelledby="bridge-heading"
      className="bg-[#0D0A16] border border-[#241D38] rounded-xl p-6"
    >
      <div className="pb-5 border-b border-[#1D172E]">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {status?.connected ? (
              <Link2 className="w-5 h-5 text-[#34D399] shrink-0" aria-hidden="true" />
            ) : (
              <Unplug className="w-5 h-5 text-[#FBBF24] shrink-0" aria-hidden="true" />
            )}
            <h2 id="bridge-heading" className="text-lg font-semibold text-[#F4F1FA] truncate">
              Main App Sync Bridge
            </h2>
          </div>

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="h-9 px-3 rounded-lg border border-[#2E2448] hover:border-[#9333EA] text-[#D6CEE6] hover:text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{loading ? 'Checking…' : 'Check Status'}</span>
          </button>
        </div>
        <p className="mt-2 text-sm text-[#A59BB8] leading-relaxed">
          {status ? status.message : 'Checking live bridge status…'}
        </p>
      </div>

      {/* Server secret configuration checklist (boolean state only, never values) */}
      <div className="space-y-3 py-5 border-b border-[#1D172E]">
        {secretItems.map((item) => (
          <div key={item.label} className="flex items-center justify-between gap-3 py-0.5">
            <div className="flex items-center gap-2 min-w-0">
              {item.ok ? (
                <CheckCircle2 className="w-4 h-4 text-[#34D399] shrink-0" aria-hidden="true" />
              ) : (
                <XCircle className="w-4 h-4 text-[#8B80A1] shrink-0" aria-hidden="true" />
              )}
              <span className="font-mono text-xs text-[#E8E2F4]">{item.label}</span>
            </div>
            <span
              className={`text-xs whitespace-nowrap shrink-0 ${
                item.ok ? 'text-[#34D399]' : 'text-[#A59BB8]'
              }`}
            >
              {item.note}
            </span>
          </div>
        ))}
      </div>

      {/* Verify Device on Main App */}
      <form onSubmit={handleVerify} className="pt-5" noValidate>
        <label
          htmlFor="verify-device-input"
          className="block text-sm font-medium text-[#D6CEE6] mb-2"
        >
          Verify Device ID on Main App
        </label>
        <div className="flex flex-col sm:flex-row gap-2.5">
          <input
            id="verify-device-input"
            type="text"
            value={deviceInput}
            onChange={(e) => {
              setDeviceInput(e.target.value);
              if (verifyError) setVerifyError(null);
            }}
            placeholder="DEV-A1B2-C3D4-E5F6-7890"
            className="flex-1 h-10 px-3.5 rounded-lg bg-[#09080E] border border-[#2E2448] font-mono text-sm text-[#F4F1FA] placeholder:text-[#665C7A] focus:border-[#9333EA] focus:outline-none uppercase"
          />
          <button
            type="submit"
            disabled={verifying}
            className="h-10 px-4 rounded-lg bg-[#1C1630] hover:bg-[#271E42] border border-[#3B2E5C] text-[#F4F1FA] text-sm font-medium flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-60"
          >
            <SearchCheck className="w-4 h-4 text-[#C084FC]" aria-hidden="true" />
            <span>{verifying ? 'Verifying…' : 'Verify Device'}</span>
          </button>
        </div>

        {verifyError && (
          <p role="alert" className="mt-2 text-xs text-[#FCA5A5]">
            {verifyError}
          </p>
        )}
        {verifyResult && verifyResult.ok && (
          <p role="status" className="mt-2 text-xs text-[#34D399]">
            {verifyResult.message}
          </p>
        )}
      </form>
    </section>
  );
}
