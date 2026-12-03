# PromoAppIvaí — Configuração, migrações e publicação

## 1. Variáveis no Netlify (Site configuration → Environment variables)
| Variável | Uso |
|---|---|
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | Geradas em `js/env.js` pelo `build.js` (chave pública) |
| `SUPABASE_SERVICE_ROLE_KEY` | Só nas Netlify Functions. **Nunca** no frontend |
| `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID`, `STRIPE_WEBHOOK_SECRET` | Checkout e webhook do Plano Pro |
| `APP_URL` | Opcional. Padrão: URL do site no Netlify |

Webhook na Stripe: `https://<site>/.netlify/functions/webhook-stripe`. Eventos:
- `checkout.session.completed`
- `invoice.paid`
- `invoice.payment_failed`
- `customer.subscription.updated`
- `customer.subscription.deleted`

## 2. Supabase — ações manuais pendentes
1. **Rotacionar a REST API Key do OneSignal.** A chave antiga ficou no código público.
   Depois cadastre a nova como segredo da Edge Function:
   Dashboard → Edge Functions → Secrets → `ONESIGNAL_API_KEY` (e `ONESIGNAL_APP_ID`).
   Em seguida, publique de novo `supabase/functions/notify-push` a partir do repositório.
   A versão do repositório não tem chave embutida.
2. **Authentication → Password security:** ative "Leaked password protection".
3. **Preço do Plano Pro:** veja `docs/PLANOS_E_CREDITOS.md`.
4. (Opcional) Agende `select public.verificar_expiracoes();` uma vez por dia com pg_cron.
   O webhook já cobre o caso normal.
5. **Administrador:** a coluna `users.is_admin` dá acesso ao painel (aprovar motoboys,
   moderar eventos). Só pode ser alterada via SQL:
   ```sql
   update public.users set is_admin = true where id = '<uuid>';
   ```
   Como o trigger protege essa coluna, rode o comando no SQL Editor com
   `select set_config('pc.internal','1',true);` na mesma transação.

## 3. Migrações (pasta `sql/migrations`, já aplicadas em produção em 2026-12-03)
| Arquivo | Conteúdo |
|---|---|
| `20261203_01_seguranca.sql` | RLS, proteção do perfil (plano, contadores, admin), likes por trigger, notificações, entregas, storage por pasta |
| `20261203_02_creditos_planos.sql` | `app_config`, créditos 5/3/2 no banco, stories 24 h, status de créditos, notificações de conteúdo novo |
| `20261203_03_likes_rpc_compat.sql` | RPCs antigas de like viram somente leitura (compatibilidade) |
| `20261203_04_motoboys_eventos_admin.sql` | Estados do motoboy, disponibilidade real, bloqueio de entrega sem motoboy, tabela `events` com moderação, painel admin |
| `20261203_05_admin_policy_fix.sql` | `pc_am_admin()` para políticas acessíveis a visitantes |

**Backup:** o schema `backup_20261203` guarda as cópias de `users` e das demais tabelas
alteradas. A tag git `backup-pre-missao-20261203` marca o código anterior.
Nenhuma migração apagou linhas. A única mudança de dado foi `users.email` passar a
`NULL`, porque o e-mail fica em `auth.users` e a cópia está no backup.

## 4. Publicação
O Netlify publica o branch `master`. Para publicar:
```bash
git checkout master
git merge --ff-only claude/sharp-babbage-0vjku6
git push origin master
```
Depois do deploy:
- abra o site;
- force a atualização: o service worker está em `promocity-cache-v23` e os assets em `?v=20261203a`.

## 5. Roteiro de teste manual (após publicar)
- [ ] Visitante abre a home: stories em sacolinha, carrossel de promoções e eventos aprovados.
- [ ] Comerciante novo publica 5 promoções; a 6ª abre o modal do Plano Pro. O mesmo vale para o 4º story.
- [ ] O pill "Créditos gratuitos" mostra o saldo certo.
- [ ] Sem motoboy aprovado e disponível: o botão de entrega some, e o pedido por WhatsApp funciona.
- [ ] Motoboy novo vê "Aguardando aprovação". Admin aprova, o motoboy liga a disponibilidade e o botão de entrega aparece.
- [ ] Usuário envia um evento: fica pendente. O admin aprova e o evento aparece na home e em Eventos.
- [ ] Assinatura Pro: teste **somente** com a Stripe em modo de teste (cartão 4242…).
