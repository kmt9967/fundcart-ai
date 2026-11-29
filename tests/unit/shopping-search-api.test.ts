import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  ensure: vi.fn(), rpc: vi.fn(), catalog: vi.fn(),
  cacheRead: vi.fn(), cacheWrite: vi.fn(), session: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/identity', () => ({ ensureUser: mock.ensure }));
vi.mock('@/lib/security-events', () => ({ recordSecurityEvent: vi.fn() }));
vi.mock('@/i18n/server', () => ({ getLocale: async () => 'en' }));
vi.mock('@/lib/db', () => ({ db: () => ({
  rpc: mock.rpc,
  from: (table: string) => {
    const chain = {
      select: () => chain, eq: () => chain,
      abortSignal: () => chain,
      maybeSingle: mock.cacheRead, upsert: mock.cacheWrite,
      insert: () => chain, single: mock.session, update: () => chain,
    };
    if (table === 'agent_events') return { insert: vi.fn() };
    return chain;
  },
}) }));

import { POST } from '@/app/api/assistant/route';
import { searchProducts } from '@/lib/channel3';

const variables = ['CHANNEL3_API_KEY', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'SESSION_SECRET'];
const send = (prompt: string) => POST(new Request('http://localhost/api/assistant', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt, locale: 'en' }),
}));
async function lastLine(response: Response) {
  const lines = (await response.text()).trim().split('\n');
  return JSON.parse(lines.at(-1) ?? '');
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('GEMINI_API_KEY', '');
  vi.stubEnv('GEMINI_API_KEY_DEV', '');
  for (const name of variables) vi.stubEnv(name, name === 'SUPABASE_URL' ? 'http://127.0.0.1:54321' : 'local-test-only');
  mock.ensure.mockResolvedValue('10000000-0000-4000-8000-000000000001');
  mock.rpc.mockResolvedValue({ data: { allowed: true } });
  mock.session.mockResolvedValue({ data: { id: '10000000-0000-4000-8000-000000000002' } });
  mock.cacheRead.mockResolvedValue({ data: null });
  mock.cacheWrite.mockImplementation(() => ({ abortSignal: async () => ({}) }));
  vi.stubGlobal('fetch', mock.catalog);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('reports missing server configuration before any database or provider call', async () => {
  for (const name of variables) vi.stubEnv(name, '');
  const log = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const response = await send('Samsung Galaxy S25');
  expect(response.status).toBe(503);
  const body = await response.json();
  expect(body.code).toBe('search_configuration');
  for (const name of variables) expect(body.error).toContain(name);
  expect(mock.ensure).not.toHaveBeenCalled();
  expect(mock.catalog).not.toHaveBeenCalled();
  expect(log).toHaveBeenCalledWith('[FundCart search]', { code: 'search_configuration', variables });
});

it.each([['PGRST205', 'database_schema'], ['08006', 'database_unavailable']])('returns a database error for session failure %s', async (dbCode, code) => {
  const log = vi.spyOn(console, 'warn').mockImplementation(() => {});
  mock.session.mockResolvedValue({ error: { code: dbCode, message: 'private database detail' } });
  const response = await send('iPhone 16');
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({ code });
  expect(JSON.stringify(log.mock.calls)).not.toContain('private database detail');
  expect(mock.catalog).not.toHaveBeenCalled();
});

it.each([[401, 'catalog_auth'], [403, 'catalog_auth'], [402, 'catalog_credits'], [429, 'catalog_limit'], [502, 'catalog_unavailable']])(
  'streams a safe provider error for HTTP %s', async (status, code) => {
    const log = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mock.catalog.mockImplementation(async () => new Response('private provider details', { status }));
    const message = await lastLine(await send('Wireless headphones'));
    expect(message).toMatchObject({ type: 'error', code });
    expect(message.error).not.toContain('private provider details');
    expect(log).toHaveBeenCalledWith('[FundCart search]', { stage: 'provider search', code, status });
  });

it.each(['{', '{"products":{}}', '{"products":[{"unexpected":true}]}'])('reports a malformed catalog response', async response => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  mock.catalog.mockImplementation(async () => new Response(response));
  expect(await lastLine(await send('iPhone 16'))).toMatchObject({ type: 'error', code: 'catalog_invalid' });
});

it('distinguishes a genuine empty catalog from a failure', async () => {
  mock.catalog.mockImplementation(async () => Response.json({ products: [] }));
  expect(await lastLine(await send('Wireless headphones'))).toMatchObject({
    type: 'result',
    result: { products: [], message: expect.stringContaining('returned no products') },
  });
});

it.each([
  ['Samsung Galaxy S25', 'Samsung Galaxy S25', 'smartphones', 649],
  ['Gaming laptop under $1,000', 'Gaming laptop 16 GB RAM 512 GB SSD RTX 4050', 'laptops', 899],
  ['Wireless headphones', 'Wireless Bluetooth headphones', 'headphones', 79],
  ['iPhone 16', 'Apple iPhone 16', 'smartphones', 749],
] as const)('returns catalog products for %s with rules and a broken cache', async (prompt, title, category, price) => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  mock.cacheRead.mockResolvedValue({ data: { response: { products: {} }, created_at: new Date().toISOString() } });
  mock.cacheWrite.mockImplementation(() => ({ abortSignal: async () => { throw new Error('cache unavailable'); } }));
  const product = {
    id: 'fixture-product', title, category: { title: category, path: [{ slug: category }] },
    offers: [{ condition: 'new', availability: 'InStock', price: { price, currency: 'USD' }, domain: 'shop.example', url: 'https://shop.example/item' }],
  };
  mock.catalog.mockImplementation(async () => Response.json({ products: [product] }));
  const message = await lastLine(await send(prompt));
  expect(message).toMatchObject({
    type: 'result', result: { aiUsed: false, products: expect.arrayContaining([expect.objectContaining({ title, priceCents: price * 100 })]) },
  });
  const [endpoint, request] = mock.catalog.mock.calls[0];
  expect(endpoint).toBe('https://api.trychannel3.com/v1/search');
  expect(request.headers['x-api-key']).toBe('local-test-only');
  if (title.startsWith('Gaming')) expect(JSON.parse(request.body).filters.price).toEqual({ max_price: 1000 });
});

it('keeps supported filters when retrying a rejected category', async () => {
  mock.catalog.mockResolvedValueOnce(new Response(null, { status: 422 })).mockResolvedValueOnce(Response.json({ products: [] }));
  await searchProducts({ query: 'headphones', categories: ['headphones'], maxPriceCents: 10000, skipCache: true });
  expect(mock.catalog.mock.calls.map(([, request]) => JSON.parse(request.body).filters)).toEqual([
    { availability: ['InStock'], conditions: ['new'], category_ids: ['headphones'], price: { max_price: 100 } },
    { availability: ['InStock'], conditions: ['new'], price: { max_price: 100 } },
  ]);
});

it('still retrieves the product from Channel3 when Gemini helps interpret the request', async () => {
  vi.stubEnv('GEMINI_API_KEY_DEV', 'fake-development-key');
  mock.catalog.mockImplementation(async (endpoint: string) => {
    if (endpoint.startsWith('https://generativelanguage.googleapis.com/')) {
      const intent = { searchQuery: 'iPhone 16', category: 'phone' };
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(intent) }] } }] });
    }
    return Response.json({ products: [{ id: 'fixture-iphone', title: 'Apple iPhone 16', offers: [{
      condition: 'new', availability: 'InStock', price: { price: 749, currency: 'USD' }, domain: 'shop.example',
    }] }] });
  });
  expect(await lastLine(await send('iPhone 16'))).toMatchObject({
    type: 'result', result: { aiUsed: true, products: expect.arrayContaining([expect.objectContaining({ externalId: 'fixture-iphone' })]) },
  });
  expect(mock.catalog.mock.calls.some(([endpoint]) => endpoint === 'https://api.trychannel3.com/v1/search')).toBe(true);
});
