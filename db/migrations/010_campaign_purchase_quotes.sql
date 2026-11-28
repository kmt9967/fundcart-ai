create table public.campaign_purchase_quotes (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns(id),
  owner_id uuid not null references public.profiles(id),
  original_snapshot_id uuid not null references public.product_snapshots(id),
  original_terms jsonb not null,
  current_terms jsonb not null,
  expires_at timestamptz not null default (now() + interval '10 minutes')
);
create table public.campaign_quote_acceptances (
  quote_id uuid primary key references public.campaign_purchase_quotes(id),
  campaign_id uuid not null unique references public.campaigns(id),
  accepted_at timestamptz not null default now()
);
alter table public.purchase_approvals add column campaign_quote_id uuid unique references public.campaign_quote_acceptances(quote_id);
alter table public.campaign_purchase_quotes enable row level security;
alter table public.campaign_quote_acceptances enable row level security;
revoke all on public.campaign_purchase_quotes, public.campaign_quote_acceptances from public, anon, authenticated, service_role;
grant select, insert on public.campaign_purchase_quotes to service_role;
grant select on public.campaign_quote_acceptances to service_role;

create function public.accept_campaign_quote(p_quote uuid, p_owner uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare q public.campaign_purchase_quotes%rowtype;
begin
  select * into q from public.campaign_purchase_quotes where id = p_quote and owner_id = p_owner;
  if not found or q.expires_at <= clock_timestamp() then return false; end if;
  perform 1 from public.campaigns c where c.id = q.campaign_id and c.owner_id = q.owner_id and c.status = 'goal_reached'
    and c.moderation_status in ('approved','auto_approved') and c.product_snapshot_id = q.original_snapshot_id
    and (select raised_cents from public.campaign_totals where campaign_id = c.id) >= c.target_cents for update;
  if not found then return false; end if;
  insert into public.campaign_quote_acceptances(quote_id,campaign_id) values(q.id,q.campaign_id) on conflict do nothing;
  return exists (select 1 from public.campaign_quote_acceptances a where a.quote_id = q.id);
end;
$$;
revoke all on function public.accept_campaign_quote(uuid,uuid) from public, anon, authenticated;
grant execute on function public.accept_campaign_quote(uuid,uuid) to service_role;
