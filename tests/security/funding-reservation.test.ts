import { readFileSync, readdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { afterAll, beforeAll, expect, it } from 'vitest';

const url = process.env.FUNDCART_RESERVATION_TEST_URL;
if (url) {
  const parsed = new URL(url);
  if (parsed.hostname !== '127.0.0.1' || parsed.pathname !== '/fundcart_reservations_test') {
    throw new Error('Reservation suite requires a disposable loopback database named fundcart_reservations_test.');
  }
}
const pool = url ? new Pool({ connectionString: url, max: 15 }) : null;
const embedded = !pool ? new PGlite({ extensions: { pgcrypto } }) : null;
const run = async (sql: string, args: unknown[] = []) => {
  if (pool) return (await pool.query(sql, args)).rows;
  return (await embedded!.query(sql, args)).rows;
};
const setup = (sql: string) => pool ? pool.query(sql) : embedded!.exec(sql);

beforeAll(async () => {
  await setup('create role anon; create role authenticated; create role service_role;');
  for (const migration of readdirSync('db/migrations').filter(name => name.endsWith('.sql')).sort()) {
    await setup(readFileSync(`db/migrations/${migration}`, 'utf8'));
  }
}, 25000);
afterAll(() => pool?.end() ?? embedded?.close());

async function fixture(count: number, target = 1000, sameOwner = false) {
  const profiles = Array.from({ length: sameOwner ? 1 : count }, () => randomUUID());
  const campaign = randomUUID();
  await run('insert into profiles(id) select unnest($1::uuid[])', [profiles]);
  await run(`insert into campaigns (id,slug,owner_id,creator_name,title,story,item_price_cents,target_cents,status,moderation_status)
    values($1,$1::uuid::text,$2,'Fixture','Fixture','Fixture',$3,$3,'active','approved')`, [campaign, profiles[0], target]);
  const orders = Array.from({ length: count }, () => randomUUID());
  for (let i = 0; i < orders.length; i++) {
    await run(`insert into payment_orders (id,kind,campaign_id,user_id,paypal_order_id,amount_cents)
      values($1,'contribution',$2,$3,$1::uuid::text,500)`, [orders[i], campaign, profiles[sameOwner ? 0 : i]]);
  }
  return orders;
}

async function reserve(order: string) {
  return (await run('select reserve_contribution($1) as state', [order]))[0] as { state: string };
}
async function reconcile(order: string, cap: string | null, status: string, amount: number | null = 500) {
  return (await run('select reconcile_contribution($1,$2,$3,$4,$5) as state', [order, cap, status, amount, 'USD']))[0] as { state: string };
}

it('claims a contribution capture once across concurrent callers and preserves its hold', async () => {
  const [order] = await fixture(1);
  const claims = await Promise.all(Array.from({ length: 8 }, () =>
    run('select claim_payment_capture($1) as result', [order])));
  expect(claims.flat().filter(row => row.result === 'claimed')).toHaveLength(1);
  expect(claims.flat().filter(row => row.result === 'recheck')).toHaveLength(7);
  expect(await run('select state from contribution_reservations where payment_order_id = $1', [order])).toEqual([{ state: 'held' }]);
  expect(await run(`select event_type from payment_events where payment_order_id = $1 and event_type = 'capture.started'`, [order]))
    .toEqual([{ event_type: 'capture.started' }]);
  expect(await run(`select has_function_privilege('anon', 'public.claim_payment_capture(uuid)', 'EXECUTE') as allowed`))
    .toEqual([{ allowed: false }]);
});

it('schedules an uncertain purchase for one readback per poll interval', async () => {
  const [order] = await fixture(1);
  await run("update payment_orders set kind = 'purchase', campaign_id = null where id = $1", [order]);
  expect(await run('select claim_payment_capture($1) as result', [order])).toEqual([{ result: 'claimed' }]);
  await run("update payment_capture_attempts set started_at = now() - interval '2 minutes' where payment_order_id = $1", [order]);
  expect(await run('select * from claim_purchase_rechecks()')).toContainEqual({ paypal_order_id: order });
  expect(await run('select * from claim_purchase_rechecks()')).not.toContainEqual({ paypal_order_id: order });
  expect(await run('select claim_payment_capture($1) as result', [order])).toEqual([{ result: 'recheck' }]);
});

it('requires two different staff accounts for an immutable payment review, and rejects replay or stale evidence', async () => {
  const [order, staleOrder, rejectedOrder, expiredOrder] = await fixture(4, 3000);
  const requester = randomUUID();
  const reviewer = randomUUID();
  await run(`insert into profiles(id,auth_user_id,role) values ($1,gen_random_uuid(),'moderator'),($2,gen_random_uuid(),'admin')`, [requester, reviewer]);
  for (const id of [order, staleOrder, rejectedOrder, expiredOrder]) expect(await reserve(id)).toEqual({ state: 'held' });
  await run('update contribution_reservations set last_checked_at = now() where payment_order_id = $1', [order]);
  const create = async (id: string) => (await run('select request_payment_review($1,$2) as id', [id, requester]))[0].id;
  const decide = async (id: string, actor: string, approve = true) =>
    (await run('select decide_payment_review($1,$2,$3) as ok', [id, actor, approve]))[0].ok;
  const first = await create(order);
  expect(first).toBeTruthy();
  expect(await create(order)).toBeNull();
  expect(await decide(first, requester)).toBe(false);
  const approvals = await Promise.all([decide(first, reviewer), decide(first, reviewer)]);
  expect(approvals.sort()).toEqual([false, true]);
  expect(await run('select state,last_checked_at from contribution_reservations where payment_order_id=$1', [order]))
    .toEqual([{ state: 'held', last_checked_at: null }]);
  expect(await run('select decided_by,decision from payment_review_decisions where request_id=$1', [first]))
    .toEqual([{ decided_by: reviewer, decision: 'approved' }]);
  const stale = await create(staleOrder);
  await run("update payment_orders set status='REVIEW_REQUIRED' where id=$1", [staleOrder]);
  expect(await decide(stale, reviewer)).toBe(false);
  const rejected = await create(rejectedOrder);
  expect(await decide(rejected, reviewer, false)).toBe(true);
  expect(await decide(rejected, reviewer)).toBe(false);
  const expired = await create(expiredOrder);
  await run("update payment_review_requests set expires_at=now() - interval '1 second' where id=$1", [expired]);
  expect(await decide(expired, reviewer)).toBe(false);
  expect(await run(`select has_function_privilege('authenticated', 'public.decide_payment_review(uuid,uuid,boolean)', 'EXECUTE') as allowed`))
    .toEqual([{ allowed: false }]);
});

it('deduplicates financial alerts and stores delivery and staff acknowledgment independently', async () => {
  const requester = randomUUID();
  const stranger = randomUUID();
  await run(`insert into profiles(id,auth_user_id,role) values ($1,gen_random_uuid(),'moderator'),($2,gen_random_uuid(),'user')`, [requester, stranger]);
  await run(`select queue_financial_alert('aged_holds','warning',2)`);
  await run(`select queue_financial_alert('aged_holds','warning',2)`);
  const first = await run('select * from claim_financial_alerts()');
  expect(first).toHaveLength(1);
  const id = first[0].id;
  expect(await run('select * from claim_financial_alerts()')).toHaveLength(0);
  expect(await run('select acknowledge_financial_alert($1,$2) as ok', [id, stranger])).toEqual([{ ok: false }]);
  expect(await run('select acknowledge_financial_alert($1,$2) as ok', [id, requester])).toEqual([{ ok: true }]);
  expect(await run('select acknowledge_financial_alert($1,$2) as ok', [id, requester])).toEqual([{ ok: false }]);
  await run('select finish_financial_alert($1)', [id]);
  expect(await run('select delivered_at is not null as delivered, acknowledged_by from financial_alerts where id=$1', [id]))
    .toEqual([{ delivered: true, acknowledged_by: requester }]);
});

it.each([false, true])('limits funding across ten orders, same contributor=%s', async sameOwner => {
  const orders = await fixture(10, 1000, sameOwner);
  const results = await Promise.all(orders.map(reserve));
  expect(results.filter(row => row.state === 'held')).toHaveLength(2);
  expect(results.filter(row => row.state === 'capacity')).toHaveLength(8);
  const winners = orders.filter((_, index) => results[index].state === 'held');
  expect(await reserve(winners[0])).toEqual({ state: 'held' });
  expect((await run('select count(*)::int as n from payment_events where payment_order_id = $1', [winners[0]]))[0]).toEqual({ n: 1 });
  const captureId = randomUUID();
  expect(await reconcile(winners[0], captureId, 'COMPLETED')).toEqual({ state: 'settled' });
  expect(await reconcile(winners[0], captureId, 'COMPLETED')).toEqual({ state: 'duplicate' });
  expect(await reconcile(winners[0], captureId, 'PENDING')).toEqual({ state: 'ignored' });
  expect(await reconcile(winners[1], captureId, 'COMPLETED')).toEqual({ state: 'exception' });
});

it('reconciles pending, late, failed and unreserved outcomes without recycling uncertain money', async () => {
  const [first, second, third] = await fixture(3, 500);
  await reserve(first);
  const capture = randomUUID();
  expect(await reconcile(first, capture, 'PENDING')).toEqual({ state: 'pending' });
  expect((await run('select * from claim_contribution_rechecks()')).length).toBeGreaterThan(0);
  await run("update contribution_reservations set expires_at = now() - interval '1 minute' where payment_order_id = $1", [first]);
  expect(await reserve(first)).toEqual({ state: 'closed' });
  expect(await reserve(second)).toEqual({ state: 'capacity' });
  expect(await reconcile(first, capture, 'COMPLETED')).toEqual({ state: 'settled' });
  const refund = randomUUID();
  expect((await run('select apply_contribution_adjustment($1,$1,$2,$3,$4,false) as state', [refund, capture, 'USD', 250]))[0]).toEqual({ state: 'applied' });
  expect(await reserve(second)).toEqual({ state: 'capacity' });
  await run('select apply_contribution_adjustment($1,$1,$2,$3,$4,false)', [randomUUID(), capture, 'USD', 250]);
  expect(await reserve(second)).toEqual({ state: 'held' });
  expect(await reconcile(second, null, 'VOIDED', null)).toEqual({ state: 'released' });
  expect(await reconcile(second, null, 'VOIDED', null)).toEqual({ state: 'ignored' });
  expect(await reserve(third)).toEqual({ state: 'held' });
  const failed = randomUUID();
  expect(await reconcile(third, failed, 'COMPLETED', 501)).toEqual({ state: 'exception' });
  expect(await reconcile(third, failed, 'COMPLETED', 501)).toEqual({ state: 'exception' });
  expect((await run("select count(*)::int as n from payment_events where payment_order_id = $1 and event_type = 'reservation.exception'", [third]))[0]).toEqual({ n: 1 });
  expect(await reconcile(third, failed, 'FAILED')).toEqual({ state: 'released' });
  expect(await reconcile(second, randomUUID(), 'COMPLETED')).toEqual({ state: 'exception' });
});

it('rolls back the credit and hold transition if the audit write fails', async () => {
  const [order] = await fixture(1, 500);
  await reserve(order);
  await setup(`create function reject_reservation_audit() returns trigger language plpgsql as
    $$ begin if new.event_type = 'reservation.settled' then raise exception 'fixture audit failure'; end if; return new; end $$;
    create trigger reject_reservation_audit before insert on payment_events for each row execute function reject_reservation_audit();`);
  const capture = randomUUID();
  await expect(reconcile(order, capture, 'COMPLETED')).rejects.toThrow('fixture audit failure');
  expect((await run('select * from contributions where payment_order_id = $1', [order]))).toHaveLength(0);
  expect(await reserve(order)).toEqual({ state: 'held' });
  await setup('drop trigger reject_reservation_audit on payment_events');
  expect(await reconcile(order, capture, 'COMPLETED')).toEqual({ state: 'settled' });
  expect((await run(`select has_function_privilege('anon','public.reserve_contribution(uuid)','EXECUTE') as allowed`))[0]).toEqual({ allowed: false });
});


it.skipIf(!pool)('blocks the competing transaction until the first campaign reservation commits', async () => {
  const [first, second] = await fixture(2, 500);
  const transaction = await pool!.connect();
  try {
    await transaction.query('begin');
    await transaction.query('select reserve_contribution($1)', [first]);
    let finished = false;
    const competitor = reserve(second).finally(() => { finished = true; });
    await new Promise(resolve => setTimeout(resolve, 75));
    expect(finished).toBe(false);
    await transaction.query('commit');
    expect(await competitor).toEqual({ state: 'capacity' });
  } finally {
    await transaction.query('rollback').catch(() => {});
    transaction.release();
  }
});


it('keeps preferences private and rejects unsupported currency and budgets', async () => {
  const profile = randomUUID();
  await run('insert into profiles(id) values ($1)', [profile]);
  await run("insert into shopping_preferences(owner_id,enabled,currency,budget_amount) values($1,true,'EUR',500)", [profile]);
  await expect(run("update shopping_preferences set currency = 'XXX' where owner_id = $1", [profile])).rejects.toThrow('check constraint');
  await expect(run('update shopping_preferences set budget_amount = -1 where owner_id = $1', [profile])).rejects.toThrow('check constraint');
  expect((await run("select has_table_privilege('authenticated','public.shopping_preferences','SELECT') as allowed"))[0]).toEqual({ allowed: false });
});


it('binds campaign quote acceptance to the funded owner, current snapshot, and expiration', async () => {
  const [order] = await fixture(1, 500);
  const { campaign_id, user_id } = (await run('select campaign_id,user_id from payment_orders where id=$1',[order]))[0];
  const snapshot = randomUUID();
  await run("insert into product_snapshots(id,external_id,title) values($1,'fixture-product','Fixture')", [snapshot]);
  await run('update campaigns set product_snapshot_id=$1 where id=$2', [snapshot,campaign_id]);
  await reserve(order);
  await reconcile(order, randomUUID(), 'COMPLETED');
  const insert = async (expired: boolean) => {
    const id = randomUUID();
    await run(`insert into campaign_purchase_quotes(id,campaign_id,owner_id,original_snapshot_id,original_terms,current_terms,expires_at)
      values($1,$2,$3,$4,'{}','{}',now()+$5::interval)`, [id,campaign_id,user_id,snapshot,expired ? '-1 minute' : '10 minutes']);
    return id;
  };
  const accept = async (quote: string, user: string) => (await run('select accept_campaign_quote($1,$2) as accepted', [quote,user]))[0];
  expect(await accept(await insert(true), user_id)).toEqual({ accepted: false });
  const first = await insert(false);
  expect(await accept(first, randomUUID())).toEqual({ accepted: false });
  expect(await accept(first, user_id)).toEqual({ accepted: true });
  expect(await accept(first, user_id)).toEqual({ accepted: true });
  expect(await accept(await insert(false), user_id)).toEqual({ accepted: false });
  expect((await run("select has_table_privilege('service_role','public.campaign_quote_acceptances','UPDATE') as allowed"))[0]).toEqual({ allowed: false });
});

it('requires two staff decisions for a replacement and prevents a second campaign create after a crash', async () => {
  const [order] = await fixture(1, 500);
  const { campaign_id: campaign, user_id: owner } = (await run('select campaign_id,user_id from payment_orders where id=$1', [order]))[0];
  const staff = [randomUUID(), randomUUID()];
  await run(`insert into profiles(id,auth_user_id,role) values ($1,gen_random_uuid(),'moderator'),($2,gen_random_uuid(),'admin')`, staff);
  const snapshot = randomUUID();
  const quote = randomUUID();
  const rejected = randomUUID();
  await run("insert into product_snapshots(id,external_id,title) values($1,'fixture-product','Fixture')", [snapshot]);
  await run('update campaigns set product_snapshot_id=$1 where id=$2', [snapshot, campaign]);
  await reserve(order);
  await reconcile(order, randomUUID(), 'COMPLETED');
  for (const id of [quote, rejected]) {
    await run(`insert into campaign_purchase_quotes(id,campaign_id,owner_id,original_snapshot_id,original_terms,current_terms,review_kind)
      values($1,$2,$3,$4,'{}','{"amountCents":500}','replacement')`, [id, campaign, owner, snapshot]);
  }
  const decide = async (id: string, actor: string, choice: string) =>
    (await run('select decide_campaign_offer($1,$2,$3) as accepted', [id, actor, choice]))[0].accepted;
  const start = async (id = quote) =>
    (await run('select start_campaign_order($1,$2,$3) as state', [id, owner, 'merchant@example.invalid']))[0].state;
  expect(await start()).toBe('closed');
  expect(await decide(rejected, staff[1], 'reject')).toBe(true);
  expect(await decide(rejected, staff[0], 'recommend')).toBe(false);
  expect(await decide(quote, staff[0], 'recommend')).toBe(true);
  expect(await decide(quote, staff[0], 'approve')).toBe(false);
  expect(await decide(quote, staff[1], 'approve')).toBe(true);
  expect((await Promise.all(Array.from({ length: 6 }, () => start()))).sort())
    .toEqual(['review','review','review','review','review','started']);
  expect(await start()).toBe('review');
  expect(await run('select id from payment_orders where id=$1', [quote])).toHaveLength(0);
  await run("update campaign_order_creations set started_at=now()-interval '2 minutes' where quote_id=$1", [quote]);
  const paypal = 'RECOVERYORDER123';
  const review = async (actor: string, candidate: string, reviewId: string | null, choice: string) =>
    (await run('select review_campaign_order_link($1,$2,$3,$4,$5) as accepted', [quote, actor, candidate, reviewId, choice]))[0].accepted;
  expect(await review(staff[0], paypal, null, 'request')).toBe(true);
  const [{ id }] = await run('select id from campaign_order_recovery_reviews where quote_id=$1', [quote]);
  expect(await review(staff[0], paypal, id, 'approve')).toBe(false);
  expect(await review(staff[1], 'DIFFERENTORDER123', id, 'approve')).toBe(false);
  expect(await review(staff[1], paypal, id, 'approve')).toBe(true);
  expect(await review(staff[1], paypal, id, 'approve')).toBe(false);
  expect(await start()).toBe(paypal);
  expect(await run('select amount_cents::int, status from payment_orders where id=$1', [quote])).toEqual([{ amount_cents: 500, status: 'CREATED' }]);
  expect(await decide(quote, staff[1], 'revoke')).toBe(true);
  expect(await run('select claim_payment_capture($1) as state', [quote])).toEqual([{ state: 'closed' }]);
});
