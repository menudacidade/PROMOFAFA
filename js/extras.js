/**
 * EXTRAS.JS — Menu da Cidade
 * Módulos adicionados no lançamento (sem alterar os fluxos existentes):
 *  - Disponibilidade real de entrega (motoboys aprovados e disponíveis)
 *  - Status do motoboy no perfil
 *  - Eventos (divulgar, listar, moderação)
 *  - Tela de Lojas e tela de Promoções (navegação inferior)
 *  - Painel de administração (moderação de eventos e motoboys)
 *  - Indicador de story novo (sacolinhas)
 *
 * Toda regra de negócio é validada no banco (RLS/triggers); este arquivo só
 * cuida da interface.
 */
(function () {
    'use strict';

    const E = (v) => (window.utils && utils.escapeHTML) ? utils.escapeHTML(v) : String(v ?? '');
    const U = (v) => E((window.utils && utils.sanitizeUrl) ? utils.sanitizeUrl(v) : v);
    const J = (v) => E(JSON.stringify(String(v ?? '')));

    const DELIVERY_FALLBACK_MSG = 'Entrega pelo Menu da Cidade ainda não disponível no momento. Você pode conversar diretamente com a loja para combinar a retirada ou verificar outras opções de entrega.';
    const SEEN_STORIES_KEY = 'pai_seen_stories_v1';

    const MOTOBOY_STATES = {
        cadastro_incompleto: { label: 'Cadastro incompleto', cls: 'warn', help: 'Complete seu telefone (WhatsApp) e o veículo no perfil para enviar o cadastro.' },
        aguardando_aprovacao: { label: 'Aguardando aprovação', cls: 'info', help: 'Seu cadastro foi enviado. Você poderá ficar disponível assim que for aprovado.' },
        disponivel: { label: 'Disponível agora', cls: 'ok', help: 'Você aparece como 🟢 Disponível agora. Lojas e clientes vão te chamar no WhatsApp. Desliga sozinho depois de 12 horas.' },
        indisponivel: { label: 'Indisponível', cls: 'muted', help: 'Ative "Disponível agora" quando estiver trabalhando. Você continua na lista, mas aparece como "pode não estar trabalhando".' },
        ocupado: { label: 'Ocupado', cls: 'busy', help: 'Você tem uma entrega em andamento.' },
        suspensa: { label: 'Conta suspensa', cls: 'danger', help: 'Seu cadastro de motoboy está suspenso. Fale com o suporte.' }
    };

    const MOTOBOY_VEHICLES = { moto: '🏍️ Moto', bike: '🚲 Bike', carro: '🚗 Carro' };

    const extras = {
        // Pedido de entrega pelo app desligado: a entrega é combinada direto
        // no WhatsApp (cliente ↔ loja ↔ motoboy). O banco também bloqueia.
        deliveryOrdersEnabled: false,
        deliveryAvailable: false,
        _deliveryCheckedAt: 0,
        _storesCache: null,

        init() {
            // Navegação por atalhos (data-goto)
            document.addEventListener('click', (e) => {
                const el = e.target.closest('[data-goto]');
                if (!el) return;
                e.preventDefault();
                this.goTo(el.getAttribute('data-goto'));
            });

            document.getElementById('btn-new-event')?.addEventListener('click', () => this.openEventForm());
            document.getElementById('add-event-btn')?.addEventListener('click', () => {
                document.getElementById('add-menu')?.classList.add('hidden');
                this.openEventForm();
            });
            document.getElementById('event-form')?.addEventListener('submit', (e) => this.submitEvent(e));
            document.getElementById('event-image')?.addEventListener('change', (e) => this._previewEventImage(e));
            document.getElementById('delivery-unavailable-close')?.addEventListener('click', () => this.hideDeliveryUnavailable());
            document.getElementById('delivery-unavailable-modal')?.addEventListener('click', (e) => {
                if (e.target.id === 'delivery-unavailable-modal') this.hideDeliveryUnavailable();
            });
            document.getElementById('stores-open-map')?.addEventListener('click', () => {
                ui.navigateTo('map');
                setTimeout(() => { try { mapManager.init(); app.loadMapPromotions(); } catch (_) {} }, 200);
            });
            const filter = document.getElementById('stores-filter');
            if (filter) filter.addEventListener('input', () => this.renderStores(this._storesCache || [], filter.value));

            const evDate = document.getElementById('event-date');
            if (evDate) {
                const today = new Date();
                const iso = new Date(today.getTime() - today.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
                evDate.min = iso;
            }

            this._setupCarousel();
            this.refreshDeliveryAvailability(true);
            setInterval(() => {
                if (document.visibilityState !== 'hidden') this.refreshDeliveryAvailability(true);
            }, 120000);
            this.loadHomeEvents();
            this.loadHomeMotoboys();
        },

        goTo(screen) {
            if (!screen) return;
            ui.navigateTo(screen);
            this.onNavigate(screen);
        },

        /** Chamado após navegar para uma tela (bottom nav ou atalhos) */
        onNavigate(screen) {
            if (screen === 'promos') this.renderPromosScreen();
            else if (screen === 'stores') this.loadStores();
            else if (screen === 'events') this.loadEvents();
            else if (screen === 'admin') this.loadAdmin();
            else if (screen === 'classifieds' && window.classifieds) classifieds.loadScreen();
            else if (screen === 'main' && window.classifieds) { classifieds.loadHome(); this.loadHomeMotoboys(); }
            else if (screen === 'profile' && window.app && typeof app.loadProfile === 'function') app.loadProfile();
        },

        // ───────────────────────── Entregas ─────────────────────────

        async refreshDeliveryAvailability(force = false) {
            if (!force && Date.now() - this._deliveryCheckedAt < 60000) return this.deliveryAvailable;
            try {
                const { data, error } = await supabaseClient.rpc('delivery_availability');
                if (error) throw error;
                this.deliveryAvailable = !!(data && data.available);
            } catch (_) {
                this.deliveryAvailable = false; // na dúvida, não anunciar entrega
            }
            this._deliveryCheckedAt = Date.now();
            document.body.classList.toggle('delivery-on', this.deliveryOrdersEnabled && this.deliveryAvailable);
            return this.deliveryAvailable;
        },

        /**
         * Garante que há motoboy disponível antes de abrir o pedido com entrega.
         * @returns {Promise<boolean>}
         */
        async ensureDeliveryOrExplain(promo) {
            const ok = await this.refreshDeliveryAvailability(true);
            if (ok) return true;
            const author = promo?.author || {};
            this.showDeliveryUnavailable(author.phone, promo?.title);
            return false;
        },

        showDeliveryUnavailable(phone, promoTitle) {
            const modal = document.getElementById('delivery-unavailable-modal');
            if (!modal) { ui.showToast(DELIVERY_FALLBACK_MSG, 'info', 6000); return; }
            const wa = document.getElementById('delivery-unavailable-whatsapp');
            const num = (window.utils && utils.normalizeWhatsAppNumber) ? utils.normalizeWhatsAppNumber(phone || '') : null;
            if (wa) {
                if (num) {
                    const msg = promoTitle
                        ? `Olá! Vi "${promoTitle}" no Menu da Cidade. Podemos combinar a retirada ou a entrega?`
                        : 'Olá! Vi sua loja no Menu da Cidade. Podemos combinar a retirada ou a entrega?';
                    wa.href = `https://wa.me/${num}?text=${encodeURIComponent(msg)}`;
                    wa.classList.remove('hidden');
                } else {
                    wa.classList.add('hidden');
                    wa.removeAttribute('href');
                }
            }
            modal.classList.remove('hidden');
        },

        hideDeliveryUnavailable() {
            document.getElementById('delivery-unavailable-modal')?.classList.add('hidden');
        },

        /** Trata erro SEM_MOTOBOY vindo do banco ao criar pedido */
        handleDeliveryError(err, promo) {
            const msg = String(err?.message || err || '');
            if (!/SEM_MOTOBOY/.test(msg)) return false;
            this.deliveryAvailable = false;
            document.body.classList.remove('delivery-on');
            this.showDeliveryUnavailable(promo?.author?.phone, promo?.title);
            return true;
        },

        // ───────────────────────── Motoboy ─────────────────────────

        async renderMotoboyStatus() {
            const slot = document.getElementById('motoboy-status-slot');
            if (!slot) return;
            try {
                const { data, error } = await supabaseClient.rpc('get_my_motoboy_status');
                if (error || !data || !data.is_motoboy) { slot.innerHTML = ''; return; }
                const st = MOTOBOY_STATES[data.state] || MOTOBOY_STATES.aguardando_aprovacao;
                const reason = data.reason ? `<small class="motoboy-status-reason">${E(data.reason)}</small>` : '';
                slot.innerHTML = `
                    <div class="motoboy-status-card is-${st.cls}">
                        <span class="motoboy-status-pill">${E(st.label)}</span>
                        <p>${E(st.help)}</p>
                        ${reason}
                    </div>`;
                const toggle = document.getElementById('profile-motoboy-available');
                if (toggle) {
                    const canToggle = data.status === 'aprovado';
                    toggle.checked = data.state === 'disponivel' || data.state === 'ocupado';
                    toggle.disabled = !canToggle;
                    toggle.closest('label')?.classList.toggle('is-disabled', !canToggle);
                    if (!canToggle) toggle.checked = false;
                }
            } catch (_) {
                slot.innerHTML = '';
            }
        },

        // ───────────────────────── Promoções / carrossel ─────────────────────────

        _promoCat: 'all',
        _promoSort: 'recent',

        setPromoFilter(cat, sort) {
            if (cat) this._promoCat = cat;
            if (sort) this._promoSort = sort;
            this.renderPromosScreen();
        },

        renderPromosScreen() {
            const el = document.getElementById('promos-list');
            if (!el) return;
            const all = ((window.app && app.state && app.state.promotions) || []).slice();
            const cats = { food: 'Alimentação', clothing: 'Vestuário', services: 'Serviços', health: 'Saúde', tech: 'Tecnologia', other: 'Outros' };
            const icons = { all: 'fa-border-all', food: 'fa-utensils', clothing: 'fa-shirt', services: 'fa-screwdriver-wrench', health: 'fa-heart-pulse', tech: 'fa-laptop', other: 'fa-box' };
            const present = Object.keys(cats).filter(k => all.some(p => p.category === k));
            const cat = present.includes(this._promoCat) ? this._promoCat : 'all';
            const sort = this._promoSort;

            const bar = document.getElementById('promos-toolbar');
            if (bar) {
                const sorts = [['recent', 'Recentes'], ['discount', 'Maior desconto'], ['ending', 'Terminando'], ['price', 'Menor preço']];
                bar.innerHTML = `
                    ${present.length > 1 ? `<div class="ds-chips">${['all', ...present].map(k => `
                        <button type="button" class="home-cat-chip${k === cat ? ' home-cat-chip--active' : ''}" onclick="extras.setPromoFilter(${J(k)})">
                            <span class="home-cat-chip-icon"><i class="fas ${icons[k]}" aria-hidden="true"></i></span>
                            <span class="home-cat-chip-label">${k === 'all' ? 'Todas' : cats[k]}</span>
                        </button>`).join('')}</div>` : ''}
                    <div class="ds-sortbar">
                        <span class="ds-sortbar-count" id="promos-count"></span>
                        <label class="ds-select-inline"><span class="sr-only">Ordenar por</span>
                            <i class="fas fa-arrow-down-wide-short" aria-hidden="true"></i>
                            <select onchange="extras.setPromoFilter(null, this.value)" aria-label="Ordenar promoções">
                                ${sorts.map(([k, l]) => `<option value="${k}"${k === sort ? ' selected' : ''}>${l}</option>`).join('')}
                            </select>
                        </label>
                    </div>`;
            }

            let list = all.filter(p => cat === 'all' || p.category === cat);
            const off = (p) => (p.old_price && p.new_price && +p.old_price > +p.new_price) ? (1 - p.new_price / p.old_price) : 0;
            if (sort === 'discount') list.sort((a, b) => off(b) - off(a));
            else if (sort === 'ending') list.sort((a, b) => new Date(a.expires_at || 8.64e15) - new Date(b.expires_at || 8.64e15));
            else if (sort === 'price') list.sort((a, b) => (+a.new_price || 0) - (+b.new_price || 0));
            const countEl = document.getElementById('promos-count');
            if (countEl) countEl.textContent = list.length ? `${list.length} ${list.length === 1 ? 'oferta' : 'ofertas'}` : '';
            if (!list.length) {
                el.innerHTML = `<div class="empty-state"><i class="fas fa-tag"></i><h3>Nenhuma promoção ${cat === 'all' ? 'ativa' : 'nesta categoria'}</h3><p>${cat === 'all' ? 'Volte mais tarde para ver novas ofertas.' : 'Tente outra categoria.'}</p></div>`;
                return;
            }
            ui.renderFeed(list, el);
        },

        _setupCarousel() {
            const track = document.getElementById('feed-list');
            const dots = document.getElementById('home-carousel-dots');
            if (!track || !dots) return;
            let raf = null;
            const update = () => {
                raf = null;
                const cards = Array.from(track.querySelectorAll(':scope > .promo-card'));
                if (cards.length === 0) { dots.innerHTML = ''; return; }
                const center = track.scrollLeft + track.clientWidth / 2;
                let active = 0, best = Infinity;
                cards.forEach((c, i) => {
                    const mid = c.offsetLeft + c.offsetWidth / 2;
                    const d = Math.abs(mid - center);
                    if (d < best) { best = d; active = i; }
                });
                const max = Math.min(cards.length, 12);
                if (dots.childElementCount !== max) {
                    dots.innerHTML = Array.from({ length: max }, () => '<span></span>').join('');
                }
                Array.from(dots.children).forEach((d, i) => d.classList.toggle('active', i === Math.min(active, max - 1)));
            };
            track.addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(update); }, { passive: true });
            new MutationObserver(() => update()).observe(track, { childList: true });
        },

        // ───────────────────────── Lojas ─────────────────────────

        async loadStores() {
            const el = document.getElementById('stores-list');
            if (!el) return;
            if (!this._storesCache) el.innerHTML = '<div class="stores-loading">Carregando lojas...</div>';
            try {
                const { data, error } = await supabaseClient
                    .from('users')
                    .select('id, name, business_name, avatar_url, cover_url, business_category, business_hours, business_address, plano, data_expiracao_pro')
                    .eq('user_type', 'merchant')
                    .order('business_name', { ascending: true })
                    .limit(200);
                if (error) throw error;
                // Premium primeiro (mantém a ordem alfabética dentro de cada grupo)
                const prem = (m) => (window.pagamento && pagamento.isPerfilPremium && pagamento.isPerfilPremium(m)) ? 0 : 1;
                this._storesCache = (data || []).slice().sort((a, b) => prem(a) - prem(b));
            } catch (e) {
                if (!this._storesCache) {
                    el.innerHTML = '<div class="empty-state"><i class="fas fa-store-slash"></i><p>Não foi possível carregar as lojas.</p></div>';
                    return;
                }
            }
            const filter = document.getElementById('stores-filter');
            this.renderStores(this._storesCache, filter ? filter.value : '');
        },

        renderStores(list, term = '') {
            const el = document.getElementById('stores-list');
            if (!el) return;
            const t = String(term || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
            const cats = { food: 'Alimentação', clothing: 'Vestuário', services: 'Serviços', health: 'Saúde', tech: 'Tecnologia', other: 'Outros' };
            const catIcons = { food: 'fa-utensils', clothing: 'fa-shirt', services: 'fa-screwdriver-wrench', health: 'fa-heart-pulse', tech: 'fa-laptop', other: 'fa-box' };
            const cat = this._storesCat || 'all';

            // Chips de categoria (só as que existem na lista)
            const chipsEl = document.getElementById('stores-cats');
            if (chipsEl) {
                const present = Object.keys(cats).filter(k => (list || []).some(m => m.business_category === k));
                chipsEl.innerHTML = present.length > 1 ? ['all', ...present].map(k => `
                    <button type="button" class="home-cat-chip${k === cat ? ' home-cat-chip--active' : ''}" onclick="extras.setStoresCat(${J(k)})">
                        <span class="home-cat-chip-icon"><i class="fas ${k === 'all' ? 'fa-border-all' : catIcons[k]}" aria-hidden="true"></i></span>
                        <span class="home-cat-chip-label">${k === 'all' ? 'Todas' : cats[k]}</span>
                    </button>`).join('') : '';
            }

            const items = (list || []).filter(m => {
                if (cat !== 'all' && m.business_category !== cat) return false;
                if (!t) return true;
                return String(m.business_name || m.name || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').includes(t);
            });
            const countEl = document.getElementById('stores-count');
            if (countEl) countEl.textContent = items.length ? `${items.length} ${items.length === 1 ? 'loja' : 'lojas'}` : '';
            if (!items.length) {
                el.innerHTML = '<div class="empty-state"><i class="fas fa-store"></i><h3>Nenhuma loja encontrada</h3><p>Tente outro nome ou categoria.</p></div>';
                return;
            }
            el.innerHTML = items.map(m => {
                const name = m.business_name || m.name || 'Loja';
                const hours = ui._parseBusinessHours ? ui._parseBusinessHours(m.business_hours) : null;
                const status = hours && hours.open !== null
                    ? `<span class="store-card-status ${hours.open ? 'is-open' : 'is-closed'}">${hours.open ? 'Aberto' : 'Fechado'}</span>`
                    : '';
                const isPro = window.pagamento && pagamento.isPerfilPro && pagamento.isPerfilPro(m);
                const logo = U(m.avatar_url);
                const initial = E((name.trim()[0] || 'L').toUpperCase());
                const addr = m.business_address ? E(String(m.business_address).split(',')[0].trim()) : '';
                return `
                    <button type="button" class="store-row" onclick="app.loadProfileByAuthor(${J(m.id)})" aria-label="Abrir loja ${E(name)}">
                        <span class="store-row-logo">
                            <span class="store-row-initial">${initial}</span>
                            ${logo ? `<img src="${logo}" alt="" loading="lazy" decoding="async" onerror="this.remove()">` : ''}
                        </span>
                        <span class="store-row-text">
                            <span class="store-row-name">${E(name)}${isPro ? ' <i class="fas fa-circle-check store-card-verified" aria-label="Loja verificada"></i>' : ''}${window.pagamento && pagamento.isPerfilPremium && pagamento.isPerfilPremium(m) ? ' <span class="store-premium-tag"><i class="fas fa-crown" aria-hidden="true"></i> Destaque</span>' : ''}</span>
                            <span class="store-row-meta">
                                <i class="fas ${catIcons[m.business_category] || 'fa-store'}" aria-hidden="true"></i>
                                <span>${E(cats[m.business_category] || 'Comércio local')}</span>
                                ${addr ? `<span class="store-card-sep">·</span><span class="store-row-addr">${addr}</span>` : ''}
                            </span>
                            ${status ? `<span class="store-row-status">${status}</span>` : ''}
                        </span>
                        <i class="fas fa-chevron-right store-row-arrow" aria-hidden="true"></i>
                    </button>`;
            }).join('');
        },

        setStoresCat(cat) {
            this._storesCat = cat;
            const filter = document.getElementById('stores-filter');
            this.renderStores(this._storesCache || [], filter ? filter.value : '');
        },

        // ───────────────────────── Eventos ─────────────────────────

        // Datas de evento (event_date é DATE em America/Sao_Paulo → tratar como data local)
        _evDate(ev) {
            const [y, mo, d] = String(ev.event_date || '').split('-').map(Number);
            return (y && mo && d) ? new Date(y, mo - 1, d) : null;
        },

        _evTime(ev) {
            return ev.event_time ? String(ev.event_time).slice(0, 5) : '';
        },

        _formatEventDate(ev) {
            const dt = this._evDate(ev);
            if (!dt) return String(ev.event_date || '');
            const label = dt.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' });
            const time = this._evTime(ev);
            return label + (time ? ' · ' + time : '');
        },

        /** "Hoje", "Amanhã", "Sábado", "12 de dez." */
        _evWhen(ev) {
            const dt = this._evDate(ev);
            if (!dt) return '';
            const today = new Date(); today.setHours(0, 0, 0, 0);
            const diff = Math.round((dt - today) / 864e5);
            let day;
            if (diff === 0) day = 'Hoje';
            else if (diff === 1) day = 'Amanhã';
            else if (diff > 1 && diff < 7) day = dt.toLocaleDateString('pt-BR', { weekday: 'long' });
            else day = dt.toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' }).replace('.', '');
            day = day.charAt(0).toUpperCase() + day.slice(1);
            const t = this._evTime(ev);
            return t ? `${day} · ${t}` : day;
        },

        _evDateBlock(ev, cls = '') {
            const dt = this._evDate(ev);
            if (!dt) return '';
            const mon = dt.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '').toUpperCase();
            return `<span class="ev-dateblock ${cls}"><span class="ev-dateblock-m">${E(mon)}</span><span class="ev-dateblock-d">${dt.getDate()}</span></span>`;
        },

        /** Imagem real do evento ou estado vazio elegante (sem imagem falsa). */
        _evMedia(ev, cls = '') {
            const img = U(ev.image_url);
            return `<span class="ev-media ${cls}${img ? '' : ' is-empty'}">
                ${img ? `<img src="${img}" alt="" loading="lazy" decoding="async" onerror="this.parentNode.classList.add('is-empty');this.remove()">` : ''}
                <i class="far fa-calendar ev-media-icon" aria-hidden="true"></i>
            </span>`;
        },

        _remember(events) {
            this._eventsById = this._eventsById || {};
            (events || []).forEach(ev => { this._eventsById[ev.id] = ev; });
        },

        // Card grande de destaque
        _eventHero(ev) {
            return `
                <button type="button" class="ev-hero" onclick="extras.openEvent(${J(ev.id)})" aria-label="Ver evento ${E(ev.name)}">
                    ${this._evMedia(ev, 'ev-hero-media')}
                    <span class="ev-hero-shade" aria-hidden="true"></span>
                    ${this._evDateBlock(ev, 'ev-hero-date')}
                    <span class="ev-hero-tag">Em destaque</span>
                    <span class="ev-hero-body">
                        <span class="ev-hero-when">${E(this._evWhen(ev))}</span>
                        <span class="ev-hero-title">${E(ev.name)}</span>
                        <span class="ev-hero-place"><i class="fas fa-location-dot" aria-hidden="true"></i> ${E(ev.place)}</span>
                        <span class="ev-hero-cta">Ver detalhes <i class="fas fa-arrow-right" aria-hidden="true"></i></span>
                    </span>
                </button>`;
        },

        // Card vertical (trilhos horizontais)
        _eventTile(ev) {
            return `
                <button type="button" class="ev-tile" onclick="extras.openEvent(${J(ev.id)})" aria-label="Ver evento ${E(ev.name)}">
                    <span class="ev-tile-top">
                        ${this._evMedia(ev, 'ev-tile-media')}
                        ${this._evDateBlock(ev, 'ev-tile-date')}
                    </span>
                    <span class="ev-tile-body">
                        <span class="ev-tile-when">${E(this._evWhen(ev))}</span>
                        <span class="ev-tile-title">${E(ev.name)}</span>
                        <span class="ev-tile-place"><i class="fas fa-location-dot" aria-hidden="true"></i> ${E(ev.place)}</span>
                    </span>
                </button>`;
        },

        // Linha (lista completa)
        _eventRow(ev, extra = '') {
            return `
                <div class="ev-row-wrap">
                    <button type="button" class="ev-row" onclick="extras.openEvent(${J(ev.id)})" aria-label="Ver evento ${E(ev.name)}">
                        <span class="ev-row-thumb">${this._evMedia(ev, 'ev-row-media')}</span>
                        <span class="ev-row-body">
                            <span class="ev-row-when">${E(this._evWhen(ev))}</span>
                            <span class="ev-row-title">${E(ev.name)}</span>
                            <span class="ev-row-place"><i class="fas fa-location-dot" aria-hidden="true"></i> ${E(ev.place)}</span>
                        </span>
                        <i class="fas fa-chevron-right ev-row-chev" aria-hidden="true"></i>
                    </button>
                    ${extra}
                </div>`;
        },

        // Card usado no painel admin
        _eventCard(ev, opts = {}) {
            const statusMap = { pending: ['Aguardando aprovação', 'info'], pending_payment: ['Aguardando pagamento', 'info'], approved: ['Publicado', 'ok'], rejected: ['Não aprovado', 'danger'], removed: ['Retirado', 'muted'] };
            const st = statusMap[ev.status] || ['', ''];
            let actions = '';
            if (ev.status === 'pending') {
                actions = `<button type="button" class="btn btn-primary btn-sm" onclick="extras.moderateEvent(${J(ev.id)}, 'approved')"><i class="fas fa-check"></i> Aprovar</button>
                    <button type="button" class="btn btn-danger btn-sm" onclick="extras.moderateEvent(${J(ev.id)}, 'rejected')"><i class="fas fa-xmark"></i> Recusar</button>`;
            } else if (ev.status === 'pending_payment') {
                actions = `<button type="button" class="btn btn-secondary btn-sm" onclick="extras.moderateEvent(${J(ev.id)}, 'approved')"><i class="fas fa-check"></i> Liberar grátis</button>
                    <button type="button" class="btn btn-danger btn-sm" onclick="extras.moderateEvent(${J(ev.id)}, 'removed')"><i class="fas fa-trash"></i> Remover</button>`;
            } else {
                actions = `${ev.status !== 'approved' ? `<button type="button" class="btn btn-secondary btn-sm" onclick="extras.moderateEvent(${J(ev.id)}, 'approved')"><i class="fas fa-check"></i> Publicar</button>` : ''}
                    <button type="button" class="btn btn-danger btn-sm" onclick="extras.moderateEvent(${J(ev.id)}, 'removed')"><i class="fas fa-trash"></i> Remover</button>`;
            }
            const adminActions = opts.admin ? `<div class="admin-actions">${actions}</div>` : '';
            const info = `
                ${opts.showStatus ? `<span class="event-status is-${st[1]}">${E(st[0])}</span>` : ''}
                ${opts.admin && ev.author_name ? `<span class="ev-row-meta">Enviado por ${E(ev.author_name)}</span>` : ''}
                ${opts.showStatus && ev.moderation_reason ? `<span class="event-reason">Motivo: ${E(ev.moderation_reason)}</span>` : ''}
                ${adminActions}`;
            this._remember([ev]);
            return this._eventRow(ev, `<div class="ev-row-extra">${info}</div>`);
        },

        async _fetchPublicEvents(limit = 30) {
            const today = new Date();
            const iso = new Date(today.getTime() - today.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
            const { data, error } = await supabaseClient
                .from('events')
                .select('id, name, image_url, description, event_date, event_time, place, extra_info, contact_whatsapp, status, author_id')
                .eq('status', 'approved')
                .gte('event_date', iso)
                .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`)
                .order('event_date', { ascending: true })
                .order('event_time', { ascending: true, nullsFirst: true })
                .limit(limit);
            if (error) throw error;
            this._remember(data);
            return data || [];
        },

        async loadHomeEvents() {
            const el = document.getElementById('home-events-list');
            if (!el) return;
            try {
                const events = await this._fetchPublicEvents(10);
                if (!events.length) {
                    el.innerHTML = `<div class="ev-empty-inline">
                        <span class="ev-empty-icon"><i class="far fa-calendar-plus" aria-hidden="true"></i></span>
                        <span class="ev-empty-text"><strong>Nenhum evento programado</strong><span>Tem algo acontecendo na cidade? Divulgue aqui.</span></span>
                        <button type="button" class="btn btn-secondary btn-sm" onclick="extras.openEventForm()">Divulgar</button>
                    </div>`;
                    return;
                }
                el.innerHTML = events.map(ev => this._eventTile(ev)).join('');
            } catch (_) {
                el.innerHTML = '<div class="home-events-empty">Eventos indisponíveis no momento.</div>';
            }
        },

        _evFilter: 'all',

        setEventsFilter(f) {
            this._evFilter = f;
            this._renderEventsScreen(this._eventsList || []);
        },

        _matchFilter(ev, f) {
            const dt = this._evDate(ev);
            if (!dt) return f === 'all';
            const today = new Date(); today.setHours(0, 0, 0, 0);
            const diff = Math.round((dt - today) / 864e5);
            if (f === 'today') return diff === 0;
            if (f === 'week') return diff >= 0 && diff < 7;
            if (f === 'weekend') {
                // próximo fim de semana (sex–dom) dentro de 7 dias
                const dow = dt.getDay();
                return diff >= 0 && diff < 7 && (dow === 5 || dow === 6 || dow === 0);
            }
            if (f === 'month') return dt.getMonth() === today.getMonth() && dt.getFullYear() === today.getFullYear();
            return true;
        },

        _renderEventsScreen(events) {
            const el = document.getElementById('events-list');
            if (!el) return;
            const f = this._evFilter || 'all';
            const filters = [['all', 'Todos'], ['today', 'Hoje'], ['weekend', 'Fim de semana'], ['week', 'Próximos 7 dias'], ['month', 'Este mês']];
            const chips = `<div class="ev-filters" role="group" aria-label="Filtrar eventos por data">${filters.map(([k, l]) =>
                `<button type="button" class="home-cat-chip${k === f ? ' home-cat-chip--active' : ''}" onclick="extras.setEventsFilter(${J(k)})"><span class="home-cat-chip-label">${l}</span></button>`).join('')}</div>`;

            if (!events.length) {
                el.innerHTML = `<div class="empty-state"><i class="far fa-calendar"></i><h3>Nenhum evento programado</h3><p>Seja o primeiro a divulgar um evento em Ivaí.</p>
                    <button type="button" class="btn btn-primary" style="margin-top:16px" onclick="extras.openEventForm()"><i class="fas fa-plus"></i> Divulgar evento</button></div>`;
                return;
            }
            const list = events.filter(ev => this._matchFilter(ev, f));
            if (!list.length) {
                el.innerHTML = chips + `<div class="empty-state"><i class="far fa-calendar-xmark"></i><h3>Nada neste período</h3><p>Veja todos os próximos eventos.</p>
                    <button type="button" class="btn btn-secondary" style="margin-top:16px" onclick="extras.setEventsFilter('all')">Ver todos</button></div>`;
                return;
            }
            const [hero, ...rest] = list;
            const week = rest.filter(ev => this._matchFilter(ev, 'week'));
            const later = f === 'all' ? rest.filter(ev => !this._matchFilter(ev, 'week')) : rest;
            el.innerHTML = `
                ${chips}
                <div class="ev-section">${this._eventHero(hero)}</div>
                ${f === 'all' && week.length ? `
                <div class="ev-section">
                    <div class="ev-section-head"><h2>Esta semana</h2><span>${week.length} ${week.length === 1 ? 'evento' : 'eventos'}</span></div>
                    <div class="ev-rail">${week.map(ev => this._eventTile(ev)).join('')}</div>
                </div>` : ''}
                ${later.length ? `
                <div class="ev-section">
                    <div class="ev-section-head"><h2>${f === 'all' ? 'Próximos eventos' : 'Também neste período'}</h2></div>
                    <div class="ev-list">${later.map(ev => this._eventRow(ev)).join('')}</div>
                </div>` : ''}`;
        },

        async loadEvents() {
            const el = document.getElementById('events-list');
            if (!el) return;
            if (!this._eventsList) {
                el.innerHTML = `<div class="ev-section"><div class="ds-skel" style="aspect-ratio:4/5;border-radius:20px"></div></div>
                    <div class="ev-section"><div class="ds-skel" style="height:96px;margin-bottom:10px"></div><div class="ds-skel" style="height:96px"></div></div>`;
            }
            try {
                this._eventsList = await this._fetchPublicEvents(60);
                this._renderEventsScreen(this._eventsList);
            } catch (_) {
                el.innerHTML = '<div class="empty-state"><i class="fas fa-triangle-exclamation"></i><h3>Não foi possível carregar</h3><p>Verifique sua conexão e tente de novo.</p></div>';
            }
            this.loadMyEvents();
        },

        async loadMyEvents() {
            const section = document.getElementById('my-events-section');
            const el = document.getElementById('my-events-list');
            if (!section || !el) return;
            if (!auth.isAuthenticated()) { section.classList.add('hidden'); return; }
            try {
                const { data, error } = await supabaseClient
                    .from('events')
                    .select('id, name, image_url, description, event_date, event_time, place, extra_info, contact_whatsapp, status, moderation_reason, author_id, kind, duration_days, plan_price, payment_status, expires_at')
                    .eq('author_id', auth.currentUser.id)
                    .order('created_at', { ascending: false })
                    .limit(20);
                if (error) throw error;
                const mine = (data || []).filter(ev => ev.status !== 'removed');
                if (!mine.length) { section.classList.add('hidden'); return; }
                this._remember(mine);
                section.classList.remove('hidden');
                const statusMap = { pending: ['Aguardando aprovação', 'info'], pending_payment: ['Aguardando pagamento', 'info'], approved: ['Publicado', 'ok'], rejected: ['Não aprovado', 'danger'] };
                el.innerHTML = mine.map(ev => {
                    let st = statusMap[ev.status] || ['', ''];
                    if (ev.status === 'approved' && ev.expires_at) {
                        st = new Date(ev.expires_at) > new Date()
                            ? ['Publicado até ' + new Date(ev.expires_at).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }), 'ok']
                            : ['Período encerrado', 'muted'];
                    }
                    const past = this._evDate(ev) && this._evDate(ev) < new Date(new Date().setHours(0, 0, 0, 0));
                    const canEdit = ev.status === 'approved' || ev.status === 'pending' || ev.status === 'pending_payment';
                    const canPay = ev.status === 'pending_payment' && !past;
                    return this._eventRow(ev, `
                        <div class="ev-row-extra">
                            <span class="event-status is-${past ? 'muted' : st[1]}">${past ? 'Encerrado' : E(st[0])}</span>
                            ${ev.moderation_reason ? `<span class="event-reason">Motivo: ${E(ev.moderation_reason)}</span>` : ''}
                            ${ev.status === 'pending' ? '<span class="event-reason">A administração vai conferir e aprovar seu evento.</span>' : ''}
                            <span class="ev-row-actions">
                                ${canPay ? `<button type="button" class="btn btn-primary btn-sm" onclick="extras.payEvent(${J(ev.id)})"><i class="fa-brands fa-pix"></i> Pagar${ev.plan_price != null ? ' ' + E(utils.formatCurrency(ev.plan_price)) : ''}</button>` : ''}
                                ${canEdit && !past ? `<button type="button" class="btn btn-secondary btn-sm" onclick="extras.editMyEvent(${J(ev.id)})"><i class="fas fa-pen"></i> Editar</button>` : ''}
                                <button type="button" class="btn btn-danger btn-sm" onclick="extras.removeMyEvent(${J(ev.id)})"><i class="fas fa-trash"></i> Retirar</button>
                            </span>
                        </div>`);
                }).join('');
            } catch (_) {
                section.classList.add('hidden');
            }
        },

        // ── Página do evento ──
        async openEvent(id) {
            let ev = this._eventsById && this._eventsById[id];
            if (!ev) {
                try {
                    const { data } = await supabaseClient.from('events')
                        .select('id, name, image_url, description, event_date, event_time, place, extra_info, contact_whatsapp, status, author_id')
                        .eq('id', id).maybeSingle();
                    ev = data;
                } catch (_) { ev = null; }
            }
            if (!ev) return ui.showToast('Evento não encontrado', 'error');
            this._currentEvent = ev;
            const el = document.getElementById('event-detail');
            if (!el) return;
            const dt = this._evDate(ev);
            const fullDate = dt ? dt.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }) : '';
            const fullDateCap = fullDate.charAt(0).toUpperCase() + fullDate.slice(1);
            const time = this._evTime(ev);
            const waNum = ev.contact_whatsapp ? utils.normalizeWhatsAppNumber(ev.contact_whatsapp) : '';
            const wa = waNum ? `https://wa.me/${waNum}?text=${encodeURIComponent('Olá! Vi o evento "' + (ev.name || '') + '" no Menu da Cidade e gostaria de mais informações.')}` : '';
            const maps = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent((ev.place || '') + ', Ivaí - PR')}`;
            const isOwner = auth.currentUser && ev.author_id === auth.currentUser.id;
            el.innerHTML = `
                <div class="evd-hero">
                    ${this._evMedia(ev, 'evd-media')}
                    <span class="evd-shade" aria-hidden="true"></span>
                    <button type="button" class="evd-round evd-back" onclick="extras.closeEvent()" aria-label="Voltar"><i class="fas fa-arrow-left"></i></button>
                    <button type="button" class="evd-round evd-share" onclick="extras.shareEvent()" aria-label="Compartilhar"><i class="fas fa-arrow-up-from-bracket"></i></button>
                </div>
                <div class="evd-sheet">
                    <div class="evd-head">
                        ${this._evDateBlock(ev, 'evd-date')}
                        <div class="evd-head-text">
                            <span class="evd-when">${E(this._evWhen(ev))}</span>
                            <h1 class="evd-title">${E(ev.name)}</h1>
                        </div>
                    </div>
                    <div class="evd-facts">
                        <div class="evd-fact"><span class="evd-fact-ico"><i class="far fa-calendar"></i></span><span><strong>${E(fullDateCap)}</strong>${time ? `<em>Às ${E(time)}</em>` : '<em>Horário não informado</em>'}</span></div>
                        <a class="evd-fact evd-fact--link" href="${maps}" target="_blank" rel="noopener noreferrer"><span class="evd-fact-ico"><i class="fas fa-location-dot"></i></span><span><strong>${E(ev.place)}</strong><em>Abrir no mapa</em></span><i class="fas fa-chevron-right evd-fact-chev"></i></a>
                    </div>
                    <section class="evd-block"><h2>Sobre o evento</h2><p>${E(ev.description)}</p></section>
                    ${ev.extra_info ? `<section class="evd-block"><h2>Informações adicionais</h2><p>${E(ev.extra_info)}</p></section>` : ''}
                    ${isOwner ? `<div class="evd-owner"><button type="button" class="btn btn-secondary btn-block" onclick="extras.editMyEvent(${J(ev.id)})"><i class="fas fa-pen"></i> Editar meu evento</button></div>` : ''}
                </div>
                <div class="evd-bar">
                    ${wa ? `<a class="btn btn-whatsapp evd-bar-main" href="${wa}" target="_blank" rel="noopener noreferrer"><i class="fab fa-whatsapp"></i> Falar com o organizador</a>`
                         : `<a class="btn btn-primary evd-bar-main" href="${maps}" target="_blank" rel="noopener noreferrer"><i class="fas fa-route"></i> Como chegar</a>`}
                    <button type="button" class="btn btn-secondary evd-bar-icon" onclick="extras.shareEvent()" aria-label="Compartilhar"><i class="fas fa-arrow-up-from-bracket"></i></button>
                </div>`;
            const cur = window.app && app.state && app.state.currentScreen;
            this._eventBackTo = (cur && cur !== 'event-detail' && cur !== 'event-form') ? cur : 'events';
            ui.navigateTo('event-detail');
            window.scrollTo(0, 0);
        },

        closeEvent() {
            this.goTo(this._eventBackTo || 'events');
        },

        async shareEvent() {
            const ev = this._currentEvent;
            if (!ev) return;
            const text = `${ev.name} — ${this._evWhen(ev)} · ${ev.place}`;
            const url = window.PROMOCITY_APP_URL || location.origin;
            try {
                if (navigator.share) { await navigator.share({ title: ev.name, text, url }); return; }
                await navigator.clipboard.writeText(`${text}\n${url}`);
                ui.showToast('Link copiado', 'success', 2000);
            } catch (_) { /* usuário cancelou */ }
        },

        // ── Formulário (criar / editar) ──
        openEventForm(ev = null) {
            if (!auth.isAuthenticated()) {
                ui.showToast('Entre na sua conta para divulgar um evento', 'warning');
                ui.navigateTo('login');
                return;
            }
            const form = document.getElementById('event-form');
            form?.reset();
            this._editingEvent = ev && ev.id ? ev : null;
            const set = (id, v) => { const f = document.getElementById(id); if (f) f.value = v ?? ''; };
            {
                // limites no calendário do aparelho (data local, não UTC)
                const dIn = document.getElementById('event-date');
                const loc = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
                if (dIn) { const now = new Date(); dIn.min = loc(now); dIn.max = loc(new Date(now.getTime() + 365 * 864e5)); }
            }
            const preview = document.getElementById('event-image-preview');
            const fileLabel = document.getElementById('event-image-name');
            if (this._editingEvent) {
                set('event-name', ev.name); set('event-description', ev.description); set('event-date', ev.event_date);
                set('event-time', this._evTime(ev)); set('event-place', ev.place); set('event-extra', ev.extra_info);
                set('event-whatsapp', ev.contact_whatsapp);
                if (preview) { if (ev.image_url) { preview.src = U(ev.image_url); preview.classList.remove('hidden'); } else preview.classList.add('hidden'); }
                if (fileLabel) fileLabel.textContent = ev.image_url ? 'Toque para trocar a imagem' : 'JPG, PNG ou WebP';
            } else {
                preview?.classList.add('hidden');
                if (fileLabel) fileLabel.textContent = 'JPG, PNG ou WebP · formato horizontal fica melhor';
                const wa = document.getElementById('event-whatsapp');
                if (wa && auth.currentUser?.profile?.phone) wa.value = auth.currentUser.profile.phone;
            }
            const title = document.getElementById('event-form-title');
            if (title) title.textContent = this._editingEvent ? 'Editar evento' : 'Divulgar evento';
            document.getElementById('event-publish-options')?.classList.toggle('hidden', !!this._editingEvent);
            if (!this._editingEvent) this._renderEventPublish();
            const btn = document.getElementById('event-submit');
            if (btn) btn.innerHTML = this._editingEvent ? '<i class="fas fa-check"></i> Salvar alterações' : '<i class="fas fa-paper-plane"></i> Publicar evento';
            ui.navigateTo('event-form');
        },

        async _loadEventPrices() {
            try {
                const { data, error } = await supabaseClient.from('app_config').select('key, value').in('key', ['event_prices', 'event_payment_enabled']);
                if (error) throw error;
                const m = {}; (data || []).forEach(r => { m[r.key] = r.value; });
                this._evPrices = m.event_prices || {};
                this._evPaid = m.event_payment_enabled === true;
            } catch (_) { this._evPrices = this._evPrices || {}; if (this._evPaid == null) this._evPaid = true; }
            return this._evPrices;
        },

        EVENT_PERIODS: [{ days: 7 }, { days: 15, featured: true }, { days: 30 }],

        async _renderEventPublish() {
            const box = document.getElementById('event-publish-options');
            if (!box) return;
            if (!box.dataset.bound) {
                box.dataset.bound = '1';
                box.addEventListener('change', () => this._updateEventPublish());
            }
            await this._loadEventPrices();
            const per = document.getElementById('event-periods');
            if (per) per.innerHTML = this.EVENT_PERIODS.map(p => {
                const v = this._evPrices[String(p.days)];
                return `<label class="ev-period">
                    <input type="radio" name="event-period" value="${p.days}" ${p.featured ? 'checked' : ''}>
                    <span class="ev-period-box">${p.featured ? '<em>Mais escolhido</em>' : ''}<strong>${p.days} dias</strong><span>${v != null ? E(utils.formatCurrency(v)) : '—'}</span></span>
                </label>`;
            }).join('');
            const admin = this.isAdmin();
            const kinds = box.querySelector('.ev-kind');
            let adm = box.querySelector('.ev-kind-opt--admin');
            if (admin && !adm && kinds) {
                kinds.insertAdjacentHTML('afterbegin', `<label class="ev-kind-opt ev-kind-opt--admin">
                    <input type="radio" name="event-kind" value="admin">
                    <span class="ev-kind-box"><i class="fas fa-user-shield" aria-hidden="true"></i>
                        <span><strong>Publicar direto (administrador)</strong><small>Entra no ar na hora, sem cobrança. Escolha as outras opções só para testar.</small></span></span>
                </label>`);
                adm = box.querySelector('.ev-kind-opt--admin');
            }
            if (adm) { adm.classList.toggle('hidden', !admin); if (admin) adm.querySelector('input').checked = true; }
            box.classList.toggle('hidden', !this._evPaid);
            this._updateEventPublish();
        },

        _eventKind() { return document.querySelector('input[name="event-kind"]:checked')?.value || 'paid'; },
        _eventDays() { return Number(document.querySelector('input[name="event-period"]:checked')?.value || 0); },

        _updateEventPublish() {
            const btn = document.getElementById('event-submit');
            const per = document.getElementById('event-periods');
            const note = document.getElementById('event-pub-note');
            if (this._editingEvent) return;
            const kind = this._eventKind();
            const free = kind === 'admin' || !this._evPaid;
            if (per) per.classList.toggle('hidden', free || kind !== 'paid');
            let label = '<i class="fas fa-paper-plane"></i> Publicar evento';
            let txt = '';
            if (!free && kind === 'community') {
                label = '<i class="fas fa-paper-plane"></i> Enviar para aprovação';
                txt = 'Seu evento fica em espera até a administração conferir que é de igreja ou comunidade. Você recebe uma notificação quando for aprovado.';
            } else if (!free) {
                const days = this._eventDays();
                const v = this._evPrices[String(days)];
                label = `<i class="fa-brands fa-pix"></i> Continuar para o Pix${v != null ? ' · ' + E(utils.formatCurrency(v)) : ''}`;
                txt = `Seu evento fica no ar por ${days} dias (ou até a data do evento, o que vier primeiro) e entra no ar assim que o Pix for confirmado.`;
            }
            if (btn) btn.innerHTML = label;
            if (note) note.textContent = txt;
        },

        payEvent(id) {
            const ev = this._eventsById && this._eventsById[id];
            if (!(window.pagamento && typeof pagamento.pagarEvento === 'function')) return;
            pagamento.pagarEvento(id, { title: ev ? ev.name : '', days: ev ? ev.duration_days : null });
        },

        editMyEvent(id) {
            const ev = this._eventsById && this._eventsById[id];
            if (!ev) return ui.showToast('Evento não encontrado', 'error');
            this.openEventForm(ev);
        },

        _previewEventImage(e) {
            const file = e.target.files && e.target.files[0];
            const img = document.getElementById('event-image-preview');
            const name = document.getElementById('event-image-name');
            if (name) name.textContent = file ? file.name : 'JPG, PNG ou WebP';
            if (!img) return;
            if (!file) { if (!this._editingEvent?.image_url) img.classList.add('hidden'); return; }
            img.src = URL.createObjectURL(file);
            img.classList.remove('hidden');
        },

        async submitEvent(e) {
            e.preventDefault();
            if (this._eventSubmitting) return;
            const val = (id) => (document.getElementById(id)?.value || '').trim();
            const name = val('event-name');
            const description = val('event-description');
            const date = val('event-date');
            const time = val('event-time');
            const place = val('event-place');
            const extra = val('event-extra');
            const waRaw = val('event-whatsapp');

            if (name.length < 3) return ui.showToast('Informe o nome do evento', 'warning');
            if (description.length < 10) return ui.showToast('Descreva o evento (mín. 10 caracteres)', 'warning');
            if (!date) return ui.showToast('Informe a data do evento', 'warning');
            if (place.length < 3) return ui.showToast('Informe o local do evento', 'warning');
            const kind = this._eventKind();
            const charge = !this._editingEvent && this._evPaid !== false && kind !== 'admin';
            const days = this._eventDays();
            if (charge && kind === 'paid' && !(this._evPrices && this._evPrices[String(days)] != null)) {
                return ui.showToast('Escolha por quanto tempo divulgar', 'warning');
            }
            let whatsapp = null;
            if (waRaw) {
                whatsapp = utils.normalizeWhatsAppNumber(waRaw);
                if (!whatsapp) return ui.showToast('WhatsApp inválido. Use DDD + número.', 'warning');
            }

            const btn = document.getElementById('event-submit');
            const editing = this._editingEvent;
            this._eventSubmitting = true;
            if (btn) { btn.disabled = true; btn.classList.add('is-loading'); }
            try {
                let imageUrl = editing ? (editing.image_url || null) : null;
                const file = document.getElementById('event-image')?.files?.[0];
                if (file) {
                    let toUpload = file;
                    try { toUpload = await utils.compressImage(file, 1600, 0.82); } catch (_) { toUpload = file; }
                    imageUrl = await db.uploadImage(toUpload, 'promotions', auth.currentUser.id);
                }
                const payload = {
                    name, description,
                    event_date: date,
                    event_time: time || null,
                    place,
                    extra_info: extra || null,
                    contact_whatsapp: whatsapp,
                    image_url: imageUrl
                };
                if (editing) {
                    const { error } = await supabaseClient.from('events').update(payload).eq('id', editing.id);
                    if (error) throw error;
                    ui.showToast('Evento atualizado', 'success', 3000);
                } else {
                    const row = { author_id: auth.currentUser.id, ...payload, kind: charge ? kind : 'paid', duration_days: charge && kind === 'paid' ? days : null };
                    const { data: created, error } = await supabaseClient.from('events').insert([row]).select('id, name, status, duration_days, plan_price').single();
                    if (error) throw error;
                    if (created && created.status === 'pending_payment' && window.pagamento && typeof pagamento.pagarEvento === 'function') {
                        this._editingEvent = null; this._eventsList = null;
                        this.goTo('events');
                        pagamento.pagarEvento(created.id, { title: created.name, days: created.duration_days });
                        return;
                    }
                    if (created && created.status === 'pending') ui.showToast('Evento enviado! A administração vai conferir e aprovar.', 'success', 5000);
                    else if (created && created.status === 'pending_payment') ui.showToast('Evento salvo. Pague pelo Pix em "Meus eventos".', 'info', 5000);
                    else ui.showToast('Evento publicado! Já aparece no app.', 'success', 4000);
                }
                this._editingEvent = null;
                this._eventsList = null;
                this.goTo('events');
                this.loadHomeEvents();
            } catch (err) {
                ui.showToast('Não foi possível salvar: ' + (err?.message || err), 'error', 5000);
            } finally {
                this._eventSubmitting = false;
                if (btn) { btn.disabled = false; btn.classList.remove('is-loading'); }
            }
        },

        async removeMyEvent(id) {
            if (!confirm('Retirar este evento do app?')) return;
            try {
                const { error } = await supabaseClient.from('events').update({ status: 'removed' }).eq('id', id);
                if (error) throw error;
                ui.showToast('Evento retirado', 'success');
                this._eventsList = null;
                this.loadEvents();
                this.loadHomeEvents();
            } catch (err) {
                ui.showToast('Erro: ' + (err?.message || err), 'error');
            }
        },

        // ───────────────────────── Admin ─────────────────────────

        isAdmin() {
            return !!(auth.currentUser && auth.currentUser.profile && auth.currentUser.profile.is_admin);
        },

        openAdmin() {
            if (!this.isAdmin()) return;
            this.goTo('admin');
        },

        async loadAdmin() {
            const el = document.getElementById('admin-content');
            if (!el) return;
            el.innerHTML = '<div class="stores-loading">Carregando...</div>';
            try {
                let { data, error } = await supabaseClient.rpc('admin_overview');
                if (error) throw error;
                data = data || {};
                const pend = data.pending_events || [];
                const awaiting = data.awaiting_payment_events || [];
                await this._loadEventPrices();
                const appr = data.approved_events || [];
                const motos = data.motoboys || [];
                const motoLabels = { cadastro_incompleto: 'Cadastro incompleto', aguardando_aprovacao: 'Aguardando aprovação', aprovado: 'Aprovado', suspenso: 'Suspenso' };
                el.innerHTML = `
                    <div class="admin-kpis">
                        <div class="admin-kpi"><strong>${motos.filter(m => m.status === 'aguardando_aprovacao').length}</strong><span>Motoboys aguardando</span></div>
                        <div class="admin-kpi"><strong>${appr.length}</strong><span>Eventos no ar</span></div>
                        <div class="admin-kpi"><strong>${Number(data.available_motoboys) || 0}</strong><span>Motoboys disponíveis</span></div>
                    </div>
                    <h3 class="events-subtitle">⛪ Igreja/comunidade aguardando aprovação</h3>
                    ${pend.length ? pend.map(ev => this._eventCard(ev, { admin: true, showStatus: true })).join('') : '<p class="admin-empty">Nenhum evento para aprovar.</p>'}
                    ${awaiting.length ? `<h3 class="events-subtitle">Eventos aguardando Pix</h3>
                    <p class="admin-empty" style="padding:0 0 8px;text-align:left">Se for de igreja e escolheram a opção errada, toque em "Liberar grátis".</p>
                    ${awaiting.map(ev => this._eventCard(ev, { admin: true, showStatus: true })).join('')}` : ''}
                    <h3 class="events-subtitle">Preços dos eventos (Pix)</h3>
                    <div class="ev-admin-prices">${this.EVENT_PERIODS.map(p => `<label><span>${p.days} dias</span>
                        <input type="number" min="1" max="9999" step="0.01" inputmode="decimal" data-ev-price="${p.days}" value="${E(this._evPrices[String(p.days)] ?? '')}"></label>`).join('')}</div>
                    <button type="button" class="btn btn-primary btn-sm" onclick="extras.saveEventPrices(this)">Salvar preços</button>
                    <h3 class="events-subtitle">Eventos publicados</h3>
                    <p class="admin-empty" style="padding:0 0 8px;text-align:left">Remova aqui o que for inadequado.</p>
                    ${appr.length ? appr.map(ev => this._eventCard(ev, { admin: true, compact: true })).join('') : '<p class="admin-empty">Nenhum evento publicado.</p>'}
                    <h3 class="events-subtitle">Motoboys</h3>
                    ${motos.length ? motos.map(m => `
                        <div class="admin-moto">
                            <div>
                                <strong>${E(m.name || 'Sem nome')}</strong>
                                <small>${E(m.vehicle || '-')} · ${E(m.phone || 'sem telefone')}</small>
                                <span class="event-status is-${m.status === 'aprovado' ? 'ok' : m.status === 'suspenso' ? 'danger' : 'info'}">${E(motoLabels[m.status] || 'Sem status')}${m.status === 'aprovado' && m.available ? ' · disponível' : ''}</span>
                            </div>
                            <div class="admin-actions">
                                ${m.status !== 'aprovado' ? `<button type="button" class="btn btn-primary btn-sm" onclick="extras.setMotoboyStatus(${J(m.id)}, 'aprovado')">Aprovar</button>` : ''}
                                ${m.status !== 'suspenso' ? `<button type="button" class="btn btn-danger btn-sm" onclick="extras.setMotoboyStatus(${J(m.id)}, 'suspenso')">Suspender</button>` : ''}
                            </div>
                        </div>`).join('') : '<p class="admin-empty">Nenhum motoboy cadastrado.</p>'}
                `;
                if (window.classifieds) classifieds.renderAdmin(el);
                if (window.pagamento) pagamento.renderAdmin(el);
                this._renderDeletionRequests(el);
            } catch (err) {
                el.innerHTML = `<div class="empty-state"><i class="fas fa-lock"></i><p>${E(err?.message || 'Acesso negado')}</p></div>`;
            }
        },

        // ───────── Pedidos de exclusão de conta (LGPD) ─────────
        async _renderDeletionRequests(el) {
            const box = document.createElement('section');
            box.className = 'admin-del';
            box.innerHTML = '<h3 class="events-subtitle">🗑️ Pedidos de exclusão de conta</h3><p class="admin-empty">Carregando...</p>';
            el.appendChild(box);
            try {
                const { data, error } = await supabaseClient.rpc('admin_list_deletion_requests');
                if (error) throw error;
                const list = data || [];
                const pend = list.filter(r => r.status === 'pending');
                const fmt = (d) => d ? new Date(d).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '';
                const prazo = (d) => { const f = new Date(new Date(d).getTime() + 30 * 864e5); return f.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }); };
                box.innerHTML = `<h3 class="events-subtitle">🗑️ Pedidos de exclusão de conta</h3>
                    <p class="admin-empty" style="padding:0 0 8px;text-align:left">A lei (LGPD) pede que a conta seja apagada em até 30 dias. Apagar remove perfil, fotos, promoções, comentários e o login. Os registros de pagamento ficam guardados sem o nome da pessoa.</p>
                    ${pend.length ? pend.map(r => `
                        <div class="admin-moto">
                            <div>
                                <strong>${E(r.name || 'Sem nome')}</strong>
                                <small>${E(r.email || '')}</small>
                                <span class="event-status is-info">Pedido em ${E(fmt(r.requested_at))} · apagar até ${E(prazo(r.requested_at))}</span>
                            </div>
                            <div class="admin-actions">
                                <button type="button" class="btn btn-danger btn-sm" onclick="extras.deleteAccount(${J(r.user_id)}, ${J(r.name || r.email || 'este usuário')}, this)">Apagar conta</button>
                            </div>
                        </div>`).join('') : '<p class="admin-empty">Nenhum pedido pendente.</p>'}
                    ${list.length > pend.length ? `<p class="admin-empty" style="padding:4px 0 0;text-align:left">${list.length - pend.length} conta(s) já apagada(s).</p>` : ''}`;
            } catch (err) {
                box.innerHTML = '<h3 class="events-subtitle">🗑️ Pedidos de exclusão de conta</h3><p class="admin-empty">Não foi possível carregar.</p>';
            }
        },

        async deleteAccount(userId, label, btn) {
            const typed = prompt(`Isto apaga DE VEZ a conta de "${label}" (perfil, fotos, promoções, comentários e login). Não dá para desfazer.\n\nPara confirmar, digite APAGAR:`);
            if (typed === null) return;
            if (String(typed).trim().toUpperCase() !== 'APAGAR') { ui.showToast('Não apagado: digite APAGAR para confirmar', 'warning'); return; }
            if (btn) { btn.disabled = true; btn.textContent = 'Apagando...'; }
            try {
                const { data, error } = await supabaseClient.functions.invoke('delete-account', { body: { user_id: userId } });
                if (error) {
                    let msg = error.message;
                    try { const j = await error.context.json(); if (j?.error) msg = j.error; } catch (_) {}
                    throw new Error(msg);
                }
                ui.showToast('Conta apagada' + (data?.files_removed ? ` (${data.files_removed} fotos removidas)` : ''), 'success');
                this.loadAdmin();
            } catch (err) {
                ui.showToast('Erro: ' + (err?.message || err), 'error', 5000);
                if (btn) { btn.disabled = false; btn.textContent = 'Apagar conta'; }
            }
        },

        async saveEventPrices(btn) {
            const out = {};
            for (const inp of document.querySelectorAll('[data-ev-price]')) {
                const v = Number(String(inp.value).replace(',', '.'));
                if (!(v >= 1 && v <= 9999)) { ui.showToast(`Preço inválido para ${inp.dataset.evPrice} dias`, 'warning'); return; }
                out[inp.dataset.evPrice] = Math.round(v * 100) / 100;
            }
            if (btn) btn.disabled = true;
            try {
                const { data, error } = await supabaseClient.rpc('admin_set_event_prices', { p_prices: out });
                if (error) throw error;
                this._evPrices = data || out;
                ui.showToast('Preços dos eventos salvos', 'success');
            } catch (e) { ui.showToast('Erro: ' + (e?.message || e), 'error'); }
            finally { if (btn) btn.disabled = false; }
        },

        async moderateEvent(id, status) {
            let reason = null;
            if (status === 'rejected' || status === 'removed') {
                reason = prompt(status === 'rejected' ? 'Motivo (opcional, o organizador verá):' : 'Motivo da remoção (opcional):');
                if (reason === null) return;
            } else if (status === 'approved' && !confirm('Publicar este evento agora, sem cobrança?')) return;
            try {
                const { error } = await supabaseClient.rpc('admin_moderate_event', { p_event: id, p_status: status, p_reason: reason || null });
                if (error) throw error;
                ui.showToast('Evento atualizado', 'success');
                this.loadAdmin();
                this.loadHomeEvents();
            } catch (err) {
                ui.showToast('Erro: ' + (err?.message || err), 'error');
            }
        },

        async setMotoboyStatus(userId, status) {
            let reason = null;
            if (status === 'suspenso') {
                reason = prompt('Motivo da suspensão (opcional):');
                if (reason === null) return;
            }
            try {
                const { error } = await supabaseClient.rpc('admin_set_motoboy_status', { p_user: userId, p_status: status, p_reason: reason || null });
                if (error) throw error;
                ui.showToast('Motoboy atualizado', 'success');
                this.loadAdmin();
                this.refreshDeliveryAvailability(true);
            } catch (err) {
                ui.showToast('Erro: ' + (err?.message || err), 'error');
            }
        },

        // ───────────────────────── Motoboys (contato direto) ─────────────────────────

        async _fetchMotoboys() {
            const { data, error } = await supabaseClient.rpc('list_motoboys');
            if (error) throw error;
            return Array.isArray(data) ? data : [];
        },

        async loadHomeMotoboys() {
            const el = document.getElementById('home-motoboys-count');
            if (!el) return;
            if (!auth.currentUser) { el.textContent = 'Entre na sua conta para ver os contatos'; return; }
            try {
                const list = await this._fetchMotoboys();
                const on = list.filter(m => m.available_now).length;
                el.textContent = on > 0
                    ? `${on} ${on === 1 ? 'disponível' : 'disponíveis'} agora`
                    : (list.length ? `${list.length} cadastrado${list.length === 1 ? '' : 's'} · combine pelo WhatsApp` : 'Em breve motoboys cadastrados');
            } catch (_) {
                el.textContent = 'Combine sua entrega pelo WhatsApp';
            }
        },

        _motoboyMessage(mode) {
            const p = auth.currentUser?.profile || {};
            if (mode === 'store') {
                const loja = String(p.business_name || p.name || 'minha loja').trim();
                const end = String(p.business_address || '').trim();
                return `Olá! Sou da ${loja} (Menu da Cidade). Tenho uma entrega: retirar em ${end || '(endereço da loja)'} e levar para ______. Quanto você cobra?`;
            }
            return 'Olá! Vi seu contato no Menu da Cidade. Preciso de uma entrega/corrida. Quanto você cobra?';
        },

        async openMotoboys(mode = 'general') {
            if (!auth.currentUser) {
                ui.showToast('Entre na sua conta para ver os motoboys', 'warning');
                ui.navigateTo('login');
                return;
            }
            const isStore = mode === 'store';
            this.closeMotoboys();
            const wrap = document.createElement('div');
            wrap.className = 'pm-overlay';
            wrap.id = 'motoboys-modal';
            wrap.setAttribute('role', 'dialog');
            wrap.setAttribute('aria-modal', 'true');
            wrap.setAttribute('aria-label', isStore ? 'Chamar motoboy' : 'Motoboys de Ivaí');
            wrap.innerHTML = `
                <div class="pm-sheet mb-sheet">
                    <button type="button" class="pm-close" onclick="extras.closeMotoboys()" aria-label="Fechar"><i class="fas fa-xmark"></i></button>
                    <div class="mb-head">
                        <span class="mb-head-icon" aria-hidden="true">🛵</span>
                        <h3>${isStore ? 'Chamar motoboy' : 'Motoboys de Ivaí'}</h3>
                        <p>${isStore
                            ? 'Escolha um motoboy e chame no WhatsApp. A mensagem já vai com o endereço da sua loja — é só completar o destino.'
                            : 'Chame direto no WhatsApp e combine o valor com o motoboy.'}</p>
                    </div>
                    <div class="mb-list" id="motoboys-list"><div class="mb-empty">Carregando motoboys...</div></div>
                    <p class="mb-note"><i class="fas fa-circle-info"></i> Os motoboys são autônomos e aprovados pelo Menu da Cidade. Valor, forma de pagamento e horário são combinados direto com eles.</p>
                </div>`;
            wrap.addEventListener('click', (e) => { if (e.target === wrap) this.closeMotoboys(); });
            document.body.appendChild(wrap);
            document.body.classList.add('pm-open');
            requestAnimationFrame(() => wrap.classList.add('is-open'));

            const box = wrap.querySelector('#motoboys-list');
            let list = [];
            try {
                list = await this._fetchMotoboys();
            } catch (err) {
                box.innerHTML = `<div class="mb-empty">Não foi possível carregar os motoboys agora. Tente novamente.</div>`;
                return;
            }
            const meId = auth.currentUser?.id;
            const others = list.filter(m => m.id !== meId);
            if (!others.length) {
                box.innerHTML = `<div class="mb-empty">Ainda não há motoboys aprovados.<br>Conhece algum? Peça para ele se cadastrar em <b>Perfil → Quero ser motoboy</b>.</div>`;
                return;
            }
            const msg = this._motoboyMessage(mode);
            box.innerHTML = others.map(m => {
                const num = utils.normalizeWhatsAppNumber(m.phone || '');
                const href = num ? `https://wa.me/${num}?text=${encodeURIComponent(msg)}` : '';
                const initial = String(m.name || 'M').trim().charAt(0).toUpperCase() || 'M';
                const avatar = m.avatar_url
                    ? `<img src="${U(m.avatar_url)}" alt="" loading="lazy">`
                    : `<span>${E(initial)}</span>`;
                return `
                    <div class="mb-card${m.available_now ? ' is-on' : ''}">
                        <div class="mb-avatar">${avatar}</div>
                        <div class="mb-info">
                            <strong>${E(m.name)}</strong>
                            <span class="mb-meta">${E(MOTOBOY_VEHICLES[m.vehicle] || '🏍️ Moto')} · ${m.available_now
                                ? '<b class="mb-on">🟢 Disponível agora</b>'
                                : '<span class="mb-off">Pode não estar trabalhando agora</span>'}</span>
                            ${m.bio ? `<span class="mb-bio">“${E(m.bio)}”</span>` : ''}
                        </div>
                        ${href
                            ? `<a class="mb-wa" href="${U(href)}" target="_blank" rel="noopener noreferrer" aria-label="Chamar ${E(m.name)} no WhatsApp"><i class="fab fa-whatsapp"></i><span>Chamar</span></a>`
                            : ''}
                    </div>`;
            }).join('');
        },

        closeMotoboys() {
            const el = document.getElementById('motoboys-modal');
            if (!el) return;
            el.remove();
            if (!document.querySelector('.pm-overlay')) document.body.classList.remove('pm-open');
        },

        async editMotoboyBio() {
            const cur = auth.currentUser?.profile?.motoboy_bio || '';
            const val = prompt('Seu recado para lojas e clientes (até 140 letras).\nEx.: Atendo cidade e interior · Pix ou dinheiro', cur);
            if (val === null) return;
            const bio = val.trim().slice(0, 140);
            try {
                await db.updateUserProfile(auth.currentUser.id, { motoboy_bio: bio || null });
                await auth.loadUser();
                ui.showToast(bio ? 'Recado salvo!' : 'Recado removido', 'success');
            } catch (err) {
                ui.showToast('Não foi possível salvar: ' + (err?.message || err), 'error');
            }
        },

        // ───────────────────────── Stories (sacolinhas) ─────────────────────────

        _seenStories() {
            try { return new Set(JSON.parse(localStorage.getItem(SEEN_STORIES_KEY) || '[]')); } catch (_) { return new Set(); }
        },

        isStoryGroupNew(storyIds) {
            const seen = this._seenStories();
            return (storyIds || []).some(id => !seen.has(String(id)));
        },

        markStoriesSeen(storyIds) {
            try {
                const seen = this._seenStories();
                (storyIds || []).forEach(id => seen.add(String(id)));
                const arr = Array.from(seen).slice(-300);
                localStorage.setItem(SEEN_STORIES_KEY, JSON.stringify(arr));
            } catch (_) { /* armazenamento indisponível: ignora */ }
        }
    };

    window.extras = extras;
    window.PAI_DELIVERY_FALLBACK_MSG = DELIVERY_FALLBACK_MSG;
})();
