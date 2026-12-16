// web-push — envia notificações para a barra do celular (Web Push padrão).
// Chamado só pelo banco (gatilho em public.notifications via pg_net), autenticado pelo
// cabeçalho x-push-secret, cujo valor fica no Supabase Vault (push_hook_secret).
// O par de chaves VAPID é gerado aqui na primeira execução e guardado no Vault (push_vapid):
// a chave privada nunca sai do servidor. Não precisa de secrets configurados à mão.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import { generateVapidKeys, sendPush, type PushSub } from "./webpush.ts";

const SUBJECT = Deno.env.get("APP_URL") ?? "https://wonderful-dodol-b53606.netlify.app";
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

type Config = { hook_secret: string | null; vapid: { publicKey: string; privateJwk: string } | null };
let cached: Config | null = null;

async function loadConfig(): Promise<Config> {
  if (cached?.hook_secret && cached?.vapid) return cached;
  const { data, error } = await admin.rpc("pc_push_server_config");
  if (error) throw error;
  let cfg = data as Config;
  if (!cfg?.vapid) {
    const keys = await generateVapidKeys();
    await admin.rpc("pc_push_store_vapid", { p_public: keys.publicKey, p_private_jwk: keys.privateJwk });
    const again = await admin.rpc("pc_push_server_config"); // outra instância pode ter gravado antes
    cfg = again.data as Config;
  }
  cached = cfg;
  return cfg;
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

type Batch = { user_ids: string[]; title: string; body: string; url?: string | null };

async function deliver(batches: Batch[], vapid: { publicKey: string; privateJwk: string }) {
  let sent = 0, failed = 0;
  const dead: string[] = [];
  const statuses: Record<string, number> = {};
  for (const b of batches.slice(0, 50)) {
    const ids = (b.user_ids || []).filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 5000);
    if (!ids.length) continue;
    const payload = {
      title: String(b.title || "Menu da Cidade").slice(0, 120),
      body: String(b.body || "").slice(0, 300),
      url: b.url && String(b.url).startsWith("promocity://") ? String(b.url).slice(0, 300) : null,
      tag: b.url ? String(b.url).slice(0, 100) : undefined,
    };
    for (let i = 0; i < ids.length; i += 500) {
      const { data: subs } = await admin.rpc("pc_push_targets", { p_user_ids: ids.slice(i, i + 500) });
      const list = (subs || []) as PushSub[];
      // até 20 envios simultâneos
      for (let j = 0; j < list.length; j += 20) {
        const results = await Promise.allSettled(
          list.slice(j, j + 20).map((s) => sendPush(s, payload, { ...vapid, subject: SUBJECT })),
        );
        results.forEach((r, k) => {
          const st = r.status === "fulfilled" ? r.value : 0;
          statuses[st] = (statuses[st] || 0) + 1;
          if (st >= 200 && st < 300) sent++;
          else {
            failed++;
            if (st === 404 || st === 410) dead.push(list[j + k].endpoint);
          }
        });
      }
    }
  }
  if (dead.length) await admin.rpc("pc_push_drop", { p_endpoints: dead });
  console.log(JSON.stringify({ push: "done", sent, failed, removed: dead.length, statuses }));
  return { sent, failed, removed: dead.length };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("method not allowed", { status: 405 });
  let cfg: Config;
  try { cfg = await loadConfig(); } catch (_) { return Response.json({ ok: false, error: "config" }, { status: 500 }); }
  const given = req.headers.get("x-push-secret") ?? "";
  if (!cfg.hook_secret || !given || !safeEqual(given, cfg.hook_secret)) {
    return Response.json({ ok: false }, { status: 401 });
  }
  let body: { batches?: Batch[]; action?: string } = {};
  try { body = await req.json(); } catch (_) { /* corpo vazio */ }
  if (body.action === "init") return Response.json({ ok: true, publicKey: cfg.vapid?.publicKey ?? null });
  if (!cfg.vapid || !Array.isArray(body.batches)) return Response.json({ ok: false, error: "bad_request" }, { status: 400 });

  const work = deliver(body.batches, cfg.vapid).catch(() => ({ sent: 0, failed: -1, removed: 0 }));
  // responde logo ao banco e continua enviando em segundo plano
  // deno-lint-ignore no-explicit-any
  const er = (globalThis as any).EdgeRuntime;
  if (er?.waitUntil) { er.waitUntil(work); return Response.json({ ok: true, queued: true }, { status: 202 }); }
  return Response.json({ ok: true, ...(await work) });
});
