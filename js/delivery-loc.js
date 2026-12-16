// =============================================================================
// Entrega no carrinho — mascote motoboy PromoCity + localização real do cliente
// - Localização via GPS do aparelho (navigator.geolocation), só com permissão
// - Endereço por geocodificação reversa (Nominatim/OpenStreetMap, sem chave)
// - Mini mapa real (Leaflet + OSM) com o pino no centro; tocar abre o Google Maps
// - A localização entra na mensagem do pedido no WhatsApp
// =============================================================================

const deliveryLoc = {
    _KEY: 'promocity_delivery_loc_v1',
    _MAX_AGE_MS: 6 * 60 * 60 * 1000, // reaproveita a última localização por até 6h
    loc: null,          // { lat, lng, accuracy, address, at }
    ref: '',            // complemento / ponto de referência
    store: null,        // { lat, lng, address }
    _map: null,
    _busy: false,

    // ---------- Mascote (SVG original PromoCity) ----------
    motoboySVG(size = 96) {
        // Mascote oficial (guaxinim entregador PromoCity), animado por CSS
        return `
<div class="pc-mascot" style="--pc-mascot-w:${size}px" role="img" aria-label="Mascote entregador Menu da Cidade">
  <span class="pc-mascot-speed" aria-hidden="true"><i></i><i></i><i></i></span>
  <span class="pc-mascot-shadow" aria-hidden="true"></span>
  <img class="pc-mascot-img" src="imagem/mascote-entregador.webp" alt="" width="520" height="580" decoding="async">
  <span class="pc-mascot-road" aria-hidden="true"></span>
</div>`;
    },

    _pinSVG() {
        return `<svg width="34" height="44" viewBox="0 0 34 44" aria-hidden="true"><path d="M17 1C8.2 1 1 8 1 16.8 1 28.5 17 43 17 43s16-14.5 16-26.2C33 8 25.8 1 17 1Z" fill="#1d4ed8" stroke="#fff" stroke-width="2"/><circle cx="17" cy="16.5" r="6.2" fill="#fff"/></svg>`;
    },

    // ---------- Estado ----------
    initForStore(store) {
        this.store = store && Number.isFinite(+store.lat) && Number.isFinite(+store.lng) && (+store.lat || +store.lng)
            ? { lat: +store.lat, lng: +store.lng, address: store.address || '' } : (store && store.address ? { address: store.address } : null);
        this.ref = '';
        if (!this.loc) this.loc = this._readSaved();
        this._destroyMap();
    },

    _readSaved() {
        try {
            const v = JSON.parse(localStorage.getItem(this._KEY) || 'null');
            if (v && Number.isFinite(v.lat) && Number.isFinite(v.lng) && Date.now() - (v.at || 0) < this._MAX_AGE_MS) return v;
        } catch (_) {}
        return null;
    },

    _save() {
        try { if (this.loc) localStorage.setItem(this._KEY, JSON.stringify(this.loc)); } catch (_) {}
    },

    mapsUrl(lat, lng) {
        return `https://www.google.com/maps/search/?api=1&query=${(+lat).toFixed(6)},${(+lng).toFixed(6)}`;
    },

    _distanceKm() {
        if (!this.loc || !this.store || !Number.isFinite(this.store.lat)) return null;
        const f = (typeof utils !== 'undefined' && utils.getDistanceKm) ? utils.getDistanceKm : null;
        if (!f) return null;
        const d = f(this.store.lat, this.store.lng, this.loc.lat, this.loc.lng);
        return Number.isFinite(d) ? d : null;
    },

    // ---------- Render ----------
    render() {
        const el = document.getElementById('cart-delivery');
        if (!el) return;
        const has = !!this.loc;
        const dist = this._distanceKm();
        const distTxt = dist != null ? (dist < 1 ? `${Math.round(dist * 1000)} m da loja` : `${dist.toFixed(1).replace('.', ',')} km da loja`) : '';
        const addr = has ? (this.loc.address || `${this.loc.lat.toFixed(5)}, ${this.loc.lng.toFixed(5)}`) : '';
        const esc = (v) => (typeof utils !== 'undefined' && utils.escapeHTML) ? utils.escapeHTML(v) : String(v ?? '');
        el.innerHTML = `
            <div class="cdl-hero">
                <div class="cdl-mascot">${this.motoboySVG(150)}</div>
                <div class="cdl-hero-text">
                    <strong>Entrega Menu da Cidade</strong>
                    <span>Envie sua localização e a loja combina a entrega pelo WhatsApp.</span>
                </div>
            </div>
            ${has ? `
            <button type="button" class="cdl-map" onclick="deliveryLoc.openMaps()" aria-label="Abrir minha localização no mapa">
                <span class="cdl-map-canvas" id="cdl-map-canvas"></span>
                <span class="cdl-pin">${this._pinSVG()}<span class="cdl-pin-pulse"></span></span>
                <span class="cdl-map-open"><i class="fas fa-up-right-from-square"></i> Abrir no mapa</span>
            </button>
            <div class="cdl-addr">
                <span class="cdl-addr-ico"><i class="fas fa-location-dot"></i></span>
                <div class="cdl-addr-text">
                    <small>Entregar em${distTxt ? ` · ${esc(distTxt)}` : ''}</small>
                    <a href="${this.mapsUrl(this.loc.lat, this.loc.lng)}" target="_blank" rel="noopener">${esc(addr)}</a>
                    ${this.loc.accuracy ? `<em>Precisão de ~${Math.round(this.loc.accuracy)} m</em>` : ''}
                </div>
                <button type="button" class="cdl-refresh" onclick="deliveryLoc.locate(true)" aria-label="Atualizar localização" ${this._busy ? 'disabled' : ''}>
                    <i class="fas fa-location-crosshairs${this._busy ? ' fa-spin' : ''}"></i>
                </button>
            </div>
            <label class="cdl-ref">
                <span>Complemento ou referência (opcional)</span>
                <input type="text" maxlength="120" placeholder="Ex.: casa azul, apto 12, ao lado da farmácia" value="${esc(this.ref)}" oninput="deliveryLoc.ref=this.value">
            </label>` : `
            <button type="button" class="cdl-empty" onclick="deliveryLoc.locate(true)" ${this._busy ? 'disabled' : ''}>
                <span class="cdl-empty-pin">${this._pinSVG()}</span>
                <span class="cdl-empty-text">
                    <strong>${this._busy ? 'Buscando sua localização…' : 'Usar minha localização'}</strong>
                    <span>Toque para enviar onde você está. Só usamos para este pedido.</span>
                </span>
                <i class="fas ${this._busy ? 'fa-spinner fa-spin' : 'fa-location-crosshairs'}"></i>
            </button>`}
        `;
        if (has) this._drawMap();
    },

    _destroyMap() {
        if (this._map) { try { this._map.remove(); } catch (_) {} this._map = null; }
    },

    _drawMap() {
        this._destroyMap();
        const box = document.getElementById('cdl-map-canvas');
        if (!box || typeof L === 'undefined' || !this.loc) return;
        try {
            this._map = L.map(box, {
                zoomControl: false, attributionControl: true, dragging: false, scrollWheelZoom: false,
                doubleClickZoom: false, touchZoom: false, boxZoom: false, keyboard: false, tap: false
            }).setView([this.loc.lat, this.loc.lng], 17);
            L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
                maxZoom: 19, attribution: '© OpenStreetMap'
            }).addTo(this._map);
            if (this.loc.accuracy && this.loc.accuracy < 400) {
                L.circle([this.loc.lat, this.loc.lng], { radius: this.loc.accuracy, color: '#2563eb', weight: 1, fillOpacity: 0.08, interactive: false }).addTo(this._map);
            }
            // o drawer anima ao abrir: recalcula o tamanho depois
            setTimeout(() => { try { this._map && this._map.invalidateSize(); } catch (_) {} }, 250);
        } catch (_) { /* sem mapa: o endereço e o link continuam funcionando */ }
    },

    openMaps() {
        if (!this.loc) return;
        window.open(this.mapsUrl(this.loc.lat, this.loc.lng), '_blank', 'noopener');
    },

    // ---------- GPS + endereço ----------
    locate(userAction = false) {
        if (this._busy) return;
        if (!('geolocation' in navigator)) {
            ui.showToast('Seu aparelho não permite localização', 'warning');
            return;
        }
        this._busy = true; this.render();
        navigator.geolocation.getCurrentPosition(async (pos) => {
            const { latitude: lat, longitude: lng, accuracy } = pos.coords;
            this.loc = { lat, lng, accuracy, address: '', at: Date.now() };
            this._busy = false;
            this.render();
            try {
                const address = await this._reverse(lat, lng);
                if (this.loc && this.loc.lat === lat && this.loc.lng === lng) {
                    this.loc.address = address; this._save(); this.render();
                }
            } catch (_) { this._save(); }
        }, (err) => {
            this._busy = false; this.render();
            if (!userAction) return;
            const msg = err && err.code === 1
                ? 'Permita o acesso à localização nas configurações do navegador para enviar onde você está.'
                : 'Não foi possível obter sua localização. Verifique se o GPS está ligado e tente de novo.';
            ui.showToast(msg, 'warning', 5000);
        }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
    },

    async _reverse(lat, lng) {
        if (window.addressManager && addressManager._throttleNominatim) {
            try { await addressManager._throttleNominatim(); } catch (_) {}
        }
        const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1&accept-language=pt-BR`;
        const r = await fetch(url, { headers: { 'Accept': 'application/json' } });
        if (!r.ok) throw new Error('reverse ' + r.status);
        const j = await r.json();
        const a = j.address || {};
        const street = a.road || a.pedestrian || a.footway || a.residential || '';
        const num = a.house_number ? `, ${a.house_number}` : '';
        const bairro = a.suburb || a.neighbourhood || a.quarter || '';
        const city = a.city || a.town || a.village || a.municipality || '';
        const parts = [street ? street + num : '', bairro, city].filter(Boolean);
        return parts.join(' - ') || (j.display_name || '').split(',').slice(0, 3).join(',');
    },

    // ---------- Mensagem do pedido ----------
    messageLines() {
        if (!this.loc) return [];
        const lines = ['', '*📍 Entregar em:*'];
        if (this.loc.address) lines.push(this.loc.address);
        if (this.ref && this.ref.trim()) lines.push('Referência: ' + this.ref.trim());
        lines.push('Mapa: ' + this.mapsUrl(this.loc.lat, this.loc.lng));
        return lines;
    },
};

if (typeof window !== 'undefined') window.deliveryLoc = deliveryLoc;
