-- Aplicada em produção como pc_08_prelancamento.
-- 1) Funções de trigger não ficam chamáveis pela API (/rest/v1/rpc); os triggers continuam disparando.
do $$
declare r record;
begin
  for r in select p.oid::regprocedure as f from pg_proc p join pg_namespace n on n.oid=p.pronamespace
           where n.nspname='public' and pg_get_function_result(p.oid)='trigger'
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', r.f);
  end loop;
end $$;

-- 2) Produtos da loja viraram catálogo com categorias: limite gratuito 2 -> 50.
--    Para voltar: update public.app_config set value = to_jsonb(2) where key = 'free_highlights';
update public.app_config set value = to_jsonb(50) where key = 'free_highlights';
