/**
 * PAGAMENTO.JS — PROMOCITY
 * Sistema freemium completo com integração Mercado Pago.
 *
 * Contadores INDEPENDENTES:
 *   promocoes_usadas  → limite 3 (gratuito) | ilimitado (Pro)
 *   vitrines_usadas   → limite 3 (gratuito) | ilimitado (Pro)
 *   destaques_usados  → limite 2 (gratuito) | ilimitado (Pro)
 *
 * O ACCESS_TOKEN do Mercado Pago NUNCA está aqui — fica apenas
 * na Netlify Function (netlify/functions/criar-preferencia.js).
 */

// ── Constantes ──────────────────────────────────────────────────────────────
const PRECO_PLANO_PRO      = 29.90;
const LIMITE_PROMOCOES     = 3;
const LIMITE_VITRINES      = 3;
const LIMITE_DESTAQUES     = 2;
const DIAS_AVISO_EXPIRACAO = 3;   // banner aparece N dias antes de expirar

const pagamento = {

  // ── Estado ────────────────────────────────────────────────────────────────
  _planoAtual:       null,   // 'gratuito' | 'pro'
  _expiracao:        null,   // Date | null
  _promocoesUsadas:  0,
  _vitrinesUsadas:   0,
  _destaqquesUsados: 0,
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

      // [MP-DEBUG] Log da verificação de limite
      console.log('[MP-DEBUG] Verificando limite', {
        rpc: rpcNome,
        motivo,
        usadas: data?.usadas,
        limite: data?.limite,
        pode: data?.pode,
        planoNoBanco: data?.plano,
        planoEstadoLocal: this._planoAtual,
        fonte: 'RPC Supabase — banco de dados'
      });

      // Atualiza estado local com dados frescos do servidor
      this._planoAtual = data?.plano || 'gratuito';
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

  async _incrementar(rpcNome, campoLocal) {
    try {
      const { data: { user } } = await supabaseClient.auth.getUser();
      if (!user) return;
      const { data, error } = await supabaseClient.rpc(rpcNome, { p_user_id: user.id });
      if (error) {
        console.error(`[Pagamento] FALHA ao incrementar (${rpcNome}):`, error.message, error);
      } else {
        console.log(`[Pagamento] Incrementado com sucesso (${rpcNome})`);
        this[campoLocal] = (this[campoLocal] || 0) + 1;
      }
    } catch (err) {
      console.warn(`[Pagamento] Erro ao incrementar (${rpcNome}):`, err);
    }
  },

  // ── Carregamento do estado do plano ───────────────────────────────────────

  async _atualizarEstadoPlano() {
    try {
      const { data: { user } } = await supabaseClient.auth.getUser();
      if (!user) return;

      const { data, error } = await supabaseClient
        .from('users')
        .select('plano, promocoes_usadas, vitrines_usadas, destaques_usados, data_expiracao_pro')
        .eq('id', user.id)
        .maybeSingle();

      if (error || !data) return;

      const expirou = data.data_expiracao_pro &&
        new Date(data.data_expiracao_pro) < new Date();

      this._planoAtual       = (data.plano === 'pro' && !expirou) ? 'pro' : 'gratuito';
      this._expiracao        = data.data_expiracao_pro ? new Date(data.data_expiracao_pro) : null;
      this._promocoesUsadas  = data.promocoes_usadas  || 0;
      this._vitrinesUsadas   = data.vitrines_usadas   || 0;
      this._destaqquesUsados = data.destaques_usados  || 0;
    } catch (err) {
      console.warn('[Pagamento] Erro ao carregar estado do plano:', err);
    }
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
    const textos = {
      promocao: {
        titulo: `Você usou suas ${LIMITE_PROMOCOES} promoções gratuitas!`,
        sub:    'Assine o <strong>Plano Pro</strong> e publique promoções sem limite.'
      },
      vitrine: {
        titulo: `Você usou suas ${LIMITE_VITRINES} vitrines gratuitas!`,
        sub:    'Assine o <strong>Plano Pro</strong> e publique vitrines ilimitadas.'
      },
      destaque: {
        titulo: `Você usou seus ${LIMITE_DESTAQUES} produtos em destaque gratuitos!`,
        sub:    'Assine o <strong>Plano Pro</strong> e adicione quantos destaques quiser.'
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

  // ── Checkout Mercado Pago ─────────────────────────────────────────────────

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

      const { data: perfil } = await supabaseClient
        .from('users')
        .select('name, email, business_name')
        .eq('id', user.id)
        .maybeSingle();

      const resposta = await fetch('/.netlify/functions/criar-checkout-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId:    user.id,
          userEmail: perfil?.email || user.email || '',
          userName:  perfil?.business_name || perfil?.name || 'Comerciante'
        })
      });

      if (!resposta.ok) {
        const erro = await resposta.json().catch(() => ({}));
        throw new Error(erro.erro || `Erro HTTP ${resposta.status}`);
      }

      const dados = await resposta.json();

      // [MP-DEBUG] Log do retorno da Netlify Function
      console.log('[MP-DEBUG] Resposta de criar-preferencia', {
        checkoutUrl: dados.checkout_url,
        initPoint: dados.init_point,
        sandboxInitPoint: dados.sandbox_init_point,
        preferenceId: dados.id
      });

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
        btnAssinar.innerHTML =
          '<i class="fas fa-crown"></i> Assinar Plano Pro — R$\u00a0' +
          PRECO_PLANO_PRO.toFixed(2).replace('.', ',') + '/mês';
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
    const uidParam = params.get('uid');

    // [MP-DEBUG] Log do retorno do checkout
    console.log('[MP-DEBUG] Retornou do checkout', {
      queryString: window.location.search,
      pagamento: status,
      uid: uidParam,
      estadoAtualPlano: this._planoAtual
    });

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

      // [MP-DEBUG] Log de cada tentativa de polling
      console.log('[MP-DEBUG] Polling banco — tentativa', tentativa, {
        planoAtual: this._planoAtual,
        expiracao: this._expiracao
      });

      if (this._planoAtual === 'pro') {
        // Banco confirmou: plano atualizado pelo webhook
        this._bannerExibido = false;
        this._atualizarBadgeUI();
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
