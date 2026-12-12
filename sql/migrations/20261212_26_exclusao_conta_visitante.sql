-- 20261212_26 — Exclusão de conta (LGPD) e modo visitante
-- Aplicado no Supabase como pc_29_account_deletion e pc_30_comment_counts_public.
-- Documento de referência; o que vale é o que está no banco.

-- pc_29: tabela account_deletion_requests (RLS sem policies: só via funções)
--   request_account_deletion()          → usuário logado registra o pedido; avisa admins
--   admin_list_deletion_requests()      → só admin
--   pc_account_storage_paths(uuid)      → só service_role (lista fotos do usuário)
--   pc_delete_account_data(uuid, uuid)  → só service_role (apaga dados; pagamentos ficam sem vínculo)
--   payments.user_id passou a aceitar NULL, FK com ON DELETE SET NULL (registro fiscal preservado)
-- Edge function delete-account: confere se quem chama é admin, apaga fotos no Storage,
--   chama pc_delete_account_data e apaga o login (auth.admin.deleteUser).

-- pc_30: pc_comment_counts(bigint[]) → anon/authenticated veem só a QUANTIDADE de comentários.

-- Limpeza de 12/12/2026: promoções de teste 131, 182, 183 removidas
--   (cópia em backup_20261212.promotions_testes_removidas / comments_testes_removidos / likes_testes_removidos)
--   e nome da loja "Promocit App Ivaí" corrigido para "PromoAppIvaí".
