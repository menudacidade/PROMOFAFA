/**
 * NETLIFY FUNCTION — criar-preferencia.js
 * Cria uma preferência de pagamento no Mercado Pago (Checkout Pro).
 * O ACCESS_TOKEN NUNCA é exposto ao frontend — fica apenas aqui.
 *
 * Endpoint: POST /.netlify/functions/criar-preferencia
 * Body JSON: { userId, userEmail, userName }
 */

const PRECO_PLANO_PRO = parseFloat(process.env.PRECO_PLANO_PRO || '29.90');
const APP_URL = 'https://wonderful-dodol-b53606.netlify.app';

exports.handler = async (event) => {
  // Apenas POST
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ erro: 'Método não permitido' }) };
  }

  const accessToken = process.env.MERCADOPAGO_ACCESS_TOKEN;
  if (!accessToken) {
    console.error('[MP] MERCADOPAGO_ACCESS_TOKEN não configurado');
    return {
      statusCode: 500,
      body: JSON.stringify({ erro: 'Configuração de pagamento ausente no servidor' })
    };
  }

  let body;
  try {
    body = JSON.parse(event.body || '{}');
  } catch {
    return { statusCode: 400, body: JSON.stringify({ erro: 'JSON inválido' }) };
  }

  const { userId, userEmail, userName } = body;

  if (!userId) {
    return { statusCode: 400, body: JSON.stringify({ erro: 'userId é obrigatório' }) };
  }

  const preferencia = {
    items: [
      {
        id: 'plano-pro-mensal',
        title: 'PROMOCITY — Plano Pro Mensal',
        description: 'Promoções ilimitadas, destaque HOT, badge PRO e vitrine ilimitada',
        quantity: 1,
        currency_id: 'BRL',
        unit_price: PRECO_PLANO_PRO
      }
    ],
    payer: {
      name: userName || 'Comerciante',
      email: userEmail || undefined
    },
    back_urls: {
      success: `${APP_URL}?pagamento=sucesso&uid=${userId}`,
      failure: `${APP_URL}?pagamento=falha&uid=${userId}`,
      pending: `${APP_URL}?pagamento=pendente&uid=${userId}`
    },
    auto_return: 'approved',
    // Notificação automática de pagamentos (webhook)
    notification_url: `${APP_URL}/.netlify/functions/webhook-mp`,
    // Dados externos para correlacionar o pagamento ao usuário
    external_reference: userId,
    metadata: {
      user_id: userId,
      plano: 'pro'
    },
    // Configurações de expiração da preferência (24h)
    expires: true,
    expiration_date_from: new Date().toISOString(),
    expiration_date_to: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    statement_descriptor: 'PROMOCITY'
  };

  try {
    const resposta = await fetch('https://api.mercadopago.com/checkout/preferences', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`
      },
      body: JSON.stringify(preferencia)
    });

    const dados = await resposta.json();

    if (!resposta.ok) {
      console.error('[MP] Erro ao criar preferência:', dados);
      return {
        statusCode: resposta.status,
        body: JSON.stringify({ erro: dados.message || 'Erro ao criar preferência de pagamento' })
      };
    }

    // Retorna apenas o necessário ao frontend (sem expor o access token)
    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: dados.id,
        init_point: dados.init_point,           // URL de checkout (produção)
        sandbox_init_point: dados.sandbox_init_point  // URL de checkout (sandbox)
      })
    };
  } catch (err) {
    console.error('[MP] Exceção ao chamar API:', err);
    return {
      statusCode: 500,
      body: JSON.stringify({ erro: 'Falha na comunicação com o Mercado Pago' })
    };
  }
};
