import { z } from 'zod';
import { db } from '@/lib/db';
import { currentModerator } from '@/lib/moderators';
import { sharedRateLimit } from '@/lib/ratelimit';

export const runtime = 'nodejs';

const Body = z.discriminatedUnion('action', [
  z.object({ action: z.literal('request'), orderId: z.string().uuid() }),
  z.object({ action: z.enum(['approve', 'reject']), reviewId: z.string().uuid() }),
  z.object({ action: z.literal('acknowledge'), alertId: z.string().uuid() }),
]);

export async function POST(req: Request) {
  const mod = await currentModerator();
  if (!mod) return Response.json({ error: 'Verify staff access to continue.' }, { status: 403 });
  if (!req.headers.get('content-type')?.startsWith('application/json')) return Response.json({ error: 'Expected JSON.' }, { status: 415 });
  const input = Body.safeParse(await req.json().catch(() => null));
  if (!input.success) return Response.json({ error: 'Invalid review request.' }, { status: 400 });
  const limited = await sharedRateLimit([['staff_payment_review', mod.profileId, 20, 600]]);
  if (!limited.shared) return Response.json({ error: 'Payment review is temporarily unavailable.' }, { status: 503 });
  if (!limited.ok) return Response.json({ error: 'Too many review requests. Try again later.' }, { status: 429 });
  const data = input.data;
  const result = data.action === 'request'
    ? await db().rpc('request_payment_review', { p_order: data.orderId, p_requester: mod.profileId })
    : data.action === 'acknowledge'
      ? await db().rpc('acknowledge_financial_alert', { p_alert: data.alertId, p_reviewer: mod.profileId })
      : await db().rpc('decide_payment_review', { p_review: data.reviewId, p_reviewer: mod.profileId, p_approve: data.action === 'approve' });
  if (result.error) return Response.json({ error: 'Payment review is temporarily unavailable.' }, { status: 503 });
  if (!result.data) return Response.json({ error: 'The order changed, the review expired, or this account cannot make this decision.' }, { status: 409 });
  return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
}
