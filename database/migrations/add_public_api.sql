-- API pública somente leitura (/api/public/v1) e webhook de saída para o BOR.
-- Tabelas novas ficam com RLS ligado e sem policy: só a service role (servidor) lê e grava.

create extension if not exists pgcrypto;

-- 1. Tokens de API (só o hash sha256 fica no banco)
create table if not exists public.api_tokens (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  token_hash text not null unique,
  token_prefix text not null,
  created_by uuid references public.users(id),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  last_used_at timestamptz
);

create table if not exists public.api_request_log (
  id bigserial primary key,
  token_id uuid references public.api_tokens(id) on delete set null,
  method text not null,
  path text not null,
  query text,
  status int not null,
  duration_ms int not null,
  created_at timestamptz not null default now()
);
create index if not exists api_request_log_token_time on public.api_request_log (token_id, created_at desc);
create index if not exists api_request_log_time on public.api_request_log (created_at desc);

-- 2. Registros apagados de verdade (GET /deletions)
create table if not exists public.deleted_records (
  id bigserial primary key,
  resource text not null,
  resource_id uuid not null,
  deleted_at timestamptz not null default now()
);
create index if not exists deleted_records_time on public.deleted_records (deleted_at);

-- 3. Webhook
create table if not exists public.webhook_endpoints (
  id uuid primary key default gen_random_uuid(),
  url text not null check (url like 'https://%'),
  secret text not null,
  enabled boolean not null default true,
  events text[], -- null = todos
  created_by uuid references public.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.webhook_outbox (
  id bigserial primary key,
  event text not null,
  resource_type text not null,
  resource_id uuid not null,
  related jsonb not null default '{}'::jsonb,
  actor_id uuid,
  occurred_at timestamptz not null default now(),
  fanned_out_at timestamptz
);
create index if not exists webhook_outbox_pending on public.webhook_outbox (id) where fanned_out_at is null;

create table if not exists public.webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  endpoint_id uuid not null references public.webhook_endpoints(id) on delete cascade,
  outbox_id bigint references public.webhook_outbox(id) on delete set null,
  event text not null,
  body text not null,
  status text not null default 'pending' check (status in ('pending', 'delivered', 'failed')),
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  locked_until timestamptz,
  last_status_code int,
  created_at timestamptz not null default now(),
  delivered_at timestamptz
);
create index if not exists webhook_deliveries_due on public.webhook_deliveries (next_attempt_at) where status = 'pending';
create index if not exists webhook_deliveries_endpoint on public.webhook_deliveries (endpoint_id, created_at desc);

create table if not exists public.webhook_attempts (
  id bigserial primary key,
  delivery_id uuid not null references public.webhook_deliveries(id) on delete cascade,
  attempt int not null,
  status_code int,
  duration_ms int not null,
  error text,
  created_at timestamptz not null default now()
);
create index if not exists webhook_attempts_delivery on public.webhook_attempts (delivery_id, attempt);

alter table public.api_tokens enable row level security;
alter table public.api_request_log enable row level security;
alter table public.deleted_records enable row level security;
alter table public.webhook_endpoints enable row level security;
alter table public.webhook_outbox enable row level security;
alter table public.webhook_deliveries enable row level security;
alter table public.webhook_attempts enable row level security;

-- 4. Triggers: toda gravação, de qualquer origem, entra na fila de saída
create or replace function public.webhook_enqueue(p_event text, p_type text, p_id uuid, p_related jsonb, p_actor uuid)
returns void language sql as $$
  insert into public.webhook_outbox (event, resource_type, resource_id, related, actor_id)
  values (p_event, p_type, p_id, coalesce(p_related, '{}'::jsonb), p_actor);
$$;

create or replace function public.tg_webhook_simple()
returns trigger language plpgsql as $$
declare
  -- TG_ARGV[0] = tipo do recurso, TG_ARGV[1] = 'crud' (created/updated/deleted) ou nome fixo do evento
  v_type text := TG_ARGV[0];
  v_mode text := TG_ARGV[1];
  v_row record := case when TG_OP = 'DELETE' then OLD else NEW end;
  v_event text;
  v_related jsonb := '{}'::jsonb;
  v_res_id uuid := v_row.id;
begin
  if v_mode = 'crud' then
    v_event := v_type || case TG_OP when 'INSERT' then '.created' when 'UPDATE' then '.updated' else '.deleted' end;
  else
    v_event := v_mode;
  end if;

  if v_type = 'machine' then
    v_related := jsonb_build_object('machineId', v_row.id);
  elsif v_type = 'site' then
    v_related := jsonb_build_object('siteId', v_row.id);
  elsif TG_TABLE_NAME = 'refueling_templates' then
    v_related := jsonb_build_object('machineId', v_row.machine_id, 'siteId', v_row.site_id);
  elsif TG_TABLE_NAME = 'supplier_machine_type_rates' then
    v_res_id := v_row.supplier_id;
  end if;

  perform public.webhook_enqueue(v_event, v_type, v_res_id, v_related, null);

  if TG_OP = 'DELETE' and TG_TABLE_NAME <> 'supplier_machine_type_rates' then
    insert into public.deleted_records (resource, resource_id) values (v_type, OLD.id);
  end if;
  return null;
end $$;

create or replace function public.tg_webhook_allocation_event()
returns trigger language plpgsql as $$
declare
  v_row record := case when TG_OP = 'DELETE' then OLD else NEW end;
  v_event text;
  v_actor uuid;
begin
  if TG_OP = 'INSERT' then
    v_event := 'allocation_event.created';
    v_actor := NEW.created_by;
  elsif TG_OP = 'DELETE' then
    v_event := 'allocation_event.deleted';
  elsif NEW.status is distinct from OLD.status and NEW.status = 'approved' then
    v_event := 'allocation_event.approved';
    v_actor := NEW.approved_by;
  elsif NEW.status is distinct from OLD.status and NEW.status = 'rejected' then
    v_event := 'allocation_event.rejected';
    v_actor := NEW.approved_by;
  else
    v_event := 'allocation_event.updated';
  end if;

  perform public.webhook_enqueue(v_event, 'allocation_event', v_row.id,
    jsonb_build_object('machineId', v_row.machine_id, 'siteId', v_row.site_id), v_actor);

  if TG_OP = 'DELETE' then
    insert into public.deleted_records (resource, resource_id) values ('allocation_event', OLD.id);
  end if;

  if v_row.event_type = 'refueling' then
    perform public.webhook_enqueue('refueling.changed', 'allocation_event', v_row.id,
      jsonb_build_object('machineId', v_row.machine_id, 'siteId', v_row.site_id), v_actor);
  else
    -- Evento de alocação muda o estado calculado da máquina (e da extensão, se houver)
    if v_row.machine_id is not null then
      perform public.webhook_enqueue('machine.updated', 'machine', v_row.machine_id,
        jsonb_build_object('machineId', v_row.machine_id, 'siteId', v_row.site_id), v_actor);
    end if;
    if v_row.extension_id is not null and v_row.extension_id is distinct from v_row.machine_id then
      perform public.webhook_enqueue('machine.updated', 'machine', v_row.extension_id,
        jsonb_build_object('machineId', v_row.extension_id, 'siteId', v_row.site_id), v_actor);
    end if;
  end if;
  return null;
end $$;

drop trigger if exists webhook_sites on public.sites;
create trigger webhook_sites after insert or update or delete on public.sites
  for each row execute function public.tg_webhook_simple('site', 'crud');

drop trigger if exists webhook_machines on public.machines;
create trigger webhook_machines after insert or update or delete on public.machines
  for each row execute function public.tg_webhook_simple('machine', 'crud');

drop trigger if exists webhook_suppliers on public.suppliers;
create trigger webhook_suppliers after insert or update or delete on public.suppliers
  for each row execute function public.tg_webhook_simple('supplier', 'supplier.changed');

drop trigger if exists webhook_supplier_rates on public.supplier_machine_type_rates;
create trigger webhook_supplier_rates after insert or update or delete on public.supplier_machine_type_rates
  for each row execute function public.tg_webhook_simple('supplier', 'supplier.changed');

drop trigger if exists webhook_machine_types on public.machine_types;
create trigger webhook_machine_types after insert or update or delete on public.machine_types
  for each row execute function public.tg_webhook_simple('machine_type', 'machine_type.changed');

drop trigger if exists webhook_refueling_templates on public.refueling_templates;
create trigger webhook_refueling_templates after insert or update or delete on public.refueling_templates
  for each row execute function public.tg_webhook_simple('refueling_template', 'refueling.changed');

drop trigger if exists webhook_allocation_events on public.allocation_events;
create trigger webhook_allocation_events after insert or update or delete on public.allocation_events
  for each row execute function public.tg_webhook_allocation_event();

-- 5. Despacho: espalha a fila de saída em entregas (uma por endpoint inscrito) e reserva as que vencem agora.
-- O corpo é montado uma vez aqui e guardado: as novas tentativas mandam exatamente os mesmos bytes.
create or replace function public.webhook_claim(p_limit int default 20)
returns setof public.webhook_deliveries language plpgsql as $$
begin
  with o as (
    update public.webhook_outbox set fanned_out_at = now()
    where id in (
      select id from public.webhook_outbox where fanned_out_at is null
      order by id limit 500 for update skip locked
    )
    returning *
  ), actor as (
    select o.id as outbox_id,
      coalesce(o.actor_id, (
        -- quem gravou: o app registra audit_logs logo depois da gravação
        select a.usuario_id from public.audit_logs a
        where a.entidade_id = o.resource_id and a.usuario_id is not null
          and a.created_at between o.occurred_at - interval '1 minute' and o.occurred_at + interval '1 minute'
        order by a.created_at desc limit 1
      )) as user_id
    from o
  )
  insert into public.webhook_deliveries (endpoint_id, outbox_id, event, body)
  select e.id, o.id, o.event,
    jsonb_build_object(
      'event', o.event,
      'occurredAt', to_char(o.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'resource', jsonb_build_object('type', o.resource_type, 'id', o.resource_id),
      'related', o.related,
      'changedBy', (select jsonb_build_object('id', u.id, 'name', u.nome) from public.users u where u.id = actor.user_id)
    )::text
  from o
  join actor on actor.outbox_id = o.id
  join public.webhook_endpoints e on e.enabled and (e.events is null or o.event = any(e.events))
  order by o.id;

  -- a fila de saída só serve até virar entrega
  delete from public.webhook_outbox where fanned_out_at < now() - interval '7 days';

  return query
  update public.webhook_deliveries set locked_until = now() + interval '60 seconds'
  where id in (
    select id from public.webhook_deliveries
    where status = 'pending' and next_attempt_at <= now()
      and (locked_until is null or locked_until < now())
    order by next_attempt_at limit p_limit for update skip locked
  )
  returning *;
end $$;

-- Rate limit: requisições do token no último minuto
create or replace function public.api_token_recent_requests(p_token uuid)
returns table (n bigint, oldest timestamptz) language sql stable as $$
  select count(*), min(created_at) from public.api_request_log
  where token_id = p_token and created_at > now() - interval '60 seconds';
$$;
