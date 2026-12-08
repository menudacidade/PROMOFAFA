-- Notificações na barra do celular (Web Push padrão, sem serviço de terceiros).
-- Fluxo: qualquer linha nova em public.notifications -> trigger (por comando) ->
--        pg_net chama a Edge Function "web-push" -> envia para os aparelhos do usuário.
-- Segredos (chave VAPID privada e segredo do gatilho) ficam no Supabase Vault,
-- gerados no próprio servidor: nunca aparecem no código nem no repositório.

create extension if not exists pg_net;

-- Aparelhos inscritos (um por navegador/celular)
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique check (endpoint ~ '^https://' and char_length(endpoint) <= 1000),
  p256dh text not null check (char_length(p256dh) between 40 and 200),
  auth text not null check (char_length(auth) between 10 and 100),
  user_agent text check (user_agent is null or char_length(user_agent) <= 300),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
-- Sem acesso direto pela API: só pelas funções abaixo
revoke all on public.push_subscriptions from anon, authenticated;

-- Segredo do gatilho (aleatório, gerado aqui)
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'push_hook_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'push_hook_secret', 'Autentica o gatilho de push -> Edge Function web-push');
  end if;
end $$;

-- Inscreve/atualiza o aparelho do usuário logado
create or replace function public.push_subscribe(p_endpoint text, p_p256dh text, p_auth text, p_user_agent text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_me uuid := auth.uid();
begin
  if v_me is null then raise exception 'Faça login' using errcode = '42501'; end if;
  insert into public.push_subscriptions(user_id, endpoint, p256dh, auth, user_agent)
  values (v_me, p_endpoint, p_p256dh, p_auth, left(p_user_agent, 300))
  on conflict (endpoint) do update
    set user_id = v_me, p256dh = excluded.p256dh, auth = excluded.auth,
        user_agent = excluded.user_agent, last_seen_at = now();
  -- limite de aparelhos por pessoa
  delete from public.push_subscriptions where user_id = v_me and id in (
    select id from public.push_subscriptions where user_id = v_me order by last_seen_at desc offset 10);
end $$;

create or replace function public.push_unsubscribe(p_endpoint text)
returns void language sql security definer set search_path = public as $$
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
$$;

-- Chave pública VAPID (pública por natureza; o app precisa dela para inscrever)
create or replace function public.push_public_key()
returns text language sql stable security definer set search_path = public as $$
  select (decrypted_secret::jsonb ->> 'publicKey') from vault.decrypted_secrets where name = 'push_vapid' limit 1;
$$;

-- Só a Edge Function (service_role) lê a configuração completa
create or replace function public.pc_push_server_config()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'hook_secret', (select decrypted_secret from vault.decrypted_secrets where name = 'push_hook_secret' limit 1),
    'vapid', (select decrypted_secret::jsonb from vault.decrypted_secrets where name = 'push_vapid' limit 1));
$$;

-- A Edge Function grava o par VAPID que ela mesma gerou (uma única vez)
create or replace function public.pc_push_store_vapid(p_public text, p_private_jwk text)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from vault.secrets where name = 'push_vapid') then return false; end if;
  perform vault.create_secret(jsonb_build_object('publicKey', p_public, 'privateJwk', p_private_jwk)::text, 'push_vapid', 'Par VAPID do Web Push');
  return true;
end $$;

-- Assinaturas dos usuários (para a Edge Function, em lotes)
create or replace function public.pc_push_targets(p_user_ids uuid[])
returns table(user_id uuid, endpoint text, p256dh text, auth text)
language sql stable security definer set search_path = public as $$
  select s.user_id, s.endpoint, s.p256dh, s.auth from public.push_subscriptions s where s.user_id = any(p_user_ids);
$$;

create or replace function public.pc_push_drop(p_endpoints text[])
returns void language sql security definer set search_path = public as $$
  delete from public.push_subscriptions where endpoint = any(p_endpoints);
$$;

revoke execute on function public.push_subscribe(text, text, text, text) from public, anon;
grant execute on function public.push_subscribe(text, text, text, text) to authenticated;
revoke execute on function public.push_unsubscribe(text) from public, anon;
grant execute on function public.push_unsubscribe(text) to authenticated;
grant execute on function public.push_public_key() to anon, authenticated;
revoke execute on function public.pc_push_server_config() from public, anon, authenticated;
revoke execute on function public.pc_push_store_vapid(text, text) from public, anon, authenticated;
revoke execute on function public.pc_push_targets(uuid[]) from public, anon, authenticated;
revoke execute on function public.pc_push_drop(text[]) from public, anon, authenticated;
grant execute on function public.pc_push_server_config() to service_role;
grant execute on function public.pc_push_store_vapid(text, text) to service_role;
grant execute on function public.pc_push_targets(uuid[]) to service_role;
grant execute on function public.pc_push_drop(text[]) to service_role;

-- Gatilho: um único POST por comando (ex.: 1 promoção -> até 2000 notificações -> 1 chamada)
create or replace function public.pc_notifications_push() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_batches jsonb; v_secret text;
begin
  select jsonb_agg(jsonb_build_object('user_ids', g.ids, 'title', g.title, 'body', g.message, 'url', g.action_url))
    into v_batches
    from (
      select n.title, n.message, n.action_url, array_agg(distinct n.user_id) ids
        from new_rows n
       where exists (select 1 from public.push_subscriptions s where s.user_id = n.user_id)
       group by n.title, n.message, n.action_url
    ) g;
  if v_batches is null then return null; end if;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'push_hook_secret' limit 1;
  if v_secret is null then return null; end if;
  perform net.http_post(
    url := 'https://oaxeiiuxkcsdxxzsyvyj.supabase.co/functions/v1/web-push',
    body := jsonb_build_object('batches', v_batches),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', v_secret),
    timeout_milliseconds := 8000);
  return null;
exception when others then
  return null; -- push nunca impede a notificação no app
end $$;
revoke execute on function public.pc_notifications_push() from public, anon, authenticated;
drop trigger if exists trg_notifications_push on public.notifications;
create trigger trg_notifications_push after insert on public.notifications
  referencing new table as new_rows
  for each statement execute function public.pc_notifications_push();

-- Eventos: todos recebem (admins continuam com o aviso de moderação)
create or replace function public.pc_events_notify() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into public.notifications(user_id, title, message, action_url, action_label)
    select u.id, '📅 Novo evento publicado', left('Novo evento: ' || new.name, 300), 'promocity://admin', 'Ver'
      from public.users u where u.is_admin and u.id <> new.author_id;
    if new.status = 'approved' then
      insert into public.notifications(user_id, title, message, action_url, action_label)
      select u.id, '📅 Novo evento em Ivaí',
             left(new.name || ' — ' || to_char(new.event_date, 'DD/MM') || coalesce(' às ' || left(new.event_time::text, 5), '') || coalesce(' · ' || nullif(new.place, ''), ''), 300),
             'promocity://events', 'Ver eventos'
        from public.users u
       where u.id <> new.author_id and not coalesce(u.is_admin, false)
       order by u.created_at desc limit 2000;
    end if;
  elsif new.status is distinct from old.status and new.status in ('rejected','removed')
        and new.moderated_by is not null and new.moderated_by <> new.author_id then
    insert into public.notifications(user_id, title, message, action_url, action_label)
    values (new.author_id, 'Seu evento foi removido',
            left(new.name || coalesce(' — ' || nullif(new.moderation_reason,''), ''), 300),
            'promocity://events', 'Ver eventos');
  end if;
  return new;
end $$;

-- Classificados: quando o anúncio entra no ar, todos recebem
create or replace function public.pc_classifieds_notify() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_went_live boolean;
begin
  v_went_live := new.status = 'active' and (tg_op = 'INSERT' or old.status is distinct from 'active');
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
revoke execute on function public.pc_events_notify() from public, anon, authenticated;
revoke execute on function public.pc_classifieds_notify() from public, anon, authenticated;
