-- Aplicada em produção como pc_07_store_categories.
-- Categorias próprias de cada loja (nome + imagem opcional) e vínculo com produtos.
create table if not exists public.store_categories (
  id uuid primary key default gen_random_uuid(),
  merchant_user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 40),
  image_url text check (image_url is null or image_url ~ '^https://'),
  position int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists store_categories_merchant_name_uq on public.store_categories (merchant_user_id, lower(btrim(name)));
create index if not exists store_categories_merchant_idx on public.store_categories (merchant_user_id, position);

alter table public.store_categories enable row level security;
create policy store_categories_public_read on public.store_categories for select using (true);
create policy store_categories_owner_insert on public.store_categories for insert to authenticated with check ((select auth.uid()) = merchant_user_id);
create policy store_categories_owner_update on public.store_categories for update to authenticated using ((select auth.uid()) = merchant_user_id) with check ((select auth.uid()) = merchant_user_id);
create policy store_categories_owner_delete on public.store_categories for delete to authenticated using ((select auth.uid()) = merchant_user_id);

create or replace function public.pc_store_categories_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if (select count(*) from public.store_categories where merchant_user_id = new.merchant_user_id) >= 30 then
      raise exception 'Limite de 30 categorias por loja atingido';
    end if;
  end if;
  new.name := btrim(new.name);
  new.updated_at := now();
  return new;
end $$;
create trigger trg_store_categories_guard before insert or update on public.store_categories
for each row execute function public.pc_store_categories_guard();

alter table public.merchant_highlights add column if not exists category_id uuid references public.store_categories(id) on delete set null;
create index if not exists merchant_highlights_category_idx on public.merchant_highlights (category_id);

create or replace function public.pc_highlight_category_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.category_id is not null and not exists (
    select 1 from public.store_categories c where c.id = new.category_id and c.merchant_user_id = new.merchant_user_id
  ) then
    raise exception 'Categoria inválida para esta loja';
  end if;
  return new;
end $$;
create trigger trg_highlight_category_guard before insert or update of category_id on public.merchant_highlights
for each row execute function public.pc_highlight_category_guard();

grant select on public.store_categories to anon, authenticated;
grant insert, update, delete on public.store_categories to authenticated;
revoke execute on function public.pc_store_categories_guard() from anon, authenticated, public;
revoke execute on function public.pc_highlight_category_guard() from anon, authenticated, public;
