# Planos e créditos — PromoAppIvaí

Toda a regra fica **no banco de dados** (Supabase). O frontend só *mostra* o saldo;
quem bloqueia é o servidor. Editar o navegador não libera nada.

## Cota gratuita (por conta de comerciante)

| Item       | Limite gratuito | Chave em `app_config` |
|------------|-----------------|-----------------------|
| Promoções  | 5               | `free_promotions`     |
| Stories    | 3               | `free_stories`        |
| Produtos da loja (destaques) | 50 | `free_highlights`     |

### Política de contagem
- **Cada publicação consome 1 crédito** no momento do INSERT (trigger no banco).
- **Excluir não devolve crédito.** Sem isso, publicar → apagar → publicar seria ilimitado.
- **Reativar uma promoção vencida consome 1 crédito** (equivale a publicar de novo).
- Editar texto, preço ou imagem de uma promoção ativa **não** consome crédito.
- Stories duram o tempo escolhido (1, 3, 6, 12 ou 24 h); o banco limita ao máximo de `story_hours` (24 h).
- Promoções podem durar no máximo **60 dias** (`promo_max_days`), e a data de fim precisa estar no futuro.
- Os créditos gratuitos são **vitalícios por conta**, sem renovação mensal. Para mudar
  isso é preciso uma decisão de negócio e um job agendado. Hoje não existe.
- Só contas `merchant` podem publicar. Consumidores e motoboys recebem um erro.
- Os contadores (`promocoes_usadas`, `vitrines_usadas`, `destaques_usados`), `plano` e
  `data_expiracao_pro` **não podem ser alterados pelo cliente**: o trigger
  `pc_protect_users` ignora essas colunas. Só o backend altera, com a flag interna `pc.internal`.

### Erros devolvidos
O banco levanta `LIMITE_PROMOTION`, `LIMITE_STORY` ou `LIMITE_HIGHLIGHT`
(errcode P0001). O app (`pagamento.tratarErroLimite`) mostra o modal do Plano Pro.

### Saldo exibido
O RPC `pc_credit_status(kind)` devolve `{pode, usadas, limite, restantes, plano}`.
Os elementos com `data-creditos="promocoes|stories"` mostram, por exemplo,
"Créditos gratuitos: 3 de 5 restantes".

### Contas múltiplas (limitação conhecida)
Os créditos são por conta. Já foram bloqueados:
- criar perfil já como Pro;
- zerar contadores;
- promover a si mesmo a admin.

Uma pessoa ainda pode criar **outra conta com outro e-mail**. Mitigações futuras
possíveis (não implementadas):
- verificação de telefone/WhatsApp ou CNPJ;
- aprovação manual de comerciantes.

## Plano Pro
- Pagamento por **Stripe Checkout (assinatura mensal)**.
  - `netlify/functions/criar-checkout-session.js` exige o login do Supabase
    (Bearer token), aceita só comerciantes e recusa quem já é Pro.
- O plano **só é ativado pelo webhook** `netlify/functions/webhook-stripe.js`
  (assinatura validada com `STRIPE_WEBHOOK_SECRET`), que chama `ativar_plano_pro`
  (somente service_role). Nenhuma tela do app ativa o plano.
- Cancelamento ou falha de pagamento → `revogar_plano_pro`.
  `verificar_expiracoes()` rebaixa quem passou da data.
- Pro = publicações ilimitadas enquanto `plano='pro'` e a data não venceu.
  Ativar o Pro **não** zera os contadores. Ao voltar para o gratuito, vale o saldo que já existia.

### Preço
**Não definido.** O valor cobrado é o do *Price* configurado na Stripe (`STRIPE_PRICE_ID`).
Para exibir o preço no app:

```sql
update public.app_config set value = to_jsonb(29.90) where key = 'plan_pro_price_brl';
```

O número precisa ser **igual** ao do Price na Stripe. Enquanto for `null`, o app não mostra
preço nenhum. Para desligar novas assinaturas:

```sql
update public.app_config set value = 'false'::jsonb where key = 'plan_pro_checkout_enabled';
```
