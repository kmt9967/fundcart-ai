import { db } from '@/lib/db';
import { captureAndRecord } from '@/lib/payments';
import { recordSecurityEvent } from '@/lib/security-events';
import { env } from '@/lib/env';
import { deliverFinancialAlerts, queueFinancialAlert } from '@/lib/financial-alerts';

export const runtime = 'nodejs';

// Daily ping (Vercel Cron) so the free Supabase project is not paused during judging.
export async function GET(req: Request) {
  if (env.cronSecret && req.headers.get('authorization') !== `Bearer ${env.cronSecret}`) return new Response('unauthorized', { status: 401 });
  const r = await db().from('campaigns').select('id', { count: 'exact', head: true });
  if (!env.cronSecret) return Response.json({ ok: !r.error, campaigns: r.count ?? 0 });
  const batches = await Promise.all([db().rpc('claim_contribution_rechecks'), db().rpc('claim_purchase_rechecks')]);
  const claimFailed = batches.some(batch => !!batch.error);
  const orderIds = new Set(batches.flatMap(batch => (batch.data ?? []).map((row: { paypal_order_id: string }) => row.paypal_order_id)));
  const outcomes = await Promise.allSettled([...orderIds].map(orderId =>
    captureAndRecord(orderId, { source: 'webhook', reconcileOnly: true })));
  const failed = outcomes.filter(result => result.status === 'rejected' || result.value.state === 'failed').length;
  const since = new Date(Date.now() - 86400_000).toISOString();
  const [aged, review, unresolved, mismatches, webhookFailures, staff] = await Promise.all([
    db().from('contribution_reservations').select('payment_order_id', { count: 'exact', head: true })
      .eq('state', 'held').lt('expires_at', new Date().toISOString()),
    db().from('payment_orders').select('id', { count: 'exact', head: true }).eq('status', 'REVIEW_REQUIRED'),
    db().from('payment_capture_attempts').select('payment_order_id,payment_orders!inner(id)', { count: 'exact', head: true })
      .eq('payment_orders.kind', 'purchase').not('payment_orders.status', 'in', '(COMPLETED,VOIDED,DECLINED,DENIED,FAILED,REFUNDED,REVERSED)')
      .lt('started_at', new Date(Date.now() - 600_000).toISOString()),
    db().from('payment_events').select('id', { count: 'exact', head: true }).eq('event_type', 'capture.mismatch').gte('created_at', since),
    db().from('security_events').select('id', { count: 'exact', head: true }).eq('kind', 'paypal_webhook_processing_failed').gte('created_at', since),
    db().from('payment_events').select('id', { count: 'exact', head: true }).in('event_type', ['staff_payment_review.approved', 'staff_payment_review.rejected']).gte('created_at', since),
  ]);
  const monitoringFailed = claimFailed || [r, aged, review, unresolved, mismatches, webhookFailures, staff].some(result => !!result.error);
  const queued = await Promise.allSettled([
    queueFinancialAlert('aged_holds', 'warning', aged.count ?? 0),
    queueFinancialAlert('unresolved_payments', 'warning', unresolved.count ?? 0),
    queueFinancialAlert('reconciliation_failure', 'critical', failed + Number(monitoringFailed)),
    queueFinancialAlert('capture_discrepancy', 'critical', Math.max(review.count ?? 0, mismatches.count ?? 0)),
    queueFinancialAlert('webhook_failures', 'critical', (webhookFailures.count ?? 0) >= 3 ? webhookFailures.count! : 0),
    queueFinancialAlert('staff_financial_activity', 'warning', staff.count ?? 0),
  ]);
  let alertingFailed = queued.some(result => result.status === 'rejected');
  try { await deliverFinancialAlerts(); } catch { alertingFailed = true; }
  if (failed || monitoringFailed || alertingFailed || aged.count || review.count || unresolved.count) {
    await recordSecurityEvent('financial_reconciliation_alert', 'alert', 'reconciliation', {
      failed, monitoringFailed, alertingFailed, aged: aged.count, reviews: review.count, unresolved: unresolved.count,
    });
  }
  const ok = failed === 0 && !monitoringFailed && !alertingFailed;
  return Response.json({ ok, campaigns: r.count ?? 0,
    checked: outcomes.length, failed, aged: aged.count, reviews: review.count }, { status: ok ? 200 : 503 });
}
