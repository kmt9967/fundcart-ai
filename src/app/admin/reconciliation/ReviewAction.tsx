'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

type ReviewInput = { action: 'request'; orderId: string } | { action: 'approve' | 'reject'; reviewId: string } |
  { action: 'acknowledge'; alertId: string };

export function ReviewAction({ input, label }: { input: ReviewInput; label: string }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const router = useRouter();

  async function submit() {
    setMessage('');
    setBusy(true);
    try {
      const result = await fetch('/api/admin/reconciliation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      const data = await result.json();
      if (!result.ok) setMessage(data.error);
      else router.refresh();
      if (result.status === 403) router.refresh();
    } catch {
      setMessage('Payment review is temporarily unavailable.');
    } finally {
      setBusy(false);
    }
  }

  return <div>
    <button type="button" className="btn btn-ghost min-h-11" disabled={busy} onClick={submit}>{label}</button>
    {message && <p role="alert" className="text-sm text-bad">{message}</p>}
  </div>;
}
