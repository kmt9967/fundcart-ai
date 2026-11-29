import { describe, expect, it } from 'vitest';
import { checkApprovedOffer, completeVariant, sameCampaignOffer, supportedQuoteChange, type CampaignTerms, type CatalogIdentity } from '@/lib/commerce-quote';
import { matchesCampaignOrder } from '@/lib/campaign-order-evidence';
import type { PayPalOrder } from '@/lib/paypal';

const approved = { amountCents: 54000, merchantDomain: 'store.example' };
const offer = { priceCents: 54000, currency: 'USD', availability: 'InStock', merchantDomain: 'store.example' };

describe('Sandbox offer revalidation', () => {
  it('accepts only the approved USD amount and seller', () => {
    expect(checkApprovedOffer({ ...offer, merchantDomain: 'STORE.EXAMPLE' }, approved)).toBe('matched');
    for (const priceCents of [53999, 54001]) {
      expect(checkApprovedOffer({ ...offer, priceCents }, approved)).toBe('changed');
    }
    expect(checkApprovedOffer({ ...offer, merchantDomain: 'other.example' }, approved)).toBe('changed');
  });

  it('fails closed without provider evidence for stock, currency, price or merchant', () => {
    for (const patch of [{ availability: null }, { availability: 'OutOfStock' }, { currency: 'EUR' }, { priceCents: null }, { priceCents: -1 }, { merchantDomain: null }]) {
      expect(checkApprovedOffer({ ...offer, ...patch }, approved)).toBe('unavailable');
    }
  });
});


it('rejects incomplete selected dimensions and compares canonical selections', () => {
  const options = [{ name: 'Color' }, { name: 'Capacity' }];
  expect(completeVariant({ options, selected: [{ name: 'Color', label: 'Silver' }] })).toBeNull();
  expect(completeVariant(null)).toBeNull();
  expect(completeVariant({ options, selected: [{ name: 'Color', label: 'Silver' }, { name: 'Capacity', label: '1 TB' }] }))
    .toEqual([{ name: 'Capacity', label: '1 TB' }, { name: 'Color', label: 'Silver' }]);
  const approved: CampaignTerms = { ...offer, amountCents: offer.priceCents, externalId: 'abc', title: 'Laptop', offerId: 'one', variant: [{ name: 'Capacity', label: '1 TB' }], condition: 'new', model: ['X'] };
  expect(sameCampaignOffer(approved, { ...approved })).toBe(true);
  expect(sameCampaignOffer(approved, { ...approved, offerId: 'two' })).toBe(false);
  expect(sameCampaignOffer(approved, { ...approved, variant: [{ name: 'Capacity', label: '2 TB' }] })).toBe(false);
});

it('only recovers legacy identity with the same exact model, product, options and specifications', () => {
  const saved: CatalogIdentity = { externalId: 'original', category: 'laptops', condition: 'new',
    variant: [{ name: 'Color', label: 'Silver' }], specs: { model_number: ['Model 1'], ram: ['16 GB'] } };
  expect(supportedQuoteChange(saved, saved, 'legacy')).toBe(true);
  expect(supportedQuoteChange(saved, { ...saved, externalId: 'different' }, 'legacy')).toBe(false);
  expect(supportedQuoteChange({ ...saved, variant: null }, saved, 'legacy')).toBe(false);
  const withGtin = { ...saved, specs: { ...saved.specs, gtin: ['4006381333931'] } };
  expect(supportedQuoteChange({ ...withGtin, variant: null }, withGtin, 'legacy')).toBe(true);
  expect(supportedQuoteChange({ ...withGtin, variant: null }, saved, 'legacy')).toBe(false);
  const invalid = { ...saved, specs: { ...saved.specs, gtin: ['4006381333930'] } };
  expect(supportedQuoteChange({ ...invalid, variant: null }, invalid, 'legacy')).toBe(false);
  const substitute = { ...saved, externalId: 'alternate', variant: [{ name: 'Color', label: 'Black' }] };
  expect(supportedQuoteChange(saved, substitute, 'replacement')).toBe(true);
  expect(supportedQuoteChange(saved, { ...substitute, specs: { ...saved.specs, ram: ['8 GB'] } }, 'replacement')).toBe(false);
  expect(supportedQuoteChange(saved, { ...substitute, specs: { model_number: ['Model 1'] } }, 'replacement')).toBe(false);
});

it('requires one PayPal unit that matches the request reference, campaign, amount and configured merchant', () => {
  const expected = { id: 'PAYPALORDER123', quoteId: 'quote-3', campaignId: 'campaign-4', amountCents: 4800, payee: 'merchant@example.invalid' };
  const unit = { reference_id: expected.quoteId, custom_id: expected.campaignId, payee: { email_address: expected.payee },
    amount: { value: '48.00', currency_code: 'USD' } };
  const order: PayPalOrder = { id: expected.id, status: 'APPROVED', purchase_units: [unit] };
  expect(matchesCampaignOrder(order, expected)).toBe(true);
  expect(matchesCampaignOrder({ ...order, purchase_units: [unit, unit] }, expected)).toBe(false);
  for (const patch of [{ reference_id: 'other' }, { custom_id: 'other' }, { payee: undefined },
    { amount: { value: '48.00', currency_code: 'EUR' } }, { amount: { value: 'invalid', currency_code: 'USD' } }]) {
    expect(matchesCampaignOrder({ ...order, purchase_units: [{ ...unit, ...patch }] }, expected)).toBe(false);
  }
});
