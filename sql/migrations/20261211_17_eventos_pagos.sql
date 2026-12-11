-- pc_17_eventos_pagos: eventos pagos por Pix; igreja/comunidade grátis com aprovação do admin
--  - evento comum: 7 dias R$ 4,90 | 15 dias R$ 7,90 | 30 dias R$ 12,90 (Pix → entra no ar sozinho)
--  - igreja/comunidade: grátis, fica "aguardando aprovação" até o admin aprovar
--  - sai do ar no fim do período pago ou depois da data do evento (o que vier primeiro)
--  - eventos que já estavam no ar continuam como estão (sem prazo, até a data do evento)

alter table public.events add column if not exists kind text not null default 'paid';
alter table public.events add column if not exists duration_days int;
alter table public.events add column if not exists plan_price numeric(10,2);
alter table public.events add column if not exists payment_status text;
alter table public.events add column if not exists expires_at timestamptz;

update public.events set payment_status = 'waived' where payment_status is null;

alter table public.events drop constraint if exists events_kind_check;
alter table public.events add constraint events_kind_check check (kind in ('paid', 'community'));
alter table public.events drop constraint if exists events_duration_days_check;
alter table public.events add constraint events_duration_days_check check (duration_days is null or duration_days in (7, 15, 30));
alter table public.events drop constraint if exists events_payment_status_check;
alter table public.events add constraint events_payment_status_check check (payment_status is null or payment_status in ('pending', 'paid', 'waived'));
alter table public.events drop constraint if exists events_status_check;
alter table public.events add constraint events_status_check
  check (status in ('pending', 'pending_payment', 'approved', 'rejected', 'removed'));

insert into public.app_config(key, value) values
  ('event_prices', '{"7": 4.90, "15": 7.90, "30": 12.90}'::jsonb),
  ('event_payment_enabled', 'true'::jsonb)
on conflict (key) do update set value = excluded.value, updated_at = now();

-- Visível: aprovado, dentro da data e dentro do período pago
create or replace function public.pc_event_visible(p_status text, p_date date, p_expires timestamptz)
returns boolean language sql stable set search_path to 'public' as $$
  select p_status = 'approved' and public.pc_event_is_current(p_date) and (p_expires is null or p_expires > now())
$$;

drop policy if exists events_select_public on public.events;
create policy events_select_public on public.events for select
  using (public.pc_event_visible(status, event_date, expires_at) or author_id = (select auth.uid()) or public.pc_am_admin());

-- ── Guarda ────────────────────────────────────────────────────────────────
create or replace function public.pc_events_guard()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_me uuid := auth.uid(); v_admin boolean; v_prices jsonb;
        v_paid boolean := coalesce((select value = 'true'::jsonb from public.app_config where key = 'event_payment_enabled'), false);
begin
  if v_me is null or current_setting('pc.internal', true) = '1' then return new; end if;
  v_admin := public.pc_is_admin(v_me);
  new.updated_at := now();
  if tg_op = 'INSERT' then
    new.author_id := v_me;
    new.moderation_reason := null; new.moderated_by := null; new.moderated_at := null;
    new.created_at := now();
    if new.event_date < (now() at time zone 'America/Sao_Paulo')::date then
      raise exception 'A data do evento já passou.' using errcode = '22023';
    end if;
    if new.event_date > (now() at time zone 'America/Sao_Paulo')::date + 365 then
      raise exception 'Data do evento muito distante (máx. 1 ano).' using errcode = '22023';
    end if;
    if (select count(*) from public.events where author_id = v_me and created_at > now() - interval '24 hours') >= 5 then
      raise exception 'Limite de 5 eventos por dia atingido.' using errcode = 'P0001';
    end if;
    if (select count(*) from public.events where author_id = v_me and status in ('approved', 'pending', 'pending_payment')
          and event_date >= (now() at time zone 'America/Sao_Paulo')::date) >= 10 then
      raise exception 'Você já tem 10 eventos abertos. Remova algum para divulgar outro.' using errcode = 'P0001';
    end if;
    new.kind := coalesce(new.kind, 'paid');
    new.expires_at := null;
    if v_admin or not v_paid then
      -- administrador (ou cobrança desligada): publica na hora, sem cobrança
      new.status := 'approved'; new.payment_status := 'waived'; new.plan_price := null; new.duration_days := null;
    elsif new.kind = 'community' then
      -- igreja/comunidade: grátis, aguarda aprovação do administrador
      new.status := 'pending'; new.payment_status := 'waived'; new.plan_price := null; new.duration_days := null;
    else
      select value into v_prices from public.app_config where key = 'event_prices';
      new.plan_price := nullif(v_prices ->> coalesce(new.duration_days, 0)::text, '')::numeric;
      if new.plan_price is null or new.plan_price <= 0 then
        raise exception 'Escolha por quanto tempo divulgar.' using errcode = '22023';
      end if;
      new.status := 'pending_payment'; new.payment_status := 'pending';
    end if;
    return new;
  end if;

  new.author_id := old.author_id; new.created_at := old.created_at;
  if v_admin then
    if new.status is distinct from old.status then
      new.moderated_by := v_me; new.moderated_at := now();
      -- admin liberou sem pagamento (ex.: igreja que escolheu a opção errada)
      if new.status = 'approved' and old.status = 'pending_payment' then new.payment_status := 'waived'; end if;
    end if;
  else
    new.moderation_reason := old.moderation_reason;
    new.moderated_by := old.moderated_by; new.moderated_at := old.moderated_at;
    new.kind := old.kind; new.duration_days := old.duration_days; new.plan_price := old.plan_price;
    new.payment_status := old.payment_status; new.expires_at := old.expires_at;
    if new.status = 'removed' then null; else new.status := old.status; end if;
  end if;
  return new;
end $$;

-- ── Avisos ────────────────────────────────────────────────────────────────
create or replace function public.pc_events_notify()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_live boolean;
begin
  v_live := new.status = 'approved' and (tg_op = 'INSERT' or old.status is distinct from 'approved');
  if tg_op = 'INSERT' then
    if new.status = 'pending' then
      insert into public.notifications(user_id, title, message, action_url, action_label)
      select u.id, '⛪ Evento de igreja/comunidade para aprovar', left(new.name || ' — ' || to_char(new.event_date, 'DD/MM'), 300), 'promocity://admin', 'Ver'
        from public.users u where u.is_admin and u.id <> new.author_id;
    elsif new.status = 'approved' then
      insert into public.notifications(user_id, title, message, action_url, action_label)
      select u.id, '📅 Novo evento publicado', left('Novo evento: ' || new.name, 300), 'promocity://admin', 'Ver'
        from public.users u where u.is_admin and u.id <> new.author_id;
    end if;
  elsif new.status is distinct from old.status then
    if new.status = 'approved' then
      insert into public.notifications(user_id, title, message, action_url, action_label)
      values (new.author_id,
              case when old.status = 'pending' then '✅ Seu evento foi aprovado!' else '📅 Seu evento está no ar!' end,
              left(new.name || ' — ' || to_char(new.event_date, 'DD/MM'), 300), 'promocity://events', 'Ver');
      if new.payment_status = 'paid' then
        insert into public.notifications(user_id, title, message, action_url, action_label)
        select u.id, '📅 Evento pago no ar', left(new.name || ' — ' || new.duration_days || ' dias' ||
                 coalesce(' · R$ ' || translate(to_char(new.plan_price, 'FM999G990D00'), ',.', '.,'), ''), 300), 'promocity://admin', 'Ver'
          from public.users u where u.is_admin and u.id <> new.author_id;
      end if;
    elsif new.status in ('rejected', 'removed') and new.moderated_by is not null and new.moderated_by <> new.author_id then
      insert into public.notifications(user_id, title, message, action_url, action_label)
      values (new.author_id, case when new.status = 'rejected' then 'Seu evento não foi aprovado' else 'Seu evento foi removido' end,
              left(new.name || coalesce(' — ' || nullif(new.moderation_reason, ''), ''), 300), 'promocity://events', 'Ver eventos');
    end if;
  end if;
  if v_live then
    insert into public.notifications(user_id, title, message, action_url, action_label)
    select u.id, '📅 Novo evento em Ivaí',
           left(new.name || ' — ' || to_char(new.event_date, 'DD/MM') || coalesce(' às ' || left(new.event_time::text, 5), '') || coalesce(' · ' || nullif(new.place, ''), ''), 300),
           'promocity://events', 'Ver eventos'
      from public.users u
     where u.id <> new.author_id and not coalesce(u.is_admin, false)
     order by u.created_at desc limit 2000;
  end if;
  return new;
end $$;

-- ── Pagamentos: tipo "event" ──────────────────────────────────────────────
alter table public.payments drop constraint if exists payments_kind_check;
alter table public.payments add constraint payments_kind_check check (kind in ('plan', 'classified', 'event'));

create or replace function public.pc_pay_start_event(p_id uuid)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_me uuid := auth.uid(); e public.events; v_mode text := public.pc_mp_mode(); v_id uuid; v_old public.payments;
begin
  if v_me is null then raise exception 'Entre na sua conta para divulgar.' using errcode = '42501'; end if;
  select * into e from public.events where id = p_id;
  if not found or e.author_id <> v_me then raise exception 'Evento não encontrado.' using errcode = '42501'; end if;
  if e.status <> 'pending_payment' then raise exception 'Este evento não está aguardando pagamento.' using errcode = 'P0001'; end if;
  if not public.pc_event_is_current(e.event_date) then raise exception 'A data do evento já passou.' using errcode = 'P0001'; end if;
  if e.plan_price is null or e.plan_price <= 0 then raise exception 'Valor indisponível.' using errcode = 'P0001'; end if;

  select * into v_old from public.payments where kind = 'event' and ref_id = p_id and status = 'approved' limit 1;
  if found then return jsonb_build_object('id', v_old.id, 'status', v_old.status); end if;

  select * into v_old from public.payments
   where kind = 'event' and ref_id = p_id and user_id = v_me and mode = v_mode and amount = e.plan_price
     and status in ('creating','pending') and expires_at > now() + interval '3 minutes'
   order by created_at desc limit 1;
  if found then return jsonb_build_object('id', v_old.id, 'status', v_old.status); end if;

  if (select count(*) from public.payments where user_id = v_me and created_at > now() - interval '15 minutes') >= 6 then
    raise exception 'Muitas tentativas. Aguarde alguns minutos.' using errcode = 'P0001';
  end if;
  if public.pc_mp_token(v_mode) is null then raise exception 'Pagamento indisponível no momento.' using errcode = 'P0001'; end if;

  insert into public.payments(user_id, kind, ref_id, days, amount, mode, expires_at)
  values (v_me, 'event', p_id, e.duration_days, e.plan_price, v_mode, now() + interval '30 minutes')
  returning id into v_id;
  perform public.pc_pay_send_pix(v_id, 'PromoAppIvaí - Divulgação de evento (' || e.duration_days || ' dias)');
  return jsonb_build_object('id', v_id, 'status', 'creating');
end $$;

-- Libera plano, anúncio ou evento (idempotente)
create or replace function public.pc_pay_grant(p_pay uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
declare p public.payments; v_until timestamptz; v_cur text; v_exp timestamptz; v_name text;
begin
  select * into p from public.payments where id = p_pay for update;
  if not found or p.status = 'approved' then return; end if;

  if p.kind in ('classified', 'event') then
    v_until := now() + make_interval(days => p.days);
    update public.payments set status = 'approved', applied_at = now(), plan_until = v_until, updated_at = now()
     where id = p_pay;
    perform set_config('pc.internal','1', true);
    if p.kind = 'classified' then
      update public.classifieds
         set status = 'active', payment_status = 'paid', payment_method = 'pix', duration_days = p.days,
             plan_price = p.amount, starts_at = now(), expires_at = v_until, moderation_reason = null, updated_at = now()
       where id = p.ref_id and status in ('pending_payment', 'removed', 'expired');
    else
      update public.events
         set status = 'approved', payment_status = 'paid', duration_days = p.days, plan_price = p.amount,
             expires_at = v_until, updated_at = now()
       where id = p.ref_id and status in ('pending_payment', 'removed');
    end if;
    perform set_config('pc.internal','0', true);
    return;
  end if;

  select plano, data_expiracao_pro into v_cur, v_exp from public.users where id = p.user_id for update;
  v_until := case when v_cur = p.plan and v_exp > now() then v_exp else now() end
             + make_interval(days => public.pc_cfg_int('plan_days', 30));
  update public.payments set status = 'approved', applied_at = now(), plan_until = v_until, updated_at = now()
   where id = p_pay;
  perform set_config('pc.internal','1', true);
  update public.users set plano = p.plan, data_expiracao_pro = v_until, mercadopago_payment_id = p.provider_payment_id
   where id = p.user_id;
  perform set_config('pc.internal','0', true);
  v_name := coalesce((select value -> p.plan ->> 'name' from public.app_config where key = 'plans'), p.plan);
  insert into public.notifications(user_id, title, message, action_url, action_label)
  values (p.user_id, '✅ Plano ' || v_name || ' ativo!',
          'Pagamento confirmado. Seu plano vale até ' || to_char(v_until at time zone 'America/Sao_Paulo', 'DD/MM/YYYY') || '.',
          'promocity://profile', 'Ver');
end $$;

-- ── Admin ─────────────────────────────────────────────────────────────────
create or replace function public.admin_set_event_prices(p_prices jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare k text; v numeric; cur jsonb;
begin
  if not public.pc_am_admin() then raise exception 'Apenas administradores.' using errcode = '42501'; end if;
  select coalesce(value, '{}'::jsonb) into cur from public.app_config where key = 'event_prices';
  for k in select jsonb_object_keys(p_prices) loop
    if k not in ('7','15','30') then raise exception 'Período inválido: %', k using errcode = '22023'; end if;
    v := (p_prices ->> k)::numeric;
    if v is null or v < 1 or v > 9999 then raise exception 'Preço inválido para % dias', k using errcode = '22023'; end if;
    cur := cur || jsonb_build_object(k, round(v, 2));
  end loop;
  update public.app_config set value = cur, updated_at = now() where key = 'event_prices';
  return cur;
end $$;

create or replace function public.admin_overview()
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.pc_is_admin() then raise exception 'Apenas administradores' using errcode='42501'; end if;
  return jsonb_build_object(
    'pending_events', coalesce((select jsonb_agg(row_to_json(e) order by e.created_at)
        from (select ev.*, coalesce(nullif(u.business_name,''), u.name) as author_name
                from public.events ev left join public.users u on u.id = ev.author_id
               where ev.status = 'pending' and public.pc_event_is_current(ev.event_date)) e), '[]'::jsonb),
    'awaiting_payment_events', coalesce((select jsonb_agg(row_to_json(e) order by e.created_at desc)
        from (select ev.*, coalesce(nullif(u.business_name,''), u.name) as author_name
                from public.events ev left join public.users u on u.id = ev.author_id
               where ev.status = 'pending_payment' and public.pc_event_is_current(ev.event_date)
               limit 30) e), '[]'::jsonb),
    'approved_events', coalesce((select jsonb_agg(row_to_json(e) order by e.event_date)
        from (select ev.*, coalesce(nullif(u.business_name,''), u.name) as author_name
                from public.events ev left join public.users u on u.id = ev.author_id
               where public.pc_event_visible(ev.status, ev.event_date, ev.expires_at)) e), '[]'::jsonb),
    'motoboys', coalesce((select jsonb_agg(jsonb_build_object(
          'id', u.id, 'name', u.name, 'phone', u.phone, 'vehicle', u.motoboy_vehicle,
          'status', u.motoboy_status, 'available', u.motoboy_available, 'updated_at', u.motoboy_updated_at)
          order by u.motoboy_status, u.name)
        from public.users u where u.is_motoboy or u.motoboy_status = 'suspenso'), '[]'::jsonb),
    'available_motoboys', public.pc_available_motoboys_count()
  );
end $$;

revoke all on function public.pc_pay_grant(uuid) from public, anon, authenticated;
revoke all on function public.pc_pay_start_event(uuid), public.admin_set_event_prices(jsonb) from public, anon;
grant execute on function public.pc_pay_start_event(uuid), public.admin_set_event_prices(jsonb) to authenticated;
grant execute on function public.pc_event_visible(text, date, timestamptz) to anon, authenticated;
