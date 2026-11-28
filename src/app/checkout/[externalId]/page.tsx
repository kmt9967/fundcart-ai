import Link from 'next/link';
import { fetchLiveProduct, findRecentProduct } from '@/lib/channel3';
import { DirectCheckout } from './DirectCheckout';
import { getT } from '@/i18n/server';

export const dynamic = 'force-dynamic';

export default async function CheckoutPage({ params, searchParams }: { params: Promise<{ externalId: string }>; searchParams: Promise<{ quote?: string }> }) {
  const [{ externalId }, { quote }, { t, dateTime, locale }] = await Promise.all([params, searchParams, getT()]);
  const valid = /^[A-Za-z0-9_-]{3,40}$/.test(externalId);
  const refreshLabel = { en: 'Refresh catalog quote', ur: 'کیٹلاگ قیمت تازہ کریں', es: 'Actualizar cotización', fr: 'Actualiser le prix du catalogue' }[locale];
  const retry = valid ? <form action={`/checkout/${externalId}`}><button className="btn btn-ghost" name="quote" value="refresh">{refreshLabel}</button></form> : null;
  const refreshed = valid && quote === 'refresh' ? await fetchLiveProduct(externalId) : null;
  const product = refreshed ? (refreshed.state === 'ok' ? refreshed.product : null)
    : valid ? await findRecentProduct(externalId).catch(() => null) : null;
  if (!product || product.priceCents == null) {
    return <div className="mx-auto max-w-xl px-4 py-20 text-center"><h1 className="text-2xl font-extrabold">{t('co.unavailable')}</h1><p className="mt-2 text-mute">{t('co.unavailableBody')}</p><div className="mt-6 flex flex-wrap justify-center gap-2">{retry}<Link href="/assistant" className="btn btn-primary">{t('co.back')}</Link></div></div>;
  }
  return (
    <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6 sm:py-10">
      <p className="eyebrow">{t('co.eyebrow')}</p>
      <h1 className="h-page mt-2">{t('co.title')}</h1>
      <p className="mt-2 text-sm text-ink-2 sm:text-base">{t('co.lead')}</p>
      <div className="mt-6 grid gap-5 sm:mt-8 md:grid-cols-[1fr_340px] md:gap-6">
        <div className="card flex gap-4 p-4 sm:gap-5 sm:p-5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {product.imageUrl && <img src={product.imageUrl} alt={product.imageAlt || product.title} className="size-20 shrink-0 rounded-xl border border-line bg-white object-contain p-2 sm:size-32 sm:p-3" />}
          <div className="min-w-0 text-sm">
            <p className="text-xs font-semibold text-mute">{product.brand}{product.merchantDomain ? ` · ${product.merchantDomain}` : ''}</p>
            <h2 className="mt-1 font-bold leading-snug" dir="auto">{product.title}</h2>
            <ul className="mt-3 space-y-1 text-xs text-mute">{product.keyFeatures.slice(0, 4).map(f => <li key={f}>• {f}</li>)}</ul>
            <p className="mt-3 text-xs text-mute">{t('co.priceRetrieved', { time: dateTime(product.fetchedAt) })}</p>
            <div className="mt-3">{retry}</div>
          </div>
        </div>
        <DirectCheckout key={product.fetchedAt} externalId={product.externalId} priceCents={product.priceCents} merchantDomain={product.merchantDomain} clientId={process.env.NEXT_PUBLIC_PAYPAL_CLIENT_ID || ''} />
      </div>
    </div>
  );
}
