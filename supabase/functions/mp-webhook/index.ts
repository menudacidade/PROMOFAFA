// mp-webhook — recebe o aviso do Mercado Pago de que um pagamento mudou.
// Nunca confia no corpo do aviso: consulta o pagamento direto no Mercado Pago
// (com o token guardado no Vault) e só então aplica no banco (pc_pay_webhook).
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const sb = createClient(SB_URL, SB_KEY, { auth: { persistSession: false } });

function ok(body: Record<string, unknown> = { ok: true }) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

Deno.serve(async (req) => {
  if (req.method !== "POST" && req.method !== "GET") return ok({ ignored: "method" });
  const url = new URL(req.url);
  let body: any = {};
  if (req.method === "POST") { try { body = await req.json(); } catch { body = {}; } }

  const type = String(body?.type || body?.topic || url.searchParams.get("type") || url.searchParams.get("topic") || "");
  const id = String(body?.data?.id || url.searchParams.get("data.id") || url.searchParams.get("id") || "");
  if (!/payment/.test(type) || !/^\d{1,20}$/.test(id)) return ok({ ignored: "not a payment" });

  try {
    for (const mode of ["live", "test"]) {
      const { data: token } = await sb.rpc("pc_mp_token", { p_mode: mode });
      if (!token) continue;
      const r = await fetch(`https://api.mercadopago.com/v1/payments/${id}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (r.status !== 200) continue;
      const mp = await r.json();
      const { data: result, error } = await sb.rpc("pc_pay_webhook", { p_mp: mp });
      console.log(JSON.stringify({ mp_webhook: "done", payment: id, mode, status: mp?.status, result, error: error?.message }));
      return ok({ ok: true });
    }
    console.log(JSON.stringify({ mp_webhook: "not_found", payment: id }));
  } catch (e) {
    console.log(JSON.stringify({ mp_webhook: "error", payment: id, msg: String((e as Error)?.message || e).slice(0, 200) }));
  }
  return ok();
});
