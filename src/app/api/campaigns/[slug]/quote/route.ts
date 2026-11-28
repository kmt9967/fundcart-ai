import { getCampaignBySlug } from '@/lib/campaigns';
import { fetchLiveProduct } from '@/lib/channel3';
import { campaignTerms, sameProductVariant, type CampaignTerms } from '@/lib/commerce-quote';
import { db } from '@/lib/db';
import { currentUserId } from '@/lib/identity';
import { clientKey, sharedRateLimit } from '@/lib/ratelimit';

export async function POST(request: Request, context: { params: Promise<{ slug: string }> }) {
  const userId = await currentUserId();
  if (!userId) return new Response(null, { status: 401 });
  const { slug } = await context.params;
  const data = await getCampaignBySlug(slug);
  if (!data || data.campaign.owner_id !== userId) return new Response(null, { status: 404 });
  const { campaign, product, totals } = data;
  if (campaign.status !== 'goal_reached' || !['approved','auto_approved'].includes(campaign.moderation_status ?? '')
      || totals.raisedCents < campaign.target_cents) return new Response(null, { status: 409 });
  const limit = await sharedRateLimit([['quote_owner_min', userId, 5, 60], ['quote_ip_min', clientKey(request), 10, 60]]);
  if (!limit.shared || !limit.ok) return new Response(null, { status: limit.shared ? 429 : 503 });
  const original = product?.raw?.campaignTerms as CampaignTerms | undefined;
  if (!original || !campaign.product_snapshot_id) return Response.json({ code: 'original_unverified' }, { status: 409 });
  const live = await fetchLiveProduct(original.externalId, original.variant);
  if (live.state !== 'ok') return Response.json({ code: 'unavailable' }, { status: live.state === 'gone' ? 409 : 503 });
  const current = campaignTerms(live.product);
  if (!current) return Response.json({ code: 'variant_unverified' }, { status: 409 });
  if (!sameProductVariant(original, current)) return Response.json({ code: 'variant_changed', original, current }, { status: 409 });
  if (current.amountCents > campaign.item_price_cents + Number(campaign.buffer_cents ?? 0)
      || current.amountCents > totals.raisedCents + campaign.own_funds_cents) {
    return Response.json({ code: 'over_budget', original, current }, { status: 409 });
  }
  const quote = await db().from('campaign_purchase_quotes').insert({
    campaign_id: campaign.id, owner_id: userId, original_snapshot_id: campaign.product_snapshot_id,
    original_terms: original, current_terms: current,
  }).select('id,expires_at').single();
  if (quote.error) return new Response(null, { status: 503 });
  return Response.json({ id: quote.data.id, expiresAt: quote.data.expires_at, original, current }, {
    headers: { 'Cache-Control': 'private, no-store' },
  });
}
