import Link from 'next/link';
import { notFound } from 'next/navigation';
import { db } from '@/lib/db';
import { currentModerator, staffAccount } from '@/lib/moderators';
import { StaffVerification } from '../moderation/StaffVerification';
import { ReviewAction } from './ReviewAction';
import type { QuoteSummary } from '@/lib/commerce-quote';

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
  const [recent, held, disputed, alerts, offerReviews, missingOrders] = await Promise.all([
    order ? client.from('payment_orders').select(ORDER_COLUMNS).eq('id', order)
      : client.from('payment_orders').select(ORDER_COLUMNS).order('updated_at', { ascending: false }).limit(25),
    order ? heldQuery.eq('payment_order_id', order) : heldQuery.order('expires_at').limit(25),
    client.from('payment_orders').select(ORDER_COLUMNS).eq('status', 'REVIEW_REQUIRED').order('updated_at').limit(25),
    order ? { data: [], error: null } : client.from('financial_alerts')
      .select('id,kind,severity,occurrence_count,delivered_at,acknowledged_at,attempt_count,created_at')
      .order('acknowledged_at', { nullsFirst: true }).order('created_at', { ascending: false }).limit(10),
    order ? { data: [], error: null } : client.from('campaign_purchase_quotes')
      .select('id,owner_id,expires_at,original_terms,current_terms,campaigns(slug,title,need_category),campaign_offer_decisions(staff_id,decision)')
      .eq('review_kind', 'replacement').gt('expires_at', new Date().toISOString()).order('expires_at').limit(25),
    order ? { data: [], error: null } : client.from('campaign_order_creations')
      .select('quote_id,started_at,failed_at,campaign_quote_acceptances(campaign_purchase_quotes(owner_id)),campaign_order_recovery_reviews(id,paypal_order_id,requested_by,decision,expires_at)')
      .is('paypal_order_id', null).order('started_at').limit(25),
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
  const failed = [recent, held, disputed, heldOrders, attempts, reviews, audit, alerts, offerReviews, missingOrders].some(result => !!result.error);
  return { orders, held, attempts, reviews, audit, alerts, offerReviews, missingOrders, now, failed };
}

export default async function Reconciliation({ searchParams }: { searchParams: Promise<{ order?: string }> }) {
  const staff = await currentModerator();
  if (!staff && await staffAccount()) return <StaffVerification />;
  if (!staff) notFound();
  const { order } = await searchParams;
  if (order && !/^[0-9a-f-]{36}$/i.test(order)) notFound();
  const { orders, held, attempts, reviews, audit, alerts, offerReviews, missingOrders, now, failed } = await reconciliationData(order);
  return <section className="mx-auto max-w-5xl space-y-5 px-4 py-8">
    <Link className="text-sm font-bold text-brand" href="/admin/moderation">Moderation</Link>
    <h1 className="h-page">Payment reconciliation</h1>
    <p className="text-mute">Two verified staff accounts can advance a PayPal Sandbox status check. The check reads the original order from PayPal.</p>
    {order && <Link href="/admin/reconciliation" className="btn btn-ghost">Back to orders</Link>}
    {failed ? <p role="alert" className="text-bad">Payment review is temporarily unavailable.</p> : <>
      {!!missingOrders.data?.length && <section className="card space-y-4 p-4">
        <h2 className="font-bold">Campaign orders awaiting PayPal identification</h2>
        <p className="text-sm text-mute">Find the original order in the merchant’s PayPal Sandbox records. FundCart checks the reference, campaign, amount, and merchant before two staff members can link it.</p>
        {missingOrders.data.map(attempt => {
          const reviews = attempt.campaign_order_recovery_reviews ?? [];
          const pending = reviews.find(review => !review.decision && Date.parse(review.expires_at) > now);
          const links = attempt.campaign_quote_acceptances;
          const linkedQuote = (Array.isArray(links) ? links[0] : links)?.campaign_purchase_quotes;
          const quote = Array.isArray(linkedQuote) ? linkedQuote[0] : linkedQuote;
          const ready = (attempt.failed_at || Date.parse(attempt.started_at) <= now - 60_000) && quote?.owner_id !== staff.profileId;
          return <article key={attempt.quote_id} className="space-y-2 border-t border-line pt-3 text-sm">
            <h3 className="font-semibold">Quote <bdi>{attempt.quote_id}</bdi></h3>
            <p>Request started <time dateTime={attempt.started_at}>{attempt.started_at}</time></p>
            {pending && <p>Candidate <bdi>{pending.paypal_order_id}</bdi> · Awaiting a second staff decision</p>}
            {ready && !pending && <ReviewAction label="Request order recovery" input={{ action: 'recover_order', quoteId: attempt.quote_id, decision: 'request' }} />}
            {ready && pending && pending.requested_by !== staff.profileId && <div className="flex flex-wrap gap-2">
              <ReviewAction label="Link verified order" input={{ action: 'recover_order', quoteId: attempt.quote_id, reviewId: pending.id, decision: 'approve' }} />
              <ReviewAction label="Reject candidate" input={{ action: 'recover_order', quoteId: attempt.quote_id, reviewId: pending.id, decision: 'reject' }} />
            </div>}
          </article>;
        })}
      </section>}
      {!!offerReviews.data?.length && <section className="card space-y-4 p-4">
        <h2 className="font-bold">Replacement offers</h2>
        {offerReviews.data.map(review => {
          const decisions = review.campaign_offer_decisions ?? [];
          const recommended = decisions.find(item => item.decision === 'recommend');
          const approved = decisions.some(item => item.decision === 'approve');
          const closed = decisions.some(item => item.decision === 'reject' || item.decision === 'revoke');
          const canDecide = review.owner_id !== staff.profileId && !closed;
          const campaign = Array.isArray(review.campaigns) ? review.campaigns[0] : review.campaigns;
          return <article className="space-y-2 border-t border-line pt-3 text-sm" key={review.id}>
            <h3 className="font-bold">{closed ? 'Closed' : approved ? 'Approved' : recommended ? 'Awaiting second staff decision' : 'Awaiting staff review'}</h3>
            {campaign && <p><Link className="text-brand underline" href={`/admin/moderation/${campaign.slug}`}>{campaign.title}</Link> · {campaign.need_category}</p>}
            <p>Review expires <time dateTime={review.expires_at}>{review.expires_at}</time>. Confirm suitability for the campaign before recommending or approving.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              {([['Original', review.original_terms], ['Replacement', review.current_terms]] as [string, QuoteSummary][]).map(([label, terms]) =>
                <div key={label} className="min-w-0 wrap-anywhere">
                  <h4 className="font-semibold">{label}</h4>
                  <p dir="auto">{terms.title} · <bdi>{terms.externalId}</bdi></p>
                  <p>USD {(terms.amountCents / 100).toFixed(2)} · <bdi>{terms.merchantDomain}</bdi> · {terms.availability}</p>
                  {terms.variant.map(option => <p key={option.name} dir="auto">{option.name} · {option.label}</p>)}
                  {Object.entries(terms.specs ?? {}).map(([name, values]) => <p key={name} dir="auto">{name.replaceAll('_', ' ')} · {values.join(', ')}</p>)}
                </div>)}
            </div>
            {canDecide && <div className="flex flex-wrap gap-2">
              {!recommended && <ReviewAction label="Recommend replacement" input={{ action: 'offer', quoteId: review.id, decision: 'recommend' }} />}
              {!approved && recommended && recommended.staff_id !== staff.profileId &&
                <ReviewAction label="Approve replacement" input={{ action: 'offer', quoteId: review.id, decision: 'approve' }} />}
              <ReviewAction label={approved ? 'Revoke approval' : 'Reject replacement'} input={{ action: 'offer', quoteId: review.id, decision: approved ? 'revoke' : 'reject' }} />
            </div>}
          </article>;
        })}
      </section>}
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
