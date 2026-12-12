-- =====================================================================
-- 20261212_24 — Endurecimento de segurança (aplicado no Supabase como
-- pc_26_security_hardening e pc_27_likes_rate_and_view_check)
-- Documento de referência; o que vale é o que está no banco.
-- =====================================================================

-- 1) Dados pessoais: pc_can_see_user deixou de expor quem comentou e
--    motoboys aprovados. Agora vê o perfil completo (telefone, endereço):
--    o próprio usuário, lojistas (perfil público de loja), participantes
--    de uma entrega em comum e admin.
--    Nome/foto de quem comenta vêm da view public_profiles
--    (id, name, business_name, avatar_url, user_type), só para logados.

-- 2) Funções antigas que permitiam mexer em curtidas direto:
--    revoke execute on function increment_likes, decrement_likes from public, anon, authenticated;

-- 3) pg_net: revoke execute em todas as funções net.* de public/anon/authenticated
--    (só funções internas SECURITY DEFINER do app chamam a rede).

-- 4) Storage: removidas as policies de SELECT que permitiam LISTAR os
--    buckets (promotions, avatars, stories). As URLs públicas das imagens
--    continuam funcionando normalmente.

-- 5) Anti-spam (pc_rate_limit):
--    comentários: no máximo 5 por minuto e 100 por dia por usuário;
--                 mesmo texto na mesma promoção bloqueado por 10 min.
--    curtidas:    no máximo 30 por minuto por usuário.
--    Policies de likes restritas ao papel authenticated.

-- 6) Edge function notify-push (antiga, sem uso) trocada por um stub que
--    responde 410 — a versão antiga tinha uma chave do OneSignal no código.

-- 7) Front-end (netlify.toml / index.html):
--    CSP com object-src 'none', base-uri 'self', form-action 'self',
--    manifest-src 'self', upgrade-insecure-requests; COOP; domínios do
--    Stripe removidos; bibliotecas de CDN com versão fixa + SRI.
