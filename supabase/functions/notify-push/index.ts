// notify-push — envia push (OneSignal) para todos quando um comerciante publica.
// Segurança: exige JWT válido (verify_jwt = true); só comerciante; só para a publicação
// mais recente dele (criada nos últimos 10 min); 1 push por publicação (push_dispatch_log).
// O texto é montado aqui a partir do banco — o cliente não envia texto livre.
//
// Secrets necessários (Supabase → Edge Functions → Secrets):
//   ONESIGNAL_APP_ID, ONESIGNAL_API_KEY, APP_URL
// Observação: a versão em produção ainda tem fallback para a chave antiga até o
// secret ser cadastrado. Cadastre o secret e ROTACIONE a chave da OneSignal.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const ONESIGNAL_APP_ID = Deno.env.get("ONESIGNAL_APP_ID") ?? "";
const ONESIGNAL_API_KEY = Deno.env.get("ONESIGNAL_API_KEY") ?? "";
const APP_URL = Deno.env.get("APP_URL") ?? "https://wonderful-dodol-b53606.netlify.app";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-application-name",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply(405, { ok: false });
  if (!ONESIGNAL_APP_ID || !ONESIGNAL_API_KEY) return reply(503, { ok: false, error: "push_not_configured" });

  try {
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false },
    });
    const { data: authData } = await admin.auth.getUser(token);
    const user = authData?.user;
    if (!user) return reply(401, { ok: false, error: "unauthorized" });

    const { data: perfil } = await admin.from("users")
      .select("id, name, business_name, user_type").eq("id", user.id).maybeSingle();
    if (!perfil || perfil.user_type !== "merchant") return reply(403, { ok: false, error: "forbidden" });

    let kind = "promotion";
    try { const b = await req.json(); if (b?.kind === "story") kind = "story"; } catch (_) { /* corpo opcional */ }

    const since = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const table = kind === "story" ? "stories" : "promotions";
    const { data: item } = await admin.from(table)
      .select(kind === "story" ? "id, created_at" : "id, title, created_at")
      .eq("author_id", user.id).gte("created_at", since)
      .order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (!item) return reply(200, { ok: false, skipped: "no_recent_item" });

    const itemKey = `${kind}:${item.id}`;
    const { error: logErr } = await admin.from("push_dispatch_log").insert({ item_key: itemKey, user_id: user.id });
    if (logErr) return reply(200, { ok: false, skipped: "already_sent" });

    const loja = (perfil.business_name || perfil.name || "Uma loja").slice(0, 60);
    const title = kind === "story" ? "Novo story" : "Nova promoção 🔥";
    const message = kind === "story"
      ? `${loja} publicou um story. Confira!`
      : `${loja} publicou: ${String((item as { title?: string }).title ?? "Nova oferta").slice(0, 80)}`;
    const url = kind === "story" ? APP_URL : `${APP_URL}/?promo=${item.id}`;

    const response = await fetch("https://onesignal.com/api/v1/notifications", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Key ${ONESIGNAL_API_KEY}` },
      body: JSON.stringify({
        app_id: ONESIGNAL_APP_ID,
        included_segments: ["All"],
        headings: { en: title, pt: title },
        contents: { en: message, pt: message },
        url,
      }),
    });
    return reply(200, { ok: response.ok });
  } catch (_e) {
    return reply(500, { ok: false });
  }
});
