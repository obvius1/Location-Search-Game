// Schermen voor Gent Location Game (gsm eerst): wizard bij de start, tabs Kaart · Flop · Meer,
// onderbladen per kaart en een melding bovenaan. Spellogica zit in game.js, de kaart in map.js.

const PHASES = { 1: 'Fase 1 · vroeg', 2: 'Fase 2 · midden', 3: 'Fase 3 · laat' };
const LIVE_KEY = 'liveLocation';
const DESKTOP_WIDTH = 900;
let RULES_LIST = [];
let OPTIONAL_RULE_TEXTS = [];

const ui = {
    screen: 'loading',      // 'wizard' of 'game'
    tab: 'cards',           // 'map', 'cards' of 'more'
    sheet: null,            // { type: 'card', cardId, mode, copyId, wijk, three, position } of { type: 'coords' | 'tour' }
    toast: null,
    undoable: false,
    toastAction: null,      // tik op de melding opent iets: { card }
    toastSticky: false,     // blijft staan tot je ze wegtikt (iets waar jullie op moeten antwoorden)
    legend: false,
    mapCtx: null,           // context op de grote kaart: { cardId, extra, title }
    pin: null,
    confirmReset: false,
    importOpen: false,      // tekstvak om de stand van je teamgenoot te plakken
    importError: null,
    plan: null,             // een plek uitproberen voor een positievraag: { cardId, pos, result }
    confirmLeave: false,    // online spel: bevestiging om zonder server verder te spelen
    invite: null,           // uitnodiging uit een link terwijl er al een spel loopt: { code, key }
    wizard: null
};

const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmtCoord = (p) => `${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}`;
const ARROW = '<svg class="arrow" width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M7 4l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2"/></svg>';
const ICONS = {
    map: '<path d="M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M9 3v15M15 6v15" stroke="currentColor" stroke-width="2"/>',
    cards: '<rect x="4" y="5" width="12" height="16" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 3h12v16" fill="none" stroke="currentColor" stroke-width="2"/>',
    more: '<path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" stroke-width="2"/>',
    coords: '<path d="M12 2v4M12 18v4M2 12h4M18 12h4" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="6" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="2" fill="currentColor"/>',
    bikeOn: '<circle cx="6" cy="16" r="3.5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="18" cy="16" r="3.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M6 16l4-7h5l3 7M10 9L8.5 6H7" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
    bikeOff: '<circle cx="6" cy="16" r="3.5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="18" cy="16" r="3.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M6 16l4-7h5l3 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M3 3l18 18" stroke="currentColor" stroke-width="2.5"/>',
    info: '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 11v6" stroke="currentColor" stroke-width="2.5"/><circle cx="12" cy="7.5" r="1.4" fill="currentColor"/>',
    expand: '<path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    pinOff: '<path d="M12 21c-4-5-7-8-7-12a7 7 0 0 1 14 0c0 4-3 7-7 12z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M4 4l16 16" stroke="currentColor" stroke-width="2.5"/>'
};

/* ===== Hulpfuncties ===== */

function parseCoords(text) {
    const parts = String(text || '').split(',').map(s => parseFloat(s.trim()));
    if (parts.length !== 2 || parts.some(n => !isFinite(n))) return null;
    return { lat: parts[0], lng: parts[1] };
}
function livePosition() {
    return currentLiveLat != null ? { lat: currentLiveLat, lng: currentLiveLng } : null;
}

/*
 * De positie die je voor een kaart doorstuurde (gekopieerd, via GPS of zelf ingetikt), onthouden op dit
 * toestel. Het antwoord van de tegenstander gaat over die plek, ook als je intussen verder gewandeld bent.
 */
const SENT_POS_KEY = 'sentPositions';
function sentPositions() {
    try {
        const saved = JSON.parse(localStorage.getItem(SENT_POS_KEY));
        return saved && saved.seed === Game.data().seed ? saved.positions : {};
    } catch { return {}; }
}
function rememberSentPos(cardId, text) {
    if (!parseCoords(text)) return;
    const positions = sentPositions();
    positions[cardId] = text;
    try { localStorage.setItem(SENT_POS_KEY, JSON.stringify({ seed: Game.data().seed, positions })); } catch { /* enkel deze sessie */ }
}
function livePref() {
    try { return localStorage.getItem(LIVE_KEY) !== 'false'; } catch { return true; }
}
function zoneRuleOn() {
    return getGameRule('zoneLockEnabled') !== false;
}
function isDesktop() {
    return window.innerWidth >= DESKTOP_WIDTH;
}
function wijkSelect(id, value, cls = '') {
    const names = CITY_NEIGHBORHOODS.map(n => n.name).sort((a, b) => a.localeCompare(b, 'nl'));
    return `<select class="input ${cls}" id="${id}"><option value="">Kies een wijk</option>${names.map(n => `<option ${n === value ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`;
}
function validList(valid, invalid) {
    return `<div class="valid">${valid.map(([n, extra]) => `<div><span class="mark yes">✓</span><span class="name">${esc(n)}</span><span class="d mono">${esc(extra || '')}</span></div>`).join('')}
        ${invalid.map(([n, extra]) => `<div class="off"><span class="mark no">✗</span><span class="name">${esc(n)}</span><span class="d">${esc(extra || '')}</span></div>`).join('')}</div>`;
}
async function copyText(text, btn) {
    const label = btn.textContent;
    let ok = false;
    try {
        await navigator.clipboard.writeText(text);
        ok = true;
    } catch {
        // Terugval zonder toetsenbord: onzichtbaar tekstvak, kopiëren, weer weg
        const area = document.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', '');
        area.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none';
        document.body.appendChild(area);
        area.select();
        try { ok = document.execCommand('copy'); } catch { ok = false; }
        area.remove();
        btn.blur();
    }
    btn.textContent = ok ? 'Gekopieerd' : 'Lukt niet';
    setTimeout(() => { if (btn.isConnected) btn.textContent = label; }, 2000);
}
async function loadRulesData() {
    try {
        const data = await (await fetch('./data/rules.json', { cache: 'no-cache' })).json();
        RULES_LIST = data.rules || [];
        OPTIONAL_RULE_TEXTS = (data.optionalRules || []).filter(r => r.key === 'zoneLockEnabled').map(r => r.text);
    } catch (error) {
        console.error('Fout bij laden spelregels:', error);
    }
}
// De optionele regel zit in de spelcode: "-Z" achteraan betekent "geen taken in uitgesloten zones".
// Zo hebben beide teams vanzelf dezelfde keuze, en geeft een andere keuze ook andere kaarten.
const RULE_SUFFIX = '-Z';
const normCode = (code) => String(code || '').trim().toUpperCase();
const ruleFromCode = (code) => normCode(code).endsWith(RULE_SUFFIX);
const codeBase = (code) => ruleFromCode(code) ? normCode(code).slice(0, -RULE_SUFFIX.length) : normCode(code);
const codeWithRule = (code, on) => codeBase(code) + (on ? RULE_SUFFIX : '');

function newWizard() {
    return {
        step: 1, code: generateSeed(), zoneLock: true, location: null, accuracy: null, gpsBusy: false, gpsError: null,
        photos: {}, notes: { straat: '', eenrichting: null, boom: null },
        // Met spelserver: zonder internet spelen (local), code om mee te doen, bezig met de server, foutmelding
        local: false, joinCode: '', busy: false, error: null
    };
}

/* ===== Opstart ===== */

const UI = {
    /** Wordt aangeroepen door map.js als zones of live positie veranderen */
    refreshMapStatus() {
        if (mapVisible()) renderMapOverlay();
    },
    /** De rode zones zijn opnieuw berekend: het percentage in de Flop bijwerken */
    zonesUpdated() {
        const left = $('#pct-left');
        if (left) left.textContent = fmtPct(percentOpen(mergedExclusion, false));
    }
};

/** Is de kaart met haar knoppen zichtbaar? Op desktop altijd, op gsm enkel in de Kaart-tab zonder onderblad. */
function mapVisible() {
    return ui.screen === 'game' && (isDesktop() || (ui.tab === 'map' && !ui.sheet));
}

/* ===== Breedte van de desktopkolom (versleepbaar) ===== */
const SIDE_KEY = 'sideWidth';
const SIDE_DEFAULT = 440;
const SIDE_MIN = 360;
const sideMax = () => Math.max(SIDE_MIN, Math.min(720, Math.round(window.innerWidth * 0.6)));

function setSideWidth(px, save = false) {
    const w = Math.round(Math.min(sideMax(), Math.max(SIDE_MIN, px)));
    document.documentElement.style.setProperty('--side', w + 'px');
    const handle = $('#side-resizer');
    handle.setAttribute('aria-valuenow', String(w));
    handle.setAttribute('aria-valuemin', String(SIDE_MIN));
    handle.setAttribute('aria-valuemax', String(sideMax()));
    if (save) { try { localStorage.setItem(SIDE_KEY, String(w)); } catch { /* enkel deze sessie */ } }
    if (map) map.invalidateSize();
    return w;
}
function savedSideWidth() {
    try { return parseInt(localStorage.getItem(SIDE_KEY), 10) || SIDE_DEFAULT; } catch { return SIDE_DEFAULT; }
}

(function initSideResizer() {
    const handle = $('#side-resizer');
    let frame = null;
    handle.addEventListener('pointerdown', (e) => {
        if (!isDesktop()) return;
        e.preventDefault();
        handle.setPointerCapture(e.pointerId);
        handle.classList.add('dragging');
        $('#app').classList.add('resizing');
    });
    handle.addEventListener('pointermove', (e) => {
        if (!handle.hasPointerCapture(e.pointerId)) return;
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => setSideWidth(window.innerWidth - e.clientX));
    });
    const stop = (e) => {
        if (!handle.hasPointerCapture(e.pointerId)) return;
        handle.releasePointerCapture(e.pointerId);
        handle.classList.remove('dragging');
        $('#app').classList.remove('resizing');
        setSideWidth(window.innerWidth - e.clientX, true);
    };
    handle.addEventListener('pointerup', stop);
    handle.addEventListener('pointercancel', stop);
    handle.addEventListener('dblclick', () => setSideWidth(SIDE_DEFAULT, true));
    handle.addEventListener('keydown', (e) => {
        const step = e.shiftKey ? 60 : 20;
        const now = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--side'), 10) || SIDE_DEFAULT;
        if (e.key === 'ArrowLeft') { e.preventDefault(); setSideWidth(now + step, true); }
        if (e.key === 'ArrowRight') { e.preventDefault(); setSideWidth(now - step, true); }
        if (e.key === 'Home') { e.preventDefault(); setSideWidth(SIDE_DEFAULT, true); }
    });
    setSideWidth(savedSideWidth());
})();

// Wisselen tussen gsm- en desktopweergave (venster groter of kleiner maken)
let wasDesktop = null;
let resizeTimer = null;
window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
        if (ui.screen === 'loading') return;
        setSideWidth(savedSideWidth());   // blijft binnen de grenzen als het venster smaller wordt
        if (wasDesktop !== isDesktop()) render();
        else if (map) map.invalidateSize();
    }, 150);
});

document.addEventListener('DOMContentLoaded', async () => {
    Online.load();
    try {
        await Promise.all([loadZones(), loadNeighborhoods(), loadRailwayData(), loadCards(), loadRulesData(), Online.detect()]);
    } catch (error) {
        // Zonder kaarten of geodata kan de app niet starten: zeg dat, in plaats van een leeg scherm
        $('#panel').innerHTML = `<div class="pad"><h2 class="step-title">Laden lukt niet</h2>
            <button class="btn btn-main" id="reload">Opnieuw proberen</button></div>`;
        return;
    }

    initializeMap();
    loadStreets();
    if (Game.restore()) {
        ui.screen = 'game';
        ui.tab = 'map';
        updateExclusionZones();
        showBikeOnMap();
    } else {
        ui.screen = 'wizard';
        ui.wizard = newWizard();
        ui.wizard.zoneLock = zoneRuleOn();
    }
    if (livePref()) startLiveLocation();

    // Klik op de kaart tijdens het instellen van de locatie: fiets daar zetten
    map.on('click', (event) => {
        if (ui.screen === 'wizard' && ui.wizard.step === 2) {
            setWizardLocation(event.latlng);
            // Op het hele speelveld zit een vingertik al gauw een straat naast: zoom in zodat je de pin precies kan verslepen.
            // Rond de plek van de tik, zodat een dubbeltik op dezelfde plek blijft en de pin niet verspringt.
            if (map.getZoom() < 16 && isWithinGameZone(event.latlng.lat, event.latlng.lng).valid) map.setZoomAround(event.containerPoint, 17);
        }
        else if (planActive()) setPlanPos(event.latlng);
    });

    render();
    setTimeout(() => fitToField(), 60);
    startOnline();
});

window.addEventListener('beforeunload', () => {
    if (liveWatchId !== null) navigator.geolocation.clearWatch(liveWatchId);
});

function showBikeOnMap() {
    setBikeMarker(Game.bike(), { visible: Game.showBike() });
}

/* ===== Weergave ===== */

function render() {
    // Op desktop is de kaart altijd zichtbaar: geen aparte Kaart-tab
    if (isDesktop() && ui.tab === 'map') ui.tab = 'cards';
    wasDesktop = isDesktop();
    $('#app').classList.toggle('wizard', ui.screen === 'wizard');
    document.documentElement.style.setProperty('--top-h', $('#top').offsetHeight + 'px');
    renderHeader();
    renderTabs();
    renderPanel();
    renderMapOverlay();
    renderOverlay();
    if (map) map.invalidateSize();
    syncWakeLock();
    protectStorage();
}

function renderHeader() {
    if (ui.screen === 'wizard') {
        $('#top-title').textContent = 'Nieuw spel';
        $('#top-sub').textContent = `stap ${ui.wizard.step}/3`;
        return;
    }
    const titles = { map: 'Kaart', cards: 'Flop', more: 'Meer' };
    $('#top-title').textContent = isDesktop() ? 'Jet Lag: The Knock-Off' : titles[ui.tab];
    $('#top-sub').textContent = `${Game.data().seed} · ${Game.solved().length} opgelost${onlineStatusSuffix()}`;
}

function renderTabs() {
    const tabs = $('#tabs');
    tabs.hidden = ui.screen !== 'game';
    updateBadge();
    if (tabs.hidden) return;
    const flopCount = Game.flop().length;
    // Online: wat op jullie wacht (een antwoord dat nog ingevuld moet worden) gaat voor
    const asked = waitingCount();
    const badge = asked ? `<span class="count alert" aria-label="${asked} wacht op jullie">${asked}</span>` : flopCount ? `<span class="count">${flopCount}</span>` : '';
    tabs.innerHTML = [['map', 'Kaart'], ['cards', 'Flop'], ['more', 'Meer']].map(([key, label]) =>
        `<button class="tab" role="tab" aria-selected="${ui.tab === key}" data-tab="${key}">
            <svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[key]}</svg>${label}${key === 'cards' ? badge : ''}
        </button>`).join('');
}

function renderPanel() {
    const panel = $('#panel');
    let html = '';
    if (ui.screen === 'wizard') {
        if (ui.wizard.step !== 2) html = renderWizard();
    } else if (!ui.sheet) {
        if (ui.tab === 'cards') html = renderCards();
        if (ui.tab === 'more') html = renderMore();
    } else if (isDesktop()) {
        // Op desktop ligt het onderblad rechts, dus het paneel mag blijven
        if (ui.tab === 'cards') html = renderCards();
        if (ui.tab === 'more') html = renderMore();
    }
    panel.hidden = !html;
    if (html) {
        const scroll = panel.scrollTop;
        panel.innerHTML = html;
        panel.scrollTop = scroll;
        showStreets();      // stap 3: de straten bij de pin staan er meteen
    }
}

/* ===== Kaart-overlay ===== */

function iconButton(attrs, icon, label, pressed = null) {
    return `<button class="map-btn" ${attrs} aria-label="${label}" title="${label}" ${pressed === null ? '' : `aria-pressed="${pressed}"`}><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg></button>`;
}

function renderMapOverlay() {
    const overlay = $('#map-overlay');
    if (!mapVisible()) { overlay.innerHTML = ''; return; }
    const showBike = Game.showBike();
    const ctxCard = ui.mapCtx && Game.card(ui.mapCtx.cardId);
    let zoneChip = '';
    if (zoneRuleOn()) {
        const pos = livePosition();
        if (!pos) zoneChip = `<div class="map-chip zone-chip">${liveTrackingEnabled ? 'Wacht op je GPS-positie' : 'Live locatie staat uit'}</div>`;
        else if (isPointExcluded(pos.lat, pos.lng)) zoneChip = '<div class="map-chip zone-chip bad">Uitgesloten zone · geen taken hier</div>';
        else zoneChip = '<div class="map-chip zone-chip">Open zone · taken mogen</div>';
    }
    overlay.innerHTML = `
        <div class="map-tl">
            <div class="map-chip pct" title="Deel van het speelveld waar de fiets van de tegenstander nog kan liggen"><strong>${fmtPct(percentOpen(mergedExclusion, false))}</strong> nog mogelijk</div>
            ${ctxCard ? `<div class="map-chip ctx-chip">${ui.returnSheet ? `<button class="ctx-back" id="ctx-back" aria-label="Terug naar de kaart">‹ <span>${esc(ui.mapCtx.title)}</span></button>` : `<span>${esc(ui.mapCtx.title)}</span>`}<button id="clear-ctx" aria-label="Context wissen">×</button></div>` : ''}
            ${planActive() ? planChip() : ''}
        </div>
        <div class="map-tr">
            ${iconButton('data-open="coords"', ICONS.coords, 'Coördinaten')}
            ${iconButton('id="toggle-bike"', showBike ? ICONS.bikeOn : ICONS.bikeOff, showBike ? 'Fiets verbergen' : 'Toon mijn fiets', showBike)}
            ${ui.pin ? iconButton('id="clear-pin"', ICONS.pinOff, 'Pin wissen') : ''}
            ${iconButton('id="toggle-legend"', ICONS.info, 'Legende', ui.legend)}
        </div>
        ${ui.legend ? `<div class="map-legend">
            <span><i class="sw sw-area"></i>Uitgesloten</span>
            <span><i class="sw sw-dot"></i>Jij (live)</span>
            <span><i class="sw sw-pin" style="--pin:#2AAD27"></i>Jouw fiets${showBike ? '' : ' (verborgen)'}</span>
            <span><i class="sw sw-mid"></i>WEC (midden)</span>
            <span><i class="sw sw-block" style="--c:rgba(196,138,0,.8)"></i>R40</span>
            <span><i class="sw sw-block" style="--c:rgba(42,111,174,.7)"></i>Leie-Schelde</span>
        </div>` : ''}
        <div class="map-bl">${zoneChip}</div>`;
}

/* ===== Kaarten (de gedeelde flop) ===== */

function renderCards() {
    const flop = Game.flop();
    const group = (phase) => {
        const list = flop.filter(c => c.phase === phase);
        return `<section class="block"><h2 class="head"><i class="line-mark lm${phase}"></i><span style="white-space:nowrap">${PHASES[phase]}</span><span class="n">${list.length} in flop · ${Game.deckLeft(phase)} in deck</span></h2>
            ${list.length ? `<div class="list">${list.map(c => `<button class="row" data-card="${esc(c.id)}">
                <div class="txt"><div class="q">${esc(c.task)}</div><div class="meta">${esc(c.question)}</div></div>${ARROW}</button>`).join('')}</div>`
                : '<p class="why">Geen kaarten meer in deze fase.</p>'}</section>`;
    };
    const solved = [...Game.solved()].reverse();
    return `<div class="pad">
        ${onlineFlopTop()}${group(1)}${group(2)}${group(3)}
        ${solved.length ? `<section class="block"><h2 class="head">Opgelost<span class="by-legend"><span><i class="by-us"></i>Wij</span><span><i class="by-them"></i>Tegenstander</span></span><span class="n">${solved.length}</span></h2>
            <div class="list">${solved.map(s => {
                const card = Game.card(s.cardId);
                const said = s.by === 'them' && (s.answer.copy || s.answer).answer;
                const meta = s.by === 'them' ? (said ? `Tegenstander · jullie antwoord: ${said}` : 'De tegenstander was eerst')
                    : Online.session && Game.needsAnswer(s) ? 'Jullie · antwoord nog invullen' : `Jullie · ${Game.answerText(card, s.answer)}`;
                const at = solvedClock(s);
                return `<button class="row done" data-card="${esc(s.cardId)}"><i class="by-mark ${s.by === 'them' ? 'by-them' : 'by-us'}" aria-label="${s.by === 'them' ? 'Opgelost door de tegenstander' : 'Opgelost door jullie'}"></i><div class="txt"><div class="q">${esc(card.question)}</div><div class="meta">${esc(meta)}</div></div>${at ? `<span class="at mono" title="Speeltijd">${at}</span>` : ''}${ARROW}</button>`;
            }).join('')}</div></section>` : ''}
    </div>`;
}

/* ===== Kaartvenster ===== */

function openCard(cardId) {
    if (ui.toastAction && ui.toastAction.card === cardId) hideToast();
    const s = Game.solvedOf(cardId);
    const answer = s ? (s.answer.copy || s.answer) : {};
    // Positie bij de vraag: wat al bij het antwoord staat, anders wat je voor deze kaart doorstuurde.
    // De positie van de gsm nu enkel zolang de kaart in de flop ligt: is ze er al uit (de tegenstander
    // antwoordde al), dan sta je misschien niet meer waar je de vraag stelde, en dat geeft een foute zone.
    const pos = answer.position || parseCoords(sentPositions()[cardId]) || (s ? null : livePosition());
    ui.sheet = {
        type: 'card', cardId, mode: s ? s.by : null, solved: !!s,
        copyId: s && s.answer.copy ? s.answer.copy.cardId : null,
        wijk: answer.wijk || '',
        three: answer.three ? [...answer.three] : ['', '', ''],
        position: pos ? fmtCoord(pos) : '',
        // Wat jij overneemt van de tegenstander als zij eerst waren: hun coördinaten, wijk of 3 wijken
        oppPos: '', hideWijk: '', hideThree: ['', '', ''],
        error: null, busy: false, gpsBusy: false
    };
    showSheetContext();
}

/**
 * Zet het open kaartvenster gelijk met de stand. Online kan het andere team (of een teamgenoot) de
 * kaart intussen oplossen of terugzetten. Geeft true als het venster daardoor iets anders toont.
 */
function syncSheetMode() {
    const sh = ui.sheet;
    const s = Game.solvedOf(sh.cardId);
    const before = `${sh.mode}|${sh.copyId}`;
    if (s) {
        sh.mode = s.by;
        if (s.answer.copy) sh.copyId = s.answer.copy.cardId;
    } else if (sh.solved) {
        sh.mode = null;
        sh.copyId = null;
    }
    sh.solved = !!s;
    return before !== `${sh.mode}|${sh.copyId}`;
}

function clearHideInputs() {
    Object.assign(ui.sheet, { oppPos: '', hideWijk: '', hideThree: ['', '', ''] });
}

/** Wat jij invulde van de tegenstander, om op de kaart te tonen */
function hideExtra() {
    const sh = ui.sheet;
    return { position: parseCoords(sh.oppPos), wijk: sh.hideWijk || '', three: (sh.hideThree || []).filter(Boolean) };
}

function sheetTarget() {
    const sh = ui.sheet;
    return sh.copyId ? Game.card(sh.copyId) : Game.card(sh.cardId);
}

function sheetExtra() {
    const sh = ui.sheet;
    return { wijk: sh.wijk, three: sh.three, position: parseCoords(sh.position) };
}

/** Toon op de kaart waar de (gekopieerde) vraag over gaat, boven het onderblad */
function showSheetContext() {
    const target = sheetTarget();
    if (target.answerType === 'copyQuestion') { clearCardContext(); return; }
    // Aan de kant van de tegenstander tekenen we pas iets als jij hun gegevens invult
    showCardContext(target, ui.sheet.mode === 'them' ? hideExtra() : sheetExtra());
}

function fitAboveSheet() {
    const sheet = $('.sheet');
    fitToContext(sheet && !isDesktop() ? sheet.offsetHeight : 0);
}

function closeSheet() {
    ui.sheet = null;
    if (ui.mapCtx) showCardContext(Game.card(ui.mapCtx.cardId), ui.mapCtx.extra);
    else clearCardContext();
    render();
}

/** Volgorde om door te bladeren: de flop zoals in de lijst, of de opgeloste kaarten */
function sheetNavList(cardId) {
    if (Game.solvedOf(cardId)) return [...Game.solved()].reverse().map(s => s.cardId);
    return [1, 2, 3].flatMap(phase => Game.flop().filter(c => c.phase === phase).map(c => c.id));
}

function cardSheet() {
    const html = cardSheetMain();
    const cardId = ui.sheet.cardId;
    if (!Game.solvedOf(cardId) || onlineWait()) return html;
    // Opgeloste kaart: terugzetten als er per ongeluk iets verkeerd gekozen werd
    const copier = Game.copiedBy(cardId);
    return html + `<section class="block reopen"><h2 class="head" style="font-size:17px">Verkeerd gekozen?</h2>
        ${copier
            ? `<p class="why">Deze vraag werd gekopieerd met “${esc(copier.question)}”. Zet eerst die kaart terug in de flop.</p>`
            : `<p class="why">${Online.session ? 'De kaart gaat bij beide teams terug in de flop.' : 'Zet de kaart terug in de flop.'} Het antwoord en de zone verdwijnen, en de kaart die in de plaats kwam gaat terug naar het deck.</p>
               <button class="btn btn-quiet" data-reopen="${esc(cardId)}">Terug in de flop</button>`}</section>`;
}

/** Kop van het kaartvenster: fase, bladeren, sluiten, de taak (als die nog te doen is) en de vraag */
function sheetHead(card, showTask) {
    const list = sheetNavList(card.id);
    const pos = list.indexOf(card.id);
    const nav = list.length > 1 && pos !== -1 ? `<div class="sheet-nav">
            <button class="nav-btn" data-nav="${esc(list[pos - 1] || '')}" ${pos === 0 ? 'disabled' : ''} aria-label="Vorige kaart">‹</button>
            <button class="nav-btn" data-nav="${esc(list[pos + 1] || '')}" ${pos === list.length - 1 ? 'disabled' : ''} aria-label="Volgende kaart">›</button></div>` : '';
    return `<div class="sheet-head"><span class="phase"><i class="line-mark lm${card.phase}"></i>${PHASES[card.phase]}</span>${nav}<button class="close" data-close aria-label="Sluiten">×</button></div>
        ${showTask ? `<h2 class="task">${esc(card.task)}</h2>` : ''}
        <div class="ask"><div class="k">Vraag</div><div class="v">${esc(card.question)}</div></div>
        ${card.link ? `<a class="link" href="${esc(card.link)}" target="_blank" rel="noopener">Meer info</a>` : ''}`;
}

function cardSheetMain() {
    const sh = ui.sheet;
    const card = Game.card(sh.cardId);
    const s = Game.solvedOf(card.id);
    const head = sheetHead(card, !sh.mode);
    const back = s ? '' : '<button class="link" data-mode="">← Andere keuze</button>';
    const error = sh.error ? `<div class="note bad">${esc(sh.error)}</div>` : '';

    // Online: het spel kan nog niet beginnen. De kaart is dan enkel om te lezen.
    const wait = onlineWait();
    if (wait) {
        const summary = !s ? '' : s.by === 'us'
            ? `<div class="field"><span class="label">Antwoord van de tegenstander</span><div class="answer-big small">${esc(Game.answerText(card, s.answer))}</div></div>`
            : '<p class="why">Deze kaart is opgelost door de tegenstander.</p>';
        return sheetHead(card, !s) + summary + `<div class="status-line">${wait}</div>`;
    }

    if (!sh.mode) {
        const pos = livePosition();
        const ruleNote = zoneRuleOn() && pos && isPointExcluded(pos.lat, pos.lng)
            ? '<div class="note bad"><strong>Je staat in een uitgesloten zone.</strong> Volgens de optionele regel doe je deze taak hier niet.</div>' : '';
        return head + ruleNote + error + `<div class="field sheet-foot"><span class="label">Wie deed de taak eerst?</span>
            <div class="pair"><button class="btn btn-main" data-mode="us">Wij</button><button class="btn" data-mode="them">De tegenstander</button></div></div>`;
    }

    // Museumkaart: eerst kiezen welke vraag gekopieerd wordt
    if (card.answerType === 'copyQuestion') {
        if (!sh.copyId) {
            const list = Game.copyCandidates(sh.mode);
            if (!list.length) {
                return head + `<div class="note">${sh.mode === 'us' ? 'De tegenstander stelde jullie nog geen vraag die je kan kopiëren.' : 'Jullie stelden nog geen vraag die de tegenstander kan kopiëren.'} Deze kaart blijft in de flop tot er iets te kopiëren valt.</div>${back}`;
            }
            const intro = sh.mode === 'us' ? 'Welke vraag van de tegenstander kopiëren jullie?' : 'Welke van jullie vragen kopieert de tegenstander?';
            return head + `<div class="field"><span class="label">${intro}</span><div class="list">${list.map(c =>
                `<button class="row" data-copy-pick="${esc(c.id)}"><div class="txt"><div class="q">${esc(c.question)}</div></div>${ARROW}</button>`).join('')}</div></div>${back}`;
        }
        const copied = Game.card(sh.copyId);
        const chosen = `<div class="ask"><div class="k">Gekopieerde vraag</div><div class="v">${esc(copied.question)}</div></div>`;
        const reselect = s ? '' : '<button class="link" id="copy-reselect">← Andere vraag kopiëren</button>';
        if (sh.mode === 'us') {
            const current = s && s.by === 'us' && s.answer.copy ? s.answer.copy : null;
            return head + chosen + error + seekControls(copied, current) + reselect;
        }
        return head + chosen + error + `<div class="field"><span class="label">Jouw antwoord over je fiets</span>${hideBlock(copied)}</div>` +
            (s ? '<p class="why">Deze kaart is opgelost door de tegenstander.</p>' : `${reselect}<div class="sheet-foot"><button class="btn btn-main" data-them-done>Geantwoord, kaart uit de flop</button></div>`);
    }

    if (sh.mode === 'us') {
        const current = s && s.by === 'us' ? s.answer : null;
        return head + error + seekControls(card, current) + back;
    }
    return head + error + `<div class="field"><span class="label">Jouw antwoord over je fiets</span>${hideBlock(card)}</div>
        ${s ? '<p class="why">Deze kaart is opgelost door de tegenstander.</p>' : `${back}<div class="sheet-foot"><button class="btn btn-main" data-them-done>Geantwoord, kaart uit de flop</button></div>`}`;
}

/** Antwoordknoppen als jullie eerst waren */
function seekControls(card, current) {
    const sh = ui.sheet;
    const chosen = current ? current.answer : null;
    if (!Game.asksQuestion(card)) {
        return `<div class="field"><span class="label">${card.requiresAnswer === false ? 'Jullie deden de taak eerst' : 'Antwoord van de tegenstander'}</span>
            <button class="btn btn-main" data-answer="__task">${card.requiresAnswer === false ? 'Taak voltooid' : 'Ontvangen'}</button></div>`;
    }
    let extra = '';
    let options = Game.answerOptions(card);
    if (Game.needsPosition(card)) {
        extra = `<div class="field"><label for="seek-pos">${Game.solvedOf(sh.cardId) ? 'De positie die jullie doorstuurden' : 'Jouw positie (stuur door naar de tegenstander)'}</label>
            <div class="inline"><input class="input mono" id="seek-pos" value="${esc(sh.position)}" placeholder="51.0543, 3.7234" inputmode="decimal"><button class="btn" id="copy-seek-pos">Kopieer</button></div>
            <button class="link" id="seek-gps" ${sh.gpsBusy ? 'disabled' : ''}>${sh.gpsBusy ? 'GPS zoeken…' : 'Gebruik mijn GPS'}</button>
            ${canShowBigMap() ? '<button class="link" id="plan-pos">Probeer een plek op de kaart</button>' : ''}
            ${Game.wijkFromPosition(card) ? `<p class="why" id="seek-wijk-info">${seekWijkInfo(card)}</p>` : ''}</div>`;
    }
    if (card.answerType === 'SameOrAdjacentNeighborhood') {
        const adjacent = sh.wijk ? getAdjacentNeighborhoods(sh.wijk) : [];
        extra = `<div class="field"><label for="seek-wijk">Wijk waar jullie de taak afrondden</label>${wijkSelect('seek-wijk', sh.wijk)}
            ${adjacent.length ? `<p class="why">Buurwijken: ${adjacent.map(shortWijk).map(esc).join(', ')}</p>` : ''}</div>`;
    }
    if (card.answerType === 'eliminateNeighborhood') {
        extra = [0, 1, 2].map(i => `<div class="field"><label for="seek-elim-${i}">Wijk ${i + 1} die jullie noemen</label>${wijkSelect(`seek-elim-${i}`, sh.three[i], 'seek-elim')}</div>`).join('');
        const filled = sh.three.filter(Boolean);
        options = new Set(filled).size === 3 ? filled : null;
        if (!options) return extra + '<p class="why">Kies 3 verschillende wijken. Daarna duid je aan welke de tegenstander elimineerde.</p>';
        return extra + `<div class="field"><span class="label">Welke wijk elimineerde de tegenstander?</span><div class="options">${options.map(o =>
            `<button class="option" data-answer="${esc(o)}" aria-pressed="${chosen === o}"><i class="ring"></i>${esc(o)}</button>`).join('')}</div></div>`;
    }
    const choices = options.length === 2
        ? `<div class="pair">${options.map(o => `<button class="btn ${chosen === o ? 'btn-main' : ''}" data-answer="${esc(o)}">${esc(o)}</button>`).join('')}</div>`
        : `<div class="options">${options.map(o => `<button class="option" data-answer="${esc(o)}" aria-pressed="${chosen === o}"><i class="ring"></i>${esc(o)}</button>`).join('')}</div>`;
    return extra + `<div class="field"><span class="label">Antwoord van de tegenstander</span>${choices}</div>`;
}

/** Welke wijk hoort bij de ingevulde positie (voor wijk- en fietsdiefstalvragen) */
function seekWijkInfo(card) {
    const pos = parseCoords(ui.sheet.position);
    if (!pos) return 'Vul je positie in om je wijk te zien.';
    const here = getNeighborhoodAtLocation(pos.lat, pos.lng);
    if (!here) return 'Die positie ligt in geen enkele wijk.';
    if (card.answerType === 'theftCompare') return `Jullie staan in ${esc(here.name)}: ${BIKE_THEFTS[here.name] ?? '?'} fietsdiefstallen in 2024.`;
    return `Jullie staan in ${esc(here.name)}.`;
}

/** Wat jij antwoordt over je fiets als de tegenstander eerst was */
function hideBlock(card) {
    const info = Game.hideAnswer(card);
    const sh = ui.sheet;
    // Wat je intikte staat in ui.sheet: online tekent de app het venster opnieuw als de stand verandert
    const opp = `value="${esc(sh.oppPos || '')}"`;
    switch (info.kind) {
        case 'big': return `<div class="answer-big ${info.tone || ''} ${info.small ? 'small' : ''}">${esc(info.text)}</div>${info.why ? `<p class="why">${esc(info.why)}</p>` : ''}`;
        case 'valid': return `<div class="field"><span class="label">${esc(info.label)}</span>${validList(info.valid, info.invalid)}</div>`;
        case 'distance': return `<div class="field"><label for="opp-pos">Coördinaten die de tegenstander stuurt</label><input class="input mono" id="opp-pos" ${opp} placeholder="51.0543, 3.7234" inputmode="decimal" data-radius="${info.radius}"></div><div id="dist-out" class="block"></div>`;
        case 'coords': return `<div class="field"><label for="opp-pos">Coördinaten die de tegenstander stuurt</label><input class="input mono" id="opp-pos" ${opp} placeholder="51.0543, 3.7234" inputmode="decimal"></div><div id="coords-out" class="block"></div>`;
        case 'wijk': return `<div class="field"><label for="hide-wijk">Wijk die de tegenstander noemt</label>${wijkSelect('hide-wijk', sh.hideWijk || '')}</div><div id="wijk-out" class="block"></div>`;
        case 'elim': return [0, 1, 2].map(i => `<div class="field"><label for="hide-elim-${i}">Wijk ${i + 1}</label>${wijkSelect(`hide-elim-${i}`, (sh.hideThree || [])[i] || '', 'hide-elim')}</div>`).join('') + '<div id="elim-out" class="block"></div>';
        default: return `<p>${esc(info.text || '')}</p>`;
    }
}

function updateHideOutputs() {
    const dist = $('#dist-out');
    if (dist) {
        const input = $('#opp-pos'), p = parseCoords(input.value), radius = +input.dataset.radius;
        if (!p) dist.innerHTML = '<p class="why">Plak de coördinaten als “51.0543, 3.7234”.</p>';
        else {
            const r = Game.distanceAnswer(p, radius);
            dist.innerHTML = `<div class="answer-big ${r.yes ? 'yes' : 'no'}">${r.yes ? 'Ja' : 'Nee'}</div><p class="why">Je fiets staat op ${formatMeters(r.distance)} van hun positie. De grens is ${formatMeters(radius)}.</p>`;
        }
    }
    const coordsOut = $('#coords-out');
    if (coordsOut) {
        const p = parseCoords($('#opp-pos').value);
        if (!p) coordsOut.innerHTML = '<p class="why">Plak de coördinaten als “51.0543, 3.7234”.</p>';
        else {
            const r = Game.positionAnswer(sheetTarget(), p);
            coordsOut.innerHTML = r.error ? `<div class="note bad">${esc(r.error)}</div>`
                : `<div class="answer-big ${r.tone || ''}">${esc(r.text)}</div><p class="why">${esc(r.why)}</p>`;
        }
    }
    const wijkOut = $('#wijk-out');
    if (wijkOut) {
        const w = $('#hide-wijk').value;
        if (!w) wijkOut.innerHTML = '';
        else {
            const r = Game.wijkAnswer(w);
            wijkOut.innerHTML = `<div class="answer-big ${r.yes ? 'yes' : 'no'}">${r.yes ? 'Ja' : 'Nee'}</div><p class="why">Je fiets staat in ${esc(r.own || 'geen wijk')}. ${r.yes ? (w === r.own ? 'Dat is dezelfde wijk.' : `${esc(w)} grenst eraan.`) : `${esc(w)} grenst er niet aan.`}</p>`;
        }
    }
    const elimOut = $('#elim-out');
    if (elimOut) {
        const three = [...document.querySelectorAll('.hide-elim')].map(s => s.value);
        if (three.some(w => !w) || new Set(three).size < 3) elimOut.innerHTML = '<p class="why">Kies de 3 verschillende wijken die de tegenstander noemt.</p>';
        else {
            const r = Game.elimAnswer(three);
            elimOut.innerHTML = `<div class="field"><span class="label">Elimineer één van deze</span>${validList(r.valid.map(w => [w]), r.ownInList ? [[r.own, 'daar staat je fiets']] : [])}</div>`;
        }
    }
}

/* ===== Coördinaten ===== */

function coordsSheet() {
    const pos = livePosition();
    return `<div class="sheet-head"><span>Coördinaten</span><button class="close" data-close aria-label="Sluiten">×</button></div>
        <div class="field"><span class="label">Jouw positie nu</span>
            ${pos ? `<div class="inline"><input class="input mono" value="${fmtCoord(pos)}" readonly aria-label="Jouw positie"><button class="btn" data-copy-text="${fmtCoord(pos)}">Kopieer</button></div>`
                : '<p class="why">Nog geen GPS-positie. Zet live locatie aan onder Meer, of wacht even buiten.</p>'}
        </div>
        <div class="field"><label for="check-pos">Coördinaten nakijken</label>
            <input class="input mono" id="check-pos" placeholder="51.0543, 3.7234" inputmode="decimal"></div>
        <div id="check-out" class="block"></div>`;
}

function updateCheckOutput() {
    const out = $('#check-out');
    if (!out) return;
    const p = parseCoords($('#check-pos').value);
    if (!p) { out.innerHTML = ''; return; }
    const inField = isWithinGameZone(p.lat, p.lng).valid;
    const bike = Game.bike(), me = livePosition();
    const excluded = inField && isPointExcluded(p.lat, p.lng);
    const rows = [
        ['Speelveld', inField ? 'Binnen het speelveld' : 'Buiten het speelveld', inField ? 'yes' : 'no'],
        bike ? ['Tot jouw fiets', formatMeters(calculateDistance(p.lat, p.lng, bike.lat, bike.lng)), ''] : null,
        me ? ['Tot jou', formatMeters(calculateDistance(p.lat, p.lng, me.lat, me.lng)), ''] : null,
        inField ? ['Jouw kaart', excluded ? 'In een uitgesloten zone' : 'In een open zone', excluded ? 'no' : 'yes'] : null
    ].filter(Boolean);
    out.innerHTML = `<dl class="kv">${rows.map(([k, v, c]) => `<dt>${k}</dt><dd class="${c}">${v}</dd>`).join('')}</dl>
        <button class="btn" id="pin-to-map">Toon op de kaart</button>`;
}

/* ===== Rondleiding: hoe werkt het spel ===== */

const TOUR_LOCAL = [
    ['Verstop je fiets, vind die van hen', `
        <p>Twee teams verstoppen elk een fiets binnen ${formatMeters(GAME_RADIUS)} rond de WEC. Wie als eerste de fiets van het andere team vindt, wint.</p>
        <p>Er is geen server: elk toestel houdt zijn eigen spel bij. Antwoorden, foto's en coördinaten stuur je via WhatsApp of Messenger.</p>`],
    ['Zelfde code, zelfde kaarten', `
        <p>Beide teams starten met <strong>dezelfde spelcode</strong>. Zo hebben jullie dezelfde kaarten in dezelfde volgorde.</p>
        <p>Er liggen altijd 4 kaarten per fase open, voor beide teams samen: de <strong>flop</strong>.</p>
        <dl class="kv"><dt><i class="line-mark lm1"></i> Fase 1</dt><dd>Brede vragen, geven een richting</dd>
        <dt><i class="line-mark lm2"></i> Fase 2</dt><dd>Delen de kaart verder op</dd>
        <dt><i class="line-mark lm3"></i> Fase 3</dt><dd>Hints naar de exacte plek</dd></dl>`],
    ['Wie de taak eerst doet, stelt de vraag', `
        <p>Elke kaart heeft een taak en een vraag. Het team dat de taak eerst doet (en het bewijs doorstuurt), mag de vraag stellen.</p>
        <p>Open de kaart en kies wie eerst was. Daarna verdwijnt ze uit de flop en komt de volgende kaart van die fase op dezelfde plek.</p>`],
    ['Wij eerst: vul hun antwoord in', `
        <p>Stuur de vraag naar de tegenstander en tik hun antwoord aan. De app kleurt het deel van het speelveld <strong>rood</strong> waar hun fiets niet kan staan.</p>
        <p>Op de kaart zie je bij elke vraag waar ze over gaat. Bovenaan staat hoeveel procent van het speelveld nog mogelijk is.</p>`],
    ['Zij eerst: de app geeft jouw antwoord', `
        <p>Was de tegenstander eerst, dan toont de app meteen wat jij moet antwoorden over je eigen fiets. Bij een afstandsvraag plak je hun coördinaten; bij foto's zie je welke foto je moet sturen.</p>
        <p>Je fiets is standaard verborgen op je scherm. Tonen kan via het fietsknopje op de kaart.</p>`],
    ['Handig om te weten', `
        <ul class="tour-list">
            <li><strong>Ongedaan maken</strong> kan in de melding bovenaan. Later kan je een opgeloste kaart openen en het antwoord aanpassen, of ze terug in de flop zetten.</li>
            <li><strong>Coördinaten</strong>: kopieer je positie of kijk die van de tegenstander na via het richtkruisje op de kaart.</li>
            <li><strong>Optionele regel</strong>: geen taken in uitgesloten zones. De kaart toont linksonder of je in een open zone staat.</li>
            <li>De volledige <strong>spelregels</strong> staan onder Meer.</li>
        </ul>`]
];

function tourSheet() {
    const step = ui.sheet.step;
    const TOUR = tourSteps();
    const [title, body] = TOUR[step];
    const last = step === TOUR.length - 1;
    return `<div class="sheet-head"><span>Hoe werkt het spel · ${step + 1}/${TOUR.length}</span><button class="close" data-close aria-label="Sluiten">×</button></div>
        <div class="tour-steps">${TOUR.map((_, i) => `<i class="${i <= step ? 'on' : ''}"></i>`).join('')}</div>
        <h2 class="task">${title}</h2>
        <div class="tour-body">${body}</div>
        <div class="pair tour-nav sheet-foot">
            <button class="btn btn-quiet" data-tour="${step - 1}" ${step === 0 ? 'disabled' : ''}>Vorige</button>
            ${last ? '<button class="btn btn-main" data-close>Klaar</button>' : `<button class="btn btn-main" data-tour="${step + 1}">Volgende</button>`}
        </div>`;
}

/* ===== Meer ===== */

function ruleToggle(locked, checked, short = false) {
    return `<label class="toggle"><div class="txt"><div class="q" style="font-weight:700">Geen taken in uitgesloten zones</div>
        <div class="meta">${short ? 'Taken enkel in open zones' : OPTIONAL_RULE_TEXTS.map(esc).join(' ')}</div></div>
        <input type="checkbox" class="switch" id="zone-rule" ${checked ? 'checked' : ''} ${locked ? 'disabled' : ''} aria-label="Geen taken in uitgesloten zones"></label>`;
}

/** Stand van je teamgenoot overnemen: knop, of het tekstvak om de code te plakken */
function importBlock() {
    if (!ui.importOpen) return '<button class="btn btn-quiet" id="import-open">Stand van teamgenoot overnemen</button>';
    return `<textarea class="input mono import-code" id="import-code" rows="3" placeholder="Plak hier de code" aria-label="Code van je teamgenoot"></textarea>
        ${ui.importError ? `<p class="import-error">${esc(ui.importError)}</p>` : ''}
        <p class="why">Dit vervangt alles op dit toestel door de stand van je teamgenoot.</p>
        <div class="pair"><button class="btn btn-main" id="import-yes">Overnemen</button><button class="btn" id="import-no">Annuleer</button></div>`;
}

function renderMore() {
    const data = Game.data();
    const showBike = Game.showBike();
    const bike = data.location;
    const notes = (data.checklist && data.checklist.notes) || {};
    const wijk = bike ? getNeighborhoodAtLocation(bike.lat, bike.lng) : null;
    const online = !!Online.session;
    return `<div class="pad">
        <section class="block"><h2 class="head">Spelcode</h2>
            <div class="inline"><input class="input code-in" style="font-size:24px;text-align:left" value="${esc(data.seed)}" readonly aria-label="Spelcode"><button class="btn" data-copy-text="${esc(data.seed)}">Kopieer</button></div>
            ${online ? onlineMoreBlock() : ''}</section>
        <section class="block"><h2 class="head">Optionele spelregels</h2>${ruleToggle(true, zoneRuleOn())}</section>
        <section class="block"><h2 class="head">Locatie</h2>
            <button class="row" data-open="coords"><div class="txt"><div class="q">Positie delen of coördinaten nakijken</div></div>${ARROW}</button>
            <label class="toggle"><div class="txt"><div class="q" style="font-weight:700">Live locatie</div><div class="meta">Toont waar je bent en of je in een uitgesloten zone staat. Uitzetten spaart batterij.</div></div>
                <input type="checkbox" class="switch" id="live-toggle" ${liveTrackingEnabled ? 'checked' : ''} aria-label="Live locatie"></label></section>
        ${deviceBlock()}
        <section class="block"><h2 class="head">Jouw fiets</h2>
            ${showBike && bike
                ? `<dl class="kv"><dt>Wijk</dt><dd>${esc(wijk ? wijk.name : 'onbekend')}</dd><dt>Coördinaten</dt><dd class="mono">${fmtCoord(bike)}</dd>
                    <dt>Straatnaam</dt><dd>${esc(notes.straat || '')}</dd><dt>Eenrichting</dt><dd>${esc(notes.eenrichting || '')}</dd><dt>Boom (min. 2 m hoog) binnen 5 m</dt><dd>${esc(notes.boom || '')}</dd></dl>`
                : '<p class="why">Verborgen, zodat niemand de plek op je scherm ziet.</p>'}
            <button class="btn ${showBike ? '' : 'btn-quiet'}" id="toggle-bike">${showBike ? 'Fiets verbergen' : 'Toon mijn fiets'}</button></section>
        <section class="block"><h2 class="head">Uitleg</h2>
            <button class="row" data-open="tour"><div class="txt"><div class="q">Hoe werkt het spel?</div><div class="meta">Korte rondleiding in ${tourSteps().length} stappen</div></div>${ARROW}</button></section>
        <section class="block"><h2 class="head">Spelregels</h2><ol class="rules">${RULES_LIST.map(r => `<li>${esc(r)}</li>`).join('')}</ol>
            ${zoneRuleOn() && OPTIONAL_RULE_TEXTS.length ? `<h3 class="rules-extra">Extra afgesproken voor dit spel</h3>
            <ol class="rules" start="${RULES_LIST.length + 1}">${OPTIONAL_RULE_TEXTS.map(r => `<li>${esc(r)}</li>`).join('')}</ol>` : ''}</section>
        ${online ? '' : `<section class="block"><h2 class="head">Stand delen</h2>
            <button class="btn" id="share-state">Deel stand met teamgenoot</button>
            <p class="why">Enkel naar je eigen team sturen: de code bevat jullie fietslocatie.</p>
            ${importBlock()}</section>`}
        <section class="block"><h2 class="head">Spel</h2>
            ${online ? onlineLeaveBlock() : ''}
            ${ui.confirmReset ? `<p><strong>Dit wist alle antwoorden, zones en je fietslocatie op dit toestel.</strong></p>
                <div class="pair"><button class="btn btn-danger" id="reset-yes">Nieuw spel</button><button class="btn" id="reset-no">Annuleer</button></div>`
                : '<button class="btn btn-quiet" id="reset">Nieuw spel starten</button>'}</section>
        <p class="app-version">Jet Lag: The Knock-Off · versie ${APP_VERSION}</p>
    </div>`;
}

/* ===== Wizard ===== */

function renderWizard() {
    const w = ui.wizard;
    const steps = `<div class="steps" aria-label="Stap ${w.step} van 3">${[1, 2, 3].map(i => `<i class="${i <= w.step ? 'on' : ''}"></i>`).join('')}</div>`;
    if (w.step === 1 && Online.session) return onlineShareScreen(steps);
    if (w.step === 1 && Online.available && !w.local) return onlineStartScreen(steps);
    if (w.step === 1) {
        return `<div class="pad">${steps}
            <h2 class="step-title">Spelcode en regels</h2>
            <input class="input code-in" id="wiz-code" value="${esc(codeWithRule(w.code, w.zoneLock))}" maxlength="10" autocomplete="off" aria-label="Spelcode">
            <button class="link" id="wiz-gen" style="align-self:center">Maak een nieuwe code</button>
            <button class="row" data-open="tour"><div class="txt"><div class="q">Eerste keer? Hoe werkt het spel</div></div>${ARROW}</button>
            <section class="block"><h2 class="head">Optionele spelregels</h2>${ruleToggle(false, w.zoneLock)}</section>
            <button class="btn btn-main" id="wiz-next">Verder</button>
            <section class="block"><h2 class="head">Al bezig met je team?</h2>${importBlock()}</section>
            ${Online.available ? '<button class="link" id="wiz-online">← Online spelen</button>' : ''}
        </div>`;
    }
    const photoItems = (GAME_CARDS.hiderChecklist || []).slice(0, 6);
    const done = photoItems.filter((_, i) => w.photos[i]).length;
    const notesDone = w.notes.straat.trim() && w.notes.eenrichting && w.notes.boom;
    const ready = done === photoItems.length && notesDone;
    const missing = done < photoItems.length ? `Nog ${photoItems.length - done} foto${photoItems.length - done === 1 ? '' : "'s"}` : 'Vul de notities in';
    return `<div class="pad">${steps}
        <h2 class="step-title">Leg je plek vast</h2>
        <section class="block"><h2 class="head">Foto's vanaf je fiets<span class="n">${done}/${photoItems.length}</span></h2><div class="checks-2">
            ${photoItems.map((item, i) => `<label class="check"><input type="checkbox" data-photo="${i}" ${w.photos[i] ? 'checked' : ''}>${esc(photoLabel(item))}</label>`).join('')}</div></section>
        <section class="block"><h2 class="head">Notities</h2>
            <div class="field" id="straat-field"><label for="wiz-straat">Straatnaam (volledige officiële naam)</label>
                <input class="input" id="wiz-straat" value="${esc(w.notes.straat)}" autocomplete="off" autocorrect="off" autocapitalize="words" spellcheck="false" enterkeyhint="done" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="straat-list">
                <div class="suggest" id="straat-list" role="listbox" aria-label="Straatnamen" hidden></div>
                <span class="why${streetNote(w.notes.straat).far ? ' far' : ''}" id="wiz-straat-n">${esc(streetNote(w.notes.straat).text)}</span></div>
            <div class="field"><span class="label" id="note-eenrichting">Eenrichtingsstraat?</span><div class="seg" data-note="eenrichting" role="group" aria-labelledby="note-eenrichting">${['Ja', 'Nee'].map(v => `<button aria-pressed="${w.notes.eenrichting === v}">${v}</button>`).join('')}</div></div>
            <div class="field"><span class="label" id="note-boom">Boom (min. 2 m hoog) binnen 5 m?</span><div class="seg" data-note="boom" role="group" aria-labelledby="note-boom">${['Ja', 'Nee'].map(v => `<button aria-pressed="${w.notes.boom === v}">${v}</button>`).join('')}</div></div>
        </section>
        ${w.error ? `<div class="note bad">${esc(w.error)}</div>` : ''}
        <button class="btn btn-main" id="wiz-start" ${ready && !w.busy ? '' : 'disabled'}>${w.busy ? 'Bezig…' : ready ? 'Start het spel' : missing}</button>
        <button class="btn btn-quiet" id="wiz-back">Terug</button>
    </div>`;
}

// Korte namen voor de foto's uit data/cards.json (de lange zinnen vullen anders het hele scherm)
const PHOTO_LABELS = {
    'Maak een foto kijkend naar de linkerkant': 'Links',
    'Maak een foto kijkend naar de rechterkant': 'Rechts',
    'Maak een foto kijkend naar voren': 'Voor',
    'Maak een foto kijkend naar achteren': 'Achter',
    'Maak een foto kijkend naar beneden': 'Beneden',
    'Maak een foto van het dichtstbijzijnde gebouw': 'Dichtste gebouw'
};
const photoLabel = (item) => PHOTO_LABELS[item] || item;

/** Stap 2 ligt als onderblad over de kaart, zodat je de pin kan zien en verslepen */
function wizardLocationSheet() {
    const w = ui.wizard;
    let status = '<div class="status-line">Sta bij je fiets en gebruik je GPS, of tik op de kaart.</div>';
    let details = '';
    if (w.gpsError) status = `<div class="status-line bad">${esc(w.gpsError)}</div>`;
    if (w.location) {
        const zone = isWithinGameZone(w.location.lat, w.location.lng);
        status = zone.valid
            ? `<div class="status-line ok"><strong>Binnen het speelveld.</strong> Versleep de pin als hij niet juist staat.</div>`
            : `<div class="status-line bad"><strong>Buiten het speelveld</strong> (${formatMeters(zone.distance)} van de WEC, max ${formatMeters(zone.maxDistance)}). Kies een plek binnen het speelveld.</div>`;
        // Wijk en dichtste straat: daaraan zie je meteen of de pin juist staat
        const wijk = zone.valid ? getNeighborhoodAtLocation(w.location.lat, w.location.lng) : null;
        const street = zone.valid ? nearestStreets()[0] : null;
        const rows = `${wijk ? `<dt>Wijk</dt><dd>${esc(wijk.name)}</dd>` : ''}${street ? `<dt>Straat</dt><dd>${esc(street.name)} <span class="d">${formatMeters(street.meters)}</span></dd>` : ''}${w.accuracy ? `<dt>GPS</dt><dd>tot op ${Math.round(w.accuracy)} m</dd>` : ''}`;
        details = rows ? `<dl class="kv">${rows}</dl>` : '';
    }
    const valid = w.location && isWithinGameZone(w.location.lat, w.location.lng).valid;
    return `<div class="sheet" role="dialog" aria-label="Waar staat je fiets?">
        <div class="steps">${[1, 2, 3].map(i => `<i class="${i <= 2 ? 'on' : ''}"></i>`).join('')}</div>
        <h2 class="task">Waar staat je fiets?</h2>
        ${status}${details}
        <button class="btn ${w.location ? '' : 'btn-main'}" id="wiz-gps" ${w.gpsBusy ? 'disabled' : ''}>${w.gpsBusy ? 'GPS ophalen…' : w.accuracy ? 'GPS opnieuw ophalen' : 'Gebruik mijn GPS'}</button>
        <div class="pair"><button class="btn btn-quiet" id="wiz-back">Terug</button><button class="btn btn-main" id="wiz-confirm" ${valid ? '' : 'disabled'}>Dit klopt</button></div>
    </div>`;
}

function setWizardLocation(latlng, accuracy = null) {
    const w = ui.wizard;
    w.location = { lat: latlng.lat, lng: latlng.lng, timestamp: new Date().toISOString() };
    w.accuracy = accuracy;
    w.gpsError = null;
    setBikeMarker(w.location, { visible: true, draggable: true, onDrag: (pos) => setWizardLocation(pos) });
    renderOverlay();
}

async function wizardGps() {
    const w = ui.wizard;
    w.gpsBusy = true; w.gpsError = null;
    renderOverlay();
    try {
        const location = await getCurrentLocation();
        w.gpsBusy = false;
        if (ui.screen !== 'wizard' || ui.wizard !== w || w.step !== 2) return;
        setWizardLocation(location, location.accuracy);
        const sheet = $('.sheet');
        centerOn([location.lat, location.lng], 17, sheet && !isDesktop() ? sheet.offsetHeight : 0);
    } catch (error) {
        w.gpsBusy = false;
        w.gpsError = 'GPS lukt niet. Tik op de kaart waar je fiets staat, of probeer opnieuw buiten.';
        if (ui.screen !== 'wizard' || ui.wizard !== w || w.step !== 2) return;
        renderOverlay();
    }
}

function startGame() {
    const w = ui.wizard;
    const photos = {};
    (GAME_CARDS.hiderChecklist || []).slice(0, 6).forEach((item, i) => { photos[i] = !!w.photos[i]; });
    if (Online.session) { hideBikeOnline({ photos, notes: { ...w.notes, straat: w.notes.straat.trim() } }); return; }
    Game.start({ seed: codeWithRule(w.code, w.zoneLock), location: w.location, checklist: { photos, notes: { ...w.notes, straat: w.notes.straat.trim() } }, zoneLock: w.zoneLock });
    ui.screen = 'game';
    ui.tab = 'cards';
    ui.mapCtx = null;
    updateExclusionZones();
    showBikeOnMap();
    showToast('Spel gestart', false);
    render();
    $('#panel').scrollTop = 0;
}

/* ===== Onderblad en melding ===== */

let lastSheetKey = null, lastToast = null;

function renderOverlay() {
    // Animeer enkel bij openen (niet bij elke wijziging) en behoud de scrollpositie
    const sheetKey = ui.screen === 'wizard' && ui.wizard.step === 2 ? 'wizard'
        : ui.sheet ? (ui.sheet.type === 'card' ? 'card:' + ui.sheet.cardId : ui.sheet.type) : null;
    const oldSheet = $('.sheet');
    const scroll = oldSheet && sheetKey === lastSheetKey ? oldSheet.scrollTop : 0;
    const sheetEnter = sheetKey !== lastSheetKey ? ' enter' : '';
    const toastEnter = ui.toast && ui.toastStart !== lastToast ? ' enter' : '';
    lastSheetKey = sheetKey; lastToast = ui.toast ? ui.toastStart : null;

    let html = ui.toast ? toastHtml(toastEnter) : '';
    if (ui.screen === 'wizard' && ui.wizard.step === 2) {
        html += wizardLocationSheet().replace('class="sheet"', `class="sheet${sheetEnter}"`);
    } else if (ui.sheet) {
        const inner = { card: cardSheet, tour: tourSheet, coords: coordsSheet }[ui.sheet.type]();
        if (ui.sheet.type === 'card' && !isDesktop() && canShowBigMap()) {
            html += `<button class="map-btn big-map-btn" id="ctx-big" aria-label="Groot op de kaart" title="Groot op de kaart"><svg viewBox="0 0 24 24" aria-hidden="true">${ICONS.expand}</svg></button>`;
        }
        html += `<div class="scrim" data-close></div><div class="sheet${sheetEnter}${ui.sheet.type === 'card' ? ' card-sheet' : ui.sheet.type === 'tour' ? ' card-sheet tour-sheet' : ''}${ui.sheet.type === 'card' && ui.sheet.busy ? ' busy' : ''}" role="dialog" aria-modal="true">${inner}</div>`;
    }
    $('#overlay').innerHTML = html;
    // Schuif de kaartchips onder de melding, zodat het percentage zichtbaar blijft
    document.documentElement.style.setProperty('--toast-h', ($('.toast')?.offsetHeight || 0) + 'px');
    if ($('.sheet')) $('.sheet').scrollTop = scroll;
    updateHideOutputs();
    updateCheckOutput();
}

function toastHtml(enter) {
    // Met een actie: tik opent waar de melding over gaat. Blijvende meldingen hebben een kruisje in plaats van een aflopende balk.
    return `<div class="toast${enter}${ui.toastAction ? ' act' : ''}" role="status"><button class="toast-text" id="toast-close" ${ui.toastAction ? '' : 'aria-label="Melding sluiten"'}>${esc(ui.toast)}</button>${ui.undoable ? '<button id="undo">Ongedaan maken</button>' : ''}
        ${ui.toastSticky ? '<button class="toast-x" id="toast-x" aria-label="Melding sluiten">×</button>'
            : `<i class="toast-timer" style="animation-duration:${TOAST_MS}ms;animation-delay:-${Date.now() - ui.toastStart}ms" aria-hidden="true"></i>`}</div>`;
}

/** Enkel de melding tekenen en het onderblad met rust laten (zie hideToast: wat je intikte blijft staan) */
function renderToastOnly() {
    const old = $('.toast');
    if (old) old.remove();
    if (ui.toast) $('#overlay').insertAdjacentHTML('afterbegin', toastHtml(ui.toastStart !== lastToast ? ' enter' : ''));
    lastToast = ui.toast ? ui.toastStart : null;
    document.documentElement.style.setProperty('--toast-h', ($('.toast')?.offsetHeight || 0) + 'px');
}

const TOAST_MS = 4500;
let toastTimer = null;
function showToast(text, undoable, { sticky = false, action = null } = {}) {
    ui.toast = text;
    ui.undoable = undoable;
    ui.toastAction = action;
    ui.toastSticky = sticky;
    ui.toastStart = Date.now();
    clearTimeout(toastTimer);
    if (!sticky) toastTimer = setTimeout(hideToast, TOAST_MS);
}

/**
 * Haal enkel de melding weg. Niet het hele onderblad opnieuw tekenen: dan verdwijnt wat je net
 * intikte (coördinaten van de tegenstander, gekozen wijken) en klapt het toetsenbord dicht.
 */
function hideToast() {
    ui.toast = null;
    ui.undoable = false;
    ui.toastAction = null;
    ui.toastSticky = false;
    clearTimeout(toastTimer);
    lastToast = null;
    const toast = $('.toast');
    if (toast) toast.remove();
    document.documentElement.style.setProperty('--toast-h', '0px');
}

/**
 * Rode zones bijwerken nadat het scherm al getekend is: eerst zie je dat je tik gewerkt heeft
 * (venster dicht, melding, nieuwe kaart), daarna rekent de app de zones uit. Op een trage gsm
 * kan dat een halve seconde duren; zo voelt het niet meer alsof de app hangt.
 */
let zoneUpdatePending = false;
function scheduleZoneUpdate() {
    if (zoneUpdatePending) return;
    // Pagina niet zichtbaar: er wordt niets getekend, dus meteen rekenen
    if (document.hidden) { updateExclusionZones(); return; }
    zoneUpdatePending = true;
    const run = () => {
        if (!zoneUpdatePending) return;
        zoneUpdatePending = false;
        updateExclusionZones();
    };
    // Twee frames wachten: het eerste toont de nieuwe stand, in het tweede wordt gerekend.
    // Vangnet: tekent de browser even geen frames, dan toch na 400 ms rekenen.
    requestAnimationFrame(() => requestAnimationFrame(run));
    setTimeout(run, 400);
}

/**
 * Na het oplossen van een kaart
 * @param toMap - true na een antwoord dat de kaart verkleint: naar de Kaart-tab, zodat je de nieuwe zone ziet verschijnen
 */
function afterSolve(text, drawn, toMap = false) {
    ui.sheet = null;
    ui.returnSheet = null;
    if (toMap) { ui.tab = 'map'; ui.mapCtx = null; }
    if (ui.mapCtx) showCardContext(Game.card(ui.mapCtx.cardId), ui.mapCtx.extra);
    else clearCardContext();
    showToast(text + (drawn ? ` · nieuw: ${drawn.question}` : ''), true);
    render();
    if (toMap) fitToField();
    scheduleZoneUpdate();
}

function answerFromSheet(label) {
    const sh = ui.sheet;
    const card = Game.card(sh.cardId);
    const target = sheetTarget();
    const answer = label === '__task' ? {} : { answer: label };
    if (Game.needsPosition(target)) {
        const pos = parseCoords($('#seek-pos').value);
        if (!pos) { sh.error = 'Vul eerst je positie in, zoals “51.0543, 3.7234”.'; renderOverlay(); return; }
        answer.position = pos;
        if (Game.wijkFromPosition(target)) {
            const here = getNeighborhoodAtLocation(pos.lat, pos.lng);
            if (!here) { sh.error = 'Die positie ligt in geen enkele wijk.'; renderOverlay(); return; }
            answer.wijk = here.name;
        }
    }
    if (target.answerType === 'SameOrAdjacentNeighborhood') {
        if (!sh.wijk) { sh.error = 'Kies eerst de wijk waar jullie de taak afrondden.'; renderOverlay(); return; }
        answer.wijk = sh.wijk;
    }
    if (target.answerType === 'eliminateNeighborhood') answer.three = [...sh.three];
    const payload = card.answerType === 'copyQuestion' ? { copy: { cardId: sh.copyId, ...answer } } : answer;
    const text = card.answerType === 'copyQuestion'
        ? `Gekopieerd: ${label === '__task' ? 'ontvangen' : Game.answerText(target, answer)}`
        : label === '__task' ? 'Taak voltooid' : `${Game.answerText(card, answer)} · kaart bijgewerkt`;
    // Een antwoord dat de kaart verkleint: toon meteen de kaart
    const toMap = label !== '__task' && Game.asksQuestion(target);
    // Online gaat de kaart bij beide teams uit de flop; het antwoord zelf blijft bij jullie team
    if (Online.session) { solveOnline(card, 'us', payload, text, toMap); return; }
    afterSolve(text, Game.solve(card, 'us', payload), toMap);
}

/** Vul de positie van deze gsm in, ook als de live locatie uit staat */
async function sheetGps() {
    const sh = ui.sheet;
    if (!sh || sh.gpsBusy) return;
    sh.gpsBusy = true; sh.error = null;
    renderOverlay();
    try {
        const here = await getCurrentLocation();
        if (ui.sheet === sh) { sh.position = fmtCoord(here); rememberSentPos(sh.cardId, sh.position); showSheetContext(); }
    } catch {
        sh.error = 'GPS lukt niet. Vul je positie zelf in.';
    }
    sh.gpsBusy = false;
    if (ui.sheet !== sh) return;
    renderOverlay();
    if (!sh.error) fitAboveSheet();
}

/** Kan de geopende kaart groot op de kaart getoond worden? */
function canShowBigMap() {
    return !!ui.sheet && ui.sheet.type === 'card' && sheetTarget().answerType !== 'copyQuestion';
}

/** Wat er nu op de kaart getekend staat: bij de tegenstander-kant uit wat jij invulde */
function bigMapExtra() {
    return ui.sheet.mode === 'them' ? hideExtra() : sheetExtra();
}

/** Sluit het kaartvenster en toon de context van de kaart op de Kaart-tab */
function openBigMap() {
    const target = sheetTarget();
    ui.plan = null;
    ui.returnSheet = { ...ui.sheet, three: [...ui.sheet.three], hideThree: [...ui.sheet.hideThree], busy: false, gpsBusy: false };
    ui.mapCtx = { cardId: target.id, extra: bigMapExtra(), title: target.question };
    ui.sheet = null; ui.tab = 'map';
    render();
    showCardContext(target, ui.mapCtx.extra);
    fitToContext();
}

/** Terug naar de kaart die open stond voor "groot op de kaart", met wat er ingevuld was */
function returnToCard() {
    const back = ui.returnSheet;
    ui.returnSheet = null;
    ui.plan = null;
    if (!back || !Game.card(back.cardId)) return false;
    ui.sheet = back;
    syncSheetMode();   // online kan de kaart intussen opgelost of teruggezet zijn
    ui.tab = 'cards';
    render();
    showSheetContext();
    fitAboveSheet();
    return true;
}

/* ===== Een plek uitproberen voor een positievraag ===== */

function planActive() {
    return !!(ui.plan && ui.mapCtx && ui.mapCtx.cardId === ui.plan.cardId && mapVisible());
}

/** Teken de vraag vanaf de aangetikte plek en reken uit wat er bij elk antwoord overblijft */
function setPlanPos(latlng) {
    const card = Game.card(ui.plan.cardId);
    const pos = { lat: latlng.lat, lng: latlng.lng };
    Object.assign(ui.plan, { pos, result: null });
    ui.mapCtx.extra = { ...ui.mapCtx.extra, position: pos };
    showCardContext(card, ui.mapCtx.extra);
    renderMapOverlay();
    // Eerst het scherm bijwerken, dan rekenen (dat kan op een tragere gsm even duren)
    setTimeout(() => {
        if (!ui.plan || ui.plan.pos !== pos) return;
        const wijk = Game.wijkFromPosition(card) ? getNeighborhoodAtLocation(pos.lat, pos.lng) : null;
        ui.plan.result = Game.wijkFromPosition(card) && !wijk ? 'geen wijk'
            : Game.answerOptions(card).map(option => {
                const data = loadGameData();
                Game.applyZone(data, card, { answer: option, position: pos, wijk: wijk && wijk.name }, card.id);
                return [option, remainingPercentFor(data)];
            });
        renderMapOverlay();
    }, 30);
}

/** Onder 10% met één cijfer na de komma, zodat je kleine verschillen ziet */
function fmtPct(pct) {
    if (pct === null) return '?';
    if (pct === 0) return '0%';
    if (pct < 0.1) return '<0,1%';
    return (pct < 10 ? pct.toFixed(1).replace('.', ',') : Math.round(pct)) + '%';
}

function planChip() {
    const { pos, result } = ui.plan;
    const body = !pos ? 'Tik een plek aan'
        : !result ? 'Berekenen…'
        : result === 'geen wijk' ? 'Geen wijk op die plek'
        : result.map(([option, pct]) => `<span>${esc(option)} <strong>${fmtPct(pct)}</strong></span>`).join('');
    return `<div class="map-chip plan-chip" aria-live="polite">${body}</div>`;
}

/* ===== Interactie ===== */

document.addEventListener('click', (event) => {
    const t = event.target.closest('button, [data-close]');
    if (!t) return;
    if (t.id === 'reload') { location.reload(); return; }

    // Tik op de kaart boven een kaartvenster: zelfde als "Groot op de kaart"
    if (t.classList.contains('scrim') && canShowBigMap()) { openBigMap(); return; }
    if (t.matches('[data-close]')) { closeSheet(); return; }
    if (t.id === 'toast-close' || t.id === 'toast-x') {
        const action = t.id === 'toast-close' ? ui.toastAction : null;
        hideToast();
        if (action) runToastAction(action);
        return;
    }
    if (t.id === 'undo') {
        if (Game.undo()) { showToast('Ongedaan gemaakt', false); showBikeOnMap(); render(); scheduleZoneUpdate(); }
        return;
    }
    if (t.dataset.tab) {
        // Van de grote kaart terug naar de Flop: terug naar de kaart die open stond
        if (t.dataset.tab === 'cards' && ui.tab === 'map' && ui.returnSheet && returnToCard()) return;
        if (t.dataset.tab !== 'map') ui.returnSheet = null;
        ui.tab = t.dataset.tab; ui.sheet = null; ui.confirmReset = false; ui.confirmLeave = false;
        render();
        $('#panel').scrollTop = 0;
        if (ui.tab === 'map' && !ui.mapCtx) fitToField();
        return;
    }
    if (t.dataset.open === 'coords') { ui.sheet = { type: 'coords' }; render(); return; }
    if (t.dataset.open === 'tour') { ui.sheet = { type: 'tour', step: 0 }; render(); return; }
    if (t.dataset.tour !== undefined) { ui.sheet.step = +t.dataset.tour; renderOverlay(); $('.sheet').scrollTop = 0; return; }
    if (t.dataset.copyText) { copyText(t.dataset.copyText, t); return; }
    if (t.id === 'copy-seek-pos') { rememberSentPos(ui.sheet.cardId, $('#seek-pos').value); copyText($('#seek-pos').value, t); return; }

    // Kaarten
    if (t.dataset.card) { openCard(t.dataset.card); render(); fitAboveSheet(); return; }
    if (t.dataset.nav) { openCard(t.dataset.nav); render(); $('.sheet').scrollTop = 0; fitAboveSheet(); return; }
    if (t.dataset.mode !== undefined) { ui.sheet.mode = t.dataset.mode || null; ui.sheet.copyId = null; ui.sheet.error = null; clearHideInputs(); showSheetContext(); renderOverlay(); fitAboveSheet(); return; }
    if (t.dataset.copyPick) { ui.sheet.copyId = t.dataset.copyPick; clearHideInputs(); showSheetContext(); renderOverlay(); fitAboveSheet(); return; }
    if (t.id === 'copy-reselect') { ui.sheet.copyId = null; clearHideInputs(); showSheetContext(); renderOverlay(); fitAboveSheet(); return; }
    if (t.dataset.answer !== undefined) { answerFromSheet(t.dataset.answer); return; }
    if (t.id === 'seek-gps') { sheetGps(); return; }
    if (t.dataset.reopen) {
        if (Online.session) reopenOnline(t.dataset.reopen);
        else if (Game.unsolve(t.dataset.reopen)) afterSolve('Kaart terug in de flop', null);
        return;
    }
    if (t.matches('[data-them-done]')) {
        const sh = ui.sheet, card = Game.card(sh.cardId);
        const answer = card.answerType === 'copyQuestion' ? { copy: { cardId: sh.copyId } } : {};
        if (Online.session) solveOnline(card, 'them', answer, 'Kaart uit de flop', false);
        else afterSolve('Kaart uit de flop', Game.solve(card, 'them', answer));
        return;
    }
    if (t.id === 'ctx-big') { openBigMap(); return; }
    if (t.id === 'plan-pos') {
        const target = sheetTarget();
        openBigMap();
        ui.plan = { cardId: target.id, pos: null, result: null };
        renderMapOverlay();
        return;
    }
    if (t.id === 'clear-ctx') { ui.plan = null; ui.mapCtx = null; ui.returnSheet = null; clearCardContext(); render(); fitToField(); return; }
    if (t.id === 'ctx-back') { returnToCard(); return; }

    // Kaart
    if (t.id === 'toggle-bike') { Game.setShowBike(!Game.showBike()); showBikeOnMap(); render(); return; }
    if (t.id === 'install-app' && installPrompt) {
        const prompt = installPrompt;
        installPrompt = null;
        // Een aanbod van de browser kan maar één keer getoond worden: daarna is de knop weg tot de browser het opnieuw aanbiedt
        Promise.resolve().then(() => prompt.prompt()).then(() => prompt.userChoice).catch(() => {}).finally(() => render());
        return;
    }
    if (t.id === 'toggle-legend') { ui.legend = !ui.legend; renderMapOverlay(); return; }
    if (t.id === 'clear-pin') { ui.pin = null; setPinMarker(null); renderMapOverlay(); return; }
    if (t.id === 'pin-to-map') {
        ui.pin = parseCoords($('#check-pos').value);
        setPinMarker(ui.pin);
        ui.sheet = null; ui.tab = 'map';
        render();
        centerOn([ui.pin.lat, ui.pin.lng], 15);
        return;
    }

    // Teamgenoot: stand delen en overnemen
    if (t.id === 'share-state') { copyText(Game.exportCode(), t); return; }
    if (t.id === 'import-open') { ui.importOpen = true; ui.importError = null; renderPanel(); $('#import-code').focus(); return; }
    if (t.id === 'import-no') { ui.importOpen = false; ui.importError = null; renderPanel(); return; }
    if (t.id === 'import-yes') {
        const text = $('#import-code').value;
        try {
            Game.importCode(text);
        } catch (error) {
            ui.importError = error.message === 'Andere kaarten'
                ? 'Deze code komt van een andere versie van de kaarten. Werk eerst beide apps bij.'
                : 'Dit is geen geldige code. Kopieer ze opnieuw bij je teamgenoot.';
            renderPanel();
            $('#import-code').value = text;
            return;
        }
        Object.assign(ui, { screen: 'game', tab: 'map', sheet: null, returnSheet: null, mapCtx: null, importOpen: false, importError: null, confirmReset: false });
        clearCardContext(); showBikeOnMap();
        afterSolve('Stand van je teamgenoot overgenomen', null, true);
        ui.undoable = !!Game.lastAction;
        renderOverlay();
        return;
    }

    // Meer
    if (t.id === 'reset') { ui.confirmReset = true; renderPanel(); return; }
    if (t.id === 'reset-no') { ui.confirmReset = false; renderPanel(); return; }
    if (t.id === 'reset-yes') {
        Online.leave();
        Game.reset();
        Object.assign(ui, { screen: 'wizard', tab: 'cards', sheet: null, returnSheet: null, plan: null, mapCtx: null, pin: null, confirmReset: false, confirmLeave: false, importOpen: false, importError: null, wizard: newWizard() });
        ui.wizard.zoneLock = zoneRuleOn();
        // Een link waarmee je wou meedoen terwijl er nog een spel liep
        if (ui.invite) { ui.wizard.joinCode = ui.invite.key ? `${ui.invite.code}.${ui.invite.key}` : ui.invite.code; ui.invite = null; }
        clearCardContext(); setPinMarker(null); setBikeMarker(null);
        updateExclusionZones();
        render(); fitToField();
        return;
    }

    // Wizard
    if (t.id === 'wiz-gen') { ui.wizard.code = generateSeed(); $('#wiz-code').value = codeWithRule(ui.wizard.code, ui.wizard.zoneLock); return; }
    if (t.id === 'wiz-next') {
        if (!Online.session) {
            const code = $('#wiz-code').value.trim().toUpperCase();
            if (!codeBase(code)) { $('#wiz-code').focus(); return; }
            ui.wizard.code = codeBase(code); ui.wizard.zoneLock = ruleFromCode(code);
        }
        ui.wizard.step = 2;
        render();
        if (ui.wizard.location) setWizardLocation(ui.wizard.location, ui.wizard.accuracy);
        fitToField($('.sheet') ? $('.sheet').offsetHeight : 0);
        return;
    }
    if (t.id === 'wiz-gps') { wizardGps(); return; }
    if (t.id === 'wiz-confirm') {
        setBikeMarker(null);
        ui.wizard.step = 3;
        render(); $('#panel').scrollTop = 0;
        return;
    }
    if (t.id === 'wiz-back') {
        ui.wizard.step -= 1;
        if (ui.wizard.step === 2 && ui.wizard.location) setWizardLocation(ui.wizard.location, ui.wizard.accuracy);
        else setBikeMarker(null);
        render();
        return;
    }
    if (t.id === 'wiz-start' && !t.disabled) { startGame(); return; }
    if (t.dataset.street !== undefined) { pickStreet(streetRows[t.dataset.street]); return; }
    const seg = t.closest('[data-note]');
    if (seg) { ui.wizard.notes[seg.dataset.note] = t.textContent; renderPanel(); return; }
});

document.addEventListener('input', (event) => {
    const t = event.target;
    if (t.id === 'opp-pos' || t.id === 'hide-wijk' || t.classList.contains('hide-elim')) {
        const sh = ui.sheet;
        if (t.id === 'opp-pos') sh.oppPos = t.value;
        else if (t.id === 'hide-wijk') sh.hideWijk = t.value;
        else sh.hideThree = [...document.querySelectorAll('.hide-elim')].map(x => x.value);
        updateHideOutputs();
        // Toon ook op de kaart wat de tegenstander noemt
        const extra = hideExtra();
        showCardContext(sheetTarget(), extra);
        if (t.id !== 'opp-pos' || extra.position) fitAboveSheet();
        return;
    }
    if (t.id === 'check-pos') { updateCheckOutput(); return; }
    if (t.id === 'seek-pos') {
        ui.sheet.position = t.value; ui.sheet.error = null; rememberSentPos(ui.sheet.cardId, t.value); showSheetContext();
        const info = $('#seek-wijk-info');
        if (info) info.innerHTML = seekWijkInfo(sheetTarget());
        return;
    }
    if (t.id === 'seek-wijk') { ui.sheet.wijk = t.value; ui.sheet.error = null; showSheetContext(); renderOverlay(); fitAboveSheet(); return; }
    if (t.classList.contains('seek-elim')) {
        ui.sheet.three = [...document.querySelectorAll('.seek-elim')].map(s => s.value);
        showSheetContext();
        renderOverlay();
        fitAboveSheet();
        return;
    }
    if (t.id === 'wiz-straat') { setStreet(t.value); showStreets(); return; }
    if (t.dataset.photo !== undefined) { ui.wizard.photos[t.dataset.photo] = t.checked; renderPanel(); return; }
    if (t.id === 'zone-rule' && ui.screen === 'wizard') {
        ui.wizard.zoneLock = t.checked;
        if (!$('#wiz-code')) return;   // online kiest de server de code
        ui.wizard.code = codeBase($('#wiz-code').value) || ui.wizard.code;
        $('#wiz-code').value = codeWithRule(ui.wizard.code, t.checked);
        return;
    }
    if (t.id === 'wiz-code') {
        ui.wizard.zoneLock = ruleFromCode(t.value);
        if ($('#zone-rule')) $('#zone-rule').checked = ui.wizard.zoneLock;
        return;
    }
    if (t.id === 'awake-toggle') {
        try { localStorage.setItem(AWAKE_KEY, String(t.checked)); } catch { /* enkel deze sessie */ }
        syncWakeLock();
        return;
    }
    if (t.id === 'live-toggle') {
        try { localStorage.setItem(LIVE_KEY, String(t.checked)); } catch { /* enkel deze sessie */ }
        if (t.checked) startLiveLocation(); else stopLiveLocation();
        return;
    }
});

function refreshStartButton() {
    const btn = $('#wiz-start');
    if (!btn) return;
    const w = ui.wizard;
    const total = (GAME_CARDS.hiderChecklist || []).slice(0, 6).length;
    const done = Object.values(w.photos).filter(Boolean).length;
    const ready = done === total && w.notes.straat.trim() && w.notes.eenrichting && w.notes.boom;
    if (w.busy) return;
    btn.disabled = !ready;
    btn.textContent = ready ? 'Start het spel' : done < total ? `Nog ${total - done} foto${total - done === 1 ? '' : "'s"}` : 'Vul de notities in';
}

/* ===== Straatnamen ===== */

/*
 * De officiële straatnamen in het speelveld (data/streets.json) als hulp bij het typen in stap 3.
 * Het blijft een gewoon tekstveld: een naam die er niet bij staat mag ook, en zonder lijst werkt het even goed.
 */
const STREET_ROWS = 4;      // zoveel passen er op een kleine gsm tussen het veld en het toetsenbord
const STREET_NEAR = 150;    // meter: zo dicht bij de pin wordt een straat voorgesteld; verder dan dit valt ze op
let streets = [];           // [{ name, key, lines }]: lines = tracé in meters tegenover het centrum, elk punt als verschil met het vorige
let streetNear = null;      // { id, meters }: de afstand van de pin tot elke straat, één keer berekend per pin
let streetRows = [];        // de voorstellen die nu onder het veld staan
let streetActive = -1;      // aangeduid met de pijltjestoetsen
let streetTimer = null;

/** Zonder hoofdletters, accenten en koppeltekens, teken per teken: de sleutel blijft even lang als de naam */
function streetKey(text) {
    return Array.from(String(text).normalize('NFC'), ch =>
        ch === '-' ? ' ' : ch === '’' || ch === '‘' ? "'" : [...ch.normalize('NFD')][0].toLowerCase()).join('');
}

async function loadStreets() {
    try {
        const data = await (await fetch('./data/streets.json')).json();
        streets = data.streets.map(([name, lines]) => ({ name, key: streetKey(name), lines }));
        streetNear = null;
        showStreets();      // wie al in stap 3 zit, krijgt nu voorstellen
        refreshStreetNote();
        if (ui.screen === 'wizard' && ui.wizard.step === 2 && ui.wizard.location) renderOverlay();   // en in stap 2 de dichtste straat
    } catch { /* zonder lijst is het een gewoon tekstveld */ }
}

/** Eerst de namen die zo beginnen, dan die met een woord dat zo begint, dan de rest */
function streetMatches(text) {
    const q = streetKey(text).replace(/\s+/g, ' ').trim();
    if (q.length < 2) return [];
    const groups = [[], [], []];
    let complete = false;
    for (const s of streets) {
        if (s.name === text.trim()) { complete = true; continue; }      // wat er al staat, hoeft niet voorgesteld te worden
        let at = s.key.startsWith(q) ? 0 : -1, group = 0;
        if (at === -1) {
            const word = [' ', "'"].map(sep => s.key.indexOf(sep + q)).find(i => i !== -1);
            at = word === undefined ? s.key.indexOf(q) : word + 1;
            group = word === undefined ? 2 : 1;
        }
        if (at !== -1) groups[group].push({ name: s.name, at: s.key.length === s.name.length ? at : -1, length: q.length });
    }
    // Staat er al een volledige naam, dan enkel nog namen die ermee beginnen (Kouter -> Kouterdreef)
    return (complete ? groups[0] : groups.flat()).slice(0, STREET_ROWS);
}

/** Afstand in meter van de pin (stap 2) tot elke straat van de lijst */
function streetMeters() {
    const pin = ui.wizard && ui.wizard.location, c = LOCATIONS.center;
    if (!pin || !c || !streets.length) return null;
    const id = `${pin.lat},${pin.lng}`;
    if (streetNear && streetNear.id === id) return streetNear.meters;
    const perLat = calculateDistance(c.lat, c.lng, c.lat + 0.01, c.lng) * 100;
    const perLng = calculateDistance(c.lat, c.lng, c.lat, c.lng + 0.01) * 100;
    const px = (pin.lng - c.lng) * perLng, py = (pin.lat - c.lat) * perLat;
    const meters = new Map();
    for (const s of streets) {
        let best = Infinity;
        for (const line of s.lines) {
            let ax = line[0], ay = line[1];
            best = Math.min(best, Math.hypot(ax - px, ay - py));
            for (let i = 2; i < line.length; i += 2) {
                const dx = line[i], dy = line[i + 1];
                const along = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
                best = Math.min(best, Math.hypot(ax + along * dx - px, ay + along * dy - py));
                ax += dx; ay += dy;
            }
        }
        meters.set(s.key, best);
    }
    streetNear = { id, meters };
    return meters;
}

/** De straten het dichtst bij de pin: wat je meestal nodig hebt, zonder te typen */
function nearestStreets() {
    const meters = streetMeters();
    if (!meters) return [];
    return streets.map(s => ({ name: s.name, at: -1, meters: meters.get(s.key) }))
        .filter(m => m.meters <= STREET_NEAR)
        .sort((a, b) => a.meters - b.meters)
        .slice(0, STREET_ROWS - 1);
}

/** Onder het veld: het aantal tekens, en de afstand als de gekozen straat ver van de pin ligt (vergissing of verkeerde pin) */
function streetNote(value) {
    const meters = streetMeters();
    const away = meters ? meters.get(streetKey(value.trim())) : undefined;
    const far = away !== undefined && away > STREET_NEAR;
    return { text: `${value.length} tekens${far ? ` · ${formatMeters(away)} van je pin` : ''}`, far };
}

function refreshStreetNote() {
    const note = $('#wiz-straat-n');
    if (!note) return;
    const now = streetNote(ui.wizard.notes.straat);
    note.textContent = now.text;
    note.classList.toggle('far', now.far);
}

function showStreets() {
    const input = $('#wiz-straat'), list = $('#straat-list');
    if (!input || !list) return;
    const focused = document.activeElement === input;
    // Leeg veld: de straten bij de pin. Anders, tijdens het typen: wat past bij wat er staat
    streetRows = !input.value.trim() ? nearestStreets() : focused ? streetMatches(input.value) : [];
    streetActive = -1;
    list.hidden = !streetRows.length;
    // Het getypte stuk staat vet, zodat je ziet waarom een naam erbij staat
    list.innerHTML = streetRows.map((m, i) => `<button type="button" role="option" id="straat-opt-${i}" aria-selected="false" data-street="${i}"><span>${
        m.at < 0 ? esc(m.name) : `${esc(m.name.slice(0, m.at))}<b>${esc(m.name.slice(m.at, m.at + m.length))}</b>${esc(m.name.slice(m.at + m.length))}`}</span>${
        m.meters === undefined ? '' : `<span class="d">${formatMeters(m.meters)}</span>`}</button>`).join('');
    input.setAttribute('aria-expanded', String(streetRows.length > 0));
    input.removeAttribute('aria-activedescendant');
    if (streetRows.length && focused && isDesktop()) list.scrollIntoView({ block: 'nearest' });
}

function hideStreets() {
    clearTimeout(streetTimer);
    const input = $('#wiz-straat'), list = $('#straat-list');
    streetRows = [];
    streetActive = -1;
    if (!input || !list) return;
    list.hidden = true;
    list.innerHTML = '';
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    input.closest('.pad').classList.remove('typing');
}

function setStreet(value) {
    ui.wizard.notes.straat = value;
    refreshStreetNote();
    refreshStartButton();
}

function pickStreet(row) {
    const input = $('#wiz-straat');
    if (!input || !row) return;
    input.value = row.name;
    setStreet(row.name);
    hideStreets();
    if (!isDesktop()) input.blur();     // gsm: toetsenbord weg, de vragen eronder komen in beeld
}

document.addEventListener('focusin', (event) => {
    if (event.target.id !== 'wiz-straat') return;
    clearTimeout(streetTimer);
    // Op een gsm het veld bovenaan zetten: zo passen de voorstellen boven het toetsenbord
    if (!isDesktop()) {
        event.target.closest('.pad').classList.add('typing');
        $('#straat-field').scrollIntoView({ block: 'start' });
    }
    showStreets();
});

document.addEventListener('focusout', (event) => {
    if (event.target.id !== 'wiz-straat') return;
    // Even wachten: een tik op een voorstel moet nog aankomen voor de lijst (en de plaats eronder) verdwijnt
    clearTimeout(streetTimer);
    streetTimer = setTimeout(() => {
        const input = $('#wiz-straat');
        if (!input || document.activeElement === input) return;
        input.closest('.pad').classList.remove('typing');
        showStreets();
    }, 200);
});

// Een tik op een voorstel neemt de focus niet weg uit het veld
document.addEventListener('mousedown', (event) => {
    if (event.target.closest && event.target.closest('#straat-list')) event.preventDefault();
});

document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && ui.sheet) closeSheet();
    if (event.target.id !== 'wiz-straat' || event.isComposing) return;
    if (event.key === 'Enter') {
        event.preventDefault();
        if (streetActive >= 0) pickStreet(streetRows[streetActive]);
        else event.target.blur();
    } else if (event.key === 'Escape') {
        hideStreets();
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && streetRows.length) {
        event.preventDefault();
        // Voorbij het laatste voorstel kom je terug bij je eigen tekst (-1)
        const count = streetRows.length + 1;
        streetActive = (streetActive + 1 + (event.key === 'ArrowDown' ? 1 : count - 1)) % count - 1;
        document.querySelectorAll('#straat-list button').forEach((b, i) => b.setAttribute('aria-selected', String(i === streetActive)));
        if (streetActive >= 0) event.target.setAttribute('aria-activedescendant', `straat-opt-${streetActive}`);
        else event.target.removeAttribute('aria-activedescendant');
    }
});

/* ===== Toestel: scherm aan, installeren, opslag ===== */

const AWAKE_KEY = 'keepAwake';
let wakeLock = null;
let installPrompt = null;        // Android/desktop: de browser biedt installeren aan
let storageAsked = false;

function keepAwakeOn() {
    try { return localStorage.getItem(AWAKE_KEY) !== 'false'; } catch { return true; }
}

// Tijdens een spel blijft het scherm aan, zodat de kaart en de live locatie blijven lopen.
// De browser laat het slot los zodra de app naar de achtergrond gaat: daarom opnieuw vragen bij terugkeer.
async function syncWakeLock() {
    const wanted = () => ui.screen === 'game' && keepAwakeOn() && document.visibilityState === 'visible';
    if (!('wakeLock' in navigator)) return;
    if (wakeLock && wakeLock.released) wakeLock = null;      // losgelaten zonder dat de browser het meldde
    if (!wanted()) {
        if (wakeLock) { const lock = wakeLock; wakeLock = null; lock.release().catch(() => {}); }
        return;
    }
    if (wakeLock) return;
    try {
        const lock = await navigator.wakeLock.request('screen');
        // Intussen al een slot, of niet meer nodig (schakelaar uit, spel verlaten): meteen teruggeven
        if (wakeLock || !wanted()) { lock.release().catch(() => {}); return; }
        wakeLock = lock;
        lock.addEventListener('release', () => { if (wakeLock === lock) wakeLock = null; });
    } catch { /* geweigerd (bv. spaarstand): het scherm dooft dan gewoon */ }
}
document.addEventListener('visibilitychange', syncWakeLock);

// Vraag de browser om een lopend spel niet te wissen als de gsm ruimte tekort komt
function protectStorage() {
    if (storageAsked || ui.screen !== 'game') return;
    storageAsked = true;
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
}

const isInstalled = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    installPrompt = event;
    if (ui.screen === 'game' && ui.tab === 'more') renderPanel();
});
window.addEventListener('appinstalled', () => {
    installPrompt = null;
    if (ui.screen === 'game' && ui.tab === 'more') renderPanel();
});

function deviceBlock() {
    const install = isInstalled() ? ''
        : installPrompt ? '<button class="btn" id="install-app">Zet op startscherm</button>'
        : isIos() ? '<p class="why">Op startscherm: de deelknop, dan "Zet op beginscherm".</p>' : '';
    const awake = 'wakeLock' in navigator
        ? `<label class="toggle"><div class="txt"><div class="q" style="font-weight:700">Scherm aan houden</div><div class="meta">Tijdens het spel dooft het scherm niet. Uitzetten spaart batterij.</div></div>
                <input type="checkbox" class="switch" id="awake-toggle" ${keepAwakeOn() ? 'checked' : ''} aria-label="Scherm aan houden"></label>` : '';
    return awake || install ? `<section class="block"><h2 class="head">Toestel</h2>${awake}${install}</section>` : '';
}

// Na het invullen van een positie: inzoomen op de afstandscirkel
document.addEventListener('change', (event) => {
    if (event.target.id === 'seek-pos' && ui.sheet) fitAboveSheet();
});
