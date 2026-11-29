'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { PayPalCheckout, type CaptureResult } from '@/components/PayPalCheckout';
import { useFormat, useLocale, useT } from '@/i18n/client';
import type { QuoteSummary } from '@/lib/commerce-quote';
import { Rich } from '@/components/Rich';

type Quote = { id?: string; expiresAt?: string; original: QuoteSummary; current: QuoteSummary;
  reviewKind?: 'standard' | 'legacy' | 'replacement'; reviewState?: 'pending' | 'approved' | 'denied' };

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

const replacementCopy = {
  en: ['Review a replacement', 'Catalog product ID', 'Submit offer for staff review', 'Check staff decision', 'Two staff members need to review this offer before you can approve checkout.', 'Staff closed this offer.', 'Staff approved the offer. Review it and confirm your consent below.', 'Catalog specifications matched the saved evidence. Confirm it still suits your needs.'],
  ur: ['متبادل کا جائزہ', 'کیٹلاگ پروڈکٹ کی شناخت', 'عملے کو پیشکش بھیجیں', 'عملے کا فیصلہ دیکھیں', 'ادائیگی کی منظوری سے پہلے عملے کے دو ارکان پیشکش کا جائزہ لیں گے۔', 'عملے نے یہ پیشکش بند کر دی۔', 'عملے نے پیشکش منظور کی۔ ذیل میں جائزہ لے کر رضامندی دیں۔', 'کیٹلاگ کی تفصیلات محفوظ شواہد سے ملتی ہیں۔ اپنی ضرورت کے لیے موزونیت دیکھیں۔'],
  es: ['Revisar un reemplazo', 'ID del producto en el catálogo', 'Enviar oferta a revisión', 'Consultar decisión', 'Dos miembros del equipo deben revisar la oferta antes de que puedas aprobar el pago.', 'El equipo cerró esta oferta.', 'El equipo aprobó la oferta. Revísala y confirma tu consentimiento.', 'El catálogo coincide con los datos guardados. Confirma que satisface tus necesidades.'],
  fr: ['Examiner un produit de remplacement', 'Identifiant du produit dans le catalogue', 'Envoyer pour examen', 'Consulter la décision', 'Deux membres de l’équipe doivent examiner cette offre avant votre approbation.', 'L’équipe a clôturé cette offre.', 'L’équipe a approuvé l’offre. Vérifiez-la puis donnez votre consentement.', 'Les caractéristiques correspondent aux données enregistrées. Vérifiez que le produit répond à vos besoins.'],
} as const;

const verificationCopy = {
  en: ['Purchase checks', 'Funding goal reached', 'Catalog offer ready for owner review', 'Owner consent', 'Confirmed', 'Pending'],
  ur: ['خریداری کی جانچ', 'فنڈنگ کا ہدف پورا', 'مالک کے جائزے کے لیے کیٹلاگ پیشکش تیار', 'مالک کی رضامندی', 'تصدیق شدہ', 'باقی'],
  es: ['Comprobaciones de compra', 'Meta de financiación alcanzada', 'Oferta lista para revisar', 'Consentimiento del titular', 'Confirmado', 'Pendiente'],
  fr: ['Vérifications d’achat', 'Objectif de financement atteint', 'Offre prête à être vérifiée', 'Consentement du titulaire', 'Confirmé', 'En attente'],
} as const;

const legacyCopy = {
  en: ['Catalog evidence matches the saved item. Review the refreshed terms.', 'Historical options were not recorded.'],
  ur: ['کیٹلاگ کے شواہد محفوظ آئٹم سے ملتے ہیں۔ تازہ شرائط کا جائزہ لیں۔', 'پرانے اختیارات درج نہیں تھے۔'],
  es: ['Los datos del catálogo coinciden con el artículo guardado. Revisa las condiciones actualizadas.', 'Las opciones históricas no se registraron.'],
  fr: ['Les données du catalogue correspondent à l’article enregistré. Vérifiez les conditions actualisées.', 'Les anciennes options n’ont pas été enregistrées.'],
} as const;

export function PurchasePanel(p: { slug: string; status: string; clientId: string; itemTitle: string; itemPriceCents: number; raisedCents: number; ownFundsCents: number; targetCents: number }) {
  const router = useRouter(); const t = useT(); const { usd: formatUSD, date } = useFormat();
  const [agree, setAgree] = useState(false);
  const [done, setDone] = useState<CaptureResult | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [replacementId, setReplacementId] = useState('');
  const locale = useLocale();
  const [refresh, original, current, unavailable, expires] = quoteCopy[locale];
  const [legacy, changed] = quoteIdentityErrors[locale];
  const [replacement, catalogId, submitReplacement, checkDecision, pending, denied, allowed, suitability] = replacementCopy[locale];
  const [legacyMatch, missingOptions] = legacyCopy[locale];
  const [checksTitle, fundingCheck, offerCheck, ownerCheck, confirmed, waiting] = verificationCopy[locale];
  const approved = !!quote?.id && (!quote.reviewKind || quote.reviewState === 'approved');

  async function refreshQuote(proposal?: string, checkStatus = false) {
    setAgree(false); setQuote(null); setBusy(true); setError('');
    try {
      const res = await fetch(`/api/campaigns/${encodeURIComponent(p.slug)}/quote${checkStatus && quote?.id ? `?id=${encodeURIComponent(quote.id)}` : ''}`,
        checkStatus ? { cache: 'no-store' } : { method: 'POST', ...(proposal ? {
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ replacement: proposal }),
        } : {}) });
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
      <details className="mt-3 rounded-lg border border-line p-3">
        <summary className="cursor-pointer font-semibold">{replacement}</summary>
        <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); void refreshQuote(replacementId.trim()); }}>
          <label className="min-w-0">{catalogId}<input className="input mt-1 block w-full" dir="ltr" value={replacementId}
            onChange={event => setReplacementId(event.target.value)} pattern="[A-Za-z0-9_\-]{3,40}" maxLength={40} required /></label>
          <button type="submit" className="btn btn-ghost" disabled={busy || agree}>{submitReplacement}</button>
          <button type="button" className="btn btn-ghost" disabled={busy || agree}
            onClick={() => void refreshQuote(undefined, true)}>{checkDecision}</button>
        </form>
      </details>
      {quote && <div className="mt-4 grid gap-2 sm:grid-cols-2">
        {([[original, quote.original], [quote.reviewKind === 'replacement' ? replacement : current, quote.current]] as const).map(([label, terms]) => (
          <section className="min-w-0 rounded-lg border border-line p-3" key={label}>
            <h3 className="font-bold">{label}</h3>
            <p className="mt-1 wrap-anywhere">{terms.title}</p>
            <p><bdi>{formatUSD(terms.amountCents)}</bdi> · <bdi>{terms.merchantDomain}</bdi>{terms.availability ? <> · <bdi>{terms.availability}</bdi></> : null}</p>
            {terms.variant.map(option => <p key={option.name} dir="auto">{option.name} · {option.label}</p>)}
            {terms.variantKnown === false && <p className="text-mute">{missingOptions}</p>}
            {quote.reviewKind && quote.reviewKind !== 'standard' && Object.entries(terms.specs ?? {}).map(([key, values]) =>
              <p key={key} dir="auto">{key.replaceAll('_', ' ')} · {values.join(', ')}</p>)}
          </section>
        ))}
      </div>}
      {quote?.reviewKind === 'legacy' && <p className="mt-2" role="status">{legacyMatch}</p>}
      {quote?.reviewKind === 'replacement' && <div className="mt-2 space-y-1" role="status">
        <p>{suitability}</p><p>{quote.reviewState === 'approved' ? allowed : quote.reviewState === 'denied' ? denied : pending}</p>
      </div>}
      {error && <p className="mt-2 text-bad" role="alert">{error}</p>}
      {quote?.id && quote.expiresAt && <p className="mt-2 text-mute"><time dateTime={quote.expiresAt}>{expires} · {date(quote.expiresAt)}</time></p>}
      <section className="mt-4 rounded-xl border border-line p-3" aria-label={checksTitle}>
        <h3 className="font-bold">{checksTitle}</h3>
        <ul className="mt-2 space-y-1" aria-live="polite">
          {([[fundingCheck, p.raisedCents >= p.targetCents], [offerCheck, approved], [ownerCheck, approved && agree]] as const).map(([label, passed]) =>
            <li key={label} className="flex flex-wrap justify-between gap-x-3">
              <span>{label}</span><span className={passed ? 'text-ok' : 'text-mute'}>{passed ? confirmed : waiting}</span>
            </li>)}
        </ul>
      </section>
      <div className={`mt-4 space-y-3 border-t border-line bg-white pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] ${approved && agree ? 'max-sm:sticky max-sm:bottom-0 max-sm:z-10' : ''}`}>
        <label className="check min-h-12 rounded-lg border border-brand/20 bg-white p-3 text-sm"><input type="checkbox" disabled={!approved || busy} checked={agree} onChange={e => setAgree(e.target.checked)} />
          <span><Rich text={t('pu.agree', { amount: formatUSD(quote?.current.amountCents ?? p.itemPriceCents) })} /></span></label>
        <PayPalCheckout clientId={p.clientId} disabled={!agree || !approved} label="checkout"
          body={() => (agree && approved && quote?.id ? { kind: 'purchase', slug: p.slug, quoteId: quote.id, confirm: true, approvedCents: quote.current.amountCents } : null)}
          onResult={r => { setDone(r); router.refresh(); }} />
      </div>
    </div>
  );
}
