-- pc_13_limites_mensais
-- * Produtos da vitrine: limite pelo que está publicado AGORA (apagar libera vaga).
--   Grátis: app_config.free_highlights (30). Pro: teto anti-abuso pro_max_highlights (500).
-- * Promoções e stories grátis: renovam todo mês (dia 1º, horário de Brasília).
--   users.creditos_mes guarda o mês a que os contadores se referem; a virada é feita
--   na hora de consumir (sem cron). Contadores só mudam por dentro (pc.internal).

alter table public.users add column if not exists creditos_mes date;

insert into public.app_config(key, value) values ('free_highlights', '30'::jsonb)
  on conflict (key) do update set value = excluded.value;
insert into public.app_config(key, value) values ('pro_max_highlights', '500'::jsonb)
  on conflict (key) do nothing;
insert into public.app_config(key, value) values ('credits_reset', '"monthly"'::jsonb)
  on conflict (key) do nothing;

create or replace function public.pc_current_month()
returns date language sql stable set search_path to 'public' as $$
  select date_trunc('month', (now() at time zone 'America/Sao_Paulo'))::date
$$;

-- Protege a nova coluna como os outros contadores
create or replace function public.pc_protect_users()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public', 'auth'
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

create or replace function public.pc_consume_credit(p_user uuid, p_kind text)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare v_type text; v_used int; v_limit int; v_mes date; v_cur date := public.pc_current_month(); v_pro boolean;
begin
  select user_type, creditos_mes,
         case p_kind when 'promotion' then promocoes_usadas when 'story' then vitrines_usadas else 0 end
    into v_type, v_mes, v_used
    from public.users where id = p_user for update;
  if not found or v_type <> 'merchant' then
    raise exception 'Apenas comerciantes podem publicar.' using errcode = '42501';
  end if;
  v_pro := public.pc_is_pro(p_user);

  if p_kind = 'highlight' then
    select count(*) into v_used from public.merchant_highlights where merchant_user_id = p_user;
    if v_pro then
      v_limit := public.pc_cfg_int('pro_max_highlights', 500);
      if v_used >= v_limit then
        raise exception 'Sua vitrine chegou ao máximo de % produtos.', v_limit using errcode = 'P0001';
      end if;
    else
      v_limit := public.pc_cfg_int('free_highlights', 30);
      if v_used >= v_limit then
        raise exception 'LIMITE_HIGHLIGHT: Sua vitrine grátis está cheia (% produtos). Apague um produto ou assine o Plano Pro.',
          v_limit using errcode = 'P0001';
      end if;
    end if;
    perform set_config('pc.internal','1', true);
    update public.users set destaques_usados = v_used + 1 where id = p_user;
    perform set_config('pc.internal','0', true);
    return;
  end if;

  -- Virada de mês: zera promoções e stories
  perform set_config('pc.internal','1', true);
  if v_mes is distinct from v_cur then
    update public.users set promocoes_usadas = 0, vitrines_usadas = 0, creditos_mes = v_cur where id = p_user;
    v_used := 0;
  end if;
  perform set_config('pc.internal','0', true);

  v_limit := case p_kind when 'promotion' then public.pc_cfg_int('free_promotions',5)
                         else public.pc_cfg_int('free_stories',3) end;
  if not v_pro and coalesce(v_used,0) >= v_limit then
    raise exception 'LIMITE_%: Você já usou seus % créditos grátis deste mês. Eles renovam no dia 1º. Assine o Plano Pro para publicar sem limite.',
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
declare v_me uuid := auth.uid(); v_used int; v_limit int; v_pro boolean; v_mes date;
        v_cur date := public.pc_current_month(); v_renova date := (public.pc_current_month() + interval '1 month')::date;
begin
  if v_me is null then return jsonb_build_object('pode', false, 'usadas', 0, 'limite', 0, 'restantes', 0, 'plano', 'gratuito'); end if;
  v_pro := public.pc_is_pro(v_me);

  if p_kind = 'highlight' then
    select count(*) into v_used from public.merchant_highlights where merchant_user_id = v_me;
    if v_pro then
      v_limit := public.pc_cfg_int('pro_max_highlights', 500);
      return jsonb_build_object('pode', v_used < v_limit, 'usadas', v_used, 'limite', -1, 'restantes', -1,
                                'plano', 'pro', 'periodo', 'vitrine');
    end if;
    v_limit := public.pc_cfg_int('free_highlights', 30);
    return jsonb_build_object('pode', v_used < v_limit, 'usadas', v_used, 'limite', v_limit,
                              'restantes', greatest(v_limit - v_used, 0), 'plano', 'gratuito', 'periodo', 'vitrine');
  end if;

  select case p_kind when 'promotion' then promocoes_usadas else vitrines_usadas end, creditos_mes
    into v_used, v_mes from public.users where id = v_me;
  if v_mes is distinct from v_cur then v_used := 0; end if;
  v_used := coalesce(v_used, 0);
  v_limit := case p_kind when 'promotion' then public.pc_cfg_int('free_promotions',5)
                         else public.pc_cfg_int('free_stories',3) end;
  if v_pro then
    return jsonb_build_object('pode', true, 'usadas', v_used, 'limite', -1, 'restantes', -1, 'plano', 'pro',
                              'periodo', 'mes', 'renova_em', v_renova);
  end if;
  return jsonb_build_object('pode', v_used < v_limit, 'usadas', v_used, 'limite', v_limit,
                            'restantes', greatest(v_limit - v_used, 0), 'plano', 'gratuito',
                            'periodo', 'mes', 'renova_em', v_renova);
end $function$;

revoke all on function public.pc_current_month() from public, anon;
grant execute on function public.pc_current_month() to authenticated;
