-- pc_18_eventos_admin_teste: o administrador publica direto, mas pode escolher o fluxo pago para testar o Pix
create or replace function public.pc_events_guard()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_me uuid := auth.uid(); v_admin boolean; v_prices jsonb;
        v_paid boolean := coalesce((select value = 'true'::jsonb from public.app_config where key = 'event_payment_enabled'), false);
begin
  if v_me is null or current_setting('pc.internal', true) = '1' then return new; end if;
  v_admin := public.pc_is_admin(v_me);
  new.updated_at := now();
  if tg_op = 'INSERT' then
    new.author_id := v_me;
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
    if (select count(*) from public.events where author_id = v_me and status in ('approved', 'pending', 'pending_payment')
          and event_date >= (now() at time zone 'America/Sao_Paulo')::date) >= 10 then
      raise exception 'Você já tem 10 eventos abertos. Remova algum para divulgar outro.' using errcode = 'P0001';
    end if;
    new.kind := coalesce(new.kind, 'paid');
    new.expires_at := null;
    if not v_paid or (v_admin and not (new.kind = 'paid' and new.duration_days is not null)) then
      -- cobrança desligada, ou administrador publicando direto: no ar na hora, sem cobrança
      -- (o admin pode escolher um período pago para testar o Pix)
      new.status := 'approved'; new.payment_status := 'waived'; new.plan_price := null; new.duration_days := null;
    elsif new.kind = 'community' then
      -- igreja/comunidade: grátis, aguarda aprovação do administrador
      new.status := 'pending'; new.payment_status := 'waived'; new.plan_price := null; new.duration_days := null;
    else
      select value into v_prices from public.app_config where key = 'event_prices';
      new.plan_price := nullif(v_prices ->> coalesce(new.duration_days, 0)::text, '')::numeric;
      if new.plan_price is null or new.plan_price <= 0 then
        raise exception 'Escolha por quanto tempo divulgar.' using errcode = '22023';
      end if;
      new.status := 'pending_payment'; new.payment_status := 'pending';
    end if;
    return new;
  end if;

  new.author_id := old.author_id; new.created_at := old.created_at;
  if v_admin then
    if new.status is distinct from old.status then
      new.moderated_by := v_me; new.moderated_at := now();
      -- admin liberou sem pagamento (ex.: igreja que escolheu a opção errada)
      if new.status = 'approved' and old.status = 'pending_payment' then new.payment_status := 'waived'; end if;
    end if;
  else
    new.moderation_reason := old.moderation_reason;
    new.moderated_by := old.moderated_by; new.moderated_at := old.moderated_at;
    new.kind := old.kind; new.duration_days := old.duration_days; new.plan_price := old.plan_price;
    new.payment_status := old.payment_status; new.expires_at := old.expires_at;
    if new.status = 'removed' then null; else new.status := old.status; end if;
  end if;
  return new;
end $$;

