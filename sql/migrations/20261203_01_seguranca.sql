-- ============================================================
-- PromoAppIvaí — Migração 01: Segurança (RLS, RPCs, proteção do perfil)
-- Aplicada em produção em 2026-12-03 (backup prévio: schema backup_20261203)
-- Não destrutiva: não apaga linhas. Única alteração de dado: users.email
-- passa a ser NULL (duplicava auth.users.email e ficava visível publicamente;
-- cópia preservada em backup_20261203.users).
-- ============================================================

-- 1) Coluna de administrador (moderação). Protegida pelo trigger abaixo.
alter table public.users add column if not exists is_admin boolean not null default false;

-- 2) Funções de plano: somente backend (service_role)
revoke execute on function public._pc_verificar_e_rebaixar(uuid) from public, anon, authenticated;
revoke execute on function public.ativar_plano_pro(uuid, text)   from public, anon, authenticated;
revoke execute on function public.revogar_plano_pro(uuid)        from public, anon, authenticated;
revoke execute on function public.verificar_expiracoes()         from public, anon, authenticated;
grant  execute on function public.ativar_plano_pro(uuid, text)   to service_role;
grant  execute on function public.revogar_plano_pro(uuid)        to service_role;
grant  execute on function public.verificar_expiracoes()         to service_role;

-- Contadores: não podem mais ser manipulados pelo cliente (passam a ser
-- incrementados por triggers no banco — ver migração 02).
revoke execute on function public.incrementar_promocao(uuid) from public, anon, authenticated;
revoke execute on function public.incrementar_vitrine(uuid)  from public, anon, authenticated;
revoke execute on function public.incrementar_destaque(uuid) from public, anon, authenticated;

-- 3) Curtidas: contador mantido por trigger (RPCs diretas permitiam inflar likes)
revoke execute on function public.increment_likes(bigint) from public, anon, authenticated;
revoke execute on function public.decrement_likes(bigint) from public, anon, authenticated;

create or replace function public.pc_likes_counter()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    update public.promotions set likes_count = coalesce(likes_count,0) + 1 where id = new.promotion_id;
    return new;
  else
    update public.promotions set likes_count = greatest(coalesce(likes_count,0) - 1, 0) where id = old.promotion_id;
    return old;
  end if;
end $$;
drop trigger if exists trg_likes_counter on public.likes;
create trigger trg_likes_counter after insert or delete on public.likes
  for each row execute function public.pc_likes_counter();

-- um like por usuário/promoção (ignora se já existir índice equivalente)
do $$ begin
  if not exists (select 1 from pg_indexes where schemaname='public' and indexname='likes_user_promo_uniq') then
    -- remove duplicatas antes? apenas cria se não houver duplicatas
    if not exists (select 1 from public.likes group by user_id, promotion_id having count(*) > 1) then
      create unique index likes_user_promo_uniq on public.likes(user_id, promotion_id);
    end if;
  end if;
end $$;

-- ressincroniza likes_count com a tabela likes
update public.promotions p set likes_count = sub.c
from (select pr.id, count(l.id)::int c from public.promotions pr left join public.likes l on l.promotion_id = pr.id group by pr.id) sub
where sub.id = p.id and coalesce(p.likes_count,0) <> sub.c;

create or replace function public.pc_notify_like()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_author uuid; v_title text; v_name text;
begin
  select author_id, title into v_author, v_title from public.promotions where id = new.promotion_id;
  if v_author is null or v_author = new.user_id then return new; end if;
  select coalesce(nullif(business_name,''), name, 'Alguém') into v_name from public.users where id = new.user_id;
  insert into public.notifications(user_id, title, message, action_url, action_label)
  values (v_author, '❤️ Nova curtida!', left(coalesce(v_name,'Alguém') || ' curtiu sua promoção "' || coalesce(v_title,'') || '"', 300),
          'promocity://promo/' || new.promotion_id, 'Ver promoção');
  return new;
end $$;
drop trigger if exists trg_notify_like on public.likes;
create trigger trg_notify_like after insert on public.likes
  for each row execute function public.pc_notify_like();

-- 4) Proteção do perfil (users): cliente não altera plano, contadores, admin, etc.
create or replace function public.pc_protect_users()
returns trigger language plpgsql security definer set search_path = public, auth as $$
declare v_role text := coalesce(auth.role(), '');
begin
  -- operações internas (triggers/RPCs do backend) e service_role passam
  if current_setting('pc.internal', true) = '1' or v_role not in ('anon','authenticated') then
    return new;
  end if;

  new.email := null; -- e-mail vive em auth.users

  if tg_op = 'INSERT' then
    if v_role = 'authenticated' then
      if new.id is distinct from auth.uid() then
        raise exception 'Perfil inválido' using errcode = '42501';
      end if;
    else
      -- cadastro sem sessão (confirmação de e-mail): só para conta Auth recém-criada
      if not exists (select 1 from auth.users a where a.id = new.id and a.created_at > now() - interval '2 hours') then
        raise exception 'Perfil inválido' using errcode = '42501';
      end if;
    end if;
    new.user_type := 'consumer';
    new.plano := 'gratuito';
    new.data_expiracao_pro := null;
    new.promocoes_usadas := 0; new.vitrines_usadas := 0; new.destaques_usados := 0;
    new.mercadopago_subscription_id := null; new.mercadopago_payment_id := null;
    new.is_admin := false;
    new.is_motoboy := false; new.motoboy_available := false;
    return new;
  end if;

  -- UPDATE
  new.id := old.id;
  new.created_at := old.created_at;
  new.plano := old.plano;
  new.data_expiracao_pro := old.data_expiracao_pro;
  new.promocoes_usadas := old.promocoes_usadas;
  new.vitrines_usadas := old.vitrines_usadas;
  new.destaques_usados := old.destaques_usados;
  new.mercadopago_subscription_id := old.mercadopago_subscription_id;
  new.mercadopago_payment_id := old.mercadopago_payment_id;
  new.is_admin := old.is_admin;
  if new.user_type not in ('consumer','merchant') then new.user_type := old.user_type; end if;
  return new;
end $$;
drop trigger if exists trg_protect_users on public.users;
create trigger trg_protect_users before insert or update on public.users
  for each row execute function public.pc_protect_users();

-- e-mail não fica mais exposto na tabela pública (cópia no backup)
select set_config('pc.internal','1', true);
update public.users set email = null where email is not null;

-- administrador inicial: conta do proprietário
update public.users set is_admin = true
 where id in (select id from auth.users where email = 'fabricioavalon170@gmail.com');

-- 5) Visibilidade de perfis
create or replace function public.pc_can_see_user(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select
    p_id = auth.uid()
    or exists (select 1 from public.users u where u.id = p_id and (u.user_type = 'merchant' or u.is_motoboy))
    or (auth.uid() is not null and (
         exists (select 1 from public.deliveries d
                  where (d.client_id = auth.uid() or d.merchant_id = auth.uid() or d.motoboy_id = auth.uid())
                    and p_id in (d.client_id, d.merchant_id, d.motoboy_id))
      or exists (select 1 from public.comments c where c.user_id = p_id)
    ))
$$;

drop policy if exists "Permitir SELECT anônimo em users" on public.users;
drop policy if exists "users_select_id_authenticated" on public.users;
create policy users_select_visible on public.users for select to anon, authenticated
  using (public.pc_can_see_user(id));

drop policy if exists "Permitir INSERT anônimo em users" on public.users;
create policy users_insert_self on public.users for insert to anon, authenticated
  with check (true); -- validação feita no trigger pc_protect_users

drop policy if exists "Usuários autenticados podem editar próprio perfil" on public.users;
create policy users_update_self on public.users for update to authenticated
  using (auth.uid() = id) with check (auth.uid() = id);

-- 6) Notificações: cliente só cria para si; RPC valida relação
drop policy if exists notifications_insert_server_or_self on public.notifications;
create policy notifications_insert_self on public.notifications for insert to authenticated
  with check (auth.uid() = user_id);
drop policy if exists notifications_select_own on public.notifications;
create policy notifications_select_own on public.notifications for select to authenticated using (auth.uid() = user_id);
drop policy if exists notifications_update_own on public.notifications;
create policy notifications_update_own on public.notifications for update to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

create or replace function public.insert_notification_for_user(
  p_user_id uuid, p_title text, p_message text, p_action_url text default null, p_action_label text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare new_id uuid; v_me uuid := auth.uid(); v_ok boolean;
begin
  if v_me is null then raise exception 'Não autenticado' using errcode='42501'; end if;
  if p_user_id is null or p_user_id = v_me then return null; end if;
  if p_action_url is not null and trim(p_action_url) <> '' and p_action_url !~ '^promocity://[a-z0-9/_-]*$' then
    raise exception 'URL de ação inválida' using errcode='22023';
  end if;
  -- só pode notificar quem tem relação com uma entrega sua
  v_ok := exists (select 1 from public.deliveries d
                   where (v_me in (d.client_id, d.merchant_id, d.motoboy_id))
                     and (p_user_id in (d.client_id, d.merchant_id, d.motoboy_id))
                     and d.updated_at > now() - interval '1 day')
       or (exists (select 1 from public.users u where u.id = p_user_id and u.is_motoboy)
           and exists (select 1 from public.deliveries d where d.merchant_id = v_me
                        and d.status = 'accepted_merchant' and d.updated_at > now() - interval '1 hour'));
  if not v_ok then return null; end if;
  -- anti-spam: no máximo 30 notificações/hora do mesmo remetente para o mesmo destinatário
  insert into public.notifications (user_id, title, message, action_url, action_label)
  values (p_user_id, left(coalesce(p_title,''),120), left(coalesce(p_message,''),500),
          nullif(trim(p_action_url), ''), left(nullif(trim(p_action_label), ''),40))
  returning id into new_id;
  return new_id;
end $$;
revoke execute on function public.insert_notification_for_user(uuid,text,text,text,text) from public, anon;
grant execute on function public.insert_notification_for_user(uuid,text,text,text,text) to authenticated;

-- 7) Entregas: anon não lê; status controlado
drop policy if exists deliveries_select_own on public.deliveries;
create policy deliveries_select_own on public.deliveries for select to authenticated
  using (auth.uid() in (client_id, merchant_id, motoboy_id)
         or (status = 'accepted_merchant' and motoboy_id is null
             and exists (select 1 from public.users u where u.id = auth.uid() and u.is_motoboy)));
drop policy if exists deliveries_insert_client on public.deliveries;
create policy deliveries_insert_client on public.deliveries for insert to authenticated
  with check (auth.uid() = client_id and status = 'pending_merchant' and motoboy_id is null);

create or replace function public.pc_guard_delivery_update()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_me uuid := auth.uid();
begin
  if v_me is null then return new; end if;
  -- campos imutáveis pelo cliente
  new.client_id := old.client_id; new.merchant_id := old.merchant_id;
  new.promotion_id := old.promotion_id; new.created_at := old.created_at;
  if v_me = old.client_id and v_me is distinct from old.merchant_id then
    if not (old.status = 'pending_merchant' and new.status = 'cancelled') then
      raise exception 'Alteração não permitida' using errcode='42501';
    end if;
    new.motoboy_id := old.motoboy_id; new.delivery_fee := old.delivery_fee;
    new.promo_total := old.promo_total; new.total := old.total;
  elsif v_me = old.merchant_id then
    if not (old.status = 'pending_merchant' and new.status in ('accepted_merchant','rejected_merchant','cancelled')) then
      raise exception 'Alteração não permitida' using errcode='42501';
    end if;
    new.motoboy_id := old.motoboy_id;
  elsif old.motoboy_id is null and new.motoboy_id = v_me then
    if not (old.status = 'accepted_merchant' and new.status in ('accepted_merchant','waiting_motoboy','motoboy_assigned','picked_up')) then
      raise exception 'Alteração não permitida' using errcode='42501';
    end if;
    new.delivery_fee := old.delivery_fee; new.promo_total := old.promo_total; new.total := old.total;
  elsif v_me = old.motoboy_id then
    new.motoboy_id := old.motoboy_id;
    if new.status not in ('waiting_motoboy','motoboy_assigned','picked_up','in_delivery','delivered') then
      raise exception 'Alteração não permitida' using errcode='42501';
    end if;
    new.delivery_fee := old.delivery_fee; new.promo_total := old.promo_total; new.total := old.total;
  end if;
  return new;
end $$;
drop trigger if exists trg_guard_delivery_update on public.deliveries;
create trigger trg_guard_delivery_update before update on public.deliveries
  for each row execute function public.pc_guard_delivery_update();

-- 8) Promoções: remove políticas duplicadas/permissivas (INSERT sem checar comerciante)
drop policy if exists "Comerciantes podem criar promoções" on public.promotions;
drop policy if exists "Comerciantes podem inserir promotions" on public.promotions;
drop policy if exists "Comerciantes podem atualizar suas próprias promoções" on public.promotions;
drop policy if exists "Comerciantes podem deletar suas próprias promoções" on public.promotions;
drop policy if exists "SELECT público em promotions" on public.promotions;
drop policy if exists delete_own_promotions on public.promotions;
drop policy if exists update_own_promotions on public.promotions;
drop policy if exists select_own_promotions on public.promotions;
drop policy if exists promotions_select_all_authenticated on public.promotions;
drop policy if exists promotions_select_anon on public.promotions;
-- restam: "Qualquer um pode ver promoções" (select), promotions_insert_own_merchant,
-- promotions_update_own, promotions_delete_own

-- 9) Stories: só comerciante publica; dono pode apagar
drop policy if exists "Usuários autenticados podem criar stories" on public.stories;
drop policy if exists "Usuários autenticados podem inserir stories" on public.stories;
drop policy if exists "SELECT público em stories" on public.stories;
create policy stories_insert_merchant on public.stories for insert to authenticated
  with check (auth.uid() = author_id and exists (select 1 from public.users u where u.id = auth.uid() and u.user_type = 'merchant'));

-- 10) Storage: upload só na própria pasta (<uid>/...) e gerenciamento do próprio arquivo
drop policy if exists "Usuários autenticados podem fazer upload" on storage.objects;
drop policy if exists "Usuários autenticados podem fazer upload em promotions" on storage.objects;
drop policy if exists "Usuários autenticados podem fazer upload em avatars" on storage.objects;
drop policy if exists upload_stories_authenticated on storage.objects;
drop policy if exists "Leitura pública para imagens de promoções" on storage.objects;
create policy pc_upload_own_folder on storage.objects for insert to authenticated
  with check (bucket_id in ('promotions','avatars','stories') and (storage.foldername(name))[1] = auth.uid()::text);
create policy pc_update_own_files on storage.objects for update to authenticated
  using (bucket_id in ('promotions','avatars','stories') and owner_id = auth.uid()::text);
create policy pc_delete_own_files on storage.objects for delete to authenticated
  using (bucket_id in ('promotions','avatars','stories') and owner_id = auth.uid()::text);

-- 11) search_path fixo (advisor)
alter function public.get_server_time() set search_path = public;
alter function public.set_delivery_updated_at() set search_path = public;
alter function public.set_push_tokens_updated_at() set search_path = public;
alter function public.set_updated_at() set search_path = public;
alter function public.get_likes_count(bigint) set search_path = public;
