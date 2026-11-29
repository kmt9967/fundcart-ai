import 'server-only';
import crypto from 'node:crypto';
import { env } from './env';
import { db } from './db';
import { campaignTerms, catalogIdentity, completeVariant, type VariantSelection } from './commerce-quote';
import { toCents } from './money';
import { CatalogSearchError, searchDiagnostic } from './search-diagnostics';

export type Product = {
  snapshotId?: string;
  externalId: string;
  title: string;
  brand: string | null;
  category: string | null;
  priceCents: number | null; // null = no live price returned
  compareAtCents: number | null;
  currency: string;
  availability: string | null;
  merchantDomain: string | null;
  offerUrl: string | null;
  offerId?: string | null;
  variantSelection?: VariantSelection | null;
  imageUrl: string | null;
  imageAlt: string | null;
  keyFeatures: string[];
  rating: number | null;
  ratingCount: number | null;
  description: string;
  fetchedAt: string;
  /** Category slugs from root to leaf, e.g. ["electronics","computers","laptops"]. */
  categoryPath: string[];
  /** Channel3 structured attributes (canonical values), e.g. { ram: ["16 GB"] }. Untrusted, cleaned. */
  attributes: Record<string, string[]>;
  /** Offer condition: new, used (Channel3 maps refurbished to used), or null when unknown. */
  condition: 'new' | 'used' | null;
};

export type SearchParams = {
  skipCache?: boolean;
  query: string;
  maxPriceCents?: number | null;
  minPriceCents?: number | null;
  limit?: number;
  /** Channel3 category slugs to include / exclude (e.g. ["laptops"], ["books"]). */
  categories?: string[];
  excludeCategories?: string[];
  /** Include used / refurbished offers. */
  includeUsed?: boolean;
};

const CACHE_TTL_MS = 15 * 60 * 1000; // Limit stale catalog prices in shopping results
const CACHE_TIMEOUT_MS = 3000;

function catalogResponse(payload: unknown, fetchedAt: string) {
  const raw = (payload as { products?: unknown } | null)?.products;
  if (!Array.isArray(raw)) return null;
  const products = raw.map(item => normalize(item, fetchedAt))
    .filter((item): item is Product => !!item?.externalId && !!item.title);
  return raw.length && !products.length ? null : { raw, products };
}

/** Strip control characters / markup and clamp length: product text is untrusted third-party data. */
export function cleanText(s: unknown, max = 400): string {
  if (typeof s !== 'string') return '';
  return s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function normalize(p: any, fetchedAt: string): Product | null {
  if (!p || typeof p.id !== 'string' || typeof p.title !== 'string') return null;
  // Choose the cheapest in-stock USD offer; never invent a price.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const offers: any[] = Array.isArray(p.offers) ? p.offers : [];
  const usable = offers
    .filter(o => o?.price?.currency === 'USD' && typeof o?.price?.price === 'number' && o.price.price > 0)
    .sort((a, b) => a.price.price - b.price.price);
  const best = usable.find(o => o.availability === 'InStock') || usable[0] || offers[0] || null;
  let priceCents: number | null = null; let compareAtCents: number | null = null;
  try { if (best?.price?.price != null && best.price.currency === 'USD') priceCents = toCents(best.price.price); } catch { priceCents = null; }
  try { if (best?.price?.currency === 'USD' && best.price.compare_at_price) compareAtCents = toCents(best.price.compare_at_price); } catch { compareAtCents = null; }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const img = (Array.isArray(p.images) ? p.images : []).find((i: any) => i?.is_main_image) || p.images?.[0];
  const imageUrl = typeof (img?.cleaned_url || img?.url) === 'string' && /^https:\/\//.test(img.cleaned_url || img.url) ? (img.cleaned_url || img.url) : null;
  const offerUrl = typeof best?.url === 'string' && /^https:\/\//.test(best.url) ? best.url : null;
  return {
    externalId: cleanText(p.id, 40),
    title: cleanText(p.title, 160),
    brand: cleanText(p.brands?.[0]?.name, 60) || null,
    category: cleanText(p.category?.title, 60) || null,
    priceCents,
    compareAtCents,
    currency: 'USD',
    availability: cleanText(best?.availability, 20) || null,
    merchantDomain: cleanText(best?.domain, 80) || null,
    offerUrl,
    offerId: typeof best?.id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(best.id) ? best.id : null,
    variantSelection: completeVariant(p.variants),
    imageUrl,
    imageAlt: cleanText(img?.alt_text, 160) || null,
    keyFeatures: (Array.isArray(p.key_features) ? p.key_features : []).slice(0, 6).map((f: unknown) => cleanText(f, 120)).filter(Boolean),
    rating: typeof p.ratings?.value === 'number' ? p.ratings.value : null,
    ratingCount: typeof p.ratings?.count === 'number' ? p.ratings.count : null,
    description: cleanText(p.description, 600),
    fetchedAt,
    categoryPath: (Array.isArray(p.category?.path) ? p.category.path : []).map((c: { slug?: unknown }) => cleanText(c?.slug, 60)).filter(Boolean).slice(0, 8),
    attributes: cleanAttributes(p.structured_attributes),
    condition: best?.condition === 'new' || best?.condition === 'used' ? best.condition : null,
  };
}

/** Keep only short string values from Channel3 structured attributes (untrusted third-party data). */
function cleanAttributes(a: unknown): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!a || typeof a !== 'object') return out;
  for (const [k, v] of Object.entries(a as Record<string, unknown>).slice(0, 60)) {
    const key = cleanText(k, 60).toLowerCase();
    if (!key || !Array.isArray(v)) continue;
    const vals = v.map(x => cleanText(x, 60)).filter(Boolean).slice(0, 8);
    if (vals.length) out[key] = vals;
  }
  return out;
}

/** Search Channel3 (with a short-lived DB cache). Returns normalized products and whether the result came from cache. */
export async function searchProducts(params: SearchParams): Promise<{ products: Product[]; cached: boolean; fetchedAt: string }> {
  const query = cleanText(params.query, 120);
  if (!query) return { products: [], cached: false, fetchedAt: new Date().toISOString() };
  const limit = Math.min(Math.max(params.limit ?? 12, 1), 30);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const filters: any = { conditions: params.includeUsed ? ['new', 'used'] : ['new'], availability: ['InStock'] };
  if (params.categories?.length) filters.category_ids = params.categories.slice(0, 5);
  if (params.excludeCategories?.length) filters.exclude_category_ids = params.excludeCategories.slice(0, 10);
  if (params.maxPriceCents || params.minPriceCents) {
    filters.price = {
      ...(params.minPriceCents ? { min_price: params.minPriceCents / 100 } : {}),
      ...(params.maxPriceCents ? { max_price: params.maxPriceCents / 100 } : {}),
    };
  }
  const body = { query, limit, filters, config: { mode: 'default', country: 'US', currency: 'USD' } };
  const cacheKey = crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex');

  if (!params.skipCache) {
    try {
      const cached = await db().from('search_cache').select('response, created_at').eq('cache_key', cacheKey)
        .abortSignal(AbortSignal.timeout(CACHE_TIMEOUT_MS)).maybeSingle();
      if (cached.error) searchDiagnostic('cache read', 'cache_unavailable');
      if (cached.data && Date.now() - Date.parse(cached.data.created_at) < CACHE_TTL_MS) {
        const parsed = catalogResponse(cached.data.response, cached.data.created_at);
        if (parsed) return { products: parsed.products, cached: true, fetchedAt: cached.data.created_at };
        searchDiagnostic('cache read', 'cache_invalid');
      }
    } catch {
      searchDiagnostic('cache read', 'cache_unavailable');
    }
  }

  const key = env.channel3Key;
  const res = await fetch('https://api.trychannel3.com/v1/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': key },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
    cache: 'no-store',
  }).catch(() => { throw new CatalogSearchError('catalog_unavailable'); });
  if (res.status === 422 && (params.categories?.length || params.excludeCategories?.length)) {
    // An unknown category slug is rejected with 422: retry once without category filters.
    return searchProducts({ ...params, categories: undefined, excludeCategories: undefined });
  }
  if (res.status === 401 || res.status === 403) throw new CatalogSearchError('catalog_auth', res.status);
  if (res.status === 402) throw new CatalogSearchError('catalog_credits', res.status);
  if (res.status === 429) throw new CatalogSearchError('catalog_limit', res.status);
  if (res.status === 400 || res.status === 422) throw new CatalogSearchError('catalog_request', res.status);
  if (!res.ok) throw new CatalogSearchError('catalog_unavailable', res.status);
  const fetchedAt = new Date().toISOString();
  const parsed = catalogResponse(await res.json().catch(() => null), fetchedAt);
  if (!parsed) throw new CatalogSearchError('catalog_invalid', res.status);
  if (!params.skipCache) {
    try {
      const written = await db().from('search_cache').upsert({ cache_key: cacheKey, response: { products: parsed.raw }, created_at: fetchedAt })
        .abortSignal(AbortSignal.timeout(CACHE_TIMEOUT_MS));
      if (written.error) searchDiagnostic('cache write', 'cache_unavailable');
    } catch {
      searchDiagnostic('cache write', 'cache_unavailable');
    }
  }
  return { products: parsed.products, cached: false, fetchedAt };
}

/** Persist a product snapshot (exact data we showed the user) and return its id. */
export async function saveSnapshot(p: Product): Promise<string> {
  const ins = await db().from('product_snapshots').insert({
    external_id: p.externalId, title: p.title, brand: p.brand, category: p.category,
    price_cents: p.priceCents, currency: p.currency, availability: p.availability,
    merchant_domain: p.merchantDomain, offer_url: p.offerUrl, image_url: p.imageUrl,
    key_features: p.keyFeatures, rating: p.rating, rating_count: p.ratingCount,
    raw: { description: p.description, imageAlt: p.imageAlt, compareAtCents: p.compareAtCents, campaignTerms: campaignTerms(p), catalogIdentity: catalogIdentity(p) },
    fetched_at: p.fetchedAt,
  }).select('id').single();
  if (ins.error) throw new Error(`saveSnapshot: ${ins.error.message}`);
  return ins.data.id as string;
}

/** Look up a cached product by Channel3 id among recent searches (avoids trusting client-supplied prices). */
export async function findRecentProduct(externalId: string): Promise<Product | null> {
  try {
    const rows = await db().from('search_cache').select('response, created_at').order('created_at', { ascending: false }).limit(200)
      .abortSignal(AbortSignal.timeout(CACHE_TIMEOUT_MS));
    if (rows.error) searchDiagnostic('detail cache read', 'cache_unavailable');
    for (const r of rows.data || []) {
      const raw = (r.response as { products?: unknown } | null)?.products;
      if (!Array.isArray(raw)) continue;
      const product = normalize(raw.find(p => p?.id === externalId), r.created_at as string);
      if (product) return product;
    }
  } catch {
    searchDiagnostic('detail cache read', 'cache_unavailable');
  }
  // Fall back to a current product lookup.
  const live = await fetchLiveProduct(externalId);
  return live.state === 'ok' ? live.product : null;
}

/**
 * Live re-check of one product (free product-detail endpoint), used before a campaign purchase so a
 * stale snapshot price is never charged silently. 'gone' = no merchant offer in the requested market.
 */
export async function fetchLiveProduct(externalId: string, selection: VariantSelection = []): Promise<{ state: 'ok'; product: Product } | { state: 'gone' } | { state: 'unavailable' }> {
  try {
    const params = new URLSearchParams({ country: 'US', currency: 'USD' });
    for (const option of selection) params.set(`option_${option.name}`, option.label);
    const res = await fetch(`https://api.trychannel3.com/v1/products/${encodeURIComponent(externalId)}?${params}`, {
      headers: { 'x-api-key': env.channel3Key }, signal: AbortSignal.timeout(12000), cache: 'no-store',
    });
    if (res.status === 404) return { state: 'gone' };
    if (!res.ok) return { state: 'unavailable' };
    const product = normalize(await res.json(), new Date().toISOString());
    return product?.externalId === externalId ? { state: 'ok', product } : { state: 'unavailable' };
  } catch { return { state: 'unavailable' }; }
}
