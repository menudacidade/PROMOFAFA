/**
 * PAGAMENTO.JS — Menu da Cidade
 * Planos do comerciante (sem plano grátis) pagos por Pix (Mercado Pago).
 *
 *   trial   → teste grátis (app_config.trial_days) com os limites do Básico
 *   basico  → limites mensais (app_config.plans.basico)
 *   pro     → promoções e stories ilimitados
 *   premium → tudo do Pro + loja no topo da aba Lojas e promoções primeiro no feed
 *   none    → teste acabou / plano venceu: nada novo é publicado (o que já está no ar continua)
 *
 * Tudo é validado no Supabase (migração 20261211_14_planos_pagos_pix.sql):
 * o valor do plano vem do banco, o Pix é criado pelo servidor com o token guardado
 * no Vault, e o plano só é liberado quando o Mercado Pago confirma o pagamento.
 */

const DIAS_AVISO_EXPIRACAO = 3;
const PLANOS_PAGOS = ['basico', 'pro', 'premium'];
const NOMES_PLANO = { basico: 'Básico', pro: 'Pro', premium: 'Premium', trial: 'Teste grátis', none: 'Sem plano' };

function _pgEsc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function _pgMoney(v) {
  const n = Number(v);
  return Number.isFinite(n) ? 'R$ ' + n.toFixed(2).replace('.', ',') : '';
}
function _pgData(iso) {
  const d = iso ? new Date(iso) : null;
  if (!d || isNaN(d)) return '';
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Sao_Paulo' });
}

const pagamento = {

  _planoAtual: null,    // 'basico' | 'pro' | 'premium' | 'trial' | 'none'
  _expiracao: null,     // Date (plano pago) | null
  _trialFim: null,      // Date | null
  _creditos: null,      // resposta de get_my_plan()
  _carregando: false,
  _bannerExibido: false,
  _pix: null,           // { id, timer, tick, plan }
  _escolhido: 'pro',
  _motivo: 'plano',
  _ctx: null,           // null = plano; { kind:'classified', id, title, days } = anúncio do Desapega

  // ── Inicialização ─────────────────────────────────────────────────────────
  async init() {
    await this._atualizarEstadoPlano();
    this.renderCreditos();
    this._atualizarBadgeUI();
    this._verificarBannerExpiracao();
  },

  // ── Verificações de limite ────────────────────────────────────────────────
  async podePublicar()          { return this._verificarLimite('verificar_limite_promocao', 'promocao'); },
  async podePublicarVitrine()   { return this._verificarLimite('verificar_limite_vitrine', 'vitrine'); },
  async podeAdicionarDestaque() { return this._verificarLimite('verificar_limite_destaque', 'destaque'); },

  async _verificarLimite(rpcNome, motivo) {
    try {
      const { data: { session } } = await supabaseClient.auth.getSession();
      if (!session?.user) return false;
      const { data, error } = await supabaseClient.rpc(rpcNome, { p_user_id: session.user.id });
      if (error) {
        // Falha fechada: sem resposta do servidor, não libera publicação.
        console.error(`[Pagamento] RPC ${rpcNome} falhou:`, error.message);
        if (typeof ui !== 'undefined' && ui.showToast) ui.showToast('Não foi possível verificar seu plano. Tente de novo.', 'error');
        return false;
      }
      if (data?.plano) this._planoAtual = data.plano;
      if (this._creditos) {
        const chave = { promocao: 'promocoes', vitrine: 'stories', destaque: 'destaques' }[motivo];
        this._creditos[chave] = data;
        this.renderCreditos();
      }
      if (!data?.pode) {
        this.abrirModalUpgrade(data?.plano === 'none' ? 'plano' : motivo);
        return false;
      }
      return true;
    } catch (err) {
      console.error(`[Pagamento] Erro ao verificar limite (${motivo}):`, err);
      if (typeof ui !== 'undefined' && ui.showToast) ui.showToast('Não foi possível verificar seu plano. Tente de novo.', 'error');
      return false;
    }
  },

  // Os créditos são consumidos pelo banco no momento da publicação; aqui só atualizamos a tela.
  async registrarPublicacao() { await this._recarregar(); },
  async registrarVitrine()    { await this._recarregar(); },
  async registrarDestaque()   { await this._recarregar(); },
  async _recarregar() { await this._atualizarEstadoPlano(); this.renderCreditos(); },

  // ── Estado do plano ───────────────────────────────────────────────────────
  async _atualizarEstadoPlano() {
    try {
      const { data: { session } } = await supabaseClient.auth.getSession();
      if (!session?.user) return;
      const { data, error } = await supabaseClient.rpc('get_my_plan');
      if (error || !data) return;
      this._creditos   = data;
      this._planoAtual = data.plano || 'none';
      this._expiracao  = data.data_expiracao_pro ? new Date(data.data_expiracao_pro) : null;
      this._trialFim   = data.trial_ends_at ? new Date(data.trial_ends_at) : null;
      this._atualizarBadgeUI();
    } catch (err) {
      console.warn('[Pagamento] Erro ao carregar estado do plano:', err);
    }
  },

  getCreditos() { return this._creditos; },

  _planos() {
    const p = this._creditos?.planos || {};
    return PLANOS_PAGOS.filter(k => p[k] && Number(p[k].price) > 0).map(k => ({ key: k, ...p[k] }));
  },

  /** Atualiza os elementos [data-creditos] (formulários de promoção, story e produto). */
  renderCreditos() {
    const c = this._creditos;
    document.querySelectorAll('[data-plan-status]').forEach((el) => {
      if (!c) { el.textContent = ''; return; }
      const fim = PLANOS_PAGOS.includes(c.plano) ? this._expiracao : (c.plano === 'trial' ? this._trialFim : null);
      el.textContent = c.plano === 'none' ? '· escolha um plano'
        : '· ' + (NOMES_PLANO[c.plano] || '') + (fim ? ' até ' + _pgData(fim).slice(0, 5) : '');
      el.dataset.state = c.plano;
    });
    document.querySelectorAll('[data-creditos]').forEach((el) => {
      if (!c) { el.textContent = ''; return; }
      const tipo = el.getAttribute('data-creditos'); // 'promocoes' | 'stories' | 'destaques'
      const info = c[tipo];
      if (!info) { el.textContent = ''; return; }
      const plur = { promocoes: 'promoções', stories: 'stories', destaques: 'produtos' }[tipo] || 'publicações';
      const plano = c.plano;
      el.onclick = () => this.abrirModalUpgrade('plano');
      el.style.cursor = 'pointer';
      if (plano === 'none') {
        el.textContent = 'Seu teste grátis acabou · toque para escolher um plano';
        el.dataset.state = 'empty';
        return;
      }
      const prefixo = plano === 'trial'
        ? 'Teste grátis' + (this._trialFim ? ' até ' + _pgData(this._trialFim).slice(0, 5) : '') + ' · '
        : 'Plano ' + (NOMES_PLANO[plano] || '') + ' · ';
      if (info.limite < 0) {
        el.textContent = prefixo + plur + ' ilimitados';
        el.dataset.state = 'pro';
        return;
      }
      const r = info.restantes ?? 0;
      if (tipo === 'destaques') {
        el.textContent = prefixo + (info.usadas ?? 0) + ' de ' + info.limite + ' produtos na vitrine' + (r > 0 ? '' : ' (cheia)');
        el.dataset.state = r > 5 ? 'ok' : (r > 0 ? 'warn' : 'empty');
      } else {
        const renova = this._textoRenovacao(info.renova_em);
        el.textContent = r > 0
          ? prefixo + r + ' de ' + info.limite + ' ' + plur + ' restantes este mês'
          : prefixo + plur + ' do mês esgotados' + (renova ? ' · renovam ' + renova : '');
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

  /** Depois de publicar um produto: avisa quando faltam 5 ou menos vagas na vitrine. */
  avisarVitrineQuaseCheia() {
    const d = this._creditos?.destaques;
    if (!d || !(d.limite > 0)) return;
    const r = d.restantes ?? 0;
    if (r > 5 || typeof ui === 'undefined' || !ui.showToast) return;
    ui.showToast(r === 0
      ? 'Sua vitrine chegou ao limite do plano (' + d.limite + ' produtos). Apague um produto ou mude de plano.'
      : 'Sua vitrine está quase cheia: ' + d.usadas + ' de ' + d.limite + ' produtos.', 'warning');
  },

  /** Trata erros do banco ao publicar (LIMITE_PROMOTION, LIMITE_PLANO...). */
  tratarErroLimite(err) {
    const msg = String(err?.message || err || '');
    const m = msg.match(/LIMITE_(PROMOTION|STORY|HIGHLIGHT|PLANO)/);
    if (!m) return false;
    const motivo = { PROMOTION: 'promocao', STORY: 'vitrine', HIGHLIGHT: 'destaque', PLANO: 'plano' }[m[1]];
    this._atualizarEstadoPlano().then(() => this.renderCreditos());
    this.abrirModalUpgrade(motivo);
    return true;
  },

  // ── Modal: escolha do plano ───────────────────────────────────────────────
  _modal() { return document.getElementById('modal-upgrade-pro'); },
  _corpo() { return this._modal()?.querySelector('.upgrade-body'); },

  abrirModalUpgrade(motivo = 'plano') {
    const modal = this._modal();
    if (!modal) return;
    this._motivo = motivo;
    this._ctx = null;
    this._icone();
    modal.classList.remove('hidden');
    modal.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
    if (!this._creditos) {
      const corpo = this._corpo();
      if (corpo) corpo.innerHTML = '<div class="pg-loading"><i class="fas fa-spinner fa-spin"></i> Carregando planos…</div>';
      this._atualizarEstadoPlano().then(() => this._renderPlanos());
    } else {
      this._renderPlanos();
    }
  },

  _textosMotivo() {
    const c = this._creditos || {};
    const plano = c.plano;
    const renova = this._textoRenovacao(c.promocoes?.renova_em);
    if (plano === 'none') return {
      titulo: 'Escolha seu plano',
      sub: (this._trialFim ? 'Seu teste grátis acabou. ' : '') + 'Tudo que você já publicou continua no ar. Para publicar coisas novas, escolha um plano.'
    };
    const porMotivo = {
      promocao: { titulo: 'Você usou as promoções do mês', sub: `Elas renovam ${renova || 'no dia 1º'}. Ou mude de plano para publicar mais agora.` },
      vitrine:  { titulo: 'Você usou os stories do mês', sub: `Eles renovam ${renova || 'no dia 1º'}. Ou mude de plano para publicar mais agora.` },
      destaque: { titulo: 'Sua vitrine está cheia', sub: 'Apague um produto para liberar espaço, ou mude de plano para cadastrar mais.' }
    };
    if (porMotivo[this._motivo]) return porMotivo[this._motivo];
    if (plano === 'trial') return {
      titulo: 'Escolha seu plano',
      sub: 'Você está no teste grátis' + (this._trialFim ? ' até ' + _pgData(this._trialFim) : '') + '. Assine quando quiser: o plano começa na hora.'
    };
    return {
      titulo: 'Seu plano: ' + (NOMES_PLANO[plano] || ''),
      sub: this._expiracao ? 'Válido até ' + _pgData(this._expiracao) + '. Renove ou mude de plano quando quiser.' : 'Renove ou mude de plano quando quiser.'
    };
  },

  _beneficios(p) {
    const n = (v) => Number(v);
    const itens = [
      n(p.promotions) < 0 ? 'Promoções <strong>ilimitadas</strong>' : `<strong>${n(p.promotions)}</strong> promoções por mês`,
      n(p.stories) < 0 ? 'Stories <strong>ilimitados</strong>' : `<strong>${n(p.stories)}</strong> stories por mês`,
      n(p.highlights) < 0 ? 'Produtos na vitrine <strong>ilimitados</strong>' : `Até <strong>${n(p.highlights)}</strong> produtos na vitrine`
    ];
    if (p.key === 'basico') itens.push('Selo <strong>✔ Verificado</strong> na loja');
    if (p.key === 'pro') itens.push('Selo <strong>⭐ PRO</strong> na loja');
    if (p.key === 'premium') {
      itens.push('Selo <strong>👑 Premium</strong> na loja');
      itens.push('Loja <strong>no topo</strong> da aba Lojas');
      itens.push('Suas promoções <strong>primeiro</strong> no feed');
    }
    return itens.map(t => `<li><i class="fas fa-check" aria-hidden="true"></i><span>${t}</span></li>`).join('');
  },

  _renderPlanos() {
    const corpo = this._corpo();
    if (!corpo) return;
    this._pararPix();
    const planos = this._planos();
    const atual = this._creditos?.plano;
    const t = this._textosMotivo();
    if (!planos.length) {
      corpo.innerHTML = `<h2 class="upgrade-title" id="upgrade-modal-title">${_pgEsc(t.titulo)}</h2>
        <p class="upgrade-subtitle">Os planos estarão disponíveis em breve.</p>
        <button type="button" class="btn-city-skip" onclick="pagamento.fecharModalUpgrade()">Fechar</button>`;
      return;
    }
    if (!planos.some(p => p.key === this._escolhido)) this._escolhido = (planos.find(p => p.featured_choice) || planos[0]).key;
    const dias = this._creditos?.plan_days || 30;
    corpo.innerHTML = `
      <h2 class="upgrade-title" id="upgrade-modal-title">${_pgEsc(t.titulo)}</h2>
      <p class="upgrade-subtitle" id="upgrade-modal-subtitle">${_pgEsc(t.sub)}</p>
      ${this._creditos?.mp_mode === 'test' ? '<p class="pg-test-tag"><i class="fas fa-flask"></i> Modo teste: nenhum dinheiro real é cobrado</p>' : ''}
      <div class="pg-plans" role="radiogroup" aria-label="Planos">
        ${planos.map(p => `
          <label class="pg-plan${p.featured_choice ? ' is-featured' : ''}${p.key === 'premium' ? ' is-premium' : ''}">
            <input type="radio" name="pg-plan" value="${p.key}" ${p.key === this._escolhido ? 'checked' : ''} onchange="pagamento._escolher('${p.key}')">
            ${p.featured_choice ? '<span class="pg-plan-flag">Mais escolhido</span>' : ''}
            <span class="pg-plan-head">
              <span class="pg-plan-name">${_pgEsc(p.name)}${atual === p.key ? ' <small class="pg-plan-cur">Seu plano</small>' : ''}</span>
              <span class="pg-plan-price">${_pgMoney(p.price)}<small>/mês</small></span>
            </span>
            <ul class="pg-plan-list">${this._beneficios(p)}</ul>
          </label>`).join('')}
      </div>
      <button type="button" class="btn btn-primary btn-block upgrade-btn-assinar" id="btn-assinar-pro" onclick="pagamento.iniciarCheckout()"></button>
      <p class="upgrade-nota">Pagamento único por Pix, vale ${dias} dias. Sem renovação automática e sem cartão.</p>
      <button type="button" class="btn-city-skip" onclick="pagamento.fecharModalUpgrade()">Agora não</button>`;
    this._atualizarBotao();
  },

  _escolher(k) {
    this._escolhido = k;
    this._atualizarBotao();
  },

  _atualizarBotao() {
    const btn = document.getElementById('btn-assinar-pro');
    const p = this._planos().find(x => x.key === this._escolhido);
    if (!btn || !p) return;
    const renovar = this._creditos?.plano === p.key;
    btn.innerHTML = `<i class="fas fa-qrcode" aria-hidden="true"></i> ${renovar ? 'Renovar' : 'Assinar'} ${_pgEsc(p.name)} · ${_pgMoney(p.price)}`;
  },

  fecharModalUpgrade() {
    const modal = this._modal();
    if (!modal) return;
    this._pararPix();
    modal.classList.add('hidden');
    modal.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
    if (this._ctx && this._ctx.kind === 'classified' && window.classifieds) {
      try { classifieds.loadMine(); } catch (_) {}
    }
    if (this._ctx && this._ctx.kind === 'event' && window.extras) {
      try { extras.loadMyEvents(); } catch (_) {}
    }
    this._ctx = null;
  },

  // ── Pix de um anúncio do Desapega ─────────────────────────────────────────
  // "Item" = anúncio do Desapega ou evento (não é plano)
  _ehAnuncio() { return !!(this._ctx && (this._ctx.kind === 'classified' || this._ctx.kind === 'event')); },
  _ehEvento() { return !!(this._ctx && this._ctx.kind === 'event'); },
  _podeSimular(mode) {
    if (mode !== 'test') return false;
    if (this._ehAnuncio()) return !!(typeof auth !== 'undefined' && auth.currentUser?.profile?.is_admin);
    return !!this._creditos?.pode_simular;
  },
  _icone() {
    const i = this._modal()?.querySelector('.upgrade-crown-icon');
    if (i) i.className = (this._ehEvento() ? 'far fa-calendar' : this._ehAnuncio() ? 'fas fa-bullseye' : 'fas fa-crown') + ' upgrade-crown-icon';
  },
  _voltarHTML() {
    return this._ehAnuncio()
      ? '<button type="button" class="btn-city-skip" onclick="pagamento.fecharModalUpgrade()">Pagar depois</button>'
      : '<button type="button" class="btn-city-skip" onclick="pagamento._renderPlanos()">Voltar aos planos</button>';
  },

  pagarEvento(id, info = {}) { return this.pagarAnuncio(id, info, 'event'); },

  async pagarAnuncio(id, info = {}, kind = 'classified') {
    const modal = this._modal();
    if (!modal || !id || this._carregando) return;
    this._pararPix();
    this._ctx = { kind, id, title: info.title || '', days: info.days || null };
    this._icone();
    modal.classList.remove('hidden');
    modal.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
    this._carregando = true;
    const corpo = this._corpo();
    if (corpo) corpo.innerHTML = `<div class="pg-loading"><i class="fas fa-spinner fa-spin"></i> Gerando seu Pix…</div>`;
    try {
      const rpc = kind === 'event' ? 'pc_pay_start_event' : 'pc_pay_start_classified';
      const { data, error } = await supabaseClient.rpc(rpc, { p_id: id });
      if (error) throw error;
      this._pix = { id: data.id, plan: null, inicio: Date.now(), timer: null, tick: null, estado: null };
      await this._consultarPix();
    } catch (err) {
      console.error('[Pagamento] Erro ao iniciar Pix do anúncio:', err);
      this._renderErro(err?.message || 'Não foi possível gerar o Pix.');
    } finally {
      this._carregando = false;
    }
  },

  // ── Pix ───────────────────────────────────────────────────────────────────
  async iniciarCheckout(plano) {
    if (this._carregando) return;
    if (this._ehAnuncio()) { const c = this._ctx; return this.pagarAnuncio(c.id, c, c.kind); }
    const modal = this._modal();
    if (modal && modal.classList.contains('hidden')) { this.abrirModalUpgrade('plano'); return; }
    const escolhido = plano || this._escolhido || 'pro';
    const p = this._planos().find(x => x.key === escolhido);
    if (!p) return;
    this._carregando = true;
    const corpo = this._corpo();
    if (corpo) corpo.innerHTML = `<div class="pg-loading"><i class="fas fa-spinner fa-spin"></i> Gerando seu Pix…</div>`;
    try {
      const { data, error } = await supabaseClient.rpc('pc_pay_start', { p_plan: escolhido });
      if (error) throw error;
      this._pix = { id: data.id, plan: escolhido, inicio: Date.now(), timer: null, tick: null, estado: null };
      await this._consultarPix();
    } catch (err) {
      console.error('[Pagamento] Erro ao iniciar Pix:', err);
      this._renderErro(err?.message || 'Não foi possível gerar o Pix.');
    } finally {
      this._carregando = false;
    }
  },

  async _consultarPix() {
    const pix = this._pix;
    if (!pix) return;
    try {
      const { data, error } = await supabaseClient.rpc('pc_pay_status', { p_id: pix.id });
      if (this._pix !== pix) return;
      if (error) throw error;
      pix.estado = data;
      if (data.status === 'approved') { this._renderAprovado(data); return; }
      if (data.status === 'error') { this._renderErro(data.error || 'Não foi possível gerar o Pix.'); return; }
      if (['rejected', 'cancelled', 'expired'].includes(data.status)) {
        this._renderErro(data.status === 'expired' ? 'Este Pix expirou. Gere um novo.' : 'O pagamento não foi concluído. Gere um novo Pix.');
        return;
      }
      if (data.pix_qr) this._renderPix(data);
      else if (Date.now() - pix.inicio > 45000) { this._renderErro('O Mercado Pago demorou para responder. Tente de novo.'); return; }
      // Antes do QR: consulta rápida; depois: a cada 4 s enquanto a tela estiver aberta
      pix.timer = setTimeout(() => this._consultarPix(), data.pix_qr ? 4000 : 1200);
    } catch (err) {
      if (this._pix !== pix) return;
      console.warn('[Pagamento] Consulta do Pix falhou:', err?.message || err);
      pix.timer = setTimeout(() => this._consultarPix(), 6000);
    }
  },

  _pararPix() {
    if (!this._pix) return;
    clearTimeout(this._pix.timer);
    clearInterval(this._pix.tick);
    this._pix = null;
  },

  _renderPix(d) {
    const corpo = this._corpo();
    const pix = this._pix;
    if (!corpo || !pix) return;
    if (corpo.querySelector('#pg-pix-code')) { this._atualizarContagem(); return; } // já desenhado
    const p = this._planos().find(x => x.key === d.plan) || { name: NOMES_PLANO[d.plan] || '' };
    const simular = this._podeSimular(d.mode);
    const anuncio = this._ehAnuncio();
    const oque = anuncio
      ? `${this._ehEvento() ? 'Evento' : 'Anúncio'} <strong>${_pgEsc(this._ctx.title || (this._ehEvento() ? 'Evento' : 'Desapega'))}</strong> · ${Number(d.days) || ''} dias`
      : `Plano <strong>${_pgEsc(p.name)}</strong>`;
    corpo.innerHTML = `
      <h2 class="upgrade-title" id="upgrade-modal-title">Pague com Pix</h2>
      <p class="upgrade-subtitle">${oque} · <strong>${_pgMoney(d.amount)}</strong></p>
      ${d.mode === 'test' ? '<p class="pg-test-tag"><i class="fas fa-flask"></i> Modo teste: este Pix não cobra dinheiro real</p>' : ''}
      ${d.pix_qr_base64 ? `<img class="pg-qr" src="data:image/png;base64,${_pgEsc(d.pix_qr_base64)}" alt="QR code do Pix" width="220" height="220">` : ''}
      <p class="pg-step">Abra o app do seu banco, escolha <strong>Pix → Pagar com QR code</strong> ou <strong>Pix copia e cola</strong>.</p>
      <div class="pg-code">
        <input id="pg-pix-code" type="text" readonly value="${_pgEsc(d.pix_qr)}" aria-label="Código Pix copia e cola" onclick="this.select()">
        <button type="button" class="btn btn-primary" onclick="pagamento.copiarPix()"><i class="fas fa-copy"></i> Copiar</button>
      </div>
      <p class="pg-wait"><i class="fas fa-circle-notch fa-spin"></i> Aguardando pagamento… <span id="pg-countdown"></span></p>
      <p class="upgrade-nota">Assim que o pagamento cair, ${this._ehEvento() ? 'seu evento entra no ar' : anuncio ? 'seu anúncio entra no ar' : 'seu plano é liberado'} automaticamente. Pode fechar esta tela: avisamos por notificação.</p>
      ${simular ? '<button type="button" class="btn btn-secondary btn-block" onclick="pagamento.simularAprovacao()"><i class="fas fa-flask"></i> Simular pagamento aprovado (teste)</button>' : ''}
      ${this._voltarHTML()}`;
    clearInterval(pix.tick);
    pix.tick = setInterval(() => this._atualizarContagem(), 1000);
    this._atualizarContagem();
  },

  _atualizarContagem() {
    const el = document.getElementById('pg-countdown');
    const exp = this._pix?.estado?.expires_at ? new Date(this._pix.estado.expires_at).getTime() : 0;
    if (!el || !exp) return;
    const s = Math.max(0, Math.round((exp - Date.now()) / 1000));
    el.textContent = s > 0 ? `(expira em ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')})` : '(expirado)';
  },

  async copiarPix() {
    const input = document.getElementById('pg-pix-code');
    if (!input) return;
    try {
      await navigator.clipboard.writeText(input.value);
    } catch (_) {
      input.select();
      try { document.execCommand('copy'); } catch (__) {}
    }
    if (typeof ui !== 'undefined' && ui.showToast) ui.showToast('Código Pix copiado! Cole no app do seu banco.', 'success');
  },

  async simularAprovacao() {
    const pix = this._pix;
    if (!pix) return;
    try {
      const { data, error } = await supabaseClient.rpc('pc_pay_simulate', { p_id: pix.id });
      if (error) throw error;
      if (data?.status === 'approved') this._renderAprovado(data);
    } catch (err) {
      if (typeof ui !== 'undefined' && ui.showToast) ui.showToast(err?.message || 'Não foi possível simular.', 'error');
    }
  },

  async _renderAprovado(d) {
    this._pararPix();
    const corpo = this._corpo();
    if (d.kind === 'event' || (this._ehEvento() && d.kind !== 'classified')) {
      if (corpo) corpo.innerHTML = `
        <div class="pg-done"><i class="fas fa-circle-check" aria-hidden="true"></i></div>
        <h2 class="upgrade-title" id="upgrade-modal-title">Evento no ar! 🎉</h2>
        <p class="upgrade-subtitle">Pagamento confirmado. Seu evento fica divulgado até <strong>${_pgData(d.plan_until)}</strong> (ou até a data do evento) e toda a cidade já pode ver.</p>
        <button type="button" class="btn btn-primary btn-block" onclick="pagamento.fecharModalUpgrade()">Continuar</button>`;
      if (window.extras) { try { extras._eventsList = null; extras.loadEvents(); extras.loadHomeEvents(); } catch (_) {} }
      return;
    }
    if (d.kind === 'classified' || this._ehAnuncio()) {
      if (corpo) corpo.innerHTML = `
        <div class="pg-done"><i class="fas fa-circle-check" aria-hidden="true"></i></div>
        <h2 class="upgrade-title" id="upgrade-modal-title">Anúncio no ar! 🎉</h2>
        <p class="upgrade-subtitle">Pagamento confirmado. Seu anúncio fica no ar até <strong>${_pgData(d.plan_until)}</strong> e já aparece para toda a cidade.</p>
        <button type="button" class="btn btn-primary btn-block" onclick="pagamento.fecharModalUpgrade()">Continuar</button>`;
      if (window.classifieds) { try { classifieds.loadScreen(); classifieds.loadHome(); } catch (_) {} }
      return;
    }
    const p = this._planos().find(x => x.key === d.plan) || { name: NOMES_PLANO[d.plan] || '' };
    if (corpo) corpo.innerHTML = `
      <div class="pg-done"><i class="fas fa-circle-check" aria-hidden="true"></i></div>
      <h2 class="upgrade-title" id="upgrade-modal-title">Plano ${_pgEsc(p.name)} ativo! 🎉</h2>
      <p class="upgrade-subtitle">Pagamento confirmado. Seu plano vale até <strong>${_pgData(d.plan_until)}</strong>.</p>
      <button type="button" class="btn btn-primary btn-block" onclick="pagamento.fecharModalUpgrade()">Continuar</button>`;
    await this._atualizarEstadoPlano();
    this.renderCreditos();
    this._bannerExibido = false;
    document.getElementById('banner-expiracao-pro')?.remove();
    if (typeof auth !== 'undefined' && typeof auth.loadUser === 'function') {
      try { await auth.loadUser(); } catch (_) {}
    }
  },

  _renderErro(msg) {
    // Modo teste + admin: permite simular a aprovação mesmo se o Pix de teste não for gerado
    const pixId = this._pix?.id;
    const simular = !!(pixId && this._podeSimular(this._ehAnuncio() ? (this._pix?.estado?.mode || 'test') : this._creditos?.mp_mode));
    this._pararPix();
    const corpo = this._corpo();
    if (!corpo) return;
    corpo.innerHTML = `
      <div class="pg-done is-error"><i class="fas fa-circle-exclamation" aria-hidden="true"></i></div>
      <h2 class="upgrade-title" id="upgrade-modal-title">Pix não gerado</h2>
      <p class="upgrade-subtitle">${_pgEsc(String(msg).replace(/^.*?:\s*(?=[A-ZÀ-Ú])/, ''))}</p>
      <button type="button" class="btn btn-primary btn-block" onclick="pagamento.iniciarCheckout()">Tentar de novo</button>
      ${simular ? '<button type="button" class="btn btn-secondary btn-block" onclick="pagamento.simularAprovacao()"><i class="fas fa-flask"></i> Simular pagamento aprovado (teste)</button>' : ''}
      ${this._voltarHTML()}`;
    if (simular) this._pix = { id: pixId, plan: null, timer: null, tick: null };
  },

  // ── Avisos de fim de plano / teste ────────────────────────────────────────
  _verificarBannerExpiracao() {
    if (this._bannerExibido || !this._creditos) return;
    const plano = this._planoAtual;
    const fim = PLANOS_PAGOS.includes(plano) ? this._expiracao : (plano === 'trial' ? this._trialFim : null);
    let texto;
    if (plano === 'none') {
      texto = 'Seu teste grátis acabou. <strong>Escolha um plano</strong> para voltar a publicar.';
    } else if (fim) {
      const dias = Math.ceil((fim.getTime() - Date.now()) / 864e5);
      if (dias > DIAS_AVISO_EXPIRACAO || dias <= 0) return;
      texto = (plano === 'trial' ? 'Seu teste grátis acaba' : 'Seu plano ' + NOMES_PLANO[plano] + ' vence')
        + ` em <strong>${dias} dia${dias > 1 ? 's' : ''}</strong>.`;
    } else {
      return;
    }
    this._bannerExibido = true;
    const banner = document.createElement('div');
    banner.id = 'banner-expiracao-pro';
    banner.className = 'banner-expiracao-pro';
    banner.innerHTML = `
      <span class="banner-exp-texto"><i class="fas fa-clock"></i> ${texto}</span>
      <button type="button" class="banner-exp-btn" id="banner-exp-renovar">${plano === 'none' || plano === 'trial' ? 'Ver planos' : 'Renovar'}</button>
      <button type="button" class="banner-exp-fechar" id="banner-exp-fechar" aria-label="Fechar aviso"><i class="fas fa-times"></i></button>`;
    document.body.prepend(banner);
    document.getElementById('banner-exp-renovar')?.addEventListener('click', () => { banner.remove(); this.abrirModalUpgrade('plano'); });
    document.getElementById('banner-exp-fechar')?.addEventListener('click', () => banner.remove());
  },

  // ── Admin: preços e limites ───────────────────────────────────────────────
  async renderAdmin(container) {
    if (!container) return;
    if (!this._creditos) await this._atualizarEstadoPlano();
    let cfg = this._creditos?.planos;
    if (!cfg) {
      const { data } = await supabaseClient.from('app_config').select('key, value').in('key', ['plans', 'trial_days']);
      (data || []).forEach(r => { if (r.key === 'plans') cfg = r.value; });
    }
    if (!cfg) return;
    const trial = this._creditos?.trial_days ?? 7;
    const campo = (k, f, v, step = '1') => `<input type="number" inputmode="decimal" step="${step}" min="${f === 'price' ? 1 : -1}" data-plan="${k}" data-field="${f}" value="${_pgEsc(v)}" aria-label="${f} ${k}">`;
    const box = document.createElement('section');
    box.className = 'pg-admin';
    box.innerHTML = `
      <h3 class="events-subtitle">Planos dos comerciantes</h3>
      <p class="admin-empty" style="padding:0 0 8px;text-align:left">Preço por mês e limites. Use <strong>-1</strong> para ilimitado. Vale para novas compras e para os limites na hora.</p>
      <div class="pg-admin-grid">
        <span></span><strong>Preço (R$)</strong><strong>Promoções/mês</strong><strong>Stories/mês</strong><strong>Produtos</strong>
        ${PLANOS_PAGOS.filter(k => cfg[k]).map(k => `
          <strong>${_pgEsc(cfg[k].name || k)}</strong>
          ${campo(k, 'price', cfg[k].price, '0.01')}${campo(k, 'promotions', cfg[k].promotions)}${campo(k, 'stories', cfg[k].stories)}${campo(k, 'highlights', cfg[k].highlights)}`).join('')}
      </div>
      <label class="pg-admin-trial">Dias de teste grátis para comerciante novo <input type="number" min="0" max="90" id="pg-admin-trial" value="${_pgEsc(trial)}"></label>
      <p class="admin-empty" style="padding:4px 0 8px;text-align:left">Modo do Mercado Pago: <strong>${this._creditos?.mp_mode === 'live' ? 'produção (cobrança real)' : 'teste (sem dinheiro real)'}</strong></p>
      <button type="button" class="btn btn-primary btn-sm" onclick="pagamento.salvarAdmin(this)">Salvar planos</button>`;
    container.appendChild(box);
  },

  async salvarAdmin(btn) {
    const box = btn.closest('.pg-admin');
    const planos = {};
    box.querySelectorAll('input[data-plan]').forEach(inp => {
      const k = inp.dataset.plan, f = inp.dataset.field;
      planos[k] = planos[k] || {};
      planos[k][f] = f === 'price' ? Number(String(inp.value).replace(',', '.')) : parseInt(inp.value, 10);
    });
    const trial = parseInt(document.getElementById('pg-admin-trial')?.value, 10);
    btn.disabled = true;
    try {
      const { error } = await supabaseClient.rpc('admin_set_plans', { p_plans: planos, p_trial_days: Number.isFinite(trial) ? trial : null });
      if (error) throw error;
      await this._atualizarEstadoPlano();
      if (typeof ui !== 'undefined' && ui.showToast) ui.showToast('Planos salvos!', 'success');
    } catch (err) {
      if (typeof ui !== 'undefined' && ui.showToast) ui.showToast(err?.message || 'Não foi possível salvar.', 'error');
    } finally {
      btn.disabled = false;
    }
  },

  // ── Selos ─────────────────────────────────────────────────────────────────
  _atualizarBadgeUI() {
    const isPro = this.isPro;
    document.querySelectorAll('.badge-pro').forEach(el => { el.style.display = isPro ? 'inline-flex' : 'none'; });
  },

  /** Plano pago vigente de um perfil qualquer ('basico' | 'pro' | 'premium' | null). */
  planoDoPerfil(perfil) {
    if (!perfil || !PLANOS_PAGOS.includes(perfil.plano)) return null;
    if (perfil.data_expiracao_pro && new Date(perfil.data_expiracao_pro) <= new Date()) return null;
    return perfil.plano;
  },

  /** true se a loja tem plano pago vigente (mostra o selo de verificada). */
  isPerfilPro(perfil) { return !!this.planoDoPerfil(perfil); },
  isPerfilPremium(perfil) { return this.planoDoPerfil(perfil) === 'premium'; },

  _badge(plano) {
    if (plano === 'premium') return '<span class="badge-pro badge-premium"><i class="fas fa-crown"></i> PREMIUM</span>';
    if (plano === 'pro') return '<span class="badge-pro"><i class="fas fa-star"></i> PRO</span>';
    return '';
  },
  getBadgeHTML() { return this._badge(this._planoAtual); },
  getBadgeHTMLParaPerfil(perfil) { return this._badge(this.planoDoPerfil(perfil)); },

  get isPro() { return this._planoAtual === 'pro' || this._planoAtual === 'premium'; }
};

window.pagamento = pagamento;
