-- PromoAppIvaí — Migração 03: compatibilidade dos RPCs de curtida
-- O contador likes_count é mantido pelo trigger trg_likes_counter (migração 01).
-- Estes RPCs não alteram mais nada: só retornam a contagem atual (evita inflar likes
-- e mantém versões antigas do front funcionando durante o deploy).
create or replace function public.increment_likes(promo_id bigint)
returns integer language sql stable security definer set search_path = public as $$
  select coalesce((select likes_count from public.promotions where id = promo_id), 0)
$$;
create or replace function public.decrement_likes(promo_id bigint)
returns integer language sql stable security definer set search_path = public as $$
  select coalesce((select likes_count from public.promotions where id = promo_id), 0)
$$;
grant execute on function public.increment_likes(bigint), public.decrement_likes(bigint) to authenticated;
