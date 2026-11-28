create table public.financial_alerts (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('aged_holds','unresolved_payments','reconciliation_failure','capture_discrepancy','webhook_failures','staff_financial_activity')),
  severity text not null check (severity in ('warning','critical')),
  bucket timestamptz not null,
  occurrence_count integer not null check (occurrence_count > 0),
  created_at timestamptz not null default clock_timestamp(),
  attempt_count integer not null default 0,
  last_attempt_at timestamptz,
  delivered_at timestamptz,
  acknowledged_at timestamptz,
  acknowledged_by uuid references public.profiles(id),
  unique(kind,bucket)
);
alter table public.financial_alerts enable row level security;
revoke all on public.financial_alerts from public, anon, authenticated, service_role;
grant select on public.financial_alerts to service_role;

create function public.queue_financial_alert(p_kind text, p_severity text, p_count integer)
returns void language sql security definer set search_path = '' as $$
  insert into public.financial_alerts(kind,severity,bucket,occurrence_count)
  values (p_kind,p_severity,to_timestamp(floor(extract(epoch from now()) / 21600) * 21600),p_count)
  on conflict(kind,bucket) do nothing;
$$;

create function public.claim_financial_alerts()
returns table (id uuid, kind text, severity text, occurrence_count integer)
language sql security definer set search_path = '' as $$
  with due as (
    select a.id from public.financial_alerts a
    where a.delivered_at is null and a.attempt_count < 6
      and (a.last_attempt_at is null or a.last_attempt_at < clock_timestamp() - interval '15 minutes')
    order by a.created_at, a.id limit 10 for update skip locked
  )
  update public.financial_alerts a
    set last_attempt_at = clock_timestamp(), attempt_count = a.attempt_count + 1
    from due where a.id = due.id
    returning a.id, a.kind, a.severity, a.occurrence_count;
$$;

create function public.finish_financial_alert(p_alert uuid)
returns void language sql security definer set search_path = '' as $$
  update public.financial_alerts set delivered_at = clock_timestamp()
  where id = p_alert and attempt_count > 0 and delivered_at is null;
$$;

create function public.acknowledge_financial_alert(p_alert uuid, p_reviewer uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles where id = p_reviewer and auth_user_id is not null and role in ('admin','moderator')) then
    return false;
  end if;
  update public.financial_alerts set acknowledged_at = clock_timestamp(), acknowledged_by = p_reviewer
    where id = p_alert and acknowledged_at is null;
  return found;
end;
$$;

revoke all on function public.queue_financial_alert(text,text,integer), public.claim_financial_alerts(),
  public.finish_financial_alert(uuid), public.acknowledge_financial_alert(uuid,uuid) from public, anon, authenticated;
grant execute on function public.queue_financial_alert(text,text,integer), public.claim_financial_alerts(),
  public.finish_financial_alert(uuid), public.acknowledge_financial_alert(uuid,uuid) to service_role;
