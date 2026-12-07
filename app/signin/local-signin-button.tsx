'use client';

import { useState } from 'react';

export function LocalSignInButton({
  nextPath,
  requiresPassphrase,
}: {
  nextPath: string;
  requiresPassphrase: boolean;
}) {
  const [passphrase, setPassphrase] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleEnter(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/local', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(passphrase ? { passphrase } : {}),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data?.error || 'local-signin-failed');
        setPending(false);
        return;
      }
      window.location.assign(nextPath);
    } catch {
      setError('network-error');
      setPending(false);
    }
  }

  return (
    <form onSubmit={handleEnter} style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', width: '100%' }}>
      {requiresPassphrase && (
        <input
          type="password"
          value={passphrase}
          onChange={(e) => setPassphrase(e.target.value)}
          placeholder="Local passphrase"
          aria-label="Local passphrase"
          required
          style={{
            padding: '0.6rem 0.75rem',
            borderRadius: '8px',
            border: '1px solid rgba(128,128,128,0.35)',
            background: 'transparent',
            color: 'inherit',
          }}
        />
      )}
      <button type="submit" className="pilot-button pilot-button-primary" disabled={pending}>
        {pending ? 'Opening Local Library…' : 'Open Local Library (localhost)'}
      </button>
      {error && (
        <p className="pilot-help" role="alert">
          Sign-in error: {error}
        </p>
      )}
    </form>
  );
}
