// =============================================================================
// Notificações na barra do celular (Web Push padrão do navegador)
// - O usuário ativa com um toque (o navegador pede a permissão)
// - O aparelho é registrado em public.push_subscriptions (RPC push_subscribe)
// - O servidor envia pela Edge Function "web-push" a cada notificação nova do app
//   (promoções, stories, eventos, anúncios, pedidos...)
// iPhone: só funciona com o app adicionado à Tela de Início (iOS 16.4+).
// =============================================================================

const pcPush = {
    _DISMISS_KEY: 'promocity_push_card_dismissed_v1',
    _key: null,

    supported() {
        return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    },
    isIOS() { return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); },
    isStandalone() { return window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true; },
    permission() { return this.supported() ? Notification.permission : 'unsupported'; },
    _loggedIn() { return !!(window.auth && auth.isAuthenticated && auth.isAuthenticated() && auth.currentUser); },

    _b64ToBytes(b64) {
        const s = b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4);
        const bin = atob(s);
        const out = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
        return out;
    },

    async _publicKey() {
        if (this._key) return this._key;
        const { data, error } = await supabaseClient.rpc('push_public_key');
        if (error || !data) throw new Error('Notificações ainda não configuradas no servidor');
        this._key = data;
        return data;
    },

    async _registration() {
        const reg = await Promise.race([
            navigator.serviceWorker.ready,
            new Promise((_, rej) => setTimeout(() => rej(new Error('Service worker indisponível')), 8000)),
        ]);
        return reg;
    },

    _sameKey(sub, keyBytes) {
        try {
            const cur = new Uint8Array(sub.options.applicationServerKey);
            if (cur.length !== keyBytes.length) return false;
            for (let i = 0; i < cur.length; i++) if (cur[i] !== keyBytes[i]) return false;
            return true;
        } catch (_) { return true; }
    },

    /** Garante a inscrição do aparelho e registra no banco para o usuário logado. */
    async _subscribe() {
        const reg = await this._registration();
        const keyBytes = this._b64ToBytes(await this._publicKey());
        let sub = await reg.pushManager.getSubscription();
        if (sub && !this._sameKey(sub, keyBytes)) { try { await sub.unsubscribe(); } catch (_) {} sub = null; }
        if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes });
        const j = sub.toJSON();
        const { error } = await supabaseClient.rpc('push_subscribe', {
            p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth,
            p_user_agent: (navigator.userAgent || '').slice(0, 300),
        });
        if (error) throw error;
        return true;
    },

    /** Ativação pelo usuário (precisa ser chamada a partir de um toque). */
    async enable() {
        if (!this._loggedIn()) { ui.showToast('Entre na sua conta para ativar as notificações', 'warning'); return false; }
        if (!this.supported()) {
            if (this.isIOS() && !this.isStandalone()) this.showIosHelp();
            else ui.showToast('Este navegador não suporta notificações. Use o Chrome no Android.', 'warning', 5000);
            return false;
        }
        let perm = Notification.permission;
        if (perm === 'default') perm = await Notification.requestPermission();
        if (perm !== 'granted') {
            ui.showToast('Notificações bloqueadas. Libere nas configurações do navegador para este site.', 'warning', 6000);
            this.renderOptin(); this.renderHomeCard();
            return false;
        }
        try {
            await this._subscribe();
            ui.showToast('Pronto! Você vai receber as novidades no celular 🔔', 'success', 3500);
        } catch (e) {
            ui.showToast('Não foi possível ativar: ' + (e?.message || e), 'error', 5000);
            return false;
        } finally {
            this.renderOptin(); this.renderHomeCard();
        }
        return true;
    },

    /** Chamado ao entrar no app: se a permissão já existe, mantém o registro em dia (silencioso). */
    async sync() {
        if (!this._loggedIn() || this.permission() !== 'granted') { this.renderHomeCard(); return; }
        try { await this._subscribe(); } catch (_) {}
        this.renderHomeCard();
    },

    /** Ao sair da conta: este aparelho deixa de receber as notificações dessa pessoa. */
    async forgetDevice() {
        try {
            if (!this.supported()) return;
            const reg = await navigator.serviceWorker.getRegistration();
            const sub = reg && await reg.pushManager.getSubscription();
            if (sub) await supabaseClient.rpc('push_unsubscribe', { p_endpoint: sub.endpoint });
        } catch (_) {}
    },

    async _isSubscribed() {
        try {
            if (!this.supported() || Notification.permission !== 'granted') return false;
            const reg = await navigator.serviceWorker.getRegistration();
            return !!(reg && await reg.pushManager.getSubscription());
        } catch (_) { return false; }
    },

    _state() {
        if (!this.supported()) return (this.isIOS() && !this.isStandalone()) ? 'ios-install' : 'unsupported';
        return Notification.permission; // default | granted | denied
    },

    /** Faixa dentro do modal de notificações. */
    async renderOptin() {
        const box = document.getElementById('push-optin');
        if (!box) return;
        const st = this._state();
        const subscribed = st === 'granted' && await this._isSubscribed();
        if (st === 'unsupported' || subscribed) { box.classList.add('hidden'); box.innerHTML = ''; return; }
        box.classList.remove('hidden');
        if (st === 'ios-install') {
            box.innerHTML = `<i class="fas fa-mobile-screen"></i><div><strong>Receber no iPhone</strong><span>Toque em <b>Compartilhar</b> e depois em <b>Adicionar à Tela de Início</b>. Abra o app por lá e ative aqui.</span></div>`;
        } else if (st === 'denied') {
            box.innerHTML = `<i class="fas fa-bell-slash"></i><div><strong>Notificações bloqueadas</strong><span>Libere nas configurações do navegador (cadeado ao lado do endereço → Notificações → Permitir).</span></div>`;
        } else {
            box.innerHTML = `<i class="fas fa-bell"></i><div><strong>Receba no celular</strong><span>Promoções, eventos, stories e anúncios na barra de notificações.</span></div><button type="button" class="btn btn-primary btn-sm" onclick="pcPush.enable()">Ativar</button>`;
        }
    },

    /** Cartão no início (uma vez, pode dispensar). */
    async renderHomeCard() {
        const card = document.getElementById('push-home-card');
        if (!card) return;
        let dismissed = false;
        try { dismissed = localStorage.getItem(this._DISMISS_KEY) === '1'; } catch (_) {}
        const st = this._state();
        const show = this._loggedIn() && !dismissed && (st === 'default' || st === 'ios-install');
        card.classList.toggle('hidden', !show);
        if (!show) return;
        card.innerHTML = `
            <span class="push-card-ico"><i class="fas fa-bell"></i></span>
            <div class="push-card-text">
                <strong>Não perca nenhuma oferta</strong>
                <span>${st === 'ios-install'
                    ? 'No iPhone, adicione o app à Tela de Início para receber notificações.'
                    : 'Ative para receber promoções, eventos e anúncios na barra do celular.'}</span>
            </div>
            <div class="push-card-btns">
                ${st === 'ios-install' ? '<button type="button" class="btn btn-primary btn-sm" onclick="pcPush.showIosHelp()">Como fazer</button>' : '<button type="button" class="btn btn-primary btn-sm" onclick="pcPush.enable()">Ativar</button>'}
                <button type="button" class="push-card-close" onclick="pcPush.dismissCard()" aria-label="Agora não"><i class="fas fa-xmark"></i></button>
            </div>`;
    },

    dismissCard() {
        try { localStorage.setItem(this._DISMISS_KEY, '1'); } catch (_) {}
        document.getElementById('push-home-card')?.classList.add('hidden');
    },

    showIosHelp() {
        ui.showToast('No Safari: toque em Compartilhar ↑ e em "Adicionar à Tela de Início". Depois abra o app pelo ícone e ative as notificações.', 'info', 8000);
    },

    init() {
        if (!('serviceWorker' in navigator)) return;
        // Toque na notificação com o app já aberto: o service worker pede para navegar
        navigator.serviceWorker.addEventListener('message', (e) => {
            const d = e.data || {};
            if (d.type === 'pc-open' && d.url && window.app) app.handlePromocityNavigation(d.url);
            if ((d.type === 'pc-push' || d.type === 'pc-open') && window.app) {
                app.refreshNotificationsBadge?.();
                const open = !document.getElementById('notifications-modal')?.classList.contains('hidden');
                if (open) app.loadNotifications?.();
            }
        });
    },
};

if (typeof window !== 'undefined') {
    window.pcPush = pcPush;
    pcPush.init();
}
