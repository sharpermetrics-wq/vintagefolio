'use client';

import { useState } from 'react';
import { createClient, isSupabaseConfigured } from '@/lib/supabase/client';
import { Mail, ArrowRight, CheckCircle2, AlertCircle } from 'lucide-react';

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const configured = isSupabaseConfigured();

  const handleGoogleSignIn = async () => {
    if (!configured) {
      setError('Supabase environment variables are not configured yet.');
      return;
    }
    setLoading(true);
    setError(null);
    const supabase = createClient();
    const redirectTo = `${window.location.origin}/auth/callback`;
    const { error: authError } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo },
    });
    if (authError) {
      setError(authError.message);
      setLoading(false);
    }
  };

  const handleMagicLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!configured) {
      setError('Supabase environment variables are not configured yet.');
      return;
    }
    if (!email.trim()) return;
    setLoading(true);
    setError(null);
    const supabase = createClient();
    const emailRedirectTo = `${window.location.origin}/auth/callback`;
    const { error: otpError } = await supabase.auth.signInWithOtp({
      email: email.trim().toLowerCase(),
      options: { emailRedirectTo },
    });
    setLoading(false);
    if (otpError) {
      setError(otpError.message);
    } else {
      setSent(true);
    }
  };

  return (
    <main className="min-h-screen bg-paper flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-[20px] bg-surface p-8 shadow-e2 border border-line">
        <div className="mb-8">
          <span className="inline-flex h-[22px] items-center rounded-r-[4px] bg-brass-tint pl-[18px] pr-2 font-mono text-[12px] font-medium tabular-nums text-ink [clip-path:polygon(7px_0,100%_0,100%_100%,7px_100%,0_50%)] relative mb-4">
            <span
              aria-hidden
              className="absolute left-[7px] size-[6px] rounded-full ring-[1.5px] ring-brass bg-paper"
            />
            VF
          </span>
          <h1 className="font-display text-[28px] leading-[34px] font-medium text-ink">
            VintageFolio
          </h1>
          <p className="mt-1.5 text-[14px] leading-[20px] text-ink-2">
            Vintage inventory, AI pricing &amp; a cash-basis ledger for your shop.
          </p>
        </div>

        {!configured && (
          <div
            role="alert"
            className="mb-6 rounded-[12px] bg-warn-tint p-3.5 text-[14px] text-warn flex items-start gap-2.5"
          >
            <AlertCircle className="size-5 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Supabase not configured</p>
              <p className="mt-0.5 text-[13px]">
                Set <code className="font-mono">NEXT_PUBLIC_SUPABASE_URL</code> and{' '}
                <code className="font-mono">NEXT_PUBLIC_SUPABASE_ANON_KEY</code> in{' '}
                <code className="font-mono">.env.local</code>.
              </p>
            </div>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mb-5 rounded-[12px] bg-crit-tint p-3.5 text-[14px] text-crit flex items-start gap-2.5"
          >
            <AlertCircle className="size-5 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <button
          type="button"
          onClick={handleGoogleSignIn}
          disabled={loading}
          className="w-full min-h-[48px] rounded-[8px] bg-forest hover:bg-forest-2 text-white font-medium text-[15px] px-4 flex items-center justify-center gap-2 transition-colors duration-150 disabled:opacity-60 cursor-pointer"
        >
          Continue with Google
          <ArrowRight className="size-4" />
        </button>

        <div className="my-6 flex items-center gap-3 text-[12px] uppercase tracking-[0.06em] text-ink-3 font-semibold">
          <div className="h-px flex-1 bg-line" />
          <span>or email magic link</span>
          <div className="h-px flex-1 bg-line" />
        </div>

        {sent ? (
          <div className="rounded-[12px] bg-pos-tint p-4 text-pos text-[14px] flex items-start gap-2.5">
            <CheckCircle2 className="size-5 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Check your inbox</p>
              <p className="mt-0.5 text-[13px]">
                We sent a sign-in link to <span className="font-medium">{email}</span>.
              </p>
            </div>
          </div>
        ) : (
          <form onSubmit={handleMagicLink} className="space-y-3">
            <label className="block">
              <span className="block text-[12px] font-semibold uppercase tracking-[0.06em] text-ink-2 mb-1.5">
                Email address
              </span>
              <div className="relative">
                <Mail className="size-4 text-ink-3 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full min-h-[44px] rounded-[8px] border border-line-strong bg-surface pl-10 pr-3.5 text-[16px] text-ink placeholder:text-ink-3"
                />
              </div>
            </label>
            <button
              type="submit"
              disabled={loading || !email.trim()}
              className="w-full min-h-[44px] rounded-[8px] border border-line-strong bg-paper hover:bg-sunken text-ink font-medium text-[15px] px-4 transition-colors duration-150 disabled:opacity-60 cursor-pointer"
            >
              Send magic link
            </button>
          </form>
        )}

        <p className="mt-6 text-[12px] text-ink-3 text-center">
          New here? Signing in creates your private workspace with 5 free scans.
        </p>
      </div>
    </main>
  );
}
