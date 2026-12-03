/**
 * NETLIFY FUNCTION — criar-checkout-session.js
 * Cria uma Stripe Checkout Session (assinatura mensal do Plano Pro).
 *
 * Segurança:
 *  - Exige header Authorization: Bearer <access_token do Supabase>.
 *    O usuário é identificado pelo token (nunca por userId enviado no corpo).
 *  - Só comerciantes podem assinar.
 *  - Não cria nova assinatura se já existir Plano Pro ativo (evita cobrança dupla).
 *  - STRIPE_SECRET_KEY e SUPABASE_SERVICE_ROLE_KEY nunca são expostos ao frontend.
 *
 * Variáveis (Netlify → Site settings → Environment variables):
 *  STRIPE_SECRET_KEY, STRIPE_PRICE_ID, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
 *  APP_URL (opcional; padrão = URL do site no Netlify)
 */

const { createClient } = require('@supabase/supabase-js');

const json = (statusCode, obj) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(obj),
});

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { erro: 'Método não permitido' });

  const { STRIPE_SECRET_KEY, STRIPE_PRICE_ID, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
  if (!STRIPE_SECRET_KEY || !STRIPE_PRICE_ID || !SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    console.error('[Stripe] Variáveis de ambiente de pagamento ausentes');
    return json(500, { erro: 'Pagamento indisponível no momento' });
  }

  const authHeader = event.headers.authorization || event.headers.Authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) return json(401, { erro: 'Faça login para assinar' });

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: authData, error: authError } = await supabase.auth.getUser(token);
  const user = authData?.user;
  if (authError || !user) return json(401, { erro: 'Sessão inválida. Entre novamente.' });

  const { data: perfil, error: perfilError } = await supabase
    .from('users')
    .select('id, name, business_name, user_type, plano, data_expiracao_pro')
    .eq('id', user.id)
    .maybeSingle();
  if (perfilError || !perfil) return json(400, { erro: 'Perfil não encontrado' });
  if (perfil.user_type !== 'merchant') return json(403, { erro: 'O Plano Pro é exclusivo para comerciantes' });

  const proAtivo = perfil.plano === 'pro' &&
    (!perfil.data_expiracao_pro || new Date(perfil.data_expiracao_pro) > new Date());
  if (proAtivo) {
    return json(409, { erro: 'Seu Plano Pro já está ativo e renova automaticamente.' });
  }

  const { data: cfg } = await supabase
    .from('app_config')
    .select('value')
    .eq('key', 'plan_pro_checkout_enabled')
    .maybeSingle();
  if (cfg && cfg.value === false) return json(503, { erro: 'Assinaturas temporariamente indisponíveis' });

  const appUrl = (process.env.APP_URL || process.env.URL || '').replace(/\/$/, '');
  if (!appUrl) return json(500, { erro: 'APP_URL não configurada' });

  try {
    const stripe = require('stripe')(STRIPE_SECRET_KEY);
    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      client_reference_id: user.id,
      customer_email: user.email || undefined,
      line_items: [{ price: STRIPE_PRICE_ID, quantity: 1 }],
      success_url: `${appUrl}/?pagamento=sucesso&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${appUrl}/?pagamento=cancelado`,
      metadata: { user_id: user.id },
      subscription_data: { metadata: { user_id: user.id } },
      locale: 'pt-BR',
    });

    console.log('[Stripe] Sessão de checkout criada:', session.id);
    return json(200, { checkout_url: session.url });
  } catch (err) {
    console.error('[Stripe] Erro ao criar sessão:', err.message);
    return json(500, { erro: 'Falha ao criar sessão de pagamento' });
  }
};
