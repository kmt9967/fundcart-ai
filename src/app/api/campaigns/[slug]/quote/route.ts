import { z } from 'zod';
import { getCampaignBySlug } from '@/lib/campaigns';
import { fetchLiveProduct } from '@/lib/channel3';
import { campaignTerms, catalogIdentity, sameProductVariant, supportedQuoteChange, type CampaignTerms, type CatalogIdentity, type QuoteSummary } from '@/lib/commerce-quote';
import { db } from '@/lib/db';
import { currentUserId } from '@/lib/identity';
import { clientKey, sharedRateLimit } from '@/lib/ratelimit';
import { listingInjection } from '@/lib/shopping/safety';

const input = z.object({ replacement: z.string().regex(/^[A-Za-z0-9_-]{3,40}$/).optional() });
const headers = { 'Cache-Control': 'private, no-store' };
type Context = { params: Promise<{ slug: string }> };

async function ownedCampaign(context: Context, owner: string) {
  const data = await getCampaignBySlug((await context.params).slug);
  return data?.campaign.owner_id === owner ? data : null;
}

export async function GET(request: Request, context: Context) {
  const owner = await currentUserId();
  if (!owner) return new Response(null, { status: 401 });
  const data = await ownedCampaign(context, owner);
  if (!data) return new Response(null, { status: 404 });
  const { campaign } = data;
  const base = db().from('campaign_purchase_quotes').select('id,expires_at,original_terms,current_terms,review_kind')
    .eq('campaign_id', campaign.id).eq('owner_id', campaign.owner_id).eq('original_snapshot_id', campaign.product_snapshot_id)
    .eq('review_kind', 'replacement').gt('expires_at', new Date().toISOString());
  const id = new URL(request.url).searchParams.get('id');
  if (id && !z.string().uuid().safeParse(id).success) return new Response(null, { status: 400 });
  const quote = await (id ? base.eq('id', id) : base.order('expires_at', { ascending: false }).limit(1)).maybeSingle();
  if (quote.error) return new Response(null, { status: 503 });
  if (!quote.data) return new Response(null, { status: 404 });
  const [decisions, authorization] = await Promise.all([
    db().from('campaign_offer_decisions').select('decision').eq('quote_id', quote.data.id),
    db().rpc('campaign_offer_authorized', { p_quote: quote.data.id }),
  ]);
  if (decisions.error || authorization.error) return new Response(null, { status: 503 });
  const denied = decisions.data.some(row => row.decision === 'reject' || row.decision === 'revoke');
  return Response.json({ id: quote.data.id, expiresAt: quote.data.expires_at, original: quote.data.original_terms,
    current: quote.data.current_terms, reviewKind: 'replacement', reviewState: denied ? 'denied' : authorization.data ? 'approved' : 'pending' }, { headers });
}

export async function POST(request: Request, context: Context) {
  const owner = await currentUserId();
  if (!owner) return new Response(null, { status: 401 });
  const data = await ownedCampaign(context, owner);
  if (!data) return new Response(null, { status: 404 });
  const { campaign, product, totals } = data;
  if (campaign.status !== 'goal_reached' || !['approved','auto_approved'].includes(campaign.moderation_status ?? '')
      || totals.raisedCents < campaign.target_cents) return new Response(null, { status: 409 });
  const parsed = input.safeParse(request.body ? await request.json().catch(() => null) : {});
  if (!parsed.success) return Response.json({ code: 'invalid_replacement' }, { status: 400, headers });
  const { replacement } = parsed.data;
  const limit = await sharedRateLimit([['quote_owner_min', campaign.owner_id, 5, 60], ['quote_ip_min', clientKey(request), 10, 60]]);
  if (!limit.shared || !limit.ok) return new Response(null, { status: limit.shared ? 429 : 503 });
  const savedTerms = product?.raw?.campaignTerms as CampaignTerms | undefined;
  const savedIdentity = product?.raw?.catalogIdentity as CatalogIdentity | undefined;
  if (!product || !campaign.product_snapshot_id || (!savedTerms && !savedIdentity)) {
    return Response.json({ code: 'original_unverified' }, { status: 409, headers });
  }
  const oldProduct = await fetchLiveProduct(product.external_id, savedTerms?.variant ?? savedIdentity?.variant ?? []);
  if (oldProduct.state === 'unavailable') return Response.json({ code: 'unavailable' }, { status: 503, headers });
  const oldOffer = oldProduct.state === 'ok' ? campaignTerms(oldProduct.product) : null;
  const matchesOld = savedTerms ? !!oldOffer && sameProductVariant(savedTerms, oldOffer)
    : oldProduct.state === 'ok' && !!oldOffer && !!savedIdentity && supportedQuoteChange(savedIdentity, catalogIdentity(oldProduct.product), 'legacy');

  if (replacement && matchesOld) {
    return Response.json({ code: 'original_available' }, { status: 409, headers });
  }
  if (replacement && oldProduct.state === 'ok' && !oldOffer &&
      !['OutOfStock', 'Discontinued'].includes(oldProduct.product.availability ?? '')) {
    return Response.json({ code: 'original_availability_unverified' }, { status: 409, headers });
  }
  const chosen = replacement ? await fetchLiveProduct(replacement) : oldProduct;
  if (chosen.state !== 'ok') return Response.json({ code: 'unavailable' }, { status: chosen.state === 'gone' ? 409 : 503, headers });
  const current = campaignTerms(chosen.product);
  if (!current || listingInjection([chosen.product.title, chosen.product.description, ...chosen.product.keyFeatures].join(' '))) {
    return Response.json({ code: 'variant_unverified' }, { status: 409, headers });
  }
  const proposed = catalogIdentity(chosen.product);
  const original: QuoteSummary = {
    ...savedTerms,
    externalId: product.external_id, title: product.title,
    amountCents: savedTerms?.amountCents ?? campaign.item_price_cents,
    merchantDomain: savedTerms?.merchantDomain ?? product.merchant_domain,
    variant: savedTerms?.variant ?? savedIdentity?.variant ?? [],
    variantKnown: !!(savedTerms?.variant ?? savedIdentity?.variant),
    availability: product.availability, specs: savedIdentity?.specs,
  };
  const reviewKind = replacement ? 'replacement' : savedTerms ? 'standard' : 'legacy';
  const supportedReplacement = savedIdentity ? supportedQuoteChange(savedIdentity, proposed, 'replacement')
    : !!savedTerms?.model.length && !!savedTerms.condition && !!product.category && product.category === chosen.product.category &&
      sameProductVariant(savedTerms, { ...current, externalId: savedTerms.externalId });
  const details = { original, current: { ...current, availability: chosen.product.availability, specs: proposed.specs } };
  if (!(replacement ? supportedReplacement : matchesOld)) {
    return Response.json({ code: replacement ? 'replacement_incompatible' : savedTerms ? 'variant_changed' : 'original_unverified', ...details }, { status: 409, headers });
  }
  if (current.amountCents > campaign.item_price_cents + Number(campaign.buffer_cents ?? 0)
      || current.amountCents > totals.raisedCents + campaign.own_funds_cents) {
    return Response.json({ code: 'over_budget', ...details }, { status: 409, headers });
  }
  const quote = await db().from('campaign_purchase_quotes').insert({
    campaign_id: campaign.id, owner_id: campaign.owner_id, original_snapshot_id: campaign.product_snapshot_id,
    original_terms: details.original, current_terms: details.current, review_kind: reviewKind,
    ...(replacement ? { expires_at: new Date(Date.now() + 3600_000).toISOString() } : {}),
  }).select('id,expires_at').single();
  if (quote.error) return new Response(null, { status: 503 });
  return Response.json({ id: quote.data.id, expiresAt: quote.data.expires_at, ...details, reviewKind,
    reviewState: replacement ? 'pending' : 'approved' }, { headers });
}
