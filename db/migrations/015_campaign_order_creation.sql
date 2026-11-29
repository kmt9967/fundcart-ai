create table public.campaign_order_creations (
  quote_id uuid primary key references public.campaign_quote_acceptances(quote_id),
  payee_email text not null,
  started_at timestamptz not null default clock_timestamp(),
  failed_at timestamptz,
  paypal_order_id text unique
);

create table public.campaign_order_recovery_reviews (
  id uuid primary key default gen_random_uuid(),
  quote_id uuid not null references public.campaign_order_creations(quote_id),
  paypal_order_id text not null,
  requested_by uuid not null references public.profiles(id),
  requester_auth_id uuid not null,
  expires_at timestamptz not null default (clock_timestamp() + interval '1 hour'),
  decided_by uuid references public.profiles(id),
  decision text check (decision in ('linked','rejected')),
  decided_at timestamptz
);
create index campaign_order_recovery_reviews_quote_idx on public.campaign_order_recovery_reviews(quote_id, expires_at);
alter table public.campaign_order_creations enable row level security;
alter table public.campaign_order_recovery_reviews enable row level security;
revoke all on public.campaign_order_creations, public.campaign_order_recovery_reviews from public, anon, authenticated, service_role;
grant select on public.campaign_order_creations, public.campaign_order_recovery_reviews to service_role;

create function public.start_campaign_order(p_quote uuid, p_owner uuid, p_payee text)
returns text language plpgsql security definer set search_path = '' as $$
declare existing text;
begin
  perform 1 from public.campaign_purchase_quotes where id = p_quote and owner_id = p_owner
    and expires_at > clock_timestamp() for update;
  if not found or not public.campaign_offer_authorized(p_quote) then return 'closed'; end if;
  select o.paypal_order_id into existing from public.payment_orders o
    join public.purchase_approvals a on a.payment_order_id=o.id and a.campaign_quote_id=p_quote
    where o.id = p_quote and o.user_id = p_owner;
  if found then return existing; end if;
  if exists (select 1 from public.campaign_quote_acceptances where quote_id = p_quote) then return 'review'; end if;
  if coalesce(length(p_payee),0) not between 3 and 254 or not public.accept_campaign_quote(p_quote,p_owner) then return 'closed'; end if;
  insert into public.campaign_order_creations(quote_id,payee_email) values(p_quote,lower(p_payee));
  insert into public.payment_events(source,event_type,status,summary)
    values('system','campaign_order.creation_started','STARTED',jsonb_build_object('quoteId',p_quote));
  return 'started';
end;
$$;

create function public.mark_campaign_order_uncertain(p_quote uuid)
returns void language sql security definer set search_path = '' as $$
  update public.campaign_order_creations set failed_at=clock_timestamp()
    where quote_id=p_quote and failed_at is null and paypal_order_id is null;
$$;

create function public.link_campaign_order(p_quote uuid, p_paypal text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  intent public.campaign_order_creations%rowtype;
  q public.campaign_purchase_quotes%rowtype;
  amount bigint;
begin
  if p_paypal is null or p_paypal !~ '^[A-Z0-9]{10,30}$' then return false; end if;
  select * into intent from public.campaign_order_creations where quote_id=p_quote for update;
  if not found then return false; end if;
  if intent.paypal_order_id is not null then return intent.paypal_order_id=p_paypal; end if;
  select * into q from public.campaign_purchase_quotes where id=p_quote;
  amount := (q.current_terms->>'amountCents')::bigint;
  insert into public.payment_orders(id,kind,campaign_id,user_id,paypal_order_id,amount_cents,currency,payee_email,status)
    values(p_quote,'purchase',q.campaign_id,q.owner_id,p_paypal,amount,'USD',intent.payee_email,'CREATED')
    on conflict do nothing;
  if not found then return false; end if;
  insert into public.purchase_approvals(payment_order_id,campaign_quote_id,campaign_id,user_id,product_snapshot_id,amount_cents,approved_text)
    values(p_quote,p_quote,q.campaign_id,q.owner_id,q.original_snapshot_id,amount,
      'I approve a separate PayPal Sandbox checkout for this item. No real product will be purchased.');
  update public.campaign_order_creations set paypal_order_id=p_paypal where quote_id=p_quote;
  insert into public.payment_events(payment_order_id,paypal_order_id,source,event_type,status)
    values(p_quote,p_paypal,'system','campaign_order.linked','LINKED');
  return true;
end;
$$;

create function public.review_campaign_order_link(p_quote uuid,p_staff uuid,p_paypal text,p_review uuid,p_decision text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  intent public.campaign_order_creations%rowtype;
  review public.campaign_order_recovery_reviews%rowtype;
  actor uuid;
begin
  select auth_user_id into actor from public.profiles where id=p_staff and role in ('admin','moderator');
  if actor is null or p_decision is null or p_decision not in ('request','approve','reject')
    or exists(select 1 from public.campaign_purchase_quotes where id=p_quote and owner_id=p_staff) then return false; end if;
  select * into intent from public.campaign_order_creations where quote_id=p_quote for update;
  if not found or intent.paypal_order_id is not null
    or (intent.failed_at is null and intent.started_at > clock_timestamp() - interval '1 minute') then return false; end if;
  if p_decision = 'request' then
    if p_paypal is null or p_paypal !~ '^[A-Z0-9]{10,30}$' or exists (
      select 1 from public.campaign_order_recovery_reviews
        where quote_id=p_quote and decision is null and expires_at > clock_timestamp()
    ) then return false; end if;
    insert into public.campaign_order_recovery_reviews(quote_id,paypal_order_id,requested_by,requester_auth_id)
      values(p_quote,p_paypal,p_staff,actor) returning * into review;
  else
    select * into review from public.campaign_order_recovery_reviews where id=p_review and quote_id=p_quote for update;
    if not found or review.requested_by=p_staff or review.requester_auth_id=actor
      or review.decision is not null or review.expires_at <= clock_timestamp() then return false; end if;
    if p_decision='approve' and (p_paypal is distinct from review.paypal_order_id
      or not exists (select 1 from public.profiles where id=review.requested_by and auth_user_id=review.requester_auth_id and role in ('admin','moderator'))
      or not public.link_campaign_order(p_quote,review.paypal_order_id)) then return false; end if;
    update public.campaign_order_recovery_reviews set decided_by=p_staff, decided_at=clock_timestamp(),
      decision=case when p_decision='approve' then 'linked' else 'rejected' end where id=review.id;
  end if;
  insert into public.payment_events(source,event_type,status,summary)
    values('system','campaign_order.recovery_' || p_decision,upper(p_decision),
      jsonb_build_object('quoteId',p_quote,'reviewId',review.id,'staffId',p_staff));
  return true;
end;
$$;

revoke all on function public.start_campaign_order(uuid,uuid,text), public.mark_campaign_order_uncertain(uuid),
  public.link_campaign_order(uuid,text), public.review_campaign_order_link(uuid,uuid,text,uuid,text) from public, anon, authenticated;
grant execute on function public.start_campaign_order(uuid,uuid,text), public.mark_campaign_order_uncertain(uuid),
  public.link_campaign_order(uuid,text), public.review_campaign_order_link(uuid,uuid,text,uuid,text) to service_role;
