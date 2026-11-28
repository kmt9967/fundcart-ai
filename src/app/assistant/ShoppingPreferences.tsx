'use client';

import { useState } from 'react';
import { useLocale } from '@/i18n/client';

const currencies = ['USD', 'PKR', 'EUR', 'GBP', 'CAD', 'AUD'];
const copy = {
  en: ['Shopping preferences', 'Use my preferences when I choose to apply them', 'Preferred currency', 'Budget', 'Brands (comma-separated)', 'Categories (comma-separated)', 'Save preferences', 'Delete preferences', 'Apply to request', 'Preferences updated.', 'Could not update preferences.', 'Load preferences'],
  ur: ['خریداری کی ترجیحات', 'میرے منتخب کرنے پر میری ترجیحات استعمال کریں', 'پسندیدہ کرنسی', 'بجٹ', 'برانڈز (کاما سے الگ)', 'زمرے (کاما سے الگ)', 'ترجیحات محفوظ کریں', 'ترجیحات حذف کریں', 'درخواست میں شامل کریں', 'ترجیحات اپ ڈیٹ ہو گئیں۔', 'ترجیحات اپ ڈیٹ نہیں ہو سکیں۔', 'ترجیحات لوڈ کریں'],
  es: ['Preferencias de compra', 'Usar mis preferencias cuando decida aplicarlas', 'Moneda preferida', 'Presupuesto', 'Marcas separadas por comas', 'Categorías separadas por comas', 'Guardar preferencias', 'Eliminar preferencias', 'Aplicar a la solicitud', 'Preferencias actualizadas.', 'No se pudieron actualizar las preferencias.', 'Cargar preferencias'],
  fr: ['Préférences d’achat', 'Utiliser mes préférences quand je décide de les appliquer', 'Devise préférée', 'Budget', 'Marques séparées par des virgules', 'Catégories séparées par des virgules', 'Enregistrer', 'Supprimer les préférences', 'Appliquer à la demande', 'Préférences mises à jour.', 'Impossible de mettre à jour les préférences.', 'Charger les préférences'],
} as const;
const empty = { enabled: false, currency: 'USD', budget: '', brands: '', categories: '' };
const parse = (csv: string) => [...new Set(csv.split(',').map(value => value.trim()).filter(Boolean))];

export function ShoppingPreferences({ onApply }: { onApply: (text: string) => void }) {
  const locale = useLocale();
  const [title, optIn, currency, budget, brands, categories, save, remove, apply, saved, error, load] = copy[locale];
  const [draft, setDraft] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [status, setStatus] = useState('');
  const update = (key: keyof typeof empty, value: string | boolean) => setDraft(previous => ({ ...previous, [key]: value }));

  async function synchronize(method: 'GET' | 'PUT' | 'DELETE') {
    setBusy(true);
    setStatus('');
    try {
      const body = method === 'PUT' ? JSON.stringify({ enabled: draft.enabled, currency: draft.currency,
        budget_amount: draft.budget ? Number(draft.budget) : null, brands: parse(draft.brands), categories: parse(draft.categories) }) : undefined;
      const res = await fetch('/api/assistant/preferences', { method, ...(body ? { body, headers: { 'Content-Type': 'application/json' } } : {}) });
      if (!res.ok) throw new Error();
      if (method === 'GET') {
        const data = await res.json();
        setDraft(data ? { enabled: data.enabled, currency: data.currency, budget: data.budget_amount?.toString() ?? '',
          brands: data.brands.join(', '), categories: data.categories.join(', ') } : empty);
        setLoaded(true);
      } else {
        if (method === 'DELETE') setDraft(empty);
        setStatus(saved);
      }
    } catch { setStatus(error); }
    finally { setBusy(false); }
  }

  return <details className="mt-3 rounded-lg border border-line p-3">
    <summary className="cursor-pointer text-sm font-semibold text-brand">{title}</summary>
    {!loaded ? <button type="button" className="btn btn-ghost mt-3" disabled={busy} onClick={() => void synchronize('GET')}>{load}</button> :
      <fieldset disabled={busy} className="mt-3 grid gap-3">
        <label className="check"><input type="checkbox" checked={draft.enabled} onChange={event => update('enabled', event.target.checked)} />{optIn}</label>
        <div className="grid grid-cols-2 gap-2">
          <label className="text-sm">{currency}<select className="input mt-1" value={draft.currency} onChange={event => update('currency', event.target.value)}>
            {currencies.map(code => <option key={code}>{code}</option>)}
          </select></label>
          <label className="text-sm">{budget}<input className="input mt-1" type="number" min=".01" max="10000000" step=".01" value={draft.budget} onChange={event => update('budget', event.target.value)} /></label>
        </div>
        <label className="text-sm">{brands}<input className="input mt-1" dir="auto" maxLength={240} value={draft.brands} onChange={event => update('brands', event.target.value)} /></label>
        <label className="text-sm">{categories}<input className="input mt-1" dir="auto" maxLength={240} value={draft.categories} onChange={event => update('categories', event.target.value)} /></label>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-primary" onClick={() => void synchronize('PUT')}>{save}</button>
          <button type="button" className="btn btn-ghost" onClick={() => void synchronize('DELETE')}>{remove}</button>
          <button type="button" className="btn btn-ghost" disabled={!draft.enabled} onClick={() => {
            const limits = draft.budget ? `${budget}: ${draft.currency} ${draft.budget}` : `${currency}: ${draft.currency}`;
            onApply([limits, draft.brands && `${brands}: ${draft.brands}`, draft.categories && `${categories}: ${draft.categories}`].filter(Boolean).join('. '));
          }}>{apply}</button>
        </div>
      </fieldset>}
    <p role="status" className="mt-1 text-xs text-mute">{status}</p>
  </details>;
}
