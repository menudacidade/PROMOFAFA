-- ============================================================
-- SINCRONIZAR CONTADORES — rodar UMA VEZ para usuários
-- que já tinham promoções/vitrines/destaques antes do freemium
-- ============================================================

-- Atualiza promocoes_usadas com base nas promoções ATIVAS no feed
UPDATE public.users
SET promocoes_usadas = GREATEST(
    promocoes_usadas,
    (
        SELECT COUNT(*)::int
        FROM public.promotions
        WHERE author_id = users.id
          AND expires_at > NOW()
    )
)
WHERE user_type = 'merchant'
  AND plano = 'gratuito';

-- Atualiza vitrines_usadas com base nos stories ATIVOS
UPDATE public.users
SET vitrines_usadas = GREATEST(
    vitrines_usadas,
    (
        SELECT COUNT(*)::int
        FROM public.stories
        WHERE author_id = users.id
          AND expires_at > NOW()
    )
)
WHERE user_type = 'merchant'
  AND plano = 'gratuito';

-- Confirma resultado
SELECT
    id,
    name,
    business_name,
    plano,
    promocoes_usadas,
    vitrines_usadas,
    destaques_usados
FROM public.users
WHERE user_type = 'merchant'
ORDER BY promocoes_usadas DESC;
