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
        return `
<svg class="pc-motoboy" width="${size}" height="${Math.round(size * 0.78)}" viewBox="0 0 120 94" role="img" aria-label="Motoboy PromoCity">
  <g class="pc-mb-speed" stroke="#93b4ff" stroke-width="3" stroke-linecap="round">
    <line x1="2" y1="44" x2="16" y2="44"/><line x1="6" y1="54" x2="22" y2="54"/><line x1="0" y1="64" x2="12" y2="64"/>
  </g>
  <g class="pc-mb-body">
    <!-- baú de entrega -->
    <rect x="18" y="30" width="30" height="27" rx="5" fill="#1d4ed8"/>
    <rect x="18" y="30" width="30" height="8" rx="4" fill="#2563eb"/>
    <circle cx="33" cy="46" r="7" fill="#fff"/>
    <path d="M30.6 49.6V42.4h3.1a2.4 2.4 0 0 1 0 4.8h-3.1" fill="none" stroke="#1d4ed8" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    <!-- moto -->
    <path d="M30 66 H70 L80 52 H92 L98 66" fill="none" stroke="#0f172a" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M44 66 C46 58 54 56 62 58 L72 58" fill="none" stroke="#2563eb" stroke-width="7" stroke-linecap="round"/>
    <path d="M86 52 L90 40 H97" fill="none" stroke="#0f172a" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="98" cy="58" r="2.6" fill="#fbbf24"/>
    <!-- piloto -->
    <path d="M58 57 L52 40 C51 36 54 33 58 33 L66 33 C70 33 72 36 71 40 L68 50" fill="#2563eb"/>
    <path d="M66 41 L82 45" stroke="#2563eb" stroke-width="6" stroke-linecap="round"/>
    <circle cx="83.5" cy="45.5" r="3.2" fill="#f2c7a5"/>
    <path d="M57 57 L64 66" stroke="#0f172a" stroke-width="6" stroke-linecap="round"/>
    <!-- capacete -->
    <circle cx="62" cy="22" r="13" fill="#1d4ed8"/>
    <path d="M62 9 A13 13 0 0 1 75 22 L66 22 C66 17 64 13 62 9 Z" fill="#2563eb"/>
    <path d="M64 20 H76 A3 3 0 0 1 76 27 H66 A3 3 0 0 1 64 24 Z" fill="#e0ecff"/>
    <rect x="52" y="18" width="6" height="3" rx="1.5" fill="#fff" opacity=".85"/>
  </g>
  <g class="pc-mb-wheels">
    <g class="pc-mb-wheel"><circle cx="30" cy="70" r="11" fill="#0f172a"/><circle cx="30" cy="70" r="4.5" fill="#cbd5e1"/></g>
    <g class="pc-mb-wheel"><circle cx="96" cy="70" r="11" fill="#0f172a"/><circle cx="96" cy="70" r="4.5" fill="#cbd5e1"/></g>
  </g>
  <ellipse cx="63" cy="88" rx="44" ry="3.5" fill="#0f172a" opacity=".08"/>
</svg>`;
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
                <div class="cdl-mascot">${this.motoboySVG(92)}</div>
                <div class="cdl-hero-text">
                    <strong>Entrega PromoCity</strong>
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
