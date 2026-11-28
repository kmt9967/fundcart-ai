create table public.shopping_preferences (
  owner_id uuid primary key references public.profiles(id) on delete cascade,
  enabled boolean not null default false,
  currency text not null check (currency in ('USD','PKR','EUR','GBP','CAD','AUD')),
  budget_amount numeric(12,2) check (budget_amount > 0 and budget_amount <= 10000000),
  brands text[] not null default '{}' check (cardinality(brands) <= 6),
  categories text[] not null default '{}' check (cardinality(categories) <= 6)
);
alter table public.shopping_preferences enable row level security;
revoke all on public.shopping_preferences from public, anon, authenticated;
grant select, insert, update, delete on public.shopping_preferences to service_role;
