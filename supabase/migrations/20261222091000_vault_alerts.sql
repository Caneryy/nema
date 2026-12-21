create table public.vault_alert_challenges (
  id uuid primary key default gen_random_uuid(),
  vault text not null,
  address text not null,
  email text not null,
  expires_at timestamptz not null default now() + interval '5 minutes',
  confirmation_hash text unique
);

create table public.vault_alert_subscriptions (
  id uuid primary key default gen_random_uuid(),
  vault text not null,
  address text not null,
  email text not null,
  unsubscribe_token uuid not null unique default gen_random_uuid(),
  unique (vault, address)
);

create table public.vault_alert_state (
  vault text primary key,
  state jsonb not null,
  revision bigint not null default 0
);

create table public.vault_alert_deliveries (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references public.vault_alert_subscriptions(id) on delete cascade,
  message text not null,
  created_at timestamptz not null default now(),
  next_attempt timestamptz not null default now(),
  sent_at timestamptz
);

create index vault_alert_pending_delivery on public.vault_alert_deliveries (created_at) where sent_at is null;
create index vault_alert_challenge_expiry on public.vault_alert_challenges (expires_at);

alter table public.vault_alert_challenges enable row level security;
alter table public.vault_alert_subscriptions enable row level security;
alter table public.vault_alert_state enable row level security;
alter table public.vault_alert_deliveries enable row level security;

revoke all on public.vault_alert_challenges, public.vault_alert_subscriptions,
  public.vault_alert_state, public.vault_alert_deliveries from public, anon, authenticated;
grant select, insert, update, delete on public.vault_alert_challenges,
  public.vault_alert_subscriptions, public.vault_alert_state, public.vault_alert_deliveries to service_role;

-- A consumed email token changes the subscription in the same transaction.
create function public.confirm_vault_alert(p_vault text, p_hash text) returns boolean
language plpgsql security invoker set search_path = '' as $$
declare
  challenge public.vault_alert_challenges;
begin
  delete from public.vault_alert_challenges
    where vault = p_vault and confirmation_hash = p_hash and expires_at > now()
    returning * into challenge;
  if not found then
    return false;
  end if;
  delete from public.vault_alert_challenges where vault = p_vault and address = challenge.address;
  delete from public.vault_alert_subscriptions
    where vault = p_vault and address = challenge.address;
  insert into public.vault_alert_subscriptions (vault, address, email)
    values (p_vault, challenge.address, challenge.email);
  return true;
end;
$$;

-- Atomically advance the observed state and enqueue alerts from this transition.
create function public.record_vault_alert_state(
  p_vault text, p_revision bigint, p_state jsonb, p_message text
) returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  if p_revision is null then
    insert into public.vault_alert_state (vault, state) values (p_vault, p_state)
      on conflict do nothing;
    return found;
  end if;
  update public.vault_alert_state set state = p_state, revision = revision + 1
    where vault = p_vault and revision = p_revision;
  if not found then
    return false;
  end if;
  if p_message <> '' then
    insert into public.vault_alert_deliveries (subscription_id, message)
      select id, p_message from public.vault_alert_subscriptions where vault = p_vault;
  end if;
  return true;
end;
$$;

revoke execute on function public.confirm_vault_alert(text, text),
  public.record_vault_alert_state(text, bigint, jsonb, text) from public, anon, authenticated;
grant execute on function public.confirm_vault_alert(text, text),
  public.record_vault_alert_state(text, bigint, jsonb, text) to service_role;
