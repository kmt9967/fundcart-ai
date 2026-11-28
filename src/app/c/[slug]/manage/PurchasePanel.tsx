'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { PayPalCheckout, type CaptureResult } from '@/components/PayPalCheckout';
import { useFormat, useLocale, useT } from '@/i18n/client';
import type { CampaignTerms } from '@/lib/commerce-quote';
import { Rich } from '@/components/Rich';

type Quote = { id?: string; expiresAt?: string; original: CampaignTerms; current: CampaignTerms };

const quoteCopy = {
  en: ['Refresh campaign offer', 'Original offer', 'Current offer', 'The quote could not be verified or is outside your funding limit.', 'Quote expires'],
  ur: ['مہم کی پیشکش تازہ کریں', 'اصل پیشکش', 'موجودہ پیشکش', 'پیشکش کی تصدیق ممکن نہیں یا رقم فنڈنگ کی حد سے زیادہ ہے۔', 'پیشکش کی میعاد'],
  es: ['Actualizar oferta', 'Oferta original', 'Oferta actual', 'La oferta no se pudo verificar o supera los fondos disponibles.', 'La oferta vence'],
  fr: ['Actualiser l’offre', 'Offre initiale', 'Offre actuelle', 'L’offre ne peut être vérifiée ou dépasse les fonds disponibles.', 'Expiration de l’offre'],
} as const;

const quoteIdentityErrors = {
  en: ['The saved product has insufficient variant details to confirm a match. Checkout is unavailable for this item.', 'The catalog returned a different variant. This offer cannot be approved against the saved product.'],
  ur: ['محفوظ شدہ پروڈکٹ کی قسم کی تفصیلات تصدیق کے لیے ناکافی ہیں۔ اس آئٹم کے لیے ادائیگی دستیاب نہیں۔', 'کیٹلاگ نے مختلف قسم دکھائی ہے۔ اس پیشکش کو محفوظ شدہ پروڈکٹ کے لیے منظور نہیں کیا جا سکتا۔'],
  es: ['El producto guardado no tiene suficientes detalles para verificar la variante. El pago no está disponible para este artículo.', 'El catálogo devolvió una variante distinta. Esta oferta no se puede aprobar para el producto guardado.'],
  fr: ['Les détails de variante du produit enregistré sont insuffisants pour confirmer la correspondance. Le paiement est indisponible pour cet article.', 'Le catalogue a renvoyé une variante différente. Cette offre ne peut pas être approuvée pour le produit enregistré.'],
} as const;

export function PurchasePanel(p: { slug: string; status: string; clientId: string; itemTitle: string; itemPriceCents: number; raisedCents: number; ownFundsCents: number; targetCents: number }) {
  const router = useRouter(); const t = useT(); const { usd: formatUSD, date } = useFormat();
  const [agree, setAgree] = useState(false);
  const [done, setDone] = useState<CaptureResult | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const locale = useLocale();
  const [refresh, original, current, unavailable, expires] = quoteCopy[locale];
  const [legacy, changed] = quoteIdentityErrors[locale];

  async function refreshQuote() {
    setAgree(false); setQuote(null); setBusy(true); setError('');
    try {
      const res = await fetch(`/api/campaigns/${encodeURIComponent(p.slug)}/quote`, { method: 'POST' });
      const result = await res.json().catch(() => null);
      if (result?.original && result?.current) setQuote(result);
      if (!res.ok) setError(result?.code === 'original_unverified' ? legacy : result?.code === 'variant_changed' ? changed : unavailable);
    } catch { setError(unavailable); }
    finally { setBusy(false); }
  }

  if (p.status === 'active') {
    return (
      <div className="card p-4 text-sm sm:p-5">
        <h2 className="font-bold">{t('pu.title')}</h2>
        <p className="mt-2 text-mute">{t('pu.unlocks', { goal: formatUSD(p.targetCents), raised: formatUSD(p.raisedCents) })}</p>
      </div>
    );
  }
  if (done?.state === 'pending' && p.status !== 'purchased') {
    return <div className="card p-5 text-sm" role="status">
      <h2 className="font-bold">{t('pu.title')}</h2>
      <p className="mt-2 text-mute">{t('contrib.confirmedPending')}</p>
      <a className="btn btn-ghost mt-3 w-full" href={`/receipt/${done.orderId}`}>{t('pu.receipt')}</a>
    </div>;
  }
  if (p.status === 'purchased' || done?.state === 'completed') {
    return (
      <div className="card border-ok/30 p-4 text-sm sm:p-5" role="status">
        <h2 className="font-bold text-ok">{t('pu.done')}</h2>
        <p className="mt-2 text-ink-2">{t('pu.doneBody')}{done ? <span className="block font-mono text-xs" dir="ltr">{done.captureId}</span> : null}</p>
        {done && <a className="btn btn-ghost mt-3 w-full" href={`/receipt/${done.orderId}`}>{t('pu.receipt')}</a>}
      </div>
    );
  }
  if (p.status === 'cancelled') return <div className="card p-5 text-sm text-mute">{t('pu.cancelled')}</div>;

  return (
    <div className="card border-brand/30 px-4 pt-4 text-sm sm:px-5 sm:pt-5">
      <div className="flex flex-wrap justify-between gap-2"><span className="chip bg-ok-soft text-ok">{t('pu.goalReached')}</span><span className="chip bg-brand-soft text-brand">PayPal Sandbox</span></div>
      <h2 className="mt-3 text-xl font-extrabold text-brand">{t('pu.approveTitle')}</h2>
      <p className="mt-1 text-ink-2">{t('pu.approveLead')}</p>
      <dl className="mt-4 space-y-2 rounded-xl border border-line bg-brand-soft/40 p-4">
        <div className="flex justify-between gap-3"><dt className="text-mute">{t('pu.item')}</dt><dd className="min-w-0 text-end font-semibold [overflow-wrap:anywhere]" dir="auto">{p.itemTitle}</dd></div>
        <div className="flex justify-between"><dt className="text-mute">{t('pu.total')}</dt><dd className="text-lg font-extrabold">{formatUSD(quote?.id ? quote.current.amountCents : p.itemPriceCents)}</dd></div>
        <div className="flex justify-between gap-3 text-xs"><dt className="text-mute">{t('pu.raisedBy')}</dt><dd className="shrink-0">{formatUSD(p.raisedCents)}</dd></div>
        <div className="flex justify-between text-xs"><dt className="text-mute">{t('pu.own')}</dt><dd>{formatUSD(p.ownFundsCents)}</dd></div>
      </dl>
      <button type="button" className="btn btn-ghost mt-4" disabled={busy || agree} onClick={() => void refreshQuote()}>{busy ? '…' : refresh}</button>
      {quote && <div className="mt-4 grid gap-2 sm:grid-cols-2">
        {([[original, quote.original], [current, quote.current]] as const).map(([label, terms]) => (
          <section className="min-w-0 rounded-lg border border-line p-3" key={label}>
            <h3 className="font-bold">{label}</h3>
            <p className="mt-1 wrap-anywhere">{terms.title}</p>
            <p><bdi>{formatUSD(terms.amountCents)}</bdi> · <bdi>{terms.merchantDomain}</bdi></p>
            {terms.variant.map(option => <p key={option.name} dir="auto">{option.name} · {option.label}</p>)}
          </section>
        ))}
      </div>}
      {error && <p className="mt-2 text-bad" role="alert">{error}</p>}
      {quote?.id && quote.expiresAt && <p className="mt-2 text-mute"><time dateTime={quote.expiresAt}>{expires} · {date(quote.expiresAt)}</time></p>}
      <div className="mt-4 space-y-3 border-t border-line pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <label className="check min-h-12 rounded-lg border border-brand/20 bg-white p-3 text-sm"><input type="checkbox" disabled={!quote?.id || busy} checked={agree} onChange={e => setAgree(e.target.checked)} />
          <span><Rich text={t('pu.agree', { amount: formatUSD(quote?.current.amountCents ?? p.itemPriceCents) })} /></span></label>
        <PayPalCheckout clientId={p.clientId} disabled={!agree || !quote?.id} label="checkout"
          body={() => (agree && quote?.id ? { kind: 'purchase', slug: p.slug, quoteId: quote.id, confirm: true, approvedCents: quote.current.amountCents } : null)}
          onResult={r => { setDone(r); router.refresh(); }} />
      </div>
    </div>
  );
}
