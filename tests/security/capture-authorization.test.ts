import { beforeEach, expect, it, vi } from 'vitest';

const doubles = vi.hoisted(() => ({ db: vi.fn(), order: vi.fn(), capture: vi.fn(), claim: vi.fn(), approved: false }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/db', () => ({ db: doubles.db }));
vi.mock('@/lib/paypal', () => ({ getOrder: doubles.order, captureOrder: doubles.capture, extractCapture: () => null }));
vi.mock('@/lib/receipts', () => ({ sendReceiptIfPending: vi.fn() }));
vi.mock('@/lib/security-events', () => ({ recentEventCount: vi.fn(), recordSecurityEvent: vi.fn() }));

import { captureAndRecord } from '@/lib/payments';

beforeEach(() => {
  vi.resetAllMocks();
  doubles.approved = false;
  const from = vi.fn((table: string) => {
    const query = {
      select: () => query, eq: () => query,
      insert: async () => ({}),
      maybeSingle: async () => ({
        data: table === 'payment_orders' ? { id: 'internal', user_id: 'owner', kind: 'purchase', campaign_id: null, amount_cents: 500 }
          : table === 'purchase_approvals' && doubles.approved ? { id: 'approval', campaign_id: null } : null,
      }),
    };
    return query;
  });
  doubles.db.mockReturnValue({ from, rpc: doubles.claim });
  doubles.order.mockResolvedValue({ status: 'APPROVED' });
});

it('rejects a browser caller with no ownership before contacting the provider', async () => {
  expect(await captureAndRecord('ORDER', { source: 'api', userId: 'other' })).toMatchObject({ state: 'not_found' });
  expect(doubles.order).not.toHaveBeenCalled();
  expect(doubles.capture).not.toHaveBeenCalled();
});

it('refuses a purchase capture without a matching recorded approval', async () => {
  expect(await captureAndRecord('ORDER', { source: 'api', userId: 'owner' })).toMatchObject({ state: 'approval_required' });
  expect(doubles.capture).not.toHaveBeenCalled();
});

it('checks the original order after a timeout and never reissues a claimed capture', async () => {
  doubles.approved = true;
  doubles.claim.mockResolvedValueOnce({ data: 'claimed' }).mockResolvedValueOnce({ data: 'recheck' });
  doubles.capture.mockRejectedValueOnce(new Error('network timeout'));
  const caller = { source: 'api', userId: 'owner' } as const;
  expect(await captureAndRecord('ORDER', caller)).toMatchObject({ state: 'reconciliation_pending' });
  expect(await captureAndRecord('ORDER', caller)).toMatchObject({ state: 'reconciliation_pending' });
  expect(await captureAndRecord('ORDER', { source: 'webhook', reconcileOnly: true })).toMatchObject({ state: 'not_approved' });
  expect(doubles.order).toHaveBeenCalledTimes(3);
  expect(doubles.capture).toHaveBeenCalledOnce();
  expect(doubles.claim).toHaveBeenCalledTimes(2);
});
