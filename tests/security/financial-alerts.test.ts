import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('@/lib/db', () => ({ db: () => ({ rpc }) }));

import { deliverFinancialAlerts } from '@/lib/financial-alerts';

const id = 'cc75156c-f732-4321-92d8-aa012306f27a';
const secret = 'test-secret-at-least-thirty-two-characters';

beforeEach(() => {
  rpc.mockReset();
  rpc.mockResolvedValue({ data: [{ id, kind: 'aged_holds', severity: 'warning', occurrence_count: 2 }] });
  vi.stubEnv('FINANCIAL_ALERT_URL', 'https://alerts.example.invalid/fundcart');
  vi.stubEnv('FINANCIAL_ALERT_SECRET', secret);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it('sends signed aggregate data and records delivery after a successful receipt', async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', request);
  await deliverFinancialAlerts();
  const [destination, init] = request.mock.calls[0];
  const headers = new Headers(init?.headers);
  expect(String(destination)).toBe('https://alerts.example.invalid/fundcart');
  expect(init?.redirect).toBe('error');
  expect(JSON.parse(String(init?.body))).toEqual({ id, kind: 'aged_holds', severity: 'warning', count: 2 });
  expect(headers.get('Idempotency-Key')).toBe(id);
  expect(headers.get('X-FundCart-Signature')).toBe(createHmac('sha256', secret)
    .update(`${headers.get('X-FundCart-Timestamp')}.${init?.body}`).digest('hex'));
  expect(rpc).toHaveBeenCalledWith('finish_financial_alert', { p_alert: id });
});

it('leaves a failed delivery for retry and refuses plaintext destinations', async () => {
  const request = vi.fn().mockResolvedValue(new Response(null, { status: 503 }));
  vi.stubGlobal('fetch', request);
  await expect(deliverFinancialAlerts()).rejects.toThrow('delivery failed');
  expect(rpc).toHaveBeenCalledExactlyOnceWith('claim_financial_alerts');
  vi.stubEnv('FINANCIAL_ALERT_URL', 'http://alerts.example.invalid');
  await expect(deliverFinancialAlerts()).rejects.toThrow('Invalid financial alert destination');
  expect(request).toHaveBeenCalledOnce();
});
