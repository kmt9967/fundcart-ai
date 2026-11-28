import type { Product } from './channel3';

export function checkApprovedOffer(
  offer: Pick<Product, 'priceCents' | 'currency' | 'availability' | 'merchantDomain'>,
  approved: { amountCents: number; merchantDomain: string | null },
): 'unavailable' | 'changed' | 'matched' {
  if (offer.currency !== 'USD' || !Number.isSafeInteger(offer.priceCents) || !offer.priceCents
    || offer.priceCents < 0 || offer.availability !== 'InStock' || !offer.merchantDomain) return 'unavailable';
  return offer.priceCents === approved.amountCents && offer.merchantDomain.toLowerCase() === approved.merchantDomain?.toLowerCase()
    ? 'matched' : 'changed';
}


export type VariantSelection = { name: string; label: string }[];

export function completeVariant(value: unknown): VariantSelection | null {
  if (!value || typeof value !== 'object') return null;
  const { options, selected } = value as { options?: unknown; selected?: unknown };
  if (!Array.isArray(options) || !Array.isArray(selected) || options.length !== selected.length || options.length > 12) return null;
  const dimensions = new Set(options.map(option => option?.name));
  if (dimensions.size !== options.length || !selected.every(option =>
    typeof option?.name === 'string' && dimensions.delete(option.name) && option.name.length <= 80
    && typeof option.label === 'string' && option.label.trim() && option.label.length <= 120)) return null;
  return selected.map(({ name, label }) => ({ name, label })).sort((a, b) => a.name.localeCompare(b.name));
}

export function campaignTerms(product: Product) {
  if (!product.variantSelection || !product.offerId || product.priceCents == null
      || checkApprovedOffer(product, { amountCents: product.priceCents, merchantDomain: product.merchantDomain }) !== 'matched') return null;
  return { externalId: product.externalId, title: product.title, amountCents: product.priceCents,
    currency: product.currency, merchantDomain: product.merchantDomain, offerId: product.offerId,
    variant: product.variantSelection, condition: product.condition, model: product.attributes.model_number ?? [] };
}

export type CampaignTerms = NonNullable<ReturnType<typeof campaignTerms>>;

export function sameProductVariant(original: CampaignTerms, current: CampaignTerms) {
  return original.externalId === current.externalId
    && JSON.stringify(original.variant) === JSON.stringify(current.variant)
    && original.condition === current.condition && JSON.stringify(original.model) === JSON.stringify(current.model);
}

export function sameCampaignOffer(approved: CampaignTerms, current: CampaignTerms) {
  return sameProductVariant(approved, current) && approved.amountCents === current.amountCents
    && approved.currency === current.currency && approved.merchantDomain === current.merchantDomain && approved.offerId === current.offerId;
}
