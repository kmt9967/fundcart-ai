-- Serialize capacity and ledger settlement on the campaign row. Never hold the row lock over PayPal I/O.
create table public.contribution_reservations (
  payment_order_id uuid primary key references public.payment_orders(id),
  campaign_id uuid not null references public.campaigns(id),
  amount_cents bigint not null check (amount_cents > 0),
  state text not null check (state in ('held', 'settled', 'released')),
  expires_at timestamptz not null,
  updated_at timestamptz not null default now(),
  last_checked_at timestamptz
);
create index contribution_reservations_active_idx on public.contribution_reservations(campaign_id, expires_at)
  where state = 'held';
alter table public.contribution_reservations enable row level security;
revoke all on public.contribution_reservations from public, anon, authenticated;
grant select on public.contribution_reservations to service_role;

create function public.reserve_contribution(p_order uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  o public.payment_orders%rowtype;
  c public.campaigns%rowtype;
  r public.contribution_reservations%rowtype;
  committed bigint;
  held bigint;
begin
  select * into o from public.payment_orders where id = p_order and kind = 'contribution';
  if not found or o.campaign_id is null or o.currency <> 'USD' then return 'closed'; end if;
  select * into c from public.campaigns where id = o.campaign_id for update;
  if not found then return 'closed'; end if;
  if c.status <> 'active' or c.moderation_status not in ('approved','auto_approved')
      or (c.deadline is not null and c.deadline < current_date) then return 'closed'; end if;
  select * into r from public.contribution_reservations where payment_order_id = p_order;
  if found then
    return case when r.state = 'held' and r.expires_at > clock_timestamp() then 'held' else 'closed' end;
  end if;
  select raised_cents into committed from public.campaign_totals where campaign_id = c.id;
  -- Expiry stops a new capture attempt. The amount stays reserved while the provider outcome is unknown.
  select coalesce(sum(amount_cents), 0) into held from public.contribution_reservations
    where campaign_id = c.id and state = 'held';
  if not c.allow_overfunding and coalesce(committed, 0) + held + o.amount_cents > c.target_cents then return 'capacity'; end if;

  insert into public.contribution_reservations(payment_order_id,campaign_id,amount_cents,state,expires_at)
    values (o.id,c.id,o.amount_cents,'held',clock_timestamp() + interval '10 minutes');
  insert into public.payment_events(payment_order_id,paypal_order_id,source,event_type,status)
    values (o.id,o.paypal_order_id,'system','reservation.held','HELD');
  return 'held';
end;
$$;

create function public.reconcile_contribution(p_order uuid, p_capture text, p_status text, p_amount bigint, p_currency text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  o public.payment_orders%rowtype;
  r public.contribution_reservations%rowtype;
  existing text;
  reason text;
  inserted uuid;
begin
  select * into o from public.payment_orders where id = p_order and kind = 'contribution';
  if not found or o.campaign_id is null then return 'missing'; end if;
  perform 1 from public.campaigns where id = o.campaign_id for update;
  select capture_id into existing from public.contributions where payment_order_id = o.id;
  if found and existing = p_capture and p_amount = o.amount_cents and p_currency = o.currency then
    if p_status = 'COMPLETED' then return 'duplicate'; end if;
    if p_status in ('PENDING','DECLINED','DENIED','FAILED') then return 'ignored'; end if;
  end if;

  select * into r from public.contribution_reservations where payment_order_id = o.id;
  if p_status = 'VOIDED' and p_capture is null then
    if r.state = 'held' and existing is null then reason := 'release'; else return 'ignored'; end if;
  elsif p_capture is null or p_amount is distinct from o.amount_cents or p_currency is distinct from o.currency then
    reason := 'mismatch';
  elsif existing is not null or exists (select 1 from public.contributions where capture_id = p_capture) then
    reason := 'duplicate_capture_id';
  elsif p_status in ('DECLINED','DENIED','FAILED') and r.state = 'held' then
    reason := 'release';
  elsif p_status = 'COMPLETED' and r.state = 'held' then
    insert into public.contributions(campaign_id,payment_order_id,capture_id,amount_cents,currency,supporter_name,supporter_message,is_anonymous)
      values(o.campaign_id,o.id,p_capture,o.amount_cents,o.currency,o.supporter_name,o.supporter_message,o.is_anonymous)
      on conflict do nothing returning id into inserted;
    if inserted is null then
      reason := 'duplicate_capture_id';
    else
      update public.payment_orders set status = 'COMPLETED', capture_status = 'COMPLETED', capture_id = p_capture, updated_at = now() where id = o.id;
      update public.contribution_reservations set state = 'settled', updated_at = now() where payment_order_id = o.id;
      update public.campaigns set status = 'goal_reached', updated_at = now()
        where id = o.campaign_id and status = 'active' and
          (select raised_cents from public.campaign_totals where campaign_id = o.campaign_id) >= target_cents;
      insert into public.payment_events(payment_order_id,paypal_order_id,source,event_type,status,summary)
        values(o.id,o.paypal_order_id,'system','reservation.settled','COMPLETED',
          jsonb_build_object('captureId',p_capture,'late',r.expires_at <= clock_timestamp()));
      return 'settled';
    end if;
  elsif p_status = 'PENDING' and r.state = 'held' then
    update public.payment_orders set status = 'PENDING', capture_status = 'PENDING', updated_at = now()
      where id = o.id and capture_status is distinct from 'PENDING';
    return 'pending';
  else
    reason := 'unreserved_capture';
  end if;

  if reason = 'release' then
    update public.contribution_reservations set state = 'released', updated_at = now() where payment_order_id = o.id;
    update public.payment_orders set status = p_status, capture_status = p_status, updated_at = now() where id = o.id;
    insert into public.payment_events(payment_order_id,paypal_order_id,source,event_type,status)
      values(o.id,o.paypal_order_id,'system','reservation.released',p_status);
    return 'released';
  end if;
  if not exists (select 1 from public.payment_events where payment_order_id = o.id and event_type = 'reservation.exception'
      and summary = jsonb_build_object('reason',reason,'captureId',p_capture,'providerStatus',p_status,'amountCents',p_amount,'currency',p_currency)) then
    insert into public.payment_events(payment_order_id,paypal_order_id,source,event_type,status,summary)
      values(o.id,o.paypal_order_id,'system','reservation.exception','REVIEW_REQUIRED',
        jsonb_build_object('reason',reason,'captureId',p_capture,'providerStatus',p_status,'amountCents',p_amount,'currency',p_currency));
  end if;
  if existing is null then update public.payment_orders set status = 'REVIEW_REQUIRED', updated_at = now() where id = o.id; end if;
  return 'exception';
end;
$$;

revoke all on function public.reserve_contribution(uuid) from public, anon, authenticated;
revoke all on function public.reconcile_contribution(uuid,text,text,bigint,text) from public, anon, authenticated;
grant execute on function public.reserve_contribution(uuid) to service_role;
grant execute on function public.reconcile_contribution(uuid,text,text,bigint,text) to service_role;


-- Fair, bounded, read-only provider reconciliation work. Claiming only records a poll attempt.
create function public.claim_contribution_rechecks()
returns table (paypal_order_id text)
language sql security definer set search_path = '' as $$
  with due as (
    select r.payment_order_id from public.contribution_reservations r
    where r.state = 'held' and (r.last_checked_at is null or r.last_checked_at < now() - interval '5 minutes')
    order by r.last_checked_at nulls first, r.expires_at, r.payment_order_id
    limit 10 for update skip locked
  ), claimed as (
    update public.contribution_reservations r set last_checked_at = now()
    from due where r.payment_order_id = due.payment_order_id returning r.payment_order_id
  )
  select o.paypal_order_id from claimed join public.payment_orders o on o.id = claimed.payment_order_id;
$$;
revoke all on function public.claim_contribution_rechecks() from public, anon, authenticated;
grant execute on function public.claim_contribution_rechecks() to service_role;
