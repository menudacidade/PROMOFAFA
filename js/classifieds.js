// =============================================================================
// Classificados de Ivaí — "Desapega" (consumidores e comerciantes anunciam)
// Tabela public.classifieds (RLS + trigger pc_classifieds_guard no servidor):
//  - app_config.classified_payment_enabled = true: o anúncio entra "aguardando pagamento"
//    e o autor paga por Pix (pagamento.pagarAnuncio → pc_pay_start_classified). Quando o
//    Mercado Pago aprova, o servidor coloca o anúncio no ar sozinho (pc_pay_grant).
//    Preços em app_config.classified_prices (7/15/30/60 dias), editáveis no Admin.
//  - = false: GRÁTIS, o anúncio entra no ar na hora pelo período escolhido.
// =============================================================================

const classifieds = {
    MAX_PHOTOS: 5,
    CATS: {
        vehicles:    { label: 'Veículos',          icon: 'fa-car-side' },
        real_estate: { label: 'Imóveis',           icon: 'fa-house' },
        appliances:  { label: 'Eletrodomésticos',  icon: 'fa-blender' },
        furniture:   { label: 'Móveis',            icon: 'fa-couch' },
        electronics: { label: 'Eletrônicos',       icon: 'fa-mobile-screen' },
        fashion:     { label: 'Moda',              icon: 'fa-shirt' },
        other:       { label: 'Outros',            icon: 'fa-box-open' },
    },
    CONDS: {
        new:        { label: 'Novo',                     hint: 'Nunca usado, na caixa' },
        like_new:   { label: 'Seminovo',                 hint: 'Pouco uso, sem marcas' },
        used_good:  { label: 'Usado — bom estado',       hint: 'Funciona bem, sinais leves de uso' },
        used_marks: { label: 'Usado — com marcas',       hint: 'Funciona, tem riscos ou detalhes' },
        for_parts:  { label: 'Para conserto ou peças',   hint: 'Precisa de reparo' },
    },
    PLANS: [
        { days: 7,  label: '7 dias' },
        { days: 15, label: '15 dias', featured: true },
        { days: 30, label: '30 dias' },
        { days: 60, label: '60 dias' },
    ],
    PAYMENTS: {
        pix:         { label: 'Pix',               icon: 'fa-brands fa-pix' },
        credit_card: { label: 'Cartão de crédito', icon: 'fa-solid fa-credit-card' },
        debit_card:  { label: 'Cartão de débito',  icon: 'fa-regular fa-credit-card' },
        cash:        { label: 'Dinheiro',          icon: 'fa-solid fa-money-bill-wave' },
    },
    STATUS: {
        pending_payment: { label: 'Aguardando pagamento', cls: 'info' },
        active:          { label: 'No ar',                cls: 'ok' },
        expired:         { label: 'Expirado',             cls: 'muted' },
        removed:         { label: 'Retirado',             cls: 'muted' },
        rejected:        { label: 'Não aprovado',         cls: 'danger' },
    },

    _photos: [],      // [{ file, url }]
    _prices: null,    // { "7": 10, ... } ou nulls
    _paid: false,     // cobrança ligada? (app_config.classified_payment_enabled)
    _cat: 'all',
    _cache: {},
    _submitting: false,

    // ---------- util ----------
    _e(v) { return (typeof utils !== 'undefined' && utils.escapeHTML) ? utils.escapeHTML(v) : String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); },
    _u(v) { return this._e((typeof utils !== 'undefined' && utils.sanitizeUrl) ? utils.sanitizeUrl(v) : String(v || '')); },
    _j(v) { return this._e(JSON.stringify(String(v ?? ''))); },
    _money(v) { return (v == null || v === '') ? '' : utils.formatCurrency(v); },
    _isActive(c) { return c.status === 'active' && c.expires_at && new Date(c.expires_at) > new Date(); },
    _ago(iso) {
        const d = new Date(iso); if (isNaN(d)) return '';
        const m = Math.round((Date.now() - d) / 60000);
        if (m < 60) return m <= 1 ? 'agora' : `há ${m} min`;
        const h = Math.round(m / 60); if (h < 24) return `há ${h} h`;
        const days = Math.round(h / 24); return days === 1 ? 'ontem' : `há ${days} dias`;
    },
    _until(iso) {
        const d = new Date(iso); if (isNaN(d)) return '';
        return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
    },

    // ---------- ilustração (SVG original) ----------
    illustration() {
        return `
<svg class="cf-illus" viewBox="0 0 360 190" role="img" aria-label="Carro, moto, casa, fogão e geladeira">
  <ellipse cx="180" cy="176" rx="170" ry="9" fill="#dbe6ff"/>
  <!-- casa -->
  <g transform="translate(18 40)">
    <path d="M0 52 L46 14 L92 52 Z" fill="#1d4ed8"/>
    <rect x="8" y="50" width="76" height="80" rx="4" fill="#eaf1ff" stroke="#c7d6f5" stroke-width="2"/>
    <rect x="34" y="88" width="24" height="42" rx="3" fill="#2563eb"/>
    <circle cx="52" cy="110" r="2" fill="#fff"/>
    <rect x="15" y="62" width="18" height="16" rx="2" fill="#bfd3ff"/><rect x="60" y="62" width="18" height="16" rx="2" fill="#bfd3ff"/>
    <rect x="64" y="20" width="10" height="22" fill="#1e40af"/>
  </g>
  <!-- geladeira -->
  <g transform="translate(286 52)">
    <rect x="0" y="0" width="56" height="120" rx="9" fill="#f8fafc" stroke="#cbd5e1" stroke-width="2.5"/>
    <line x1="2" y1="44" x2="54" y2="44" stroke="#cbd5e1" stroke-width="2.5"/>
    <rect x="44" y="12" width="4" height="22" rx="2" fill="#94a3b8"/><rect x="44" y="54" width="4" height="34" rx="2" fill="#94a3b8"/>
    <rect x="8" y="118" width="8" height="6" rx="2" fill="#94a3b8"/><rect x="40" y="118" width="8" height="6" rx="2" fill="#94a3b8"/>
  </g>
  <!-- fogão -->
  <g transform="translate(218 92)">
    <rect x="0" y="10" width="62" height="72" rx="7" fill="#e2e8f0" stroke="#cbd5e1" stroke-width="2"/>
    <rect x="0" y="4" width="62" height="12" rx="4" fill="#475569"/>
    <circle cx="16" cy="10" r="4" fill="#f59e0b"/><circle cx="46" cy="10" r="4" fill="#f59e0b"/>
    <circle cx="10" cy="24" r="3" fill="#64748b"/><circle cx="22" cy="24" r="3" fill="#64748b"/><circle cx="40" cy="24" r="3" fill="#64748b"/><circle cx="52" cy="24" r="3" fill="#64748b"/>
    <rect x="8" y="34" width="46" height="34" rx="5" fill="#0f172a"/>
    <rect x="13" y="39" width="36" height="20" rx="3" fill="#334155"/>
    <rect x="16" y="62" width="30" height="3" rx="1.5" fill="#94a3b8"/>
  </g>
  <!-- carro -->
  <g transform="translate(96 108)">
    <path d="M6 44 C4 34 10 28 20 26 L36 10 C40 6 46 4 52 4 H88 C96 4 102 8 106 14 L116 26 C126 28 132 34 130 44 Z" fill="#2563eb"/>
    <path d="M42 12 H66 V26 H30 Z" fill="#dbeafe"/><path d="M72 12 H90 C94 12 97 14 99 17 L106 26 H72 Z" fill="#dbeafe"/>
    <rect x="120" y="32" width="9" height="5" rx="2" fill="#fde68a"/><rect x="6" y="32" width="7" height="5" rx="2" fill="#fca5a5"/>
    <circle cx="34" cy="46" r="13" fill="#0f172a"/><circle cx="34" cy="46" r="5" fill="#cbd5e1"/>
    <circle cx="104" cy="46" r="13" fill="#0f172a"/><circle cx="104" cy="46" r="5" fill="#cbd5e1"/>
  </g>
  <!-- moto -->
  <g transform="translate(160 64)">
    <circle cx="10" cy="40" r="10" fill="#0f172a"/><circle cx="10" cy="40" r="4" fill="#cbd5e1"/>
    <circle cx="52" cy="40" r="10" fill="#0f172a"/><circle cx="52" cy="40" r="4" fill="#cbd5e1"/>
    <path d="M10 40 L24 24 H40 L52 40" fill="none" stroke="#1e40af" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M20 22 C24 16 36 16 40 22 Z" fill="#ef4444"/>
    <path d="M40 22 L46 12 H52" fill="none" stroke="#0f172a" stroke-width="3" stroke-linecap="round"/>
  </g>
  <!-- etiqueta -->
  <g transform="translate(150 6)">
    <path d="M0 10 C0 4 4 0 10 0 H52 L64 14 L52 28 H10 C4 28 0 24 0 18 Z" fill="#f59e0b"/>
    <circle cx="10" cy="14" r="3" fill="#fff"/>
    <text x="34" y="19" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-size="12" font-weight="800" fill="#fff">R$</text>
  </g>
</svg>`;
    },

    targetIcon(size = 44) {
        return `<span class="ad-target" style="--ad-t:${size}px" aria-hidden="true">${this.targetSVG()}</span>`;
    },

    // Alvo vermelho e branco com uma flecha cravada no centro (SVG original)
    targetSVG() {
        return `<svg class="ad-target-svg" viewBox="0 0 56 56" width="100%" height="100%" focusable="false">
  <g class="ad-t-board">
    <circle cx="25" cy="31" r="22" fill="#dc2626"/>
    <circle cx="25" cy="31" r="17.2" fill="#fff"/>
    <circle cx="25" cy="31" r="12.4" fill="#dc2626"/>
    <circle cx="25" cy="31" r="7.6" fill="#fff"/>
    <circle cx="25" cy="31" r="3.4" fill="#dc2626"/>
    <circle cx="25" cy="31" r="22" fill="none" stroke="#991b1b" stroke-width="1.2" opacity=".35"/>
  </g>
  <g class="ad-t-arrow">
    <line x1="26" y1="30" x2="46.5" y2="9.5" stroke="#1f2937" stroke-width="2.6" stroke-linecap="round"/>
    <path d="M46 10 L52.5 3.5 L53.6 8.6 Z M46 10 L52.5 3.5 L47.4 2.4 Z" fill="#dc2626" stroke="#7f1d1d" stroke-width=".6" stroke-linejoin="round"/>
    <path d="M43.2 13.3 L49.2 7.3 M44.6 11.9 L50.6 5.9" stroke="#fca5a5" stroke-width=".9"/>
    <path d="M24.2 31.8 L28.6 30.6 L25.4 27.4 Z" fill="#374151"/>
  </g>
</svg>`;
    },

    // ---------- init ----------
    init() {
        const fab = document.getElementById('ad-fab');
        if (fab) fab.addEventListener('click', () => this.openForm());
        const pick = document.getElementById('cf-photo-input');
        if (pick) pick.addEventListener('change', (e) => this._addPhotos(e.target.files));
        const cam = document.getElementById('cf-photo-camera');
        if (cam) cam.addEventListener('change', (e) => this._addPhotos(e.target.files));
        document.getElementById('cf-form')?.addEventListener('submit', (e) => this.submit(e));
        this.loadHome();
    },

    async _loadPrices() {
        try {
            const { data, error } = await supabaseClient.from('app_config').select('key, value').in('key', ['classified_prices', 'classified_payment_enabled']);
            if (error) throw error;
            const m = {}; (data || []).forEach(r => { m[r.key] = r.value; });
            this._prices = m.classified_prices || {};
            this._paid = m.classified_payment_enabled === true;
        } catch (_) { this._prices = {}; this._paid = false; }
        return this._prices;
    },

    _planLabel(days) {
        const p = this.PLANS.find(x => x.days === Number(days));
        return p ? p.label : (Number(days) || '') + ' dias';
    },

    _priceFor(days) {
        const v = this._prices ? this._prices[String(days)] : null;
        return (v == null || v === '' || isNaN(Number(v))) ? null : Number(v);
    },

    // ---------- Listagens ----------
    async _fetchActive(limit = 40, cat = 'all') {
        let q = supabaseClient.from('classifieds')
            .select('id, title, description, category, condition, price, negotiable, accepts_trade, images, location, whatsapp, status, starts_at, expires_at, created_at, author_id')
            .eq('status', 'active').gt('expires_at', new Date().toISOString())
            .order('starts_at', { ascending: false }).limit(limit);
        if (cat && cat !== 'all') q = q.eq('category', cat);
        const { data, error } = await q;
        if (error) throw error;
        (data || []).forEach(c => { this._cache[c.id] = c; });
        return data || [];
    },

    _card(c, opts = {}) {
        const img = (c.images && c.images[0]) || '';
        const cat = this.CATS[c.category] || this.CATS.other;
        const cond = this.CONDS[c.condition];
        const price = c.price != null ? this._money(c.price) : 'A combinar';
        const st = opts.mine ? this.STATUS[(c.status === 'active' && !this._isActive(c)) ? 'expired' : c.status] : null;
        return `
            <article class="cf-card${opts.rail ? ' cf-card--rail' : ''}" role="button" tabindex="0" onclick="classifieds.open(${this._j(c.id)})" onkeydown="if(event.key==='Enter')classifieds.open(${this._j(c.id)})">
                <div class="cf-card-media">
                    ${img ? `<img src="${this._u(img)}" alt="${this._e(c.title)}" loading="lazy" onerror="this.remove()">` : ''}
                    <span class="cf-card-cat"><i class="fas ${cat.icon}"></i></span>
                    ${st ? `<span class="cf-status is-${st.cls}">${this._e(st.label)}</span>` : ''}
                </div>
                <div class="cf-card-body">
                    <span class="cf-card-price">${this._e(price)}</span>
                    <h4 class="cf-card-title">${this._e(c.title)}</h4>
                    <span class="cf-card-meta">${this._e(cond ? cond.label : '')}${c.location ? ' · ' + this._e(c.location) : ''}</span>
                </div>
            </article>`;
    },

    async loadHome() {
        const el = document.getElementById('home-classifieds-list');
        if (!el) return;
        try {
            const list = await this._fetchActive(12);
            el.innerHTML = list.length
                ? list.map(c => this._card(c, { rail: true })).join('')
                : `<button type="button" class="cf-home-empty" onclick="classifieds.openForm()">
                        ${this.targetIcon()}
                        <span><strong>Seja o primeiro a anunciar</strong><small>Carro, moto, casa, eletrodomésticos… desapegue em Ivaí.</small></span>
                        <i class="fas fa-chevron-right"></i>
                   </button>`;
        } catch (_) {
            el.innerHTML = '';
        }
    },

    setCat(cat) { this._cat = cat || 'all'; this.loadScreen(); },

    async loadScreen() {
        const el = document.getElementById('classifieds-list');
        const chips = document.getElementById('classifieds-cats');
        if (!el) return;
        if (chips) {
            chips.innerHTML = ['all', ...Object.keys(this.CATS)].map(k => `
                <button type="button" class="home-cat-chip${k === this._cat ? ' home-cat-chip--active' : ''}" onclick="classifieds.setCat(${this._j(k)})">
                    <span class="home-cat-chip-icon"><i class="fas ${k === 'all' ? 'fa-border-all' : this.CATS[k].icon}" aria-hidden="true"></i></span>
                    <span class="home-cat-chip-label">${k === 'all' ? 'Todos' : this.CATS[k].label}</span>
                </button>`).join('');
        }
        el.innerHTML = '<div class="cf-grid">' + Array.from({ length: 4 }, () => '<div class="cf-card cf-skel"><div class="cf-card-media ds-skel"></div><div class="cf-card-body"><span class="ds-skel" style="height:14px;width:50%"></span><span class="ds-skel" style="height:12px;width:80%"></span></div></div>').join('') + '</div>';
        let list = [];
        try { list = await this._fetchActive(60, this._cat); } catch (_) {}
        el.innerHTML = list.length
            ? `<div class="cf-grid">${list.map(c => this._card(c)).join('')}</div>`
            : `<div class="empty-state"><i class="fas fa-bullseye"></i><h3>Nenhum anúncio${this._cat !== 'all' ? ' nesta categoria' : ''} ainda</h3><p>Anuncie o que você quer vender. Aparece para toda a cidade.</p><button type="button" class="btn btn-primary" onclick="classifieds.openForm()">Anunciar agora</button></div>`;
        this.loadMine();
    },

    async loadMine() {
        const box = document.getElementById('classifieds-mine');
        if (!box) return;
        if (!(window.auth && auth.isAuthenticated && auth.isAuthenticated())) { box.innerHTML = ''; return; }
        try {
            const { data, error } = await supabaseClient.from('classifieds')
                .select('id, title, description, category, condition, price, negotiable, accepts_trade, images, location, whatsapp, status, duration_days, plan_price, payment_method, payment_status, moderation_reason, starts_at, expires_at, created_at, author_id')
                .eq('author_id', auth.currentUser.id).neq('status', 'removed')
                .order('created_at', { ascending: false }).limit(30);
            if (error) throw error;
            (data || []).forEach(c => { this._cache[c.id] = c; });
            box.innerHTML = (data && data.length) ? `
                <div class="home-section-head"><h2 class="home-section-title">Meus anúncios</h2></div>
                <div class="cf-grid">${data.map(c => this._card(c, { mine: true })).join('')}</div>` : '';
        } catch (_) { box.innerHTML = ''; }
    },

    // ---------- Detalhe ----------
    open(id) {
        const c = this._cache[id];
        if (!c) return;
        this.close();
        const mine = window.auth && auth.currentUser && auth.currentUser.id === c.author_id;
        const cat = this.CATS[c.category] || this.CATS.other;
        const cond = this.CONDS[c.condition];
        const imgs = (c.images || []).filter(Boolean);
        const price = c.price != null ? this._money(c.price) : 'A combinar';
        const st = this.STATUS[(c.status === 'active' && !this._isActive(c)) ? 'expired' : c.status];
        const tags = [c.negotiable ? 'Aceita negociar' : '', c.accepts_trade ? 'Aceita troca' : ''].filter(Boolean);
        const wa = c.whatsapp ? `https://wa.me/55${String(c.whatsapp).replace(/^55/, '')}?text=${encodeURIComponent(`Olá! Vi seu anúncio "${c.title}" no Menu da Cidade. Ainda está disponível?`)}` : '';
        let actions;
        if (mine) {
            const payInfo = c.status === 'pending_payment' ? `
                <div class="cf-pay-box">
                    <i class="fas fa-hourglass-half"></i>
                    <div><strong>Aguardando pagamento</strong>
                    <span>${this._e(this._planLabel(c.duration_days))} · ${c.plan_price != null ? this._e(this._money(c.plan_price)) : 'valor a definir'} · Pix</span>
                    <span>Assim que o Pix for confirmado, o anúncio entra no ar.</span></div>
                </div>
                ${this._paid ? `<div class="pm-actions"><button type="button" class="btn btn-primary btn-block" onclick="classifieds.pay(${this._j(c.id)})"><i class="fa-brands fa-pix"></i> Pagar com Pix${c.plan_price != null ? ' · ' + this._e(this._money(c.plan_price)) : ''}</button></div>` : ''}` : (c.status === 'rejected' && c.moderation_reason ? `<div class="cf-pay-box is-danger"><i class="fas fa-circle-exclamation"></i><div><strong>Não aprovado</strong><span>${this._e(c.moderation_reason)}</span></div></div>` : '');
            actions = `${payInfo}<div class="pm-actions pm-actions--owner"><button type="button" class="btn btn-ghost pm-danger" onclick="classifieds.remove(${this._j(c.id)})"><i class="fas fa-trash"></i> Retirar anúncio</button></div>`;
        } else {
            actions = `<div class="pm-actions">
                ${wa ? `<a class="btn btn-whatsapp btn-block" href="${this._e(wa)}" target="_blank" rel="noopener"><i class="fab fa-whatsapp"></i> Tenho interesse</a>` : '<span class="cf-nocontact">Vendedor sem WhatsApp cadastrado</span>'}
                <button type="button" class="btn btn-secondary cf-share" onclick="classifieds.share(${this._j(c.id)})" aria-label="Compartilhar"><i class="fas fa-share-nodes"></i></button>
            </div>`;
        }
        const wrap = document.createElement('div');
        wrap.className = 'pm-overlay';
        wrap.id = 'classified-modal';
        wrap.setAttribute('role', 'dialog');
        wrap.setAttribute('aria-modal', 'true');
        wrap.setAttribute('aria-label', c.title);
        wrap.innerHTML = `
            <div class="pm-sheet">
                <button type="button" class="pm-close" onclick="classifieds.close()" aria-label="Fechar"><i class="fas fa-xmark"></i></button>
                <div class="cf-gallery">
                    ${imgs.map(u => `<img src="${this._u(u)}" alt="${this._e(c.title)}" loading="lazy">`).join('')}
                </div>
                ${imgs.length > 1 ? `<div class="cf-gallery-count">${imgs.length} fotos · deslize</div>` : ''}
                <div class="pm-body">
                    <div class="cf-detail-tags">
                        <span class="pm-cat"><i class="fas ${cat.icon}"></i> ${this._e(cat.label)}</span>
                        ${cond ? `<span class="cf-cond">${this._e(cond.label)}</span>` : ''}
                        ${mine && st ? `<span class="cf-status is-${st.cls}">${this._e(st.label)}</span>` : ''}
                    </div>
                    <h3 class="pm-title">${this._e(c.title)}</h3>
                    <div class="pm-prices"><span class="pm-price">${this._e(price)}</span></div>
                    ${tags.length ? `<div class="cf-flags">${tags.map(t => `<span><i class="fas fa-check"></i> ${this._e(t)}</span>`).join('')}</div>` : ''}
                    <p class="pm-desc">${this._e(c.description)}</p>
                    <ul class="cf-facts">
                        ${c.location ? `<li><i class="fas fa-location-dot"></i> ${this._e(c.location)}</li>` : ''}
                        ${c.starts_at ? `<li><i class="far fa-clock"></i> Publicado ${this._e(this._ago(c.starts_at))}${c.expires_at ? ` · no ar até ${this._e(this._until(c.expires_at))}` : ''}</li>` : ''}
                    </ul>
                </div>
                ${actions}
            </div>`;
        wrap.addEventListener('click', (e) => { if (e.target === wrap) this.close(); });
        document.body.appendChild(wrap);
        document.body.classList.add('pm-open');
        requestAnimationFrame(() => wrap.classList.add('is-open'));
        if (!mine && c.status === 'active') supabaseClient.rpc('classified_view', { p_id: c.id }).then(() => {}, () => {});
    },

    close() {
        document.getElementById('classified-modal')?.remove();
        if (!document.getElementById('product-modal')) document.body.classList.remove('pm-open');
    },

    share(id) {
        const c = this._cache[id]; if (!c) return;
        const text = `${c.title} — ${c.price != null ? this._money(c.price) : 'a combinar'} no Menu da Cidade`;
        const url = location.origin + '/#classifieds';
        if (navigator.share) navigator.share({ title: c.title, text, url }).catch(() => {});
        else window.open(`https://wa.me/?text=${encodeURIComponent(text + ' ' + url)}`, '_blank');
    },

    pay(id) {
        const c = this._cache[id];
        if (!c || !(window.pagamento && typeof pagamento.pagarAnuncio === 'function')) return;
        this.close();
        pagamento.pagarAnuncio(id, { title: c.title, days: c.duration_days });
    },

    async remove(id) {
        if (!confirm('Retirar este anúncio do ar? Essa ação não devolve o valor pago.')) return;
        try {
            const { error } = await supabaseClient.from('classifieds').update({ status: 'removed' }).eq('id', id);
            if (error) throw error;
            ui.showToast('Anúncio retirado', 'success');
            this.close(); this.loadScreen(); this.loadHome();
        } catch (e) { ui.showToast(e.message || 'Erro ao retirar', 'error'); }
    },

    // ---------- Formulário ----------
    async openForm() {
        if (!(window.auth && auth.isAuthenticated && auth.isAuthenticated())) {
            ui.showToast('Entre na sua conta para anunciar', 'warning');
            ui.navigateTo('login');
            return;
        }
        this.close();
        const form = document.getElementById('cf-form');
        if (form) form.reset();
        this._photos.forEach(p => { try { URL.revokeObjectURL(p.url); } catch (_) {} });
        this._photos = [];
        const wa = document.getElementById('cf-whatsapp');
        const phone = auth.currentUser?.profile?.phone || '';
        if (wa && phone) wa.value = String(phone).replace(/\D/g, '').replace(/^55/, '');
        const loc = document.getElementById('cf-location');
        if (loc && !loc.value) loc.value = 'Ivaí - PR';
        ui.navigateTo('classified-form');
        this._renderPhotos();
        await this._loadPrices();
        this._renderPlans();
        this._renderPayments();
        this._renderConds();
        this._summary();
        document.getElementById('classified-form-screen')?.scrollTo?.(0, 0);
        window.scrollTo(0, 0);
    },

    _renderConds() {
        const box = document.getElementById('cf-conds');
        if (!box) return;
        box.innerHTML = Object.entries(this.CONDS).map(([k, v], i) => `
            <label class="cf-opt">
                <input type="radio" name="cf-condition" value="${k}" ${i === 2 ? 'checked' : ''}>
                <span><strong>${this._e(v.label)}</strong><small>${this._e(v.hint)}</small></span>
            </label>`).join('');
    },

    _renderPlans() {
        const box = document.getElementById('cf-plans');
        if (!box) return;
        box.innerHTML = this.PLANS.map((p) => {
            const price = this._priceFor(p.days);
            const perDay = (this._paid && price != null) ? price / p.days : null;
            return `
            <label class="cf-plan${p.featured ? ' is-featured' : ''}">
                <input type="radio" name="cf-plan" value="${p.days}" ${p.featured ? 'checked' : ''} onchange="classifieds._summary()">
                <span class="cf-plan-box">
                    <span class="cf-plan-name">${this._e(p.label)}</span>
                    <span class="cf-plan-days">no ar para toda a cidade</span>
                    <span class="cf-plan-price">${!this._paid ? 'Grátis' : (price != null ? this._e(this._money(price)) : 'Indisponível')}</span>
                    ${perDay != null ? `<span class="cf-plan-days">${perDay < 1 ? 'menos de R$ 1 por dia' : this._e(this._money(Math.ceil(perDay * 100) / 100)) + ' por dia'}</span>` : ''}
                    ${p.featured ? '<span class="cf-plan-badge">Mais escolhido</span>' : ''}
                </span>
            </label>`;
        }).join('');
    },

    _renderPayments() {
        const box = document.getElementById('cf-payments');
        if (!box) return;
        const title = document.getElementById('cf-pay-title');
        if (title) title.textContent = this._paid ? 'Pagamento' : 'Resumo';
        // Só Pix: aprovação na hora e o anúncio entra no ar sozinho
        box.classList.add('hidden');
        box.innerHTML = '';
    },

    _summary() {
        const el = document.getElementById('cf-summary');
        if (!el) return;
        const days = Number(document.querySelector('input[name="cf-plan"]:checked')?.value || 15);
        const plan = this.PLANS.find(p => p.days === days);
        const price = this._priceFor(days);
        const btn = document.getElementById('cf-submit-label');
        if (!this._paid) {
            const until = new Date(Date.now() + days * 864e5).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
            el.innerHTML = `
            <div class="cf-sum-row"><span>Período</span><strong>${this._e(plan ? plan.label : days + ' dias')}</strong></div>
            <div class="cf-sum-row"><span>Fica no ar até</span><strong>${this._e(until)}</strong></div>
            <div class="cf-sum-total"><span>Total</span><strong class="cf-free">Grátis</strong></div>
            <p class="cf-sum-note"><i class="fas fa-circle-info"></i> Seu anúncio entra no ar <b>na hora</b> e aparece para toda a cidade.</p>`;
            if (btn) btn.textContent = 'Publicar anúncio grátis';
            return;
        }
        el.innerHTML = `
            <div class="cf-sum-row"><span>Período</span><strong>${this._e(plan ? plan.label : days + ' dias')}</strong></div>
            <div class="cf-sum-row"><span>Pagamento</span><strong><i class="fa-brands fa-pix"></i> Pix</strong></div>
            <div class="cf-sum-total"><span>Total</span><strong>${price != null ? this._e(this._money(price)) : 'Indisponível'}</strong></div>
            <p class="cf-sum-note"><i class="fas fa-circle-info"></i> Na próxima tela você paga por <b>Pix</b> (QR code ou copia e cola). Assim que o pagamento for confirmado, seu anúncio entra no ar <b>na hora</b>.</p>`;
        if (btn) btn.textContent = price != null ? `Continuar para o Pix · ${this._money(price)}` : 'Período indisponível';
    },

    /** Envia a foto; se a conexão cair, tenta mais uma vez antes de desistir. */
    async _uploadWithRetry(f) {
        const isNet = (e) => /Failed to fetch|NetworkError|Load failed|network/i.test(String(e?.message || e));
        try {
            return await db.uploadImage(f, 'promotions', auth.currentUser.id);
        } catch (e) {
            if (!isNet(e)) throw e;
            await new Promise(r => setTimeout(r, 1500));
            try { return await db.uploadImage(f, 'promotions', auth.currentUser.id); }
            catch (e2) {
                if (isNet(e2)) throw new Error('a internet falhou ao enviar a foto. Confira a conexão (Wi-Fi ou dados) e toque de novo.');
                throw e2;
            }
        }
    },

    _addPhotos(fileList) {
        const files = Array.from(fileList || []).filter(f => /^image\//.test(f.type));
        const room = this.MAX_PHOTOS - this._photos.length;
        if (room <= 0) { ui.showToast(`Máximo de ${this.MAX_PHOTOS} fotos`, 'warning'); return; }
        files.slice(0, room).forEach(f => {
            if (f.size > 20 * 1024 * 1024) { ui.showToast('Foto muito grande (máx. 20 MB)', 'warning'); return; }
            // Prepara a foto já na escolha: comprime e guarda uma cópia na memória.
            // No Android, a foto original pode ficar ilegível depois (galeria/nuvem/câmera),
            // e o envio falhava com "Failed to fetch" sem nem chegar ao servidor.
            const ready = utils.compressImage(f, 1400, 0.82)
                .catch(() => f.arrayBuffer().then(buf => new File([buf], f.name || 'foto.jpg', { type: f.type || 'image/jpeg' })));
            ready.catch(() => {});
            this._photos.push({ file: f, url: URL.createObjectURL(f), ready });
        });
        if (files.length > room) ui.showToast(`Só cabem ${this.MAX_PHOTOS} fotos`, 'warning');
        ['cf-photo-input', 'cf-photo-camera'].forEach(id => { const i = document.getElementById(id); if (i) i.value = ''; });
        this._renderPhotos();
    },

    removePhoto(i) {
        const p = this._photos.splice(i, 1)[0];
        if (p) { try { URL.revokeObjectURL(p.url); } catch (_) {} }
        this._renderPhotos();
    },

    makeCover(i) {
        if (i <= 0 || i >= this._photos.length) return;
        const [p] = this._photos.splice(i, 1);
        this._photos.unshift(p);
        this._renderPhotos();
    },

    _renderPhotos() {
        const hero = document.getElementById('cf-hero');
        const strip = document.getElementById('cf-thumbs');
        if (!hero) return;
        const n = this._photos.length;
        if (!n) {
            hero.classList.remove('has-photo');
            hero.innerHTML = `
                <div class="cf-hero-empty">
                    <img class="cf-hero-banner" src="imagem/desapego-banner.webp?v=1" width="1200" height="450" decoding="async"
                         alt="Desapego — Anuncie aqui! Compre, venda e troque. Dê uma nova vida para o que você não usa mais!">
                    <p>Venda carro, moto, casa, geladeira, fogão e muito mais para toda a cidade.</p>
                    <div class="cf-hero-btns">
                        <button type="button" class="btn btn-primary" onclick="document.getElementById('cf-photo-camera').click()"><i class="fas fa-camera"></i> Tirar foto</button>
                        <button type="button" class="btn btn-secondary" onclick="document.getElementById('cf-photo-input').click()"><i class="fas fa-images"></i> Galeria</button>
                    </div>
                    <small>Até ${this.MAX_PHOTOS} fotos · a primeira é a capa</small>
                </div>`;
        } else {
            hero.classList.add('has-photo');
            hero.innerHTML = `
                <img src="${this._u(this._photos[0].url)}" alt="Foto principal do anúncio">
                <span class="cf-hero-badge">Capa · ${n}/${this.MAX_PHOTOS}</span>
                <button type="button" class="cf-hero-change" onclick="document.getElementById('cf-photo-input').click()"><i class="fas fa-plus"></i> Adicionar fotos</button>`;
        }
        if (strip) {
            strip.innerHTML = n ? this._photos.map((p, i) => `
                <div class="cf-thumb${i === 0 ? ' is-cover' : ''}">
                    <img src="${this._u(p.url)}" alt="" onclick="classifieds.makeCover(${i})">
                    <button type="button" onclick="classifieds.removePhoto(${i})" aria-label="Remover foto"><i class="fas fa-xmark"></i></button>
                    ${i === 0 ? '<span>Capa</span>' : ''}
                </div>`).join('') + (n < this.MAX_PHOTOS ? `<button type="button" class="cf-thumb cf-thumb-add" onclick="document.getElementById('cf-photo-input').click()" aria-label="Adicionar foto"><i class="fas fa-plus"></i></button>` : '') : '';
            strip.classList.toggle('hidden', !n);
        }
    },

    async submit(e) {
        if (e) e.preventDefault();
        if (this._submitting) return;
        const v = (id) => (document.getElementById(id)?.value || '').trim();
        const title = v('cf-title');
        const description = v('cf-description');
        const category = v('cf-category');
        const condition = document.querySelector('input[name="cf-condition"]:checked')?.value;
        const priceRaw = v('cf-price').replace(/\./g, '').replace(',', '.');
        const price = priceRaw === '' ? null : Number(priceRaw);
        const days = Number(document.querySelector('input[name="cf-plan"]:checked')?.value || 0);
        const waRaw = v('cf-whatsapp').replace(/\D/g, '');
        const location = v('cf-location');

        if (!this._photos.length) { ui.showToast('Adicione pelo menos 1 foto', 'warning'); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
        if (title.length < 3) return ui.showToast('Escreva um título (mín. 3 letras)', 'warning');
        if (!category) return ui.showToast('Escolha a categoria', 'warning');
        if (!condition) return ui.showToast('Informe o estado do produto', 'warning');
        if (description.length < 10) return ui.showToast('Descreva o produto (mín. 10 letras)', 'warning');
        if (price != null && (isNaN(price) || price < 0)) return ui.showToast('Preço inválido', 'warning');
        if (waRaw && (waRaw.length < 10 || waRaw.length > 13)) return ui.showToast('WhatsApp inválido (DDD + número)', 'warning');
        if (!waRaw) return ui.showToast('Informe um WhatsApp para os interessados', 'warning');
        if (!this.PLANS.some(p => p.days === days)) return ui.showToast('Escolha por quanto tempo anunciar', 'warning');
        if (this._paid && this._priceFor(days) == null) return ui.showToast('Este período está indisponível. Escolha outro.', 'warning');

        this._submitting = true;
        const btn = document.getElementById('cf-submit');
        if (btn) { btn.disabled = true; btn.classList.add('is-loading'); }
        try {
            const urls = [];
            for (let i = 0; i < this._photos.length; i++) {
                const p = this._photos[i];
                let f;
                try { f = await (p.ready || utils.compressImage(p.file, 1400, 0.82)); }
                catch (_) { throw new Error(`Não consegui ler a foto ${i + 1}. Remova ela e escolha de novo.`); }
                urls.push(await this._uploadWithRetry(f));
            }
            const payload = {
                author_id: auth.currentUser.id,
                title, description, category, condition, price,
                negotiable: !!document.getElementById('cf-negotiable')?.checked,
                accepts_trade: !!document.getElementById('cf-trade')?.checked,
                images: urls,
                location: location || null,
                whatsapp: waRaw.replace(/^55(?=\d{10,11}$)/, ''),
                duration_days: days,
                payment_method: this._paid ? 'pix' : null,
            };
            const { data, error } = await supabaseClient.from('classifieds').insert([payload]).select('id, title, status, duration_days, plan_price, payment_method, expires_at').single();
            if (error) throw error;
            this._done(data || payload);
        } catch (err) {
            const msg = String(err?.message || err || '');
            ui.showToast(/Limite|anúncios abertos/i.test(msg) ? msg : 'Não foi possível enviar: ' + msg, 'error', 6000);
        } finally {
            this._submitting = false;
            if (btn) { btn.disabled = false; btn.classList.remove('is-loading'); }
        }
    },

    _done(c) {
        if (c.status === 'active') return this._doneFree(c);
        if (c.status === 'pending_payment' && c.id && window.pagamento && typeof pagamento.pagarAnuncio === 'function') {
            ui.navigateTo('classifieds');
            this.loadScreen(); this.loadHome();
            pagamento.pagarAnuncio(c.id, { title: c.title, days: c.duration_days });
            return;
        }
        const plan = { label: this._planLabel(c.duration_days) };
        const price = c.plan_price != null ? this._money(c.plan_price) : (this._priceFor(c.duration_days) != null ? this._money(this._priceFor(c.duration_days)) : 'a definir');
        ui.navigateTo('classifieds');
        this.loadScreen(); this.loadHome();
        const wrap = document.createElement('div');
        wrap.className = 'pm-overlay';
        wrap.id = 'classified-modal';
        wrap.innerHTML = `
            <div class="pm-sheet cf-done">
                ${this.targetIcon()}
                <h3>Anúncio enviado!</h3>
                <p><strong>${this._e(c.title)}</strong></p>
                <div class="cf-done-box">
                    <div class="cf-sum-row"><span>Período</span><strong>${this._e(plan ? plan.label : '')}</strong></div>
                    <div class="cf-sum-row"><span>Valor</span><strong>${this._e(price)}</strong></div>
                    <div class="cf-sum-row"><span>Pagamento</span><strong>Pix</strong></div>
                    <div class="cf-sum-row"><span>Situação</span><strong class="cf-status is-info">Aguardando pagamento</strong></div>
                </div>
                <p class="cf-sum-note">Pague pelo Pix em "Meus anúncios". Assim que for confirmado, o anúncio entra no ar por ${Number(c.duration_days) || ''} dias e você recebe uma notificação.</p>
                <button type="button" class="btn btn-primary btn-block" onclick="classifieds.close()">Entendi</button>
            </div>`;
        wrap.addEventListener('click', (e) => { if (e.target === wrap) this.close(); });
        document.body.appendChild(wrap);
        requestAnimationFrame(() => wrap.classList.add('is-open'));
    },

    _doneFree(c) {
        ui.navigateTo('classifieds');
        this.loadScreen(); this.loadHome();
        const until = c.expires_at ? this._until(c.expires_at) : '';
        const wrap = document.createElement('div');
        wrap.className = 'pm-overlay';
        wrap.id = 'classified-modal';
        wrap.innerHTML = `
            <div class="pm-sheet cf-done">
                ${this.targetIcon(72)}
                <h3>Anúncio no ar!</h3>
                <p><strong>${this._e(c.title)}</strong></p>
                <div class="cf-done-box">
                    <div class="cf-sum-row"><span>Situação</span><strong class="cf-status is-ok">No ar</strong></div>
                    ${until ? `<div class="cf-sum-row"><span>Fica no ar até</span><strong>${this._e(until)}</strong></div>` : ''}
                    <div class="cf-sum-row"><span>Valor</span><strong class="cf-free">Grátis</strong></div>
                </div>
                <p class="cf-sum-note">Os interessados chamam você direto no WhatsApp. Você pode retirar o anúncio quando vender, em "Meus anúncios".</p>
                <button type="button" class="btn btn-primary btn-block" onclick="classifieds.open(${this._j(c.id)})">Ver meu anúncio</button>
                <button type="button" class="btn btn-ghost btn-block" onclick="classifieds.close()">Fechar</button>
            </div>`;
        wrap.addEventListener('click', (e) => { if (e.target === wrap) this.close(); });
        document.body.appendChild(wrap);
        requestAnimationFrame(() => wrap.classList.add('is-open'));
    },

    // ---------- Admin ----------
    async renderAdmin(container) {
        if (!container) return;
        const box = document.createElement('div');
        box.id = 'admin-classifieds';
        container.appendChild(box);
        try {
            const { data, error } = await supabaseClient.from('classifieds')
                .select('id, title, price, images, duration_days, plan_price, payment_method, status, created_at, whatsapp, author_id, expires_at')
                .in('status', ['pending_payment', 'active']).order('created_at', { ascending: false }).limit(60);
            if (error) throw error;
            const pend = (data || []).filter(c => c.status === 'pending_payment');
            const act = (data || []).filter(c => this._isActive(c));
            const row = (c, pending) => `
                <div class="admin-moto cf-admin-row">
                    <img src="${this._u((c.images || [])[0] || '')}" alt="" onerror="this.remove()">
                    <div>
                        <strong>${this._e(c.title)}</strong>
                        <small>${this._e(this._planLabel(c.duration_days))}${pending ? ` · ${c.plan_price != null ? this._e(this._money(c.plan_price)) : 'valor a definir'} · ${this._e(this.PAYMENTS[c.payment_method]?.label || '')}` : ''}</small>
                        <small>WhatsApp: ${this._e(c.whatsapp || '-')}${!pending && c.expires_at ? ' · até ' + this._e(this._until(c.expires_at)) : ''}</small>
                    </div>
                    <div class="admin-actions">
                        ${pending ? `<button type="button" class="btn btn-primary btn-sm" onclick="classifieds.adminAction(${this._j(c.id)}, 'confirm_payment')">Pagamento ok</button>
                        <button type="button" class="btn btn-secondary btn-sm" onclick="classifieds.adminAction(${this._j(c.id)}, 'waive')">Liberar grátis</button>
                        <button type="button" class="btn btn-danger btn-sm" onclick="classifieds.adminAction(${this._j(c.id)}, 'reject')">Recusar</button>`
                        : `<button type="button" class="btn btn-danger btn-sm" onclick="classifieds.adminAction(${this._j(c.id)}, 'remove')">Remover</button>`}
                    </div>
                </div>`;
            const prices = await this._loadPrices();
            const priceEditor = `
                <h3 class="events-subtitle">Preços do Desapega (Pix)</h3>
                <div class="cf-admin-prices">
                    ${this.PLANS.map(p => `<label><span>${this._e(p.label)}</span>
                        <input type="number" min="1" max="9999" step="0.01" inputmode="decimal" data-cf-price="${p.days}" value="${this._e(prices[String(p.days)] ?? '')}"></label>`).join('')}
                </div>
                <button type="button" class="btn btn-primary btn-sm" onclick="classifieds.saveAdminPrices(this)">Salvar preços</button>`;
            box.innerHTML = `
                ${priceEditor}
                ${pend.length ? `<h3 class="events-subtitle">Classificados aguardando pagamento</h3>${pend.map(c => row(c, true)).join('')}` : ''}
                <h3 class="events-subtitle">Classificados no ar</h3>
                ${act.length ? act.map(c => row(c, false)).join('') : '<p class="admin-empty">Nenhum anúncio no ar.</p>'}`;
        } catch (e) {
            box.innerHTML = '';
        }
    },

    async saveAdminPrices(btn) {
        const out = {};
        for (const inp of document.querySelectorAll('[data-cf-price]')) {
            const v = Number(String(inp.value).replace(',', '.'));
            if (!(v >= 1 && v <= 9999)) { ui.showToast(`Preço inválido para ${inp.dataset.cfPrice} dias`, 'warning'); return; }
            out[inp.dataset.cfPrice] = Math.round(v * 100) / 100;
        }
        if (btn) btn.disabled = true;
        try {
            const { data, error } = await supabaseClient.rpc('admin_set_classified_prices', { p_prices: out });
            if (error) throw error;
            this._prices = data || out;
            ui.showToast('Preços do Desapega salvos', 'success');
        } catch (e) { ui.showToast('Erro: ' + (e?.message || e), 'error'); }
        finally { if (btn) btn.disabled = false; }
    },

    async adminAction(id, action) {
        let reason = null;
        if (action === 'reject' || action === 'remove') {
            reason = prompt('Motivo (opcional, o anunciante verá):');
            if (reason === null) return;
        } else if (action === 'confirm_payment' && !confirm('Confirmar que o pagamento foi recebido? O anúncio entra no ar agora.')) return;
        else if (action === 'waive' && !confirm('Liberar este anúncio sem cobrança?')) return;
        try {
            const { error } = await supabaseClient.rpc('admin_set_classified', { p_id: id, p_action: action, p_reason: reason || null });
            if (error) throw error;
            ui.showToast('Anúncio atualizado', 'success');
            if (window.extras) extras.loadAdmin();
            this.loadHome();
        } catch (e) { ui.showToast('Erro: ' + (e?.message || e), 'error'); }
    },
};

if (typeof window !== 'undefined') {
    window.classifieds = classifieds;
    const start = () => { try { classifieds.init(); } catch (e) { console.warn('[classificados]', e); } };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else setTimeout(start, 0);
}
