import { useState, type FormEvent } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  MessageSquare,
  QrCode,
} from 'lucide-react';
import type {
  GenerateKeyRequest,
  GenerateKeyResponse,
  IssuedKeyRecord,
  LicenseDuration,
  LicenseFormat,
  LicenseTier,
} from '../types/license';
import {
  buildShareMessage,
  isValidDeviceId,
  normalizeDeviceIdInput,
} from '../utils/licenseFormat';

const TIERS: readonly LicenseTier[] = ['VIP', 'PREMIUM', 'ENTERPRISE', 'ADMIN', 'USER'];
const DURATIONS: readonly LicenseDuration[] = ['1H', '6H', '12H', '1D', '7D', '30D', 'LIFETIME'];

interface KeyGeneratorPanelProps {
  onGenerate: (payload: GenerateKeyRequest) => Promise<GenerateKeyResponse>;
  onOpenQr: (record: IssuedKeyRecord) => void;
  signingSecretConfigured: boolean;
}

export function KeyGeneratorPanel({
  onGenerate,
  onOpenQr,
  signingSecretConfigured,
}: KeyGeneratorPanelProps) {
  const [tier, setTier] = useState<LicenseTier>('VIP');
  const [duration, setDuration] = useState<LicenseDuration>('30D');
  const [format, setFormat] = useState<LicenseFormat>('BP1');
  const [targetDeviceId, setTargetDeviceId] = useState('');
  const [label, setLabel] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastIssued, setLastIssued] = useState<GenerateKeyResponse | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    const cleanDevice = normalizeDeviceIdInput(targetDeviceId);
    if (format === 'KLP' && !cleanDevice) {
      setError('Compact (KLP) format requires a Target Device ID (DEV-XXXX-XXXX-XXXX-XXXX).');
      return;
    }
    if (cleanDevice && !isValidDeviceId(cleanDevice)) {
      setError(
        'Invalid Device ID format. Use DEV-XXXX-XXXX-XXXX-XXXX with uppercase letters and digits.'
      );
      return;
    }

    setSubmitting(true);
    try {
      const response = await onGenerate({
        tier,
        duration,
        format,
        targetDeviceId: cleanDevice || undefined,
        label: label.trim() || undefined,
        registerOnMainApp: true,
      });
      setLastIssued(response);
      setLabel('');
      setTargetDeviceId('');
      setCopiedKey(false);
      setCopiedShare(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate license key.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCopy(text: string, type: 'key' | 'share') {
    try {
      await navigator.clipboard.writeText(text);
      if (type === 'key') {
        setCopiedKey(true);
        setTimeout(() => setCopiedKey(false), 1800);
      } else {
        setCopiedShare(true);
        setTimeout(() => setCopiedShare(false), 1800);
      }
    } catch {
      // Clipboard API unavailable
    }
  }

  return (
    <section
      id="generator"
      aria-labelledby="generator-heading"
      className="bg-[#0D0A16] border border-[#241D38] rounded-xl p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-[#1D172E]">
        <div>
          <h2 id="generator-heading" className="text-lg font-semibold text-[#F4F1FA]">
            Mint License Key
          </h2>
          <p className="mt-1 text-sm text-[#A59BB8]">
            Encrypt with AES-256-GCM (<span className="font-mono text-[#D6CEE6]">BP1.</span>) or
            generate a compact HMAC-SHA256 key.
          </p>
        </div>

        {/* Interactive format switcher */}
        <div
          role="group"
          aria-label="Key format"
          className="inline-flex items-center p-1 rounded-lg bg-[#09080E] border border-[#241D38]"
        >
          <button
            type="button"
            onClick={() => {
              setFormat('BP1');
              setError(null);
            }}
            className={`h-8 px-3 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              format === 'BP1'
                ? 'bg-[#9333EA] text-white'
                : 'text-[#A59BB8] hover:text-[#F4F1FA]'
            }`}
          >
            AES-256 Encrypted (BP1)
          </button>
          <button
            type="button"
            onClick={() => {
              setFormat('KLP');
              setError(null);
            }}
            className={`h-8 px-3 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              format === 'KLP'
                ? 'bg-[#9333EA] text-white'
                : 'text-[#A59BB8] hover:text-[#F4F1FA]'
            }`}
          >
            Compact (KLP)
          </button>
        </div>
      </div>

      {!signingSecretConfigured && (
        <div className="mt-4 rounded-lg border border-[#FBBF24]/30 bg-[#FBBF24]/10 px-4 py-2.5 text-xs text-[#FDE68A]">
          <span className="font-semibold">Notice:</span>{' '}
          <span className="font-mono">LICENSE_SIGNING_SECRET</span> is not set in server
          environment variables. Keys minted right now use an ephemeral in-memory secret and will
          not decrypt on the main app until the shared secret is configured.
        </div>
      )}

      <form onSubmit={handleSubmit} className="mt-5 space-y-5" noValidate>
        {/* Tier selection */}
        <div>
          <span className="block text-sm font-medium text-[#D6CEE6] mb-2">Tier</span>
          <div className="flex flex-wrap sm:grid sm:grid-cols-5 gap-2">
            {TIERS.map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => setTier(option)}
                aria-pressed={tier === option}
                className={`h-10 px-3 flex-1 min-w-[96px] sm:min-w-0 rounded-lg border text-xs font-semibold tracking-wide transition-colors cursor-pointer whitespace-nowrap ${
                  tier === option
                    ? 'bg-[#9333EA]/20 border-[#C084FC] text-white'
                    : 'bg-[#09080E] border-[#241D38] text-[#A59BB8] hover:text-[#F4F1FA] hover:border-[#3B2E5C]'
                }`}
              >
                {option}
              </button>
            ))}
          </div>
        </div>

        {/* Duration selection */}
        <div>
          <span className="block text-sm font-medium text-[#D6CEE6] mb-2">Duration</span>
          <div className="flex flex-wrap sm:grid sm:grid-cols-7 gap-2">
            {DURATIONS.map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => setDuration(option)}
                aria-pressed={duration === option}
                className={`h-10 px-2.5 flex-1 min-w-[68px] sm:min-w-0 rounded-lg border font-mono tabular-nums text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  duration === option
                    ? 'bg-[#9333EA]/20 border-[#C084FC] text-white'
                    : 'bg-[#09080E] border-[#241D38] text-[#A59BB8] hover:text-[#F4F1FA] hover:border-[#3B2E5C]'
                }`}
              >
                {option}
              </button>
            ))}
          </div>
        </div>

        {/* Optional Device ID + Customer Note */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label
              htmlFor="target-device-id"
              className="block text-sm font-medium text-[#D6CEE6] mb-1.5"
            >
              Target Device ID{' '}
              <span className="text-xs font-normal text-[#8B80A1]">
                {format === 'KLP' ? '(required for KLP)' : '(optional — blank locks on first login)'}
              </span>
            </label>
            <input
              id="target-device-id"
              type="text"
              value={targetDeviceId}
              onChange={(e) => {
                setTargetDeviceId(e.target.value);
                if (error) setError(null);
              }}
              placeholder="DEV-XXXX-XXXX-XXXX-XXXX"
              className="w-full h-11 px-3.5 rounded-lg bg-[#09080E] border border-[#2E2448] font-mono text-sm text-[#F4F1FA] placeholder:text-[#665C7A] focus:border-[#9333EA] focus:outline-none uppercase"
            />
          </div>

          <div>
            <label
              htmlFor="customer-note"
              className="block text-sm font-medium text-[#D6CEE6] mb-1.5"
            >
              Customer Note or Label{' '}
              <span className="text-xs font-normal text-[#8B80A1]">(optional)</span>
            </label>
            <input
              id="customer-note"
              type="text"
              maxLength={80}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. Rahul Enterprise Seat"
              className="w-full h-11 px-3.5 rounded-lg bg-[#09080E] border border-[#2E2448] text-sm text-[#F4F1FA] placeholder:text-[#665C7A] focus:border-[#9333EA] focus:outline-none"
            />
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-[#F87171]/30 bg-[#F87171]/10 px-4 py-2.5 text-sm text-[#FCA5A5]"
          >
            {error}
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pt-1">
          <div className="text-xs text-[#8B80A1]">
            <span>{format === 'BP1' ? 'Case-sensitive base64url token' : 'HMAC-SHA256 compact token'}</span>
            <span aria-hidden="true" className="mx-1.5">·</span>
            <span>
              {targetDeviceId.trim() ? 'Pre-locked to device' : 'Locks on first login'}
            </span>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="h-11 px-6 rounded-lg bg-[#9333EA] hover:bg-[#A855F7] disabled:opacity-60 disabled:cursor-not-allowed text-white text-sm font-semibold flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
          >
            <KeyRound className="w-4 h-4" aria-hidden="true" />
            <span>
              {submitting ? 'Minting & Registering…' : 'Generate & Register on Main App'}
            </span>
          </button>
        </div>
      </form>

      {/* Newly minted key reveal */}
      {lastIssued && (
        <div
          data-testid="issued-key-result"
          className="mt-6 pt-6 border-t border-[#241D38]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
            <div className="text-sm font-semibold text-[#F4F1FA]">
              Newly Issued Key{' '}
              <span className="font-mono text-[#C084FC] ml-1.5">{lastIssued.record.keyId}</span>
            </div>
            <span
              className={`text-xs font-medium ${
                lastIssued.syncResult.synced ? 'text-[#34D399]' : 'text-[#FBBF24]'
              }`}
            >
              {lastIssued.syncResult.message}
            </span>
          </div>

          <div className="rounded-lg bg-[#09080E] border border-[#2E2448] p-3.5 font-mono text-xs sm:text-sm text-[#E9D5FF] break-all select-all">
            {lastIssued.record.licenseKey}
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => handleCopy(lastIssued.record.licenseKey, 'key')}
              className="h-9 px-4 rounded-lg bg-[#34D399] hover:bg-[#10B981] text-[#052E1F] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              {copiedKey ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedKey ? 'Copied Exact Key' : 'Copy Key'}</span>
            </button>

            <button
              type="button"
              onClick={() => handleCopy(buildShareMessage(lastIssued.record), 'share')}
              className="h-9 px-4 rounded-lg border border-[#2E2448] hover:border-[#9333EA] text-[#D6CEE6] hover:text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              {copiedShare ? (
                <Check className="w-3.5 h-3.5 text-[#34D399]" />
              ) : (
                <MessageSquare className="w-3.5 h-3.5" />
              )}
              <span>{copiedShare ? 'Share Text Copied' : 'Copy WhatsApp Share Text'}</span>
            </button>

            <button
              type="button"
              onClick={() => onOpenQr(lastIssued.record)}
              className="h-9 px-4 rounded-lg border border-[#2E2448] hover:border-[#9333EA] text-[#D6CEE6] hover:text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              <QrCode className="w-3.5 h-3.5" />
              <span>Show QR Code</span>
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
