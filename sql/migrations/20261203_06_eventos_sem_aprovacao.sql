-- ============================================================
-- PromoAppIvaí — Migração 06: eventos publicados sem aprovação prévia
-- Pedido do proprietário (2026-12-03). Não destrutiva.
--  * Novo evento entra direto como 'approved' (aparece na hora).
--  * Antispam mantido: máx. 5 eventos por 24 h e 10 eventos futuros ativos por pessoa.
--  * Admin continua podendo remover/rejeitar (moderação posterior).
--  * Autor pode editar (continua publicado) ou remover; não consegue
--    republicar um evento removido/rejeitado pelo admin.
--  * Eventos pendentes existentes passam a 'approved'.
-- ============================================================
create or replace function public.pc_events_guard()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_me uuid := auth.uid(); v_admin boolean;
begin
  if v_me is null then return new; end if;
  v_admin := public.pc_is_admin(v_me);
  new.updated_at := now();
  if tg_op = 'INSERT' then
    new.author_id := v_me;
    new.status := 'approved';
    new.moderation_reason := null; new.moderated_by := null; new.moderated_at := null;
    new.created_at := now();
    if new.event_date < (now() at time zone 'America/Sao_Paulo')::date then
      raise exception 'A data do evento já passou.' using errcode = '22023';
    end if;
    if new.event_date > (now() at time zone 'America/Sao_Paulo')::date + 365 then
      raise exception 'Data do evento muito distante (máx. 1 ano).' using errcode = '22023';
    end if;
    if (select count(*) from public.events where author_id = v_me and created_at > now() - interval '24 hours') >= 5 then
      raise exception 'Limite de 5 eventos por dia atingido.' using errcode = 'P0001';
    end if;
    if (select count(*) from public.events where author_id = v_me and status = 'approved'
          and event_date >= (now() at time zone 'America/Sao_Paulo')::date) >= 10 then
      raise exception 'Você já tem 10 eventos ativos. Remova algum para divulgar outro.' using errcode = 'P0001';
    end if;
    return new;
  end if;
  new.author_id := old.author_id; new.created_at := old.created_at;
  if v_admin and new.status is distinct from old.status then
    new.moderated_by := v_me; new.moderated_at := now();
  elsif not v_admin then
    new.moderation_reason := old.moderation_reason;
    new.moderated_by := old.moderated_by; new.moderated_at := old.moderated_at;
    if new.status = 'removed' then
      null;                       -- autor pode remover o próprio evento
    else
      new.status := old.status;   -- editar não muda o status (nem reativa removido/rejeitado)
    end if;
  end if;
  return new;
end $$;

create or replace function public.pc_events_notify()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.notifications(user_id, title, message, action_url, action_label)
    select u.id, '📅 Novo evento publicado', left('Novo evento: ' || new.name, 300), 'promocity://admin', 'Ver'
      from public.users u where u.is_admin and u.id <> new.author_id;
  elsif new.status is distinct from old.status and new.status in ('rejected','removed')
        and new.moderated_by is not null and new.moderated_by <> new.author_id then
    insert into public.notifications(user_id, title, message, action_url, action_label)
    values (new.author_id, 'Seu evento foi removido',
            left(new.name || coalesce(' — ' || nullif(new.moderation_reason,''), ''), 300),
            'promocity://events', 'Ver eventos');
  end if;
  return new;
end $$;

update public.events set status = 'approved', updated_at = now() where status = 'pending';
