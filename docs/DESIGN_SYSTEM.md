# PromoAppIvaí — Design System

Arquivo: `css/ds.css`, carregado **depois** de `css/style.css`. Para mudar a
aparência do app, edite os tokens no `:root` de `ds.css`. Não espalhe cores
soltas no código.

## Tokens
| Grupo | Tokens |
|---|---|
| Marca | `--ds-blue-50/100/500/600/700` (`600` = cor principal e ações) |
| Texto | `--ds-ink` (títulos e preços), `--ds-text`, `--ds-text-2`, `--ds-text-3` (metadados), `--ds-text-4` (placeholders) |
| Superfícies | `--ds-bg` (fundo), `--ds-surface` (cartões), `--ds-muted` (campos e placeholders), `--ds-line`, `--ds-line-2` |
| Semânticas | `--ds-green` (só WhatsApp e sucesso), `--ds-red` (desconto e erro), `--ds-amber` (prazo acabando) |
| Tipografia | Plus Jakarta Sans; escala `--ds-fs-xs` (12) a `--ds-fs-2xl` (24) |
| Espaçamento | base 4px: `--ds-1` a `--ds-8`; margem lateral `--ds-gutter` (16px) |
| Raios | `--ds-r-sm` 8 · `md` 12 · `lg` 16 · `xl` 20 · `full` |
| Sombras | `--ds-sh-1` (repouso) · `--ds-sh-2` (cartões) · `--ds-sh-3` (modais e destaques) |
| Movimento | `--ds-fast` 140ms · `--ds-med` 220ms · `--ds-ease` |

Regras:
- Preço, nome e descrição sempre em neutro. Azul é para ação e identidade.
- Verde só para WhatsApp.

## Componentes
| Componente | Classes |
|---|---|
| Botões | `.btn` + `.btn-primary` / `.btn-secondary` / `.btn-danger` / `.btn-whatsapp`; `.btn-sm`, `.btn-block`, estado `.is-loading`, `:disabled` |
| Campos | `.form-group input/select/textarea` (16px para o iOS não dar zoom), `.ds-search`, `.ds-file` (seletor de imagem), `.ds-switch-row` + `.ds-switch` |
| Chips | `.home-cat-chip` (+ `--active`), contêiner `.ds-chips` |
| Card de promoção | `.promo-card.pcard`, com mídia, selos (`.pcard-off`, `.pcard-hot`), loja, título, preço, validade, ações e CTA |
| Card de loja | `.store-card--cover`: capa, logo, nome, categoria, endereço e status aberto/fechado |
| Card de produto (vitrine) | `.sf-card`: imagem quadrada, nome, preço e botão `+` circular azul |
| Eventos | `.ev-hero` (destaque), `.ev-tile` (trilho), `.ev-row` (lista), `.ev-dateblock`, página `.evd-*` |
| Carrinho | `.cart-drawer`, `.cart-item` com contador `.cart-item-controls`, rodapé com subtotal e total |
| Estados | `.empty-state` (ícone + h3 + p), `.ds-skel` (carregamento), `.toast` (máx. 2 na tela) |
| Navegação | `.app-header` translúcido, `.bottom-nav` com indicador da aba ativa, área segura (`env(safe-area-inset-*)`) |

## Imagens
- Toda imagem de lista usa `loading="lazy"` e `decoding="async"`, com `object-fit: cover` e proporção fixa (`aspect-ratio`).
- Sem imagem, o app mostra um estado neutro com ícone. **Nunca** uma imagem de exemplo.
- Eventos: imagens enviadas são comprimidas no aparelho até 1600px antes do upload.
