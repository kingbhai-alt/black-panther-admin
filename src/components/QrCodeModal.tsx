import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, MessageSquare, X } from 'lucide-react';
import type { IssuedKeyRecord } from '../types/license';
import { buildShareMessage } from '../utils/licenseFormat';

interface QrCodeModalProps {
  record: IssuedKeyRecord | null;
  onClose: () => void;
}

export function QrCodeModal({ record, onClose }: QrCodeModalProps) {
  const [qrSvg, setQrSvg] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);

  useEffect(() => {
    if (!record) {
      setQrSvg('');
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(record.licenseKey, {
      width: 240,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#09080E',
        light: '#F4F1FA',
      },
    })
      .then((url) => {
        if (!cancelled) {
          setQrSvg(url);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setQrSvg('');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [record]);

  useEffect(() => {
    if (!record) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onClose();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [record, onClose]);

  if (!record) return null;

  const shareText = buildShareMessage(record);

  async function copyText(text: string, target: 'key' | 'share') {
    try {
      await navigator.clipboard.writeText(text);
      if (target === 'key') {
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
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="qr-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-[#0D0A16] border border-[#2E2448] rounded-xl p-6 max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 mb-5">
          <div>
            <h2 id="qr-modal-title" className="text-lg font-semibold text-[#F4F1FA]">
              Share License Key
            </h2>
            <p className="mt-1 text-xs text-[#A59BB8] font-mono tabular-nums">
              {record.keyId} · {record.tier} · {record.duration}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share dialog"
            className="h-9 w-9 rounded-lg flex items-center justify-center text-[#A59BB8] hover:text-white hover:bg-[#1A142B] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-col sm:flex-row items-center gap-6 mb-5">
          <div className="shrink-0 w-44 h-44 rounded-lg bg-[#F4F1FA] p-2 flex items-center justify-center">
            {qrSvg ? (
              <img
                src={qrSvg}
                alt={`QR code for license key ${record.keyId}`}
                className="w-full h-full object-contain"
              />
            ) : (
              <span className="text-xs text-[#09080E]">Generating QR…</span>
            )}
          </div>
          <div className="flex-1 w-full space-y-3">
            <div>
              <p className="text-xs text-[#A59BB8] mb-1">
                Exact License Key (case-sensitive)
              </p>
              <div className="p-2.5 rounded-lg bg-[#09080E] border border-[#241D38] font-mono text-xs text-[#C084FC] break-all select-all">
                {record.licenseKey}
              </div>
            </div>
            <button
              type="button"
              onClick={() => copyText(record.licenseKey, 'key')}
              className="w-full h-10 rounded-lg bg-[#9333EA] hover:bg-[#A855F7] text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {copiedKey ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              <span>{copiedKey ? 'Copied Exact Key' : 'Copy Exact Key'}</span>
            </button>
          </div>
        </div>

        <div className="pt-4 border-t border-[#1D172E]">
          <div className="flex items-center justify-between mb-2">
            <label htmlFor="share-message-preview" className="text-xs font-medium text-[#D6CEE6]">
              WhatsApp &amp; Share-Safe Message
            </label>
            <button
              type="button"
              onClick={() => copyText(shareText, 'share')}
              className="text-xs font-medium text-[#C084FC] hover:text-white flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              {copiedShare ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[#34D399]" />
                  <span className="text-[#34D399]">Copied</span>
                </>
              ) : (
                <>
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>Copy Message</span>
                </>
              )}
            </button>
          </div>
          <textarea
            id="share-message-preview"
            readOnly
            value={shareText}
            rows={7}
            className="w-full rounded-lg bg-[#09080E] border border-[#241D38] p-3 font-mono text-xs text-[#D6CEE6] resize-none focus:outline-none"
          />
        </div>
      </div>
    </div>
  );
}
