'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

type ReviewInput = { action: 'request'; orderId: string } | { action: 'approve' | 'reject'; reviewId: string } |
  { action: 'acknowledge'; alertId: string } | { action: 'offer'; quoteId: string; decision: 'recommend' | 'approve' | 'reject' | 'revoke' } |
  { action: 'recover_order'; quoteId: string; decision: 'request' | 'approve' | 'reject'; reviewId?: string };

export function ReviewAction({ input, label }: { input: ReviewInput; label: string }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [paypalId, setPaypalId] = useState('');
  const router = useRouter();

  async function submit() {
    setMessage('');
    setBusy(true);
    try {
      const result = await fetch('/api/admin/reconciliation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input.action === 'recover_order' && input.decision === 'request' ? { ...input, paypalId } : input),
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

  return <form onSubmit={event => { event.preventDefault(); void submit(); }}>
    {input.action === 'recover_order' && input.decision === 'request' && <label className="block">
      Original PayPal Sandbox order ID
      <input className="input my-2 block" dir="ltr" value={paypalId} onChange={event => setPaypalId(event.target.value)}
        pattern="[A-Z0-9]{10,30}" maxLength={30} required />
    </label>}
    <button type="submit" className="btn btn-ghost min-h-11" disabled={busy}>{label}</button>
    {message && <p role="alert" className="text-sm text-bad">{message}</p>}
  </form>;
}
