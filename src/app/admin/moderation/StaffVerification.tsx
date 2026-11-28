'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';

export function StaffVerification() {
  const router = useRouter();
  const [factorId, setFactorId] = useState<string | null>(null);
  const [canEnroll, setCanEnroll] = useState(false);
  const [secret, setSecret] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const action = factorId ? 'verify' : canEnroll ? 'enroll' : 'check';
    setError('');
    setBusy(true);
    try {
      const response = await fetch('/api/admin/mfa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, password: data.get('password'), factorId: factorId ?? undefined, code: data.get('code') ?? undefined }),
      });
      const result = await response.json();
      if (!response.ok) {
        setError(result.error || 'Staff verification failed.');
        return;
      }
      if (result.ok) {
        form.reset();
        setSecret('');
        router.refresh();
        return;
      }
      setFactorId(result.factorId ?? null);
      setCanEnroll(result.canEnroll === true);
      setSecret(result.secret ?? '');
      if (!result.factorId && !result.canEnroll) setError('Contact your operator to recover your staff authenticator.');
    } catch {
      setError('Staff verification is temporarily unavailable.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mx-auto max-w-lg px-4 py-12">
      <h1 className="h-page">Verify staff access</h1>
      <p className="mt-2 text-sm text-mute">Confirm your password and enter a code from your authenticator app. Staff access lasts five minutes.</p>
      <form className="mt-5 space-y-4" onSubmit={submit}>
        <label className="block">Account password
          <input className="input mt-1 w-full" name="password" type="password" autoComplete="current-password" maxLength={72} required />
        </label>
        {secret && <p className="rounded-lg border border-line p-3 text-sm">Add this setup key to your authenticator app. <b className="break-all" dir="ltr">{secret}</b></p>}
        {factorId && <label className="block">Authenticator code
          <input className="input mt-1 w-full" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} dir="ltr" required />
        </label>}
        <button type="submit" className="btn btn-primary min-h-11" disabled={busy}>{factorId ? 'Verify' : canEnroll ? 'Set up authenticator' : 'Continue'}</button>
        {error && <p role="alert" className="text-sm text-bad">{error}</p>}
      </form>
    </section>
  );
}
