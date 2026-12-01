'use client';

import Script from 'next/script';
import { useCallback, useEffect, useRef, useState } from 'react';

import { APP_LOCALE } from '@/lib/locale';

type Linked = { email: string | null; linkedAt: string } | null;

type GoogleIdApi = {
  accounts: {
    id: {
      initialize: (config: { client_id: string; callback: (response: { credential?: string }) => void }) => void;
      renderButton: (parent: HTMLElement, options: Record<string, string | number>) => void;
    };
  };
};

function googleApi(): GoogleIdApi | null {
  return (globalThis as unknown as { google?: GoogleIdApi }).google ?? null;
}

/**
 * Links the person's Google account to the LA-ERP account they are signed in
 * to, so "Sign in with Google" on the login page opens this account.
 */
export default function GoogleLinkPanel({
  configured,
  accountEmail,
  initial,
}: {
  configured: boolean;
  accountEmail: string;
  initial: Linked;
}) {
  const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ?? '';
  const [linked, setLinked] = useState<Linked>(initial);
  const [ready, setReady] = useState(() => Boolean(googleApi()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const buttonRef = useRef<HTMLDivElement | null>(null);

  const link = useCallback(async (credential: string | undefined) => {
    if (!credential) {
      setError('Google did not return an account. Try again.');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch('/api/account/google', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credential }),
      });
      const data = (await response.json().catch(() => null)) as { linked?: Linked; error?: string } | null;
      if (!response.ok || !data?.linked) {
        setError(data?.error ?? 'Could not link that Google account.');
        return;
      }
      setLinked(data.linked);
      setNotice('Linked. You can now use “Sign in with Google” on the login page.');
    } finally {
      setBusy(false);
    }
  }, []);

  const unlink = async () => {
    if (!window.confirm('Unlink your Google account? You can still sign in with your password.')) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch('/api/account/google', { method: 'DELETE', credentials: 'include' });
      if (!response.ok) {
        setError('Could not unlink it. Try again.');
        return;
      }
      setLinked(null);
      setNotice('Unlinked.');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const google = googleApi();
    if (!ready || !google || !clientId || linked || !buttonRef.current) return;
    google.accounts.id.initialize({ client_id: clientId, callback: (response) => void link(response.credential) });
    google.accounts.id.renderButton(buttonRef.current, {
      type: 'standard',
      theme: 'outline',
      size: 'large',
      text: 'continue_with',
      shape: 'rectangular',
      logo_alignment: 'left',
      width: 300,
    });
  }, [ready, clientId, linked, link]);

  return (
    <section className="rounded-2xl border border-gray-200 bg-white p-5">
      <div className="flex items-start gap-3">
        <svg className="mt-0.5 h-6 w-6 shrink-0" viewBox="0 0 48 48" aria-hidden>
          <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
          <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
          <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
          <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
        </svg>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-bold text-gray-900">Sign in with Google</h2>
          <p className="mt-0.5 text-sm text-gray-500">
            Link your Google account to this LA-ERP account ({accountEmail}), then sign in with one click on the login page.
          </p>

          {!configured || !clientId ? (
            <p className="mt-3 text-sm text-amber-700">Google sign-in isn’t set up on this server yet.</p>
          ) : linked ? (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
              <div>
                <p className="text-sm font-semibold text-emerald-800">Linked to {linked.email ?? 'your Google account'}</p>
                <p className="text-xs text-emerald-700">
                  Since {new Date(linked.linkedAt).toLocaleDateString(APP_LOCALE, { dateStyle: 'medium' })}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void unlink()}
                disabled={busy}
                className="rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
              >
                Unlink
              </button>
            </div>
          ) : (
            <div className="mt-4">
              <Script src="https://accounts.google.com/gsi/client" strategy="afterInteractive" onReady={() => setReady(true)} />
              <div ref={buttonRef} className={busy ? 'pointer-events-none opacity-50' : ''} style={{ minHeight: 44 }} />
              <p className="mt-2 text-xs text-gray-400">Choose the Google account to link. Your password keeps working too.</p>
            </div>
          )}

          {error && <p className="mt-3 text-sm text-rose-600">{error}</p>}
          {notice && <p className="mt-3 text-sm text-emerald-700">{notice}</p>}
        </div>
      </div>
    </section>
  );
}
