-- pc_19_motoboys_contato: entregas simplificadas
--  - o app não intermedia mais pedidos de entrega (taxa, etapas, pagamento): ficam DESLIGADOS
--    (tabelas e dados preservados; religa com app_config.delivery_orders_enabled = true)
--  - "Motoboys de Ivaí": lista dos motoboys aprovados pelo admin, com WhatsApp e "Disponível agora";
--    valor e pagamento são combinados direto com o motoboy

insert into public.app_config(key, value) values ('delivery_orders_enabled', 'false'::jsonb)
on conflict (key) do update set value = excluded.value, updated_at = now();

-- Recado do motoboy (ex.: "Atendo cidade e interior · Pix ou dinheiro")
alter table public.users add column if not exists motoboy_bio text;
alter table public.users drop constraint if exists users_motoboy_bio_check;
alter table public.users add constraint users_motoboy_bio_check check (motoboy_bio is null or char_length(motoboy_bio) <= 140);

-- Pedidos de entrega desligados no servidor
create or replace function public.pc_delivery_requires_courier()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is null then return new; end if;
  if not coalesce((select value = 'true'::jsonb from public.app_config where key = 'delivery_orders_enabled'), false) then
    raise exception 'ENTREGA_DESLIGADA: Combine a entrega direto com a loja pelo WhatsApp.' using errcode = 'P0001';
  end if;
  if public.pc_available_motoboys_count() = 0 then
    raise exception 'SEM_MOTOBOY: Entrega pelo PromoAppIvaí ainda não disponível no momento.' using errcode = 'P0001';
  end if;
  return new;
end $$;

-- Lista pública (para quem está logado) dos motoboys aprovados
create or replace function public.list_motoboys()
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select coalesce(jsonb_agg(m order by m.available_now desc, m.name), '[]'::jsonb)
  from (
    select u.id, coalesce(nullif(btrim(u.name), ''), 'Motoboy') as name, u.avatar_url,
           u.motoboy_vehicle as vehicle, u.phone, u.motoboy_bio as bio,
           (u.motoboy_available and u.motoboy_updated_at > now() - interval '12 hours') as available_now
      from public.users u
     where u.is_motoboy and u.motoboy_status = 'aprovado' and coalesce(u.phone, '') <> ''
  ) m
$$;
revoke all on function public.list_motoboys() from public, anon;
grant execute on function public.list_motoboys() to authenticated;
