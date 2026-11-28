import Link from 'next/link';
import { notFound } from 'next/navigation';
import { db } from '@/lib/db';
import { currentModerator, staffAccount } from '@/lib/moderators';
import { StaffVerification } from '../moderation/StaffVerification';
import { ReviewAction } from './ReviewAction';

export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false } };

const ORDER_COLUMNS = 'id, kind, status, capture_status, amount_cents, currency, updated_at';
const ALERT_LABELS: Record<string, string> = {
  aged_holds: 'Aged funding holds',
  unresolved_payments: 'Unresolved payments',
  reconciliation_failure: 'Reconciliation check failed',
  capture_discrepancy: 'Provider discrepancy',
  webhook_failures: 'Repeated PayPal webhook failures',
  staff_financial_activity: 'Staff financial activity',
};

async function reconciliationData(order?: string) {
  const client = db();
  const heldQuery = client.from('contribution_reservations').select('payment_order_id,state,amount_cents,expires_at').eq('state', 'held');
  const [recent, held, disputed, alerts] = await Promise.all([
    order ? client.from('payment_orders').select(ORDER_COLUMNS).eq('id', order)
      : client.from('payment_orders').select(ORDER_COLUMNS).order('updated_at', { ascending: false }).limit(25),
    order ? heldQuery.eq('payment_order_id', order) : heldQuery.order('expires_at').limit(25),
    client.from('payment_orders').select(ORDER_COLUMNS).eq('status', 'REVIEW_REQUIRED').order('updated_at').limit(25),
    order ? { data: [], error: null } : client.from('financial_alerts')
      .select('id,kind,severity,occurrence_count,delivered_at,acknowledged_at,attempt_count,created_at')
      .order('acknowledged_at', { nullsFirst: true }).order('created_at', { ascending: false }).limit(10),
  ]);
  const heldIds = (held.data ?? []).map(row => row.payment_order_id);
  const heldOrders = !order && heldIds.length
    ? await client.from('payment_orders').select(ORDER_COLUMNS).in('id', heldIds)
    : { data: [], error: null };
  const orders = [...new Map([...(recent.data ?? []), ...(order ? [] : disputed.data ?? []), ...(heldOrders.data ?? [])]
    .map(row => [row.id, row])).values()];
  const ids = orders.map(row => row.id);
  const [attempts, reviews, audit] = ids.length ? await Promise.all([
    client.from('payment_capture_attempts').select('payment_order_id,started_at,last_checked_at').in('payment_order_id', ids),
    client.from('payment_review_requests').select('id, payment_order_id, requested_by, expected_status, expires_at, payment_review_decisions(decided_by, decision, decided_at)')
      .in('payment_order_id', ids).order('created_at', { ascending: false }).limit(100),
    order ? client.from('payment_events').select('event_type, status, created_at').eq('payment_order_id', order)
      .order('created_at', { ascending: false }).limit(30) : { data: [], error: null },
  ]) : [{ data: [], error: null }, { data: [], error: null }, { data: [], error: null }];
  const now = Date.now();
  const failed = [recent, held, disputed, heldOrders, attempts, reviews, audit, alerts].some(result => !!result.error);
  return { orders, held, attempts, reviews, audit, alerts, now, failed };
}

export default async function Reconciliation({ searchParams }: { searchParams: Promise<{ order?: string }> }) {
  const staff = await currentModerator();
  if (!staff && await staffAccount()) return <StaffVerification />;
  if (!staff) notFound();
  const { order } = await searchParams;
  if (order && !/^[0-9a-f-]{36}$/i.test(order)) notFound();
  const { orders, held, attempts, reviews, audit, alerts, now, failed } = await reconciliationData(order);
  return <section className="mx-auto max-w-5xl space-y-5 px-4 py-8">
    <Link className="text-sm font-bold text-brand" href="/admin/moderation">Moderation</Link>
    <h1 className="h-page">Payment reconciliation</h1>
    <p className="text-mute">Two verified staff accounts can advance a PayPal Sandbox status check. The check reads the original order from PayPal.</p>
    {order && <Link href="/admin/reconciliation" className="btn btn-ghost">Back to orders</Link>}
    {failed ? <p role="alert" className="text-bad">Payment review is temporarily unavailable.</p> : <>
      {!!alerts.data?.length && <section className="card space-y-3 p-4">
        <h2 className="font-bold">Financial alerts</h2>
        {alerts.data.map(alert => <div key={alert.id} className="space-y-1 border-t border-line pt-2 text-sm">
          <p>{ALERT_LABELS[alert.kind]} · {alert.severity} · {alert.occurrence_count}</p>
          <p className="text-mute">{alert.delivered_at ? 'Delivered' : alert.attempt_count >= 6 ? 'Delivery exhausted' : 'Delivery pending'} · {alert.acknowledged_at ? 'Acknowledged' : 'Unacknowledged'}</p>
          {!alert.acknowledged_at && <ReviewAction label="Acknowledge alert" input={{ action: 'acknowledge', alertId: alert.id }} />}
        </div>)}
      </section>}
      {!orders.length && <p>No orders found.</p>}
      {orders.map(row => {
        const reservation = held.data?.find(item => item.payment_order_id === row.id);
        const attempt = attempts.data?.find(item => item.payment_order_id === row.id);
        const paymentReview = reviews.data?.find(item => item.payment_order_id === row.id);
        const decisions = paymentReview?.payment_review_decisions;
        const decision = Array.isArray(decisions) ? decisions[0] : decisions;
        const pending = paymentReview && !decision && Date.parse(paymentReview.expires_at) > now;
        const terminal = ['COMPLETED', 'VOIDED', 'DECLINED', 'DENIED', 'FAILED', 'REFUNDED', 'REVERSED'].includes(row.status);
        return <article key={row.id} className="card space-y-2 p-4 text-sm">
          <h2 className="font-bold"><Link className="text-brand underline" href={`/admin/reconciliation?order=${row.id}`}><bdi>{row.id}</bdi></Link></h2>
          <p>{row.kind} · <bdi>{row.currency} {(Number(row.amount_cents) / 100).toFixed(2)}</bdi> · {row.status}{row.capture_status ? ` · Capture ${row.capture_status}` : ''}</p>
          {reservation && <p>{Date.parse(reservation.expires_at) <= now ? 'Aged funding hold' : 'Funding held'} · USD {(Number(reservation.amount_cents) / 100).toFixed(2)}</p>}
          {attempt && <p>Capture requested · {attempt.last_checked_at ? <time dateTime={attempt.last_checked_at}>{attempt.last_checked_at}</time> : 'Waiting for scheduled readback'}</p>}
          {row.status === 'REVIEW_REQUIRED' && <p className="text-bad">Provider evidence requires investigation.</p>}
          {paymentReview && <p>Review {decision?.decision ?? (pending ? 'awaiting decision' : 'expired')} · Requested by <bdi>{paymentReview.requested_by}</bdi>{decision ? <> · Decided by <bdi>{decision.decided_by}</bdi></> : null}</p>}
          {pending && paymentReview.requested_by !== staff.profileId && <div className="flex flex-wrap gap-2">
            <ReviewAction label="Approve readback" input={{ action: 'approve', reviewId: paymentReview.id }} />
            <ReviewAction label="Reject request" input={{ action: 'reject', reviewId: paymentReview.id }} />
          </div>}
          {!pending && !terminal && (reservation || attempt) && <ReviewAction label="Request provider readback" input={{ action: 'request', orderId: row.id }} />}
        </article>;
      })}
      {order && !!audit.data?.length && <section className="card p-4">
        <h2 className="font-bold">Audit history</h2>
        <ul className="mt-2 space-y-1 text-sm">{audit.data.map((event, index) => <li key={index}>
          <time dateTime={event.created_at}>{event.created_at}</time> · {event.event_type} · {event.status}
        </li>)}</ul>
      </section>}
    </>}
  </section>;
}
