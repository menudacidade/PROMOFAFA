// =============================================================================
// Modo visitante: ver promoções, lojas, Vitrines, eventos e Desapega sem conta.
// Para curtir, comentar, salvar, publicar, pedir ou ver motoboys/notificações,
// o app leva para a tela de entrar (que tem "Continuar sem entrar" para voltar).
// O banco continua protegido pelas regras de acesso: o visitante só lê o que é
// público. Este módulo é carregado depois de app.js.
// =============================================================================

const guest = (() => {
    const KEY = 'pc_guest_v1';
    const PROTECTED = new Set([
        'favorites', 'publish', 'story-publish', 'editProfile', 'highlightEdit', 'admin',
        'event-form', 'classified-form', 'delivery-request', 'motoboy-dashboard',
        'merchant-orders', 'delivery-tracking', 'delivery-detail', 'my-deliveries'
    ]);
    let active = false;
    let navPatched = false;

    const authed = () => typeof auth !== 'undefined' && auth.isAuthenticated && auth.isAuthenticated();
    const remember = (v) => { try { v ? localStorage.setItem(KEY, '1') : localStorage.removeItem(KEY); } catch (_) {} };
    const remembered = () => { try { return localStorage.getItem(KEY) === '1'; } catch (_) { return false; } };

    function ask(msg) {
        ui.showToast(msg || 'Entre ou crie sua conta grátis para continuar', 'info', 3500);
        ui.navigateTo('login');
    }

    function patchNavigation() {
        if (navPatched) return;
        navPatched = true;
        const orig = ui.navigateTo.bind(ui);
        ui.navigateTo = function (name, opts) {
            if (active && !authed() && PROTECTED.has(name)) { ask(); return; }
            return orig(name, opts);
        };
        // Aba "Perfil" e avatar do topo: visitante vai para entrar
        const toLogin = (e) => {
            if (!active || authed()) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            ask('Entre ou crie sua conta grátis para ter seu perfil');
        };
        document.querySelector('.nav-item[data-screen="profile-screen"]')?.addEventListener('click', toLogin, true);
        document.getElementById('btn-header-profile')?.addEventListener('click', toLogin, true);
        // Ações que precisam de conta
        const wrap = (obj, name, msg) => {
            if (!obj || typeof obj[name] !== 'function') return;
            const fn = obj[name];
            obj[name] = function (...args) {
                if (active && !authed()) { ask(msg); return; }
                return fn.apply(this, args);
            };
        };
        wrap(window.app, 'likePromo', 'Entre para curtir promoções');
        wrap(window.app, 'toggleFavorite', 'Entre para salvar promoções');
        wrap(window.app, 'openComments', 'Entre para ver e escrever comentários');
        wrap(window.ui, '_sendCartWhatsApp', 'Entre para enviar seu pedido à loja');
        wrap(window.extras, 'openMotoboys', 'Entre para ver os motoboys de Ivaí');
        wrap(window.extras, 'openEventForm', 'Entre para divulgar um evento');
        wrap(window.classifieds, 'openForm', 'Entre para anunciar no Desapega');
    }

    async function enter(opts = {}) {
        if (authed()) return;
        active = true;
        remember(true);
        document.body.classList.add('is-guest');
        patchNavigation();
        ui.navigateTo('main', { historyMode: 'replace' });
        try { await app.loadInitialData(); } catch (e) { console.warn('[guest]', e?.message || e); }
        try { app.updateHeaderAvatar(); } catch (_) {}
        if (opts.deepLink) setTimeout(() => app.handleDeepLink(), 400);
    }

    function leave() {
        active = false;
        document.body.classList.remove('is-guest');
    }

    function addLoginButton() {
        const box = document.querySelector('#login-screen .auth-links');
        if (!box || document.getElementById('btn-guest')) return;
        const b = document.createElement('button');
        b.type = 'button';
        b.id = 'btn-guest';
        b.className = 'btn btn-secondary btn-block auth-guest-btn';
        b.innerHTML = '<i class="fas fa-eye"></i> Ver promoções sem entrar';
        b.addEventListener('click', () => enter());
        box.parentNode.insertBefore(b, box);
    }

    return { enter, leave, ask, addLoginButton, remembered, get active() { return active; } };
})();

window.guest = guest;
