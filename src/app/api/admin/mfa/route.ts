import { z } from 'zod';
import { staffAccount } from '@/lib/moderators';
import { clientKey, sharedRateLimit } from '@/lib/ratelimit';
import { recordSecurityEvent } from '@/lib/security-events';
import { openStaffSession, staffAuth, totpFactors } from '@/lib/staff-mfa';

export const runtime = 'nodejs';

const Body = z.object({
  action: z.enum(['check', 'enroll', 'verify']),
  password: z.string().min(1).max(72),
  factorId: z.string().uuid().optional(),
  code: z.string().regex(/^\d{6}$/).optional(),
});

function reply(data: object, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(req: Request) {
  if (!req.headers.get('content-type')?.startsWith('application/json')) return reply({ error: 'Expected JSON.' }, 415);
  const account = await staffAccount();
  if (!account?.email) return reply({ error: 'Staff only.' }, 403);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return reply({ error: 'Check the password and authenticator code.' }, 400);
  const rate = await sharedRateLimit([
    ['staff_mfa_account', account.profileId, 15, 900],
    ['staff_mfa_ip', clientKey(req), 30, 900],
  ]);
  if (!rate.shared) return reply({ error: 'Staff verification is temporarily unavailable.' }, 503);
  if (!rate.ok) return reply({ error: 'Too many attempts. Try again later.' }, 429);

  const { action, password, code, factorId } = parsed.data;
  async function refused() {
    await recordSecurityEvent('staff_mfa_failed', 'warn', account!.profileId, { action });
    return reply({ error: 'Staff verification failed. Check your password and authenticator.' }, 401);
  }

  try {
    const session = await staffAuth('/token?grant_type=password', undefined, { email: account.email, password });
    if (session?.user?.id !== account.authUserId || !session.access_token) return refused();
    const token = session.access_token as string;
    const user = await staffAuth('/user', token);
    if (user?.id !== account.authUserId) return refused();
    const factors = totpFactors(user);
    const verified = factors.filter(factor => factor.status === 'verified');
    const alreadyEnrolled = user.factors?.some((factor: { status: string }) => factor.status === 'verified');
    if (action === 'check') return reply({ factorId: verified[0]?.id ?? null, canEnroll: !alreadyEnrolled });
    if (action === 'enroll') {
      if (alreadyEnrolled) return reply({ error: 'Use your existing authenticator or contact your operator for recovery.' }, 409);
      const result = await staffAuth('/factors', token, { factor_type: 'totp', issuer: 'FundCart Staff' });
      if (!result?.id || typeof result.totp?.secret !== 'string') return refused();
      await recordSecurityEvent('staff_mfa_enrollment_started', 'info', account.profileId);
      return reply({ factorId: result.id, secret: result.totp.secret });
    }
    const factor = (alreadyEnrolled ? verified : factors).find(item => item.id === factorId);
    if (!factor || !code) return refused();
    const challenge = await staffAuth(`/factors/${factor.id}/challenge`, token, {});
    if (!challenge?.id) return refused();
    const result = await staffAuth(`/factors/${factor.id}/verify`, token, { code, challenge_id: challenge.id });
    if (typeof result?.access_token !== 'string' || !await openStaffSession(result.access_token, account.authUserId)) return refused();
    await recordSecurityEvent('staff_mfa_verified', 'info', account.profileId, { enrolled: factor.status !== 'verified' });
    return reply({ ok: true });
  } catch {
    return reply({ error: 'Staff verification is temporarily unavailable.' }, 503);
  }
}
