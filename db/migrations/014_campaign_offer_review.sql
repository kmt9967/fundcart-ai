alter table public.campaign_purchase_quotes
  add column review_kind text not null default 'standard' check (review_kind in ('standard','legacy','replacement'));

create table public.campaign_offer_decisions (
  id uuid primary key default gen_random_uuid(),
  quote_id uuid not null references public.campaign_purchase_quotes(id),
  staff_id uuid not null references public.profiles(id),
  staff_auth_id uuid not null,
  decision text not null check (decision in ('recommend','approve','reject','revoke')),
  decided_at timestamptz not null default clock_timestamp(),
  unique (quote_id, decision)
);
alter table public.campaign_offer_decisions enable row level security;
revoke all on public.campaign_offer_decisions from public, anon, authenticated, service_role;
grant select on public.campaign_offer_decisions to service_role;

create function public.decide_campaign_offer(p_quote uuid, p_staff uuid, p_decision text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  q public.campaign_purchase_quotes%rowtype;
  recommender public.campaign_offer_decisions%rowtype;
  staff_auth uuid;
begin
  if p_decision is null or p_decision not in ('recommend','approve','reject','revoke') then return false; end if;
  select auth_user_id into staff_auth from public.profiles where id = p_staff and role in ('admin','moderator');
  if staff_auth is null then return false; end if;
  select * into q from public.campaign_purchase_quotes where id = p_quote for update;
  if not found or q.review_kind <> 'replacement' or q.owner_id = p_staff or q.expires_at <= clock_timestamp() then return false; end if;
  if not exists (select 1 from public.campaigns c where c.id = q.campaign_id and c.owner_id = q.owner_id
    and c.product_snapshot_id = q.original_snapshot_id and c.status = 'goal_reached'
    and c.moderation_status in ('approved','auto_approved')) then return false; end if;
  if exists (select 1 from public.campaign_offer_decisions where quote_id = p_quote and decision in ('reject','revoke')) then return false; end if;
  select * into recommender from public.campaign_offer_decisions where quote_id = p_quote and decision = 'recommend';
  if p_decision = 'approve' and (recommender.id is null or recommender.staff_id = p_staff or recommender.staff_auth_id = staff_auth
    or not exists (select 1 from public.profiles where id = recommender.staff_id and auth_user_id = recommender.staff_auth_id and role in ('admin','moderator')))
    then return false; end if;
  if p_decision = 'reject' and exists (select 1 from public.campaign_offer_decisions where quote_id=p_quote and decision='approve')
    then return false; end if;
  if p_decision = 'revoke' and (not exists (select 1 from public.campaign_offer_decisions where quote_id=p_quote and decision='approve')
    or exists (select 1 from public.payment_capture_attempts where payment_order_id=p_quote)) then return false; end if;
  insert into public.campaign_offer_decisions(quote_id,staff_id,staff_auth_id,decision)
    values(p_quote,p_staff,staff_auth,p_decision) on conflict do nothing;
  return found;
end;
$$;

create function public.campaign_offer_authorized(p_quote uuid)
returns boolean language sql security definer set search_path = '' as $$
  select coalesce((
    select q.review_kind <> 'replacement' or (
      (select count(*) from public.campaign_offer_decisions d
        join public.profiles p on p.id=d.staff_id and p.auth_user_id=d.staff_auth_id and p.role in ('admin','moderator')
        where d.quote_id=q.id and d.decision in ('recommend','approve')) = 2
      and not exists (select 1 from public.campaign_offer_decisions d where d.quote_id = q.id and d.decision in ('reject','revoke'))
    ) from public.campaign_purchase_quotes q where q.id = p_quote
  ),false);
$$;

alter function public.accept_campaign_quote(uuid,uuid) rename to accept_campaign_quote_base;
revoke all on function public.accept_campaign_quote_base(uuid,uuid) from service_role;
create function public.accept_campaign_quote(p_quote uuid, p_owner uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.campaign_purchase_quotes where id = p_quote and owner_id = p_owner for update;
  if not found or not public.campaign_offer_authorized(p_quote) then return false; end if;
  return public.accept_campaign_quote_base(p_quote,p_owner);
end;
$$;

alter function public.claim_payment_capture(uuid) rename to claim_payment_capture_base;
revoke all on function public.claim_payment_capture_base(uuid) from service_role;
create function public.claim_payment_capture(p_order uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare linked_quote uuid;
begin
  select q.id into linked_quote from public.campaign_purchase_quotes q
    join public.purchase_approvals a on a.campaign_quote_id=q.id
    where a.payment_order_id=p_order for update of q;
  if found and not public.campaign_offer_authorized(linked_quote) then return 'closed'; end if;
  return public.claim_payment_capture_base(p_order);
end;
$$;

revoke all on function public.decide_campaign_offer(uuid,uuid,text), public.campaign_offer_authorized(uuid),
  public.accept_campaign_quote(uuid,uuid), public.claim_payment_capture(uuid) from public, anon, authenticated;
grant execute on function public.decide_campaign_offer(uuid,uuid,text), public.campaign_offer_authorized(uuid),
  public.accept_campaign_quote(uuid,uuid), public.claim_payment_capture(uuid) to service_role;
