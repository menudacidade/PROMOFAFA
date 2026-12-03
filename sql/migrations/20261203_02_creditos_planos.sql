-- ============================================================
-- PromoAppIvaí — Migração 02: Créditos gratuitos e plano (validação no banco)
-- Política (documentada em docs/PLANOS_E_CREDITOS.md):
--  * Todo comerciante tem 5 créditos de PROMOÇÃO e 3 de STORY gratuitos, vitalícios
--    por conta (não renovam). Destaques da loja mantêm o limite gratuito de 2.
--  * Um crédito é consumido NO MOMENTO da publicação (INSERT). Excluir ou expirar
--    não devolve crédito. Republicar = nova publicação = consome crédito.
--    Reativar promoção expirada (estender a validade) também consome 1 crédito.
--  * Editar texto/preço/imagem de promoção ativa não consome crédito.
--  * Plano Pro vigente (pago e confirmado via webhook Stripe): publicações ilimitadas.
--  * Os contadores só são alterados por triggers SECURITY DEFINER — o cliente
--    não tem permissão (ver migração 01).
-- ============================================================

create table if not exists public.app_config (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.app_config enable row level security;
drop policy if exists app_config_read on public.app_config;
create policy app_config_read on public.app_config for select to anon, authenticated using (true);

insert into public.app_config(key, value) values
  ('free_promotions', '5'),
  ('free_stories', '3'),
  ('free_highlights', '2'),
  ('story_hours', '24'),
  ('promo_max_days', '60'),
  ('plan_pro_price_brl', 'null'),          -- PENDENTE: preço definido pelo proprietário (deve igualar o STRIPE_PRICE_ID)
  ('plan_pro_checkout_enabled', 'true')
on conflict (key) do nothing;

create or replace function public.pc_cfg_int(p_key text, p_default int)
returns int language sql stable security definer set search_path = public as $$
  select coalesce((select (value #>> '{}')::int from public.app_config where key = p_key), p_default)
$$;

create or replace function public.pc_is_pro(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.users u where u.id = p_user and u.plano = 'pro'
                 and (u.data_expiracao_pro is null or u.data_expiracao_pro > now()))
$$;

-- Ativação do Pro NÃO zera mais os contadores (créditos gratuitos são vitalícios)
create or replace function public.ativar_plano_pro(p_user_id uuid, p_payment_id text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform set_config('pc.internal','1', true);
  update public.users
     set plano = 'pro', data_expiracao_pro = now() + interval '31 days',
         mercadopago_payment_id = coalesce(p_payment_id, mercadopago_payment_id),
         mercadopago_subscription_id = coalesce(p_payment_id, mercadopago_subscription_id)
   where id = p_user_id;
  perform set_config('pc.internal','0', true);
end $$;

create or replace function public.revogar_plano_pro(p_user_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform set_config('pc.internal','1', true);
  update public.users set plano = 'gratuito', data_expiracao_pro = null,
         mercadopago_subscription_id = null, mercadopago_payment_id = null
   where id = p_user_id;
  perform set_config('pc.internal','0', true);
end $$;

create or replace function public.verificar_expiracoes()
returns integer language plpgsql security definer set search_path = public as $$
declare v_count integer;
begin
  perform set_config('pc.internal','1', true);
  update public.users set plano = 'gratuito', data_expiracao_pro = null
   where plano = 'pro' and data_expiracao_pro is not null and data_expiracao_pro < now();
  get diagnostics v_count = row_count;
  perform set_config('pc.internal','0', true);
  return v_count;
end $$;

create or replace function public._pc_verificar_e_rebaixar(p_user_id uuid)
returns text language plpgsql security definer set search_path = public as $$
begin
  return case when public.pc_is_pro(p_user_id) then 'pro' else 'gratuito' end;
end $$;

-- Consumo de crédito (interno)
create or replace function public.pc_consume_credit(p_user uuid, p_kind text)
returns void language plpgsql security definer set search_path = public as $$
declare v_type text; v_used int; v_limit int; v_col text;
begin
  select user_type,
         case p_kind when 'promotion' then promocoes_usadas when 'story' then vitrines_usadas else destaques_usados end
    into v_type, v_used
    from public.users where id = p_user for update;
  if not found or v_type <> 'merchant' then
    raise exception 'Apenas comerciantes podem publicar.' using errcode = '42501';
  end if;
  v_limit := case p_kind when 'promotion' then public.pc_cfg_int('free_promotions',5)
                         when 'story' then public.pc_cfg_int('free_stories',3)
                         else public.pc_cfg_int('free_highlights',2) end;
  if not public.pc_is_pro(p_user) and coalesce(v_used,0) >= v_limit then
    raise exception 'LIMITE_%: Você já usou seus % créditos gratuitos. Assine o Plano Pro para continuar publicando.',
      upper(p_kind), v_limit using errcode = 'P0001';
  end if;
  perform set_config('pc.internal','1', true);
  if p_kind = 'promotion' then
    update public.users set promocoes_usadas = coalesce(promocoes_usadas,0) + 1 where id = p_user;
  elsif p_kind = 'story' then
    update public.users set vitrines_usadas = coalesce(vitrines_usadas,0) + 1 where id = p_user;
  else
    update public.users set destaques_usados = coalesce(destaques_usados,0) + 1 where id = p_user;
  end if;
  perform set_config('pc.internal','0', true);
end $$;
revoke execute on function public.pc_consume_credit(uuid,text) from public, anon, authenticated;

-- Promoções
create or replace function public.pc_promotions_credit()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_me uuid := auth.uid(); v_max int := public.pc_cfg_int('promo_max_days', 60);
begin
  if v_me is null then return new; end if; -- backend/admin
  if tg_op = 'INSERT' then
    if new.author_id is distinct from v_me then raise exception 'Autor inválido' using errcode='42501'; end if;
    new.likes_count := 0;
    new.created_at := now();
    if new.expires_at is null or new.expires_at <= now() then
      raise exception 'A validade da promoção deve ser uma data futura.' using errcode='22023';
    end if;
    if new.expires_at > now() + make_interval(days => v_max) then
      new.expires_at := now() + make_interval(days => v_max);
    end if;
    perform public.pc_consume_credit(v_me, 'promotion');
  else
    new.author_id := old.author_id; new.created_at := old.created_at; new.likes_count := old.likes_count;
    if new.expires_at > now() + make_interval(days => v_max) then
      new.expires_at := now() + make_interval(days => v_max);
    end if;
    -- reativar promoção expirada = republicar => consome crédito
    if old.expires_at <= now() and new.expires_at > now() then
      perform public.pc_consume_credit(v_me, 'promotion');
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_promotions_credit on public.promotions;
create trigger trg_promotions_credit before insert or update on public.promotions
  for each row execute function public.pc_promotions_credit();

-- Stories (sempre 24h)
create or replace function public.pc_stories_credit()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_me uuid := auth.uid();
begin
  if v_me is null then return new; end if;
  if new.author_id is distinct from v_me then raise exception 'Autor inválido' using errcode='42501'; end if;
  new.created_at := now();
  new.expires_at := now() + make_interval(hours => public.pc_cfg_int('story_hours', 24));
  perform public.pc_consume_credit(v_me, 'story');
  return new;
end $$;
drop trigger if exists trg_stories_credit on public.stories;
create trigger trg_stories_credit before insert on public.stories
  for each row execute function public.pc_stories_credit();

-- Destaques da loja
create or replace function public.pc_highlights_credit()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_me uuid := auth.uid();
begin
  if v_me is null then return new; end if;
  if new.merchant_user_id is distinct from v_me then raise exception 'Autor inválido' using errcode='42501'; end if;
  perform public.pc_consume_credit(v_me, 'highlight');
  return new;
end $$;
drop trigger if exists trg_highlights_credit on public.merchant_highlights;
create trigger trg_highlights_credit before insert on public.merchant_highlights
  for each row execute function public.pc_highlights_credit();

-- RPCs de consulta (o parâmetro é ignorado: sempre o usuário logado)
create or replace function public.pc_credit_status(p_kind text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_me uuid := auth.uid(); v_used int; v_limit int; v_pro boolean;
begin
  if v_me is null then return jsonb_build_object('pode', false, 'usadas', 0, 'limite', 0, 'restantes', 0, 'plano', 'gratuito'); end if;
  select case p_kind when 'promotion' then promocoes_usadas when 'story' then vitrines_usadas else destaques_usados end
    into v_used from public.users where id = v_me;
  v_used := coalesce(v_used, 0);
  v_limit := case p_kind when 'promotion' then public.pc_cfg_int('free_promotions',5)
                         when 'story' then public.pc_cfg_int('free_stories',3)
                         else public.pc_cfg_int('free_highlights',2) end;
  v_pro := public.pc_is_pro(v_me);
  if v_pro then
    return jsonb_build_object('pode', true, 'usadas', v_used, 'limite', -1, 'restantes', -1, 'plano', 'pro');
  end if;
  return jsonb_build_object('pode', v_used < v_limit, 'usadas', v_used, 'limite', v_limit,
                            'restantes', greatest(v_limit - v_used, 0), 'plano', 'gratuito');
end $$;

create or replace function public.verificar_limite_promocao(p_user_id uuid default null)
returns jsonb language sql security definer set search_path = public as $$ select public.pc_credit_status('promotion') $$;
create or replace function public.verificar_limite_vitrine(p_user_id uuid default null)
returns jsonb language sql security definer set search_path = public as $$ select public.pc_credit_status('story') $$;
create or replace function public.verificar_limite_destaque(p_user_id uuid default null)
returns jsonb language sql security definer set search_path = public as $$ select public.pc_credit_status('highlight') $$;

create or replace function public.get_my_plan()
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_me uuid := auth.uid(); r record;
begin
  if v_me is null then return null; end if;
  select plano, data_expiracao_pro into r from public.users where id = v_me;
  return jsonb_build_object(
    'plano', case when public.pc_is_pro(v_me) then 'pro' else 'gratuito' end,
    'data_expiracao_pro', r.data_expiracao_pro,
    'promocoes', public.pc_credit_status('promotion'),
    'stories', public.pc_credit_status('story'),
    'destaques', public.pc_credit_status('highlight'),
    'preco', (select value from public.app_config where key = 'plan_pro_price_brl'));
end $$;

revoke execute on function public.pc_credit_status(text) from public, anon;
revoke execute on function public.verificar_limite_promocao(uuid) from public, anon;
revoke execute on function public.verificar_limite_vitrine(uuid) from public, anon;
revoke execute on function public.verificar_limite_destaque(uuid) from public, anon;
revoke execute on function public.get_my_plan() from public, anon;
grant execute on function public.pc_credit_status(text), public.verificar_limite_promocao(uuid),
  public.verificar_limite_vitrine(uuid), public.verificar_limite_destaque(uuid), public.get_my_plan() to authenticated;
revoke execute on function public.pc_cfg_int(text,int), public.pc_is_pro(uuid) from public, anon, authenticated;

-- Notificações in-app de novas promoções/stories geradas no servidor
create or replace function public.pc_notify_new_content()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_name text; v_title text; v_msg text; v_url text; v_label text;
begin
  select coalesce(nullif(business_name,''), name, 'Uma loja') into v_name from public.users where id = new.author_id;
  if tg_table_name = 'promotions' then
    v_title := 'Nova promoção 🔥';
    v_msg := left(v_name || ' publicou: ' || coalesce(new.title,'Nova oferta'), 300);
    v_url := 'promocity://promo/' || new.id; v_label := 'Ver promoção';
  else
    v_title := 'Novo story';
    v_msg := left(v_name || ' publicou um story. Confira no início!', 300);
    v_url := 'promocity://story/' || new.author_id; v_label := 'Ver story';
  end if;
  insert into public.notifications(user_id, title, message, action_url, action_label)
  select u.id, v_title, v_msg, v_url, v_label from public.users u
   where u.id <> new.author_id
   order by u.created_at desc limit 2000;
  return new;
end $$;
drop trigger if exists trg_notify_new_promotion on public.promotions;
create trigger trg_notify_new_promotion after insert on public.promotions
  for each row execute function public.pc_notify_new_content();
drop trigger if exists trg_notify_new_story on public.stories;
create trigger trg_notify_new_story after insert on public.stories
  for each row execute function public.pc_notify_new_content();

-- Registro de push enviados (anti-spam da Edge Function notify-push)
create table if not exists public.push_dispatch_log (
  item_key text primary key,
  user_id uuid not null,
  created_at timestamptz not null default now()
);
alter table public.push_dispatch_log enable row level security; -- sem políticas: só service_role
