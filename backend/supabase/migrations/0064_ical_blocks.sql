-- 0064 (era "0063_ical_blocks" nos patches da producao; renumerada, 0063 = envio a portaria). Idempotente.
-- HospedePay: bloqueio manual em um canal passa a fechar as mesmas datas nos outros canais.
-- Bloqueios NAO sao reservas: ficam em tabela propria (sem limpeza, sem e-mail, sem portaria).
create table if not exists public.ical_blocks (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null,
  source_id uuid not null,
  external_uid text not null,
  start_date date not null,
  end_date date not null,
  last_seen_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (source_id, external_uid)
);
create index if not exists ical_blocks_property_idx on public.ical_blocks (property_id, end_date);
alter table public.ical_blocks enable row level security;
revoke all on public.ical_blocks from anon, authenticated;
grant all on public.ical_blocks to service_role;

create or replace function public.ical_feed_rows(_token text, _exceto uuid default null)
returns table(property_id uuid, property_name text, reservation_id uuid, provider text,
              checkin_date date, checkout_date date, updated_at timestamptz)
language sql stable security definer set search_path to 'public'
as $function$
  select * from (
    select p.id, p.name, r.id, r.provider::text, r.checkin_date, r.checkout_date, r.updated_at
    from public.properties p
    join public.reservations r on r.property_id = p.id
    where p.ical_feed_token_hash is not null
      and p.ical_feed_token_hash = public.hash_token(_token)
      and p.archived_at is null
      and r.status = 'confirmed'
      and r.checkout_date >= (public.app_today() - interval '31 days')::date
      and (_exceto is null or r.source_id is distinct from _exceto)
    union all
    select p.id, p.name, b.id, s.provider::text, b.start_date, b.end_date, b.updated_at
    from public.properties p
    join public.ical_blocks b on b.property_id = p.id
    join public.property_ical_sources s on s.id = b.source_id and s.active
    where p.ical_feed_token_hash is not null
      and p.ical_feed_token_hash = public.hash_token(_token)
      and p.archived_at is null
      and b.end_date >= (public.app_today() - interval '31 days')::date
      and (_exceto is null or b.source_id is distinct from _exceto)
  ) t(property_id, property_name, reservation_id, provider, checkin_date, checkout_date, updated_at)
  order by checkin_date;
$function$;
