/**
 * EXTRAS.JS — PromoAppIvaí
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

    const DELIVERY_FALLBACK_MSG = 'Entrega pelo PromoAppIvaí ainda não disponível no momento. Você pode conversar diretamente com a loja para combinar a retirada ou verificar outras opções de entrega.';
    const SEEN_STORIES_KEY = 'pai_seen_stories_v1';

    const MOTOBOY_STATES = {
        cadastro_incompleto: { label: 'Cadastro incompleto', cls: 'warn', help: 'Complete seu telefone (WhatsApp) e o veículo no perfil para enviar o cadastro.' },
        aguardando_aprovacao: { label: 'Aguardando aprovação', cls: 'info', help: 'Seu cadastro foi enviado. Você poderá ficar disponível assim que for aprovado.' },
        disponivel: { label: 'Disponível', cls: 'ok', help: 'Você está recebendo pedidos de entrega.' },
        indisponivel: { label: 'Indisponível', cls: 'muted', help: 'Ative "Disponível para entregas" para receber pedidos.' },
        ocupado: { label: 'Ocupado', cls: 'busy', help: 'Você tem uma entrega em andamento.' },
        suspensa: { label: 'Conta suspensa', cls: 'danger', help: 'Seu cadastro de motoboy está suspenso. Fale com o suporte.' }
    };

    const extras = {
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
            document.body.classList.toggle('delivery-on', this.deliveryAvailable);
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
                        ? `Olá! Vi "${promoTitle}" no PromoAppIvaí. Podemos combinar a retirada ou a entrega?`
                        : 'Olá! Vi sua loja no PromoAppIvaí. Podemos combinar a retirada ou a entrega?';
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
                    toggle.disabled = !canToggle;
                    toggle.closest('label')?.classList.toggle('is-disabled', !canToggle);
                    if (!canToggle) toggle.checked = false;
                }
            } catch (_) {
                slot.innerHTML = '';
            }
        },

        // ───────────────────────── Promoções / carrossel ─────────────────────────

        renderPromosScreen() {
            const el = document.getElementById('promos-list');
            if (!el) return;
            const promos = (window.app && app.state && app.state.promotions) || [];
            ui.renderFeed(promos, el);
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
                    .select('id, name, business_name, avatar_url, business_category, business_hours, business_address, plano, data_expiracao_pro')
                    .eq('user_type', 'merchant')
                    .order('business_name', { ascending: true })
                    .limit(200);
                if (error) throw error;
                this._storesCache = data || [];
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
            const t = String(term || '').trim().toLowerCase();
            const cats = { food: 'Alimentação', clothing: 'Vestuário', services: 'Serviços', health: 'Saúde', tech: 'Tecnologia', other: 'Outros' };
            const items = (list || []).filter(m => {
                if (!t) return true;
                return String(m.business_name || m.name || '').toLowerCase().includes(t);
            });
            if (!items.length) {
                el.innerHTML = '<div class="empty-state"><i class="fas fa-store"></i><p>Nenhuma loja encontrada</p></div>';
                return;
            }
            const ph = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='80' height='80'%3E%3Crect width='80' height='80' rx='40' fill='%23dbe6ff'/%3E%3C/svg%3E";
            el.innerHTML = items.map(m => {
                const name = m.business_name || m.name || 'Loja';
                const hours = ui._parseBusinessHours ? ui._parseBusinessHours(m.business_hours) : null;
                const status = hours && hours.open !== null
                    ? `<span class="store-open-badge ${hours.open ? 'is-open' : 'is-closed'}">${hours.open ? 'Aberto' : 'Fechado'}</span>`
                    : '';
                const isPro = window.pagamento && pagamento.isPerfilPro && pagamento.isPerfilPro(m);
                return `
                    <button type="button" class="store-card" onclick="app.loadProfileByAuthor(${J(m.id)})">
                        <img class="store-card-logo" src="${U(m.avatar_url) || ph}" alt="" loading="lazy" onerror="this.src='${ph}'">
                        <span class="store-card-name">${E(name)}${isPro ? ' <i class="fas fa-circle-check store-card-verified" title="Plano Pro"></i>' : ''}</span>
                        <span class="store-card-cat">${E(cats[m.business_category] || m.business_category || 'Comércio local')}</span>
                        ${status}
                    </button>`;
            }).join('');
        },

        // ───────────────────────── Eventos ─────────────────────────

        _formatEventDate(ev) {
            try {
                const [y, mo, d] = String(ev.event_date).split('-').map(Number);
                const dt = new Date(y, mo - 1, d);
                const label = dt.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' });
                const time = ev.event_time ? ' · ' + String(ev.event_time).slice(0, 5) : '';
                return label + time;
            } catch (_) {
                return String(ev.event_date || '');
            }
        },

        _eventCard(ev, opts = {}) {
            const ph = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='400' height='240'%3E%3Crect width='400' height='240' fill='%23dbe6ff'/%3E%3C/svg%3E";
            const img = U(ev.image_url);
            const wa = ev.contact_whatsapp ? `https://wa.me/${E(ev.contact_whatsapp)}?text=${encodeURIComponent('Olá! Vi o evento "' + (ev.name || '') + '" no PromoAppIvaí.')}` : '';
            const statusMap = { pending: ['Aguardando aprovação', 'info'], approved: ['Publicado', 'ok'], rejected: ['Removido pela administração', 'danger'], removed: ['Removido', 'muted'] };
            const st = statusMap[ev.status] || ['', ''];
            const statusPill = opts.showStatus ? `<span class="event-status is-${st[1]}">${E(st[0])}</span>` : '';
            const reason = opts.showStatus && ev.moderation_reason ? `<p class="event-reason">Motivo: ${E(ev.moderation_reason)}</p>` : '';
            const ownerActions = opts.owner && ev.status !== 'removed'
                ? `<button type="button" class="btn btn-secondary btn-sm" onclick="extras.removeMyEvent(${J(ev.id)})"><i class="fas fa-trash"></i> Retirar</button>`
                : '';
            const adminActions = opts.admin ? `
                <div class="admin-actions">
                    ${ev.status !== 'approved' ? `<button type="button" class="btn btn-primary btn-sm" onclick="extras.moderateEvent(${J(ev.id)}, 'approved')"><i class="fas fa-check"></i> Aprovar</button>` : ''}
                    ${ev.status === 'pending' ? `<button type="button" class="btn btn-secondary btn-sm" onclick="extras.moderateEvent(${J(ev.id)}, 'rejected')"><i class="fas fa-xmark"></i> Rejeitar</button>` : ''}
                    <button type="button" class="btn btn-danger btn-sm" onclick="extras.moderateEvent(${J(ev.id)}, 'removed')"><i class="fas fa-trash"></i> Remover</button>
                </div>` : '';
            return `
                <article class="event-card${opts.compact ? ' event-card--compact' : ''}">
                    <div class="event-card-img" style="background-image:url('${img || ph}')">
                        <span class="event-date-chip"><i class="far fa-calendar"></i> ${E(this._formatEventDate(ev))}</span>
                    </div>
                    <div class="event-card-body">
                        ${statusPill}
                        <h3 class="event-card-title">${E(ev.name)}</h3>
                        <p class="event-card-place"><i class="fas fa-location-dot"></i> ${E(ev.place)}</p>
                        ${opts.compact ? '' : `<p class="event-card-desc">${E(ev.description)}</p>`}
                        ${!opts.compact && ev.extra_info ? `<p class="event-card-extra">${E(ev.extra_info)}</p>` : ''}
                        ${opts.admin && ev.author_name ? `<p class="event-card-extra">Enviado por: ${E(ev.author_name)}</p>` : ''}
                        ${reason}
                        <div class="event-card-actions">
                            ${wa && !opts.compact ? `<a class="btn btn-whatsapp btn-sm" href="${wa}" target="_blank" rel="noopener noreferrer"><i class="fab fa-whatsapp"></i> Contato</a>` : ''}
                            ${ownerActions}
                        </div>
                        ${adminActions}
                    </div>
                </article>`;
        },

        async _fetchPublicEvents(limit = 30) {
            const today = new Date();
            const iso = new Date(today.getTime() - today.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
            const { data, error } = await supabaseClient
                .from('events')
                .select('id, name, image_url, description, event_date, event_time, place, extra_info, contact_whatsapp, status')
                .eq('status', 'approved')
                .gte('event_date', iso)
                .order('event_date', { ascending: true })
                .order('event_time', { ascending: true, nullsFirst: true })
                .limit(limit);
            if (error) throw error;
            return data || [];
        },

        async loadHomeEvents() {
            const el = document.getElementById('home-events-list');
            if (!el) return;
            try {
                const events = await this._fetchPublicEvents(10);
                if (!events.length) {
                    el.innerHTML = `<div class="home-events-empty">
                        <p>Nenhum evento divulgado ainda.</p>
                        <button type="button" class="btn btn-secondary btn-sm" onclick="extras.openEventForm()"><i class="fas fa-plus"></i> Divulgar evento</button>
                    </div>`;
                    return;
                }
                el.innerHTML = events.map(ev => `<div class="home-event-item" onclick="extras.goTo('events')">${this._eventCard(ev, { compact: true })}</div>`).join('');
            } catch (_) {
                el.innerHTML = '<div class="home-events-empty"><p>Eventos indisponíveis no momento.</p></div>';
            }
        },

        async loadEvents() {
            const el = document.getElementById('events-list');
            if (!el) return;
            el.innerHTML = '<div class="stores-loading">Carregando eventos...</div>';
            try {
                const events = await this._fetchPublicEvents(60);
                el.innerHTML = events.length
                    ? events.map(ev => this._eventCard(ev)).join('')
                    : '<div class="empty-state"><i class="fas fa-calendar"></i><p>Nenhum evento programado. Que tal divulgar o seu?</p></div>';
            } catch (_) {
                el.innerHTML = '<div class="empty-state"><i class="fas fa-triangle-exclamation"></i><p>Não foi possível carregar os eventos.</p></div>';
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
                    .select('id, name, image_url, description, event_date, event_time, place, extra_info, contact_whatsapp, status, moderation_reason')
                    .eq('author_id', auth.currentUser.id)
                    .order('created_at', { ascending: false })
                    .limit(20);
                if (error) throw error;
                if (!data || !data.length) { section.classList.add('hidden'); return; }
                section.classList.remove('hidden');
                el.innerHTML = data.map(ev => this._eventCard(ev, { showStatus: true, owner: true, compact: true })).join('');
            } catch (_) {
                section.classList.add('hidden');
            }
        },

        openEventForm() {
            if (!auth.isAuthenticated()) {
                ui.showToast('Entre na sua conta para divulgar um evento', 'warning');
                ui.navigateTo('login');
                return;
            }
            document.getElementById('event-form')?.reset();
            document.getElementById('event-image-preview')?.classList.add('hidden');
            const wa = document.getElementById('event-whatsapp');
            if (wa && auth.currentUser?.profile?.phone) wa.value = auth.currentUser.profile.phone;
            ui.navigateTo('event-form');
        },

        _previewEventImage(e) {
            const file = e.target.files && e.target.files[0];
            const img = document.getElementById('event-image-preview');
            if (!img) return;
            if (!file) { img.classList.add('hidden'); return; }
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
            let whatsapp = null;
            if (waRaw) {
                whatsapp = utils.normalizeWhatsAppNumber(waRaw);
                if (!whatsapp) return ui.showToast('WhatsApp inválido. Use DDD + número.', 'warning');
            }

            const btn = document.getElementById('event-submit');
            this._eventSubmitting = true;
            if (btn) btn.disabled = true;
            ui.showLoading(true);
            try {
                let imageUrl = null;
                const file = document.getElementById('event-image')?.files?.[0];
                if (file) {
                    let toUpload = file;
                    try { toUpload = await utils.compressImage(file, 1200, 0.8); } catch (_) { toUpload = file; }
                    imageUrl = await db.uploadImage(toUpload, 'promotions', auth.currentUser.id);
                }
                const { error } = await supabaseClient.from('events').insert([{
                    author_id: auth.currentUser.id,
                    name, description,
                    event_date: date,
                    event_time: time || null,
                    place,
                    extra_info: extra || null,
                    contact_whatsapp: whatsapp,
                    image_url: imageUrl
                }]);
                if (error) throw error;
                ui.showToast('Evento publicado! Já aparece no app.', 'success', 4000);
                this.goTo('events');
            } catch (err) {
                ui.showToast('Não foi possível enviar: ' + (err?.message || err), 'error', 5000);
            } finally {
                this._eventSubmitting = false;
                if (btn) btn.disabled = false;
                ui.showLoading(false);
            }
        },

        async removeMyEvent(id) {
            if (!confirm('Retirar este evento do app?')) return;
            try {
                const { error } = await supabaseClient.from('events').update({ status: 'removed' }).eq('id', id);
                if (error) throw error;
                ui.showToast('Evento retirado', 'success');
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
                const { data, error } = await supabaseClient.rpc('admin_overview');
                if (error) throw error;
                const pend = data.pending_events || [];
                const appr = data.approved_events || [];
                const motos = data.motoboys || [];
                const motoLabels = { cadastro_incompleto: 'Cadastro incompleto', aguardando_aprovacao: 'Aguardando aprovação', aprovado: 'Aprovado', suspenso: 'Suspenso' };
                el.innerHTML = `
                    <div class="admin-kpis">
                        <div class="admin-kpi"><strong>${motos.filter(m => m.status === 'aguardando_aprovacao').length}</strong><span>Motoboys aguardando</span></div>
                        <div class="admin-kpi"><strong>${appr.length}</strong><span>Eventos no ar</span></div>
                        <div class="admin-kpi"><strong>${Number(data.available_motoboys) || 0}</strong><span>Motoboys disponíveis</span></div>
                    </div>
                    ${pend.length ? `<h3 class="events-subtitle">Eventos pendentes (antigos)</h3>
                    ${pend.map(ev => this._eventCard(ev, { admin: true, showStatus: true })).join('')}` : ''}
                    <h3 class="events-subtitle">Eventos publicados</h3>
                    <p class="admin-empty" style="padding:0 0 8px;text-align:left">Eventos entram no ar na hora. Remova aqui o que for inadequado.</p>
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
            } catch (err) {
                el.innerHTML = `<div class="empty-state"><i class="fas fa-lock"></i><p>${E(err?.message || 'Acesso negado')}</p></div>`;
            }
        },

        async moderateEvent(id, status) {
            let reason = null;
            if (status === 'rejected' || status === 'removed') {
                reason = prompt(status === 'rejected' ? 'Motivo da rejeição (opcional):' : 'Motivo da remoção (opcional):');
                if (reason === null) return;
            }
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
