import { db } from '@/lib/db';
import { captureAndRecord } from '@/lib/payments';
import { env } from '@/lib/env';

export const runtime = 'nodejs';

// Daily ping (Vercel Cron) so the free Supabase project is not paused during judging.
export async function GET(req: Request) {
  if (env.cronSecret && req.headers.get('authorization') !== `Bearer ${env.cronSecret}`) return new Response('unauthorized', { status: 401 });
  const r = await db().from('campaigns').select('id', { count: 'exact', head: true });
  if (!env.cronSecret) return Response.json({ ok: !r.error, campaigns: r.count ?? 0 });
  const batch = await db().rpc('claim_contribution_rechecks');
  if (batch.error) return Response.json({ ok: false }, { status: 503 });
  const outcomes = await Promise.allSettled((batch.data as { paypal_order_id: string }[]).map(order =>
    captureAndRecord(order.paypal_order_id, { source: 'webhook', reconcileOnly: true })));
  const failed = outcomes.filter(result => result.status === 'rejected' || result.value.state === 'failed').length;
  return Response.json({ ok: !r.error && failed === 0, campaigns: r.count ?? 0, checked: outcomes.length, failed }, { status: failed ? 503 : 200 });
}
