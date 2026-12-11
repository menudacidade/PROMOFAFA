-- pc_15_simular_pix_teste: em modo teste, o admin pode simular a aprovação mesmo quando o
-- Mercado Pago não gerou o Pix de teste (status 'error').
create or replace function public.pc_pay_simulate(p_id uuid)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare p public.payments;
begin
  select * into p from public.payments where id = p_id;
  if not found or p.mode <> 'test' or public.pc_mp_mode() <> 'test' or not public.pc_am_admin() then
    raise exception 'Simulação só para o administrador em modo teste.' using errcode = '42501';
  end if;
  if p.status not in ('creating','pending','error') then raise exception 'Este pagamento já foi encerrado.' using errcode = 'P0001'; end if;
  perform public.pc_pay_grant(p_id);
  return public.pc_pay_status(p_id);
end $$;
