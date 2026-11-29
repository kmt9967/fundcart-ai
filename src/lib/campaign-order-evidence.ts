import { toCents } from './money';
import type { PayPalOrder } from './paypal';

export function matchesCampaignOrder(
  order: PayPalOrder,
  expected: { id: string; quoteId: string; campaignId: string; amountCents: number; payee: string },
): boolean {
  const unit = order.purchase_units?.[0];
  if (!unit || !/^[A-Z0-9]{10,30}$/.test(order.id) || order.id !== expected.id || order.purchase_units?.length !== 1 ||
      !['CREATED', 'SAVED', 'APPROVED', 'VOIDED', 'COMPLETED', 'PAYER_ACTION_REQUIRED'].includes(order.status) ||
      unit.reference_id !== expected.quoteId || unit.custom_id !== expected.campaignId ||
      unit.payee?.email_address?.trim().toLowerCase() !== expected.payee.toLowerCase() || unit.amount?.currency_code !== 'USD') return false;
  try { return toCents(unit.amount.value) === expected.amountCents; } catch { return false; }
}
