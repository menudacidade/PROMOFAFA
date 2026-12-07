-- Migração aplicada em produção como "pc_10_classificados" (2026-12-07)
-- Classificados de Ivaí (desapego): qualquer usuário anuncia; vai ao ar após pagamento confirmado.
create table if not exists public.classifieds (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 3 and 80),
  description text not null check (char_length(btrim(description)) between 10 and 2000),
  category text not null check (category in ('vehicles','real_estate','appliances','furniture','electronics','fashion','other')),
  condition text not null check (condition in ('new','like_new','used_good','used_marks','for_parts')),
  price numeric(12,2) check (price is null or (price >= 0 and price <= 99999999)),
  negotiable boolean not null default false,
  accepts_trade boolean not null default false,
  images text[] not null default '{}' check (cardinality(images) between 1 and 5),
  location text check (location is null or char_length(location) <= 120),
  whatsapp text check (whatsapp is null or whatsapp ~ '^[0-9]{10,13}$'),
  duration_days int not null check (duration_days in (7,14,21,30)),
  plan_price numeric(10,2),
  payment_method text not null check (payment_method in ('pix','credit_card','debit_card','cash')),
  payment_status text not null default 'pending' check (payment_status in ('pending','paid','waived','refunded')),
  status text not null default 'pending_payment' check (status in ('pending_payment','active','expired','removed','rejected')),
  moderation_reason text,
  starts_at timestamptz,
  expires_at timestamptz,
  views int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists classifieds_public_idx on public.classifieds (status, expires_at desc);
create index if not exists classifieds_author_idx on public.classifieds (author_id, created_at desc);

alter table public.classifieds enable row level security;
create policy classifieds_select on public.classifieds for select
  using ((status = 'active' and expires_at > now()) or author_id = (select auth.uid()) or public.pc_am_admin());
create policy classifieds_insert on public.classifieds for insert to authenticated
  with check (author_id = (select auth.uid()));
create policy classifieds_update on public.classifieds for update to authenticated
  using (author_id = (select auth.uid()) or public.pc_am_admin())
  with check (author_id = (select auth.uid()) or public.pc_am_admin());
create policy classifieds_delete on public.classifieds for delete to authenticated
  using (author_id = (select auth.uid()) or public.pc_am_admin());
grant select on public.classifieds to anon, authenticated;
grant insert, update, delete on public.classifieds to authenticated;

-- Preços dos planos (null = a definir) e controle de pagamento
insert into public.app_config(key, value) values
  ('classified_prices', '{"7": null, "14": null, "21": null, "30": null}'::jsonb),
  ('classified_payment_enabled', 'false'::jsonb)
on conflict (key) do nothing;

-- Regras no servidor: status/pagamento/datas só mudam pelo admin
create or replace function public.pc_classifieds_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_me uuid := auth.uid(); v_admin boolean; v_prices jsonb;
begin
  if v_me is null then return new; end if;
  v_admin := public.pc_is_admin(v_me);
  new.updated_at := now();
  new.title := btrim(new.title); new.description := btrim(new.description);
  if tg_op = 'INSERT' then
    new.author_id := v_me;
    new.status := 'pending_payment'; new.payment_status := 'pending';
    new.starts_at := null; new.expires_at := null; new.views := 0; new.moderation_reason := null;
    new.created_at := now();
    select value into v_prices from public.app_config where key = 'classified_prices';
    new.plan_price := nullif(v_prices ->> new.duration_days::text, '')::numeric;
    if (select count(*) from public.classifieds where author_id = v_me and created_at > now() - interval '24 hours') >= 5 then
      raise exception 'Limite de 5 anúncios por dia atingido.' using errcode = 'P0001';
    end if;
    if (select count(*) from public.classifieds where author_id = v_me
          and (status = 'pending_payment' or (status = 'active' and expires_at > now()))) >= 10 then
      raise exception 'Você já tem 10 anúncios abertos. Remova algum para anunciar outro.' using errcode = 'P0001';
    end if;
    return new;
  end if;
  -- UPDATE
  new.author_id := old.author_id; new.created_at := old.created_at; new.views := old.views;
  if not v_admin then
    new.payment_status := old.payment_status; new.plan_price := old.plan_price;
    new.starts_at := old.starts_at; new.expires_at := old.expires_at; new.moderation_reason := old.moderation_reason;
    -- o dono só pode retirar o anúncio do ar
    if new.status = 'removed' then null; else new.status := old.status; end if;
    -- plano e forma de pagamento só mudam enquanto aguarda pagamento
    if old.status <> 'pending_payment' then
      new.duration_days := old.duration_days; new.payment_method := old.payment_method;
    else
      select value into v_prices from public.app_config where key = 'classified_prices';
      new.plan_price := nullif(v_prices ->> new.duration_days::text, '')::numeric;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_classifieds_guard on public.classifieds;
create trigger trg_classifieds_guard before insert or update on public.classifieds
for each row execute function public.pc_classifieds_guard();

-- Notificações: admins sabem de anúncio novo; autor sabe quando entra no ar ou é recusado
create or replace function public.pc_classifieds_notify() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into public.notifications(user_id, title, message, action_url, action_label)
    select u.id, '🎯 Novo anúncio aguardando pagamento', left(new.title || ' — ' || new.duration_days || ' dias', 300), 'promocity://admin', 'Ver'
      from public.users u where u.is_admin and u.id <> new.author_id;
  elsif new.status is distinct from old.status then
    if new.status = 'active' then
      insert into public.notifications(user_id, title, message, action_url, action_label)
      values (new.author_id, '🎯 Seu anúncio está no ar!', left(new.title || ' — até ' || to_char(new.expires_at at time zone 'America/Sao_Paulo', 'DD/MM'), 300), 'promocity://classifieds', 'Ver');
    elsif new.status = 'rejected' then
      insert into public.notifications(user_id, title, message, action_url, action_label)
      values (new.author_id, 'Seu anúncio não foi aprovado', left(new.title || coalesce(' — ' || nullif(new.moderation_reason,''), ''), 300), 'promocity://classifieds', 'Ver');
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_classifieds_notify on public.classifieds;
create trigger trg_classifieds_notify after insert or update on public.classifieds
for each row execute function public.pc_classifieds_notify();

-- Ação do admin: confirmar pagamento (entra no ar), recusar ou remover
create or replace function public.admin_set_classified(p_id uuid, p_action text, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.pc_am_admin() then raise exception 'Apenas administradores' using errcode='42501'; end if;
  if p_action = 'confirm_payment' or p_action = 'waive' then
    update public.classifieds
       set status = 'active', payment_status = case when p_action = 'waive' then 'waived' else 'paid' end,
           starts_at = now(), expires_at = now() + make_interval(days => duration_days), moderation_reason = null
     where id = p_id and status in ('pending_payment','rejected');
  elsif p_action = 'reject' then
    update public.classifieds set status = 'rejected', moderation_reason = left(p_reason, 300) where id = p_id;
  elsif p_action = 'remove' then
    update public.classifieds set status = 'removed', moderation_reason = left(p_reason, 300) where id = p_id;
  else
    raise exception 'Ação inválida' using errcode='22023';
  end if;
end $$;

-- Contador de visualizações (público, só incrementa anúncios ativos)
create or replace function public.classified_view(p_id uuid) returns void
language sql security definer set search_path = public as $$
  update public.classifieds set views = views + 1 where id = p_id and status = 'active' and expires_at > now();
$$;

revoke execute on function public.pc_classifieds_guard() from public, anon, authenticated;
revoke execute on function public.pc_classifieds_notify() from public, anon, authenticated;
revoke execute on function public.admin_set_classified(uuid, text, text) from public, anon;
grant execute on function public.admin_set_classified(uuid, text, text) to authenticated;
grant execute on function public.classified_view(uuid) to anon, authenticated;
