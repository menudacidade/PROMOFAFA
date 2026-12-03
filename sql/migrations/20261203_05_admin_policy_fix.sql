-- PromoAppIvaí — Migração 05: função sem parâmetro para checar admin nas policies
-- (anon precisa poder avaliar a policy de eventos; não expõe quem é admin)
create or replace function public.pc_am_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and coalesce((select is_admin from public.users where id = auth.uid()), false)
$$;
grant execute on function public.pc_am_admin() to anon, authenticated;
revoke execute on function public.pc_is_admin(uuid) from authenticated;

drop policy if exists events_select_public on public.events;
create policy events_select_public on public.events for select to anon, authenticated
  using ((status = 'approved' and public.pc_event_is_current(event_date))
         or author_id = auth.uid() or public.pc_am_admin());
drop policy if exists events_update_own_or_admin on public.events;
create policy events_update_own_or_admin on public.events for update to authenticated
  using (author_id = auth.uid() or public.pc_am_admin())
  with check (author_id = auth.uid() or public.pc_am_admin());
drop policy if exists events_delete_own_or_admin on public.events;
create policy events_delete_own_or_admin on public.events for delete to authenticated
  using (author_id = auth.uid() or public.pc_am_admin());
grant execute on function public.pc_event_is_current(date) to anon, authenticated;
