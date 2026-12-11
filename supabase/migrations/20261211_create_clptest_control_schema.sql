create extension if not exists pgcrypto;

create table if not exists public.devices (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  online boolean not null default false,
  last_seen_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.plc_state (
  device_id uuid primary key references public.devices(id) on delete cascade,
  m0_0 boolean not null default false,
  m0_1 boolean not null default false,
  m0_2 boolean not null default false,
  m0_3 boolean not null default false,
  m0_4 boolean not null default false,
  plc_connected boolean not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists public.commands (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references public.devices(id) on delete cascade,
  command_type text not null check (command_type in ('SET_COLOR', 'RESET_ALL')),
  color text check (color is null or color in ('VERMELHO', 'LARANJA', 'AMARELO', 'VERDE', 'AZUL', 'BRANCO')),
  bit_index integer check (bit_index is null or bit_index between 0 and 4),
  status text not null default 'PENDING' check (status in ('PENDING', 'PROCESSING', 'EXECUTED', 'FAILED')),
  error_message text,
  created_at timestamptz not null default now(),
  processed_at timestamptz,
  constraint valid_color_command check (
    (command_type = 'RESET_ALL' and color = 'BRANCO' and bit_index is null)
    or
    (command_type = 'SET_COLOR' and color in ('VERMELHO', 'LARANJA', 'AMARELO', 'VERDE', 'AZUL') and bit_index between 0 and 4)
  )
);

create index if not exists commands_pending_idx on public.commands (device_id, status, created_at);

insert into public.devices (code, name)
values ('clptest', 'CLPTest - PLCSIM local')
on conflict (code) do nothing;

insert into public.plc_state (device_id)
select id from public.devices where code = 'clptest'
on conflict (device_id) do nothing;

alter table public.devices enable row level security;
alter table public.plc_state enable row level security;
alter table public.commands enable row level security;

drop policy if exists devices_public_read on public.devices;
create policy devices_public_read on public.devices for select to anon, authenticated using (code = 'clptest');

drop policy if exists plc_state_public_read on public.plc_state;
create policy plc_state_public_read on public.plc_state for select to anon, authenticated using (device_id in (select id from public.devices where code = 'clptest'));

drop policy if exists commands_public_insert on public.commands;
create policy commands_public_insert on public.commands for insert to anon, authenticated with check (device_id in (select id from public.devices where code = 'clptest'));

drop policy if exists commands_public_read on public.commands;
create policy commands_public_read on public.commands for select to anon, authenticated using (device_id in (select id from public.devices where code = 'clptest'));

alter table public.plc_state replica identity full;
alter publication supabase_realtime add table public.plc_state;

grant usage on schema public to service_role;
grant select, insert, update, delete on table public.devices to service_role;
grant select, insert, update, delete on table public.plc_state to service_role;
grant select, insert, update, delete on table public.commands to service_role;
grant usage, select on all sequences in schema public to service_role;

grant usage on schema public to anon, authenticated;
grant select on table public.devices to anon, authenticated;
grant select on table public.plc_state to anon, authenticated;
grant select, insert on table public.commands to anon, authenticated;
