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
    variant: product.variantSelection, condition: product.condition,
    model: product.attributes.model_number ?? product.attributes['model-number'] ?? [],
    specs: product.attributes, categoryPath: product.categoryPath };
}

type CurrentTerms = NonNullable<ReturnType<typeof campaignTerms>>;
export type CampaignTerms = Omit<CurrentTerms, 'specs' | 'categoryPath'> & Partial<Pick<CurrentTerms, 'specs' | 'categoryPath'>>;

export function catalogIdentity(product: Product) {
  return {
    externalId: product.externalId,
    condition: product.condition,
    category: product.categoryPath.at(-1) ?? null,
    variant: product.variantSelection ?? null,
    specs: product.attributes,
  };
}

export type CatalogIdentity = ReturnType<typeof catalogIdentity>;
export type QuoteSummary = Pick<CampaignTerms, 'externalId' | 'title' | 'amountCents' | 'merchantDomain' | 'variant'> & {
  availability?: string | null;
  variantKnown?: boolean;
  specs?: Record<string, string[]>;
};

function catalogTradeItem(specs: Record<string, string[]>) {
  const codes = new Set<string>();
  for (const [key, values] of Object.entries(specs)) {
    if (!/^(gtin(?:[-_]?(?:8|12|13|14))?|ean|upc)$/i.test(key)) continue;
    for (const code of values) {
      if (!/^(?:\d{8}|\d{12,14})$/.test(code) || /^0+$/.test(code)) return null;
      const total = [...code].reverse().reduce((sum, digit, i) => sum + Number(digit) * (i % 2 ? 3 : 1), 0);
      if (total % 10 !== 0) return null;
      codes.add(code.padStart(14, '0'));
    }
  }
  return codes.size === 1 ? codes.values().next().value ?? null : null;
}

export function supportedQuoteChange(saved: CatalogIdentity, proposed: CatalogIdentity, kind: 'legacy' | 'replacement') {
  if (!saved.category || saved.category !== proposed.category || !saved.condition || saved.condition !== proposed.condition ||
      !proposed.variant) return false;
  const expected = saved.specs.model_number ?? saved.specs['model-number'];
  const model = proposed.specs.model_number ?? proposed.specs['model-number'];
  const sameValues = (a: string[], b: string[] | undefined) =>
    !!b && JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
  const modelMatches = !!expected?.length && sameValues(expected, model);
  if (kind === 'legacy') {
    const gtin = catalogTradeItem(saved.specs);
    const identityMatches = saved.variant ? modelMatches && JSON.stringify(saved.variant) === JSON.stringify(proposed.variant)
      : gtin !== null && gtin === catalogTradeItem(proposed.specs) && (!expected?.length || modelMatches);
    return saved.externalId === proposed.externalId && identityMatches &&
      Object.entries(saved.specs).every(([key, values]) =>
        /^(gtin(?:[-_]?(?:8|12|13|14))?|ean|upc|model[_-]number)$/i.test(key) || sameValues(values, proposed.specs[key])) &&
      (!gtin || gtin === catalogTradeItem(proposed.specs));
  }
  if (!saved.variant || !modelMatches) return false;
  const withoutColor = (variant: VariantSelection) => variant.filter(({ name }) => !/^colou?r$/i.test(name));
  const specs = Object.entries(saved.specs).filter(([key, values]) => values.length && !/^(model[_-]number|colou?r)$/i.test(key));
  return JSON.stringify(withoutColor(saved.variant)) === JSON.stringify(withoutColor(proposed.variant)) &&
    specs.every(([key, values]) => sameValues(values, proposed.specs[key]));
}

export function sameProductVariant(original: CampaignTerms, current: CampaignTerms) {
  return original.externalId === current.externalId
    && JSON.stringify(original.variant) === JSON.stringify(current.variant)
    && original.condition === current.condition && JSON.stringify(original.model) === JSON.stringify(current.model);
}

export function sameCampaignOffer(approved: CampaignTerms, current: CampaignTerms) {
  return sameProductVariant(approved, current) && approved.amountCents === current.amountCents
    && approved.currency === current.currency && approved.merchantDomain === current.merchantDomain && approved.offerId === current.offerId
    && (!approved.categoryPath || JSON.stringify(approved.categoryPath) === JSON.stringify(current.categoryPath))
    && (!approved.specs || Object.entries(approved.specs).every(([key, values]) =>
      JSON.stringify([...values].sort()) === JSON.stringify([...(current.specs?.[key] ?? [])].sort())));
}
