-- Staff can expedite a provider readback. Approval records the scheduling action and
-- never starts a capture, releases a hold, or specifies a settlement result.
create table public.payment_review_requests (
  id uuid primary key default gen_random_uuid(),
  payment_order_id uuid not null references public.payment_orders(id),
  requested_by uuid not null references public.profiles(id),
  requester_auth_user_id uuid not null,
  expected_paypal_order_id text not null,
  expected_amount_cents bigint not null,
  expected_currency text not null,
  expected_kind text not null,
  expected_status text not null,
  expected_capture_id text,
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null default (clock_timestamp() + interval '24 hours')
);
create index payment_review_requests_order_idx on public.payment_review_requests(payment_order_id, created_at desc);

create table public.payment_review_decisions (
  request_id uuid primary key references public.payment_review_requests(id),
  decided_by uuid not null references public.profiles(id),
  decision text not null check (decision in ('approved','rejected')),
  decided_at timestamptz not null default clock_timestamp()
);

alter table public.payment_review_requests enable row level security;
alter table public.payment_review_decisions enable row level security;
revoke all on public.payment_review_requests, public.payment_review_decisions from public, anon, authenticated, service_role;
grant select on public.payment_review_requests, public.payment_review_decisions to service_role;

create function public.request_payment_review(p_order uuid, p_requester uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  o public.payment_orders%rowtype;
  actor uuid;
  request_id uuid;
begin
  select auth_user_id into actor from public.profiles where id = p_requester and role in ('admin','moderator');
  if actor is null then return null; end if;
  select * into o from public.payment_orders where id = p_order for update;
  if not found or (o.kind = 'contribution' and not exists (
    select 1 from public.contribution_reservations where payment_order_id = p_order and state = 'held'
  )) or (o.kind = 'purchase' and (o.status in ('COMPLETED','VOIDED','DECLINED','DENIED','FAILED','REFUNDED','REVERSED') or not exists (
    select 1 from public.payment_capture_attempts where payment_order_id = p_order
  ))) then return null; end if;
  if exists (
    select 1 from public.payment_review_requests r left join public.payment_review_decisions d on d.request_id = r.id
    where r.payment_order_id = p_order and r.expires_at > clock_timestamp() and d.request_id is null
  ) then return null; end if;
  insert into public.payment_review_requests(payment_order_id,requested_by,requester_auth_user_id,
    expected_paypal_order_id,expected_amount_cents,expected_currency,expected_kind,expected_status,expected_capture_id)
    values (p_order,p_requester,actor,o.paypal_order_id,o.amount_cents,o.currency,o.kind,o.status,o.capture_id) returning id into request_id;
  insert into public.payment_events(payment_order_id,paypal_order_id,source,event_type,status,summary)
    values (o.id,o.paypal_order_id,'system','staff_payment_review.requested','REQUESTED',jsonb_build_object('reviewId',request_id,'requester',p_requester));
  return request_id;
end;
$$;

create function public.decide_payment_review(p_review uuid, p_reviewer uuid, p_approve boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  r public.payment_review_requests%rowtype;
  o public.payment_orders%rowtype;
  actor uuid;
  outcome text;
begin
  select auth_user_id into actor from public.profiles where id = p_reviewer and role in ('admin','moderator');
  if actor is null or p_approve is null then return false; end if;
  select * into r from public.payment_review_requests where id = p_review for update;
  if not found or r.requested_by = p_reviewer or r.requester_auth_user_id = actor
    or r.expires_at <= clock_timestamp() or exists (
      select 1 from public.payment_review_decisions where request_id = p_review
    ) then return false; end if;
  select * into o from public.payment_orders where id = r.payment_order_id for update;
  if p_approve then
    if r.expected_status is distinct from o.status or r.expected_capture_id is distinct from o.capture_id
      or r.expected_paypal_order_id is distinct from o.paypal_order_id or r.expected_amount_cents is distinct from o.amount_cents
      or r.expected_currency is distinct from o.currency or r.expected_kind is distinct from o.kind
      or not exists (select 1 from public.profiles where id = r.requested_by and auth_user_id = r.requester_auth_user_id and role in ('admin','moderator'))
      then return false; end if;
    if o.kind = 'contribution' then
      update public.contribution_reservations set last_checked_at = null where payment_order_id = o.id and state = 'held';
    else
      update public.payment_capture_attempts set last_checked_at = null where payment_order_id = o.id;
    end if;
    if not found then return false; end if;
  end if;
  outcome := case when p_approve then 'approved' else 'rejected' end;
  insert into public.payment_review_decisions(request_id,decided_by,decision) values (p_review,p_reviewer,outcome);
  insert into public.payment_events(payment_order_id,paypal_order_id,source,event_type,status,summary)
    values (o.id,o.paypal_order_id,'system','staff_payment_review.' || outcome,upper(outcome),
      jsonb_build_object('reviewId',r.id,'requester',r.requested_by,'reviewer',p_reviewer));
  return true;
end;
$$;

revoke all on function public.request_payment_review(uuid,uuid) from public, anon, authenticated;
revoke all on function public.decide_payment_review(uuid,uuid,boolean) from public, anon, authenticated;
grant execute on function public.request_payment_review(uuid,uuid) to service_role;
grant execute on function public.decide_payment_review(uuid,uuid,boolean) to service_role;
