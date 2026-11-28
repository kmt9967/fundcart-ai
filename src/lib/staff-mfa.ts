import 'server-only';
import { timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { gotrue, STAFF_COOKIE, staffSessionBinding } from './auth';

const STAFF_SESSION_SECONDS = 300;

export async function staffAuth(path: string, token?: string, body?: object) {
  const response = await gotrue(path, {
    method: body ? 'POST' : 'GET',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  return response.ok ? await response.json() : null;
}

export function totpFactors(user: { factors?: Array<{ id: string; factor_type: string; status: string }> }) {
  return (user.factors || []).filter(factor => factor.factor_type === 'totp');
}

function freshAssurance(token: string, expectedUser: string): boolean {
  try {
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    const now = Math.floor(Date.now() / 1000);
    return claims.sub === expectedUser && claims.aal === 'aal2' && claims.exp > now &&
      Array.isArray(claims.amr) && claims.amr.some((method: { method: string; timestamp: number }) =>
        method.method === 'totp' && Number.isInteger(method.timestamp) &&
        method.timestamp <= now && method.timestamp > now - STAFF_SESSION_SECONDS);
  } catch {
    return false;
  }
}

async function verifiedStaffToken(token: string, userId: string) {
  if (!freshAssurance(token, userId)) return false;
  // GoTrue validates the token signature and account. Check that a verified factor still exists.
  const user = await staffAuth('/user', token);
  return user?.id === userId && totpFactors(user).some(factor => factor.status === 'verified');
}

export async function openStaffSession(token: string, userId: string) {
  if (!await verifiedStaffToken(token, userId)) return false;
  const binding = await staffSessionBinding(token);
  if (!binding || token.length > 3600) return false;
  (await cookies()).set(STAFF_COOKIE, `${binding}:${token}`, {
    path: '/', httpOnly: true, sameSite: 'strict',
    secure: process.env.NODE_ENV === 'production', maxAge: STAFF_SESSION_SECONDS,
  });
  return true;
}

export async function hasStaffSession(userId: string) {
  const value = (await cookies()).get(STAFF_COOKIE)?.value;
  if (!value || value.length > 3650) return false;
  const [binding, token, ...extra] = value.split(':');
  if (!token || extra.length || !/^[A-Za-z0-9_-]{43}$/.test(binding)) return false;
  const expected = await staffSessionBinding(token);
  if (!expected || binding.length !== expected.length ||
      !timingSafeEqual(Buffer.from(binding), Buffer.from(expected))) return false;
  return verifiedStaffToken(token, userId).catch(() => false);
}
