-- Classificados gratuitos enquanto o pagamento não é configurado.
-- Com app_config.classified_payment_enabled = false (padrão), o anúncio entra no ar
-- na hora, pelo período escolhido, sem forma de pagamento.
-- Para voltar a exigir pagamento depois: update app_config set value='true' where key='classified_payment_enabled';
alter table public.classifieds alter column payment_method drop not null;

create or replace function public.pc_classifieds_paid_mode() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select value = 'true'::jsonb from public.app_config where key = 'classified_payment_enabled'), false);
$$;
revoke execute on function public.pc_classifieds_paid_mode() from public, anon;
grant execute on function public.pc_classifieds_paid_mode() to authenticated;

create or replace function public.pc_classifieds_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_me uuid := auth.uid(); v_admin boolean; v_prices jsonb; v_paid boolean := public.pc_classifieds_paid_mode();
begin
  if v_me is null then return new; end if;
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
      if new.payment_method is null then
        raise exception 'Escolha a forma de pagamento.' using errcode = 'P0001';
      end if;
      new.status := 'pending_payment'; new.payment_status := 'pending';
      new.starts_at := null; new.expires_at := null;
      select value into v_prices from public.app_config where key = 'classified_prices';
      new.plan_price := nullif(v_prices ->> new.duration_days::text, '')::numeric;
    else
      -- gratuito: já entra no ar
      new.status := 'active'; new.payment_status := 'waived'; new.payment_method := null; new.plan_price := null;
      new.starts_at := now(); new.expires_at := now() + make_interval(days => new.duration_days);
    end if;
    return new;
  end if;
  -- UPDATE
  new.author_id := old.author_id; new.created_at := old.created_at; new.views := old.views;
  if not v_admin then
    new.payment_status := old.payment_status; new.plan_price := old.plan_price;
    new.starts_at := old.starts_at; new.expires_at := old.expires_at; new.moderation_reason := old.moderation_reason;
    if new.status = 'removed' then null; else new.status := old.status; end if;
    if old.status <> 'pending_payment' then
      new.duration_days := old.duration_days; new.payment_method := old.payment_method;
    else
      select value into v_prices from public.app_config where key = 'classified_prices';
      new.plan_price := nullif(v_prices ->> new.duration_days::text, '')::numeric;
    end if;
  end if;
  return new;
end $$;

create or replace function public.pc_classifieds_notify() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into public.notifications(user_id, title, message, action_url, action_label)
    select u.id,
           case when new.status = 'active' then '🎯 Novo anúncio publicado' else '🎯 Novo anúncio aguardando pagamento' end,
           left(new.title || ' — ' || new.duration_days || ' dias', 300), 'promocity://admin', 'Ver'
      from public.users u where u.is_admin and u.id <> new.author_id;
  elsif new.status is distinct from old.status then
    if new.status = 'active' then
      insert into public.notifications(user_id, title, message, action_url, action_label)
      values (new.author_id, '🎯 Seu anúncio está no ar!', left(new.title || ' — até ' || to_char(new.expires_at at time zone 'America/Sao_Paulo', 'DD/MM'), 300), 'promocity://classifieds', 'Ver');
    elsif new.status = 'rejected' then
      insert into public.notifications(user_id, title, message, action_url, action_label)
      values (new.author_id, 'Seu anúncio não foi aprovado', left(new.title || coalesce(' — ' || nullif(new.moderation_reason,''), ''), 300), 'promocity://classifieds', 'Ver');
    elsif new.status = 'removed' and public.pc_am_admin() and new.author_id <> auth.uid() then
      insert into public.notifications(user_id, title, message, action_url, action_label)
      values (new.author_id, 'Seu anúncio foi removido', left(new.title || coalesce(' — ' || nullif(new.moderation_reason,''), ''), 300), 'promocity://classifieds', 'Ver');
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.pc_classifieds_guard() from public, anon, authenticated;
revoke execute on function public.pc_classifieds_notify() from public, anon, authenticated;
