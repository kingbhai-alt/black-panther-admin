import { useMemo, useState } from 'react';
import {
  Ban,
  Check,
  Copy,
  QrCode,
  RefreshCw,
  Search,
  Unlink,
} from 'lucide-react';
import type { IssuedKeyRecord, LicenseStatus } from '../types/license';
import {
  canUnbindKey,
  formatCountdown,
  formatTimestamp,
  getEffectiveStatus,
  getStatusLabel,
  truncateKey,
} from '../utils/licenseFormat';

type StatusFilter = 'ALL' | LicenseStatus;

interface KeysTableProps {
  keys: IssuedKeyRecord[];
  loading: boolean;
  syncing: boolean;
  nowMs: number;
  busyKeyId: string | null;
  onSyncAll: () => void;
  onOpenQr: (record: IssuedKeyRecord) => void;
  onRequestRevoke: (record: IssuedKeyRecord) => void;
  onUnbindDevice: (record: IssuedKeyRecord) => void;
}

const FILTER_OPTIONS: { id: StatusFilter; label: string }[] = [
  { id: 'ALL', label: 'All' },
  { id: 'ACTIVE', label: 'Active' },
  { id: 'LOCKED', label: 'Locked' },
  { id: 'EXPIRED_BURNED', label: 'Expired' },
  { id: 'REVOKED', label: 'Revoked' },
];

function getStatusBadgeClasses(status: LicenseStatus): string {
  switch (status) {
    case 'ACTIVE':
      return 'bg-[#34D399]/12 text-[#34D399] border-[#34D399]/30';
    case 'LOCKED':
      return 'bg-[#C084FC]/12 text-[#D8B4FE] border-[#C084FC]/30';
    case 'EXPIRED_BURNED':
      return 'bg-[#FBBF24]/12 text-[#FCD34D] border-[#FBBF24]/30';
    case 'REVOKED':
      return 'bg-[#F87171]/12 text-[#FCA5A5] border-[#F87171]/30';
  }
}

export function KeysTable({
  keys,
  loading,
  syncing,
  nowMs,
  busyKeyId,
  onSyncAll,
  onOpenQr,
  onRequestRevoke,
  onUnbindDevice,
}: KeysTableProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return keys.filter((record) => {
      const effective = getEffectiveStatus(record, nowMs);
      if (statusFilter !== 'ALL' && effective !== statusFilter) {
        return false;
      }
      if (!query) return true;
      return (
        record.keyId.toLowerCase().includes(query) ||
        record.licenseKey.toLowerCase().includes(query) ||
        record.label.toLowerCase().includes(query) ||
        (record.boundDeviceId ?? '').toLowerCase().includes(query) ||
        (record.targetDeviceId ?? '').toLowerCase().includes(query) ||
        record.tier.toLowerCase().includes(query)
      );
    });
  }, [keys, search, statusFilter, nowMs]);

  async function handleCopyKey(record: IssuedKeyRecord) {
    try {
      await navigator.clipboard.writeText(record.licenseKey);
      setCopiedId(record.keyId);
      setTimeout(() => {
        setCopiedId((prev) => (prev === record.keyId ? null : prev));
      }, 1600);
    } catch {
      // Clipboard API unavailable
    }
  }

  return (
    <section
      id="keys"
      aria-labelledby="keys-heading"
      className="bg-[#0D0A16] border border-[#241D38] rounded-xl overflow-hidden"
    >
      <div className="p-6 pb-4 border-b border-[#1D172E]">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
          <div>
            <h2 id="keys-heading" className="text-lg font-semibold text-[#F4F1FA]">
              Issued License Keys
            </h2>
            <p className="mt-1 text-xs text-[#A59BB8] tabular-nums">
              {filtered.length} shown · {keys.length} total stored in{' '}
              <span className="font-mono text-[#D6CEE6]">data/issued_keys.json</span>
            </p>
          </div>

          <button
            type="button"
            onClick={onSyncAll}
            disabled={syncing}
            className="h-9 px-3.5 rounded-lg border border-[#2E2448] hover:border-[#9333EA] text-[#D6CEE6] hover:text-white text-xs font-medium flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            <span>{syncing ? 'Syncing…' : 'Sync Status'}</span>
          </button>
        </div>

        <div className="flex flex-col lg:flex-row lg:items-center gap-3">
          <div className="relative flex-1 max-w-md">
            <label htmlFor="keys-search" className="sr-only">
              Search keys by Device ID, Key ID, or label
            </label>
            <Search
              className="w-4 h-4 text-[#8B80A1] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              id="keys-search"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search Device ID, Key ID, or label…"
              className="w-full h-10 pl-9 pr-3.5 rounded-lg bg-[#09080E] border border-[#2E2448] text-sm text-[#F4F1FA] placeholder:text-[#665C7A] focus:border-[#9333EA] focus:outline-none"
            />
          </div>

          <div
            role="group"
            aria-label="Filter keys by status"
            className="flex flex-nowrap overflow-x-auto items-center gap-1 p-1 rounded-lg bg-[#09080E] border border-[#241D38]"
          >
            {FILTER_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setStatusFilter(opt.id)}
                aria-pressed={statusFilter === opt.id}
                className={`h-8 px-3 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  statusFilter === opt.id
                    ? 'bg-[#271E42] text-white'
                    : 'text-[#A59BB8] hover:text-[#F4F1FA]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Loading skeleton */}
      {loading ? (
        <div className="p-6 space-y-3" aria-label="Loading license keys">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-12 rounded-lg bg-[#141022] border border-[#1D172E] animate-pulse"
            />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="px-6 py-12 text-center">
          <p className="text-sm font-medium text-[#D6CEE6]">
            {keys.length === 0
              ? 'No license keys minted yet.'
              : 'No keys match your current search or filter.'}
          </p>
          <p className="mt-1 text-xs text-[#8B80A1]">
            {keys.length === 0
              ? 'Use the generator above to mint your first AES-256-GCM license key.'
              : 'Try clearing the search query or selecting All.'}
          </p>
        </div>
      ) : (
        <>
          {/* Desktop High-Density Table */}
          <div className="hidden lg:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1D172E] bg-[#0B0913] text-xs font-medium text-[#8B80A1]">
                  <th className="py-3 pl-6 pr-4 font-medium">Key &amp; Label</th>
                  <th className="py-3 px-4 font-medium">Spec</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium text-right">Countdown</th>
                  <th className="py-3 pl-4 pr-6 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1A142B] text-sm">
                {filtered.map((record) => {
                  const effectiveStatus = getEffectiveStatus(record, nowMs);
                  const statusLabel = getStatusLabel(record, nowMs);
                  const isBurned =
                    effectiveStatus === 'REVOKED' || effectiveStatus === 'EXPIRED_BURNED';
                  const allowUnbind = canUnbindKey(record, nowMs);
                  const isBusy = busyKeyId === record.keyId;

                  return (
                    <tr
                      key={record.keyId}
                      className="hover:bg-[#130E21]/70 transition-colors"
                    >
                      <td className="py-3.5 pl-6 pr-4 align-top">
                        <div className="font-mono text-xs font-semibold text-[#F4F1FA]">
                          {record.keyId}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-[#A59BB8]">
                          {truncateKey(record.licenseKey, 18, 10)}
                        </div>
                        {record.label && (
                          <div className="mt-1 text-xs text-[#C084FC] truncate max-w-[260px]">
                            {record.label}
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-4 align-top whitespace-nowrap">
                        <div className="text-xs font-medium text-[#F4F1FA]">
                          {record.tier} · {record.duration}
                        </div>
                        <div className="mt-0.5 text-xs text-[#8B80A1]">
                          {record.format} · {record.mainAppSynced ? 'Synced' : 'Local'}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 align-top">
                        <span
                          className={`inline-flex items-center px-2.5 py-1 rounded-md border font-mono text-[11px] font-medium whitespace-nowrap ${getStatusBadgeClasses(
                            effectiveStatus
                          )}`}
                        >
                          {statusLabel}
                        </span>
                        {record.burnedAt && (
                          <div className="mt-1 text-[11px] text-[#8B80A1] tabular-nums">
                            Burned {formatTimestamp(record.burnedAt)}
                          </div>
                        )}
                        {record.revokedReason && (
                          <div className="mt-0.5 text-[11px] text-[#FCA5A5] truncate max-w-[220px]">
                            {record.revokedReason}
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-4 align-top text-right whitespace-nowrap">
                        <div
                          className={`font-mono tabular-nums text-xs font-semibold ${
                            isBurned
                              ? 'text-[#8B80A1]'
                              : effectiveStatus === 'ACTIVE'
                                ? 'text-[#34D399]'
                                : 'text-[#D8B4FE]'
                          }`}
                        >
                          {formatCountdown(
                            record.expiresAt,
                            nowMs,
                            record.duration,
                            effectiveStatus
                          )}
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#8B80A1] tabular-nums">
                          {formatTimestamp(record.createdAt)}
                        </div>
                      </td>

                      <td className="py-3.5 pl-4 pr-6 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleCopyKey(record)}
                            aria-label={`Copy key ${record.keyId}`}
                            className="h-8 px-2.5 rounded-md border border-[#2E2448] hover:border-[#9333EA] text-[#D6CEE6] hover:text-white text-xs inline-flex items-center gap-1 cursor-pointer transition-colors"
                          >
                            {copiedId === record.keyId ? (
                              <Check className="w-3.5 h-3.5 text-[#34D399]" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            <span>{copiedId === record.keyId ? 'Copied' : 'Copy'}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => onOpenQr(record)}
                            aria-label={`Share QR code for ${record.keyId}`}
                            className="h-8 w-8 rounded-md border border-[#2E2448] hover:border-[#9333EA] text-[#D6CEE6] hover:text-white inline-flex items-center justify-center cursor-pointer transition-colors"
                          >
                            <QrCode className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            disabled={!allowUnbind || isBusy}
                            onClick={() => onUnbindDevice(record)}
                            aria-label={`Unbind device for ${record.keyId}`}
                            title={
                              isBurned
                                ? 'Cannot unbind a burned or expired key'
                                : allowUnbind
                                  ? 'Unbind device'
                                  : 'No device bound'
                            }
                            className="h-8 px-2.5 rounded-md border border-[#2E2448] hover:border-[#C084FC] text-[#D6CEE6] hover:text-white disabled:opacity-35 disabled:cursor-not-allowed text-xs inline-flex items-center gap-1 cursor-pointer transition-colors"
                          >
                            <Unlink className="w-3.5 h-3.5" />
                            <span>Unbind</span>
                          </button>

                          <button
                            type="button"
                            disabled={effectiveStatus === 'REVOKED' || isBusy}
                            onClick={() => onRequestRevoke(record)}
                            aria-label={`Revoke and burn ${record.keyId}`}
                            className="h-8 px-2.5 rounded-md border border-[#F87171]/35 hover:bg-[#DC2626] text-[#FCA5A5] hover:text-white disabled:opacity-35 disabled:cursor-not-allowed text-xs inline-flex items-center gap-1 cursor-pointer transition-colors"
                          >
                            <Ban className="w-3.5 h-3.5" />
                            <span>Revoke</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Stacked Cards */}
          <div className="lg:hidden divide-y divide-[#1D172E]">
            {filtered.map((record) => {
              const effectiveStatus = getEffectiveStatus(record, nowMs);
              const statusLabel = getStatusLabel(record, nowMs);
              const isBurned =
                effectiveStatus === 'REVOKED' || effectiveStatus === 'EXPIRED_BURNED';
              const allowUnbind = canUnbindKey(record, nowMs);
              const isBusy = busyKeyId === record.keyId;

              return (
                <article key={record.keyId} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono text-sm font-semibold text-[#F4F1FA]">
                        {record.keyId}
                      </div>
                      <div className="mt-0.5 text-xs text-[#A59BB8]">
                        {record.tier} · {record.duration} · {record.format} ·{' '}
                        {record.mainAppSynced ? 'Synced' : 'Local'}
                      </div>
                      {record.label && (
                        <div className="mt-1 text-xs text-[#C084FC] truncate">
                          {record.label}
                        </div>
                      )}
                    </div>
                    <div
                      className={`font-mono tabular-nums text-xs font-semibold whitespace-nowrap ${
                        isBurned ? 'text-[#8B80A1]' : 'text-[#34D399]'
                      }`}
                    >
                      {formatCountdown(record.expiresAt, nowMs, record.duration, effectiveStatus)}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center px-2.5 py-1 rounded-md border font-mono text-[11px] font-medium ${getStatusBadgeClasses(
                        effectiveStatus
                      )}`}
                    >
                      {statusLabel}
                    </span>
                  </div>

                  <div className="font-mono text-[11px] text-[#A59BB8] bg-[#09080E] border border-[#241D38] rounded-lg px-3 py-2 break-all">
                    {truncateKey(record.licenseKey, 20, 12)}
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => handleCopyKey(record)}
                      className="h-11 rounded-lg border border-[#2E2448] text-[#F4F1FA] text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      {copiedId === record.keyId ? (
                        <Check className="w-4 h-4 text-[#34D399]" />
                      ) : (
                        <Copy className="w-4 h-4" />
                      )}
                      <span>{copiedId === record.keyId ? 'Copied' : 'Copy Key'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onOpenQr(record)}
                      className="h-11 rounded-lg border border-[#2E2448] text-[#F4F1FA] text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <QrCode className="w-4 h-4" />
                      <span>QR / Share</span>
                    </button>

                    <button
                      type="button"
                      disabled={!allowUnbind || isBusy}
                      onClick={() => onUnbindDevice(record)}
                      className="h-11 rounded-lg border border-[#2E2448] text-[#D6CEE6] disabled:opacity-35 disabled:cursor-not-allowed text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Unlink className="w-4 h-4" />
                      <span>Unbind</span>
                    </button>

                    <button
                      type="button"
                      disabled={effectiveStatus === 'REVOKED' || isBusy}
                      onClick={() => onRequestRevoke(record)}
                      className="h-11 rounded-lg border border-[#F87171]/35 text-[#FCA5A5] disabled:opacity-35 disabled:cursor-not-allowed text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Ban className="w-4 h-4" />
                      <span>Revoke &amp; Burn</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
