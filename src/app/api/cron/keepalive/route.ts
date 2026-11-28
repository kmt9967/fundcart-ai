import { db } from '@/lib/db';
import { captureAndRecord } from '@/lib/payments';
import { recordSecurityEvent } from '@/lib/security-events';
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
  const [aged, review] = await Promise.all([
    db().from('contribution_reservations').select('payment_order_id', { count: 'exact', head: true })
      .eq('state', 'held').lt('expires_at', new Date().toISOString()),
    db().from('payment_orders').select('id', { count: 'exact', head: true }).eq('status', 'REVIEW_REQUIRED'),
  ]);
  const monitoringFailed = !!(aged.error || review.error);
  if (failed || monitoringFailed || aged.count || review.count) {
    await recordSecurityEvent('financial_reconciliation_alert', 'alert', 'reconciliation', {
      failed, monitoringFailed, aged: aged.count, reviews: review.count,
    });
  }
  return Response.json({ ok: !r.error && !monitoringFailed && failed === 0, campaigns: r.count ?? 0,
    checked: outcomes.length, failed, aged: aged.count, reviews: review.count }, { status: failed || monitoringFailed ? 503 : 200 });
}
