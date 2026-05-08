-- ============================================================
-- PROMOCITY — Migração: sistema freemium completo
-- Execute no SQL Editor do Supabase (Dashboard → SQL Editor)
-- Pode re-executar com segurança (tudo usa IF NOT EXISTS / OR REPLACE)
-- ============================================================

-- ────────────────────────────────────────────────────────────
-- 1. COLUNAS NA TABELA users
-- ────────────────────────────────────────────────────────────
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS plano TEXT NOT NULL DEFAULT 'gratuito'
    CHECK (plano IN ('gratuito', 'pro')),
  ADD COLUMN IF NOT EXISTS promocoes_usadas   INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS vitrines_usadas    INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS destaques_usados   INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS data_expiracao_pro TIMESTAMPTZ DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS mercadopago_subscription_id TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS mercadopago_payment_id      TEXT DEFAULT NULL;

-- ────────────────────────────────────────────────────────────
-- 2. ÍNDICES
-- ────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_users_plano
  ON public.users (plano);

CREATE INDEX IF NOT EXISTS idx_users_expiracao_pro
  ON public.users (data_expiracao_pro)
  WHERE data_expiracao_pro IS NOT NULL;

-- ────────────────────────────────────────────────────────────
-- 3. FUNÇÃO AUXILIAR INTERNA: _pc_verificar_e_rebaixar
--    Reutilizada pelas 3 funções de verificação.
--    Rebaixa automaticamente o plano expirado (sem zerar contadores).
-- ────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._pc_verificar_e_rebaixar(p_user_id UUID)
RETURNS TEXT   -- retorna o plano vigente após checagem
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
  v_plano      TEXT;
  v_expiracao  TIMESTAMPTZ;
BEGIN
  SELECT plano, data_expiracao_pro
    INTO v_plano, v_expiracao
    FROM public.users
   WHERE id = p_user_id OR user_id = p_user_id
   LIMIT 1;

  IF NOT FOUND THEN RETURN 'gratuito'; END IF;

  IF v_plano = 'pro' AND v_expiracao IS NOT NULL AND v_expiracao < NOW() THEN
    UPDATE public.users
       SET plano = 'gratuito', data_expiracao_pro = NULL
     WHERE id = p_user_id OR user_id = p_user_id;
    RETURN 'gratuito';
  END IF;

  RETURN v_plano;
END;
$$;

-- ────────────────────────────────────────────────────────────
-- 4. RPCs DE VERIFICAÇÃO DE LIMITE
--    Todas retornam: { pode, usadas, limite, plano }
--    limite = -1 significa ilimitado (plano Pro)
-- ────────────────────────────────────────────────────────────

-- 4a. Promoções
CREATE OR REPLACE FUNCTION public.verificar_limite_promocao(p_user_id UUID)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
  v_plano  TEXT;
  v_usadas INTEGER;
  v_limite CONSTANT INTEGER := 3;
BEGIN
  v_plano := public._pc_verificar_e_rebaixar(p_user_id);

  SELECT promocoes_usadas INTO v_usadas
    FROM public.users
   WHERE id = p_user_id OR user_id = p_user_id
   LIMIT 1;

  v_usadas := COALESCE(v_usadas, 0);

  IF v_plano = 'pro' THEN
    RETURN jsonb_build_object('pode', true,  'usadas', v_usadas, 'limite', -1,      'plano', 'pro');
  END IF;

  RETURN jsonb_build_object(
    'pode',   (v_usadas < v_limite),
    'usadas', v_usadas,
    'limite', v_limite,
    'plano',  'gratuito'
  );
END;
$$;

-- 4b. Vitrines (stories)
CREATE OR REPLACE FUNCTION public.verificar_limite_vitrine(p_user_id UUID)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
  v_plano  TEXT;
  v_usadas INTEGER;
  v_limite CONSTANT INTEGER := 3;
BEGIN
  v_plano := public._pc_verificar_e_rebaixar(p_user_id);

  SELECT vitrines_usadas INTO v_usadas
    FROM public.users
   WHERE id = p_user_id OR user_id = p_user_id
   LIMIT 1;

  v_usadas := COALESCE(v_usadas, 0);

  IF v_plano = 'pro' THEN
    RETURN jsonb_build_object('pode', true,  'usadas', v_usadas, 'limite', -1,      'plano', 'pro');
  END IF;

  RETURN jsonb_build_object(
    'pode',   (v_usadas < v_limite),
    'usadas', v_usadas,
    'limite', v_limite,
    'plano',  'gratuito'
  );
END;
$$;

-- 4c. Destaques
CREATE OR REPLACE FUNCTION public.verificar_limite_destaque(p_user_id UUID)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
  v_plano  TEXT;
  v_usadas INTEGER;
  v_limite CONSTANT INTEGER := 2;
BEGIN
  v_plano := public._pc_verificar_e_rebaixar(p_user_id);

  SELECT destaques_usados INTO v_usadas
    FROM public.users
   WHERE id = p_user_id OR user_id = p_user_id
   LIMIT 1;

  v_usadas := COALESCE(v_usadas, 0);

  IF v_plano = 'pro' THEN
    RETURN jsonb_build_object('pode', true,  'usadas', v_usadas, 'limite', -1,      'plano', 'pro');
  END IF;

  RETURN jsonb_build_object(
    'pode',   (v_usadas < v_limite),
    'usadas', v_usadas,
    'limite', v_limite,
    'plano',  'gratuito'
  );
END;
$$;

-- ────────────────────────────────────────────────────────────
-- 5. RPCs DE INCREMENTO (contadores independentes)
-- ────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.incrementar_promocao(p_user_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  UPDATE public.users
     SET promocoes_usadas = COALESCE(promocoes_usadas, 0) + 1
   WHERE id = p_user_id OR user_id = p_user_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.incrementar_vitrine(p_user_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  UPDATE public.users
     SET vitrines_usadas = COALESCE(vitrines_usadas, 0) + 1
   WHERE id = p_user_id OR user_id = p_user_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.incrementar_destaque(p_user_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  UPDATE public.users
     SET destaques_usados = COALESCE(destaques_usados, 0) + 1
   WHERE id = p_user_id OR user_id = p_user_id;
END;
$$;

-- ────────────────────────────────────────────────────────────
-- 6. RPC: ativar_plano_pro
--    Ativa Pro por 30 dias e ZERA os 3 contadores.
-- ────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.ativar_plano_pro(
  p_user_id   UUID,
  p_payment_id TEXT DEFAULT NULL
)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  UPDATE public.users
     SET plano                       = 'pro',
         data_expiracao_pro          = NOW() + INTERVAL '30 days',
         promocoes_usadas            = 0,
         vitrines_usadas             = 0,
         destaques_usados            = 0,
         mercadopago_payment_id      = COALESCE(p_payment_id, mercadopago_payment_id),
         mercadopago_subscription_id = COALESCE(p_payment_id, mercadopago_subscription_id)
   WHERE id = p_user_id OR user_id = p_user_id;
END;
$$;

-- ────────────────────────────────────────────────────────────
-- 7. RPC: revogar_plano_pro  (assinatura cancelada)
-- ────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.revogar_plano_pro(p_user_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  UPDATE public.users
     SET plano                       = 'gratuito',
         data_expiracao_pro          = NULL,
         mercadopago_subscription_id = NULL,
         mercadopago_payment_id      = NULL
   WHERE id = p_user_id OR user_id = p_user_id;
END;
$$;

-- ────────────────────────────────────────────────────────────
-- 8. RPC: verificar_expiracoes
--    Rebaixa em lote todos os planos Pro já expirados.
--    Chame via pg_cron (diariamente) ou pelo webhook do MP.
--    NÃO deleta dados — apenas muda o plano para 'gratuito'.
-- ────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.verificar_expiracoes()
RETURNS INTEGER   -- retorna quantos planos foram rebaixados
LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_count INTEGER;
BEGIN
  UPDATE public.users
     SET plano              = 'gratuito',
         data_expiracao_pro = NULL
   WHERE plano = 'pro'
     AND data_expiracao_pro IS NOT NULL
     AND data_expiracao_pro < NOW();

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

-- ────────────────────────────────────────────────────────────
-- 9. PERMISSÕES
-- ────────────────────────────────────────────────────────────

-- Funções de leitura/incremento: usuário autenticado
GRANT EXECUTE ON FUNCTION public.verificar_limite_promocao(UUID)  TO authenticated;
GRANT EXECUTE ON FUNCTION public.verificar_limite_vitrine(UUID)   TO authenticated;
GRANT EXECUTE ON FUNCTION public.verificar_limite_destaque(UUID)  TO authenticated;
GRANT EXECUTE ON FUNCTION public.incrementar_promocao(UUID)       TO authenticated;
GRANT EXECUTE ON FUNCTION public.incrementar_vitrine(UUID)        TO authenticated;
GRANT EXECUTE ON FUNCTION public.incrementar_destaque(UUID)       TO authenticated;

-- Funções de ativação/revogação: apenas service_role (webhook backend)
GRANT EXECUTE ON FUNCTION public.ativar_plano_pro(UUID, TEXT)     TO service_role;
GRANT EXECUTE ON FUNCTION public.revogar_plano_pro(UUID)          TO service_role;
GRANT EXECUTE ON FUNCTION public.verificar_expiracoes()           TO service_role;

-- Auxiliar interno: ninguém precisa chamar diretamente
REVOKE EXECUTE ON FUNCTION public._pc_verificar_e_rebaixar(UUID) FROM PUBLIC;

-- ────────────────────────────────────────────────────────────
-- 10. OPCIONAL: pg_cron — verificar expiração diariamente às 03:00 BRT
--     Descomente se tiver a extensão pg_cron habilitada no Supabase.
-- ────────────────────────────────────────────────────────────
-- SELECT cron.schedule(
--   'verificar-expiracoes-pro',
--   '0 6 * * *',   -- 03:00 BRT = 06:00 UTC
--   'SELECT public.verificar_expiracoes()'
-- );

-- ============================================================
-- CONCLUÍDO — Execute e confirme "Success" antes de prosseguir.
-- ============================================================
