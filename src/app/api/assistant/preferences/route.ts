import { z } from 'zod';
import { currentAccount } from '@/lib/auth';
import { db } from '@/lib/db';
import { screenMessage } from '@/lib/shopping/safety';

const values = z.array(z.string().trim().min(1).max(40)).max(6);
const schema = z.object({
  enabled: z.boolean(),
  currency: z.enum(['USD','PKR','EUR','GBP','CAD','AUD']),
  budget_amount: z.number().positive().max(10000000).nullable(),
  brands: values,
  categories: values,
}).strict();

const preferences = () => db().from('shopping_preferences');

export async function GET() {
  const account = await currentAccount();
  if (!account) return new Response(null, { status: 401 });
  const { data, error } = await preferences().select('enabled,currency,budget_amount,brands,categories')
    .eq('owner_id', account.profileId).maybeSingle();
  if (error) return new Response(null, { status: 503 });
  return Response.json(data, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function PUT(request: Request) {
  const account = await currentAccount();
  if (!account) return new Response(null, { status: 401 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return new Response(null, { status: 400 });
  for (const value of [...parsed.data.brands, ...parsed.data.categories]) {
    const screen = screenMessage(value);
    if (screen.piiRedacted || screen.block || screen.notices.includes('sensitive_purchase')) return new Response(null, { status: 400 });
  }
  const { error } = await preferences().upsert({ ...parsed.data, owner_id: account.profileId }, { onConflict: 'owner_id' });
  return new Response(null, { status: error ? 503 : 204 });
}

export async function DELETE() {
  const account = await currentAccount();
  if (!account) return new Response(null, { status: 401 });
  const { error } = await preferences().delete().eq('owner_id', account.profileId);
  return new Response(null, { status: error ? 503 : 204 });
}
