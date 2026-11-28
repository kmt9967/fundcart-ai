-- A durable capture claim survives timeouts and process restarts. A later request can
-- reconcile the original order against PayPal, but cannot issue a second capture.
create table public.payment_capture_attempts (
  payment_order_id uuid primary key references public.payment_orders(id),
  started_at timestamptz not null default clock_timestamp(),
  last_checked_at timestamptz
);

alter table public.payment_capture_attempts enable row level security;
revoke all on public.payment_capture_attempts from public, anon, authenticated;
grant select on public.payment_capture_attempts to service_role;

create function public.claim_payment_capture(p_order uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  o public.payment_orders%rowtype;
begin
  select * into o from public.payment_orders where id = p_order;
  if not found then return 'closed'; end if;
  if exists (select 1 from public.payment_capture_attempts where payment_order_id = p_order) then
    return 'recheck';
  end if;
  if o.capture_id is not null or o.status in ('VOIDED', 'COMPLETED', 'REVIEW_REQUIRED') then
    return 'closed';
  end if;
  if o.kind = 'purchase' and o.campaign_id is not null then
    perform 1 from public.campaigns c
    join public.purchase_approvals a on a.payment_order_id = o.id and a.campaign_id = c.id
    join public.campaign_purchase_quotes q on q.id = a.campaign_quote_id
    where c.id = o.campaign_id and c.owner_id = o.user_id and c.status = 'goal_reached'
      and c.moderation_status in ('approved','auto_approved') and (c.deadline is null or c.deadline >= current_date)
      and (select raised_cents from public.campaign_totals where campaign_id = c.id) >= c.target_cents
      and a.user_id = c.owner_id and a.amount_cents = o.amount_cents
      and q.owner_id = c.owner_id and q.campaign_id = c.id and q.original_snapshot_id = c.product_snapshot_id
      and q.expires_at > clock_timestamp()
    for update of c;
    if not found then return 'closed'; end if;
  end if;
  if o.kind = 'contribution' and public.reserve_contribution(p_order) <> 'held' then
    return 'closed';
  end if;
  insert into public.payment_capture_attempts(payment_order_id) values (p_order)
    on conflict do nothing;
  if not found then return 'recheck'; end if;
  insert into public.payment_events(payment_order_id, paypal_order_id, source, event_type, status)
    values (o.id, o.paypal_order_id, 'system', 'capture.started', 'STARTED');
  return 'claimed';
end;
$$;

create function public.claim_purchase_rechecks()
returns table (paypal_order_id text)
language sql security definer set search_path = '' as $$
  with due as (
    select a.payment_order_id
    from public.payment_capture_attempts a
    join public.payment_orders o on o.id = a.payment_order_id
    left join public.campaigns c on c.id = o.campaign_id
    where o.kind = 'purchase'
      and o.status not in ('VOIDED', 'DECLINED', 'DENIED', 'FAILED', 'REFUNDED', 'REVERSED')
      and (o.status <> 'COMPLETED' or (o.campaign_id is not null and c.status <> 'purchased'))
      and a.started_at < now() - interval '1 minute'
      and (a.last_checked_at is null or a.last_checked_at < now() - interval '5 minutes')
    order by a.last_checked_at nulls first, a.started_at, a.payment_order_id
    limit 10 for update of a skip locked
  ), claimed as (
    update public.payment_capture_attempts a set last_checked_at = now()
    from due where a.payment_order_id = due.payment_order_id returning a.payment_order_id
  )
  select o.paypal_order_id from claimed join public.payment_orders o on o.id = claimed.payment_order_id;
$$;

revoke all on function public.claim_payment_capture(uuid) from public, anon, authenticated;
revoke all on function public.claim_purchase_rechecks() from public, anon, authenticated;
grant execute on function public.claim_payment_capture(uuid) to service_role;
grant execute on function public.claim_purchase_rechecks() to service_role;
