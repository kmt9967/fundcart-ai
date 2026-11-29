import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({ db: vi.fn(), deliver: vi.fn(), heartbeat: '' }));
vi.mock('@/lib/db', () => ({ db: mock.db }));
vi.mock('@/lib/financial-alerts', () => ({ deliverFinancialAlerts: mock.deliver }));

import { GET, POST } from '@/app/api/ops/financial-health/route';

const token = 'isolated-test-token-at-least-32-chars';
const request = (key: string) => new Request('http://localhost/api/ops/financial-health',
  { headers: { Authorization: `Bearer ${key}` } });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('FINANCIAL_HEALTH_SECRET', token);
  vi.stubEnv('FINANCIAL_ALERT_URL', 'https://alerts.example.invalid');
  vi.stubEnv('FINANCIAL_ALERT_SECRET', token);
  mock.heartbeat = new Date().toISOString();
  mock.db.mockReturnValue({ from: (table: string) => {
    const chain = {
      select: () => chain, eq: () => chain, order: () => chain, limit: () => chain, is: () => chain,
      or: async () => ({ count: table === 'financial_alerts' ? 0 : null }),
      maybeSingle: async () => ({ data: { created_at: mock.heartbeat } }),
    };
    return chain;
  } });
});
afterEach(() => vi.unstubAllEnvs());

it('rejects unauthorized monitoring and never retries alerts on a health read', async () => {
  expect((await GET(request('wrong-key'))).status).toBe(401);
  expect((await POST(request('wrong-key'))).status).toBe(401);
  expect(mock.db).not.toHaveBeenCalled();
  expect(await (await GET(request(token))).json()).toEqual({ schedule: 'healthy', alerts: 'healthy' });
  expect(mock.deliver).not.toHaveBeenCalled();
});

it('detects a missed run independently and allows an authenticated delivery-only retry', async () => {
  mock.heartbeat = new Date(Date.now() - 27 * 3600_000).toISOString();
  const result = await GET(request(token));
  expect(result.status).toBe(503);
  expect(await result.json()).toEqual({ schedule: 'stale', alerts: 'healthy' });
  expect((await POST(request(token))).status).toBe(204);
  expect(mock.deliver).toHaveBeenCalledOnce();
  mock.deliver.mockRejectedValueOnce(new Error('destination unavailable'));
  expect((await POST(request(token))).status).toBe(503);
});
