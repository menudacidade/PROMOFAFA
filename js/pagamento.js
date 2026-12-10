/**
 * PAGAMENTO.JS — PROMOCITY
 * Sistema freemium completo com integração Mercado Pago.
 *
 * Contadores INDEPENDENTES:
 *   promoções → free_promotions por MÊS (renova dia 1º, horário de Brasília) | ilimitado (Pro)
 *   stories   → free_stories por MÊS | ilimitado (Pro)
 *   produtos  → free_highlights publicados AO MESMO TEMPO (apagar libera vaga) | Pro sem limite visível
 *   Regras reais nos triggers do Supabase (migração 20261210_13_limites_mensais.sql).
 *
 * Checkout: Netlify Function criar-checkout-session.js (Stripe).
 */

// ── Constantes ──────────────────────────────────────────────────────────────
// Limites e preço vêm do banco (tabela app_config / RPC get_my_plan).
// Os valores abaixo são apenas fallback de exibição; a validação real é feita
// por triggers no Supabase (migração 20261203_02_creditos_planos.sql).
let PRECO_PLANO_PRO        = null;   // null = preço não configurado (exibido no checkout Stripe)
let LIMITE_PROMOCOES       = 5;
let LIMITE_VITRINES        = 3;
let LIMITE_DESTAQUES       = 30; // valor real vem do banco (app_config.free_highlights)
const DIAS_AVISO_EXPIRACAO = 3;   // banner aparece N dias antes de expirar

const pagamento = {

  // ── Estado ────────────────────────────────────────────────────────────────
  _planoAtual:       null,   // 'gratuito' | 'pro'
  _expiracao:        null,   // Date | null
  _promocoesUsadas:  0,
  _vitrinesUsadas:   0,
  _destaqquesUsados: 0,
  _creditos:         null,   // resposta de get_my_plan()
  _carregando:       false,
  _bannerExibido:    false,

  // ── Inicialização ─────────────────────────────────────────────────────────

  /**
   * Deve ser chamado após o login do comerciante.
   * Carrega estado do plano, processa retorno de pagamento e exibe avisos.
   */
  async init() {
    this._processarRetornoPagamento();
    await this._atualizarEstadoPlano();
    this.renderCreditos();
    this._atualizarBadgeUI();
    this._verificarBannerExpiracao();
  },

  // ── Verificações de limite (3 recursos independentes) ─────────────────────

  /**
   * Verifica se pode publicar promoção no feed.
   * Abre modal de upgrade com mensagem de "promoção" se bloqueado.
   * @returns {Promise<boolean>}
   */
  async podePublicar() {
    return this._verificarLimite('verificar_limite_promocao', 'promocao');
  },

  /**
   * Verifica se pode publicar vitrine (story).
   * Abre modal de upgrade com mensagem de "vitrine" se bloqueado.
   * @returns {Promise<boolean>}
   */
  async podePublicarVitrine() {
    return this._verificarLimite('verificar_limite_vitrine', 'vitrine');
  },

  /**
   * Verifica se pode adicionar produto em destaque.
   * Abre modal de upgrade com mensagem de "destaque" se bloqueado.
   * @returns {Promise<boolean>}
   */
  async podeAdicionarDestaque() {
    return this._verificarLimite('verificar_limite_destaque', 'destaque');
  },

  /**
   * Função interna genérica para verificar qualquer limite via RPC.
   * @param {string} rpcNome   - nome da RPC no Supabase
   * @param {string} motivo    - 'promocao' | 'vitrine' | 'destaque'
   */
  async _verificarLimite(rpcNome, motivo) {
    try {
      const { data: { user } } = await supabaseClient.auth.getUser();
      if (!user) return false;

      const { data, error } = await supabaseClient.rpc(rpcNome, {
        p_user_id: user.id
      });

      if (error) {
        // Falha fechada: se a RPC não responder, NÃO liberar publicação (evita freemium bypass).
        console.error(`[Pagamento] RPC ${rpcNome} falhou — bloqueando:`, error.message, error);
        if (typeof ui !== 'undefined' && ui.showToast) {
          ui.showToast('Não foi possível verificar seu plano. Tente de novo ou atualize a página.', 'error');
        }
        return false;
      }

      // Atualiza estado local com dados frescos do servidor
      this._planoAtual = data?.plano || 'gratuito';
      if (data && data.limite > 0) {
        if (motivo === 'promocao') LIMITE_PROMOCOES = data.limite;
        if (motivo === 'vitrine')  LIMITE_VITRINES  = data.limite;
        if (motivo === 'destaque') LIMITE_DESTAQUES = data.limite;
      }
      if (motivo === 'promocao') this._promocoesUsadas  = data?.usadas ?? 0;
      if (motivo === 'vitrine')  this._vitrinesUsadas   = data?.usadas ?? 0;
      if (motivo === 'destaque') this._destaqquesUsados = data?.usadas ?? 0;
      this._atualizarBadgeUI();

      if (!data?.pode) {
        this.abrirModalUpgrade(motivo);
        return false;
      }

      return true;
    } catch (err) {
      console.error(`[Pagamento] Erro ao verificar limite (${motivo}):`, err);
      if (typeof ui !== 'undefined' && ui.showToast) {
        ui.showToast('Não foi possível verificar seu plano. Tente de novo.', 'error');
      }
      return false;
    }
  },

  // ── Incremento de contadores ───────────────────────────────────────────────

  /** Registra publicação de promoção no feed. */
  async registrarPublicacao() {
    await this._incrementar('incrementar_promocao', '_promocoesUsadas');
  },

  /** Registra publicação de vitrine (story). */
  async registrarVitrine() {
    await this._incrementar('incrementar_vitrine', '_vitrinesUsadas');
  },

  /** Registra adição de produto em destaque. */
  async registrarDestaque() {
    await this._incrementar('incrementar_destaque', '_destaqquesUsados');
  },

  async _incrementar(_rpcNome, _campoLocal) {
    // Os créditos agora são consumidos pelo próprio banco (triggers) no momento
    // da publicação. Aqui apenas recarregamos o saldo para atualizar a interface.
    await this._atualizarEstadoPlano();
    this.renderCreditos();
  },

  // ── Carregamento do estado do plano ───────────────────────────────────────

  async _atualizarEstadoPlano() {
    try {
      const { data: { user } } = await supabaseClient.auth.getUser();
      if (!user) return;

      const { data, error } = await supabaseClient.rpc('get_my_plan');
      if (error || !data) return;

      this._creditos         = data;
      this._planoAtual       = data.plano === 'pro' ? 'pro' : 'gratuito';
      this._expiracao        = data.data_expiracao_pro ? new Date(data.data_expiracao_pro) : null;
      this._promocoesUsadas  = data.promocoes?.usadas  || 0;
      this._vitrinesUsadas   = data.stories?.usadas    || 0;
      this._destaqquesUsados = data.destaques?.usadas  || 0;
      if (data.promocoes?.limite > 0) LIMITE_PROMOCOES = data.promocoes.limite;
      if (data.stories?.limite > 0)   LIMITE_VITRINES  = data.stories.limite;
      if (data.destaques?.limite > 0) LIMITE_DESTAQUES = data.destaques.limite;
      const preco = Number(data.preco);
      PRECO_PLANO_PRO = Number.isFinite(preco) && preco > 0 ? preco : null;
      this._atualizarTextoPreco();
    } catch (err) {
      console.warn('[Pagamento] Erro ao carregar estado do plano:', err);
    }
  },

  /** Texto do preço: só exibe valor se configurado em app_config.plan_pro_price_brl */
  _textoPreco() {
    return PRECO_PLANO_PRO
      ? 'R$\u00a0' + PRECO_PLANO_PRO.toFixed(2).replace('.', ',') + '/mês'
      : '';
  },

  _atualizarTextoPreco() {
    const precoEl = document.querySelector('#modal-upgrade-pro .upgrade-preco');
    const precoBox = document.querySelector('#modal-upgrade-pro .upgrade-preco-box');
    if (precoEl) {
      if (PRECO_PLANO_PRO) {
        precoEl.textContent = 'R$ ' + PRECO_PLANO_PRO.toFixed(2).replace('.', ',');
        if (precoBox) precoBox.classList.remove('hidden');
      } else if (precoBox) {
        precoBox.classList.add('hidden');
      }
    }
    const btn = document.getElementById('btn-assinar-pro');
    if (btn && !this._carregando) {
      btn.innerHTML = '<i class="fas fa-crown"></i> Assinar Plano Pro' + (PRECO_PLANO_PRO ? ' — ' + this._textoPreco() : '');
    }
  },

  /**
   * Resumo dos créditos para a interface.
   * @returns {{plano:string, promocoes:object, stories:object, destaques:object}|null}
   */
  getCreditos() {
    return this._creditos;
  },

  /** Atualiza todos os elementos [data-creditos] com o saldo atual. */
  renderCreditos() {
    const c = this._creditos;
    document.querySelectorAll('[data-creditos]').forEach((el) => {
      if (!c) { el.textContent = ''; return; }
      const tipo = el.getAttribute('data-creditos'); // 'promocoes' | 'stories' | 'destaques'
      const info = c[tipo];
      if (!info) { el.textContent = ''; return; }
      const nomes = { promocoes: ['promoção', 'promoções'], stories: ['story', 'stories'], destaques: ['produto', 'produtos'] };
      const [sing, plur] = nomes[tipo] || ['crédito', 'créditos'];
      if (c.plano === 'pro') {
        el.textContent = 'Plano Pro ativo: ' + plur + ' ilimitados';
        el.dataset.state = 'pro';
      } else if (tipo === 'destaques') {
        const r = info.restantes ?? 0;
        el.textContent = 'Vitrine grátis: ' + (info.usadas ?? 0) + ' de ' + info.limite + ' produtos'
          + (r > 0 ? '' : ' (cheia)');
        el.dataset.state = r > 5 ? 'ok' : (r > 0 ? 'warn' : 'empty');
      } else {
        const r = info.restantes ?? 0;
        const renova = this._textoRenovacao(info.renova_em);
        el.textContent = r > 0
          ? 'Grátis este mês: ' + r + ' de ' + info.limite + ' ' + plur + ' restante' + (r === 1 ? '' : 's')
          : (tipo === 'stories' ? 'Seus ' : 'Suas ') + info.limite + ' ' + plur + ' grátis deste mês acabaram' + (renova ? ' · renovam ' + renova : '');
        el.dataset.state = r > 0 ? 'ok' : 'empty';
      }
    });
  },

  /** "em 1º de janeiro" a partir de 'AAAA-MM-01'. */
  _textoRenovacao(iso) {
    const m = /^(\d{4})-(\d{2})-\d{2}/.exec(String(iso || ''));
    if (!m) return '';
    const meses = ['janeiro','fevereiro','março','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'];
    return 'em 1º de ' + meses[Number(m[2]) - 1];
  },

  /**
   * Depois de publicar um produto: avisa quando faltam 5 ou menos vagas na vitrine grátis.
   */
  avisarVitrineQuaseCheia() {
    const d = this._creditos?.destaques;
    if (!d || this._creditos.plano === 'pro' || !(d.limite > 0)) return;
    const r = d.restantes ?? 0;
    if (r > 5 || typeof ui === 'undefined' || !ui.showToast) return;
    ui.showToast(r === 0
      ? 'Sua vitrine grátis ficou cheia (' + d.limite + ' produtos). Apague um produto para liberar espaço ou assine o Plano Pro.'
      : 'Você está quase no limite da vitrine grátis: ' + d.usadas + ' de ' + d.limite + ' produtos.', 'warning');
  },

  /**
   * Trata erros vindos do banco ao publicar (ex.: LIMITE_PROMOTION).
   * @returns {boolean} true se o erro era de limite e o modal foi aberto
   */
  tratarErroLimite(err) {
    const msg = String(err?.message || err || '');
    const m = msg.match(/LIMITE_(PROMOTION|STORY|HIGHLIGHT)/);
    if (!m) return false;
    const motivo = { PROMOTION: 'promocao', STORY: 'vitrine', HIGHLIGHT: 'destaque' }[m[1]];
    this._atualizarEstadoPlano().then(() => this.renderCreditos());
    this.abrirModalUpgrade(motivo);
    return true;
  },

  // ── Modal de Upgrade ──────────────────────────────────────────────────────

  /**
   * Abre o modal de upgrade com mensagem adequada ao recurso bloqueado.
   * @param {'promocao'|'vitrine'|'destaque'} motivo
   */
  abrirModalUpgrade(motivo = 'promocao') {
    const modal = document.getElementById('modal-upgrade-pro');
    if (!modal) {
      console.warn('[Pagamento] Modal #modal-upgrade-pro não encontrado no HTML');
      return;
    }

    // Textos dinâmicos por motivo
    const renova = this._textoRenovacao(this._creditos?.promocoes?.renova_em);
    const textos = {
      promocao: {
        titulo: `Você usou suas ${LIMITE_PROMOCOES} promoções grátis deste mês!`,
        sub:    `Elas renovam ${renova || 'no dia 1º'}. Ou assine o <strong>Plano Pro</strong> e publique promoções sem limite.`
      },
      vitrine: {
        titulo: `Você usou seus ${LIMITE_VITRINES} stories grátis deste mês!`,
        sub:    `Eles renovam ${renova || 'no dia 1º'}. Ou assine o <strong>Plano Pro</strong> e publique stories sem limite.`
      },
      destaque: {
        titulo: `Sua vitrine grátis está cheia (${LIMITE_DESTAQUES} produtos)!`,
        sub:    'Apague um produto para liberar espaço, ou assine o <strong>Plano Pro</strong> e cadastre quantos produtos quiser.'
      }
    };

    const cfg = textos[motivo] || textos.promocao;

    const titleEl = document.getElementById('upgrade-modal-title');
    const subEl   = document.getElementById('upgrade-modal-subtitle');
    if (titleEl) titleEl.textContent = cfg.titulo;
    if (subEl)   subEl.innerHTML     = cfg.sub;

    // Guarda o motivo no dataset para eventuais uso futuro
    modal.dataset.motivo = motivo;

    modal.classList.remove('hidden');
    modal.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
  },

  fecharModalUpgrade() {
    const modal = document.getElementById('modal-upgrade-pro');
    if (!modal) return;
    modal.classList.add('hidden');
    modal.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
  },

  // ── Banner de aviso de expiração ──────────────────────────────────────────

  /**
   * Exibe banner fixo no topo se o plano Pro expira em ≤ DIAS_AVISO_EXPIRACAO dias.
   */
  _verificarBannerExpiracao() {
    if (this._planoAtual !== 'pro' || !this._expiracao || this._bannerExibido) return;

    const agora      = new Date();
    const msRestantes = this._expiracao.getTime() - agora.getTime();
    const diasRestantes = Math.ceil(msRestantes / (1000 * 60 * 60 * 24));

    if (diasRestantes > DIAS_AVISO_EXPIRACAO || diasRestantes <= 0) return;

    this._bannerExibido = true;

    const banner = document.createElement('div');
    banner.id = 'banner-expiracao-pro';
    banner.className = 'banner-expiracao-pro';
    banner.innerHTML = `
      <span class="banner-exp-texto">
        <i class="fas fa-clock"></i>
        Seu Plano Pro expira em <strong>${diasRestantes} dia${diasRestantes > 1 ? 's' : ''}</strong>.
        Renove para não perder o acesso.
      </span>
      <button type="button" class="banner-exp-btn" id="banner-exp-renovar">
        Renovar agora
      </button>
      <button type="button" class="banner-exp-fechar" id="banner-exp-fechar" aria-label="Fechar aviso">
        <i class="fas fa-times"></i>
      </button>
    `;

    document.body.prepend(banner);

    document.getElementById('banner-exp-renovar')?.addEventListener('click', () => {
      this.iniciarCheckout();
    });
    document.getElementById('banner-exp-fechar')?.addEventListener('click', () => {
      banner.remove();
    });
  },

  // ── Checkout Stripe (Netlify Function) ────────────────────────────────────

  /**
   * Cria preferência via Netlify Function e redireciona para o checkout.
   * O ACCESS_TOKEN nunca passa pelo frontend.
   */
  async iniciarCheckout() {
    if (this._carregando) return;
    this._carregando = true;

    const btnAssinar = document.getElementById('btn-assinar-pro');
    if (btnAssinar) {
      btnAssinar.disabled = true;
      btnAssinar.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Aguarde...';
    }

    try {
      const { data: { user } } = await supabaseClient.auth.getUser();
      if (!user) throw new Error('Usuário não autenticado');

      const { data: { session } } = await supabaseClient.auth.getSession();
      if (!session?.access_token) throw new Error('Sessão expirada. Entre novamente.');

      // O servidor identifica o usuário pelo token (não confia em userId do corpo).
      const resposta = await fetch('/.netlify/functions/criar-checkout-session', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + session.access_token
        },
        body: JSON.stringify({})
      });

      if (!resposta.ok) {
        const erro = await resposta.json().catch(() => ({}));
        throw new Error(erro.erro || `Erro HTTP ${resposta.status}`);
      }

      const dados = await resposta.json();

      // checkout_url já vem com a URL correta para o ambiente (sandbox ou produção).
      // BUG ANTERIOR: usava `init_point || sandbox_init_point`, que sempre escolhia
      // init_point (checkout de PRODUÇÃO), quebrando testes com cartões de sandbox.
      const urlCheckout = dados.checkout_url || dados.init_point || dados.sandbox_init_point;
      if (!urlCheckout) throw new Error('URL de checkout não recebida');

      this.fecharModalUpgrade();
      window.location.href = urlCheckout;

    } catch (err) {
      console.error('[Pagamento] Erro ao iniciar checkout:', err);
      if (typeof ui !== 'undefined' && ui.showToast) {
        ui.showToast('Erro ao abrir pagamento: ' + err.message, 'error');
      }
    } finally {
      this._carregando = false;
      if (btnAssinar) {
        btnAssinar.disabled = false;
        btnAssinar.innerHTML = '<i class="fas fa-crown"></i> Assinar Plano Pro' +
          (PRECO_PLANO_PRO ? ' — ' + this._textoPreco() : '');
      }
    }
  },

  // ── Retorno de Pagamento ──────────────────────────────────────────────────

  /**
   * Processa os parâmetros de retorno na URL (?pagamento=sucesso|falha|pendente).
   * Deve ser chamado cedo, antes dos outros módulos.
   *
   * Correção da race condition:
   *   Após retorno do checkout MP com ?pagamento=sucesso, o webhook pode ainda estar
   *   processando. Em vez de assumir sucesso otimisticamente (o que era sobrescrito
   *   pelo próximo podePublicar()), fazemos polling do banco por até 10 segundos.
   *   Só mostramos o toast de sucesso quando o banco confirmar plano='pro'.
   */
  _processarRetornoPagamento() {
    const params = new URLSearchParams(window.location.search);
    const status = params.get('pagamento');

    if (!status) return;

    // Limpa URL imediatamente
    window.history.replaceState({}, document.title, window.location.pathname);

    // Aguarda 1 s para garantir que ui já carregou
    setTimeout(async () => {
      if (status === 'sucesso') {
        if (typeof ui !== 'undefined') {
          ui.showToast('⏳ Verificando pagamento...', 'info');
        }
        // Polling: tenta confirmar plano='pro' no banco por até ~10s (5 tentativas × 2s)
        // Isso resolve a race condition entre o redirect e o webhook.
        await this._aguardarConfirmacaoBanco();

      } else if (status === 'falha') {
        if (typeof ui !== 'undefined') {
          ui.showToast('Pagamento não aprovado. Tente novamente ou use outro método.', 'error');
        }

      } else if (status === 'pendente') {
        if (typeof ui !== 'undefined') {
          ui.showToast('Pagamento pendente. Assim que confirmado, seu Plano Pro será ativado!', 'warning');
        }

      } else if (status === 'cancelado') {
        if (typeof ui !== 'undefined') {
          ui.showToast('Pagamento cancelado. Você pode assinar quando quiser.', 'info');
        }
      }
    }, 1000);
  },

  /**
   * Faz polling do banco por até ~10 segundos aguardando o webhook
   * atualizar plano='pro'. Resolve a race condition entre o redirect
   * do Mercado Pago e o processamento do webhook no Netlify.
   */
  async _aguardarConfirmacaoBanco() {
    const MAX_TENTATIVAS = 5;
    const INTERVALO_MS   = 2000;

    for (let tentativa = 1; tentativa <= MAX_TENTATIVAS; tentativa++) {
      await new Promise(resolve => setTimeout(resolve, INTERVALO_MS));

      await this._atualizarEstadoPlano();

      if (this._planoAtual === 'pro') {
        // Banco confirmou: plano atualizado pelo webhook
        this._bannerExibido = false;
        this._atualizarBadgeUI();
        this.renderCreditos();
        if (typeof auth !== 'undefined' && typeof auth.loadUser === 'function') {
          try { await auth.loadUser(); } catch (_) {}
        }
        if (typeof ui !== 'undefined') {
          ui.showToast('🎉 Pagamento aprovado! Seu Plano Pro já está ativo.', 'success');
        }
        return;
      }
    }

    // Timeout: webhook demorou mais do que o esperado
    // Informa o usuário sem mostrar sucesso falso
    console.warn('[MP-DEBUG] Timeout: banco não atualizou em', MAX_TENTATIVAS * INTERVALO_MS, 'ms');
    if (typeof ui !== 'undefined') {
      ui.showToast(
        '⚠️ Pagamento em processamento. Caso não libere em alguns minutos, entre em contato.',
        'warning'
      );
    }
  },

  // ── Badge PRO ─────────────────────────────────────────────────────────────

  /** Mostra/oculta todos os elementos .badge-pro na tela. */
  _atualizarBadgeUI() {
    const isPro = this._planoAtual === 'pro';
    document.querySelectorAll('.badge-pro').forEach(el => {
      el.style.display = isPro ? 'inline-flex' : 'none';
    });
  },

  /** HTML do badge para o comerciante logado. */
  getBadgeHTML() {
    return this._planoAtual === 'pro'
      ? '<span class="badge-pro"><i class="fas fa-star"></i> PRO</span>'
      : '';
  },

  /** Verifica se um perfil genérico (do feed) tem plano Pro vigente. */
  isPerfilPro(perfil) {
    if (!perfil || perfil.plano !== 'pro') return false;
    if (perfil.data_expiracao_pro) {
      return new Date(perfil.data_expiracao_pro) > new Date();
    }
    return true;
  },

  /** HTML do badge para qualquer perfil (cards do feed, perfil de outros). */
  getBadgeHTMLParaPerfil(perfil) {
    return this.isPerfilPro(perfil)
      ? '<span class="badge-pro"><i class="fas fa-star"></i> PRO</span>'
      : '';
  },

  /** true se o comerciante logado atualmente tem plano Pro. */
  get isPro() {
    return this._planoAtual === 'pro';
  }
};

window.pagamento = pagamento;
