import { useState, type FormEvent } from 'react';
import { Eye, EyeOff, Lock, ShieldCheck } from 'lucide-react';

interface AuthGateProps {
  setupRequired: boolean;
  passwordSource: 'env' | 'claimed' | 'none';
  onAuthenticated: (token: string, passwordSource: 'env' | 'claimed' | 'none') => void;
}

const CREST_SRC = '/src/assets/images/panther_vault_crest_1798123085481.jpg';

export function AuthGate({ setupRequired, passwordSource, onAuthenticated }: AuthGateProps) {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (!password.trim()) {
      setError('Enter an admin password to continue.');
      return;
    }

    if (setupRequired) {
      if (password.length < 8) {
        setError('Use at least 8 characters for the vault password.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const endpoint = setupRequired ? '/api/auth/setup' : '/api/auth/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok || typeof data.token !== 'string') {
        setError(typeof data.error === 'string' ? data.error : 'Authentication failed.');
        return;
      }

      setPassword('');
      setConfirmPassword('');
      onAuthenticated(data.token, data.passwordSource ?? (setupRequired ? 'claimed' : passwordSource));
    } catch {
      setError('Unable to reach the authentication server.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#09080E] flex items-center justify-center px-4 py-12 relative overflow-hidden">
      {/* Subtle architectural radial illumination — restrained, not neon */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_60%_45%_at_50%_15%,rgba(147,51,234,0.14),transparent_70%)]"
      />

      <div className="relative w-full max-w-md bg-[#0D0A16] border border-[#241D38] rounded-xl p-8">
        <div className="flex flex-col items-center text-center mb-8">
          <div className="w-20 h-20 rounded-xl overflow-hidden border border-[#2E2448] bg-[#09080E] mb-5 flex items-center justify-center">
            {!imgFailed ? (
              <img
                src={CREST_SRC}
                alt="Black Panther Key Vault emblem"
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <ShieldCheck className="w-9 h-9 text-[#C084FC]" aria-hidden="true" />
            )}
          </div>

          <h1 className="text-2xl font-bold tracking-tight text-[#F4F1FA] text-balance">
            Black Panther Key Vault
          </h1>
          <p className="mt-2 text-sm text-[#A59BB8] leading-relaxed max-w-xs">
            {setupRequired
              ? 'First-run setup: create an admin password to lock this vault before issuing license keys.'
              : 'Enter your administrator password to unlock license key minting and live sync controls.'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div>
            <label
              htmlFor="vault-admin-password"
              className="block text-sm font-medium text-[#D6CEE6] mb-1.5"
            >
              {setupRequired ? 'Create Admin Password' : 'Admin Password'}
            </label>
            <div className="relative">
              <input
                id="vault-admin-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={setupRequired ? 'new-password' : 'current-password'}
                autoFocus
                placeholder={setupRequired ? 'Minimum 8 characters' : 'Enter vault password'}
                className="w-full h-11 pl-3.5 pr-11 rounded-lg bg-[#09080E] border border-[#2E2448] text-[#F4F1FA] placeholder:text-[#665C7A] text-sm focus:border-[#9333EA] focus:outline-none transition-colors"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-0 top-0 h-11 w-11 flex items-center justify-center text-[#8B80A1] hover:text-[#F4F1FA] transition-colors"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {setupRequired && (
            <div>
              <label
                htmlFor="vault-confirm-password"
                className="block text-sm font-medium text-[#D6CEE6] mb-1.5"
              >
                Confirm Admin Password
              </label>
              <input
                id="vault-confirm-password"
                type={showPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
                placeholder="Re-enter password"
                className="w-full h-11 px-3.5 rounded-lg bg-[#09080E] border border-[#2E2448] text-[#F4F1FA] placeholder:text-[#665C7A] text-sm focus:border-[#9333EA] focus:outline-none transition-colors"
              />
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-[#F87171]/30 bg-[#F87171]/10 px-3.5 py-2.5 text-sm text-[#FCA5A5]"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full h-11 rounded-lg bg-[#9333EA] hover:bg-[#A855F7] disabled:opacity-60 disabled:cursor-not-allowed text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <Lock className="w-4 h-4" aria-hidden="true" />
            <span>
              {submitting
                ? setupRequired
                  ? 'Locking Vault…'
                  : 'Unlocking…'
                : setupRequired
                  ? 'Claim Admin Password & Unlock'
                  : 'Unlock Vault'}
            </span>
          </button>
        </form>

        <div className="mt-6 pt-5 border-t border-[#1D172E] flex items-center justify-center gap-2 text-xs text-[#8B80A1]">
          <span>In-memory session</span>
          <span aria-hidden="true">·</span>
          <span>
            {passwordSource === 'env'
              ? 'Managed by environment secret'
              : setupRequired
                ? 'Initial claim available'
                : 'Claimed local admin credential'}
          </span>
        </div>
      </div>
    </main>
  );
}
