-- pc_16_desapega_pix: anúncios do Desapega Ivaí pagos por Pix (Mercado Pago)
--  - 4 períodos: 7 dias R$ 9,90 | 15 dias R$ 14,90 | 30 dias R$ 24,90 | 60 dias R$ 39,90
--  - o anúncio é criado "aguardando pagamento" e entra no ar sozinho quando o Pix é aprovado
--  - reaproveita a tabela payments e o fluxo de planos (pc_pay_status, webhook, simulação admin)
--  - anúncios antigos (7/14/21/30 dias) continuam válidos

-- ── Períodos ──────────────────────────────────────────────────────────────
alter table public.classifieds drop constraint if exists classifieds_duration_days_check;
alter table public.classifieds add constraint classifieds_duration_days_check
  check (duration_days in (7, 14, 15, 21, 30, 60));

insert into public.app_config(key, value) values
  ('classified_prices', '{"7": 9.90, "15": 14.90, "30": 24.90, "60": 39.90}'::jsonb),
  ('classified_payment_enabled', 'true'::jsonb)
on conflict (key) do update set value = excluded.value, updated_at = now();

-- ── Pagamentos: tipo "classified" ─────────────────────────────────────────
alter table public.payments drop constraint if exists payments_kind_check;
alter table public.payments add constraint payments_kind_check check (kind in ('plan', 'classified'));
alter table public.payments add column if not exists ref_id uuid;
alter table public.payments add column if not exists days int;
create index if not exists payments_ref_idx on public.payments (ref_id) where ref_id is not null;

-- ── Guarda dos classificados ──────────────────────────────────────────────
create or replace function public.pc_classifieds_guard()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_me uuid := auth.uid(); v_admin boolean; v_prices jsonb; v_paid boolean := public.pc_classifieds_paid_mode();
begin
  -- Liberação feita pelo próprio servidor (pagamento aprovado)
  if v_me is null or current_setting('pc.internal', true) = '1' then return new; end if;
  v_admin := public.pc_is_admin(v_me);
  new.updated_at := now();
  new.title := btrim(new.title); new.description := btrim(new.description);
  if tg_op = 'INSERT' then
    new.author_id := v_me;
    new.views := 0; new.moderation_reason := null; new.created_at := now();
    if (select count(*) from public.classifieds where author_id = v_me and created_at > now() - interval '24 hours') >= 5 then
      raise exception 'Limite de 5 anúncios por dia atingido.' using errcode = 'P0001';
    end if;
    if (select count(*) from public.classifieds where author_id = v_me
          and (status = 'pending_payment' or (status = 'active' and expires_at > now()))) >= 10 then
      raise exception 'Você já tem 10 anúncios abertos. Remova algum para anunciar outro.' using errcode = 'P0001';
    end if;
    if v_paid then
      select value into v_prices from public.app_config where key = 'classified_prices';
      new.plan_price := nullif(v_prices ->> new.duration_days::text, '')::numeric;
      if new.plan_price is null or new.plan_price <= 0 then
        raise exception 'Período indisponível. Escolha outro.' using errcode = '22023';
      end if;
      new.status := 'pending_payment'; new.payment_status := 'pending'; new.payment_method := 'pix';
      new.starts_at := null; new.expires_at := null;
    else
      new.status := 'active'; new.payment_status := 'waived'; new.payment_method := null; new.plan_price := null;
      new.starts_at := now(); new.expires_at := now() + make_interval(days => new.duration_days);
    end if;
    return new;
  end if;
  new.author_id := old.author_id; new.created_at := old.created_at; new.views := old.views;
  if not v_admin then
    new.payment_status := old.payment_status; new.plan_price := old.plan_price;
    new.starts_at := old.starts_at; new.expires_at := old.expires_at; new.moderation_reason := old.moderation_reason;
    -- o período e o valor ficam fixos depois de criado (o Pix é gerado para esse valor)
    new.duration_days := old.duration_days; new.payment_method := old.payment_method;
    if new.status = 'removed' then null; else new.status := old.status; end if;
  end if;
  return new;
end $$;

-- Admin recebe aviso quando um anúncio pago entra no ar (não a cada anúncio aguardando Pix)
create or replace function public.pc_classifieds_notify()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_went_live boolean;
begin
  v_went_live := new.status = 'active' and (tg_op = 'INSERT' or old.status is distinct from 'active');
  if tg_op = 'INSERT' then
    if new.status = 'active' then
      insert into public.notifications(user_id, title, message, action_url, action_label)
      select u.id, '🎯 Novo anúncio publicado', left(new.title || ' — ' || new.duration_days || ' dias', 300), 'promocity://admin', 'Ver'
        from public.users u where u.is_admin and u.id <> new.author_id;
    end if;
  elsif new.status is distinct from old.status then
    if new.status = 'active' then
      insert into public.notifications(user_id, title, message, action_url, action_label)
      values (new.author_id, '🎯 Seu anúncio está no ar!', left(new.title || ' — até ' || to_char(new.expires_at at time zone 'America/Sao_Paulo', 'DD/MM'), 300), 'promocity://classifieds', 'Ver');
      if new.payment_status = 'paid' then
        insert into public.notifications(user_id, title, message, action_url, action_label)
        select u.id, '🎯 Anúncio pago no ar', left(new.title || ' — ' || new.duration_days || ' dias' ||
                 coalesce(' · R$ ' || translate(to_char(new.plan_price, 'FM999G990D00'), ',.', '.,'), ''), 300), 'promocity://admin', 'Ver'
          from public.users u where u.is_admin and u.id <> new.author_id;
      end if;
    elsif new.status = 'rejected' then
      insert into public.notifications(user_id, title, message, action_url, action_label)
      values (new.author_id, 'Seu anúncio não foi aprovado', left(new.title || coalesce(' — ' || nullif(new.moderation_reason,''), ''), 300), 'promocity://classifieds', 'Ver');
    elsif new.status = 'removed' and public.pc_am_admin() and new.author_id <> auth.uid() then
      insert into public.notifications(user_id, title, message, action_url, action_label)
      values (new.author_id, 'Seu anúncio foi removido', left(new.title || coalesce(' — ' || nullif(new.moderation_reason,''), ''), 300), 'promocity://classifieds', 'Ver');
    end if;
  end if;
  if v_went_live then
    insert into public.notifications(user_id, title, message, action_url, action_label)
    select u.id, '🎯 Desapega Ivaí',
           left(new.title || case when new.price is not null then ' — R$ ' || translate(to_char(new.price, 'FM999G999G990D00'), ',.', '.,') else '' end, 300),
           'promocity://classifieds', 'Ver anúncio'
      from public.users u
     where u.id <> new.author_id and not coalesce(u.is_admin, false)
     order by u.created_at desc limit 2000;
  end if;
  return new;
end $$;

-- ── Envio do Pix ao Mercado Pago (interno) ────────────────────────────────
create or replace function public.pc_pay_send_pix(p_id uuid, p_desc text)
returns void language plpgsql security definer set search_path to 'public', 'auth' as $$
declare p public.payments; v_token text; v_email text; v_req bigint;
begin
  select * into p from public.payments where id = p_id;
  v_token := public.pc_mp_token(p.mode);
  if v_token is null then raise exception 'Pagamento indisponível no momento.' using errcode = 'P0001'; end if;
  select email into v_email from auth.users where id = p.user_id;
  v_req := net.http_post(
    url := 'https://api.mercadopago.com/v1/payments',
    body := jsonb_build_object(
      'transaction_amount', p.amount,
      'description', p_desc,
      'payment_method_id', 'pix',
      'payer', jsonb_build_object('email', coalesce(v_email, 'cliente@promoappivai.com.br')),
      'external_reference', p.id::text,
      'notification_url', 'https://oaxeiiuxkcsdxxzsyvyj.supabase.co/functions/v1/mp-webhook',
      'date_of_expiration', to_char(p.expires_at at time zone 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI:SS.MS') || '-03:00',
      'metadata', jsonb_build_object('payment_id', p.id, 'kind', p.kind, 'ref_id', p.ref_id)),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_token,
      'X-Idempotency-Key', p.id::text),
    timeout_milliseconds := 20000);
  update public.payments set create_req = v_req where id = p_id;
end $$;

-- ── Inicia o Pix de um anúncio ────────────────────────────────────────────
create or replace function public.pc_pay_start_classified(p_id uuid)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_me uuid := auth.uid(); c public.classifieds; v_mode text := public.pc_mp_mode();
        v_id uuid; v_old public.payments;
begin
  if v_me is null then raise exception 'Entre na sua conta para anunciar.' using errcode = '42501'; end if;
  select * into c from public.classifieds where id = p_id;
  if not found or c.author_id <> v_me then raise exception 'Anúncio não encontrado.' using errcode = '42501'; end if;
  if c.status <> 'pending_payment' then raise exception 'Este anúncio não está aguardando pagamento.' using errcode = 'P0001'; end if;
  if c.plan_price is null or c.plan_price <= 0 then raise exception 'Valor do anúncio indisponível.' using errcode = 'P0001'; end if;

  -- Já pago e aguardando liberação? Devolve o pagamento aprovado.
  select * into v_old from public.payments where kind = 'classified' and ref_id = p_id and status = 'approved' limit 1;
  if found then return jsonb_build_object('id', v_old.id, 'status', v_old.status); end if;

  -- Reaproveita um Pix ainda válido deste anúncio
  select * into v_old from public.payments
   where kind = 'classified' and ref_id = p_id and user_id = v_me and mode = v_mode and amount = c.plan_price
     and status in ('creating','pending') and expires_at > now() + interval '3 minutes'
   order by created_at desc limit 1;
  if found then return jsonb_build_object('id', v_old.id, 'status', v_old.status); end if;

  if (select count(*) from public.payments where user_id = v_me and created_at > now() - interval '15 minutes') >= 6 then
    raise exception 'Muitas tentativas. Aguarde alguns minutos.' using errcode = 'P0001';
  end if;
  if public.pc_mp_token(v_mode) is null then raise exception 'Pagamento indisponível no momento.' using errcode = 'P0001'; end if;

  insert into public.payments(user_id, kind, ref_id, days, amount, mode, expires_at)
  values (v_me, 'classified', p_id, c.duration_days, c.plan_price, v_mode, now() + interval '30 minutes')
  returning id into v_id;
  perform public.pc_pay_send_pix(v_id, 'PromoAppIvaí - Anúncio Desapega (' || c.duration_days || ' dias)');
  return jsonb_build_object('id', v_id, 'status', 'creating');
end $$;

-- ── Libera plano ou anúncio (idempotente) ─────────────────────────────────
create or replace function public.pc_pay_grant(p_pay uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
declare p public.payments; v_until timestamptz; v_cur text; v_exp timestamptz; v_name text;
begin
  select * into p from public.payments where id = p_pay for update;
  if not found or p.status = 'approved' then return; end if;

  if p.kind = 'classified' then
    v_until := now() + make_interval(days => p.days);
    update public.payments set status = 'approved', applied_at = now(), plan_until = v_until, updated_at = now()
     where id = p_pay;
    perform set_config('pc.internal','1', true);
    update public.classifieds
       set status = 'active', payment_status = 'paid', payment_method = 'pix', duration_days = p.days,
           plan_price = p.amount, starts_at = now(), expires_at = v_until, moderation_reason = null, updated_at = now()
     where id = p.ref_id and status in ('pending_payment', 'removed', 'expired');
    perform set_config('pc.internal','0', true);
    return;
  end if;

  select plano, data_expiracao_pro into v_cur, v_exp from public.users where id = p.user_id for update;
  -- Renovação do mesmo plano soma ao tempo que falta; troca de plano começa agora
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

-- ── Status: devolve também o tipo e o anúncio ─────────────────────────────
create or replace function public.pc_pay_status(p_id uuid)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare p public.payments; r record; c jsonb; v_token text;
begin
  select * into p from public.payments where id = p_id for update;
  if not found or (p.user_id <> auth.uid() and not public.pc_am_admin()) then
    raise exception 'Pagamento não encontrado.' using errcode = '42501';
  end if;

  if p.status = 'creating' and p.create_req is not null then
    select status_code, content, timed_out, error_msg into r from net._http_response where id = p.create_req;
    if found then
      if r.status_code in (200, 201) then
        c := r.content::jsonb;
        update public.payments set
          provider_payment_id = c ->> 'id',
          pix_qr = c #>> '{point_of_interaction,transaction_data,qr_code}',
          pix_qr_base64 = c #>> '{point_of_interaction,transaction_data,qr_code_base64}',
          ticket_url = c #>> '{point_of_interaction,transaction_data,ticket_url}',
          status = 'pending', updated_at = now()
        where id = p_id;
        perform public.pc_pay_apply_mp(p_id, c);
      else
        update public.payments set status = 'error', updated_at = now(),
          error = left(coalesce(r.error_msg, '') || ' HTTP ' || coalesce(r.status_code::text, '?') || ' ' || coalesce(r.content, ''), 400)
        where id = p_id;
      end if;
    elsif p.created_at < now() - interval '90 seconds' then
      update public.payments set status = 'error', error = 'Sem resposta do Mercado Pago', updated_at = now() where id = p_id;
    end if;
    select * into p from public.payments where id = p_id;
  end if;

  if p.status = 'pending' and p.provider_payment_id is not null then
    if p.check_req is not null then
      select status_code, content into r from net._http_response where id = p.check_req;
      if found then
        if r.status_code = 200 then perform public.pc_pay_apply_mp(p_id, r.content::jsonb); end if;
        update public.payments set check_req = null where id = p_id;
      end if;
    end if;
    select * into p from public.payments where id = p_id;
    if p.status = 'pending' and p.expires_at < now() - interval '10 minutes' then
      update public.payments set status = 'expired', updated_at = now() where id = p_id;
    elsif p.status = 'pending' and (p.checked_at is null or p.checked_at < now() - interval '5 seconds') then
      v_token := public.pc_mp_token(p.mode);
      if v_token is not null then
        update public.payments set checked_at = now(), check_req = net.http_get(
          url := 'https://api.mercadopago.com/v1/payments/' || p.provider_payment_id,
          headers := jsonb_build_object('Authorization', 'Bearer ' || v_token),
          timeout_milliseconds := 15000)
        where id = p_id;
      end if;
    end if;
    select * into p from public.payments where id = p_id;
  end if;

  return jsonb_build_object('id', p.id, 'kind', p.kind, 'ref_id', p.ref_id, 'days', p.days,
    'status', p.status, 'plan', p.plan, 'amount', p.amount, 'mode', p.mode,
    'pix_qr', p.pix_qr, 'pix_qr_base64', p.pix_qr_base64, 'ticket_url', p.ticket_url,
    'expires_at', p.expires_at, 'plan_until', p.plan_until,
    'error', case when p.status = 'error' then 'Não foi possível gerar o Pix. Tente novamente.' end);
end $$;

-- ── Admin: preços do Desapega ─────────────────────────────────────────────
create or replace function public.admin_set_classified_prices(p_prices jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare k text; v numeric; cur jsonb;
begin
  if not public.pc_am_admin() then raise exception 'Apenas administradores.' using errcode = '42501'; end if;
  select coalesce(value, '{}'::jsonb) into cur from public.app_config where key = 'classified_prices';
  for k in select jsonb_object_keys(p_prices) loop
    if k not in ('7','15','30','60') then raise exception 'Período inválido: %', k using errcode = '22023'; end if;
    v := (p_prices ->> k)::numeric;
    if v is null or v < 1 or v > 9999 then raise exception 'Preço inválido para % dias', k using errcode = '22023'; end if;
    cur := cur || jsonb_build_object(k, round(v, 2));
  end loop;
  update public.app_config set value = cur, updated_at = now() where key = 'classified_prices';
  return cur;
end $$;

-- ── Permissões ────────────────────────────────────────────────────────────
revoke all on function public.pc_pay_send_pix(uuid, text) from public, anon, authenticated;
revoke all on function public.pc_pay_grant(uuid) from public, anon, authenticated;
revoke all on function public.pc_pay_start_classified(uuid), public.admin_set_classified_prices(jsonb),
  public.pc_pay_status(uuid) from public, anon;
grant execute on function public.pc_pay_start_classified(uuid), public.admin_set_classified_prices(jsonb),
  public.pc_pay_status(uuid) to authenticated;
