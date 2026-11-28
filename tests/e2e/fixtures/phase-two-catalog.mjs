import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

const { products } = JSON.parse(readFileSync(new URL('../../fixtures/channel3-laptops.json', import.meta.url), 'utf8'));
const product = products.find(item => item.id === '9kpreIm');
const profile = '10000000-0000-4000-8000-000000000001';
const session = '10000000-0000-4000-8000-000000000002';

const moderator = '10000000-0000-4000-8000-000000000003';
const other = '10000000-0000-4000-8000-000000000004';
const accountId = '20000000-0000-4000-8000-000000000001';
const staffAccountId = '20000000-0000-4000-8000-000000000003';
const factorId = '20000000-0000-4000-8000-000000000008';
const authSessions = new Map();
let factor = null;
const campaignId = '30000000-0000-4000-8000-000000000001';
const campaign = {
  id: campaignId, slug: 'fixture-campaign', title: 'Fixture study laptop', creator_name: 'Fixture creator',
  story: 'A local fixture campaign for a study laptop.', created_at: '2026-11-26T00:00:00Z',
  moderation_status: 'pending_review', moderation_reasons: [], status: 'active', visibility: 'unlisted',
  item_price_cents: 50000, own_funds_cents: 10000, target_cents: 40000, owner_id: profile,
};

const publicCampaigns = [
  { ...campaign, title: 'Study laptop fixture', category: 'Study', slug: 'market-fixture', image_url: '/stitch/hardware-studio.webp' },
  { ...campaign, id: '30000000-0000-4000-8000-000000000002', title: 'Audio production equipment fixture', category: 'Audio', slug: 'audio-fixture', image_url: '/stitch/featured-audio.webp', target_cents: 30000 },
  { ...campaign, id: '30000000-0000-4000-8000-000000000003', title: 'Accessible workspace fixture', category: 'Accessibility', slug: 'workspace-fixture', status: 'goal_reached', image_url: '/stitch/featured-workspace.webp', target_cents: 60000 },
].map(row => ({ ...row, visibility: 'public', moderation_status: 'approved', is_demo_seed: true }));

const savedBundles = new Map();
const preferences = new Map();
const savedSession = {
  id: '10000000-0000-4000-8000-000000000009', user_id: profile, created_at: campaign.created_at,
  prompt: 'Fixture laptop search', safety: { notices: [] },
  intent: { version: 2, searchQuery: 'fixture laptops', category: 'laptop' },
  result: { kind: 'results', bestFit: ['fixture-A', 'fixture-B'], shownAt: campaign.created_at,
    offers: [{ id: 'fixture-A', title: 'Fixture laptop A', priceCents: 42000, currency: 'USD', features: [], fetchedAt: campaign.created_at }, { id: 'fixture-C', title: 'Unavailable fixture', priceCents: 30000, currency: 'USD', features: [], fetchedAt: campaign.created_at }] },
};

createServer(async (request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1');
  if (url.pathname.startsWith('/auth/v1/')) {
    const path = url.pathname.slice('/auth/v1'.length);
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const payload = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
    const bearer = request.headers.authorization?.slice('Bearer '.length);
    const providerSession = authSessions.get(bearer);
    const user = { id: staffAccountId, factors: factor ? [factor] : [] };
    let result;
    if (path === '/token' && payload.email === 'local@example.invalid' && payload.password === 'fixture-staff-password') {
      const accessToken = randomUUID();
      authSessions.set(accessToken, {});
      result = { user, access_token: accessToken };
    } else if (providerSession && path === '/user') {
      result = user;
    } else if (providerSession && path === '/factors' && !factor && payload.factor_type === 'totp') {
      factor = { id: factorId, factor_type: 'totp', status: 'unverified' };
      result = { id: factorId, totp: { secret: 'FIXTURESETUPKEY' } };
    } else if (providerSession && factor && path === `/factors/${factorId}/challenge`) {
      providerSession.challenge = randomUUID();
      result = { id: providerSession.challenge };
    } else if (providerSession && factor && path === `/factors/${factorId}/verify` &&
      payload.challenge_id === providerSession.challenge && payload.code === '123456') {
      factor.status = 'verified';
      const timestamp = Math.floor(Date.now() / 1000);
      const claims = { sub: staffAccountId, exp: timestamp + 600, aal: 'aal2', amr: [{ method: 'totp', timestamp }] };
      const accessToken = `fixture.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.${randomUUID()}`;
      authSessions.set(accessToken, {});
      result = { access_token: accessToken };
    }
    response.writeHead(result ? 200 : 401, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(result || {}));
    return;
  }
  let body = [];
  if (request.method === 'POST' && url.pathname === '/rest/v1/rpc/rate_limit_hit') {
    body = [{ allowed: true, retry_after: 0 }];
  }
  if (url.pathname === '/rest/v1/shopping_preferences') {
    const owner = url.searchParams.get('owner_id')?.slice(3);
    if (request.method === 'POST') {
      const data = [];
      for await (const chunk of request) data.push(chunk);
      const { owner_id, ...settings } = JSON.parse(Buffer.concat(data).toString());
      preferences.set(owner_id, settings);
      response.writeHead(201);
      response.end();
      return;
    }
    if (request.method === 'GET') body = preferences.has(owner) ? [preferences.get(owner)] : [];
    if (request.method === 'DELETE') preferences.delete(owner);
  }
  if (url.pathname === '/rest/v1/saved_shopping_bundles') {
    const owner = url.searchParams.get('owner_id')?.slice(3);
    if (request.method === 'POST') {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const row = JSON.parse(Buffer.concat(chunks).toString());
      const key = JSON.stringify([row.owner_id, row.kit_id, row.name]);
      savedBundles.set(key, { ...row, id: savedBundles.get(key)?.id ?? randomUUID() });
      response.writeHead(201);
      response.end();
      return;
    }
    if (request.method === 'GET') {
      const kit = url.searchParams.get('kit_id')?.slice(3);
      body = [...savedBundles.values()].filter(row => row.owner_id === owner && row.kit_id === kit)
        .map(({ id, name, selections }) => ({ id, name, selections }));
    }
  }
  if (request.method === 'POST' && url.pathname === '/rest/v1/rpc/remove_shopping_thread') {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const args = JSON.parse(Buffer.concat(chunks).toString());
    const owned = args.p_owner === savedSession.user_id && args.p_turn === savedSession.id && savedSession.result.kind === 'results';
    if (owned) { savedSession.result = { kind: 'removed' }; savedSession.prompt = '[removed from shopping history]'; savedSession.intent = null; }
    body = owned ? 1 : 0;
  }
  if (url.pathname === '/rest/v1/ai_sessions' && url.searchParams.get('user_id') === `eq.${savedSession.user_id}`
    && [null, `eq.${savedSession.id}`].includes(url.searchParams.get('id'))) {
    const results = savedSession.result.kind === 'results';
    const pinned = url.searchParams.get('result->>saved') === 'eq.true';
    if (request.method === 'GET' && results && (!pinned || savedSession.result.saved)) body = [savedSession];
    if (request.method === 'PATCH' && results && url.searchParams.has('id')) {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const patch = JSON.parse(Buffer.concat(chunks).toString());
      Object.assign(savedSession, patch);
      body = [{ id: savedSession.id }];
    }
  }
  if (request.method === 'GET' && url.pathname === '/rest/v1/search_cache') {
    body = [{ response: { products: [product] }, created_at: '2026-11-26T00:00:00Z' }];
  }
  if (request.method === 'GET' && url.pathname === '/rest/v1/ai_sessions'
    && url.searchParams.get('id') === `eq.${session}` && url.searchParams.get('user_id') === `eq.${profile}`) {
    body = [{ prompt: 'Laptop', safety: { notices: [] }, intent: {
      version: 2, category: 'laptop', stated: [], brandsExclude: [], brandsInclude: [], colors: [], usedOk: null,
      budget: { maxCents: 90000, usable: true }, ownFundsCents: 10000, lastProductIds: [product.id],
    } }];
  }
  if (request.method === 'GET' && url.pathname === '/rest/v1/profiles') {
    const requested = url.searchParams.get('id')?.slice(3);
    if ([profile, moderator, other].includes(requested)) body = [{
      id: requested, auth_user_id: requested === moderator ? staffAccountId : accountId, role: requested === moderator ? 'moderator' : 'user',
      email: 'local@example.invalid', email_verified: false,
    }];
  }
  if (request.method === 'GET' && url.pathname === '/rest/v1/campaigns' && url.searchParams.get('slug') === 'eq.fixture-campaign') {
    const owner = url.searchParams.get('owner_id');
    body = !owner || owner === `eq.${profile}` ? [campaign] : [];
  }
  if (request.method === 'GET' && url.pathname === '/rest/v1/campaigns' && url.searchParams.get('visibility') === 'eq.public') {
    body = publicCampaigns;
  }
  if (request.method === 'GET' && url.pathname === '/rest/v1/campaigns' && !url.searchParams.has('slug')) {
    if (url.searchParams.get('owner_id') === `eq.${profile}`) body = [campaign, ...publicCampaigns];
    if (url.searchParams.get('moderation_status') === 'eq.pending_review') body = [campaign];
  }
  const publicCampaign = publicCampaigns.find(row => url.searchParams.get('slug') === `eq.${row.slug}`);
  if (request.method === 'GET' && url.pathname === '/rest/v1/campaigns' && publicCampaign) {
    body = [{ ...publicCampaign, suggested_amounts_cents: [1000, 2500, 5000], country: null,
      verification_status: 'unverified', product_snapshot_id: 'fixture-product' }];
  }
  if (request.method === 'GET' && url.pathname === '/rest/v1/product_snapshots') {
    body = [{ id: 'fixture-product', title: 'Vivobook 15 Laptop', brand: 'ASUS', fetched_at: campaign.created_at,
      image_url: '/stitch/featured-laptop.webp' }];
  }
  if (request.method === 'GET' && url.pathname === '/rest/v1/contributions' && url.searchParams.get('status') === 'eq.COMPLETED'
    && url.searchParams.get('campaign_id') === `eq.${campaignId}`) {
    body = [{ amount_cents: 14800, supporter_name: 'Fixture supporter', supporter_message: 'For your studies.',
      is_anonymous: false, created_at: campaign.created_at }];
  }
  if (request.method === 'GET' && url.pathname === '/rest/v1/campaign_totals') {
    const raised = [14800, 19500, 60000];
    const supporters = [4, 5, 8];
    body = publicCampaigns.map((row, index) => ({ campaign_id: row.id, raised_cents: raised[index], supporter_count: supporters[index] }));
    const id = url.searchParams.get('campaign_id');
    if (id?.startsWith('eq.')) body = body.filter(row => row.campaign_id === id.slice(3));
  }
  if (request.method === 'GET' && url.pathname === '/rest/v1/payment_orders'
    && url.searchParams.get('campaign_id') === `eq.${campaignId}`) {
    body = [{ id: '50000000-0000-4000-8000-000000000001', kind: 'contribution', paypal_order_id: 'FIXTUREDONE123',
      amount_cents: 14800, status: 'COMPLETED', capture_status: 'COMPLETED', capture_id: 'FIXTURECAPTURE',
      supporter_name: 'Fixture supporter', created_at: campaign.created_at, updated_at: campaign.created_at }];
  }
  if (request.method === 'GET' && url.pathname === '/rest/v1/payment_events'
    && url.searchParams.get('paypal_order_id')?.includes('FIXTUREDONE123')) {
    body = [{ id: 1, paypal_order_id: 'FIXTUREDONE123', source: 'webhook', event_type: 'PAYMENT.CAPTURE.COMPLETED',
      status: 'COMPLETED', created_at: campaign.created_at }];
  }
  const paymentId = url.searchParams.get('paypal_order_id')?.slice(3);
  if (request.method === 'GET' && url.pathname === '/rest/v1/payment_orders' && ['FIXTUREDONE123', 'FIXTUREPEND123', 'FIXTUREFAIL123'].includes(paymentId)) {
    const complete = paymentId === 'FIXTUREDONE123';
    body = [{ id: '50000000-0000-4000-8000-000000000001', user_id: profile, kind: 'contribution', campaign_id: null,
      paypal_order_id: paymentId, amount_cents: 4150, currency: 'USD', status: complete ? 'COMPLETED' : 'APPROVED',
      capture_status: complete ? 'COMPLETED' : paymentId === 'FIXTUREFAIL123' ? 'DECLINED' : 'PENDING', capture_id: 'FIXTURECAPTURE', created_at: campaign.created_at, updated_at: campaign.created_at }];
  }
  response.writeHead(200, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(body));
}).listen(3198, '127.0.0.1', () => process.stdout.write('Local Phase 2 catalog fixture ready\n'));
