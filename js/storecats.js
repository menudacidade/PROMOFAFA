// =============================================================================
// Categorias da loja — o comerciante cria categorias (nome + imagem opcional)
// e escolhe uma delas ao cadastrar cada produto.
// Tabela: public.store_categories (RLS: leitura pública, escrita só do dono)
// =============================================================================

const storeCats = {
    _modal: null,

    _list() {
        return (auth.currentUser && auth.currentUser.profile && auth.currentUser.profile.store_categories) || [];
    },

    async _reload() {
        if (!auth.currentUser) return [];
        const cats = await db.getStoreCategories(auth.currentUser.id);
        if (auth.currentUser.profile) auth.currentUser.profile.store_categories = cats;
        this.fillSelect();
        const profileVisible = !document.getElementById('profile-screen')?.classList.contains('hidden');
        if (profileVisible && typeof ui.renderProfile === 'function') ui.renderProfile(auth.currentUser);
        return cats;
    },

    thumb(cat, size = 'md') {
        const name = String(cat?.name || '?');
        const initial = name.trim().charAt(0).toUpperCase() || '?';
        return cat && cat.image_url
            ? `<span class="scat-thumb scat-thumb--${size}"><b>${_e(initial)}</b><img src="${_u(cat.image_url)}" alt="" loading="lazy" onerror="this.remove()"></span>`
            : `<span class="scat-thumb scat-thumb--${size} is-empty"><b>${_e(initial)}</b></span>`;
    },

    // ---------- Select no formulário de produto ----------
    fillSelect(selectedId) {
        const sel = document.getElementById('highlight-category');
        if (!sel) return;
        const current = selectedId !== undefined ? (selectedId || '') : sel.value;
        const cats = this._list();
        sel.innerHTML = `<option value="">Sem categoria</option>` +
            cats.map(c => `<option value="${_e(c.id)}">${_e(c.name)}</option>`).join('');
        sel.value = cats.some(c => String(c.id) === String(current)) ? current : '';
        const hint = document.getElementById('highlight-category-hint');
        if (hint) hint.classList.toggle('hidden', cats.length > 0);
    },

    // ---------- Modal genérico ----------
    _open(html) {
        this._close();
        const wrap = document.createElement('div');
        wrap.className = 'modal-overlay scat-modal';
        wrap.setAttribute('role', 'dialog');
        wrap.setAttribute('aria-modal', 'true');
        wrap.innerHTML = `<div class="modal-content scat-sheet">${html}</div>`;
        wrap.addEventListener('click', (e) => { if (e.target === wrap) this._close(); });
        document.body.appendChild(wrap);
        this._modal = wrap;
        return wrap;
    },

    _close() {
        if (this._modal) { this._modal.remove(); this._modal = null; }
    },

    // ---------- Gerenciador ----------
    openManager() {
        if (!auth.isAuthenticated() || auth.currentUser?.profile?.user_type !== 'merchant') {
            ui.showToast('Somente comerciantes podem gerenciar categorias', 'warning');
            return;
        }
        const cats = this._list();
        const rows = cats.length
            ? cats.map((c, i) => `
                <li class="scat-row">
                    ${this.thumb(c)}
                    <span class="scat-row-name">${_e(c.name)}</span>
                    <span class="scat-row-actions">
                        <button type="button" class="icon-btn" aria-label="Subir" ${i === 0 ? 'disabled' : ''} onclick="storeCats.move(${_js(c.id)}, -1)"><i class="fas fa-chevron-up"></i></button>
                        <button type="button" class="icon-btn" aria-label="Descer" ${i === cats.length - 1 ? 'disabled' : ''} onclick="storeCats.move(${_js(c.id)}, 1)"><i class="fas fa-chevron-down"></i></button>
                        <button type="button" class="icon-btn" aria-label="Editar" onclick="storeCats.openForm(${_js(c.id)})"><i class="fas fa-pen"></i></button>
                        <button type="button" class="icon-btn scat-del" aria-label="Excluir" onclick="storeCats.remove(${_js(c.id)})"><i class="fas fa-trash"></i></button>
                    </span>
                </li>`).join('')
            : `<li class="scat-empty"><i class="fas fa-layer-group"></i><p>Nenhuma categoria ainda.</p><span>Crie categorias como "Bebidas", "Lanches" ou "Hortifruti" para organizar seus produtos.</span></li>`;
        this._open(`
            <div class="scat-head">
                <div><h3>Categorias da loja</h3><span class="scat-sub">${cats.length} de 30</span></div>
                <button type="button" class="icon-btn" aria-label="Fechar" onclick="storeCats._close()"><i class="fas fa-xmark"></i></button>
            </div>
            <ul class="scat-list">${rows}</ul>
            <div class="scat-foot">
                <button type="button" class="btn btn-primary btn-block" onclick="storeCats.openForm(null)" ${cats.length >= 30 ? 'disabled' : ''}>
                    <i class="fas fa-plus"></i> Nova categoria
                </button>
            </div>
        `);
    },

    // ---------- Formulário (criar / editar) ----------
    openForm(id, opts = {}) {
        const cat = id ? this._list().find(c => String(c.id) === String(id)) : null;
        if (id && !cat) { ui.showToast('Categoria não encontrada', 'warning'); return; }
        this._formOpts = opts;
        this._pendingFile = null;
        this._removeImage = false;
        this._open(`
            <form class="scat-form" onsubmit="event.preventDefault();storeCats.save(${_js(id || '')})">
                <div class="scat-head">
                    <div><h3>${cat ? 'Editar categoria' : 'Nova categoria'}</h3></div>
                    <button type="button" class="icon-btn" aria-label="Fechar" onclick="storeCats._close()"><i class="fas fa-xmark"></i></button>
                </div>
                <div class="scat-img-pick">
                    <div class="scat-img-preview" id="scat-img-preview">${this.thumb(cat || { name: '+' }, 'lg')}</div>
                    <div class="scat-img-btns">
                        <label class="btn btn-secondary btn-sm">
                            <i class="fas fa-image"></i> ${cat && cat.image_url ? 'Trocar imagem' : 'Escolher imagem'}
                            <input type="file" accept="image/*" hidden onchange="storeCats._pick(this)">
                        </label>
                        <button type="button" class="btn btn-ghost btn-sm ${cat && cat.image_url ? '' : 'hidden'}" id="scat-img-remove" onclick="storeCats._clearImage()">Remover imagem</button>
                        <small>Opcional. Aparece no círculo da categoria.</small>
                    </div>
                </div>
                <div class="form-group">
                    <label for="scat-name">Nome da categoria</label>
                    <input type="text" id="scat-name" maxlength="40" required placeholder="Ex: Bebidas" value="${_e(cat ? cat.name : '')}">
                </div>
                <button type="submit" class="btn btn-primary btn-block" id="scat-save">${cat ? 'Salvar alterações' : 'Criar categoria'}</button>
            </form>
        `);
        setTimeout(() => document.getElementById('scat-name')?.focus(), 50);
    },

    _pick(input) {
        const f = input.files && input.files[0];
        if (!f) return;
        if (!/^image\//.test(f.type)) { ui.showToast('Escolha uma imagem', 'warning'); return; }
        this._pendingFile = f;
        this._removeImage = false;
        const reader = new FileReader();
        reader.onload = (ev) => {
            const box = document.getElementById('scat-img-preview');
            if (box) {
                box.innerHTML = '<span class="scat-thumb scat-thumb--lg"><img alt=""></span>';
                const im = box.querySelector('img');
                if (im && /^data:image\//.test(String(ev.target.result))) im.src = ev.target.result;
            }
            document.getElementById('scat-img-remove')?.classList.remove('hidden');
        };
        reader.readAsDataURL(f);
    },

    _clearImage() {
        this._pendingFile = null;
        this._removeImage = true;
        const name = document.getElementById('scat-name')?.value || '+';
        const box = document.getElementById('scat-img-preview');
        if (box) box.innerHTML = this.thumb({ name }, 'lg');
        document.getElementById('scat-img-remove')?.classList.add('hidden');
    },

    async save(id) {
        const name = (document.getElementById('scat-name')?.value || '').trim();
        if (!name) { ui.showToast('Informe o nome da categoria', 'warning'); return; }
        const btn = document.getElementById('scat-save');
        btn?.classList.add('is-loading');
        if (btn) btn.disabled = true;
        try {
            let image_url;
            if (this._pendingFile) {
                let file = this._pendingFile;
                try { file = await utils.compressImage(file, 600, 0.82); } catch (_) {}
                image_url = await db.uploadImage(file, 'promotions', auth.currentUser.id);
            } else if (this._removeImage) {
                image_url = null;
            }
            let saved;
            if (id) {
                saved = await db.updateStoreCategory(id, { name, ...(image_url !== undefined ? { image_url } : {}) });
            } else {
                const pos = this._list().reduce((m, c) => Math.max(m, c.position || 0), 0) + 1;
                saved = await db.createStoreCategory({ name, image_url: image_url || null, position: pos });
            }
            ui.showToast(id ? 'Categoria atualizada' : 'Categoria criada', 'success');
            const opts = this._formOpts || {};
            this._formOpts = null;
            await this._reload();
            if (opts.fromProductForm) {
                this._close();
                this.fillSelect(saved && saved.id);
            } else {
                this.openManager();
            }
        } catch (e) {
            ui.showToast(e.message || 'Erro ao salvar categoria', 'error');
        } finally {
            btn?.classList.remove('is-loading');
            if (btn) btn.disabled = false;
        }
    },

    async remove(id) {
        const cat = this._list().find(c => String(c.id) === String(id));
        if (!cat) return;
        const used = ((auth.currentUser.profile && auth.currentUser.profile.store_highlights) || [])
            .filter(h => String(h.category_id) === String(id)).length;
        const msg = used
            ? `Excluir a categoria "${cat.name}"? ${used} produto(s) ficarão sem categoria (os produtos não são apagados).`
            : `Excluir a categoria "${cat.name}"?`;
        if (!confirm(msg)) return;
        try {
            await db.deleteStoreCategory(id);
            (auth.currentUser.profile.store_highlights || []).forEach(h => {
                if (String(h.category_id) === String(id)) h.category_id = null;
            });
            ui.showToast('Categoria excluída', 'success');
            await this._reload();
            this.openManager();
        } catch (e) {
            ui.showToast(e.message || 'Erro ao excluir categoria', 'error');
        }
    },

    async move(id, dir) {
        const cats = this._list().slice();
        const i = cats.findIndex(c => String(c.id) === String(id));
        const j = i + dir;
        if (i < 0 || j < 0 || j >= cats.length) return;
        [cats[i], cats[j]] = [cats[j], cats[i]];
        try {
            // renumera só o que mudou de posição
            await Promise.all(cats.map((c, k) => (c.position !== k + 1)
                ? db.updateStoreCategory(c.id, { position: k + 1 }) : null));
            await this._reload();
            this.openManager();
        } catch (e) {
            ui.showToast(e.message || 'Erro ao reordenar', 'error');
        }
    },
};

if (typeof window !== 'undefined') window.storeCats = storeCats;
