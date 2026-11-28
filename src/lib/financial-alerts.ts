import 'server-only';
import { createHmac } from 'node:crypto';
import { db } from './db';

export type AlertKind = 'aged_holds' | 'unresolved_payments' | 'reconciliation_failure' | 'capture_discrepancy' | 'webhook_failures' | 'staff_financial_activity';
type AlertSeverity = 'warning' | 'critical';
type Alert = { id: string; kind: AlertKind; severity: AlertSeverity; occurrence_count: number };

export async function queueFinancialAlert(kind: AlertKind, severity: AlertSeverity, count: number) {
  if (count <= 0) return;
  const queued = await db().rpc('queue_financial_alert', { p_kind: kind, p_severity: severity, p_count: count });
  if (queued.error) throw new Error('Could not queue financial alert.');
}

export async function deliverFinancialAlerts() {
  const endpoint = process.env.FINANCIAL_ALERT_URL;
  const secret = process.env.FINANCIAL_ALERT_SECRET;
  if (!endpoint && !secret) return;
  if (!endpoint || !secret || secret.length < 32) throw new Error('Invalid financial alert configuration.');
  const destination = new URL(endpoint);
  if (destination.protocol !== 'https:' || destination.username || destination.password || destination.hash) {
    throw new Error('Invalid financial alert destination.');
  }
  const batch = await db().rpc('claim_financial_alerts');
  if (batch.error) throw new Error('Could not claim financial alerts.');
  const delivered = await Promise.allSettled((batch.data as Alert[]).map(async item => {
    const body = JSON.stringify({ id: item.id, kind: item.kind, severity: item.severity, count: item.occurrence_count });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
    const result = await fetch(destination, {
      method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(5000),
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': item.id, 'X-FundCart-Timestamp': timestamp, 'X-FundCart-Signature': signature },
    });
    if (!result.ok) throw new Error('Financial alert destination did not acknowledge delivery.');
    const saved = await db().rpc('finish_financial_alert', { p_alert: item.id });
    if (saved.error) throw new Error('Could not record financial alert delivery.');
  }));
  if (delivered.some(result => result.status === 'rejected')) throw new Error('Financial alert delivery failed.');
}
