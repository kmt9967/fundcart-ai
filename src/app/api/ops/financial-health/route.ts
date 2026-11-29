import { createHash, timingSafeEqual } from 'node:crypto';
import { db } from '@/lib/db';
import { deliverFinancialAlerts } from '@/lib/financial-alerts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };
const digest = (value: string) => createHash('sha256').update(value).digest();

function authorized(req: Request) {
  const key = process.env.FINANCIAL_HEALTH_SECRET;
  return !!key && key.length >= 32 &&
    timingSafeEqual(digest(req.headers.get('authorization') ?? ''), digest(`Bearer ${key}`));
}

export async function GET(req: Request) {
  if (!authorized(req)) return new Response(null, { status: 401, headers });
  const now = Date.now();
  try {
    const [heartbeat, stalled] = await Promise.all([
      db().from('security_events').select('created_at').eq('kind', 'financial_reconciliation_heartbeat')
        .order('created_at', { ascending: false }).limit(1).maybeSingle(),
      db().from('financial_alerts').select('id', { count: 'exact', head: true }).is('delivered_at', null)
        .or(`attempt_count.gte.6,created_at.lt.${new Date(now - 26 * 3600_000).toISOString()}`),
    ]);
    const schedule = heartbeat.error || !heartbeat.data || Date.parse(heartbeat.data.created_at) < now - 26 * 3600_000 ? 'stale' : 'healthy';
    const configured = !!process.env.FINANCIAL_ALERT_URL && !!process.env.FINANCIAL_ALERT_SECRET;
    const alerts = !configured ? 'unconfigured' : stalled.error || !!stalled.count ? 'stalled' : 'healthy';
    return Response.json({ schedule, alerts }, { status: schedule === 'healthy' && alerts === 'healthy' ? 200 : 503, headers });
  } catch {
    return Response.json({ schedule: 'unavailable', alerts: 'unavailable' }, { status: 503, headers });
  }
}

export async function POST(req: Request) {
  if (!authorized(req)) return new Response(null, { status: 401, headers });
  if (!process.env.FINANCIAL_ALERT_URL || !process.env.FINANCIAL_ALERT_SECRET) return new Response(null, { status: 503, headers });
  try {
    await deliverFinancialAlerts();
    return new Response(null, { status: 204, headers });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
