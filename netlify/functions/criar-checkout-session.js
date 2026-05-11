/**
 * NETLIFY FUNCTION — criar-checkout-session.js
 * Cria uma Stripe Checkout Session (subscription mensal).
 * STRIPE_SECRET_KEY nunca é exposto ao frontend.
 *
 * POST /.netlify/functions/criar-checkout-session
 * Body: { userId, userEmail, userName }
 */

const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);

const APP_URL = 'https://wonderful-dodol-b53606.netlify.app';

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ erro: 'Método não permitido' }) };
  }

  if (!process.env.STRIPE_SECRET_KEY || !process.env.STRIPE_PRICE_ID) {
    console.error('[Stripe] STRIPE_SECRET_KEY ou STRIPE_PRICE_ID não configurados');
    return { statusCode: 500, body: JSON.stringify({ erro: 'Configuração de pagamento ausente' }) };
  }

  let body;
  try { body = JSON.parse(event.body || '{}'); } catch {
    return { statusCode: 400, body: JSON.stringify({ erro: 'JSON inválido' }) };
  }

  const { userId, userEmail, userName } = body;
  if (!userId) {
    return { statusCode: 400, body: JSON.stringify({ erro: 'userId é obrigatório' }) };
  }

  try {
    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      client_reference_id: userId,
      customer_email: userEmail || undefined,
      line_items: [{ price: process.env.STRIPE_PRICE_ID, quantity: 1 }],
      success_url: `${APP_URL}?pagamento=sucesso&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url:  `${APP_URL}?pagamento=cancelado`,
      metadata: { user_id: userId },
      subscription_data: { metadata: { user_id: userId } },
    });

    console.log('[Stripe] Sessão criada:', session.id, '| userId:', userId);

    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ checkout_url: session.url }),
    };
  } catch (err) {
    console.error('[Stripe] Erro ao criar sessão:', err.message);
    return { statusCode: 500, body: JSON.stringify({ erro: 'Falha ao criar sessão de pagamento' }) };
  }
};
