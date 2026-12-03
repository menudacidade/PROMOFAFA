-- ============================================================
-- PromoAppIvaí — Migração 04: motoboys (aprovação e disponibilidade real),
-- administração e eventos com moderação. Não destrutiva.
-- ============================================================

-- ── Admin ───────────────────────────────────────────────────
create or replace function public.pc_is_admin(p_user uuid default auth.uid())
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from public.users where id = p_user), false)
$$;
revoke execute on function public.pc_is_admin(uuid) from public, anon;
grant execute on function public.pc_is_admin(uuid) to authenticated;

-- ── Motoboys ────────────────────────────────────────────────
-- Estados: cadastro_incompleto | aguardando_aprovacao | aprovado | suspenso
-- Disponibilidade (derivada): disponível = aprovado + motoboy_available + sinal
-- recente (motoboy_updated_at < 12h) + sem entrega em andamento; ocupado = com
-- entrega em andamento; indisponível = aprovado sem disponibilidade.
alter table public.users add column if not exists motoboy_status text
  check (motoboy_status in ('cadastro_incompleto','aguardando_aprovacao','aprovado','suspenso'));
alter table public.users add column if not exists motoboy_status_reason text;

select set_config('pc.internal','1', true);
-- motoboys já existentes (contas de teste do proprietário) ficam aprovados para
-- manter o funcionamento atual
update public.users set motoboy_status = 'aprovado' where is_motoboy and motoboy_status is null;
select set_config('pc.internal','0', true);

create or replace function public.pc_motoboy_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_role text := coalesce(auth.role(), '');
begin
  if current_setting('pc.internal', true) = '1' or v_role not in ('anon','authenticated') then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    -- status de aprovação só muda por admin (RPC admin_set_motoboy_status)
    new.motoboy_status := old.motoboy_status;
    new.motoboy_status_reason := old.motoboy_status_reason;
    if new.is_motoboy and not coalesce(old.is_motoboy, false) then
      new.motoboy_status := case
        when coalesce(new.motoboy_vehicle,'') = '' or coalesce(new.phone,'') = '' then 'cadastro_incompleto'
        else 'aguardando_aprovacao' end;
    elsif new.is_motoboy and old.motoboy_status = 'cadastro_incompleto'
          and coalesce(new.motoboy_vehicle,'') <> '' and coalesce(new.phone,'') <> '' then
      new.motoboy_status := 'aguardando_aprovacao';
    elsif not new.is_motoboy and coalesce(old.is_motoboy, false) then
      -- saiu do programa: mantém 'suspenso' se estava suspenso
      new.motoboy_status := case when old.motoboy_status = 'suspenso' then 'suspenso' else null end;
    end if;
    -- só aprovado pode ficar disponível
    if new.motoboy_available and (not new.is_motoboy or coalesce(new.motoboy_status,'') <> 'aprovado') then
      new.motoboy_available := false;
    end if;
    if new.motoboy_available is distinct from old.motoboy_available
       or new.motoboy_lat is distinct from old.motoboy_lat then
      new.motoboy_updated_at := now();
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_motoboy_guard on public.users;
-- (independe da ordem em relação a trg_protect_users: campos diferentes)
create trigger trg_motoboy_guard before update on public.users
  for each row execute function public.pc_motoboy_guard();

create or replace function public.pc_available_motoboys_count()
returns integer language sql stable security definer set search_path = public as $$
  select count(*)::int from public.users u
   where u.is_motoboy and u.motoboy_status = 'aprovado' and u.motoboy_available
     and u.motoboy_updated_at > now() - interval '12 hours'
     and not exists (select 1 from public.deliveries d where d.motoboy_id = u.id
                     and d.status in ('waiting_motoboy','picked_up','in_delivery'))
$$;
revoke execute on function public.pc_available_motoboys_count() from public, anon, authenticated;

-- Público: só diz se há entrega disponível (sem expor quem/onde)
create or replace function public.delivery_availability()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('available', public.pc_available_motoboys_count() > 0,
                            'checked_at', now())
$$;
grant execute on function public.delivery_availability() to anon, authenticated;

-- Status do motoboy logado
create or replace function public.get_my_motoboy_status()
returns jsonb language sql stable security definer set search_path = public as $$
  select case when u.id is null then null else jsonb_build_object(
    'is_motoboy', u.is_motoboy,
    'status', u.motoboy_status,
    'reason', u.motoboy_status_reason,
    'available', u.motoboy_available and u.motoboy_updated_at > now() - interval '12 hours',
    'busy', exists (select 1 from public.deliveries d where d.motoboy_id = u.id
                    and d.status in ('waiting_motoboy','picked_up','in_delivery')),
    'state', case
       when not u.is_motoboy then null
       when u.motoboy_status = 'suspenso' then 'suspensa'
       when u.motoboy_status = 'cadastro_incompleto' then 'cadastro_incompleto'
       when u.motoboy_status = 'aguardando_aprovacao' or u.motoboy_status is null then 'aguardando_aprovacao'
       when exists (select 1 from public.deliveries d where d.motoboy_id = u.id
                    and d.status in ('waiting_motoboy','picked_up','in_delivery')) then 'ocupado'
       when u.motoboy_available and u.motoboy_updated_at > now() - interval '12 hours' then 'disponivel'
       else 'indisponivel' end) end
  from public.users u where u.id = auth.uid()
$$;
revoke execute on function public.get_my_motoboy_status() from public, anon;
grant execute on function public.get_my_motoboy_status() to authenticated;

-- Pedido com entrega só se houver motoboy disponível
create or replace function public.pc_delivery_requires_courier()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if public.pc_available_motoboys_count() = 0 then
    raise exception 'SEM_MOTOBOY: Entrega pelo PromoAppIvaí ainda não disponível no momento.' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists trg_delivery_requires_courier on public.deliveries;
create trigger trg_delivery_requires_courier before insert on public.deliveries
  for each row execute function public.pc_delivery_requires_courier();

-- Aceite de entrega só por motoboy aprovado e livre
drop policy if exists deliveries_update_accept_motoboy on public.deliveries;
create policy deliveries_update_accept_motoboy on public.deliveries for update to authenticated
  using (status = 'accepted_merchant' and motoboy_id is null
         and exists (select 1 from public.users u where u.id = auth.uid() and u.is_motoboy and u.motoboy_status = 'aprovado'))
  with check (auth.uid() = motoboy_id);
drop policy if exists deliveries_select_own on public.deliveries;
create policy deliveries_select_own on public.deliveries for select to authenticated
  using (auth.uid() in (client_id, merchant_id, motoboy_id)
         or (status = 'accepted_merchant' and motoboy_id is null
             and exists (select 1 from public.users u where u.id = auth.uid() and u.is_motoboy and u.motoboy_status = 'aprovado')));

-- Admin altera status de motoboy
create or replace function public.admin_set_motoboy_status(p_user uuid, p_status text, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.pc_is_admin() then raise exception 'Apenas administradores' using errcode='42501'; end if;
  if p_status not in ('cadastro_incompleto','aguardando_aprovacao','aprovado','suspenso') then
    raise exception 'Status inválido' using errcode='22023';
  end if;
  perform set_config('pc.internal','1', true);
  update public.users set motoboy_status = p_status, motoboy_status_reason = left(p_reason, 300),
         motoboy_available = case when p_status = 'aprovado' then motoboy_available else false end
   where id = p_user and is_motoboy;
  perform set_config('pc.internal','0', true);
  insert into public.notifications(user_id, title, message, action_url, action_label)
  values (p_user,
          case p_status when 'aprovado' then '✅ Cadastro de motoboy aprovado'
                        when 'suspenso' then 'Cadastro de motoboy suspenso'
                        else 'Cadastro de motoboy atualizado' end,
          case p_status when 'aprovado' then 'Você já pode ficar disponível para entregas no seu perfil.'
                        else coalesce(nullif(p_reason,''), 'Confira seu perfil para mais detalhes.') end,
          'promocity://profile', 'Ver perfil');
end $$;
revoke execute on function public.admin_set_motoboy_status(uuid,text,text) from public, anon;
grant execute on function public.admin_set_motoboy_status(uuid,text,text) to authenticated;

-- Visibilidade de perfis: motoboy só aparece publicamente se aprovado; admin vê todos
create or replace function public.pc_can_see_user(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select
    p_id = auth.uid()
    or exists (select 1 from public.users u where u.id = p_id
               and (u.user_type = 'merchant' or (u.is_motoboy and u.motoboy_status = 'aprovado')))
    or (auth.uid() is not null and (
         exists (select 1 from public.deliveries d
                  where (d.client_id = auth.uid() or d.merchant_id = auth.uid() or d.motoboy_id = auth.uid())
                    and p_id in (d.client_id, d.merchant_id, d.motoboy_id))
      or exists (select 1 from public.comments c where c.user_id = p_id)
      or public.pc_is_admin()
    ))
$$;

-- ── Eventos ─────────────────────────────────────────────────
create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.users(id) on delete cascade,
  name text not null check (char_length(name) between 3 and 120),
  image_url text,
  description text not null check (char_length(description) between 10 and 2000),
  event_date date not null,
  event_time time,
  place text not null check (char_length(place) between 3 and 200),
  extra_info text check (extra_info is null or char_length(extra_info) <= 1000),
  contact_whatsapp text check (contact_whatsapp is null or contact_whatsapp ~ '^[0-9]{10,13}$'),
  city text default 'Ivaí',
  status text not null default 'pending' check (status in ('pending','approved','rejected','removed')),
  moderation_reason text,
  moderated_by uuid,
  moderated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists events_status_date_idx on public.events(status, event_date);
create index if not exists events_author_idx on public.events(author_id);
alter table public.events enable row level security;

-- Política de expiração: o evento some da listagem pública após o fim do dia do
-- evento (horário de Brasília). O registro é mantido (histórico), não é apagado.
create or replace function public.pc_event_is_current(p_date date)
returns boolean language sql stable set search_path = public as $$
  select p_date >= (now() at time zone 'America/Sao_Paulo')::date
$$;

drop policy if exists events_select_public on public.events;
create policy events_select_public on public.events for select to anon, authenticated
  using ((status = 'approved' and public.pc_event_is_current(event_date))
         or author_id = auth.uid() or public.pc_is_admin());
drop policy if exists events_insert_own on public.events;
create policy events_insert_own on public.events for insert to authenticated
  with check (author_id = auth.uid());
drop policy if exists events_update_own_or_admin on public.events;
create policy events_update_own_or_admin on public.events for update to authenticated
  using (author_id = auth.uid() or public.pc_is_admin())
  with check (author_id = auth.uid() or public.pc_is_admin());
drop policy if exists events_delete_own_or_admin on public.events;
create policy events_delete_own_or_admin on public.events for delete to authenticated
  using (author_id = auth.uid() or public.pc_is_admin());

create or replace function public.pc_events_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_me uuid := auth.uid(); v_admin boolean;
begin
  if v_me is null then return new; end if;
  v_admin := public.pc_is_admin(v_me);
  new.updated_at := now();
  if tg_op = 'INSERT' then
    new.author_id := v_me;
    new.status := 'pending';
    new.moderation_reason := null; new.moderated_by := null; new.moderated_at := null;
    new.created_at := now();
    if new.event_date < (now() at time zone 'America/Sao_Paulo')::date then
      raise exception 'A data do evento já passou.' using errcode = '22023';
    end if;
    if new.event_date > (now() at time zone 'America/Sao_Paulo')::date + 365 then
      raise exception 'Data do evento muito distante (máx. 1 ano).' using errcode = '22023';
    end if;
    -- anti-spam
    if (select count(*) from public.events where author_id = v_me and status = 'pending') >= 3 then
      raise exception 'Você já tem 3 eventos aguardando aprovação. Aguarde a moderação.' using errcode = 'P0001';
    end if;
    if (select count(*) from public.events where author_id = v_me and created_at > now() - interval '24 hours') >= 5 then
      raise exception 'Limite de 5 eventos por dia atingido.' using errcode = 'P0001';
    end if;
    return new;
  end if;
  -- UPDATE
  new.author_id := old.author_id; new.created_at := old.created_at;
  if v_admin and new.status is distinct from old.status then
    new.moderated_by := v_me; new.moderated_at := now();
  elsif not v_admin then
    -- autor editando: volta para moderação; não pode aprovar a si mesmo
    new.moderation_reason := old.moderation_reason;
    new.moderated_by := old.moderated_by; new.moderated_at := old.moderated_at;
    if new.status = 'removed' and old.status <> 'removed' then
      null; -- autor pode retirar o próprio evento
    else
      new.status := 'pending';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_events_guard on public.events;
create trigger trg_events_guard before insert or update on public.events
  for each row execute function public.pc_events_guard();

create or replace function public.pc_events_notify()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into public.notifications(user_id, title, message, action_url, action_label)
    select u.id, '📅 Evento aguardando moderação', left('Novo evento: ' || new.name, 300), 'promocity://admin', 'Moderar'
      from public.users u where u.is_admin and u.id <> new.author_id;
  elsif new.status is distinct from old.status and new.status in ('approved','rejected','removed')
        and new.moderated_by is not null and new.moderated_by <> new.author_id then
    insert into public.notifications(user_id, title, message, action_url, action_label)
    values (new.author_id,
            case new.status when 'approved' then '✅ Seu evento foi aprovado'
                            when 'rejected' then 'Seu evento não foi aprovado'
                            else 'Seu evento foi removido' end,
            left(new.name || coalesce(' — ' || nullif(new.moderation_reason,''), ''), 300),
            'promocity://events', 'Ver eventos');
  end if;
  return new;
end $$;
drop trigger if exists trg_events_notify on public.events;
create trigger trg_events_notify after insert or update on public.events
  for each row execute function public.pc_events_notify();

-- Moderação
create or replace function public.admin_moderate_event(p_event uuid, p_status text, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.pc_is_admin() then raise exception 'Apenas administradores' using errcode='42501'; end if;
  if p_status not in ('approved','rejected','removed','pending') then
    raise exception 'Status inválido' using errcode='22023';
  end if;
  update public.events set status = p_status, moderation_reason = left(p_reason, 300) where id = p_event;
end $$;
revoke execute on function public.admin_moderate_event(uuid,text,text) from public, anon;
grant execute on function public.admin_moderate_event(uuid,text,text) to authenticated;

-- Lista para o painel admin
create or replace function public.admin_overview()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.pc_is_admin() then raise exception 'Apenas administradores' using errcode='42501'; end if;
  return jsonb_build_object(
    'pending_events', coalesce((select jsonb_agg(row_to_json(e) order by e.created_at)
        from (select ev.*, coalesce(nullif(u.business_name,''), u.name) as author_name
                from public.events ev left join public.users u on u.id = ev.author_id
               where ev.status = 'pending') e), '[]'::jsonb),
    'approved_events', coalesce((select jsonb_agg(row_to_json(e) order by e.event_date)
        from (select ev.*, coalesce(nullif(u.business_name,''), u.name) as author_name
                from public.events ev left join public.users u on u.id = ev.author_id
               where ev.status = 'approved' and public.pc_event_is_current(ev.event_date)) e), '[]'::jsonb),
    'motoboys', coalesce((select jsonb_agg(jsonb_build_object(
          'id', u.id, 'name', u.name, 'phone', u.phone, 'vehicle', u.motoboy_vehicle,
          'status', u.motoboy_status, 'available', u.motoboy_available, 'updated_at', u.motoboy_updated_at)
          order by u.motoboy_status, u.name)
        from public.users u where u.is_motoboy or u.motoboy_status = 'suspenso'), '[]'::jsonb),
    'available_motoboys', public.pc_available_motoboys_count()
  );
end $$;
revoke execute on function public.admin_overview() from public, anon;
grant execute on function public.admin_overview() to authenticated;
