import { z } from 'zod';
import { db } from '@/lib/db';
import { currentModerator } from '@/lib/moderators';
import { sharedRateLimit } from '@/lib/ratelimit';
import { fetchLiveProduct } from '@/lib/channel3';
import { campaignTerms, sameCampaignOffer, type CampaignTerms } from '@/lib/commerce-quote';
import { getOrder } from '@/lib/paypal';
import { matchesCampaignOrder } from '@/lib/campaign-order-evidence';
import { captureAndRecord } from '@/lib/payments';

export const runtime = 'nodejs';

const Body = z.discriminatedUnion('action', [
  z.object({ action: z.literal('request'), orderId: z.string().uuid() }),
  z.object({ action: z.enum(['approve', 'reject']), reviewId: z.string().uuid() }),
  z.object({ action: z.literal('acknowledge'), alertId: z.string().uuid() }),
  z.object({ action: z.literal('offer'), quoteId: z.string().uuid(), decision: z.enum(['recommend','approve','reject','revoke']) }),
  z.object({ action: z.literal('recover_order'), quoteId: z.string().uuid(), reviewId: z.string().uuid().optional(),
    paypalId: z.string().regex(/^[A-Z0-9]{10,30}$/).optional(), decision: z.enum(['request','approve','reject']) }),
]);

export async function POST(req: Request) {
  const mod = await currentModerator();
  if (!mod) return Response.json({ error: 'Verify staff access to continue.' }, { status: 403 });
  if (!req.headers.get('content-type')?.startsWith('application/json')) return Response.json({ error: 'Expected JSON.' }, { status: 415 });
  const input = Body.safeParse(await req.json().catch(() => null));
  if (!input.success) return Response.json({ error: 'Invalid review request.' }, { status: 400 });
  const limited = await sharedRateLimit([['staff_payment_review', mod.profileId, 20, 600]]);
  if (!limited.shared) return Response.json({ error: 'Payment review is temporarily unavailable.' }, { status: 503 });
  if (!limited.ok) return Response.json({ error: 'Too many review requests. Try again later.' }, { status: 429 });
  const data = input.data;
  if (data.action === 'recover_order') {
    const { quoteId, reviewId, decision } = data;
    let paypalId = data.paypalId;
    if (decision !== 'request' && !reviewId) return Response.json({ error: 'Select a recovery review.' }, { status: 400 });
    if (decision === 'approve') {
      const review = await db().from('campaign_order_recovery_reviews').select('paypal_order_id,requested_by')
        .eq('id', reviewId).eq('quote_id', quoteId).is('decision', null).gt('expires_at', new Date().toISOString()).maybeSingle();
      if (review.error) return Response.json({ error: 'Order recovery is temporarily unavailable.' }, { status: 503 });
      if (!review.data || review.data.requested_by === mod.profileId) return Response.json({ error: 'An open review from another staff member is required.' }, { status: 409 });
      paypalId = review.data.paypal_order_id;
    }
    if (decision !== 'reject') {
      if (!paypalId) return Response.json({ error: 'Enter the original PayPal Sandbox order ID.' }, { status: 400 });
      const [attempt, quote] = await Promise.all([
        db().from('campaign_order_creations').select('payee_email').eq('quote_id', quoteId).is('paypal_order_id', null).maybeSingle(),
        db().from('campaign_purchase_quotes').select('campaign_id,owner_id,current_terms').eq('id', quoteId).maybeSingle(),
      ]);
      if (attempt.error || quote.error) return Response.json({ error: 'Order recovery is temporarily unavailable.' }, { status: 503 });
      if (!attempt.data || !quote.data || quote.data.owner_id === mod.profileId) return Response.json({ error: 'This order cannot be reviewed by this account.' }, { status: 409 });
      const provider = await getOrder(paypalId).catch(() => null);
      if (!provider || !matchesCampaignOrder(provider, {
        id: paypalId, quoteId, campaignId: quote.data.campaign_id,
        amountCents: Number(quote.data.current_terms.amountCents), payee: attempt.data.payee_email,
      })) return Response.json({ error: 'PayPal could not confirm the exact original order.' }, { status: 409 });
    }
    const linked = await db().rpc('review_campaign_order_link', { p_quote: quoteId, p_staff: mod.profileId,
      p_paypal: paypalId ?? null, p_review: reviewId ?? null, p_decision: decision });
    if (linked.error) return Response.json({ error: 'Order recovery is temporarily unavailable.' }, { status: 503 });
    if (!linked.data) return Response.json({ error: 'The review changed, expired, or needs a different staff member.' }, { status: 409 });
    if (decision === 'approve' && paypalId) await captureAndRecord(paypalId, { source: 'webhook', reconcileOnly: true }).catch(() => null);
    return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  }
  if (data.action === 'offer') {
    if (data.decision === 'recommend' || data.decision === 'approve') {
      const quote = await db().from('campaign_purchase_quotes').select('current_terms').eq('id', data.quoteId)
        .eq('review_kind', 'replacement').gt('expires_at', new Date().toISOString()).maybeSingle();
      if (quote.error) return Response.json({ error: 'Offer review is temporarily unavailable.' }, { status: 503 });
      if (!quote.data) return Response.json({ error: 'The replacement quote is unavailable or expired.' }, { status: 409 });
      const expected = quote.data.current_terms as CampaignTerms;
      const latest = await fetchLiveProduct(expected.externalId, expected.variant);
      const terms = latest.state === 'ok' ? campaignTerms(latest.product) : null;
      if (!terms || !sameCampaignOffer(expected, terms)) return Response.json({ error: 'The replacement offer changed or could not be verified.' }, { status: 409 });
    }
    const decided = await db().rpc('decide_campaign_offer', { p_quote: data.quoteId, p_staff: mod.profileId, p_decision: data.decision });
    if (decided.error) return Response.json({ error: 'Offer review is temporarily unavailable.' }, { status: 503 });
    if (!decided.data) return Response.json({ error: 'This quote changed, expired, or requires a different staff identity.' }, { status: 409 });
    return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  }
  const result = data.action === 'request'
    ? await db().rpc('request_payment_review', { p_order: data.orderId, p_requester: mod.profileId })
    : data.action === 'acknowledge'
      ? await db().rpc('acknowledge_financial_alert', { p_alert: data.alertId, p_reviewer: mod.profileId })
      : await db().rpc('decide_payment_review', { p_review: data.reviewId, p_reviewer: mod.profileId, p_approve: data.action === 'approve' });
  if (result.error) return Response.json({ error: 'Payment review is temporarily unavailable.' }, { status: 503 });
  if (!result.data) return Response.json({ error: 'The order changed, the review expired, or this account cannot make this decision.' }, { status: 409 });
  return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
}
