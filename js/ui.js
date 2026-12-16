/**
 * INTERFACE DO USUÁRIO - PROMOCITY
 * Renderização dinâmica e manipulação de DOM
 * VERSÃO FINAL - Com botões de upgrade/downgrade e suporte a latitude/longitude
 * CORREÇÃO: Botão WhatsApp nos stories normalizado (espaços removidos dos URLs)
 */

// Helpers de escape (proteção contra XSS em templates HTML)
const _e = (v) => (typeof utils !== 'undefined' && utils.escapeHTML) ? utils.escapeHTML(v) : String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const _u = (v) => _e((typeof utils !== 'undefined' && utils.sanitizeUrl) ? utils.sanitizeUrl(v) : (/^\s*javascript:/i.test(String(v || '')) ? '' : String(v || '')));
// Para valores usados dentro de onclick="fn('...')": JSON + escape de atributo
const _js = (v) => _e(JSON.stringify(String(v ?? '')));

const ui = {
    // Elementos cacheados
    elements: {},

    /**
     * Formata o endereço de RETIRADA (comerciante) com link do Google Maps usando lat/lng.
     */
    formatPickupAddress(address, lat, lng) {
        const label = _e(address || 'Ver localização');
        const la = Number(lat), ln = Number(lng);
        if (lat && lng && Number.isFinite(la) && Number.isFinite(ln)) {
            const url = `https://maps.google.com/?q=${la},${ln}`;
            return `<a href="${url}" target="_blank" rel="noopener noreferrer" class="maps-link-btn maps-pickup-btn"><i class="fas fa-store"></i> ${label}</a>`;
        }
        return label;
    },

    /**
     * Formata o endereço de entrega: se for GPS (contém link do Maps), retorna HTML com botão clicável.
     */
    formatDeliveryAddress(rawAddress) {
        if (!rawAddress) return '-';
        const mapsMatch = rawAddress.match(/(https:\/\/maps\.google\.com\/\?q=[-\d.,]+)/);
        if (mapsMatch) {
            const url = _e(mapsMatch[1]);
            let label = rawAddress.replace(/ — https:\/\/maps\.google\.com\/\?q=[^\s]+/, '').replace('📍 ', '').trim();
            // Se o label parecer coordenadas (só números, vírgula, ponto, sinal) exibe texto amigável
            if (!label || /^[-\d.,\s]+$/.test(label)) label = 'Ver localização no mapa';
            return `<a href="${url}" target="_blank" rel="noopener noreferrer" class="maps-link-btn"><i class="fas fa-map-marker-alt"></i> ${_e(label)}</a>`;
        }
        return utils.sanitizeInput ? utils.sanitizeInput(rawAddress) : rawAddress;
    },

    /**
     * Inicializa referências de elementos DOM
     */
    init() {
        // Telas
        this.elements.screens = {
            login: document.getElementById('login-screen'),
            register: document.getElementById('register-screen'),
            main: document.getElementById('main-screen'),
            profile: document.getElementById('profile-screen'),
            favorites: document.getElementById('favorites-screen'),
            publish: document.getElementById('publish-screen'),
            search: document.getElementById('search-screen'),
            story: document.getElementById('story-viewer'),
            editProfile: document.getElementById('edit-profile-screen'),
            'story-publish': document.getElementById('story-publish-screen'),
            map: document.getElementById('map-screen'),
            'delivery-request': document.getElementById('delivery-request-screen'),
            'motoboy-dashboard': document.getElementById('motoboy-dashboard-screen'),
            'merchant-orders': document.getElementById('merchant-orders-screen'),
            'delivery-tracking': document.getElementById('delivery-tracking-screen'),
            'delivery-detail': document.getElementById('delivery-detail-screen'),
            'my-deliveries': document.getElementById('my-deliveries-screen'),
            highlightEdit: document.getElementById('highlight-edit-screen'),
            promos: document.getElementById('promos-screen'),
            stores: document.getElementById('stores-screen'),
            events: document.getElementById('events-screen'),
            'event-form': document.getElementById('event-form-screen'),
            'event-detail': document.getElementById('event-detail-screen'),
            admin: document.getElementById('admin-screen'),
            classifieds: document.getElementById('classifieds-screen'),
            'classified-form': document.getElementById('classified-form-screen')
        };

        // Containers
        this.elements.feed = document.getElementById('feed-list');
        this.elements.stories = document.getElementById('stories-list');
        this.elements.favorites = document.getElementById('favorites-list');
        this.elements.profile = document.getElementById('profile-content');
        this.elements.searchResults = document.getElementById('search-results');
        this.elements.toastContainer = document.getElementById('toast-container');
        this.elements.loading = document.getElementById('loading-overlay');
        this.elements.bottomNav = document.getElementById('bottom-nav');
        this.elements.mapList = document.getElementById('map-promo-list');
        this.elements.notificationsBadge = document.getElementById('notifications-badge');
        this.elements.floatingMapBtn = document.getElementById('floating-map-btn');
        this.elements.commentsModal = document.getElementById('comments-modal');
        this.elements.commentsList = document.getElementById('comments-list');
        this.elements.commentInput = document.getElementById('comment-input');
        this.elements.commentSubmit = document.getElementById('comment-submit');
        this._bindPromoCardOwnerMenus();
    },

    /**
     * Menu ⋮ (editar/excluir) nos cards de promoção do autor — apenas UI (abrir/fechar/fora).
     */
    _bindPromoCardOwnerMenus() {
        if (this._promoOwnerMenuBound) return;
        this._promoOwnerMenuBound = true;
        document.addEventListener('click', (e) => {
            const item = e.target.closest('.promo-card-menu-item');
            if (item) {
                const host = item.closest('.promo-card-owner-menu-host');
                if (host) {
                    host.classList.remove('is-open');
                    host.querySelector('.promo-card-menu-trigger')?.setAttribute('aria-expanded', 'false');
                }
                return;
            }
            const trigger = e.target.closest('.promo-card-menu-trigger');
            if (trigger) {
                e.stopPropagation();
                const host = trigger.closest('.promo-card-owner-menu-host');
                if (!host) return;
                const wasOpen = host.classList.contains('is-open');
                document.querySelectorAll('.promo-card-owner-menu-host.is-open').forEach((h) => {
                    h.classList.remove('is-open');
                    h.querySelector('.promo-card-menu-trigger')?.setAttribute('aria-expanded', 'false');
                });
                if (!wasOpen) {
                    host.classList.add('is-open');
                    trigger.setAttribute('aria-expanded', 'true');
                }
                return;
            }
            document.querySelectorAll('.promo-card-owner-menu-host.is-open').forEach((h) => {
                if (!h.contains(e.target)) {
                    h.classList.remove('is-open');
                    h.querySelector('.promo-card-menu-trigger')?.setAttribute('aria-expanded', 'false');
                }
            });
        });
        document.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            document.querySelectorAll('.promo-card-owner-menu-host.is-open').forEach((h) => {
                h.classList.remove('is-open');
                h.querySelector('.promo-card-menu-trigger')?.setAttribute('aria-expanded', 'false');
            });
        });
    },

    /**
     * Navegação entre telas
     * @param {string} screenName
     * @param {object} [options]
     * @param {'push'|'replace'|'none'} [options.historyMode='push']
     */
    navigateTo(screenName, options) {
        const historyMode = (options && options.historyMode) || 'push';
        if (typeof this.closeProduct === 'function') this.closeProduct();

        Object.values(this.elements.screens).forEach(screen => {
            if (screen) screen.classList.add('hidden');
        });

        const target = this.elements.screens[screenName];
        if (target) {
            target.classList.remove('hidden');
            window.scrollTo(0, 0);
        }

        if (window.app && window.app.state) {
            window.app.state.currentScreen = screenName;
        }

        if (screenName === 'story-publish' && window.app && window.app._updateStoryEndHint) window.app._updateStoryEndHint();
        if (screenName === 'publish') {
            const ex = document.getElementById('promo-expires');
            if (ex && !ex.value && typeof utils !== 'undefined' && utils.setupPromoExpiresInput) utils.setupPromoExpiresInput(ex);
            else if (ex && !ex.max && typeof utils !== 'undefined' && utils.setupPromoExpiresInput) utils.setupPromoExpiresInput(ex, { keepValue: true });
        }
        if (screenName === 'publish' && window.app && window.app._updatePromoEndHint) window.app._updatePromoEndHint();
        // Atualiza saldo de créditos gratuitos ao abrir telas de publicação
        if ((screenName === 'publish' || screenName === 'story-publish' || screenName === 'profile') && window.pagamento && window.auth && auth.isMerchant && auth.isMerchant()) {
            window.pagamento._atualizarEstadoPlano().then(() => window.pagamento.renderCreditos()).catch(() => {});
        }

        const stateObj = { screen: screenName };
        const hash = '#' + screenName;
        if (historyMode === 'replace') {
            window.history.replaceState(stateObj, '', hash);
        } else if (historyMode === 'push') {
            if (!window.history.state || window.history.state.screen !== screenName) {
                window.history.pushState(stateObj, '', hash);
            }
        }

        // Mostrar/esconder bottom nav
        const navScreens = ['main', 'search', 'favorites', 'profile', 'map', 'promos', 'stores', 'events', 'classifieds'];
        document.body.classList.toggle('show-ad-fab', ['main', 'classifieds', 'promos', 'stores', 'profile', 'favorites'].includes(screenName));
        if (screenName !== 'classifieds' && screenName !== 'classified-form' && window.classifieds) classifieds.close();
        if (navScreens.includes(screenName)) {
            this.elements.bottomNav.classList.remove('hidden');
            this.updateNavActive(screenName);
        } else {
            this.elements.bottomNav.classList.add('hidden');
        }
        // Botão flutuante de publicar: só nas telas principais
        document.body.classList.toggle('show-publish-fab', ['main', 'promos', 'stores', 'events', 'profile'].includes(screenName));

        // Botão flutuante do mapa: só nas telas de feed/promoções (main, mapa, busca, favoritos)
        const showFloatingMapBtn = ['main', 'map', 'search', 'favorites'].includes(screenName);
        if (this.elements.floatingMapBtn) {
            this.elements.floatingMapBtn.classList.toggle('hidden', !showFloatingMapBtn);
        }
    },

    /**
     * Atualiza item ativo na navegação
     */
    updateNavActive(screenName) {
        const map = {
            'main': 'main-screen',
            'search': 'main-screen',
            'favorites': 'profile-screen',
            'profile': 'profile-screen',
            'map': 'stores-screen',
            'promos': 'promos-screen',
            'stores': 'stores-screen',
            'events': 'events-screen'
        };

        document.querySelectorAll('.nav-item').forEach(item => {
            item.classList.remove('active');
            if (item.dataset.screen === map[screenName]) {
                item.classList.add('active');
            }
        });
    },

    /**
     * Mostra/esconde loading
     */
    showLoading(show = true) {
        this.elements.loading.classList.toggle('hidden', !show);
    },

    /**
     * Toast notifications
     */
    showToast(message, type = 'info', duration = 3000) {
        // Mantém no máximo 2 avisos na tela (evita pilha ao tocar várias vezes)
        const box = this.elements && this.elements.toastContainer;
        if (box) { while (box.children.length >= 2) box.firstElementChild.remove(); }
        const toast = document.createElement('div');
        toast.className = `toast ${type}`;
        
        const icons = {
            success: 'check-circle',
            error: 'exclamation-circle',
            warning: 'exclamation-triangle',
            info: 'info-circle'
        };
        const safeIcon = icons[type] || icons.info;
        const safeMessage = utils.escapeHTML ? utils.escapeHTML(message) : utils.sanitizeInput(message);

        toast.innerHTML = `
            <i class="fas fa-${safeIcon}"></i>
            <span class="toast-message">${safeMessage}</span>
            <button class="toast-close" onclick="this.parentElement.remove()">
                <i class="fas fa-times"></i>
            </button>
        `;

        this.elements.toastContainer.appendChild(toast);

        if (duration > 0) {
            setTimeout(() => {
                toast.style.opacity = '0';
                toast.style.transform = 'translateY(-20px)';
                setTimeout(() => toast.remove(), 300);
            }, duration);
        }
    },

    /**
     * Exibe um popup de notificação in-app com título, mensagem e botão de ação opcional.
     * Pode ser chamado manualmente; o badge/lista de notificações atualiza por polling (sem WebSocket).
     */
    showNotificationPopup(notification, duration = 7000) {
        if (!this.elements.toastContainer) return;
        const title = notification.title || 'Nova notificação';
        const message = notification.message || '';
        const actionUrl = notification.action_url || '';
        const actionLabel = notification.action_label || 'Abrir';
        const notifId = notification.id || '';

        const popup = document.createElement('div');
        popup.className = 'notification-popup';

        const actionHtml = actionUrl
            ? `<div class="notification-popup-action">
                <button class="btn btn-primary" id="npopup-action-${notifId}">
                    ${utils.sanitizeInput(actionLabel)}
                </button>
               </div>`
            : '';

        popup.innerHTML = `
            <div class="notification-popup-header">
                <div class="notification-popup-title">
                    <i class="fas fa-bell"></i>
                    ${utils.sanitizeInput(title)}
                </div>
                <button class="notification-popup-close" aria-label="Fechar">
                    <i class="fas fa-times"></i>
                </button>
            </div>
            ${message ? `<div class="notification-popup-message">${utils.sanitizeInput(message)}</div>` : ''}
            ${actionHtml}
        `;

        // Fechar manual
        popup.querySelector('.notification-popup-close').addEventListener('click', (e) => {
            e.stopPropagation();
            this._dismissNotificationPopup(popup);
        });

        // Clique no botão de ação
        if (actionUrl && notifId) {
            const actionBtn = popup.querySelector(`#npopup-action-${notifId}`);
            if (actionBtn) {
                actionBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this._dismissNotificationPopup(popup);
                    if (typeof app !== 'undefined') app.openNotificationAction(notifId, actionUrl);
                });
            }
        }

        // Clique no corpo do popup também dispara a ação
        popup.addEventListener('click', () => {
            this._dismissNotificationPopup(popup);
            if (actionUrl && notifId && typeof app !== 'undefined') {
                app.openNotificationAction(notifId, actionUrl);
            }
        });

        this.elements.toastContainer.appendChild(popup);

        if (duration > 0) {
            setTimeout(() => this._dismissNotificationPopup(popup), duration);
        }
    },

    _dismissNotificationPopup(popup) {
        if (!popup || !popup.parentElement) return;
        popup.style.opacity = '0';
        popup.style.transform = 'translateY(-20px)';
        popup.style.transition = 'opacity 0.3s, transform 0.3s';
        setTimeout(() => popup.remove(), 300);
    },

    /**
     * Agrupa stories por autor
     */
    groupStoriesByAuthor(stories) {
        const grouped = {};
        stories.forEach(story => {
            // Ignora stories sem autor (join falhou ou usuário deletado)
            if (!story.author || !story.author.id) return;
            const authorId = story.author.id;
            if (!grouped[authorId]) {
                grouped[authorId] = {
                    author: story.author,
                    stories: []
                };
            }
            grouped[authorId].stories.push(story);
        });
        return Object.values(grouped).map(group => {
            group.stories.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
            return group;
        });
    },

    /**
     * Renderiza lista de stories (agrupados por autor)
     */
    renderStories(stories) {
        const esc = utils.escapeHTML || utils.sanitizeInput;
        const safeUrl = (url, fallback = '') => (
            utils.sanitizeUrl ? utils.sanitizeUrl(url, { fallback, allowDataImage: true }) : (url || fallback)
        );
        let html = '';

        // Botão de adicionar apenas para comerciantes logados
        // ID diferente do botão do menu flutuante para evitar conflito de IDs no DOM
        if (auth.isAuthenticated() && auth.isMerchant()) {
            html += `
                <div class="story-item story-bag-item" id="stories-bar-add-btn" role="button" tabindex="0" aria-label="Publicar story">
                    <div class="story-bag story-bag--add">
                        <span class="story-bag-handle" aria-hidden="true"></span>
                        <div class="story-bag-body"><i class="fas fa-plus" aria-hidden="true"></i></div>
                    </div>
                    <span>Seu story</span>
                </div>
            `;
        }

        if (!stories || stories.length === 0) {
            if (!auth.isAuthenticated()) {
                html += `
                    <div class="story-item">
                        <div class="story-avatar" style="background: var(--bg-tertiary); display: flex; align-items: center; justify-content: center;">
                            <i class="fas fa-camera" style="color: var(--text-muted); font-size: 2rem;"></i>
                        </div>
                        <span>Sem stories</span>
                    </div>
                `;
            }
            this.elements.stories.innerHTML = html;
            this.attachStoryListeners();
            return;
        }

        const grouped = this.groupStoriesByAuthor(stories);

        grouped.forEach(group => {
            if (!group.stories || group.stories.length === 0) return;

            // groupStoriesByAuthor ordena por created_at DESC → stories[0] é o mais recente.
            // O círculo exibe sempre a imagem do story mais recente.
            const newestStory = group.stories[0];
            const storyImageUrl = safeUrl(newestStory.image_url, '');
            if (!storyImageUrl) return; // Sem imagem → não renderizar círculo

            const storyCount = group.stories.length;
            const safeAuthorName = esc(group.author.business_name || group.author.name || '');
            const safeAuthorId = esc(String(group.author.id ?? ''));
            const ids = group.stories.map(s => String(s.id ?? ''));
            const storyIdsEncoded = esc(encodeURIComponent(JSON.stringify(ids)));
            const isNew = window.extras ? extras.isStoryGroupNew(ids) : true;
            const logo = safeUrl(group.author.avatar_url, '');

            html += `
                <div class="story-item story-bag-item${isNew ? ' is-new' : ''}" data-author-id="${safeAuthorId}" data-story-ids="${storyIdsEncoded}" role="button" tabindex="0" aria-label="Story de ${safeAuthorName}${isNew ? ' (novo)' : ''}">
                    <div class="story-bag">
                        <span class="story-bag-handle" aria-hidden="true"></span>
                        <div class="story-bag-body" style="background-image: url('${esc(storyImageUrl)}');">
                            ${logo ? `<img class="story-bag-logo" src="${esc(logo)}" alt="" loading="lazy" onerror="this.remove()">` : ''}
                            ${storyCount > 1 ? `<span class="story-bag-count">${storyCount}</span>` : ''}
                        </div>
                        ${isNew ? '<span class="story-bag-new" aria-hidden="true">NOVO</span>' : ''}
                    </div>
                    <span>${safeAuthorName}</span>
                </div>
            `;
        });

        this.elements.stories.innerHTML = html;

        this.attachStoryListeners();
    },

    /**
     * Anexa listeners aos stories e ao botão de adicionar
     */
    attachStoryListeners() {
        document.querySelectorAll('.story-item[data-author-id]').forEach(item => {
            item.addEventListener('click', (e) => {
                const authorId = item.dataset.authorId;
                let storyIds = [];
                try {
                    storyIds = JSON.parse(decodeURIComponent(item.dataset.storyIds || '%5B%5D'));
                } catch (_) {
                    storyIds = [];
                }
                if (authorId && storyIds.length > 0) {
                    if (window.extras) {
                        extras.markStoriesSeen(storyIds);
                        item.classList.remove('is-new');
                        item.querySelector('.story-bag-new')?.remove();
                    }
                    app.viewAuthorStories(authorId, storyIds);
                }
            });
        });

        const addBtn = document.getElementById('stories-bar-add-btn');
        if (addBtn) {
            addBtn.addEventListener('click', () => {
                if (!auth.isAuthenticated()) {
                    ui.showToast('Faça login para publicar stories', 'warning');
                    ui.navigateTo('login');
                    return;
                }
                ui.navigateTo('story-publish');
                const expiresInput = document.getElementById('story-expires');
                if (expiresInput) { expiresInput.value = '24'; app._updateStoryEndHint?.(); }
            });
        }
    },

    /**
     * Renderiza sequência de stories de um autor
     * VERSÃO CORRIGIDA - Botão WhatsApp com URL sem espaços
     */
    renderStorySequence(stories, onNextGroup = null, onPrevGroup = null) {
        if (!stories || stories.length === 0) return;
        const esc = utils.escapeHTML || utils.sanitizeInput;
        const safeUrl = (url, fallback = '') => (
            utils.sanitizeUrl ? utils.sanitizeUrl(url, { fallback, allowDataImage: true }) : (url || fallback)
        );

        const STORY_DURATION = 5000;
        let currentIndex = 0;
        let isPaused = false;
        let storyTimer = null;
        let remainingTime = STORY_DURATION;
        let storyStartTime = null;

        const viewer = this.elements.screens.story;
        const content = document.getElementById('story-content');
        const progress = document.getElementById('story-progress');
        const closeBtn = document.getElementById('close-story');

        if (closeBtn && closeBtn.parentNode) {
            const newCloseBtn = closeBtn.cloneNode(true);
            closeBtn.parentNode.replaceChild(newCloseBtn, closeBtn);
        }

        // Remove ícone de pausa anterior se existir
        const oldPauseIcon = viewer.querySelector('.story-pause-icon');
        if (oldPauseIcon) oldPauseIcon.remove();

        // Cria ícone de pausa
        const pauseIcon = document.createElement('div');
        pauseIcon.className = 'story-pause-icon hidden';
        pauseIcon.innerHTML = '<i class="fas fa-pause"></i>';
        viewer.appendChild(pauseIcon);

        const closeClean = () => {
            clearTimeout(storyTimer);
            this.closeStoryViewer();
        };

        const advance = () => {
            if (currentIndex < stories.length - 1) {
                currentIndex++;
                startStory(currentIndex);
            } else if (onNextGroup) {
                closeClean();
                onNextGroup();
            } else {
                closeClean();
            }
        };

        const startProgress = (duration) => {
            progress.style.transition = 'none';
            progress.style.width = '0%';
            progress.offsetHeight;
            setTimeout(() => {
                progress.style.transition = `width ${duration / 1000}s linear`;
                progress.style.width = '100%';
            }, 50);
        };

        const freezeProgress = () => {
            const frozen = getComputedStyle(progress).width;
            progress.style.transition = 'none';
            progress.style.width = frozen;
        };

        const resumeProgress = (duration) => {
            progress.style.transition = `width ${duration / 1000}s linear`;
            progress.style.width = '100%';
        };

        const startStory = (index) => {
            isPaused = false;
            remainingTime = STORY_DURATION;
            storyStartTime = Date.now();
            clearTimeout(storyTimer);
            pauseIcon.classList.add('hidden');

            const story = stories[index];

            const rawPhone = story.whatsapp || story.author?.whatsapp || story.author?.phone || story.phone || '';
            const whatsappNumber = utils.normalizeWhatsAppNumber(rawPhone);
            let promptButtonHtml = '';
            if (whatsappNumber) {
                const defaultMessage = 'Olá! Vi seu story no Menu da Cidade e me interessei. Poderia me dar mais informações?';
                const encodedMessage = encodeURIComponent(defaultMessage);
                const whatsappUrl = `https://wa.me/${whatsappNumber}?text=${encodedMessage}`;
                promptButtonHtml = `
                    <a 
                        href="${whatsappUrl}"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="story-prompt-btn"
                        aria-label="Abrir contato do story"
                        title="Contato"
                        data-story-whatsapp-url="${whatsappUrl.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"
                    >
                        <i class="fab fa-whatsapp"></i>
                    </a>
                `;
            }

            const caption = String(story.caption || '').trim();
            const safeCaption = esc(caption || '');
            const captionHtml = `<p class="story-caption">${safeCaption}</p>`;
            const authorName = esc(story.author?.business_name || story.author?.name || 'Comerciante');
            const authorAvatarRaw = story.author?.avatar_url
                ? story.author.avatar_url
                : "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='40' height='40' viewBox='0 0 40 40'%3E%3Crect width='40' height='40' fill='%23333'/%3E%3C/svg%3E";
            const authorAvatar = safeUrl(authorAvatarRaw, "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='40' height='40' viewBox='0 0 40 40'%3E%3Crect width='40' height='40' fill='%23333'/%3E%3C/svg%3E");
            const storyImage = safeUrl(story.image_url, "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='400' height='800' viewBox='0 0 400 800'%3E%3Crect width='400' height='800' fill='%23333'/%3E%3Ctext x='50%25' y='50%25' text-anchor='middle' dy='.3em' fill='%23aaa' font-size='24' font-family='Arial'%3EImagem não disponível%3C/text%3E%3C/svg%3E");
            const storyIdJs = JSON.stringify(String(story.id ?? '')).replace(/"/g, '&quot;');
            const isAuthor = auth.currentUser && auth.currentUser.id === story.author?.id;

            // Conteúdo principal: imagem + rodapé (dentro do story-content).
            // onerror usa data URI sem aspas simples para não quebrar o atributo HTML.
            const storyFallbackSvg = 'data:image/svg+xml,' + encodeURIComponent(
                '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="800">' +
                '<rect fill="#333" width="400" height="800"/>' +
                '<text x="50%" y="50%" text-anchor="middle" dominant-baseline="middle" ' +
                'font-family="Arial" font-size="22" fill="#aaa">Imagem indisponi&#x301;vel</text>' +
                '</svg>'
            );
            content.innerHTML = `
                <img src="${storyImage}" alt="Story" onerror="this.onerror=null;this.src='${storyFallbackSvg}'">
                <div class="story-bottombar">
                    ${captionHtml}
                    ${promptButtonHtml}
                    ${isAuthor ? `
                        <button class="story-delete-btn" onclick="app.deleteStory(${storyIdJs})">
                            <i class="fas fa-trash"></i> Excluir
                        </button>
                    ` : ''}
                </div>
            `;

            // Topbar: filho direto do viewer (fora do story-content para evitar clipping).
            // Construído via DOM — evita bug de aspas simples em onerror/data-URI.
            const oldTopbar = viewer.querySelector('.story-topbar');
            if (oldTopbar) oldTopbar.remove();

            const topbar = document.createElement('div');
            topbar.className = 'story-topbar';

            // Grupo esquerdo: avatar + nome
            const authorDiv = document.createElement('div');
            authorDiv.className = 'story-author';

            const avatarImg = document.createElement('img');
            avatarImg.className = 'story-author-avatar';
            avatarImg.alt = authorName;
            avatarImg.src = authorAvatar;
            avatarImg.onerror = function () {
                this.onerror = null;
                // SVG inline sem dependência de URL externa
                this.src = 'data:image/svg+xml,' + encodeURIComponent(
                    '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40">' +
                    '<rect fill="#555" width="40" height="40"/>' +
                    '<text x="50%" y="54%" text-anchor="middle" dominant-baseline="middle" ' +
                    'font-family="Arial" font-size="20" fill="#aaa">?</text></svg>'
                );
            };

            const nameSpan = document.createElement('span');
            nameSpan.className = 'story-author-name';
            nameSpan.textContent = authorName; // textContent — seguro, sem XSS

            authorDiv.appendChild(avatarImg);
            authorDiv.appendChild(nameSpan);

            // Botão fechar
            const closeBtn = document.createElement('button');
            closeBtn.type = 'button';
            closeBtn.className = 'story-close story-close-inline';
            closeBtn.dataset.storyClose = '';
            closeBtn.setAttribute('aria-label', 'Fechar story');
            closeBtn.title = 'Fechar';
            closeBtn.innerHTML = '<i class="fas fa-times"></i>';

            topbar.appendChild(authorDiv);
            topbar.appendChild(closeBtn);
            viewer.appendChild(topbar);

            const promptBtn = content.querySelector('.story-prompt-btn');
            if (promptBtn) {
                promptBtn.addEventListener('click', function (e) {
                    e.preventDefault();
                    e.stopPropagation();
                    const url = this.getAttribute('data-story-whatsapp-url') || this.getAttribute('href');
                    if (url) {
                        const w = window.open(url, '_blank', 'noopener,noreferrer');
                        if (!w || w.closed) window.location.href = url;
                    }
                });
            }

            const inlineCloseBtn = viewer.querySelector('[data-story-close]');
            if (inlineCloseBtn) {
                inlineCloseBtn.addEventListener('click', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    closeClean();
                });
            }

            startProgress(STORY_DURATION);
            storyTimer = setTimeout(advance, STORY_DURATION);
        };

        const pauseStory = () => {
            if (isPaused) return;
            isPaused = true;
            const elapsed = Date.now() - storyStartTime;
            remainingTime = Math.max(STORY_DURATION - elapsed, 200);
            clearTimeout(storyTimer);
            freezeProgress();
            pauseIcon.classList.remove('hidden');
        };

        const resumeStory = () => {
            if (!isPaused) return;
            isPaused = false;
            storyStartTime = Date.now();
            storyTimer = setTimeout(advance, remainingTime);
            resumeProgress(remainingTime);
            pauseIcon.classList.add('hidden');
        };

        // Remove listeners antigos do viewer para não acumular
        if (viewer._storyInteract) {
            const { down, up, leave } = viewer._storyInteract;
            viewer.removeEventListener('mousedown', down);
            viewer.removeEventListener('mouseup', up);
            viewer.removeEventListener('mouseleave', leave);
            viewer.removeEventListener('touchstart', down);
            viewer.removeEventListener('touchend', up);
            viewer.removeEventListener('touchcancel', leave);
        }
        if (content._storyClickHandler) {
            content.removeEventListener('click', content._storyClickHandler);
            content._storyClickHandler = null;
        }

        // Remove botões nav legados (substituídos por tap lateral)
        const oldNext = document.getElementById('next-story');
        if (oldNext) oldNext.remove();
        const oldPrev = document.getElementById('prev-story');
        if (oldPrev) oldPrev.remove();

        // ── Helpers de navegação ──
        const goNext = () => {
            if (isPaused) resumeStory();
            advance();
        };
        const goPrev = () => {
            if (isPaused) resumeStory();
            if (currentIndex > 0) {
                currentIndex--;
                startStory(currentIndex);
            } else if (onPrevGroup) {
                closeClean();
                onPrevGroup();
            }
        };

        // ── Estado de interação ──
        const HOLD_DELAY   = 180;   // ms → considera hold
        const SWIPE_MIN    = 50;    // px → considera swipe
        const TAP_MAX_MS   = 280;   // ms → considera tap
        const TAP_MAX_MOVE = 20;    // px → considera tap (sem arrastar)

        let ptStartX = 0, ptStartY = 0, ptStartTime = 0;
        let isHolding = false;
        let holdTimer = null;

        const IGNORE_SELECTORS = '.story-prompt-btn,.story-delete-btn,.story-close,.story-topbar,.story-bottombar';

        const onDown = (e) => {
            if (e.target.closest(IGNORE_SELECTORS)) return;
            const pt = e.touches ? e.touches[0] : e;
            ptStartX = pt.clientX;
            ptStartY = pt.clientY;
            ptStartTime = Date.now();
            isHolding = false;
            clearTimeout(holdTimer);
            holdTimer = setTimeout(() => {
                isHolding = true;
                pauseStory();
            }, HOLD_DELAY);
        };

        const onUp = (e) => {
            clearTimeout(holdTimer);
            if (e.target.closest(IGNORE_SELECTORS)) {
                if (isHolding) { resumeStory(); isHolding = false; }
                return;
            }
            const pt = e.changedTouches ? e.changedTouches[0] : e;
            const dx = pt.clientX - ptStartX;
            const dy = pt.clientY - ptStartY;
            const dt = Date.now() - ptStartTime;

            // Se estava em hold → apenas retomar
            if (isHolding) {
                resumeStory();
                isHolding = false;
                return;
            }

            // Swipe horizontal
            if (Math.abs(dx) >= SWIPE_MIN && Math.abs(dx) > Math.abs(dy)) {
                if (dx < 0) goNext();
                else goPrev();
                return;
            }

            // Tap (curto, sem movimento)
            if (dt < TAP_MAX_MS && Math.abs(dx) < TAP_MAX_MOVE && Math.abs(dy) < TAP_MAX_MOVE) {
                const w = window.innerWidth;
                if (pt.clientX < w * 0.3) goPrev();
                else if (pt.clientX > w * 0.7) goNext();
                // centro → ignora (sem ação)
            }
        };

        const onLeave = () => {
            clearTimeout(holdTimer);
            if (isHolding) { resumeStory(); isHolding = false; }
        };

        viewer._storyInteract = { down: onDown, up: onUp, leave: onLeave };
        viewer.addEventListener('mousedown', onDown);
        viewer.addEventListener('mouseup', onUp);
        viewer.addEventListener('mouseleave', onLeave);
        viewer.addEventListener('touchstart', onDown, { passive: true });
        viewer.addEventListener('touchend', onUp);
        viewer.addEventListener('touchcancel', onLeave);

        viewer.classList.remove('hidden');
        startStory(0);

        const newCloseBtn = document.getElementById('close-story');
        if (newCloseBtn) {
            newCloseBtn.onclick = () => closeClean();
        }
    },

    /**
     * Fecha o visualizador de stories
     */
    closeStoryViewer() {
        const viewer = this.elements.screens.story;
        viewer.classList.add('hidden');

        // Remove listeners de interação
        if (viewer._storyInteract) {
            const { down, up, leave } = viewer._storyInteract;
            viewer.removeEventListener('mousedown', down);
            viewer.removeEventListener('mouseup', up);
            viewer.removeEventListener('mouseleave', leave);
            viewer.removeEventListener('touchstart', down);
            viewer.removeEventListener('touchend', up);
            viewer.removeEventListener('touchcancel', leave);
            viewer._storyInteract = null;
        }

        // Remove elementos dinâmicos
        const next = document.getElementById('next-story');
        if (next) next.remove();
        const prev = document.getElementById('prev-story');
        if (prev) prev.remove();
        const pauseIcon = viewer.querySelector('.story-pause-icon');
        if (pauseIcon) pauseIcon.remove();
        const oldTopbar = viewer.querySelector('.story-topbar');
        if (oldTopbar) oldTopbar.remove();

        const content = document.getElementById('story-content');
        if (content && content._storyClickHandler) {
            content.removeEventListener('click', content._storyClickHandler);
            content._storyClickHandler = null;
        }
    },

    /**
     * Renderiza feed de promoções
     */
    renderFeed(promotions, container = this.elements.feed) {
        if (!promotions || promotions.length === 0) {
            container.innerHTML = `
                <div class="empty-state">
                    <i class="fas fa-inbox"></i>
                    <p>Nenhuma promoção encontrada</p>
                </div>
            `;
            return;
        }

        const hotPromos = promotions.filter(p => p.is_hot);
        if (window.PROMOCITY_DEBUG) {
            console.log('[renderFeed] promos HOT:', hotPromos.length,
                hotPromos.map(p => ({ id: p.id, expires_at: p.expires_at })));
        }

        const html = promotions.map(promo => this.createPromoCard(promo)).join('');
        container.innerHTML = html;
        this.startCountdownManager();
    },

    /**
     * Acrescenta promoções ao feed existente sem recriar os cards já renderizados.
     * Usado pelo scroll infinito (app.loadMorePromotions).
     */
    appendFeed(promotions) {
        const container = this.elements.feed;
        if (!container || !promotions || promotions.length === 0) return;

        // Remove sentinela antes de inserir — será re-adicionado pelo app após o append
        const sentinel = document.getElementById('feed-load-more-sentinel');

        const fragment = document.createDocumentFragment();
        promotions.forEach(promo => {
            const wrapper = document.createElement('div');
            wrapper.innerHTML = this.createPromoCard(promo);
            while (wrapper.firstChild) {
                fragment.appendChild(wrapper.firstChild);
            }
        });
        container.appendChild(fragment);

        // Reinsere o sentinela ao final, após os novos cards
        if (sentinel) container.appendChild(sentinel);

        this.startCountdownManager();
    },

    /**
     * Cria card de promoção - com botão WhatsApp e perfil clicável
     */
    createPromoCard(promo) {
        const esc = utils.escapeHTML || utils.sanitizeInput;
        const safeUrl = (url, fallback = '') => (
            utils.sanitizeUrl ? utils.sanitizeUrl(url, { fallback, allowDataImage: true }) : (url || fallback)
        );
        const author = promo.author && typeof promo.author === 'object'
            ? promo.author
            : {
                id: promo.author_id,
                name: '',
                avatar_url: null,
                business_name: null,
                phone: null
            };
        const isHot = promo.is_hot;
        const discount = promo.old_price ? 
            Math.round(((promo.old_price - promo.new_price) / promo.old_price) * 100) : 0;

        const avatarUrlRaw = author.avatar_url
            ? author.avatar_url
            : 'data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'40\' height=\'40\' viewBox=\'0 0 40 40\'%3E%3Crect width=\'40\' height=\'40\' fill=\'%23e2e8f0\'/%3E%3C/svg%3E';
        const avatarUrl = safeUrl(avatarUrlRaw, 'data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'40\' height=\'40\' viewBox=\'0 0 40 40\'%3E%3Crect width=\'40\' height=\'40\' fill=\'%23e2e8f0\'/%3E%3C/svg%3E');

        const placeholderImage = 'data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'400\' height=\'300\' viewBox=\'0 0 400 300\'%3E%3Crect width=\'400\' height=\'300\' fill=\'%23cccccc\'/%3E%3Ctext x=\'50%25\' y=\'50%25\' text-anchor=\'middle\' dy=\'.3em\' fill=\'%23999\' font-size=\'24\' font-family=\'Arial\'%3EImagem não disponível%3C/text%3E%3C/svg%3E';
        const promoImage = safeUrl(promo.image_url, placeholderImage);

        const isAuthor = auth.currentUser && author.id != null && auth.currentUser.id === author.id;
        // JSON.stringify produz "string" com aspas duplas. Dentro de onclick="..."
        // (também aspas duplas), essas aspas internas terminam o atributo prematuramente,
        // causando "Unexpected end of input". &quot; é decodificado para " pelo HTML parser
        // antes da execução do JS, tornando o onclick sintaticamente correto.
        const promoIdJs = JSON.stringify(String(promo.id ?? '')).replace(/"/g, '&quot;');
        const promoIdAttr = esc(String(promo.id ?? ''));
        const authorIdJs = JSON.stringify(String(author.id ?? '')).replace(/"/g, '&quot;');
        const safeAuthorName = esc(author.business_name || author.name || '');
        const safeTitle = esc(promo.title || '');
        const safeDescription = esc(promo.description || '');
        const safeCreatedAt = esc(utils.formatRelativeTime(promo.created_at));

        // Botão WhatsApp para a promoção
        const whatsappNumber = utils.normalizeWhatsAppNumber(author.phone || '');
        let whatsappLink = '';
        if (whatsappNumber) {
            const priceTxt = Number(promo.new_price) > 0 ? ` por ${utils.formatCurrency(promo.new_price)}` : '';
            const message = encodeURIComponent(`Olá! Vi no Menu da Cidade: "${promo.title}"${priceTxt}. Ainda está disponível? Quero combinar a entrega ou retirada.`);
            whatsappLink = `https://wa.me/${whatsappNumber}?text=${message}`;
        }
        const safeWhatsappLink = safeUrl(whatsappLink, '#');

        const validity = this._promoValidity(promo.expires_at);
        const hasWhats = safeWhatsappLink && safeWhatsappLink !== '#';

        return `
            <article class="promo-card pcard${isAuthor ? ' promo-card--has-owner-menu' : ''}${isHot ? ' is-hot' : ''}" data-id="${promoIdAttr}">
                ${isAuthor ? `
                <div class="promo-card-owner-menu-host">
                    <button type="button" class="promo-card-menu-trigger" aria-label="Mais opções" aria-expanded="false" aria-haspopup="true">
                        <i class="fas fa-ellipsis" aria-hidden="true"></i>
                    </button>
                    <div class="promo-card-owner-dropdown" role="menu">
                        <button type="button" class="promo-card-menu-item" role="menuitem" onclick="app.editPromo(${promoIdJs})">
                            <span class="promo-card-menu-item-icon" aria-hidden="true"><i class="fas fa-pen"></i></span>
                            <span class="promo-card-menu-item-label">Editar</span>
                        </button>
                        <button type="button" class="promo-card-menu-item promo-card-menu-item-danger" role="menuitem" onclick="app.confirmDeletePromo(${promoIdJs})">
                            <span class="promo-card-menu-item-icon" aria-hidden="true"><i class="fas fa-trash"></i></span>
                            <span class="promo-card-menu-item-label">Excluir</span>
                        </button>
                    </div>
                </div>
                ` : ''}

                <div class="promo-image-wrap pcard-media">
                    <img src="${promoImage}" alt="${safeTitle}" class="promo-image" loading="lazy" decoding="async"
                         onerror="this.onerror=null;this.src='${placeholderImage}'">
                    <div class="pcard-badges">
                        ${discount > 0 ? `<span class="pcard-off">-${discount}%</span>` : ''}
                        ${isHot ? `<span class="promo-badge hot pcard-hot" data-expires-at="${esc(promo.expires_at || '')}"><i class="fas fa-bolt" aria-hidden="true"></i> Em alta<span class="hot-countdown-wrap"><span class="hot-countdown"></span></span></span>` : ''}
                    </div>
                </div>

                <div class="promo-content pcard-body">
                    <button type="button" class="promo-author pcard-store" onclick="app.loadProfileByAuthor(${authorIdJs})">
                        <img src="${avatarUrl}" alt="" class="author-avatar" loading="lazy"
                             onerror="this.onerror=null;this.style.visibility='hidden'">
                        <span class="pcard-store-name">${safeAuthorName}</span>
                        <span class="pcard-dot" aria-hidden="true">·</span>
                        <span class="pcard-time">${safeCreatedAt}</span>
                    </button>

                    <h3 class="promo-title">${safeTitle}</h3>
                    ${safeDescription ? `<p class="promo-description">${safeDescription}</p>` : ''}

                    <div class="promo-prices pcard-prices">
                        <span class="new-price">${utils.formatCurrency(promo.new_price)}</span>
                        ${promo.old_price ? `<span class="old-price">${utils.formatCurrency(promo.old_price)}</span>` : ''}
                    </div>
                    ${validity ? `<p class="pcard-validity${validity.urgent ? ' is-urgent' : ''}"><i class="far fa-clock" aria-hidden="true"></i> ${esc(validity.text)}</p>` : ''}

                    <div class="promo-actions pcard-actions">
                        <div class="action-group">
                            <button type="button" class="action-btn action-btn-like ${promo.isLiked ? 'active' : ''}" onclick="app.likePromo(${promoIdJs})" aria-label="Curtir">
                                <i class="fas fa-fire ${promo.isLiked ? 'fire-on' : 'fire-off'}"></i>
                                <span>${promo.likes_count || 0}</span>
                            </button>
                            <button type="button" class="action-btn" onclick="app.openComments(${promoIdJs})" aria-label="Comentários">
                                <i class="far fa-comment"></i>
                                <span>${promo.comments_count ?? 0}</span>
                            </button>
                            <button type="button" class="action-btn" onclick="app.sharePromo(${promoIdJs})" aria-label="Compartilhar">
                                <i class="fas fa-arrow-up-from-bracket"></i>
                            </button>
                            <button type="button" class="action-btn action-btn-favorite ${promo.isFavorited ? 'active' : ''}" onclick="app.toggleFavorite(${promoIdJs})" aria-label="Salvar">
                                <i class="${promo.isFavorited ? 'fas' : 'far'} fa-bookmark"></i>
                            </button>
                        </div>
                    </div>

                    ${(!isAuthor && (hasWhats || auth.currentUser)) ? `
                    <div class="pcard-cta">
                        ${hasWhats ? `
                        <a class="pcard-btn pcard-btn--whats" href="${esc(safeWhatsappLink)}" target="_blank" rel="noopener noreferrer">
                            <i class="fab fa-whatsapp" aria-hidden="true"></i> Pedir no WhatsApp
                        </a>` : ''}
                        ${(auth.currentUser && window.extras && extras.deliveryOrdersEnabled) ? `
                        <button type="button" class="pcard-btn pcard-btn--ghost btn-delivery" onclick="app.openDeliveryRequest(${promoIdJs})">
                            <i class="fas fa-motorcycle" aria-hidden="true"></i> Entrega
                        </button>` : ''}
                    </div>` : ''}
                </div>
            </article>
        `;
    },

    /** Texto de validade de uma promoção ("Termina hoje às 18h", "Termina em 3 dias"). */
    _promoValidity(expiresAt) {
        if (!expiresAt) return null;
        const end = new Date(expiresAt);
        if (isNaN(end)) return null;
        const now = new Date();
        const ms = end - now;
        if (ms <= 0) return { text: 'Encerrada', urgent: true };
        const startOf = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
        const days = Math.round((startOf(end) - startOf(now)) / 864e5);
        const hh = end.getHours(), mm = end.getMinutes();
        const hora = mm ? `${hh}h${String(mm).padStart(2, '0')}` : `${hh}h`;
        if (days === 0) return { text: `Termina hoje às ${hora}`, urgent: true };
        if (days === 1) return { text: `Termina amanhã às ${hora}`, urgent: true };
        if (days < 7) return { text: `Termina em ${days} dias`, urgent: false };
        return { text: `Válida até ${end.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }).replace('.', '')}`, urgent: false };
    },

    /**
     * Renderiza lista de comentários no modal
     */
    renderComments(comments, ctx = {}) {
        const list = this.elements.commentsList;
        if (!list) return;
        const esc = utils.escapeHTML || utils.sanitizeInput;
        const safeUrl = (url, fallback = '') => (
            utils.sanitizeUrl ? utils.sanitizeUrl(url, { fallback, allowDataImage: true }) : (url || fallback)
        );

        if (!comments || comments.length === 0) {
            list.innerHTML = '<p class="comments-empty">Nenhum comentário ainda. Seja o primeiro!</p>';
            return;
        }

        const meId = auth.currentUser?.id || null;
        const isAdmin = !!auth.currentUser?.is_admin;
        const defaultAvatar = 'data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'36\' height=\'36\' viewBox=\'0 0 36 36\'%3E%3Crect width=\'36\' height=\'36\' fill=\'%23e2e8f0\'/%3E%3C/svg%3E';
        list.innerHTML = comments.map(c => {
            const author = c.author || {};
            const name = esc(author.business_name || author.name || 'Usuário');
            const avatar = safeUrl(author.avatar_url, defaultAvatar);
            const safeComment = esc(c.text || '');
            const safeCreatedAt = esc(utils.formatRelativeTime(c.created_at));
            const safeCommentId = esc(String(c.id ?? ''));
            const idJs = esc(JSON.stringify(String(c.id ?? '')));
            const mine = !!meId && c.user_id === meId;
            const canRemove = mine || (!!meId && (meId === ctx.promoAuthorId || isAdmin));
            const tools = canRemove ? `
                        <div class="comment-tools">
                            ${mine ? `<button type="button" class="comment-tool" onclick="app.editComment(${idJs})"><i class="fas fa-pen" aria-hidden="true"></i> Editar</button>` : ''}
                            <button type="button" class="comment-tool comment-tool--danger" onclick="app.removeComment(${idJs}, ${mine})"><i class="fas fa-trash" aria-hidden="true"></i> ${mine ? 'Apagar' : 'Remover'}</button>
                        </div>` : '';
            return `
                <div class="comment-item" data-comment-id="${safeCommentId}">
                    <img src="${avatar}" alt="${name}" class="comment-avatar" loading="lazy" onerror="this.src='${defaultAvatar}'">
                    <div class="comment-body">
                        <div class="comment-author">${name}</div>
                        <div class="comment-text">${safeComment}</div>
                        <div class="comment-time">${safeCreatedAt}${c.edited_at ? ' · editado' : ''}</div>${tools}
                    </div>
                </div>
            `;
        }).join('');
    },

    showCommentsModal(show = true) {
        const modal = this.elements.commentsModal;
        if (!modal) return;
        modal.classList.toggle('hidden', !show);
        if (show && this.elements.commentInput) this.elements.commentInput.value = '';
    },

    updateCommentCountOnCard(promoId, count) {
        const card = document.querySelector(`.promo-card[data-id="${promoId}"]`);
        if (!card) return;
        const btn = card.querySelector('.action-btn .fa-comment')?.closest('.action-btn');
        if (btn) {
            const span = btn.querySelector('span');
            if (span) span.textContent = count;
        }
    },

    /**
     * Renderiza perfil do usuário
     * AGORA DIFERENCIA: dono do perfil vs visitante
     */
    /**
     * Status aberto/fechado a partir de business_hours (texto livre).
     * Formatos reconhecidos: "08:00-18:00", "Seg-Sex 08:00 às 18:00", "8h às 18h".
     * Se não for possível interpretar, mostra apenas o horário informado.
     */
    _parseBusinessHours(raw) {
        const txt = String(raw || '').trim();
        if (!txt) return null;
        const m = txt.match(/(\d{1,2})(?:[:h](\d{2}))?\s*h?\s*(?:-|–|às|as|a|até)\s*(\d{1,2})(?:[:h](\d{2}))?/i);
        if (!m) return { text: txt, open: null };
        const start = (+m[1]) * 60 + (+(m[2] || 0));
        let end = (+m[3]) * 60 + (+(m[4] || 0));
        if (end === 0) end = 24 * 60;
        const now = new Date();
        const mins = now.getHours() * 60 + now.getMinutes();
        // Dias: "seg-sex", "seg a sab" — se informado e hoje fora, fechado
        const dias = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];
        const dm = txt.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/(dom|seg|ter|qua|qui|sex|sab)\w*\s*(?:-|a|ate|à)\s*(dom|seg|ter|qua|qui|sex|sab)/);
        let diaOk = true;
        if (dm) {
            const d0 = dias.indexOf(dm[1]), d1 = dias.indexOf(dm[2]), hoje = now.getDay();
            diaOk = d0 <= d1 ? (hoje >= d0 && hoje <= d1) : (hoje >= d0 || hoje <= d1);
        }
        const open = diaOk && (end > start ? (mins >= start && mins < end) : (mins >= start || mins < end));
        return { text: txt, open };
    },

    _storeHoursBadge(raw) {
        const h = this._parseBusinessHours(raw);
        if (!h) return '';
        const state = h.open === null ? '' : (h.open
            ? '<span class="store-open-badge is-open">● Aberto agora</span>'
            : '<span class="store-open-badge is-closed">● Fechado agora</span>');
        return `<div class="store-hours-row">${state}<span class="store-hours-text"><i class="far fa-clock"></i> ${_e(h.text)}</span></div>`;
    },

    renderProfile(user) {
        const esc = utils.escapeHTML || utils.sanitizeInput;
        const safeUrl = (url, fallback = '#', allowDataImage = false) => (
            utils.sanitizeUrl ? utils.sanitizeUrl(url, { fallback, allowDataImage }) : (url || fallback)
        );
        
        if (!user) {
            console.error('❌ Erro: user é null ou undefined');
            this.elements.profile.innerHTML = '<div class="error-state">Erro: dados de usuário não encontrados</div>';
            return;
        }

        if (!user.profile) {
            console.error('❌ Erro: user.profile não existe');
            this.elements.profile.innerHTML = '<div class="error-state">Erro: perfil não encontrado</div>';
            return;
        }

        try {
            const profile = user.profile;
            const isMerchant = profile.user_type === 'merchant';
            
            // ===== NOVO: Verifica se é o dono do perfil =====
            const isOwner = auth.currentUser && auth.currentUser.id === user.id;



            const activePromotions = Number(profile.promotions_count) || 0;

            // Informações customizadas do comerciante (store_info: [{icon, label, value}])
            let storeInfoItems = [];
            try {
                const raw = profile.store_info;
                if (Array.isArray(raw)) storeInfoItems = raw;
                else if (typeof raw === 'string' && raw.trim()) storeInfoItems = JSON.parse(raw);
            } catch (_) { storeInfoItems = []; }

            const storeInfoGridHtml = storeInfoItems.length
                ? storeInfoItems.map(item => `
                    <div class="merchant-business-item${item.wide ? ' merchant-business-item-wide' : ''}">
                        <span class="merchant-business-label"><i class="${esc(item.icon || 'fas fa-info-circle')}"></i> ${esc(item.label || '')}</span>
                        <strong class="merchant-business-value">${esc(item.value || '')}</strong>
                    </div>`).join('')
                : '';

            const avatarUrl = profile.avatar_url 
                ? profile.avatar_url 
                : 'data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'120\' height=\'120\' viewBox=\'0 0 120 120\'%3E%3Crect width=\'120\' height=\'120\' fill=\'%23e2e8f0\'/%3E%3C/svg%3E';
            const safeAvatarUrl = safeUrl(
                avatarUrl,
                'data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'120\' height=\'120\' viewBox=\'0 0 120 120\'%3E%3Crect width=\'120\' height=\'120\' fill=\'%23e2e8f0\'/%3E%3C/svg%3E',
                true
            );

            const name = isMerchant ? (profile.business_name || profile.name) : profile.name;
            const safeName = esc(name || '');
            const safeProfileName = esc(profile.name || '');
            const safeProfileEmail = esc(profile.email || '');
            const safeProfilePhone = esc(profile.phone || '');
            const safeBusinessAddress = esc(profile.business_address || 'Não informado');
            const safeBusinessCategory = esc(profile.business_category || 'Não informada');

            // Botão WhatsApp do perfil
            const whatsappNumber = utils.normalizeWhatsAppNumber(profile.phone || '');
            let whatsappLink = '';
            if (whatsappNumber) {
                const message = encodeURIComponent('Olá! Vi sua loja no Menu da Cidade e gostaria de mais informações.');
                whatsappLink = `https://wa.me/${whatsappNumber}?text=${message}`;
            }
            const safeWhatsappLink = safeUrl(whatsappLink, '#');

            // Link da loja virtual
            const storeLink = profile.business_store_link;
            const safeStoreLink = safeUrl(storeLink, '#');
            const safeStoreLinkText = esc(storeLink || '');

            // ── HEADER DO PERFIL ──────────────────────────────────────────────────
            // Comerciante → hero premium com info bar + botões de ação
            // Consumidor  → estrutura original inalterada

            const _catMap = { food: 'Alimentação', clothing: 'Vestuário', services: 'Serviços', health: 'Saúde', tech: 'Tecnologia', other: 'Outros' };
            const categoryDisplayLabel = isMerchant
                ? esc(_catMap[profile.business_category] || profile.business_category || 'Comércio Local')
                : '';
            const shortAddr = (isMerchant && profile.business_address)
                ? esc(profile.business_address.split(',')[0].trim())
                : null;

            let html;

            if (isMerchant) {
                // ── LOJA (estilo vitrine): capa + identidade + painel flutuante ──
                const coverUrl = profile.cover_url || null;
                const safeCoverUrl = coverUrl ? safeUrl(coverUrl, '', true) : null;
                const isPro = window.pagamento && typeof pagamento.isPerfilPro === 'function' && pagamento.isPerfilPro(profile);
                const promoCount = Array.isArray(profile.promotions) ? profile.promotions.length : activePromotions;
                const offersLine = promoCount > 0
                    ? `${promoCount} ${promoCount === 1 ? 'oferta disponível' : 'ofertas disponíveis'}`
                    : 'Nenhuma oferta ativa no momento';
                const fullAddr = profile.business_address ? esc(profile.business_address) : '';
                const hasStoreLink = safeStoreLink && safeStoreLink !== '#';
                const hasWhats = safeWhatsappLink && safeWhatsappLink !== '#';

                const facts = [];
                if (fullAddr) facts.push(`<li class="sf-fact"><i class="fas fa-location-dot"></i><span>${fullAddr}</span></li>`);
                if (hasStoreLink) facts.push(`<li class="sf-fact"><i class="fas fa-globe"></i><a href="${safeStoreLink}" target="_blank" rel="noopener noreferrer">${safeStoreLinkText || 'Loja virtual'}</a></li>`);
                storeInfoItems.forEach(item => {
                    facts.push(`<li class="sf-fact"><i class="${esc(item.icon || 'fas fa-circle-info')}"></i><span><em>${esc(item.label || '')}</em> ${esc(item.value || '')}</span></li>`);
                });

                html = `
                    <section class="sf" aria-label="${safeName}">
                        <div class="sf-cover${safeCoverUrl ? ' has-img' : ''}">
                            ${safeCoverUrl ? `<img src="${safeCoverUrl}" class="sf-cover-img" alt="" onerror="this.remove()">` : ''}
                            <div class="sf-cover-shade"></div>
                            <div class="sf-id">
                                <img src="${safeAvatarUrl}" alt="Logo ${safeName}" class="sf-logo profile-avatar"
                                     onerror="this.onerror=null;this.src='data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22120%22 height=%22120%22%3E%3Crect width=%22120%22 height=%22120%22 fill=%22%23e2e8f0%22/%3E%3C/svg%3E'">
                                <div class="sf-id-text">
                                    <h2 class="sf-name profile-name">${safeName}${isPro ? ' <i class="fas fa-circle-check sf-verified" title="Loja verificada"></i>' : ''}</h2>
                                    <span class="sf-chip"><i class="fas fa-store"></i> ${categoryDisplayLabel || 'Comércio local'}</span>
                                </div>
                            </div>
                        </div>

                        <div class="sf-panel">
                            <div class="sf-row">
                                <span class="sf-row-icon sf-row-icon--blue"><i class="fas fa-tag"></i></span>
                                <div class="sf-row-text">
                                    <strong>Promoções ativas</strong>
                                    <span>${offersLine}</span>
                                </div>
                                <button type="button" class="sf-pill" onclick="ui.storeScrollTo('promos')">Ver ofertas <i class="fas fa-chevron-right"></i></button>
                            </div>
                            ${isOwner ? `
                            <div class="sf-row sf-row--actions">
                                <button type="button" class="sf-action" onclick="app.navigateToPublish()"><i class="fas fa-plus"></i> Nova promoção</button>
                                <button type="button" class="sf-action" onclick="extras.openMotoboys('store')"><i class="fas fa-motorcycle"></i> Chamar motoboy</button>
                            </div>` : (hasWhats ? `
                            <a class="sf-row sf-row--link" href="${safeWhatsappLink}" target="_blank" rel="noopener noreferrer">
                                <span class="sf-row-icon sf-row-icon--green"><i class="fab fa-whatsapp"></i></span>
                                <div class="sf-row-text">
                                    <strong>Falar no WhatsApp</strong>
                                    <span>Tire dúvidas ou faça seu pedido</span>
                                </div>
                                <i class="fas fa-chevron-right sf-row-chevron"></i>
                            </a>` : '')}
                        </div>

                        ${(profile.business_hours || facts.length) ? `
                        <div class="sf-info">
                            ${this._storeHoursBadge(profile.business_hours)}
                            ${facts.length ? `<ul class="sf-facts">${facts.join('')}</ul>` : ''}
                        </div>` : ''}
                    </section>
                `;
            } else {
                // ── PERFIL CONSUMIDOR (estrutura original inalterada) ───────────────
                html = `
                    <div class="profile-header">
                        <img src="${safeAvatarUrl}" alt="${safeName}" class="profile-avatar"
                             onerror="this.src='data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'120\' height=\'120\' viewBox=\'0 0 120 120\'%3E%3Crect width=\'120\' height=\'120\' fill=\'%23e2e8f0\'/%3E%3C/svg%3E'">
                        <h2 class="profile-name">${safeName}</h2>
                        <span class="profile-type">
                            <i class="fas fa-user"></i>
                            Consumidor
                        </span>
                    </div>
                `;
            }

            // Informações detalhadas: apenas consumidores (dono ou visitante)
            if (!isMerchant) {
                html += `
                <div class="profile-info">
                    <div class="info-item">
                        <i class="fas fa-user"></i>
                        <div class="info-content">
                            <span class="info-label">Nome</span>
                            <span class="info-value">${safeProfileName}</span>
                        </div>
                    </div>
                    
                    <div class="info-item">
                        <i class="fas fa-envelope"></i>
                        <div class="info-content">
                            <span class="info-label">Email</span>
                            <span class="info-value">${safeProfileEmail}</span>
                        </div>
                    </div>
                    
                    <div class="info-item">
                        <i class="fas fa-phone"></i>
                        <div class="info-content">
                            <span class="info-label">WhatsApp</span>
                            <span class="info-value">${safeProfilePhone}</span>
                        </div>
                    </div>
                </div>
                `;
            }

            // Botão WhatsApp flutuante — apenas para perfis de consumidor
            // (comerciantes têm o WhatsApp na linha de ação do hero, não aqui)
            if (!isMerchant && safeWhatsappLink && safeWhatsappLink !== '#') {
                html += `
                    <a href="${safeWhatsappLink}" target="_blank" class="btn btn-primary btn-block profile-whatsapp-cta" aria-label="Conversar no WhatsApp" title="Conversar no WhatsApp">
                        <i class="fab fa-whatsapp"></i>
                        <span class="profile-whatsapp-cta-label">Conversar no WhatsApp</span>
                    </a>
                `;
            }

            // Dono comerciante: vitrine de produtos (igual visitante, sem carrinho) + dados no menu
            if (isOwner && isMerchant) {
                html += this._buildStoreGrid(profile, { ownerView: true });
                html += `
                <div id="merchant-profile-details" class="merchant-profile-details hidden" aria-hidden="true">
                    <div class="profile-info">
                        <div class="info-item">
                            <i class="fas fa-user"></i>
                            <div class="info-content">
                                <span class="info-label">Nome</span>
                                <span class="info-value">${safeProfileName}</span>
                            </div>
                        </div>
                        <div class="info-item">
                            <i class="fas fa-envelope"></i>
                            <div class="info-content">
                                <span class="info-label">Email</span>
                                <span class="info-value">${safeProfileEmail}</span>
                            </div>
                        </div>
                        <div class="info-item">
                            <i class="fas fa-phone"></i>
                            <div class="info-content">
                                <span class="info-label">WhatsApp</span>
                                <span class="info-value">${safeProfilePhone}</span>
                            </div>
                        </div>
                        <div class="info-item">
                            <i class="fas fa-map-marker-alt"></i>
                            <div class="info-content">
                                <span class="info-label">Endereço</span>
                                <span class="info-value">${safeBusinessAddress}</span>
                            </div>
                        </div>
                        <div class="info-item">
                            <i class="fas fa-tag"></i>
                            <div class="info-content">
                                <span class="info-label">Categoria</span>
                                <span class="info-value">${safeBusinessCategory}</span>
                            </div>
                        </div>
                        ${safeStoreLink && safeStoreLink !== '#' ? `
                            <div class="info-item">
                                <i class="fas fa-store"></i>
                                <div class="info-content">
                                    <span class="info-label">Loja Virtual</span>
                                    <a href="${safeStoreLink}" target="_blank" class="info-value store-link">${safeStoreLinkText}</a>
                                </div>
                            </div>
                        ` : ''}
                    </div>
                    <p class="merchant-profile-details-hint"><i class="fas fa-info-circle"></i> Para alterar estes dados, use <strong>Editar perfil</strong> no menu abaixo.</p>
                </div>
                `;
            }

            // ===== MENU DO PERFIL (dono): lista em estilo app profissional =====
            if (isOwner) {
                html += `<div class="profile-menu">`;
                if (isOwner && profile.is_admin) {
                    html += `
                        <button type="button" class="profile-menu-item profile-menu-item-accent" onclick="extras.openAdmin()">
                            <span class="profile-menu-item-icon"><i class="fas fa-shield-halved"></i></span>
                            <span class="profile-menu-item-label">Administração (moderação)</span>
                            <i class="fas fa-chevron-right profile-menu-item-arrow"></i>
                        </button>`;
                }
                if (isOwner) {
                    html += `
                        <button type="button" class="profile-menu-item" onclick="window.onb && onb.openGuide()">
                            <span class="profile-menu-item-icon"><i class="fas fa-circle-question"></i></span>
                            <span class="profile-menu-item-label">Guia do app (passo a passo)</span>
                            <i class="fas fa-chevron-right profile-menu-item-arrow"></i>
                        </button>
                        <button type="button" class="profile-menu-item" onclick="ui.navigateTo('favorites'); app.loadFavorites();">
                            <span class="profile-menu-item-icon"><i class="fas fa-bookmark"></i></span>
                            <span class="profile-menu-item-label">Promoções salvas</span>
                            <i class="fas fa-chevron-right profile-menu-item-arrow"></i>
                        </button>`;
                }

                if (isMerchant) {
                    html += `
                    <div class="profile-menu-group">
                        <div class="profile-menu-group-title">Minha loja</div>
                        <button type="button" class="profile-menu-item" onclick="ui.toggleMerchantProfileDetails()">
                            <span class="profile-menu-item-icon"><i class="fas fa-id-card"></i></span>
                            <span class="profile-menu-item-label">Dados da loja e contato</span>
                            <i class="fas fa-chevron-right profile-menu-item-arrow"></i>
                        </button>
                        <button type="button" class="profile-menu-item profile-menu-item-accent" onclick="pagamento.abrirModalUpgrade('plano')">
                            <span class="profile-menu-item-icon"><i class="fas fa-crown"></i></span>
                            <span class="profile-menu-item-label">Meu plano <small class="profile-plan-status" data-plan-status></small></span>
                            <i class="fas fa-chevron-right profile-menu-item-arrow"></i>
                        </button>
                    </div>
                    `;
                }

                // Grupo: Conta
                html += `
                    <div class="profile-menu-group">
                        <div class="profile-menu-group-title">Conta</div>
                        <button type="button" class="profile-menu-item" onclick="app.editProfile()">
                            <span class="profile-menu-item-icon"><i class="fas fa-edit"></i></span>
                            <span class="profile-menu-item-label">Editar perfil</span>
                            <i class="fas fa-chevron-right profile-menu-item-arrow"></i>
                        </button>
                        <button type="button" class="profile-menu-item" onclick="app.openCitySettings()">
                            <span class="profile-menu-item-icon"><i class="fas fa-map-marker-alt"></i></span>
                            <span class="profile-menu-item-label">Definir cidade</span>
                            <i class="fas fa-chevron-right profile-menu-item-arrow"></i>
                        </button>
                `;

                // Grupo: Negócio (comerciante)
                if (isMerchant) {
                    html += `
                        <div class="profile-menu-group-title">Negócio</div>
                        <button type="button" class="profile-menu-item" onclick="app.navigateToPublish()">
                            <span class="profile-menu-item-icon"><i class="fas fa-plus-circle"></i></span>
                            <span class="profile-menu-item-label">Publicar promoção</span>
                            <i class="fas fa-chevron-right profile-menu-item-arrow"></i>
                        </button>
                        <button type="button" class="profile-menu-item" onclick="extras.openMotoboys('store')">
                            <span class="profile-menu-item-icon"><i class="fas fa-motorcycle"></i></span>
                            <span class="profile-menu-item-label">Chamar motoboy</span>
                            <i class="fas fa-chevron-right profile-menu-item-arrow"></i>
                        </button>
                        <button type="button" class="profile-menu-item profile-menu-item-secondary" onclick="app.downgradeToConsumer()">
                            <span class="profile-menu-item-icon"><i class="fas fa-user"></i></span>
                            <span class="profile-menu-item-label">Ser apenas consumidor</span>
                            <i class="fas fa-chevron-right profile-menu-item-arrow"></i>
                        </button>
                    `;
                }

                // Grupo: Consumidor (anunciar negócio)
                if (!isMerchant) {
                    html += `
                        <div class="profile-menu-group-title">Negócio</div>
                        <button type="button" class="profile-menu-item profile-menu-item-accent" onclick="app.upgradeToMerchant()">
                            <span class="profile-menu-item-icon"><i class="fas fa-store"></i></span>
                            <span class="profile-menu-item-label">Anunciar meu negócio</span>
                            <i class="fas fa-chevron-right profile-menu-item-arrow"></i>
                        </button>
                    `;
                }

                // Grupo: Entregas (motoboy ou opção de ser motoboy)
                const isMotoboy = profile.is_motoboy === true;
                if (isMotoboy) {
                    const vehicleLabel = { moto: 'Moto', bike: 'Bike', carro: 'Carro' }[profile.motoboy_vehicle] || 'Motoboy';
                    const available = profile.motoboy_available === true;
                    html += `
                        <div class="profile-menu-group-title">Entregas</div>
                        <div id="motoboy-status-slot"></div>
                        <div class="profile-motoboy-inline">
                            <span class="profile-motoboy-badge"><i class="fas fa-motorcycle"></i> ${_e(vehicleLabel)}</span>
                            <label class="checkbox-label">
                                <input type="checkbox" id="profile-motoboy-available" ${available ? 'checked' : ''} onchange="app.toggleMotoboyAvailable(this.checked)">
                                <span class="checkmark"></span> Disponível agora
                            </label>
                        </div>
                        <button type="button" class="profile-menu-item" onclick="extras.editMotoboyBio()">
                            <span class="profile-menu-item-icon"><i class="fas fa-comment-dots"></i></span>
                            <span class="profile-menu-item-label">Meu recado para clientes</span>
                            <i class="fas fa-chevron-right profile-menu-item-arrow"></i>
                        </button>
                        <button type="button" class="profile-menu-item" onclick="extras.openMotoboys('general')">
                            <span class="profile-menu-item-icon"><i class="fas fa-eye"></i></span>
                            <span class="profile-menu-item-label">Ver lista de motoboys</span>
                            <i class="fas fa-chevron-right profile-menu-item-arrow"></i>
                        </button>
                        <button type="button" class="profile-menu-item profile-menu-item-secondary" onclick="app.deactivateMotoboy()">
                            <span class="profile-menu-item-icon"><i class="fas fa-user"></i></span>
                            <span class="profile-menu-item-label">Parar de ser motoboy</span>
                            <i class="fas fa-chevron-right profile-menu-item-arrow"></i>
                        </button>
                    `;
                } else if (isOwner && !isMerchant) {
                    html += `
                        <div class="profile-menu-group-title">Entregas</div>
                        <button type="button" class="profile-menu-item" onclick="extras.openMotoboys('general')">
                            <span class="profile-menu-item-icon"><i class="fas fa-motorcycle"></i></span>
                            <span class="profile-menu-item-label">Motoboys de Ivaí</span>
                            <i class="fas fa-chevron-right profile-menu-item-arrow"></i>
                        </button>
                        <button type="button" class="profile-menu-item profile-menu-item-accent" onclick="app.openMotoboyVehicleModal()">
                            <span class="profile-menu-item-icon"><i class="fas fa-motorcycle"></i></span>
                            <span class="profile-menu-item-label">Quero ser motoboy</span>
                            <i class="fas fa-chevron-right profile-menu-item-arrow"></i>
                        </button>
                    `;
                }

                // Sair da conta e LGPD (grupo Sessão)
                html += `
                        <div class="profile-menu-group-title">Sessão</div>
                        <button type="button" class="profile-menu-item" onclick="typeof _openDeleteAccountModal==='function'&&_openDeleteAccountModal()">
                            <span class="profile-menu-item-icon" style="color:#dc2626;"><i class="fas fa-trash-can"></i></span>
                            <span class="profile-menu-item-label" style="color:#dc2626;">Solicitar exclusão da conta</span>
                            <i class="fas fa-chevron-right profile-menu-item-arrow"></i>
                        </button>
                        <button type="button" class="profile-menu-item profile-menu-item-danger" onclick="app.logout()">
                            <span class="profile-menu-item-icon"><i class="fas fa-sign-out-alt"></i></span>
                            <span class="profile-menu-item-label">Sair da conta</span>
                            <i class="fas fa-chevron-right profile-menu-item-arrow"></i>
                        </button>
                    </div>
                </div>
                `;
            } else if (isMerchant) {
                // ===== VISITANTE VENDO COMERCIANTE: exibe loja visual =====
                html += this._buildStoreGrid(profile);
            } else {
                // ===== VISITANTE VENDO CONSUMIDOR: mensagem sutil =====
                html += `
                    <div style="text-align: center; margin-top: 20px; padding: 15px; background: #f5f5f5; border-radius: 10px; color: #666;">
                        <i class="fas fa-eye"></i> Você está visualizando o perfil de ${safeName}
                    </div>
                `;
            }

            this.elements.profile.innerHTML = html;
            if (window.extras && isOwner && profile.is_motoboy) extras.renderMotoboyStatus();
            if (window.onb && isOwner) onb.refreshCard();

            // Inicializa o carrinho ao entrar na loja do comerciante
            if (isMerchant && !isOwner) {
                this._initCart(user.id, profile.phone, {
                    lat: profile.latitude, lng: profile.longitude, address: profile.business_address || ''
                });
            }

        } catch (error) {
            console.error('❌ Erro em renderProfile:', error);
            this.elements.profile.innerHTML = `<div class="error-state">Erro ao renderizar perfil: ${(utils.escapeHTML || utils.sanitizeInput)(String(error && error.message || ""))}</div>`;
        }
    },

    /**
     * Renderiza a tela de edição de perfil
     * AGORA COM SUPORTE A LATITUDE/LONGITUDE
     */
    renderEditProfile(user) {
        if (!user || !user.profile) return;

        const profile = user.profile;
        const isMerchant = profile.user_type === 'merchant';

        const avatarPreview = document.getElementById('edit-avatar-preview');
        if (avatarPreview) {
            avatarPreview.src = profile.avatar_url || 'data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'120\' height=\'120\' viewBox=\'0 0 120 120\'%3E%3Crect width=\'120\' height=\'120\' fill=\'%23e2e8f0\'/%3E%3C/svg%3E';
        }

        // Preenche preview da foto de capa
        const coverPreview = document.getElementById('edit-cover-preview');
        if (coverPreview) {
            coverPreview.src = profile.cover_url || '';
        }

        // Exibe/oculta a área de capa conforme tipo de usuário
        const photosEdit = document.getElementById('edit-cover-area');
        if (photosEdit) {
            if (isMerchant) {
                photosEdit.style.display = '';
            } else {
                // Consumidores: mostra avatar sem fundo de capa
                photosEdit.style.height = '0';
                photosEdit.style.overflow = 'hidden';
                photosEdit.style.marginBottom = '80px';
                const avatarEdit = document.getElementById('edit-avatar-area');
                if (avatarEdit) {
                    avatarEdit.style.bottom = '-70px';
                }
            }
        }

        document.getElementById('edit-name').value = profile.name || '';
        document.getElementById('edit-email').value = profile.email || '';
        document.getElementById('edit-phone').value = profile.phone || '';

        const merchantFields = document.getElementById('edit-merchant-fields');
        if (isMerchant) {
            merchantFields.classList.remove('hidden');
            
            document.getElementById('edit-business-name').value = profile.business_name || '';
            document.getElementById('edit-business-address').value = profile.business_address || '';
            document.getElementById('edit-business-category').value = profile.business_category || '';
            document.getElementById('edit-business-store-link').value = profile.business_store_link || '';
            
            // ========== Informações customizadas da loja ==========
            let existingInfoSection = document.getElementById('store-info-editor');
            if (!existingInfoSection) {
                existingInfoSection = document.createElement('div');
                existingInfoSection.id = 'store-info-editor';
                existingInfoSection.className = 'form-group';
                existingInfoSection.innerHTML = `
                    <label style="display:flex;align-items:center;justify-content:space-between;">
                        <span>Informações da loja</span>
                        <button type="button" id="btn-add-store-info" class="store-info-add-btn">
                            <i class="fas fa-plus"></i> Adicionar
                        </button>
                    </label>
                    <div id="store-info-list" class="store-info-list"></div>
                    <p class="field-note">Adicione informações relevantes para seus clientes: horário, entrega, agendamento, etc.</p>
                `;
                merchantFields.appendChild(existingInfoSection);
            }

            const STORE_INFO_ICONS = [
                { value: 'fas fa-clock',            label: 'Horário' },
                { value: 'fas fa-motorcycle',        label: 'Entrega' },
                { value: 'fas fa-wallet',            label: 'Taxa de entrega' },
                { value: 'fas fa-receipt',           label: 'Pedido mínimo' },
                { value: 'fas fa-store',             label: 'Status da loja' },
                { value: 'fas fa-calendar-alt',      label: 'Agendamento' },
                { value: 'fas fa-handshake',         label: 'Atendimento' },
                { value: 'fas fa-phone',             label: 'Telefone' },
                { value: 'fas fa-map-marker-alt',    label: 'Localização' },
                { value: 'fas fa-tag',               label: 'Preço / Condição' },
                { value: 'fas fa-star',              label: 'Destaque' },
                { value: 'fas fa-truck',             label: 'Frete' },
                { value: 'fas fa-box',               label: 'Produto' },
                { value: 'fas fa-bolt',              label: 'Promoção' },
                { value: 'fas fa-info-circle',       label: 'Informação' },
                { value: 'fas fa-cut',               label: 'Serviço' },
                { value: 'fas fa-utensils',          label: 'Alimentação' },
                { value: 'fas fa-tshirt',            label: 'Moda' },
                { value: 'fas fa-tools',             label: 'Manutenção' },
                { value: 'fas fa-heartbeat',         label: 'Saúde' },
            ];

            const iconSelectHtml = `<select class="store-info-icon-select">
                ${STORE_INFO_ICONS.map(i => `<option value="${i.value}">${i.label}</option>`).join('')}
            </select>`;

            const renderStoreInfoItem = (item = {}) => {
                const el = document.createElement('div');
                el.className = 'store-info-item-row';
                el.innerHTML = `
                    ${iconSelectHtml}
                    <input type="text" class="store-info-label-input" placeholder="Rótulo (ex: Horário)" maxlength="40" value="${(item.label || '').replace(/"/g, '&quot;')}">
                    <input type="text" class="store-info-value-input" placeholder="Valor (ex: Seg-Sex 8h-18h)" maxlength="80" value="${(item.value || '').replace(/"/g, '&quot;')}">
                    <button type="button" class="store-info-remove-btn" title="Remover"><i class="fas fa-trash"></i></button>
                `;
                el.querySelector('.store-info-icon-select').value = item.icon || 'fas fa-info-circle';
                el.querySelector('.store-info-remove-btn').addEventListener('click', () => el.remove());
                return el;
            };

            const storeInfoList = document.getElementById('store-info-list');
            storeInfoList.innerHTML = '';
            let currentInfoItems = [];
            try {
                const raw = profile.store_info;
                if (Array.isArray(raw)) currentInfoItems = raw;
                else if (typeof raw === 'string' && raw.trim()) currentInfoItems = JSON.parse(raw);
            } catch (_) { currentInfoItems = []; }
            currentInfoItems.forEach(item => storeInfoList.appendChild(renderStoreInfoItem(item)));

            document.getElementById('btn-add-store-info').onclick = () => {
                storeInfoList.appendChild(renderStoreInfoItem());
            };
            // =================================================================

            // ========== NOVO: Campos hidden para latitude/longitude ==========
            // Verifica se já existem, se não, cria e insere no formulário
            let latField = document.getElementById('edit-business-latitude');
            let lngField = document.getElementById('edit-business-longitude');
            
            if (!latField) {
                latField = document.createElement('input');
                latField.type = 'hidden';
                latField.id = 'edit-business-latitude';
                latField.name = 'latitude';
                document.getElementById('edit-profile-form').appendChild(latField);
            }
            if (!lngField) {
                lngField = document.createElement('input');
                lngField.type = 'hidden';
                lngField.id = 'edit-business-longitude';
                lngField.name = 'longitude';
                document.getElementById('edit-profile-form').appendChild(lngField);
            }
            
            // Preenche com os valores atuais (se houver)
            latField.value = profile.latitude || '';
            lngField.value = profile.longitude || '';
            // =================================================================
            
        } else {
            merchantFields.classList.add('hidden');
        }
    },

    /**
     * Renderiza visualizador de story
     */
    renderStoryViewer(story) {
        this.renderStorySequence([story]);
    },

    /**
     * Atualiza contador de curtidas na UI
     */
    updateLikeCount(promoId, count, isLiked) {
        const sel = `.promo-card[data-id="${CSS && CSS.escape ? CSS.escape(String(promoId)) : promoId}"]`;
        document.querySelectorAll(sel).forEach(card => {
            const btn = card.querySelector('.action-btn-like') || card.querySelector('.action-group .action-btn:first-child');
            if (!btn) return;
            const icon = btn.querySelector('i');
            const span = btn.querySelector('span');
            btn.classList.toggle('active', isLiked);
            if (icon) icon.className = isLiked ? 'fas fa-fire fire-on' : 'fas fa-fire fire-off';
            if (span) span.textContent = count;
        });
    },

    /**
     * Atualiza estado de favorito na UI
     */
    updateFavoriteState(promoId, isFavorited) {
        const sel = `.promo-card[data-id="${CSS && CSS.escape ? CSS.escape(String(promoId)) : promoId}"]`;
        document.querySelectorAll(sel).forEach(card => {
            const btn = card.querySelector('.action-btn-favorite');
            if (!btn) return;
            const icon = btn.querySelector('i');
            btn.classList.toggle('active', isFavorited);
            if (icon) icon.className = isFavorited ? 'fas fa-bookmark' : 'far fa-bookmark';
        });
    },

    // ==================== FUNÇÕES PARA O MAPA ====================

    /**
     * Renderiza a lista de promoções no mapa
     */
    renderMapPromoList(promotions) {
        const container = this.elements.mapList;
        if (!container) return;

        if (!promotions || promotions.length === 0) {
            container.innerHTML = `
                <div class="empty-state">
                    <i class="fas fa-map-marked-alt"></i>
                    <p>Nenhuma promoção com localização encontrada</p>
                </div>
            `;
            return;
        }

        let html = '<h3>Promoções próximas</h3>';
        
        promotions.forEach(promo => {
            const imageUrl = promo.image_url || '';
            const storeName = promo.author?.business_name || promo.author?.name || 'Comerciante';
            const price = utils.formatCurrency(promo.new_price);
            
            html += `
                <div class="map-promo-item" data-promo-id="${_e(promo.id)}" onclick="app.openPromoFromMap(${_js(promo.id)})">
                    <img src="${_u(imageUrl)}" 
                         alt="${_e(promo.title)}" 
                         class="map-promo-image"
                         loading="lazy"
                         onerror="this.src='data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'70\' height=\'70\' viewBox=\'0 0 70 70\'%3E%3Crect width=\'70\' height=\'70\' fill=\'%23cccccc\'/%3E%3Ctext x=\'35\' y=\'35\' text-anchor=\'middle\' dy=\'.3em\' fill=\'%23999\' font-size=\'12\' font-family=\'Arial\'%3E📷%3C/text%3E%3C/svg%3E'">
                    <div class="map-promo-info">
                        <h4>${_e(promo.title)}</h4>
                        <div class="map-promo-store">${_e(storeName)}</div>
                        <div class="map-promo-price">${price}</div>
                    </div>
                </div>
            `;
        });

        container.innerHTML = html;
    },

    // ==================== ENTREGAS ====================

    renderDeliveryRequestScreen(promo, merchant) {
        const summaryEl = document.getElementById('delivery-request-promo-summary');
        const feeEl = document.getElementById('delivery-fee-summary');
        if (!summaryEl || !feeEl) return;

        // Limpa campos do pedido anterior
        const addressInput = document.getElementById('delivery-address');
        const notesInput = document.getElementById('delivery-notes');
        const changeForInput = document.getElementById('delivery-change-for');
        const trocoGroup = document.getElementById('troco-group');
        if (addressInput) addressInput.value = '';
        if (notesInput) notesInput.value = '';
        if (changeForInput) changeForInput.value = '';
        if (trocoGroup) trocoGroup.classList.add('hidden');
        document.querySelectorAll('input[name="payment_method"]').forEach(r => r.checked = false);

        // Reseta a seção de localização ao abrir nova tela
        document.getElementById('gps-location-preview')?.classList.add('hidden');
        document.getElementById('manual-address-input')?.classList.add('hidden');
        const gpsAddrSpan = document.getElementById('gps-preview-address');
        const gpsLink = document.getElementById('gps-preview-link');
        if (gpsAddrSpan) gpsAddrSpan.textContent = 'Obtendo endereço...';
        if (gpsLink) gpsLink.href = '#';

        const price = utils.formatCurrency(promo.new_price);
        summaryEl.innerHTML = `
            <div class="delivery-promo-summary">
                <img src="${_u(promo.image_url || '')}" alt="${_e(promo.title)}" loading="lazy" onerror="this.style.display='none'">
                <div>
                    <strong>${_e(promo.title)}</strong>
                    <p>${price}</p>
                </div>
            </div>
        `;
        feeEl.innerHTML = '<p class="delivery-fee-note">Preencha o endereço para ver a taxa de entrega.</p>';
        const phoneInput = document.getElementById('delivery-client-phone');
        const nameInput = document.getElementById('delivery-client-name');
        if (auth.currentUser && auth.currentUser.profile) {
            if (nameInput) nameInput.value = auth.currentUser.profile.name || '';
            if (phoneInput) phoneInput.value = auth.currentUser.profile.phone || '';
        }
    },

    renderMerchantOtherPromos(promos, currentItems) {
        const section = document.getElementById('merchant-other-promos-section');
        const el = document.getElementById('merchant-other-promos-list');
        if (!section || !el) return;
        if (!promos || promos.length === 0) {
            section.classList.add('hidden');
            return;
        }
        section.classList.remove('hidden');
        // IDs já adicionados (exceto item principal). Formato: "promotion:123" / "highlight:uuid"
        const addedIds = new Set(
            currentItems
                .filter(i => !i.isMain)
                .map(i => String(i.extraKey || i.promoId))
        );
        el.innerHTML = promos.map(p => {
            const sourceType = p.extraType === 'highlight' ? 'highlight' : 'promotion';
            const itemKey = `${sourceType}:${p.id}`;
            const inCart = addedIds.has(itemKey);
            const qty = currentItems.find(i => String(i.extraKey || i.promoId) === itemKey)?.qty || 0;
            const priceNum = parseFloat(p.new_price);
            const canAdd = p.canAdd !== false && Number.isFinite(priceNum) && priceNum > 0;
            const promoJson = _e(JSON.stringify(p));
            const keyEsc = itemKey.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
            const imgHtml = p.image_url
                ? `<img src="${_u(p.image_url)}" alt="${_e(p.title)}" onerror="this.style.display='none'">`
                : `<div class="other-promo-no-img"><i class="fas fa-${sourceType === 'highlight' ? 'star' : 'tag'}"></i></div>`;
            const addControl = !canAdd
                ? `<span class="other-promo-disabled">Sob consulta</span>`
                : inCart
                ? `<div class="other-promo-qty-ctrl">
                       <button type="button" class="other-qty-btn minus" onclick="event.stopPropagation(); app.removeOneExtraDeliveryItem(${_js(itemKey)})">
                           <i class="fas fa-minus"></i>
                       </button>
                       <span class="other-promo-qty-val">${qty}</span>
                       <button type="button" class="other-qty-btn plus" onclick="event.stopPropagation(); app.addExtraDeliveryItem(${promoJson})">
                           <i class="fas fa-plus"></i>
                       </button>
                   </div>`
                : `<span class="other-promo-plus"><i class="fas fa-plus"></i></span>`;
            const badge = sourceType === 'highlight'
                ? '<span class="other-promo-badge">Destaque</span>'
                : '';
            return `
                <div class="other-promo-card ${inCart ? 'in-cart' : ''} ${!canAdd ? 'disabled' : ''}" ${canAdd ? `onclick="app.addExtraDeliveryItem(${promoJson})"` : ''}>
                    <div class="other-promo-img">${imgHtml}</div>
                    <div class="other-promo-info">
                        ${badge}
                        <span class="other-promo-name">${utils.sanitizeInput(p.title)}</span>
                        <div class="other-promo-bottom">
                            <span class="other-promo-price ${!canAdd ? 'muted' : ''}">${canAdd ? utils.formatCurrency(priceNum) : 'Sob consulta'}</span>
                            <div class="other-promo-add">${addControl}</div>
                        </div>
                    </div>
                </div>
            `;
        }).join('');
    },

    renderOrderItemsList(items, onRemove) {
        const el = document.getElementById('order-items-list');
        if (!el) return;
        el.innerHTML = items.map((item, idx) => {
            const lineTotal = utils.formatCurrency(item.qty * item.unitPrice);
            const qtyControls = item.isMain
                ? `<div class="item-qty-ctrl">
                       <button type="button" class="qty-btn" onclick="app.updateMainItemQty(${item.qty - 1})"><i class="fas fa-minus"></i></button>
                       <span class="qty-val">${item.qty}</span>
                       <button type="button" class="qty-btn" onclick="app.updateMainItemQty(${item.qty + 1})"><i class="fas fa-plus"></i></button>
                   </div>`
                : `<button type="button" class="item-remove-btn" onclick="app.removeDeliveryItem(${idx})"><i class="fas fa-trash"></i></button>`;
            return `
                <div class="order-item-row ${item.isMain ? 'main-item' : ''}">
                    <div class="order-item-info">
                        <span class="order-item-name">${utils.sanitizeInput(item.name)}</span>
                        <span class="order-item-price">${utils.formatCurrency(item.unitPrice)} un. · <strong>${lineTotal}</strong></span>
                    </div>
                    ${qtyControls}
                </div>
            `;
        }).join('');
    },

    updateDeliveryFeeSummary(promoTotal, deliveryFee, total, km) {
        const feeEl = document.getElementById('delivery-fee-summary');
        if (!feeEl) return;
        const distLabel = (km != null && km > 0)
            ? `<span class="delivery-distance-label">${km.toFixed(1)} km</span>`
            : '';
        feeEl.innerHTML = `
            <div class="delivery-fee-line"><span>Produto</span><span>${utils.formatCurrency(promoTotal)}</span></div>
            <div class="delivery-fee-line"><span>Taxa de entrega ${distLabel}</span><span>${utils.formatCurrency(deliveryFee)}</span></div>
            <div class="delivery-fee-line total"><span>Total</span><span>${utils.formatCurrency(total)}</span></div>
        `;
    },

    // ==================== NOTIFICAÇÕES ====================

    updateNotificationsBadge(unreadCount) {
        if (!this.elements.notificationsBadge) return;
        const count = Number(unreadCount || 0);
        this.elements.notificationsBadge.textContent = String(count);
        this.elements.notificationsBadge.classList.toggle('hidden', count <= 0);
    },

    openNotificationsModal() {
        document.getElementById('notifications-modal')?.classList.remove('hidden');
        if (window.pcPush) pcPush.renderOptin();
    },

    closeNotificationsModal() {
        document.getElementById('notifications-modal')?.classList.add('hidden');
    },

    /** Remove o destaque azul (não lida) do item da notificação no DOM. */
    markNotificationAsReadInList(notificationId) {
        const item = document.querySelector(`.notification-item[data-notification-id="${notificationId}"]`);
        if (!item) return;
        item.classList.remove('unread');
        item.querySelector('.notif-icon-circle')?.classList.remove('unread');
        const statusSpan = item.querySelector('.notification-read-status');
        if (statusSpan) { statusSpan.textContent = ''; statusSpan.className = 'notification-read-status notif-read'; }
        this.syncMarkAllButton();
    },

    /** "Marcar todas como lidas" fica apagado quando não há notificação nova. */
    syncMarkAllButton() {
        const btn = document.getElementById('notifications-mark-all-read');
        if (!btn) return;
        const has = !!document.querySelector('#notifications-list .notification-item.unread');
        btn.classList.toggle('is-idle', !has);
        btn.setAttribute('aria-disabled', has ? 'false' : 'true');
    },

    renderNotifications(list) {
        const el = document.getElementById('notifications-list');
        if (!el) return;
        if (!list || list.length === 0) {
            el.innerHTML = '<div class="empty-state"><i class="fas fa-bell"></i><p>Nenhuma notificação</p></div>';
            this.syncMarkAllButton();
            return;
        }
        requestAnimationFrame(() => this.syncMarkAllButton());
        el.innerHTML = list.map(n => {
            const created = n.created_at ? utils.formatDate(n.created_at) : '';
            const unreadClass = n.is_read ? '' : 'unread';
            const actionUrl = n.action_url || '';
            const nid = _js(n.id);
            const nurl = _js(actionUrl);
            const action = actionUrl ? `
                <div class="notification-action">
                    <button type="button" class="notif-action-btn" onclick="event.stopPropagation(); app.openNotificationAction(${nid}, ${nurl})">
                        <i class="fas fa-arrow-right"></i> ${utils.sanitizeInput(n.action_label || 'Abrir')}
                    </button>
                </div>
            ` : '';
            return `
                <div class="notification-item ${unreadClass}" data-notification-id="${_e(n.id)}" onclick="app.openNotificationAction(${nid}, ${nurl})">
                    <div class="notif-icon-col">
                        <span class="notif-icon-circle ${unreadClass}"><i class="fas fa-bell"></i></span>
                    </div>
                    <div class="notif-content-col">
                        <div class="notification-title">${utils.sanitizeInput(n.title || '')}</div>
                        <div class="notification-message">${utils.sanitizeInput(n.message || '')}</div>
                        <div class="notification-meta">
                            <span class="notif-time-label">${_e(created)}</span>
                            <span class="notification-read-status ${n.is_read ? 'notif-read' : 'notif-unread-tag'}">${n.is_read ? '' : 'Nova'}</span>
                        </div>
                        ${action}
                    </div>
                </div>
            `;
        }).join('');
    },

    renderMotoboyAvailable(list) {
        const el = document.getElementById('motoboy-available-list');
        if (!el) return;
        if (!list || list.length === 0) {
            el.innerHTML = '<div class="empty-state"><i class="fas fa-inbox"></i><p>Nenhuma entrega disponível</p></div>';
            return;
        }
        el.innerHTML = list.map(d => {
            const merchant = d.merchant || {};
            const pickupLat = d.pickup_lat;
            const pickupLng = d.pickup_lng;
            const deliveryLat = d.delivery_lat;
            const deliveryLng = d.delivery_lng;
            const km = (pickupLat && pickupLng && deliveryLat && deliveryLng)
                ? utils.getDistanceKm(pickupLat, pickupLng, deliveryLat, deliveryLng)
                : null;
            const distHtml = km != null
                ? `<p><i class="fas fa-road"></i> Distância estimada: <strong>${km.toFixed(1)} km</strong></p>`
                : '';
            return `
                <div class="delivery-card available" data-delivery-id="${_e(d.id)}">
                    <h4>${_e(d.promotion?.title || 'Promoção')}</h4>
                    <p><i class="fas fa-store"></i> ${_e(merchant.business_name || merchant.name || '')}</p>
                    <p><i class="fas fa-map-marker-alt"></i> Retirada: ${this.formatPickupAddress(d.pickup_address || merchant.business_address, d.pickup_lat || merchant.latitude, d.pickup_lng || merchant.longitude)}</p>
                    <p><i class="fas fa-map-pin"></i> Entrega: ${this.formatDeliveryAddress(d.delivery_address)}</p>
                    ${distHtml}
                    <p class="delivery-fee"><i class="fas fa-tag"></i> Taxa de entrega: <strong>${utils.formatCurrency(parseFloat(d.delivery_fee || 0))}</strong></p>
                    <button type="button" class="btn btn-primary btn-block" onclick="app.acceptDeliveryAsMotoboy(${_js(d.id)})">
                        <i class="fas fa-motorcycle"></i> Aceitar entrega
                    </button>
                </div>
            `;
        }).join('');
    },

    renderMotoboyInProgress(list) {
        const el = document.getElementById('motoboy-in-progress-list');
        if (!el) return;
        if (!list || list.length === 0) {
            el.innerHTML = '<div class="empty-state"><i class="fas fa-box-open"></i><p>Nenhuma entrega em andamento</p></div>';
            return;
        }
        el.innerHTML = list.map(d => {
            const statusLabel = { waiting_motoboy: 'Aceita', picked_up: 'Pegou', in_delivery: 'A caminho' }[d.status] || d.status;
            return `
                <div class="delivery-card in-progress" data-delivery-id="${_e(d.id)}">
                    <h4>${_e(d.promotion?.title || 'Promoção')}</h4>
                    <p><strong>Status:</strong> ${_e(statusLabel)}</p>
                    <p>${this.formatDeliveryAddress(d.delivery_address)}</p>
                    <button type="button" class="btn btn-primary btn-block" onclick="app.openDeliveryDetail(${_js(d.id)})">Ver detalhes</button>
                </div>
            `;
        }).join('');
    },

    renderMotoboyHistory(list) {
        const el = document.getElementById('motoboy-history-list');
        if (!el) return;
        if (!list || list.length === 0) {
            el.innerHTML = '<div class="empty-state"><i class="fas fa-history"></i><p>Nenhuma entrega realizada</p></div>';
            return;
        }
        el.innerHTML = list.map(d => {
            return `
                <div class="delivery-card history">
                    <h4>${_e(d.promotion?.title || 'Promoção')}</h4>
                    <p>${utils.formatRelativeTime(d.updated_at)} · ${utils.formatCurrency(parseFloat(d.delivery_fee))}</p>
                </div>
            `;
        }).join('');
    },

    renderMyDeliveries(list) {
        const el = document.getElementById('my-deliveries-list');
        if (!el) return;
        if (!list || list.length === 0) {
            el.innerHTML = '<div class="empty-state"><i class="fas fa-box"></i><p>Nenhum pedido com entrega</p></div>';
            return;
        }
        const statusLabels = {
            pending_merchant: 'Aguardando comerciante',
            accepted_merchant: 'Aguardando motoboy',
            waiting_motoboy: 'Motoboy a caminho da loja',
            rejected_merchant: 'Recusado',
            picked_up: 'Motoboy pegou',
            in_delivery: 'A caminho',
            delivered: 'Entregue',
            cancelled: 'Cancelado'
        };
        el.innerHTML = list.map(d => {
            const status = statusLabels[d.status] || d.status;
            const canTrack = ['picked_up', 'in_delivery'].includes(d.status);

            // Extrai bloco de itens do campo notes se existir
            const notes = d.notes || '';
            const itemsMatch = notes.match(/--- Itens do pedido ---\n([\s\S]*?)\n-----------------------/);
            let itemsHtml = '';
            if (itemsMatch) {
                const lines = itemsMatch[1].split('\n').filter(Boolean);
                itemsHtml = `<div class="client-order-items">${lines.map(l => `<span>${utils.sanitizeInput(l)}</span>`).join('')}</div>`;
            }

            return `
                <div class="merchant-order-card" data-delivery-id="${_e(d.id)}">
                    <div class="merchant-order-header">
                        <strong>${_e(d.promotion?.title || 'Promoção')}</strong>
                        <span class="order-status ${_e(d.status)}">${_e(status)}</span>
                    </div>
                    <p><i class="fas fa-store"></i> ${_e(d.merchant?.business_name || d.merchant?.name || 'Comerciante')}</p>
                    ${itemsHtml}
                    <p><i class="fas fa-tag"></i> Total: <strong>${utils.formatCurrency(parseFloat(d.total))}</strong></p>
                    ${canTrack ? `<button type="button" class="btn btn-primary btn-block" onclick="app.openDeliveryTracking(${_js(d.id)})">Acompanhar entrega</button>` : ''}
                </div>
            `;
        }).join('');
    },

    renderMerchantOrders(list) {
        const el = document.getElementById('merchant-orders-list');
        if (!el) return;
        if (!list || list.length === 0) {
            el.innerHTML = '<div class="empty-state"><i class="fas fa-shopping-bag"></i><p>Nenhum pedido de entrega</p></div>';
            return;
        }
        const statusLabels = {
            pending_merchant: 'Aguardando sua resposta',
            accepted_merchant: 'Aguardando motoboy',
            waiting_motoboy: 'Motoboy a caminho da loja',
            rejected_merchant: 'Recusado',
            picked_up: 'Motoboy pegou',
            in_delivery: 'A caminho',
            delivered: 'Entregue',
            cancelled: 'Cancelado'
        };
        const paymentLabels = { dinheiro: 'Dinheiro', cartao: 'Cartão', pix: 'Pix' };
        const paymentIcons  = { dinheiro: 'fa-money-bill-wave', cartao: 'fa-credit-card', pix: 'fa-qrcode' };

        el.innerHTML = list.map(d => {
            const status = statusLabels[d.status] || d.status;
            const canRespond = d.status === 'pending_merchant';

            // Tenta ler payment_method da coluna; se null, extrai do campo notes (fallback)
            let pmKey = d.payment_method || null;
            let changeFor = d.change_for ? parseFloat(d.change_for) : null;
            let notesClean = d.notes || '';
            if (!pmKey && notesClean) {
                const match = notesClean.match(/^\[Pagamento:\s*(Dinheiro|Cartão|Pix)(?:\s*\(troco p\/ R\$([\d.]+)\))?\]\s*/i);
                if (match) {
                    const labelMap = { 'dinheiro': 'dinheiro', 'cartão': 'cartao', 'pix': 'pix' };
                    pmKey = labelMap[match[1].toLowerCase()] || null;
                    if (match[2]) changeFor = parseFloat(match[2]);
                    notesClean = notesClean.replace(match[0], '').trim();
                }
            }

            const pmLabel = pmKey ? (paymentLabels[pmKey] || pmKey) : null;
            const pmIcon  = pmKey ? (paymentIcons[pmKey]  || 'fa-wallet') : null;
            const trocoHtml = (pmKey === 'dinheiro' && changeFor)
                ? `<span class="troco-info"> · Troco para ${utils.formatCurrency(changeFor)}</span>`
                : '';
            const paymentHtml = pmLabel
                ? `<p><span class="payment-method-badge ${_e(pmKey)}"><i class="fas ${_e(pmIcon)}"></i> ${_e(pmLabel)}</span>${trocoHtml}</p>`
                : `<p><span class="payment-method-badge" style="background:#f3f4f6;color:#6b7280;border-color:#e5e7eb"><i class="fas fa-wallet"></i> Pagamento não informado</span></p>`;

            // WhatsApp do cliente
            const clientPhone = (d.client?.phone || d.client_phone || '').replace(/\D/g, '');
            const clientName  = d.client?.name || d.client_name || 'Cliente';
            const promoTitle  = d.promotion?.title || 'promoção';
            const waText = encodeURIComponent(
                `Olá ${clientName}! Vi seu pedido de "${promoTitle}" no Menu da Cidade. Podemos combinar os detalhes da entrega?`
            );
            const clientWa = (utils.normalizeWhatsAppNumber && utils.normalizeWhatsAppNumber(clientPhone)) || (clientPhone.startsWith('55') ? clientPhone : '55' + clientPhone);
            const waHtml = clientPhone
                ? `<a href="https://wa.me/${_e(clientWa)}?text=${waText}" target="_blank" rel="noopener noreferrer" class="btn btn-whatsapp btn-block">
                       <i class="fab fa-whatsapp"></i> Falar com o cliente
                   </a>`
                : '';

            // Observações limpas (sem o prefixo de pagamento)
            const notesHtml = notesClean
                ? `<p class="order-notes"><i class="fas fa-comment-dots"></i> ${_e(notesClean)}</p>`
                : '';

            return `
                <div class="merchant-order-card" data-delivery-id="${_e(d.id)}">
                    <div class="merchant-order-header">
                        <strong>${_e(promoTitle)}</strong>
                        <span class="order-status ${_e(d.status)}">${_e(status)}</span>
                    </div>
                    <p><i class="fas fa-user"></i> <strong>${_e(clientName)}</strong> · ${clientPhone ? `(${_e(d.client?.phone || d.client_phone)})` : 'sem telefone'}</p>
                    <p><i class="fas fa-map-pin"></i> ${this.formatDeliveryAddress(d.delivery_address)}</p>
                    <p><i class="fas fa-tag"></i> Total: <strong>${utils.formatCurrency(parseFloat(d.total))}</strong></p>
                    ${paymentHtml}
                    ${notesHtml}
                    ${waHtml}
                    ${canRespond ? `
                        <div class="merchant-order-actions">
                            <button type="button" class="btn btn-primary" onclick="app.merchantAcceptDelivery(${_js(d.id)})">Aceitar</button>
                            <button type="button" class="btn btn-secondary" onclick="app.merchantRejectDelivery(${_js(d.id)})">Recusar</button>
                        </div>
                    ` : ''}
                    ${['picked_up', 'in_delivery'].includes(d.status) ? `
                        <button type="button" class="btn btn-secondary btn-block" onclick="app.openDeliveryTracking(${_js(d.id)})">Acompanhar entrega</button>
                    ` : ''}
                </div>
            `;
        }).join('');
    },

    renderDeliveryTracking(delivery, locations) {
        const statusEl = document.getElementById('delivery-tracking-status');
        const detailsEl = document.getElementById('delivery-tracking-details');
        if (!statusEl || !detailsEl) return;
        const statusLabels = { waiting_motoboy: 'Motoboy a caminho da loja', picked_up: 'Pegou o pedido', in_delivery: 'A caminho', delivered: 'Entregue' };
        statusEl.innerHTML = `<p class="tracking-status">${_e(statusLabels[delivery.status] || delivery.status)}</p>`;
        detailsEl.innerHTML = `
            <p><strong>Retirada:</strong> ${this.formatPickupAddress(delivery.pickup_address, delivery.pickup_lat, delivery.pickup_lng)}</p>
            <p><strong>Entrega:</strong> ${this.formatDeliveryAddress(delivery.delivery_address)}</p>
        `;
    },

    renderDeliveryDetail(delivery) {
        const contentEl = document.getElementById('delivery-detail-content');
        const actionsEl = document.getElementById('delivery-detail-actions');
        if (!contentEl || !actionsEl) return;
        const promo = delivery.promotion || {};
        const client = delivery.client || {};
        const merchant = delivery.merchant || {};
        const paymentLabels = { dinheiro: 'Dinheiro', cartao: 'Cartão na entrega', pix: 'Pix na entrega' };
        const paymentIcons  = { dinheiro: 'fa-money-bill-wave', cartao: 'fa-credit-card', pix: 'fa-qrcode' };

        // Lê payment_method direto; se nulo, extrai do campo notes como fallback
        let pmKey = delivery.payment_method || null;
        let changeFor = delivery.change_for || null;
        if (!pmKey && delivery.notes) {
            const pmMatch = delivery.notes.match(/\[Pagamento:\s*(Dinheiro|Cart[aã]o|Pix)/i);
            if (pmMatch) {
                const raw = pmMatch[1].toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
                pmKey = raw === 'cartao' ? 'cartao' : raw === 'pix' ? 'pix' : 'dinheiro';
            }
            if (!changeFor && pmKey === 'dinheiro') {
                const trocoMatch = delivery.notes.match(/troco p\/ R\$(\d+[.,]\d{2})/i);
                if (trocoMatch) changeFor = parseFloat(trocoMatch[1].replace(',', '.'));
            }
        }

        const pmLabel = pmKey ? (paymentLabels[pmKey] || pmKey) : 'Não informado';
        const pmIcon  = pmKey ? (paymentIcons[pmKey]  || 'fa-wallet') : 'fa-wallet';
        const trocoHtml = (pmKey === 'dinheiro' && changeFor)
            ? `<br><small class="troco-info">Troco para ${utils.formatCurrency(parseFloat(changeFor))}</small>`
            : '';
        const pickupLat = delivery.pickup_lat || merchant.latitude || null;
        const pickupLng = delivery.pickup_lng || merchant.longitude || null;
        const pickupAddr = merchant.business_address || delivery.pickup_address || null;

        contentEl.innerHTML = `
            <div class="delivery-detail-card">
                <h4>${_e(promo.title || 'Promoção')}</h4>
                <p><i class="fas fa-store"></i> Retirar em: ${this.formatPickupAddress(pickupAddr, pickupLat, pickupLng)}</p>
                <p><i class="fas fa-map-pin"></i> Entregar em: ${this.formatDeliveryAddress(delivery.delivery_address)}</p>
                <p><i class="fas fa-user"></i> ${_e(client.name || delivery.client_name || '')} · ${_e(client.phone || delivery.client_phone || '')}</p>
                <p><i class="fas ${pmIcon}"></i> Pagamento: <span class="payment-method-badge ${_e(pmKey || '')}">${_e(pmLabel)}</span>${trocoHtml}</p>
            </div>
        `;
        const nextStatus = { waiting_motoboy: 'picked_up', picked_up: 'in_delivery', in_delivery: 'delivered' }[delivery.status];
        let actionsHtml = '';
        if (delivery.status === 'waiting_motoboy') {
            actionsHtml += '<button type="button" class="btn btn-primary btn-block" onclick="app.updateDeliveryStatusAndRefresh(\'picked_up\')"><i class="fas fa-box"></i> Sai para entrega</button>';
        }
        if (delivery.status === 'picked_up') {
            actionsHtml += '<button type="button" class="btn btn-primary btn-block" onclick="app.updateDeliveryStatusAndRefresh(\'in_delivery\')"><i class="fas fa-motorcycle"></i> A caminho do cliente</button>';
        }
        if (delivery.status === 'in_delivery') {
            actionsHtml += '<button type="button" class="btn btn-primary btn-block" onclick="app.updateDeliveryStatusAndRefresh(\'delivered\')"><i class="fas fa-check"></i> Marcar como entregue</button>';
        }
        if (['picked_up', 'in_delivery'].includes(delivery.status)) {
            actionsHtml += '<button type="button" class="btn btn-secondary btn-block" id="btn-share-location"><i class="fas fa-location-crosshairs"></i> Compartilhar localização</button>';
        }
        actionsEl.innerHTML = actionsHtml;
    },

    // =====================================================================
    // LOJA VISUAL DO COMERCIANTE — grid de produtos + carrinho local
    // =====================================================================

    _cart: { merchantId: null, merchantPhone: null, items: [] },

    _buildStoreGrid(profile, options = {}) {
        const ownerView = options.ownerView === true;
        this._productInfo = {};
        const promos = profile.promotions || [];
        const highlights = profile.store_highlights || [];
        const ph = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='200' height='200'%3E%3Crect width='200' height='200' fill='%23eef2f7'/%3E%3C/svg%3E";

        const promoInner = promos.length > 0
            ? promos.map(p => this._createPromoRailCard(p, ph, ownerView)).join('')
            : `<div class="store-rail-empty">${ownerView ? 'Nenhuma promoção ativa. Publique a primeira.' : 'Nenhuma oferta ativa no momento.'}</div>`;

        const cats = profile.store_categories || [];
        this._sfState = { cat: 'all', q: '', tab: 'all' };
        this._sfCatNames = {};
        cats.forEach(c => { this._sfCatNames[String(c.id)] = c.name; });
        this._sfOwnerView = ownerView;
        const highlightsBlock = this._buildHighlightsSection(highlights, ph, ownerView, cats);
        const catsRail = this._buildStoreCatsRail(cats, highlights, ownerView);
        const total = promos.length + highlights.length;

        const toolbar = total > 0 ? `
            <div class="sf-toolbar">
                <label class="sf-search">
                    <i class="fas fa-magnifying-glass" aria-hidden="true"></i>
                    <input type="search" placeholder="Buscar produtos" aria-label="Buscar produtos nesta loja" oninput="ui.storeFilter(this.value)">
                </label>
                <div class="sf-tabs" role="tablist">
                    <button type="button" class="sf-tab is-active" data-tab="all" onclick="ui.storeTab('all')">Todos <span>${total}</span></button>
                    <button type="button" class="sf-tab" data-tab="promos" onclick="ui.storeTab('promos')">Ofertas <span>${promos.length}</span></button>
                    <button type="button" class="sf-tab" data-tab="highlights" onclick="ui.storeTab('highlights')">Produtos <span>${highlights.length}</span></button>
                </div>
            </div>` : '';

        const wrapClass = ownerView ? 'store-storefront store-storefront-owner' : 'store-storefront store-storefront-with-cart';
        let out = `
            <div class="${wrapClass}">
                ${toolbar}
                ${catsRail}
                <div class="store-block store-block-promos" data-sf-section="promos">
                    <div class="sf-section-head">
                        <h3 class="sf-section-title">${ownerView ? 'Suas ofertas' : 'Ofertas'}</h3>
                        <span class="sf-section-note">${ownerView ? 'As mesmas do feed; somem ao expirar.' : 'Por tempo limitado'}</span>
                    </div>
                    <div class="store-rail-scroll">
                        <div class="store-rail-track">${promoInner}</div>
                    </div>
                </div>
                ${highlightsBlock}
                <p class="sf-noresults hidden">Nenhum produto encontrado.</p>
            </div>
        `;
        if (ownerView) return out;
        return out + `
            <button type="button" class="cart-fab hidden" id="store-cart-fab" onclick="ui._openCart()" aria-label="Ver carrinho">
                <i class="fas fa-cart-shopping"></i>
                <span class="cart-fab-count" id="store-cart-count">0</span>
            </button>
            <div class="cart-modal hidden" id="store-cart-modal" role="dialog" aria-modal="true" aria-labelledby="store-cart-title">
                <div class="cart-overlay" onclick="ui._closeCart()"></div>
                <div class="cart-drawer">
                    <div class="cart-grabber" aria-hidden="true"></div>
                    <div class="cart-drawer-header">
                        <div>
                            <h3 id="store-cart-title">Seu pedido</h3>
                            <span class="cart-drawer-sub" id="store-cart-items-count"></span>
                        </div>
                        <button type="button" class="icon-btn" onclick="ui._closeCart()" aria-label="Fechar"><i class="fas fa-xmark"></i></button>
                    </div>
                    <div class="cart-scroll">
                        <div class="cart-items-list" id="store-cart-items"></div>
                        <section class="cart-delivery" id="cart-delivery" aria-label="Entrega e localização"></section>
                    </div>
                    <div class="cart-footer">
                        <div class="cart-sum-row"><span>Subtotal</span><span id="store-cart-subtotal">R$ 0,00</span></div>
                        <div class="cart-sum-row cart-sum-note"><span>Entrega</span><span>Combine com a loja</span></div>
                        <div class="cart-total-row">
                            <span>Total</span>
                            <span class="cart-total-value" id="store-cart-total">R$ 0,00</span>
                        </div>
                        <button type="button" class="btn btn-whatsapp btn-block cart-send" id="store-cart-send" onclick="ui._sendCartWhatsApp()">
                            <i class="fab fa-whatsapp"></i> Enviar pedido pelo WhatsApp
                        </button>
                        <p class="cart-hint">O pedido abre no WhatsApp da loja para você confirmar.</p>
                    </div>
                </div>
            </div>
        `;
    },

    storeScrollTo(section) {
        const el = document.querySelector(`#profile-content [data-sf-section="${section === 'highlights' ? 'highlights' : 'promos'}"]`);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },

    storeTab(tab) {
        this._sfState = Object.assign({ cat: 'all', q: '', tab: 'all' }, this._sfState, { tab, cat: 'all' });
        this._sfApply();
    },

    storeCat(catId) {
        this._sfState = Object.assign({ cat: 'all', q: '', tab: 'all' }, this._sfState, { cat: catId || 'all', tab: 'all' });
        this._sfApply();
        if (catId && catId !== 'all') {
            document.querySelector('#profile-content [data-sf-section="highlights"]')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    },

    storeFilter(q) {
        this._sfState = Object.assign({ cat: 'all', q: '', tab: 'all' }, this._sfState, { q: q || '' });
        this._sfApply();
    },

    _sfApply() {
        const root = document.getElementById('profile-content');
        if (!root) return;
        const st = this._sfState || { cat: 'all', q: '', tab: 'all' };
        const norm = (v) => String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        const term = norm(st.q).trim();
        const byCat = st.cat && st.cat !== 'all';

        root.querySelectorAll('.sf-tab').forEach(b => b.classList.toggle('is-active', !byCat && b.dataset.tab === st.tab));
        root.querySelectorAll('.sf-cat').forEach(b => {
            const on = (b.dataset.cat || 'all') === (byCat ? st.cat : 'all');
            b.classList.toggle('is-active', on);
            b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });

        let shown = 0;
        root.querySelectorAll('.store-storefront .rail-card').forEach(card => {
            const isPromo = card.classList.contains('promo-rail-card');
            let ok = !term || norm(card.querySelector('.rail-card-title')?.textContent).includes(term);
            if (ok && byCat) ok = !isPromo && String(card.dataset.cat || '') === String(st.cat);
            card.classList.toggle('hidden', !ok);
            if (ok) shown++;
        });
        root.querySelectorAll('.sf-group').forEach(g => {
            const any = g.querySelector('.rail-card:not(.hidden)');
            g.classList.toggle('hidden', !any && (term || byCat));
        });
        root.querySelectorAll('[data-sf-section]').forEach(sec => {
            let hide = st.tab !== 'all' && sec.dataset.sfSection !== st.tab;
            if (byCat && sec.dataset.sfSection === 'promos') hide = true;
            sec.classList.toggle('hidden', hide);
        });
        const nr = root.querySelector('.sf-noresults');
        if (nr) nr.classList.toggle('hidden', shown > 0 || !(term || byCat));
    },

    _buildStoreCatsRail(cats, highlights, ownerView) {
        if (!cats.length) {
            if (!ownerView) return '';
            return `
                <div class="sf-cats-cta">
                    <span class="sf-cats-cta-ico"><i class="fas fa-layer-group"></i></span>
                    <div><strong>Organize sua loja em categorias</strong><span>Bebidas, Lanches, Hortifruti… com imagem própria.</span></div>
                    <button type="button" class="btn btn-secondary btn-sm" onclick="storeCats.openForm(null)">Criar</button>
                </div>`;
        }
        const count = (id) => highlights.filter(h => String(h.category_id || '') === String(id)).length;
        const items = cats.map(c => `
            <button type="button" class="sf-cat" data-cat="${_e(c.id)}" aria-pressed="false" onclick="ui.storeCat(${_js(c.id)})">
                ${storeCats.thumb(c)}
                <span class="sf-cat-name">${_e(c.name)}</span>
                <span class="sf-cat-count">${count(c.id)}</span>
            </button>`).join('');
        const manage = ownerView
            ? `<button type="button" class="sf-link-btn" onclick="storeCats.openManager()"><i class="fas fa-sliders"></i> Gerenciar</button>`
            : `<span class="sf-section-note">${cats.length} ${cats.length === 1 ? 'categoria' : 'categorias'}</span>`;
        return `
            <div class="sf-cats-block">
                <div class="sf-section-head">
                    <h3 class="sf-section-title">Categorias</h3>
                    ${manage}
                </div>
                <div class="sf-cats" role="group" aria-label="Categorias da loja">
                    <button type="button" class="sf-cat is-active" data-cat="all" aria-pressed="true" onclick="ui.storeCat('all')">
                        <span class="scat-thumb scat-thumb--md is-all"><i class="fas fa-border-all"></i></span>
                        <span class="sf-cat-name">Tudo</span>
                        <span class="sf-cat-count">${highlights.length}</span>
                    </button>
                    ${items}
                </div>
            </div>`;
    },

    _buildHighlightsSection(highlights, ph, ownerView, cats = []) {
        const addBtn = ownerView
            ? `<button type="button" class="sf-link-btn store-highlight-add-btn" onclick="app.openHighlightEditor(null)"><i class="fas fa-plus"></i> Adicionar</button>`
            : '';
        const card = (h) => this._createHighlightRailCard(h, ph, ownerView);
        let inner;
        if (!highlights.length) {
            inner = `<div class="sf-grid"><div class="store-rail-empty">${ownerView ? 'Nenhum produto. Toque em "Adicionar".' : 'Nenhum produto cadastrado.'}</div></div>`;
        } else if (!cats.length) {
            inner = `<div class="sf-grid">${highlights.map(card).join('')}</div>`;
        } else {
            const ids = new Set(cats.map(c => String(c.id)));
            const groups = cats.map(c => ({ c, items: highlights.filter(h => String(h.category_id || '') === String(c.id)) }));
            const rest = highlights.filter(h => !h.category_id || !ids.has(String(h.category_id)));
            if (rest.length) groups.push({ c: { id: '', name: 'Outros' }, items: rest });
            inner = groups.filter(g => g.items.length || ownerView).map(g => `
                <div class="sf-group" data-cat="${_e(g.c.id)}">
                    <div class="sf-group-head">
                        <h4>${_e(g.c.name)}</h4>
                        ${ownerView && g.c.id ? `<button type="button" class="sf-group-add" onclick="app._nextProductCategory=${_js(g.c.id)};app.openHighlightEditor(null)" aria-label="Adicionar produto em ${_e(g.c.name)}"><i class="fas fa-plus"></i></button>` : `<span>${g.items.length}</span>`}
                    </div>
                    <div class="sf-grid">${g.items.length ? g.items.map(card).join('') : '<div class="store-rail-empty">Nenhum produto nesta categoria.</div>'}</div>
                </div>`).join('');
        }
        return `
            <div class="store-block store-block-highlights" data-sf-section="highlights">
                <div class="sf-section-head store-block-highlights-head">
                    <h3 class="sf-section-title">Produtos</h3>
                    ${addBtn || `<span class="sf-section-note">Cardápio da loja</span>`}
                </div>
                ${inner}
            </div>
        `;
    },

    _createHighlightRailCard(h, ph, ownerView = false) {
        const priceNum = h.price != null && h.price !== '' ? parseFloat(h.price) : 0;
        const priceLabel = h.price != null && h.price !== '' ? utils.formatCurrency(h.price) : 'Sob consulta';
        const cartKey = this._registerCartItem('highlight:' + h.id, { title: h.title || '', price: priceNum, image: h.image_url || '' });
        const ownerBar = ownerView
            ? `<div class="highlight-owner-actions">
                    <button type="button" class="highlight-icon-btn" onclick="event.stopPropagation();app.openHighlightEditor(${_js(h.id)})" title="Editar" aria-label="Editar"><i class="fas fa-pen"></i></button>
                    <button type="button" class="highlight-icon-btn highlight-icon-btn-danger" onclick="event.stopPropagation();app.deleteStoreHighlight(${_js(h.id)})" title="Excluir" aria-label="Excluir"><i class="fas fa-trash"></i></button>
               </div>`
            : '';
        const actionBtn = (!ownerView && priceNum > 0)
            ? `<button type="button" class="sf-add rail-card-btn" onclick="event.stopPropagation();ui._addToCartKey(${_js(cartKey)})" aria-label="Adicionar ${_e(h.title || '')} ao carrinho"><i class="fas fa-plus"></i></button>`
            : '';
        (this._productInfo = this._productInfo || {})[cartKey] = {
            kind: 'highlight', id: h.id, title: h.title || '', description: h.description || '',
            price: priceNum, oldPrice: 0, image: h.image_url || '',
            category: (this._sfCatNames || {})[String(h.category_id || '')] || ''
        };
        return `
            <article class="rail-card highlight-rail-card sf-card" data-highlight-id="${_e(h.id)}" data-cat="${_e(h.category_id || '')}" role="button" tabindex="0" onclick="ui.openProduct(${_js(cartKey)})" onkeydown="if(event.key==='Enter')ui.openProduct(${_js(cartKey)})">
                ${ownerBar}
                <div class="rail-card-img-wrap">
                    <img src="${_u(h.image_url) || ph}" alt="${_e(h.title || '')}" loading="lazy" onerror="this.src='${ph}'">
                </div>
                <div class="rail-card-body">
                    <h4 class="rail-card-title">${_e(h.title || '')}</h4>
                    ${h.description ? `<p class="rail-card-desc">${_e(h.description)}</p>` : ''}
                    <div class="rail-card-prices"><span class="rail-card-price${priceNum > 0 ? '' : ' is-muted'}">${_e(priceLabel)}</span></div>
                </div>
                ${actionBtn}
            </article>
        `;
    },

    _createPromoRailCard(promo, ph, ownerView = false) {
        const price = utils.formatCurrency(promo.new_price);
        const oldPrice = promo.old_price ? utils.formatCurrency(promo.old_price) : null;
        const off = promo.old_price && promo.new_price && Number(promo.old_price) > Number(promo.new_price)
            ? Math.round((1 - Number(promo.new_price) / Number(promo.old_price)) * 100) : 0;
        const cartKey = this._registerCartItem('promotion:' + promo.id, { title: promo.title || '', price: parseFloat(promo.new_price) || 0, image: promo.image_url || '' });
        const actionBtn = ownerView
            ? `<button type="button" class="sf-add sf-add--edit rail-card-btn rail-card-btn-owner" onclick="event.stopPropagation();app.editPromo(${_js(promo.id)})" aria-label="Editar promoção"><i class="fas fa-pen"></i></button>`
            : `<button type="button" class="sf-add rail-card-btn" onclick="event.stopPropagation();ui._addToCartKey(${_js(cartKey)})" aria-label="Adicionar ${_e(promo.title || '')} ao carrinho"><i class="fas fa-plus"></i></button>`;
        (this._productInfo = this._productInfo || {})[cartKey] = {
            kind: 'promotion', id: promo.id, title: promo.title || '', description: promo.description || '',
            price: parseFloat(promo.new_price) || 0, oldPrice: parseFloat(promo.old_price) || 0, off,
            image: promo.image_url || '', category: 'Oferta', expiresAt: promo.expires_at || null, isHot: !!promo.is_hot
        };
        return `
            <article class="rail-card promo-rail-card sf-card" data-id="${_e(promo.id)}" role="button" tabindex="0" onclick="ui.openProduct(${_js(cartKey)})" onkeydown="if(event.key==='Enter')ui.openProduct(${_js(cartKey)})">
                <div class="rail-card-img-wrap">
                    <img src="${_u(promo.image_url) || ph}" alt="${_e(promo.title || '')}" loading="lazy" onerror="this.src='${ph}'">
                    ${off > 0 ? `<span class="sf-off">-${off}%</span>` : ''}
                    ${promo.is_hot ? '<span class="product-badge-hot">HOT</span>' : ''}
                </div>
                <div class="rail-card-body">
                    <h4 class="rail-card-title">${_e(promo.title || '')}</h4>
                    <div class="rail-card-prices">
                        <span class="rail-card-price">${_e(price)}</span>
                        ${oldPrice ? `<span class="rail-card-old">${_e(oldPrice)}</span>` : ''}
                    </div>
                </div>
                ${actionBtn}
            </article>
        `;
    },

    // ── Modal flutuante de produto (todos os produtos da vitrine) ─────────────
    openProduct(key) {
        const p = (this._productInfo || {})[key];
        if (!p) return;
        this.closeProduct();
        const owner = !!this._sfOwnerView;
        const canBuy = !owner && p.price > 0;
        this._pmQty = 1;
        const ph = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='200' height='200'%3E%3Crect width='200' height='200' fill='%23eef2f7'/%3E%3C/svg%3E";
        const vObj = p.kind === 'promotion' && p.expiresAt && this._promoValidity ? this._promoValidity(p.expiresAt) : null;
        const validity = vObj && vObj.text ? vObj.text : '';
        let actions = '';
        if (owner) {
            actions = p.kind === 'highlight'
                ? `<div class="pm-actions pm-actions--owner">
                        <button type="button" class="btn btn-secondary" onclick="ui.closeProduct();app.openHighlightEditor(${_js(p.id)})"><i class="fas fa-pen"></i> Editar</button>
                        <button type="button" class="btn btn-ghost pm-danger" onclick="ui.closeProduct();app.deleteStoreHighlight(${_js(p.id)})"><i class="fas fa-trash"></i> Excluir</button>
                   </div>`
                : `<div class="pm-actions pm-actions--owner">
                        <button type="button" class="btn btn-secondary btn-block" onclick="ui.closeProduct();app.editPromo(${_js(p.id)})"><i class="fas fa-pen"></i> Editar promoção</button>
                   </div>`;
        } else if (canBuy) {
            actions = `<div class="pm-actions">
                    <div class="pm-qty" role="group" aria-label="Quantidade">
                        <button type="button" onclick="ui._pmStep(-1)" aria-label="Diminuir"><i class="fas fa-minus"></i></button>
                        <span id="pm-qty">1</span>
                        <button type="button" onclick="ui._pmStep(1)" aria-label="Aumentar"><i class="fas fa-plus"></i></button>
                    </div>
                    <button type="button" class="btn btn-primary pm-add" onclick="ui._pmAdd(${_js(key)})">
                        Adicionar <span id="pm-total">${_e(utils.formatCurrency(p.price))}</span>
                    </button>
               </div>`;
        } else if (this._cart && this._cart.merchantPhone) {
            const msg = `Olá! Vi "${p.title}" no Menu da Cidade. Qual o preço e a disponibilidade?`;
            actions = `<div class="pm-actions">
                    <a class="btn btn-whatsapp btn-block" target="_blank" rel="noopener" href="https://wa.me/${_e(this._cart.merchantPhone)}?text=${_e(encodeURIComponent(msg))}"><i class="fab fa-whatsapp"></i> Perguntar preço no WhatsApp</a>
               </div>`;
        }
        const wrap = document.createElement('div');
        wrap.className = 'pm-overlay';
        wrap.id = 'product-modal';
        wrap.setAttribute('role', 'dialog');
        wrap.setAttribute('aria-modal', 'true');
        wrap.setAttribute('aria-label', p.title);
        wrap.innerHTML = `
            <div class="pm-sheet">
                <button type="button" class="pm-close" onclick="ui.closeProduct()" aria-label="Fechar"><i class="fas fa-xmark"></i></button>
                <div class="pm-media">
                    <img src="${_u(p.image) || ph}" alt="${_e(p.title)}" onerror="this.src='${ph}'">
                    ${p.off > 0 ? `<span class="sf-off">-${p.off}%</span>` : ''}
                </div>
                <div class="pm-body">
                    ${p.category ? `<span class="pm-cat">${_e(p.category)}</span>` : ''}
                    <h3 class="pm-title">${_e(p.title)}</h3>
                    <div class="pm-prices">
                        <span class="pm-price${p.price > 0 ? '' : ' is-muted'}">${p.price > 0 ? _e(utils.formatCurrency(p.price)) : 'Preço sob consulta'}</span>
                        ${p.oldPrice > p.price ? `<span class="pm-old">${_e(utils.formatCurrency(p.oldPrice))}</span>` : ''}
                    </div>
                    ${validity ? `<p class="pm-validity"><i class="far fa-clock"></i> ${_e(validity)}</p>` : ''}
                    ${p.description ? `<p class="pm-desc">${_e(p.description)}</p>` : ''}
                </div>
                ${actions}
            </div>`;
        wrap.addEventListener('click', (e) => { if (e.target === wrap) this.closeProduct(); });
        this._pmKey = (e) => { if (e.key === 'Escape') this.closeProduct(); };
        document.addEventListener('keydown', this._pmKey);
        document.body.appendChild(wrap);
        document.body.classList.add('pm-open');
        requestAnimationFrame(() => wrap.classList.add('is-open'));
        this._pmPrice = p.price;
    },

    closeProduct() {
        document.getElementById('product-modal')?.remove();
        document.body.classList.remove('pm-open');
        if (this._pmKey) { document.removeEventListener('keydown', this._pmKey); this._pmKey = null; }
    },

    _pmStep(d) {
        this._pmQty = Math.max(1, Math.min(99, (this._pmQty || 1) + d));
        const q = document.getElementById('pm-qty'); if (q) q.textContent = this._pmQty;
        const t = document.getElementById('pm-total'); if (t) t.textContent = utils.formatCurrency((this._pmPrice || 0) * this._pmQty);
    },

    _pmAdd(key) {
        const n = this._pmQty || 1;
        for (let i = 0; i < n; i++) this._addToCartKey(key, i < n - 1);
        this.closeProduct();
    },

    // Registro dos produtos exibidos na loja (evita passar texto livre em onclick)
    _cartRegistry: {},

    _registerCartItem(key, item) {
        this._cartRegistry[key] = { id: key, title: item.title, price: item.price, image: item.image };
        return key;
    },

    _addToCartKey(key, silent = false) {
        const item = this._cartRegistry[key];
        if (!item) return;
        this._addToCart(item.id, item.title, item.price, item.image, silent);
    },

    // ── Countdown manager ─────────────────────────────────────────────────────
    // _tickCountdown() é chamado imediatamente após renderFeed E a cada segundo
    // pelo setInterval, garantindo que o countdown apareça sem delay visível.
    _countdownTimer: null,

    _tickCountdown() {
        const badges = document.querySelectorAll('.promo-badge.hot[data-expires-at]');
        if (!badges.length) return;
        badges.forEach(badge => {
            const expiresAt = badge.dataset.expiresAt;
            if (!expiresAt) return;
            const remaining = utils.getRemainingTime(expiresAt);
            if (remaining <= 0) {
                badge.style.display = 'none';
                return;
            }
            const countdownEl = badge.querySelector('.hot-countdown');
            if (countdownEl) {
                countdownEl.textContent = utils.formatCountdown(remaining);
            }
            const countdownWrap = badge.querySelector('.hot-countdown-wrap');
            if (countdownWrap) {
                countdownWrap.classList.toggle('hot-countdown--urgent', remaining > 0 && remaining < 3600);
            }
        });
    },

    startCountdownManager() {
        // Dispara imediatamente para preencher o countdown sem aguardar 1 s
        this._tickCountdown();
        if (this._countdownTimer) return;
        this._countdownTimer = setInterval(() => this._tickCountdown(), 1000);
    },

    stopCountdownManager() {
        if (this._countdownTimer) {
            clearInterval(this._countdownTimer);
            this._countdownTimer = null;
        }
    },
    // ─────────────────────────────────────────────────────────────────────────

    toggleMerchantProfileDetails() {
        const el = document.getElementById('merchant-profile-details');
        if (!el) return;
        el.classList.toggle('hidden');
        const hidden = el.classList.contains('hidden');
        el.setAttribute('aria-hidden', hidden ? 'true' : 'false');
        if (!hidden) {
            try {
                el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            } catch (_) {
                el.scrollIntoView();
            }
        }
    },

    _initCart(merchantId, phone, store = null) {
        if (window.deliveryLoc) deliveryLoc.initForStore(store);
        // O modal do carrinho vai para o <body>: ancestrais com transform quebram position:fixed
        const fresh = document.querySelector('#profile-content #store-cart-modal');
        if (fresh) {
            document.querySelectorAll('body > #store-cart-modal').forEach(m => m.remove());
            document.body.appendChild(fresh);
        }
        this._cart = {
            merchantId,
            merchantPhone: utils.normalizeWhatsAppNumber(phone || ''),
            items: []
        };
        this._updateCartFAB();
    },

    _addToCart(id, title, price, image, silent = false) {
        const existing = this._cart.items.find(i => i.id === id);
        if (existing) {
            existing.qty += 1;
        } else {
            this._cart.items.push({ id, title, price: parseFloat(price) || 0, qty: 1, image });
        }
        this._updateCartFAB();
        this._renderCartItems();
        if (!silent) {
            this.showToast(title + ' adicionado ao pedido', 'success', 1500);
            const fab = document.getElementById('store-cart-fab');
            if (fab) { fab.classList.remove('is-bump'); void fab.offsetWidth; fab.classList.add('is-bump'); }
        }
    },

    _removeFromCart(id) {
        const idx = this._cart.items.findIndex(i => i.id === id);
        if (idx === -1) return;
        if (this._cart.items[idx].qty > 1) {
            this._cart.items[idx].qty -= 1;
        } else {
            this._cart.items.splice(idx, 1);
        }
        this._updateCartFAB();
        this._renderCartItems();
    },

    _updateCartFAB() {
        const fab = document.getElementById('store-cart-fab');
        const countEl = document.getElementById('store-cart-count');
        if (!fab) return;
        const total = this._cart.items.reduce((s, i) => s + i.qty, 0);
        fab.classList.toggle('hidden', total === 0);
        if (countEl) countEl.textContent = total;
    },

    _openCart() {
        const modal = document.getElementById('store-cart-modal');
        if (!modal) return;
        this._renderCartItems();
        modal.classList.remove('hidden');
        if (window.deliveryLoc) {
            deliveryLoc.render();
            // se a permissão já foi dada antes, atualiza sozinho (sem abrir pedido de permissão)
            try {
                if (!deliveryLoc.loc && navigator.permissions && navigator.permissions.query) {
                    navigator.permissions.query({ name: 'geolocation' }).then(st => {
                        if (st.state === 'granted') deliveryLoc.locate(false);
                    }).catch(() => {});
                }
            } catch (_) {}
        }
    },

    _closeCart() {
        const modal = document.getElementById('store-cart-modal');
        if (modal) modal.classList.add('hidden');
    },

    _renderCartItems() {
        const list = document.getElementById('store-cart-items');
        const totalEl = document.getElementById('store-cart-total');
        const subEl = document.getElementById('store-cart-subtotal');
        const countEl = document.getElementById('store-cart-items-count');
        const sendBtn = document.getElementById('store-cart-send');
        if (!list) return;
        const ph = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='50' height='50'%3E%3Crect width='50' height='50' fill='%23eef1f5'/%3E%3C/svg%3E";
        const items = this._cart.items;
        const qty = items.reduce((s, i) => s + i.qty, 0);
        const total = items.reduce((s, i) => s + i.price * i.qty, 0);
        if (countEl) countEl.textContent = qty ? `${qty} ${qty === 1 ? 'item' : 'itens'}` : '';
        if (sendBtn) sendBtn.disabled = items.length === 0;

        if (items.length === 0) {
            list.innerHTML = `<div class="cart-empty">
                <span class="cart-empty-icon"><i class="fas fa-bag-shopping" aria-hidden="true"></i></span>
                <strong>Seu pedido está vazio</strong>
                <span>Toque no + dos produtos para adicionar.</span>
                <button type="button" class="btn btn-secondary btn-sm" onclick="ui._closeCart()">Ver produtos</button>
            </div>`;
            if (totalEl) totalEl.textContent = 'R$ 0,00';
            if (subEl) subEl.textContent = 'R$ 0,00';
            return;
        }

        list.innerHTML = items.map(item => {
            if (!this._cartRegistry[item.id]) this._registerCartItem(item.id, item);
            return `
                <div class="cart-item">
                    <img src="${_u(item.image) || ph}" alt="" class="cart-item-img" loading="lazy" onerror="this.onerror=null;this.src='${ph}'">
                    <div class="cart-item-info">
                        <div class="cart-item-name">${_e(item.title || '')}</div>
                        <div class="cart-item-unit">${utils.formatCurrency(item.price)} cada</div>
                        <div class="cart-item-bottom">
                            <div class="cart-item-controls" role="group" aria-label="Quantidade">
                                <button type="button" class="cart-qty-btn" onclick="ui._removeFromCart(${_js(item.id)})" aria-label="${item.qty > 1 ? 'Diminuir quantidade' : 'Remover item'}">
                                    <i class="fas ${item.qty > 1 ? 'fa-minus' : 'fa-trash-can'}"></i>
                                </button>
                                <span class="cart-qty-val" aria-live="polite">${item.qty}</span>
                                <button type="button" class="cart-qty-btn" onclick="ui._addToCartKey(${_js(item.id)}, true)" aria-label="Aumentar quantidade">
                                    <i class="fas fa-plus"></i>
                                </button>
                            </div>
                            <div class="cart-item-price">${utils.formatCurrency(item.price * item.qty)}</div>
                        </div>
                    </div>
                    <button type="button" class="cart-item-del" onclick="ui._deleteFromCart(${_js(item.id)})" aria-label="Remover ${_e(item.title || '')} do pedido"><i class="fas fa-xmark"></i></button>
                </div>
            `;
        }).join('');

        if (subEl) subEl.textContent = utils.formatCurrency(total);
        if (totalEl) totalEl.textContent = utils.formatCurrency(total);
    },

    _deleteFromCart(id) {
        const idx = this._cart.items.findIndex(i => i.id === id);
        if (idx === -1) return;
        this._cart.items.splice(idx, 1);
        this._updateCartFAB();
        this._renderCartItems();
    },

    _sendCartWhatsApp() {
        if (!this._cart.merchantPhone) {
            this.showToast('Comerciante sem WhatsApp cadastrado', 'warning');
            return;
        }
        if (this._cart.items.length === 0) {
            this.showToast('Carrinho vazio', 'warning');
            return;
        }
        const lines = this._cart.items.map(i =>
            `• ${i.title} (x${i.qty}) — ${utils.formatCurrency(i.price * i.qty)}`
        );
        const total = this._cart.items.reduce((s, i) => s + i.price * i.qty, 0);
        const msg = [
            'Olá! Gostaria de fazer um pedido pelo Menu da Cidade:',
            '',
            ...lines,
            '',
            `*Total: ${utils.formatCurrency(total)}*`,
            ...(window.deliveryLoc ? deliveryLoc.messageLines() : [])
        ].join('\n');
        window.open(`https://wa.me/${this._cart.merchantPhone}?text=${encodeURIComponent(msg)}`, '_blank');
    },

    // ==================== LOJAS PARCEIRAS ====================

    /**
     * Renderiza a seção "Lojas parceiras" na home.
     * Exibe apenas comerciantes (user_type=merchant) com foto de perfil válida.
     * Layout: scroll horizontal com duas linhas em grid.
     *
     * @param {Array} merchants - Array de perfis do tipo merchant
     */
    renderPartnerStores(merchants) {
        const container = document.getElementById('partner-stores-section');
        if (!container) return;

        const esc = utils.escapeHTML || utils.sanitizeInput;
        const safeUrl = (url, fallback = '') => (
            utils.sanitizeUrl
                ? utils.sanitizeUrl(url, { fallback, allowDataImage: false })
                : (url || fallback)
        );

        // Filtra merchants com foto válida (segurança extra)
        const validMerchants = (merchants || []).filter(m => {
            const url = (m.avatar_url || '').trim();
            return m.id != null && url.length > 0;
        });

        if (validMerchants.length === 0) {
            container.classList.add('hidden');
            return;
        }

        const cards = validMerchants.map(m => {
            const logoUrl = safeUrl(m.avatar_url, '');
            const storeName = esc(m.business_name || m.name || 'Loja');
            const userId = esc(String(m.id));
            const cats = { food: 'Alimentação', clothing: 'Vestuário', services: 'Serviços', health: 'Saúde', tech: 'Tecnologia', other: 'Outros' };
            const cat = esc(cats[m.business_category] || 'Comércio local');
            return `
                <button type="button" class="partner-store-card" data-merchant-id="${userId}" aria-label="Ver loja ${storeName}">
                    <img src="${logoUrl}" alt="" class="partner-store-logo" loading="lazy" decoding="async"
                         onerror="this.closest('.partner-store-card').style.display='none'">
                    <span class="partner-store-name">${storeName}</span>
                    <span class="partner-store-cat">${cat}</span>
                </button>
            `;
        }).join('');

        container.innerHTML = `
            <div class="home-section-head">
                <h2 class="home-section-title">Lojas de Ivaí<span class="home-section-sub">Conheça o comércio da cidade</span></h2>
                <button type="button" class="home-section-link" onclick="extras.goTo('stores')">Ver todas <i class="fas fa-chevron-right" aria-hidden="true"></i></button>
            </div>
            <div class="partner-stores-grid" id="partner-stores-grid">
                ${cards}
            </div>
        `;

        container.classList.remove('hidden');

        // Listeners de clique para navegar ao perfil do comerciante
        container.querySelectorAll('.partner-store-card[data-merchant-id]').forEach(btn => {
            btn.addEventListener('click', () => {
                const merchantId = btn.getAttribute('data-merchant-id');
                if (merchantId && window.app && typeof window.app.loadProfileByAuthor === 'function') {
                    window.app.loadProfileByAuthor(merchantId);
                }
            });
        });
    }

};

// Exportação global
window.ui = ui;