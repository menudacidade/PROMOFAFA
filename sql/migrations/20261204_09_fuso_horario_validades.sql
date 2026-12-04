-- Aplicada em produção como pc_09_fuso_horario_validades.
-- Problema: promotions/stories usavam "timestamp without time zone". O app grava em UTC,
-- mas a API devolvia sem fuso e o celular lia como horário de Brasília -> 3 horas de diferença.
create table if not exists backup_20261203.promotions_times_pre09 as select id, created_at, expires_at from public.promotions;
create table if not exists backup_20261203.stories_times_pre09 as select id, created_at, expires_at from public.stories;

alter table public.promotions
  alter column created_at type timestamptz using created_at at time zone 'UTC',
  alter column expires_at type timestamptz using expires_at at time zone 'UTC';
alter table public.stories
  alter column created_at type timestamptz using created_at at time zone 'UTC',
  alter column expires_at type timestamptz using expires_at at time zone 'UTC';

-- Story respeita a duração escolhida (mín. 30 min, máx. story_hours = 24h); sem valor válido -> 24h.
create or replace function public.pc_stories_credit() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_me uuid := auth.uid(); v_max interval := make_interval(hours => public.pc_cfg_int('story_hours', 24));
begin
  if v_me is null then return new; end if;
  if new.author_id is distinct from v_me then raise exception 'Autor inválido' using errcode='42501'; end if;
  new.created_at := now();
  if new.expires_at is null or new.expires_at <= now() + interval '29 minutes' or new.expires_at > now() + v_max then
    new.expires_at := now() + v_max;
  end if;
  perform public.pc_consume_credit(v_me, 'story');
  return new;
end $$;
revoke execute on function public.pc_stories_credit() from public, anon, authenticated;
