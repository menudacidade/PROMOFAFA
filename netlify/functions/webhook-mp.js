/**
 * NETLIFY FUNCTION — webhook-mp.js
 * Recebe notificações automáticas do Mercado Pago e atualiza o plano no Supabase.
 *
 * Endpoint: POST /.netlify/functions/webhook-mp
 *
 * Eventos tratados:
 *   type=payment  + status=approved  → ativa Plano Pro (zera contadores)
 *   type=payment  + status=rejected  → mantém gratuito, notifica usuário
 *   type=payment  + status=cancelled/refunded → revoga Pro
 *   type=subscription_preapproval + status=authorized → ativa Pro
 *   type=subscription_preapproval + status=cancelled/paused → revoga Pro
 *
 * Segurança:
 *   - MERCADOPAGO_ACCESS_TOKEN NUNCA está no frontend
 *   - SUPABASE_SERVICE_ROLE_KEY NUNCA está no frontend
 *   - Todas as chamadas ao Supabase usam service_role (contorna RLS)
 */

const { createClient } = require('@supabase/supabase-js');

exports.handler = async (event) => {
  // Aceita apenas POST
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: 'Método não permitido' };
  }

  const accessToken       = process.env.MERCADOPAGO_ACCESS_TOKEN;
  const supabaseUrl       = process.env.SUPABASE_URL;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!accessToken || !supabaseUrl || !supabaseServiceKey) {
    console.error('[Webhook] Variáveis de ambiente ausentes — configure no painel do Netlify');
    // Retorna 200 para o MP não retentar indefinidamente
    return { statusCode: 200, body: 'ok' };
  }

  const supabase = createClient(supabaseUrl, supabaseServiceKey);

  let payload;
  try {
    payload = JSON.parse(event.body || '{}');
  } catch {
    return { statusCode: 400, body: 'JSON inválido' };
  }

  const { type, data } = payload;
  console.log(`[Webhook] type=${type} data.id=${data?.id}`);

  // ── Pagamento avulso (Checkout Pro) ───────────────────────────────────────
  if (type === 'payment' && data?.id) {
    try {
      const resp = await fetch(`https://api.mercadopago.com/v1/payments/${data.id}`, {
        headers: { Authorization: `Bearer ${accessToken}` }
      });

      if (!resp.ok) {
        console.error(`[Webhook] Falha ao buscar pagamento ${data.id}: HTTP ${resp.status}`);
        return { statusCode: 200, body: 'ok' };
      }

      const pagamento = await resp.json();
      const userId    = pagamento.external_reference || pagamento.metadata?.user_id;
      const status    = pagamento.status;
      const paymentId = String(data.id);

      if (!userId) {
        console.warn('[Webhook] Pagamento sem external_reference/user_id:', paymentId);
        return { statusCode: 200, body: 'ok' };
      }

      console.log(`[Webhook] payment=${paymentId} | status=${status} | userId=${userId}`);

      if (status === 'approved') {
        // Ativa Pro + zera os 3 contadores + salva payment_id
        const { error } = await supabase.rpc('ativar_plano_pro', {
          p_user_id:    userId,
          p_payment_id: paymentId
        });
        if (error) {
          console.error('[Webhook] Erro ao ativar Plano Pro:', error);
        } else {
          console.log(`[Webhook] ✅ Plano Pro ativado para ${userId}`);
          // Notifica o comerciante dentro do app
          await _notificarComerciantePro(supabase, userId, 'ativado');
        }

      } else if (status === 'cancelled' || status === 'refunded' || status === 'charged_back') {
        const { error } = await supabase.rpc('revogar_plano_pro', { p_user_id: userId });
        if (error) {
          console.error('[Webhook] Erro ao revogar Plano Pro:', error);
        } else {
          console.log(`[Webhook] ⬇️ Plano Pro revogado para ${userId} (${status})`);
          await _notificarComerciantePro(supabase, userId, 'cancelado');
        }

      } else if (status === 'rejected') {
        // Não muda o plano — apenas notifica
        await _notificarComerciantePro(supabase, userId, 'recusado');
        console.log(`[Webhook] ❌ Pagamento recusado para ${userId}`);
      }

    } catch (err) {
      console.error('[Webhook] Exceção no processamento de payment:', err);
    }

    return { statusCode: 200, body: 'ok' };
  }

  // ── Assinatura recorrente (preapproval) ───────────────────────────────────
  if ((type === 'subscription_preapproval' || type === 'preapproval') && data?.id) {
    try {
      const resp = await fetch(`https://api.mercadopago.com/preapproval/${data.id}`, {
        headers: { Authorization: `Bearer ${accessToken}` }
      });

      if (!resp.ok) {
        console.error(`[Webhook] Falha ao buscar assinatura ${data.id}: HTTP ${resp.status}`);
        return { statusCode: 200, body: 'ok' };
      }

      const assinatura = await resp.json();
      const userId     = assinatura.external_reference || assinatura.metadata?.user_id;
      const status     = assinatura.status;
      const subId      = String(data.id);

      if (!userId) {
        console.warn('[Webhook] Assinatura sem external_reference/user_id:', subId);
        return { statusCode: 200, body: 'ok' };
      }

      console.log(`[Webhook] subscription=${subId} | status=${status} | userId=${userId}`);

      if (status === 'authorized') {
        const { error } = await supabase.rpc('ativar_plano_pro', {
          p_user_id:    userId,
          p_payment_id: subId
        });
        if (error) console.error('[Webhook] Erro ao ativar Pro (assinatura):', error);
        else {
          console.log(`[Webhook] ✅ Plano Pro ativado via assinatura para ${userId}`);
          await _notificarComerciantePro(supabase, userId, 'ativado');
        }

      } else if (status === 'cancelled' || status === 'paused') {
        const { error } = await supabase.rpc('revogar_plano_pro', { p_user_id: userId });
        if (error) console.error('[Webhook] Erro ao revogar Pro (assinatura):', error);
        else {
          console.log(`[Webhook] ⬇️ Assinatura ${status} — Pro revogado para ${userId}`);
          await _notificarComerciantePro(supabase, userId, 'cancelado');
        }
      }

    } catch (err) {
      console.error('[Webhook] Exceção no processamento de assinatura:', err);
    }

    return { statusCode: 200, body: 'ok' };
  }

  // Tipo desconhecido — responde 200 para o MP não retentar
  console.log(`[Webhook] Tipo ignorado: ${type}`);
  return { statusCode: 200, body: 'ok' };
};

// ── Helper: notificação in-app para o comerciante ───────────────────────────

async function _notificarComerciantePro(supabase, userId, evento) {
  const msgs = {
    ativado: {
      title:   '🎉 Plano Pro ativado!',
      message: 'Seu Plano Pro está ativo por 30 dias. Aproveite promoções, vitrines e destaques ilimitados!'
    },
    cancelado: {
      title:   'Plano Pro cancelado',
      message: 'Seu Plano Pro foi cancelado. Você voltou ao plano gratuito. Para reativar, assine novamente.'
    },
    recusado: {
      title:   '❌ Pagamento não aprovado',
      message: 'Seu pagamento não foi aprovado. Tente novamente com outro cartão ou método de pagamento.'
    }
  };

  const cfg = msgs[evento];
  if (!cfg) return;

  try {
    await supabase.from('notifications').insert([{
      user_id: userId,
      title:   cfg.title,
      message: cfg.message
    }]);
  } catch (err) {
    console.warn('[Webhook] Falha ao criar notificação in-app:', err?.message);
  }
}
