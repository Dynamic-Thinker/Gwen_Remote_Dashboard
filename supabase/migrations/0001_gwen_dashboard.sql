-- Gwen Remote Dashboard: single-owner data model.
-- Run this in the Supabase SQL Editor before deploying the Edge Functions.

create table if not exists public.device_status (
  device_id text primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  online boolean,
  wifi_connected boolean,
  mqtt_connected boolean,
  ip text,
  eeprom_valid boolean,
  relays jsonb not null default '{}'::jsonb,
  raw_payload jsonb,
  last_seen_at timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists public.device_events (
  id bigint generated always as identity primary key,
  device_id text not null,
  owner_id uuid not null references auth.users(id) on delete cascade,
  topic text not null,
  payload jsonb,
  client_id text,
  qos smallint,
  broker_timestamp timestamptz,
  received_at timestamptz not null default now()
);

create index if not exists device_events_owner_device_time_idx
  on public.device_events(owner_id, device_id, received_at desc);

create table if not exists public.command_history (
  command_id text primary key,
  device_id text not null,
  owner_id uuid not null references auth.users(id) on delete cascade,
  relay smallint not null check (relay between 1 and 4),
  target_state boolean not null,
  status text not null default 'publishing'
    check (status in ('publishing', 'published', 'acknowledged', 'failed')),
  command_payload jsonb not null,
  broker_message_id text,
  ack_payload jsonb,
  error_message text,
  created_at timestamptz not null default now(),
  ack_at timestamptz
);

create index if not exists command_history_owner_created_idx
  on public.command_history(owner_id, created_at desc);

alter table public.device_status enable row level security;
alter table public.device_events enable row level security;
alter table public.command_history enable row level security;

-- Only the authenticated owner can read. All writes are performed by trusted Edge Functions.
drop policy if exists "Owner reads device status" on public.device_status;
create policy "Owner reads device status" on public.device_status
  for select to authenticated using (owner_id = (select auth.uid()));

drop policy if exists "Owner reads device events" on public.device_events;
create policy "Owner reads device events" on public.device_events
  for select to authenticated using (owner_id = (select auth.uid()));

drop policy if exists "Owner reads command history" on public.command_history;
create policy "Owner reads command history" on public.command_history
  for select to authenticated using (owner_id = (select auth.uid()));

-- No browser INSERT/UPDATE/DELETE policies are intentionally created.

grant select on public.device_status, public.device_events, public.command_history to authenticated;

-- Run once. If a table is already in supabase_realtime, omit its corresponding ADD TABLE line.
alter publication supabase_realtime add table public.device_status;
alter publication supabase_realtime add table public.device_events;
alter publication supabase_realtime add table public.command_history;
