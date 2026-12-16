// =============================================================================
// Boas-vindas e primeiros passos
// - Na primeira entrada (users.onboarded_at vazio) pergunta como a pessoa quer
//   usar o app: Caçador de ofertas, Comerciante ou Motoboy.
// - Caçador de ofertas: tour curto em telas.
// - Comerciante / Motoboy: lista de passos com o que já foi feito marcado
//   (calculado a partir dos dados reais), e um cartão no perfil até concluir.
// - "Guia do app" no menu do perfil reabre tudo a qualquer momento.
// =============================================================================

const onb = (() => {
    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    const ROLES = {
        consumer: { icon: 'fa-bag-shopping', title: 'Caçador de ofertas', desc: 'Quero ver promoções e lojas, comprar e pedir com entrega' },
        merchant: { icon: 'fa-store', title: 'Comerciante', desc: 'Tenho uma loja e quero divulgar meus produtos e promoções' },
        motoboy:  { icon: 'fa-motorcycle', title: 'Motoboy', desc: 'Quero fazer entregas para as lojas e clientes de Ivaí' }
    };

    const TOUR = [
        { icon: 'fa-house', title: 'Tudo de Ivaí num lugar só', text: 'No <b>Início</b> você vê as promoções do momento, as <b>Vitrines</b> das lojas (fotos que somem em 24h) e as novidades da cidade.' },
        { icon: 'fa-tags', title: 'Achou uma oferta boa?', text: 'Curta <i class="fas fa-heart"></i>, comente, compartilhe e toque em <b>Salvar</b> <i class="fas fa-bookmark"></i> para guardar. Em <b>Pedir no WhatsApp</b> você fala direto com a loja.' },
        { icon: 'fa-store', title: 'Lojas e cardápio', text: 'Na aba <b>Lojas</b>, abra uma loja para ver o cardápio. Toque no <b>+</b> para colocar no carrinho e mande o pedido pelo WhatsApp da loja.' },
        { icon: 'fa-motorcycle', title: 'Receba em casa', text: 'No carrinho dá para pedir <b>com entrega</b> e informar seu endereço. No seu <b>Perfil</b> também tem a lista de <b>Motoboys de Ivaí</b>.' },
        { icon: 'fa-calendar-days', title: 'Eventos e Desapega', text: 'Na aba <b>Eventos</b> você vê o que vai rolar na cidade. No botão <b>Anuncie agora</b> você vende o que não usa mais no <b>Desapega Ivaí</b>.' },
        { icon: 'fa-bell', title: 'Não perca nenhuma promoção', text: 'Ative as notificações para saber na hora quando sair promoção nova. Este guia fica em <b>Perfil → Guia do app</b>.', last: true }
    ];

    const uid = () => auth.currentUser?.id || null;
    const profile = () => auth.currentUser?.profile || null;

    function currentRole() {
        const p = profile();
        if (!p) return 'consumer';
        if (p.user_type === 'merchant') return 'merchant';
        if (p.is_motoboy) return 'motoboy';
        return p.onboarding_role === 'motoboy' ? 'motoboy' : 'consumer';
    }

    let overlay = null;
    let shown = false;

    function close() {
        if (overlay) { overlay.remove(); overlay = null; }
        document.body.classList.remove('onb-open');
    }

    function open(html, label) {
        close();
        overlay = document.createElement('div');
        overlay.className = 'onb-overlay';
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.setAttribute('aria-label', label);
        overlay.innerHTML = `<div class="onb-sheet">${html}</div>`;
        document.body.appendChild(overlay);
        document.body.classList.add('onb-open');
        overlay.querySelector('button')?.focus({ preventScroll: true });
        return overlay;
    }

    async function save(role) {
        const id = uid();
        if (!id) return;
        try {
            await db.updateUserProfile(id, { onboarded_at: new Date().toISOString(), onboarding_role: role });
            const p = profile();
            if (p) { p.onboarded_at = new Date().toISOString(); p.onboarding_role = role; }
        } catch (e) {
            console.warn('[onb] não foi possível salvar a escolha:', e?.message || e);
        }
    }

    // ---------------- Escolha ----------------
    function openChooser(first = false) {
        const p = profile() || {};
        const nome = String(p.name || '').trim().split(/\s+/)[0];
        const cards = Object.entries(ROLES).map(([k, r]) => `
            <button type="button" class="onb-role" data-role="${k}">
                <span class="onb-role-ic onb-role-ic--${k}"><i class="fas ${r.icon}"></i></span>
                <span class="onb-role-text"><strong>${esc(r.title)}</strong><small>${esc(r.desc)}</small></span>
                <i class="fas fa-chevron-right onb-role-arrow" aria-hidden="true"></i>
            </button>`).join('');
        const el = open(`
            <div class="onb-head">
                <img src="imagem/promologo.png" alt="" class="onb-logo" onerror="this.remove()">
                <h2>${first ? `Bem-vindo${nome ? ', ' + esc(nome) : ''}!` : 'Como você quer usar o app?'}</h2>
                <p>${first ? 'Como você quer usar o Menu da Cidade?' : 'Escolha uma opção para ver o passo a passo.'}</p>
            </div>
            <div class="onb-roles">${cards}</div>
            <p class="onb-foot-note"><i class="fas fa-circle-info"></i> Você pode mudar depois no seu perfil.</p>
            <button type="button" class="onb-link" data-act="later">${first ? 'Decidir depois' : 'Fechar'}</button>
        `, 'Como você quer usar o app');
        el.querySelectorAll('.onb-role').forEach((b) => b.addEventListener('click', () => choose(b.dataset.role, first)));
        el.querySelector('[data-act="later"]').addEventListener('click', async () => {
            close();
            if (first) {
                await save('consumer');
                ui.showToast('Tudo bem! O guia fica em Perfil → Guia do app.', 'info', 4000);
            }
        });
    }

    async function choose(role, first) {
        if (role === 'merchant') {
            if (!auth.isMerchant()) {
                const ok = await app.upgradeToMerchant({ silent: true });
                if (!ok) return;
                if (typeof pagamento !== 'undefined') { try { await pagamento.init(); } catch (_) {} }
            }
            await save('merchant');
            openSteps('merchant');
            return;
        }
        if (role === 'motoboy') {
            if (auth.isMerchant()) {
                ui.showToast('Contas de loja não podem ser motoboy. Use outra conta para fazer entregas.', 'warning', 5000);
                return;
            }
            await save('motoboy');
            openSteps('motoboy');
            return;
        }
        if (first || !profile()?.onboarded_at) await save('consumer');
        openTour(0);
    }

    // ---------------- Tour do Caçador de ofertas ----------------
    function openTour(i) {
        const s = TOUR[i];
        const dots = TOUR.map((_, j) => `<span class="onb-dot${j === i ? ' is-on' : ''}"></span>`).join('');
        const canPush = s.last && window.pcPush && typeof pcPush.enable === 'function' && 'Notification' in window && Notification.permission !== 'granted';
        const el = open(`
            <button type="button" class="onb-x" data-act="close" aria-label="Fechar"><i class="fas fa-xmark"></i></button>
            <div class="onb-slide">
                <span class="onb-slide-ic"><i class="fas ${s.icon}"></i></span>
                <h2>${s.title}</h2>
                <p>${s.text}</p>
            </div>
            <div class="onb-dots" aria-label="Passo ${i + 1} de ${TOUR.length}">${dots}</div>
            <div class="onb-nav">
                ${i > 0 ? '<button type="button" class="btn btn-secondary" data-act="prev">Voltar</button>' : '<button type="button" class="btn btn-secondary" data-act="close">Pular</button>'}
                ${s.last
                    ? (canPush ? '<button type="button" class="btn btn-primary" data-act="push"><i class="fas fa-bell"></i> Ativar e começar</button>' : '<button type="button" class="btn btn-primary" data-act="close">Começar</button>')
                    : '<button type="button" class="btn btn-primary" data-act="next">Próximo</button>'}
            </div>
            ${s.last ? '<button type="button" class="onb-link" data-act="roles">Quero ser comerciante ou motoboy</button>' : ''}
        `, 'Como funciona o app');
        el.addEventListener('click', (e) => {
            const act = e.target.closest('[data-act]')?.dataset.act;
            if (!act) return;
            if (act === 'next') openTour(i + 1);
            else if (act === 'prev') openTour(i - 1);
            else if (act === 'roles') openChooser(false);
            else if (act === 'push') { close(); try { pcPush.enable(); } catch (_) {} goHome(); }
            else if (act === 'close') { close(); goHome(); }
        });
    }

    function goHome() {
        try { ui.navigateTo('main'); } catch (_) {}
    }

    // ---------------- Passos (comerciante / motoboy) ----------------
    async function count(table, col) {
        try {
            const { count: n, error } = await supabaseClient.from(table).select('id', { count: 'exact', head: true }).eq(col, uid());
            return error ? 0 : (n || 0);
        } catch (_) { return 0; }
    }

    async function steps(role) {
        const p = profile() || {};
        if (role === 'merchant') {
            const [cats, prods, promos, stories] = await Promise.all([
                count('store_categories', 'merchant_user_id'),
                count('merchant_highlights', 'merchant_user_id'),
                count('promotions', 'author_id'),
                count('stories', 'author_id')
            ]);
            return [
                { key: 'store', icon: 'fa-id-card', title: 'Complete os dados da loja', text: 'Nome da loja, logo, WhatsApp e endereço. É assim que os clientes te encontram e falam com você.', done: !!(p.business_name && p.phone && p.business_address && p.avatar_url), btn: 'Completar dados', run: () => app.editProfile() },
                { key: 'cats', icon: 'fa-layer-group', title: 'Crie as categorias do cardápio', text: 'Ex.: Lanches, Bebidas, Sobremesas. Elas organizam seus produtos na loja.', done: cats > 0, btn: 'Criar categorias', run: () => storeCats.openManager() },
                { key: 'products', icon: 'fa-box-open', title: 'Cadastre seus produtos', text: 'Foto, nome, preço e categoria. O cliente coloca no carrinho e o pedido chega no seu WhatsApp.', done: prods > 0, btn: 'Cadastrar produto', run: () => app.openHighlightEditor(null) },
                { key: 'promo', icon: 'fa-tag', title: 'Publique sua primeira promoção', text: 'Foto, preço de antes e preço de agora. Ela aparece para todo mundo no feed de Promoções.', done: promos > 0, btn: 'Publicar promoção', run: () => app.navigateToPublish() },
                { key: 'story', icon: 'fa-clock', title: 'Poste sua primeira Vitrine', text: 'Uma foto que fica 24h no topo do Início, como um story. Ótimo para as novidades do dia.', done: stories > 0, btn: 'Postar Vitrine', run: () => ui.navigateTo('story-publish') }
            ];
        }
        const st = p.motoboy_status || '';
        const approvalText = st === 'aprovado' ? 'Aprovado! Lojas e clientes já podem te chamar.'
            : st === 'suspenso' || st === 'suspensa' ? 'Seu cadastro está suspenso. Fale com o suporte.'
            : st === 'aguardando_aprovacao' ? 'Seu cadastro está em análise pela equipe do Menu da Cidade. Você recebe uma notificação quando for aprovado.'
            : 'Depois de escolher o veículo e colocar seu WhatsApp, seu cadastro vai para aprovação.';
        return [
            { key: 'vehicle', icon: 'fa-motorcycle', title: 'Escolha seu veículo', text: 'Moto, bike ou carro.', done: !!(p.is_motoboy && p.motoboy_vehicle), btn: 'Escolher veículo', run: () => app.openMotoboyVehicleModal() },
            { key: 'contact', icon: 'fa-whatsapp', brand: true, title: 'Foto e WhatsApp no perfil', text: 'As lojas e os clientes te chamam direto no WhatsApp. Uma foto passa mais confiança.', done: !!(p.phone && p.avatar_url), btn: 'Editar perfil', run: () => app.editProfile() },
            { key: 'bio', icon: 'fa-comment-dots', title: 'Escreva seu recado', text: 'Ex.: horários que trabalha e bairros que atende.', done: !!p.motoboy_bio, btn: 'Escrever recado', run: () => extras.editMotoboyBio(), needs: 'vehicle' },
            { key: 'approval', icon: 'fa-user-check', title: 'Aguarde a aprovação', text: approvalText, done: st === 'aprovado' },
            { key: 'available', icon: 'fa-toggle-on', title: 'Fique disponível', text: 'Quando estiver trabalhando, ligue a chave "Disponível" no seu perfil. Desligue quando parar.', done: !!p.motoboy_available, btn: 'Ir para o perfil', run: () => { ui.navigateTo('profile'); app.loadProfile(); }, needs: 'approval' }
        ];
    }

    async function openSteps(role) {
        const list = await steps(role);
        const done = list.filter((s) => s.done).length;
        const pct = Math.round((done / list.length) * 100);
        const doneKeys = new Set(list.filter((s) => s.done).map((s) => s.key));
        const nextIdx = list.findIndex((s) => !s.done);
        const isTrial = role === 'merchant' && typeof pagamento !== 'undefined' && pagamento.getCreditos?.()?.plano === 'trial';
        const items = list.map((s, i) => {
            const locked = s.needs && !doneKeys.has(s.needs);
            const action = !s.done && s.run && !locked
                ? `<button type="button" class="btn ${i === nextIdx ? 'btn-primary' : 'btn-secondary'} btn-sm onb-step-btn" data-step="${s.key}">${esc(s.btn)}</button>` : '';
            return `
                <li class="onb-step${s.done ? ' is-done' : ''}${i === nextIdx ? ' is-next' : ''}">
                    <span class="onb-step-num">${s.done ? '<i class="fas fa-check"></i>' : i + 1}</span>
                    <div class="onb-step-body">
                        <strong><i class="${s.brand ? 'fab' : 'fas'} ${s.icon}"></i> ${esc(s.title)}</strong>
                        <p>${esc(s.text)}</p>
                        ${action}
                    </div>
                </li>`;
        }).join('');
        const allDone = done === list.length;
        const el = open(`
            <button type="button" class="onb-x" data-act="close" aria-label="Fechar"><i class="fas fa-xmark"></i></button>
            <div class="onb-head onb-head--left">
                <span class="onb-badge onb-role-ic--${role}"><i class="fas ${ROLES[role].icon}"></i> ${esc(ROLES[role].title)}</span>
                <h2>${allDone ? 'Tudo pronto! 🎉' : 'Primeiros passos'}</h2>
                <p>${allDone ? (role === 'merchant' ? 'Sua loja está completa. Continue postando promoções e Vitrines para aparecer mais.' : 'Agora é só ficar disponível e esperar os chamados.') : `Siga na ordem. Você já fez ${done} de ${list.length}.`}</p>
                <div class="onb-progress" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pct}%"></span></div>
            </div>
            ${isTrial ? '<p class="onb-tip"><i class="fas fa-gift"></i> Seu <b>teste grátis</b> já começou: dá para publicar à vontade dentro dos limites do plano.</p>' : ''}
            <ol class="onb-steps">${items}</ol>
            ${role === 'merchant' ? '<p class="onb-tip"><i class="fas fa-plus"></i> Depois, use o botão <b>+</b> no canto da tela para publicar a qualquer momento.</p>' : ''}
            <div class="onb-nav">
                <button type="button" class="btn btn-secondary" data-act="tour">Como o app funciona</button>
                <button type="button" class="btn btn-primary" data-act="close">${allDone ? 'Fechar' : 'Fazer depois'}</button>
            </div>
        `, 'Primeiros passos');
        el.addEventListener('click', (e) => {
            const stepKey = e.target.closest('[data-step]')?.dataset.step;
            if (stepKey) {
                const s = list.find((x) => x.key === stepKey);
                close();
                try { s?.run?.(); } catch (err) { console.warn('[onb]', err); }
                return;
            }
            const act = e.target.closest('[data-act]')?.dataset.act;
            if (act === 'tour') openTour(0);
            else if (act === 'close') { close(); refreshCard(); }
        });
    }

    // ---------------- Cartão no perfil ----------------
    const hideKey = () => 'onb_card_hidden_' + (uid() || '');

    async function refreshCard() {
        const menu = document.querySelector('#profile-content .profile-menu');
        document.getElementById('onb-card')?.remove();
        if (!menu || !uid()) return;
        const role = currentRole();
        if (role === 'consumer') return;
        try { if (localStorage.getItem(hideKey()) === '1') return; } catch (_) {}
        const list = await steps(role);
        const done = list.filter((s) => s.done).length;
        if (done === list.length) return;
        if (!document.body.contains(menu) || document.getElementById('onb-card')) return;
        const next = list.find((s) => !s.done);
        const card = document.createElement('div');
        card.id = 'onb-card';
        card.className = 'onb-card';
        card.innerHTML = `
            <button type="button" class="onb-card-x" aria-label="Esconder"><i class="fas fa-xmark"></i></button>
            <div class="onb-card-top">
                <strong>Primeiros passos · ${done}/${list.length}</strong>
                <span>Próximo: ${esc(next.title)}</span>
            </div>
            <div class="onb-progress"><span style="width:${Math.round((done / list.length) * 100)}%"></span></div>
            <button type="button" class="btn btn-primary btn-sm onb-card-go">Continuar <i class="fas fa-chevron-right"></i></button>`;
        card.querySelector('.onb-card-go').addEventListener('click', () => openSteps(role));
        card.querySelector('.onb-card-x').addEventListener('click', () => {
            try { localStorage.setItem(hideKey(), '1'); } catch (_) {}
            card.remove();
            ui.showToast('O passo a passo continua em Perfil → Guia do app.', 'info', 3500);
        });
        menu.parentNode.insertBefore(card, menu);
    }

    return {
        /** Chamado depois do login: abre a escolha só para contas novas. */
        maybeStart() {
            const p = profile();
            if (shown || !p || !uid()) return;
            // Perfil de reserva (falha ao carregar) não tem a coluna: não incomoda.
            if (!Object.prototype.hasOwnProperty.call(p, 'onboarded_at') || p.onboarded_at) return;
            shown = true;
            openChooser(true);
        },
        /** Menu do perfil → Guia do app */
        openGuide() {
            const role = currentRole();
            try { localStorage.removeItem(hideKey()); } catch (_) {}
            if (role === 'consumer') openChooser(false);
            else openSteps(role);
        },
        openChooser, openTour, openSteps, refreshCard, close
    };
})();

window.onb = onb;
