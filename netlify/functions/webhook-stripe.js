/**
 * NETLIFY FUNCTION — webhook-stripe.js
 * Recebe eventos do Stripe e atualiza o plano no Supabase.
 *
 * POST /.netlify/functions/webhook-stripe
 *
 * Eventos tratados:
 *   checkout.session.completed       → ativa Plano Pro
 *   customer.subscription.updated    → renova Pro (se active) ou revoga
 *   customer.subscription.deleted    → revoga Pro
 */

const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
const { createClient } = require('@supabase/supabase-js');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: 'Método não permitido' };
  }

  // Verificação de assinatura (segurança obrigatória)
  const sig = event.headers['stripe-signature'];
  let stripeEvent;
  try {
    stripeEvent = stripe.webhooks.constructEvent(
      event.body,
      sig,
      process.env.STRIPE_WEBHOOK_SECRET
    );
  } catch (err) {
    console.error('[Stripe Webhook] Assinatura inválida:', err.message);
    return { statusCode: 400, body: `Webhook Error: ${err.message}` };
  }

  const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
  );

  const { type, data } = stripeEvent;
  console.log('[Stripe Webhook] Evento recebido:', type);

  try {
    // ── Checkout concluído → ativa Pro ────────────────────────────────────
    if (type === 'checkout.session.completed') {
      const session = data.object;
      const userId = session.client_reference_id || session.metadata?.user_id;

      if (!userId) {
        console.warn('[Stripe] checkout.session sem userId:', session.id);
        return { statusCode: 200, body: 'ok' };
      }

      if (session.payment_status === 'paid') {
        const subId = session.subscription || session.id;
        const { error } = await supabase.rpc('ativar_plano_pro', {
          p_user_id:    userId,
          p_payment_id: subId,
        });
        if (error) console.error('[Stripe] Erro ao ativar Pro:', error);
        else console.log('[Stripe] ✅ Pro ativado para', userId);
      }
    }

    // ── Assinatura atualizada ──────────────────────────────────────────────
    if (type === 'customer.subscription.updated') {
      const sub = data.object;
      const userId = sub.metadata?.user_id;

      if (userId) {
        if (sub.status === 'active') {
          // Pagamento recorrente aprovado → renova 30 dias
          const { error } = await supabase.rpc('ativar_plano_pro', {
            p_user_id:    userId,
            p_payment_id: sub.id,
          });
          if (error) console.error('[Stripe] Erro ao renovar Pro:', error);
          else console.log('[Stripe] 🔄 Pro renovado para', userId);

        } else if (sub.status === 'canceled' || sub.status === 'unpaid') {
          const { error } = await supabase.rpc('revogar_plano_pro', { p_user_id: userId });
          if (error) console.error('[Stripe] Erro ao revogar Pro:', error);
          else console.log('[Stripe] ⬇️ Pro revogado para', userId, '| status:', sub.status);
        }
      }
    }

    // ── Assinatura deletada → revoga Pro ──────────────────────────────────
    if (type === 'customer.subscription.deleted') {
      const sub = data.object;
      const userId = sub.metadata?.user_id;

      if (userId) {
        const { error } = await supabase.rpc('revogar_plano_pro', { p_user_id: userId });
        if (error) console.error('[Stripe] Erro ao revogar Pro (deleted):', error);
        else console.log('[Stripe] ⬇️ Pro revogado (deleted) para', userId);
      } else {
        // Fallback: busca por subscription_id salvo no banco
        const { data: row } = await supabase
          .from('users')
          .select('id')
          .eq('mercadopago_subscription_id', sub.id)
          .maybeSingle();
        if (row?.id) {
          await supabase.rpc('revogar_plano_pro', { p_user_id: row.id });
          console.log('[Stripe] ⬇️ Pro revogado (fallback) para', row.id);
        }
      }
    }

  } catch (err) {
    console.error('[Stripe Webhook] Exceção:', err.message);
  }

  return { statusCode: 200, body: 'ok' };
};
