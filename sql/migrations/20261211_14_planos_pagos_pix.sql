-- pc_14_planos_pagos_pix
-- Planos do comerciante (sem plano grátis):
--   * teste de N dias (app_config.trial_days, padrão 7) ao virar comerciante, sem pagamento;
--   * Básico / Pro / Premium mensais (app_config.plans), pagos por Pix (Mercado Pago);
--   * sem plano ativo: nada novo é publicado; o que já está no ar continua visível.
-- Pagamentos: criados pelo banco via pg_net com o token guardado no Vault
-- (mp_access_token_test / mp_access_token_live, conforme app_config.mp_mode).
-- O app consulta pc_pay_status (que confere no Mercado Pago) e a edge function
-- mp-webhook avisa quando o Mercado Pago confirma. O valor nunca vem do app.

-- ── Configuração ──────────────────────────────────────────────────────────
insert into public.app_config(key, value) values
  ('plans', '{
     "basico":  {"name":"Básico",  "price":39.90, "promotions":20, "stories":15, "highlights":100, "badge":"verificado"},
     "pro":     {"name":"Pro",     "price":69.90, "promotions":-1, "stories":-1, "highlights":300, "badge":"pro", "featured_choice":true},
     "premium": {"name":"Premium", "price":99.90, "promotions":-1, "stories":-1, "highlights":500, "badge":"premium", "top":true}
   }'::jsonb),
  ('trial_days', '7'::jsonb),
  ('plan_days', '30'::jsonb),
  ('mp_mode', '"test"'::jsonb)
on conflict (key) do nothing;

-- ── Usuários: novos planos + fim do teste ─────────────────────────────────
alter table public.users drop constraint if exists users_plano_check;
alter table public.users add constraint users_plano_check
  check (plano = any (array['gratuito','basico','pro','premium']));
alter table public.users add column if not exists trial_ends_at timestamptz;

-- Comerciantes que já existem ganham o teste a partir de agora
do $$ begin
  perform set_config('pc.internal','1', true);
  update public.users set trial_ends_at = now() + make_interval(days => public.pc_cfg_int('trial_days', 7))
   where user_type = 'merchant' and trial_ends_at is null;
  perform set_config('pc.internal','0', true);
end $$;

create or replace function public.pc_protect_users()
 returns trigger language plpgsql security definer set search_path to 'public', 'auth'
as $function$
declare v_role text := coalesce(auth.role(), '');
begin
  if current_setting('pc.internal', true) = '1' or v_role not in ('anon','authenticated') then
    return new;
  end if;
  new.email := null;
  if tg_op = 'INSERT' then
    if v_role = 'authenticated' then
      if new.id is distinct from auth.uid() then
        raise exception 'Perfil inválido' using errcode = '42501';
      end if;
    else
      if not exists (select 1 from auth.users a where a.id = new.id and a.created_at > now() - interval '2 hours') then
        raise exception 'Perfil inválido' using errcode = '42501';
      end if;
    end if;
    new.user_type := 'consumer';
    new.plano := 'gratuito';
    new.data_expiracao_pro := null;
    new.trial_ends_at := null;
    new.promocoes_usadas := 0; new.vitrines_usadas := 0; new.destaques_usados := 0;
    new.creditos_mes := null;
    new.mercadopago_subscription_id := null; new.mercadopago_payment_id := null;
    new.is_admin := false;
    new.is_motoboy := false; new.motoboy_available := false;
    return new;
  end if;
  new.id := old.id;
  new.created_at := old.created_at;
  new.plano := old.plano;
  new.data_expiracao_pro := old.data_expiracao_pro;
  new.trial_ends_at := old.trial_ends_at;
  new.promocoes_usadas := old.promocoes_usadas;
  new.vitrines_usadas := old.vitrines_usadas;
  new.destaques_usados := old.destaques_usados;
  new.creditos_mes := old.creditos_mes;
  new.mercadopago_subscription_id := old.mercadopago_subscription_id;
  new.mercadopago_payment_id := old.mercadopago_payment_id;
  new.is_admin := old.is_admin;
  if new.user_type not in ('consumer','merchant') then new.user_type := old.user_type; end if;
  return new;
end $function$;

-- Roda DEPOIS de trg_protect_users (ordem alfabética): começa o teste uma única vez
create or replace function public.pc_merchant_trial()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.user_type = 'merchant' and new.trial_ends_at is null then
    new.trial_ends_at := now() + make_interval(days => public.pc_cfg_int('trial_days', 7));
  end if;
  return new;
end $$;
drop trigger if exists trg_zz_merchant_trial on public.users;
create trigger trg_zz_merchant_trial before insert or update of user_type on public.users
  for each row execute function public.pc_merchant_trial();

-- ── Plano efetivo e limites ───────────────────────────────────────────────
-- 'basico' | 'pro' | 'premium' (pago e vigente) | 'trial' | 'none'
create or replace function public.pc_plan_of(p_user uuid)
returns text language sql stable security definer set search_path to 'public' as $$
  select case
    when u.plano in ('basico','pro','premium') and (u.data_expiracao_pro is null or u.data_expiracao_pro > now()) then u.plano
    when u.trial_ends_at > now() then 'trial'
    else 'none' end
  from public.users u where u.id = p_user
$$;

create or replace function public.pc_plan_limits(p_plan text)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select case
    when p_plan in ('basico','pro','premium') then (select value -> p_plan from public.app_config where key = 'plans')
    when p_plan = 'trial' then (select value -> 'basico' from public.app_config where key = 'plans')
    else '{"promotions":0,"stories":0,"highlights":0}'::jsonb end
$$;

create or replace function public.pc_is_pro(p_user uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce(public.pc_plan_of(p_user) in ('pro','premium'), false)
$$;

create or replace function public.pc_consume_credit(p_user uuid, p_kind text)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare v_type text; v_used int; v_limit int; v_mes date; v_cur date := public.pc_current_month();
        v_plan text; v_lim jsonb; v_key text;
begin
  select user_type, creditos_mes,
         case p_kind when 'promotion' then promocoes_usadas when 'story' then vitrines_usadas else 0 end
    into v_type, v_mes, v_used
    from public.users where id = p_user for update;
  if not found or v_type <> 'merchant' then
    raise exception 'Apenas comerciantes podem publicar.' using errcode = '42501';
  end if;
  v_plan := public.pc_plan_of(p_user);
  if v_plan = 'none' then
    raise exception 'LIMITE_PLANO: Seu período de teste acabou. Escolha um plano para continuar publicando.' using errcode = 'P0001';
  end if;
  v_lim := public.pc_plan_limits(v_plan);
  v_key := case p_kind when 'promotion' then 'promotions' when 'story' then 'stories' else 'highlights' end;
  v_limit := coalesce((v_lim ->> v_key)::int, 0);

  if p_kind = 'highlight' then
    select count(*) into v_used from public.merchant_highlights where merchant_user_id = p_user;
    if v_limit >= 0 and v_used >= v_limit then
      raise exception 'LIMITE_HIGHLIGHT: Sua vitrine chegou ao limite do seu plano (% produtos). Apague um produto ou mude de plano.',
        v_limit using errcode = 'P0001';
    end if;
    perform set_config('pc.internal','1', true);
    update public.users set destaques_usados = v_used + 1 where id = p_user;
    perform set_config('pc.internal','0', true);
    return;
  end if;

  perform set_config('pc.internal','1', true);
  if v_mes is distinct from v_cur then
    update public.users set promocoes_usadas = 0, vitrines_usadas = 0, creditos_mes = v_cur where id = p_user;
    v_used := 0;
  end if;
  perform set_config('pc.internal','0', true);

  if v_limit >= 0 and coalesce(v_used,0) >= v_limit then
    raise exception 'LIMITE_%: Você já usou as % publicações deste mês do seu plano. Elas renovam no dia 1º, ou mude de plano para publicar mais.',
      upper(p_kind), v_limit using errcode = 'P0001';
  end if;
  perform set_config('pc.internal','1', true);
  if p_kind = 'promotion' then
    update public.users set promocoes_usadas = coalesce(promocoes_usadas,0) + 1 where id = p_user;
  else
    update public.users set vitrines_usadas = coalesce(vitrines_usadas,0) + 1 where id = p_user;
  end if;
  perform set_config('pc.internal','0', true);
end $function$;

create or replace function public.pc_credit_status(p_kind text)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare v_me uuid := auth.uid(); v_used int; v_limit int; v_mes date; v_plan text; v_key text;
        v_cur date := public.pc_current_month(); v_renova date := (public.pc_current_month() + interval '1 month')::date;
begin
  if v_me is null then return jsonb_build_object('pode', false, 'usadas', 0, 'limite', 0, 'restantes', 0, 'plano', 'none'); end if;
  v_plan := public.pc_plan_of(v_me);
  v_key := case p_kind when 'promotion' then 'promotions' when 'story' then 'stories' else 'highlights' end;
  v_limit := coalesce((public.pc_plan_limits(v_plan) ->> v_key)::int, 0);

  if p_kind = 'highlight' then
    select count(*) into v_used from public.merchant_highlights where merchant_user_id = v_me;
  else
    select case p_kind when 'promotion' then promocoes_usadas else vitrines_usadas end, creditos_mes
      into v_used, v_mes from public.users where id = v_me;
    if v_mes is distinct from v_cur then v_used := 0; end if;
  end if;
  v_used := coalesce(v_used, 0);
  return jsonb_build_object(
    'pode', v_plan <> 'none' and (v_limit < 0 or v_used < v_limit),
    'usadas', v_used, 'limite', v_limit,
    'restantes', case when v_limit < 0 then -1 else greatest(v_limit - v_used, 0) end,
    'plano', v_plan,
    'periodo', case when p_kind = 'highlight' then 'vitrine' else 'mes' end,
    'renova_em', case when p_kind = 'highlight' then null else v_renova end);
end $function$;

create or replace function public.get_my_plan()
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare v_me uuid := auth.uid(); r record; v_plan text;
begin
  if v_me is null then return null; end if;
  select plano, data_expiracao_pro, trial_ends_at, user_type, is_admin into r from public.users where id = v_me;
  v_plan := public.pc_plan_of(v_me);
  return jsonb_build_object(
    'plano', v_plan,
    'plano_pago', case when v_plan in ('basico','pro','premium') then v_plan end,
    'data_expiracao_pro', case when v_plan in ('basico','pro','premium') then r.data_expiracao_pro end,
    'trial_ends_at', r.trial_ends_at,
    'promocoes', public.pc_credit_status('promotion'),
    'stories', public.pc_credit_status('story'),
    'destaques', public.pc_credit_status('highlight'),
    'planos', (select value from public.app_config where key = 'plans'),
    'plan_days', public.pc_cfg_int('plan_days', 30),
    'trial_days', public.pc_cfg_int('trial_days', 7),
    'mp_mode', (select value #>> '{}' from public.app_config where key = 'mp_mode'),
    'pode_simular', coalesce(r.is_admin, false) and (select value #>> '{}' from public.app_config where key = 'mp_mode') = 'test');
end $function$;

-- ── Pagamentos ────────────────────────────────────────────────────────────
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  kind text not null default 'plan' check (kind in ('plan')),
  plan text check (plan in ('basico','pro','premium')),
  amount numeric(10,2) not null check (amount > 0),
  status text not null default 'creating'
    check (status in ('creating','pending','approved','rejected','cancelled','expired','error')),
  mode text not null check (mode in ('test','live')),
  provider text not null default 'mercadopago',
  provider_payment_id text unique,
  pix_qr text,
  pix_qr_base64 text,
  ticket_url text,
  expires_at timestamptz,
  plan_until timestamptz,
  create_req bigint,
  check_req bigint,
  checked_at timestamptz,
  error text,
  applied_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists payments_user_idx on public.payments (user_id, created_at desc);
alter table public.payments enable row level security;
revoke all on public.payments from anon, authenticated;
grant select on public.payments to authenticated;
drop policy if exists payments_select_own on public.payments;
create policy payments_select_own on public.payments for select to authenticated
  using (user_id = (select auth.uid()) or public.pc_am_admin());

-- Token do Mercado Pago (só o servidor)
create or replace function public.pc_mp_mode()
returns text language sql stable security definer set search_path to 'public' as $$
  select coalesce((select value #>> '{}' from public.app_config where key = 'mp_mode'), 'test')
$$;
create or replace function public.pc_mp_token(p_mode text default null)
returns text language sql stable security definer set search_path to 'public', 'vault' as $$
  select decrypted_secret from vault.decrypted_secrets
   where name = 'mp_access_token_' || coalesce(p_mode, public.pc_mp_mode()) limit 1
$$;

-- Libera o plano (idempotente)
create or replace function public.pc_pay_grant(p_pay uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
declare p public.payments; v_until timestamptz; v_cur text; v_exp timestamptz; v_name text;
begin
  select * into p from public.payments where id = p_pay for update;
  if not found or p.status = 'approved' then return; end if;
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

-- Aplica a resposta do Mercado Pago (GET /v1/payments/{id}); nunca confia no app
create or replace function public.pc_pay_apply_mp(p_pay uuid, p_mp jsonb)
returns void language plpgsql security definer set search_path to 'public' as $$
declare p public.payments; v_st text := p_mp ->> 'status';
begin
  select * into p from public.payments where id = p_pay for update;
  if not found or p.status in ('approved') then return; end if;
  if coalesce(p_mp ->> 'external_reference', '') <> p.id::text then return; end if;
  if p.provider_payment_id is not null and p.provider_payment_id <> (p_mp ->> 'id') then return; end if;
  if v_st = 'approved' then
    if coalesce((p_mp ->> 'transaction_amount')::numeric, 0) >= p.amount and coalesce(p_mp ->> 'currency_id', 'BRL') = 'BRL'
       and coalesce((p_mp ->> 'live_mode')::boolean, p.mode = 'live') = (p.mode = 'live') then
      update public.payments set provider_payment_id = coalesce(provider_payment_id, p_mp ->> 'id') where id = p_pay;
      perform public.pc_pay_grant(p_pay);
    else
      update public.payments set status = 'error', error = 'Valor ou modo divergente', updated_at = now() where id = p_pay;
    end if;
  elsif v_st in ('rejected') then
    update public.payments set status = 'rejected', updated_at = now() where id = p_pay;
  elsif v_st in ('cancelled','refunded','charged_back') then
    update public.payments set status = case when p.status = 'approved' then p.status else 'cancelled' end, updated_at = now() where id = p_pay;
  end if;
end $$;

-- Inicia o pagamento por Pix de um plano
create or replace function public.pc_pay_start(p_plan text)
returns jsonb language plpgsql security definer set search_path to 'public', 'auth' as $$
declare v_me uuid := auth.uid(); v_type text; v_price numeric; v_name text; v_mode text := public.pc_mp_mode();
        v_token text; v_email text; v_id uuid; v_exp timestamptz := now() + interval '30 minutes'; v_req bigint;
        v_old public.payments;
begin
  if v_me is null then raise exception 'Entre na sua conta para assinar.' using errcode = '42501'; end if;
  select user_type into v_type from public.users where id = v_me;
  if v_type is distinct from 'merchant' then raise exception 'Os planos são para comerciantes.' using errcode = '42501'; end if;
  select (value -> p_plan ->> 'price')::numeric, value -> p_plan ->> 'name' into v_price, v_name
    from public.app_config where key = 'plans';
  if v_price is null or v_price <= 0 then raise exception 'Plano indisponível.' using errcode = '22023'; end if;

  -- Reaproveita um Pix ainda válido do mesmo plano
  select * into v_old from public.payments
   where user_id = v_me and plan = p_plan and mode = v_mode and amount = v_price
     and status in ('creating','pending') and expires_at > now() + interval '3 minutes'
   order by created_at desc limit 1;
  if found then return jsonb_build_object('id', v_old.id, 'status', v_old.status); end if;

  if (select count(*) from public.payments where user_id = v_me and created_at > now() - interval '15 minutes') >= 6 then
    raise exception 'Muitas tentativas. Aguarde alguns minutos.' using errcode = 'P0001';
  end if;
  v_token := public.pc_mp_token(v_mode);
  if v_token is null then raise exception 'Pagamento indisponível no momento.' using errcode = 'P0001'; end if;
  select email into v_email from auth.users where id = v_me;

  insert into public.payments(user_id, kind, plan, amount, mode, expires_at)
  values (v_me, 'plan', p_plan, v_price, v_mode, v_exp) returning id into v_id;

  v_req := net.http_post(
    url := 'https://api.mercadopago.com/v1/payments',
    body := jsonb_build_object(
      'transaction_amount', v_price,
      'description', 'PromoAppIvaí - Plano ' || v_name || ' (' || public.pc_cfg_int('plan_days', 30) || ' dias)',
      'payment_method_id', 'pix',
      'payer', jsonb_build_object('email', coalesce(v_email, 'cliente@promoappivai.com.br')),
      'external_reference', v_id::text,
      'notification_url', 'https://oaxeiiuxkcsdxxzsyvyj.supabase.co/functions/v1/mp-webhook',
      'date_of_expiration', to_char(v_exp at time zone 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI:SS.MS') || '-03:00',
      'metadata', jsonb_build_object('payment_id', v_id, 'plan', p_plan)),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_token,
      'X-Idempotency-Key', v_id::text),
    timeout_milliseconds := 20000);
  update public.payments set create_req = v_req where id = v_id;
  return jsonb_build_object('id', v_id, 'status', 'creating');
end $$;

-- Consulta o andamento (o app chama a cada poucos segundos enquanto a tela do Pix está aberta)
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

  return jsonb_build_object('id', p.id, 'status', p.status, 'plan', p.plan, 'amount', p.amount, 'mode', p.mode,
    'pix_qr', p.pix_qr, 'pix_qr_base64', p.pix_qr_base64, 'ticket_url', p.ticket_url,
    'expires_at', p.expires_at, 'plan_until', p.plan_until,
    'error', case when p.status = 'error' then 'Não foi possível gerar o Pix. Tente novamente.' end);
end $$;

-- Modo teste: o admin pode simular a aprovação (Pix de teste não pode ser pago de verdade)
create or replace function public.pc_pay_simulate(p_id uuid)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare p public.payments;
begin
  select * into p from public.payments where id = p_id;
  if not found or p.mode <> 'test' or public.pc_mp_mode() <> 'test' or not public.pc_am_admin() then
    raise exception 'Simulação só para o administrador em modo teste.' using errcode = '42501';
  end if;
  if p.status not in ('creating','pending') then raise exception 'Este pagamento já foi encerrado.' using errcode = 'P0001'; end if;
  perform public.pc_pay_grant(p_id);
  return public.pc_pay_status(p_id);
end $$;

-- Chamado pela edge function mp-webhook com a resposta oficial do Mercado Pago
create or replace function public.pc_pay_webhook(p_mp jsonb)
returns text language plpgsql security definer set search_path to 'public' as $$
declare v_id uuid;
begin
  begin v_id := (p_mp ->> 'external_reference')::uuid; exception when others then return 'ignorado'; end;
  if v_id is null or not exists (select 1 from public.payments where id = v_id) then return 'ignorado'; end if;
  perform public.pc_pay_apply_mp(v_id, p_mp);
  return (select status from public.payments where id = v_id);
end $$;

-- Admin: preços e limites dos planos
create or replace function public.admin_set_plans(p_plans jsonb, p_trial_days int default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare k text; v jsonb; cur jsonb; f text;
begin
  if not public.pc_am_admin() then raise exception 'Apenas administradores.' using errcode = '42501'; end if;
  select value into cur from public.app_config where key = 'plans';
  for k in select jsonb_object_keys(p_plans) loop
    if k not in ('basico','pro','premium') then raise exception 'Plano inválido: %', k using errcode = '22023'; end if;
    v := p_plans -> k;
    if (v ->> 'price')::numeric is null or (v ->> 'price')::numeric < 1 or (v ->> 'price')::numeric > 9999 then
      raise exception 'Preço inválido no plano %', k using errcode = '22023';
    end if;
    foreach f in array array['promotions','stories','highlights'] loop
      if (v ->> f)::int is null or (v ->> f)::int < -1 or (v ->> f)::int > 100000 then
        raise exception 'Limite inválido (%) no plano %', f, k using errcode = '22023';
      end if;
    end loop;
    cur := jsonb_set(cur, array[k], (cur -> k) || jsonb_build_object(
      'price', round((v ->> 'price')::numeric, 2), 'promotions', (v ->> 'promotions')::int,
      'stories', (v ->> 'stories')::int, 'highlights', (v ->> 'highlights')::int));
  end loop;
  update public.app_config set value = cur, updated_at = now() where key = 'plans';
  if p_trial_days is not null then
    if p_trial_days < 0 or p_trial_days > 90 then raise exception 'Dias de teste inválidos' using errcode = '22023'; end if;
    update public.app_config set value = to_jsonb(p_trial_days), updated_at = now() where key = 'trial_days';
  end if;
  return cur;
end $$;

-- ── Permissões ────────────────────────────────────────────────────────────
revoke all on function public.pc_plan_of(uuid), public.pc_plan_limits(text), public.pc_mp_mode(),
  public.pc_mp_token(text), public.pc_pay_grant(uuid), public.pc_pay_apply_mp(uuid, jsonb),
  public.pc_pay_webhook(jsonb), public.pc_merchant_trial() from public, anon, authenticated;
grant execute on function public.pc_mp_token(text), public.pc_pay_webhook(jsonb) to service_role;
revoke all on function public.pc_pay_start(text), public.pc_pay_status(uuid), public.pc_pay_simulate(uuid),
  public.admin_set_plans(jsonb, int) from public, anon;
grant execute on function public.pc_pay_start(text), public.pc_pay_status(uuid), public.pc_pay_simulate(uuid),
  public.admin_set_plans(jsonb, int) to authenticated;
revoke all on function public.pc_is_pro(uuid) from public, anon, authenticated;
