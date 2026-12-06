// Schermen voor een spel met de spelserver: startscherm, delen, een vraag stellen en beantwoorden.
// Hoort bij ui.js (zelfde globale functies en dezelfde `ui`); de verbinding zelf zit in online.js.
//
// Verschil met spelen zonder internet: je kiest niet meer wie eerst was en tikt geen antwoorden over.
// Het team dat de taak deed, tikt "Wij deden de taak"; het andere team kijkt het bewijs na en stuurt
// zijn antwoord, dat de server zelf berekent uit hun fietslocatie.
//
// Het einde: wie de fiets vindt, tikt "Fiets gevonden"; het andere team bevestigt. Daarna toont de
// app de eindstand en beide fietsen op de kaart.

/* ===== Stand van een kaart ===== */

/** open (in de flop), ours (wij vroegen, wacht op hen), theirs (zij vragen, wij antwoorden) of solved */
function onlineCardState(cardId) {
    const solved = Game.solvedOf(cardId);
    if (solved) return { kind: 'solved', solved };
    const index = Game.cm.deck.findIndex(c => c.id === cardId);
    const claim = Online.view ? Online.view.claims.find(c => c.i === index) : null;
    if (claim) return { kind: claim.by === 'us' ? 'ours' : 'theirs', claim };
    return { kind: 'open' };
}

/** Kaarten waarvoor de tegenstander op jullie antwoord wacht */
function theirClaims() {
    if (!Online.session || !Online.view || !Game.cm) return [];
    return Online.view.claims.filter(c => c.by === 'them').map(c => Game.cm.deck[c.i]).filter(Boolean);
}

function onlineStatusSuffix() {
    if (!Online.session) return '';
    return Online.outdated ? ' · werk de app bij' : Online.gone ? ' · niet op de server' : Online.offline ? ' · geen verbinding' : '';
}

/** Is het spel gedaan? Geeft { winner: 'us' | 'them', at } of null */
function gameEnded() {
    return (Online.session && Online.view && Online.view.ended) || null;
}

/** Speeltijd als u:mm */
function fmtClock(ms) {
    const minutes = Math.max(0, Math.floor(ms / 60000));
    return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
}

/** Hoe lang het spel loopt (of liep), in ms; null zolang niet beide fietsen verstopt zijn */
function playTime() {
    const view = Online.session ? Online.view : null;
    if (!view || !view.startedAt) return null;
    return (view.ended ? view.ended.at : Online.now()) - view.startedAt;
}

/** Op welke speeltijd een kaart opgelost werd */
function solvedClock(solved) {
    const view = Online.session ? Online.view : null;
    return view && view.startedAt && solved.at ? fmtClock(solved.at - view.startedAt) : '';
}

/** Wie meldde "fiets gevonden"? De melding van de tegenstander gaat voor: daar moeten jullie op antwoorden. */
function foundSide() {
    const found = Online.session && Online.view ? Online.view.found : null;
    return !found ? null : found.them ? 'them' : found.us ? 'us' : null;
}

/** Wat op jullie wacht: vragen van de tegenstander en hun melding dat ze de fiets vonden */
function waitingCount() {
    return theirClaims().length + (foundSide() === 'them' ? 1 : 0);
}

/** Zelfde cijfer in de titel van het tabblad en op het icoon van de geïnstalleerde app */
function updateBadge() {
    const count = ui.screen === 'game' ? waitingCount() : 0;
    document.title = (count ? `(${count}) ` : '') + 'Jet Lag Gent';
    try {
        if (count && navigator.setAppBadge) navigator.setAppBadge(count).catch(() => {});
        else if (!count && navigator.clearAppBadge) navigator.clearAppBadge().catch(() => {});
    } catch { /* dit toestel toont geen cijfer op het icoon */ }
}

function vibrate(pattern) {
    // Enkel nadat iemand het scherm aanraakte: anders weigert de browser het (met een waarschuwing in de console)
    const touched = !navigator.userActivation || navigator.userActivation.hasBeenActive;
    try { if (touched && navigator.vibrate) navigator.vibrate(pattern); } catch { /* niet op dit toestel */ }
}

/** Heeft de tegenstander de app open? Zo weet je of een berichtje nodig is. */
function presenceText() {
    return Online.oppActive === null ? '' : Online.oppActive ? ' · app open' : ' · app niet open';
}

/* ===== Opstart ===== */

function startOnline() {
    Online.onView = onServerView;
    Online.onStatus = () => {
        if (ui.screen !== 'game') return;
        renderHeader();
        if (!ui.sheet || isDesktop()) renderPanel();
        // Vensters die tonen of de tegenstander de app open heeft
        const sh = ui.sheet;
        if (sh && !sh.busy && ((sh.type === 'card' && sh.kind === 'ours') || sh.type === 'found')) renderOverlay();
    };
    // De speelklok loopt door zonder dat er iets verandert
    setInterval(() => {
        const clock = $('#clock');
        const time = playTime();
        if (clock && time !== null) clock.textContent = fmtClock(time);
    }, 5000);

    const invite = Online.inviteFromHash();
    const session = Online.session;
    const same = invite && session && session.code === invite.code && (!invite.key || invite.key === session.key);
    if (invite && !same) {
        Online.available = true;   // de link komt van een adres met een spelserver
        if (ui.screen === 'game') {
            ui.invite = invite;
            showToast(`Er loopt al een spel. Start een nieuw spel onder Meer om mee te doen met ${invite.code}.`, false);
            renderOverlay();
        } else {
            // Nog niets verstopt: de link gaat voor op een spel dat je net maakte
            if (session) Online.leave();
            if (invite.key) joinGame(invite);
            else { Object.assign(ui.wizard, { step: 1, local: false, joinCode: invite.code }); render(); }
        }
    }
    // De stand van vorige keer, maar het spel staat niet (meer) op dit toestel: opnieuw opbouwen
    if (Online.session && Online.view && Online.view.bike && ui.screen !== 'game') onServerView(Online.view, Online.view);
    Online.start();
}

/* ===== Nieuwe stand van de server ===== */

/** Melding met knop als de server andere kaarten heeft dan deze app (een oude versie in de cache) */
function outdatedNote() {
    return Online.outdated ? '<div class="status-line bad">De server heeft andere kaarten dan deze app</div><button class="btn btn-main" id="reload">Werk de app bij</button>' : '';
}

function onServerView(view, previous) {
    // Andere kaarten dan de server: niets overnemen, want kaartnummers wijzen dan naar andere vragen
    Online.outdated = !!view.sig && view.sig !== Answers.deckSignature(new CardManager(view.code).deck);
    if (Online.outdated) { render(); return; }
    if (!view.bike) {
        // Nog bezig met verstoppen: enkel het deelscherm toont iets van de server
        if (ui.screen === 'wizard' && ui.wizard.step === 1) renderPanel();
        return;
    }
    const flopBefore = ui.screen === 'game' ? new Set(Game.flop().map(c => c.id)) : null;
    const zonesChanged = Game.applyView(view);
    const deck = Game.cm.deck;
    const session = Online.session;

    if (ui.screen !== 'game') {
        session.seenRejected = Math.max(0, ...view.rejected.map(r => r.v));
        session.seenDenied = Math.max(0, ...view.denied.map(d => d.v));
        Online.save();
        Object.assign(ui, { screen: 'game', tab: 'cards', sheet: null, returnSheet: null, mapCtx: null, plan: null });
        clearCardContext();
        showBikeOnMap();
        updateExclusionZones();
        if (view.ended) { showEnd(); return; }
        showToast(view.startedAt ? 'Spel gestart' : 'Fiets verstopt', false);
        render();
        $('#panel').scrollTop = 0;
        fitToField();
        return;
    }

    // Net gedaan: de eindstand gaat voor op alles wat nog open stond
    if (view.ended && !(previous && previous.ended)) {
        hideToast();
        showEnd();
        if (zonesChanged) scheduleZoneUpdate();
        return;
    }

    // Wat is er nieuw sinds de vorige stand? { text, action, sticky, buzz }
    const notes = [];
    const solvedBefore = new Set((previous || view).solved.map(s => s.i));
    for (const s of view.solved.filter(x => !solvedBefore.has(x.i))) {
        const card = deck[s.i];
        if (s.by === 'us') {
            const answer = s.answer.copy || s.answer;
            const target = s.answer.copy ? deck[s.answer.copy.card] : card;
            const text = answer.answer ? Game.answerText(target, answer) : 'voltooid';
            notes.push({ text: `${card.answerType === 'copyQuestion' ? target.question : card.question} → ${text}`, buzz: true });
        } else {
            notes.push({ text: `Beantwoord: ${card.question}` });
        }
    }
    const drawn = flopBefore ? Game.flop().filter(c => !flopBefore.has(c.id)) : [];
    if (drawn.length) notes.push({ text: `nieuw: ${drawn.map(c => c.question).join(', ')}` });

    // Een vraag van de tegenstander blijft staan tot je ze opent: tik op de melding
    const claimedBefore = new Set((previous || view).claims.map(c => c.i));
    view.claims.filter(c => c.by === 'them' && !claimedBefore.has(c.i))
        .forEach(c => notes.push({ text: `De tegenstander vraagt: ${deck[c.i].question}`, action: { card: deck[c.i].id, while: 'theirs' }, sticky: true, buzz: true }));

    // Een weigering melden we één keer per toestel; een toestel dat net meedoet, krijgt geen oude meer te zien
    const rejected = view.rejected.filter(r => r.v > (session.seenRejected || 0) && deck[r.i]);
    if (rejected.length) {
        if (previous) rejected.forEach(r => notes.push({ text: `Geweigerd: ${deck[r.i].question}`, action: { card: deck[r.i].id, while: 'open' }, sticky: true, buzz: true }));
        session.seenRejected = Math.max(...view.rejected.map(r => r.v));
        Online.save();
    }
    if (previous && !previous.opponent.hidden && view.opponent.hidden) notes.push({ text: 'De tegenstander heeft zijn fiets verstopt · de klok loopt', buzz: true });
    else if (previous && !previous.opponent.joined && view.opponent.joined) notes.push({ text: 'De tegenstander doet mee' });

    // Fiets gevonden: hun melding opent vanzelf (als er niets anders open staat), want daar wacht het hele spel op
    const hadTheirs = !!(previous && previous.found && previous.found.them);
    let foundOpened = false;
    if (view.found.them && !hadTheirs) {
        if (!ui.sheet) { ui.sheet = newFoundSheet(); foundOpened = true; vibrate([200, 100, 200]); }
        else notes.push({ text: 'De tegenstander meldt: fiets gevonden', action: { open: 'found' }, sticky: true, buzz: true });
    } else if (!view.found.them && hadTheirs) {
        notes.push({ text: 'De tegenstander trok de melding in' });
    }
    const denied = view.denied.filter(d => d.v > (session.seenDenied || 0));
    if (denied.length) {
        if (previous) notes.push({ text: 'De tegenstander zegt: fiets niet gevonden', sticky: true, buzz: true });
        session.seenDenied = Math.max(...view.denied.map(d => d.v));
        Online.save();
    }
    // Het venster "fiets gevonden" volgt de stand: is de melding weg (ontkend of ingetrokken), dan gaat het dicht
    const fs = ui.sheet && ui.sheet.type === 'found' && !foundOpened ? ui.sheet : null;
    if (fs) {
        const side = foundSide();
        if (fs.side && !side) ui.sheet = null;
        else if (fs.side !== side) { fs.side = side; fs.error = null; }
    }

    // Het open kaartvenster volgt de stand: beantwoord = dicht, bij een nieuw stuk rood meteen naar de kaart
    let sheetChanged = false, toMap = false;
    const sh = ui.sheet && ui.sheet.type === 'card' ? ui.sheet : null;
    if (sh) {
        const before = sh.kind;
        syncOnlineSheet();
        sheetChanged = sh.kind !== before;
        if (sheetChanged) sh.error = null;
        if (sheetChanged && sh.kind === 'solved') {
            toMap = sh.mode === 'us' && Game.asksQuestion(sheetTarget());
            ui.sheet = null;
            ui.returnSheet = null;
            if (toMap) { ui.tab = 'map'; ui.mapCtx = null; }
            if (ui.mapCtx) showCardContext(Game.card(ui.mapCtx.cardId), ui.mapCtx.extra);
            else clearCardContext();
        } else if (sheetChanged) {
            showSheetContext();
        }
    }

    if (notes.length) {
        const lead = notes.find(n => n.action);
        showToast(notes.map(n => n.text).join(' · '), false, { sticky: notes.some(n => n.sticky), action: lead ? lead.action : null });
        if (notes.some(n => n.buzz)) vibrate(200);
    } else if (!toastActionValid()) {
        hideToast();   // de vraag waar de melding over ging, is intussen beantwoord of ingetrokken
    }
    showBikeOnMap();
    // Niet het hele onderblad opnieuw tekenen terwijl iemand typt of de rondleiding leest
    const active = document.activeElement;
    const typing = !!(active && active.closest && active.closest('.sheet') && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName));
    const leave = ui.sheet && (ui.sheet.type === 'coords' || ui.sheet.type === 'tour' || typing);
    if (sheetChanged || !leave) {
        render();
    } else {
        renderHeader(); renderTabs(); renderPanel(); renderMapOverlay(); renderToastOnly();
    }
    if (toMap) fitToField();
    if (zonesChanged) scheduleZoneUpdate();
    // Zoekgebied melden voor de eindstand (bij nieuwe zones doet UI.zonesUpdated dat, na het herberekenen)
    else Online.reportProgress(percentOpen(mergedExclusion, false));
}

/** Gaat de melding met een actie nog ergens over? */
function toastActionValid() {
    const action = ui.toastAction;
    if (!action) return true;
    if (action.open === 'found') return foundSide() === 'them';
    if (action.card) return !!Game.card(action.card) && onlineCardState(action.card).kind === action.while;
    return true;
}

/** Tik op een melding: open waar ze over gaat */
function runToastAction(action) {
    if (action.open === 'found') { openFound(); return; }
    if (action.card && Game.card(action.card)) {
        ui.tab = 'cards';
        openCard(action.card);
        render();
        fitAboveSheet();
    }
}

/* ===== Fiets gevonden en het einde van het spel ===== */

function newFoundSheet() {
    return { type: 'found', side: foundSide(), busy: false, error: null };
}

function openFound() {
    if (ui.toastAction && ui.toastAction.open === 'found') hideToast();
    ui.sheet = newFoundSheet();
    ui.returnSheet = null;
    render();
}

/** Drie toestanden: zij melden (jullie bevestigen), jullie meldden (wachten), of nog niets (melden) */
function foundSheet() {
    const sh = ui.sheet;
    const view = Online.view;
    const head = '<div class="sheet-head"><span class="phase">Fiets gevonden</span><button class="close" data-close aria-label="Sluiten">×</button></div>';
    const error = sh.error ? `<div class="note bad">${esc(sh.error)}</div>` : '';
    const off = sh.busy ? 'disabled' : '';
    if (view.found.them) {
        const distance = view.found.them.distance;
        return `${head}<h2 class="task">De tegenstander meldt dat ze je fiets vonden</h2>${error}
            <dl class="kv"><dt>Hun gsm</dt><dd>${distance === null ? 'positie onbekend' : `op ${formatMeters(distance)} van je fiets`}</dd></dl>
            <div class="field"><span class="label">Staan ze bij je fiets?</span>
            <div class="pair"><button class="btn btn-main" id="found-confirm" ${off}>Ja · gevonden</button><button class="btn" id="found-deny" ${off}>Nee · ontken</button></div></div>`;
    }
    if (view.found.us) {
        return `${head}<h2 class="task">Gemeld aan de tegenstander</h2>${error}
            <div class="status-line">Wacht op hun bevestiging${presenceText()}</div>
            <button class="btn btn-quiet" id="found-undo" ${off}>Toch niet gevonden</button>`;
    }
    const pos = livePosition();
    return `${head}<h2 class="task">Vonden jullie de fiets van de tegenstander?</h2>${error}
        <dl class="kv"><dt>Jullie positie</dt><dd class="mono">${pos ? fmtCoord(pos) : 'wordt opgehaald bij het melden'}</dd></dl>
        <div class="pair"><button class="btn btn-main" id="found-claim" ${off}>${sh.busy ? 'Bezig…' : 'Ja · meld het'}</button><button class="btn" data-close>Annuleer</button></div>`;
}

/** Melden met de positie van deze gsm erbij: de tegenstander ziet dan hoe ver die van hun fiets staat */
function claimFound() {
    onlineAction(async () => {
        let position = livePosition();
        if (!position) {
            try {
                position = await Promise.race([getCurrentLocation(), new Promise((_, reject) => setTimeout(reject, 6000))]);
            } catch { position = null; }   // zonder positie kan het ook: de tegenstander beslist
        }
        await Online.act('found', position ? { position: { lat: position.lat, lng: position.lng } } : {});
    });
}

/** Het spel is gedaan: eindstand open en beide fietsen in beeld */
function showEnd() {
    Object.assign(ui, { tab: 'map', sheet: { type: 'end' }, returnSheet: null, mapCtx: null, plan: null, confirmReset: false });
    clearCardContext();
    showBikeOnMap();
    render();
    fitToBikes();
    vibrate([120, 80, 120, 80, 300]);
}

function fitToBikes() {
    const view = Online.view;
    const sheet = $('.sheet');
    fitToPoints([view.bike, view.opponent.bike].filter(Boolean), sheet && !isDesktop() ? sheet.offsetHeight : 0);
}

/** De cijfers van de eindstand, voor het venster en om door te sturen */
function endStats() {
    const view = Online.view;
    const count = (by) => view.solved.filter(s => s.by === by).length;
    const theirs = view.opponent.pct;
    return {
        won: view.ended.winner === 'us',
        cards: [count('us'), count('them')],
        left: [fmtPct(percentOpen(mergedExclusion, false)), Number.isFinite(theirs) ? fmtPct(theirs) : '?']
    };
}

/** Eindstand als tekst voor de groepschat */
function endSummary() {
    const stats = endStats();
    const minutes = Math.max(0, Math.floor(playTime() / 60000));
    const time = minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} u ${String(minutes % 60).padStart(2, '0')}`;
    return [
        `Jet Lag Gent · spel ${Online.view.code}`,
        `${stats.won ? 'Wij vonden hun fiets' : 'Zij vonden onze fiets'} na ${time}.`,
        `Kaarten eerst: wij ${stats.cards[0]}, zij ${stats.cards[1]}`,
        `Zoekgebied over: wij ${stats.left[0]}, zij ${stats.left[1]}`
    ].join('\n');
}

function endSheet() {
    const view = Online.view;
    const { won, cards, left } = endStats();
    const wijk = (bike) => { const hit = bike && getNeighborhoodAtLocation(bike.lat, bike.lng); return hit ? shortWijk(hit.name) : ''; };
    return `<div class="sheet-head"><span class="phase">Spel gedaan</span><button class="close" data-close aria-label="Sluiten">×</button></div>
        <h2 class="task">${won ? 'Jullie vonden hun fiets' : 'De tegenstander vond jullie fiets'}</h2>
        <table class="end-table">
            <thead><tr><th></th><th>Wij</th><th>Tegenstander</th></tr></thead>
            <tbody>
            <tr><th>Speeltijd</th><td colspan="2" class="mono">${fmtClock(playTime())}</td></tr>
            <tr><th>Kaarten eerst</th><td>${cards[0]}</td><td>${cards[1]}</td></tr>
            <tr><th>Zoekgebied over</th><td>${left[0]}</td><td>${left[1]}</td></tr>
            <tr><th>Fiets stond in</th><td>${esc(wijk(view.bike))}</td><td>${esc(wijk(view.opponent.bike))}</td></tr>
            </tbody></table>
        <button class="link" id="end-share">Deel de eindstand</button>
        <div class="pair"><button class="btn btn-main" id="end-map">Bekijk de kaart</button><button class="btn" id="end-new">Nieuw spel</button></div>`;
}

/* ===== Startscherm: spel maken of meedoen ===== */

function onlineStartScreen(steps) {
    const w = ui.wizard;
    const off = w.busy ? 'disabled' : '';
    return `<div class="pad">${steps}
        <h2 class="step-title">Samen spelen</h2>
        ${w.error ? `<div class="note bad">${esc(w.error)}</div>` : ''}
        <section class="block"><h2 class="head">Optionele spelregels</h2>${ruleToggle(false, w.zoneLock)}
            <button class="btn ${w.joinCode ? '' : 'btn-main'}" id="on-create" ${off}>${w.busy === 'create' ? 'Bezig…' : 'Maak een spel'}</button></section>
        <section class="block"><h2 class="head">Het andere team heeft al een code</h2>
            <div class="inline"><input class="input mono" id="on-code" value="${esc(w.joinCode)}" placeholder="ABC123-Z" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="Spelcode van het andere team">
                <button class="btn ${w.joinCode ? 'btn-main' : ''}" id="on-join" ${off}>${w.busy === 'join' ? 'Bezig…' : 'Meedoen'}</button></div></section>
        <button class="row" data-open="tour"><div class="txt"><div class="q">Eerste keer? Hoe werkt het spel</div></div>${ARROW}</button>
        <button class="link" id="wiz-local">Spelen zonder internet</button>
    </div>`;
}

/** Na het maken of meedoen: de code voor het andere team en de link voor je eigen team */
function onlineShareScreen(steps) {
    const session = Online.session;
    const joined = Online.view && Online.view.opponent.joined;
    return `<div class="pad">${steps}
        <h2 class="step-title">Spel ${esc(session.code)}</h2>
        ${outdatedNote()}
        ${joined ? '<div class="status-line ok">Het andere team doet mee</div>'
            : `<section class="block"><h2 class="head">Het andere team</h2>
                <div class="inline"><input class="input code-in" style="font-size:24px;text-align:left" value="${esc(session.code)}" readonly aria-label="Spelcode"><button class="btn" data-share="game">Deel</button></div></section>`}
        <section class="block"><h2 class="head">Jouw team</h2>
            <button class="btn" data-share="team">Deel de teamlink</button></section>
        <button class="btn btn-main" id="wiz-next">Verstop je fiets</button>
        <button class="link" id="on-leave">Ander spel</button>
    </div>`;
}

async function enterGame(kind, run) {
    const w = ui.wizard;
    if (w.busy) return;
    w.busy = kind; w.error = null;
    renderPanel();
    try {
        await run();
    } catch (error) {
        w.busy = false;
        w.error = error.message;
        if (ui.screen === 'wizard') renderPanel();
        return;
    }
    w.busy = false;
    // Had het team zijn fiets al verstopt, dan zette de eerste stand je al in het spel (onServerView)
    if (ui.screen !== 'wizard') return;
    Object.assign(w, { step: 1, joinCode: '', zoneLock: ruleFromCode(Online.session.code) });
    render();
}
function createGame() { return enterGame('create', () => Online.create(ui.wizard.zoneLock)); }
function joinGame(invite) { return enterGame('join', () => Online.join(invite.code, invite.key || null)); }

/** Laatste stap van de wizard: de fiets naar de server; daarna zet onServerView je in het spel */
async function hideBikeOnline(checklist) {
    const w = ui.wizard;
    if (w.busy) return;
    w.busy = true; w.error = null;
    renderPanel();
    try {
        await Online.act('bike', { location: { lat: w.location.lat, lng: w.location.lng }, checklist });
    } catch (error) {
        w.error = error.message;
    }
    w.busy = false;
    if (ui.screen === 'wizard') renderPanel();
}

function shareLink(kind, btn) {
    const code = Online.session.code;
    return shareText(kind === 'team'
        ? `Jet Lag Gent, spel ${code}. Link voor ons team (niet naar de tegenstander sturen):\n${Online.teamLink()}`
        : `Jet Lag Gent: doe mee als het andere team. Spelcode ${code}\n${Online.gameLink()}`, btn);
}

/** Op een gsm het deelmenu (WhatsApp, Messenger); elders kopiëren */
async function shareText(text, btn) {
    if (navigator.share && window.matchMedia('(pointer: coarse)').matches) {
        try { await navigator.share({ text }); return; } catch (error) { if (error.name === 'AbortError') return; }
    }
    copyText(text, btn);
}

/* ===== Flop en Meer ===== */

/** Bovenaan de flop: wat het spel tegenhoudt, en de vragen waarop de tegenstander wacht */
function onlineFlopTop() {
    if (!Online.session) return '';
    const view = Online.view;
    const opp = view ? view.opponent : null;
    let status = '';
    if (Online.outdated) status = outdatedNote();
    else if (Online.gone) status = '<div class="status-line bad">Dit spel staat niet meer op de server</div>';
    else if (opp && !opp.joined) status = '<div class="status-line">De tegenstander doet nog niet mee</div><button class="btn" data-share="game">Deel de spelcode</button>';
    else if (opp && !opp.hidden) status = '<div class="status-line">De tegenstander verstopt zijn fiets nog</div>';
    const asked = theirClaims();
    return (status ? `<section class="block">${status}</section>` : '') + scoreBlock() + (asked.length
        ? `<section class="block"><h2 class="head">De tegenstander vraagt<span class="n">${asked.length}</span></h2>
            <div class="list">${asked.map(c => `<button class="row asked" data-card="${esc(c.id)}">
                <div class="txt"><div class="q">${esc(c.question)}</div><div class="meta">${esc(c.task)}</div></div>${ARROW}</button>`).join('')}</div></section>`
        : '');
}

/** Zodra beide fietsen verstopt zijn: speeltijd, zoekgebied, kaarten per team, en het einde van het spel */
function scoreBlock() {
    const view = Online.view;
    if (!view || !view.startedAt) return '';
    const count = (by) => view.solved.filter(s => s.by === by).length;
    const end = view.ended;
    const row = (cls, open, q, meta) => `<button class="row ${cls}" data-open="${open}"><div class="txt"><div class="q">${q}</div>${meta}</div>${ARROW}</button>`;
    const finish = end ? row('asked', 'end', end.winner === 'us' ? 'Jullie vonden hun fiets' : 'De tegenstander vond jullie fiets', '<div class="meta">Eindstand</div>')
        : view.found.them ? row('asked', 'found', 'De tegenstander meldt: fiets gevonden', '<div class="meta">Klopt dat?</div>')
        : view.found.us ? row('', 'found', 'Fiets gevonden gemeld', `<div class="state">Wacht op de tegenstander${presenceText()}</div>`)
        : '<button class="btn btn-quiet" data-open="found">Fiets gevonden</button>';
    return `<section class="block"><div class="score">
            <div><strong id="clock">${fmtClock(playTime())}</strong><span>speeltijd</span></div>
            <div><strong id="pct-left">${fmtPct(percentOpen(mergedExclusion, false))}</strong><span>nog mogelijk</span></div>
            <div><strong>${count('us')} – ${count('them')}</strong><span>kaarten wij – zij</span></div>
        </div>${finish}</section>`;
}

/** Regel onder een kaart in de flop waarvoor een vraag loopt */
function claimMeta(cardId) {
    if (!Online.session || !Online.view) return '';
    const kind = onlineCardState(cardId).kind;
    if (kind === 'ours') return `<div class="state">Gevraagd · wacht op de tegenstander${presenceText()}</div>`;
    if (kind === 'theirs') return '<div class="state">De tegenstander vraagt dit</div>';
    return '';
}

function onlineMoreBlock() {
    const opp = Online.view ? Online.view.opponent : null;
    const server = Online.gone ? ['Spel niet meer op de server', 'no'] : Online.offline ? ['Geen verbinding', 'no'] : ['Verbonden', 'yes'];
    const them = !opp ? '' : !opp.joined ? 'Doet nog niet mee' : (!opp.hidden ? 'Verstopt zijn fiets' : gameEnded() ? 'Spel gedaan' : 'Speelt mee') + presenceText();
    return `<div class="pair"><button class="btn" data-share="team">Deel teamlink</button>${opp && !opp.joined ? '<button class="btn" data-share="game">Deel spelcode</button>' : ''}</div>
        <dl class="kv"><dt>Server</dt><dd class="${server[1]}">${server[0]}</dd>${them ? `<dt>Tegenstander</dt><dd>${them}</dd>` : ''}</dl>`;
}

/** Noodrem: de server werkt niet meer mee, dus dit toestel speelt verder zoals zonder internet */
function onlineLeaveBlock() {
    if (gameEnded()) return '';
    return ui.confirmLeave
        ? `<p><strong>Dit toestel volgt de server daarna niet meer: antwoorden tik je zelf in, zoals zonder internet.</strong></p>
           <div class="pair"><button class="btn" id="leave-yes">Losmaken</button><button class="btn" id="leave-no">Annuleer</button></div>`
        : '<button class="link" id="leave">Verder zonder server</button>';
}

/* ===== Kaartvenster ===== */

function openOnlineCard(cardId) {
    const live = livePosition();
    ui.sheet = {
        type: 'card', cardId, kind: null, mode: 'us', copyId: null,
        wijk: '', three: ['', '', ''], position: live ? fmtCoord(live) : '',
        choice: null, theirThree: [], error: null, busy: false, gpsBusy: false
    };
    syncOnlineSheet();
    showSheetContext();
}

/** Zet het kaartvenster gelijk met de stand: wie vroeg, welke vraag gekopieerd werd, wat er meegestuurd is */
function syncOnlineSheet() {
    const sh = ui.sheet;
    const st = onlineCardState(sh.cardId);
    const deck = Game.cm.deck;
    const idOf = (index) => (index !== undefined && deck[index] ? deck[index].id : null);
    const was = sh.kind;
    sh.kind = st.kind;
    sh.theirThree = [];
    if (st.kind === 'solved') {
        const answer = st.solved.answer.copy || st.solved.answer;
        sh.mode = st.solved.by;
        sh.copyId = st.solved.answer.copy ? st.solved.answer.copy.cardId : null;
        if (sh.mode === 'us') {
            sh.wijk = answer.wijk || '';
            sh.three = answer.three ? [...answer.three] : ['', '', ''];
            if (answer.position) sh.position = fmtCoord(answer.position);
        }
    } else if (st.kind === 'theirs') {
        sh.mode = 'them';
        sh.copyId = idOf(st.claim.copy);
        sh.theirThree = st.claim.three || [];
        if (!st.claim.choices || !st.claim.choices.includes(sh.choice)) sh.choice = null;
    } else if (st.kind === 'ours') {
        const sent = st.claim.payload;
        sh.mode = 'us';
        sh.copyId = idOf(sent.copy);
        if (sent.position) sh.position = fmtCoord(sent.position);
        if (sent.wijk) sh.wijk = sent.wijk;
        if (sent.three) sh.three = [...sent.three];
    } else {
        sh.mode = 'us';
        if (was === 'theirs') sh.copyId = null;   // zij trokken hun vraag in: wat zij kopieerden telt niet voor ons
    }
}

/** Wat jullie meesturen met de vraag: positie, wijk of 3 wijken */
function claimInputs(card) {
    const sh = ui.sheet;
    if (Game.needsPosition(card)) {
        return `<div class="field"><label for="seek-pos">Jullie positie</label>
            <div class="inline"><input class="input mono" id="seek-pos" value="${esc(sh.position)}" placeholder="51.0543, 3.7234" inputmode="decimal">
                <button class="btn" id="seek-gps" ${sh.gpsBusy ? 'disabled' : ''}>${sh.gpsBusy ? 'Bezig…' : 'GPS'}</button></div>
            ${canShowBigMap() ? '<button class="link" id="plan-pos">Probeer een plek op de kaart</button>' : ''}
            ${Game.wijkFromPosition(card) ? `<p class="why" id="seek-wijk-info">${seekWijkInfo(card)}</p>` : ''}</div>`;
    }
    if (card.answerType === 'SameOrAdjacentNeighborhood') {
        const adjacent = sh.wijk ? getAdjacentNeighborhoods(sh.wijk) : [];
        return `<div class="field"><label for="seek-wijk">Wijk waar jullie de taak afrondden</label>${wijkSelect('seek-wijk', sh.wijk)}
            ${adjacent.length ? `<p class="why">Buurwijken: ${adjacent.map(shortWijk).map(esc).join(', ')}</p>` : ''}</div>`;
    }
    if (card.answerType === 'eliminateNeighborhood') {
        return [0, 1, 2].map(i => `<div class="field"><label for="seek-elim-${i}">Wijk ${i + 1} die jullie noemen</label>${wijkSelect(`seek-elim-${i}`, sh.three[i], 'seek-elim')}</div>`).join('');
    }
    return '';
}

function onlineCardSheet() {
    const sh = ui.sheet;
    const card = Game.card(sh.cardId);
    const st = onlineCardState(card.id);
    const target = sheetTarget();
    const head = sheetHead(card, st.kind !== 'solved');
    const copied = sh.copyId ? `<div class="ask"><div class="k">Gekopieerde vraag</div><div class="v">${esc(target.question)}</div></div>` : '';
    const error = sh.error ? `<div class="note bad">${esc(sh.error)}</div>` : '';
    const off = sh.busy ? 'disabled' : '';

    if (st.kind === 'solved') {
        const answer = st.solved.answer.copy || st.solved.answer;
        if (st.solved.by === 'us') {
            return head + copied + (answer.answer
                ? `<div class="field"><span class="label">Antwoord van de tegenstander</span><div class="answer-big small">${esc(Game.answerText(target, answer))}</div></div>`
                : '<p class="why">Jullie deden de taak eerst.</p>');
        }
        return head + copied + (answer.answer ? `<div class="field"><span class="label">Jullie antwoord</span><div class="answer-big small">${esc(answer.answer)}</div></div>` : '')
            + '<p class="why">De tegenstander deed de taak eerst.</p>';
    }

    if (st.kind === 'theirs') {
        const claim = st.claim;
        let answer, ready = true;
        if (claim.error) {
            answer = `<div class="note bad">${esc(claim.error)}</div>`;
            ready = false;
        } else if (claim.choices) {
            // Jij kiest zelf: elk van deze antwoorden klopt voor jouw fiets
            const info = target.answerType === 'FurthestDistance' ? Game.hideAnswer(target) : null;
            const extra = (name) => { const hit = info && info.valid && info.valid.find(([n]) => n === name); return hit ? hit[1] : ''; };
            const label = target.answerType === 'eliminateNeighborhood' ? 'Welke wijk schrap je?' : 'Welke noem je?';
            answer = `<div class="field"><span class="label">${label}</span><div class="options">${claim.choices.map(o =>
                `<button class="option" data-choice="${esc(o)}" aria-pressed="${sh.choice === o}" ${off}><i class="ring"></i>${esc(o)}<span class="d mono">${esc(extra(o))}</span></button>`).join('')}</div></div>`;
            ready = !!sh.choice;
        } else {
            const info = Game.hideAnswer(target);
            const say = claim.say || '';
            const tone = say === 'Ja' ? 'yes' : say === 'Nee' ? 'no' : '';
            // Een kaart met enkel een taak heeft geen antwoord: dan kijk je alleen het bewijs na
            answer = say ? `<div class="field"><span class="label">Jouw antwoord over je fiets</span>
                <div class="answer-big ${tone} ${say.length > 12 ? 'small' : ''}">${esc(say)}</div>
                ${info.kind === 'big' && info.why ? `<p class="why">${esc(info.why)}</p>` : ''}</div>` : '';
        }
        return head + copied + error + answer + `<div class="field sheet-foot"><span class="label">Klopt hun bewijs van de taak?</span>
            <div class="pair"><button class="btn btn-main" id="on-approve" ${off || !ready ? 'disabled' : ''}>Ja · antwoord</button>
            <button class="btn" id="on-reject" ${off}>Nee · weiger</button></div></div>`;
    }

    if (st.kind === 'ours') {
        const sent = st.claim.payload;
        const rows = [
            sent.position ? ['Jullie positie', `<span class="mono">${fmtCoord(sent.position)}</span>`] : null,
            sent.wijk ? ['Wijk', esc(sent.wijk)] : null,
            sent.three ? ['Wijken', sent.three.map(shortWijk).map(esc).join(', ')] : null
        ].filter(Boolean);
        return head + copied + error + `<div class="status-line">Wacht op de tegenstander${presenceText()}</div>`
            + (rows.length ? `<dl class="kv">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>` : '')
            + `<button class="btn btn-quiet" id="on-withdraw" ${off}>Vraag intrekken</button>`;
    }

    // Kaart in de flop: wie de taak deed, stelt de vraag
    const opp = Online.view ? Online.view.opponent : null;
    const wait = gameEnded() ? 'Het spel is gedaan'
        : Online.outdated ? 'Werk eerst de app bij'
        : Online.gone ? 'Dit spel staat niet meer op de server'
        : opp && !opp.joined ? 'De tegenstander doet nog niet mee'
        : opp && !opp.hidden ? 'De tegenstander verstopt zijn fiets nog' : '';
    const pos = livePosition();
    const ruleNote = zoneRuleOn() && pos && isPointExcluded(pos.lat, pos.lng)
        ? '<div class="note bad"><strong>Je staat in een uitgesloten zone.</strong> Volgens de optionele regel doe je deze taak hier niet.</div>' : '';
    if (card.answerType === 'copyQuestion' && !sh.copyId) {
        const candidates = Game.copyCandidates('us');
        if (!candidates.length) return head + '<div class="note">De tegenstander stelde jullie nog geen vraag die je kan kopiëren. Deze kaart blijft in de flop tot er iets te kopiëren valt.</div>';
        return head + ruleNote + `<div class="field"><span class="label">Welke vraag van de tegenstander kopiëren jullie?</span><div class="list">${candidates.map(c =>
            `<button class="row" data-copy-pick="${esc(c.id)}"><div class="txt"><div class="q">${esc(c.question)}</div></div>${ARROW}</button>`).join('')}</div></div>`;
    }
    return head + copied + ruleNote + error + claimInputs(target)
        + (sh.copyId ? '<button class="link" id="copy-reselect">← Andere vraag kopiëren</button>' : '')
        + (wait ? `<div class="status-line">${wait}</div>` : '')
        + `<div class="sheet-foot"><button class="btn btn-main" id="on-claim" ${off || wait ? 'disabled' : ''}>Wij deden de taak</button></div>`;
}

/** Een actie vanuit het kaartvenster naar de server; een weigering komt als melding in het venster */
async function onlineAction(run) {
    const sh = ui.sheet;
    if (!sh || sh.busy) return;
    sh.busy = true; sh.error = null;
    renderOverlay();
    try {
        await run();
    } catch (error) {
        sh.error = error.message;
    }
    sh.busy = false;
    if (ui.sheet === sh) renderOverlay();
}

/** Vul de positie van deze gsm in, ook als de live locatie uit staat */
async function sheetGps() {
    const sh = ui.sheet;
    if (!sh || sh.gpsBusy) return;
    sh.gpsBusy = true; sh.error = null;
    renderOverlay();
    try {
        const here = await getCurrentLocation();
        if (ui.sheet === sh) { sh.position = fmtCoord(here); showSheetContext(); }
    } catch {
        sh.error = 'GPS lukt niet. Vul je positie zelf in.';
    }
    sh.gpsBusy = false;
    if (ui.sheet !== sh) return;
    renderOverlay();
    if (!sh.error) fitAboveSheet();
}

function claimFromSheet() {
    const sh = ui.sheet;
    const target = sheetTarget();
    const indexOf = (id) => Game.cm.deck.findIndex(c => c.id === id);
    const stop = (message) => { sh.error = message; renderOverlay(); };
    const payload = {};
    if (sh.copyId) payload.copy = indexOf(sh.copyId);
    if (Game.needsPosition(target)) {
        const pos = parseCoords(sh.position);
        if (!pos) return stop('Vul eerst je positie in, zoals “51.0543, 3.7234”.');
        if (Game.wijkFromPosition(target) && !getNeighborhoodAtLocation(pos.lat, pos.lng)) return stop('Die positie ligt in geen enkele wijk.');
        payload.position = pos;
    }
    if (target.answerType === 'SameOrAdjacentNeighborhood') {
        if (!sh.wijk) return stop('Kies eerst de wijk waar jullie de taak afrondden.');
        payload.wijk = sh.wijk;
    }
    if (target.answerType === 'eliminateNeighborhood') {
        if (sh.three.some(w => !w) || new Set(sh.three).size !== 3) return stop('Kies 3 verschillende wijken.');
        payload.three = [...sh.three];
    }
    onlineAction(() => Online.act('claim', { card: indexOf(sh.cardId), payload }));
}

/* ===== Rondleiding ===== */

const TOUR_ONLINE = [
    ['Verstop je fiets, vind die van hen', `
        <p>Twee teams verstoppen elk een fiets binnen ${formatMeters(GAME_RADIUS)} rond de WEC. Wie als eerste de fiets van het andere team vindt, wint.</p>
        <p>De app houdt het spel bij voor beide teams. Bewijs van een taak (foto, filmpje) stuur je via WhatsApp of Messenger.</p>
        <p>Gevonden? Tik <strong>Fiets gevonden</strong> bovenaan de Flop. Bevestigt het andere team, dan is het spel gedaan en zie je beide fietsen op de kaart.</p>`],
    ['Eén spel, dezelfde kaarten', `
        <p>Eén team maakt het spel en deelt de <strong>spelcode</strong>. Teamgenoten doen mee met de <strong>teamlink</strong>.</p>
        <p>Er liggen altijd 4 kaarten per fase open, voor beide teams samen: de <strong>flop</strong>.</p>
        <dl class="kv"><dt><i class="line-mark lm1"></i> Fase 1</dt><dd>Brede vragen, geven een richting</dd>
        <dt><i class="line-mark lm2"></i> Fase 2</dt><dd>Delen de kaart verder op</dd>
        <dt><i class="line-mark lm3"></i> Fase 3</dt><dd>Hints naar de exacte plek</dd></dl>`],
    ['Wie de taak eerst doet, stelt de vraag', `
        <p>Elke kaart heeft een taak en een vraag. Doe de taak, stuur het bewijs naar de tegenstander en tik <strong>Wij deden de taak</strong>.</p>
        <p>Zolang de tegenstander niet geantwoord heeft, kan je de vraag nog intrekken.</p>`],
    ['Het antwoord komt vanzelf', `
        <p>Keurt de tegenstander je bewijs goed, dan rekent de app het antwoord uit met hun fietslocatie. Het deel van het speelveld waar hun fiets niet kan staan, kleurt <strong>rood</strong>.</p>
        <p>Bovenaan de kaart staat hoeveel procent van het speelveld nog mogelijk is.</p>`],
    ['Zij eerst: jij kijkt het bewijs na', `
        <p>Vraagt de tegenstander iets, dan staat dat bovenaan de Flop, met het antwoord over je eigen fiets. Klopt hun bewijs, dan stuur je het antwoord. Anders weiger je.</p>
        <p>Niemand ziet de fiets van het andere team. Ook op je eigen scherm is je fiets standaard verborgen; tonen kan via het fietsknopje op de kaart.</p>`],
    ['Handig om te weten', `
        <ul class="tour-list">
            <li><strong>Coördinaten</strong>: kopieer je positie of kijk een plek na via het richtkruisje op de kaart.</li>
            <li><strong>Optionele regel</strong>: geen taken in uitgesloten zones. De kaart toont linksonder of je in een open zone staat.</li>
            <li><strong>Geen bereik?</strong> De kaart en je zones blijven werken. Vragen stellen en beantwoorden kan weer zodra je verbinding hebt.</li>
            <li>De volledige <strong>spelregels</strong> staan onder Meer.</li>
        </ul>`]
];

function tourSteps() {
    const online = Online.session || (ui.screen === 'wizard' && Online.available && !ui.wizard.local);
    return online ? TOUR_ONLINE : TOUR_LOCAL;
}

/* ===== Interactie ===== */

document.addEventListener('click', (event) => {
    const t = event.target.closest('button');
    if (!t) return;

    // Startscherm
    if (t.id === 'on-create') { createGame(); return; }
    if (t.id === 'on-join') {
        const invite = Online.parseInvite($('#on-code').value);
        if (!invite) { ui.wizard.error = 'Dat is geen spelcode. Een code ziet eruit als ABC123-Z.'; renderPanel(); $('#on-code').focus(); return; }
        joinGame(invite);
        return;
    }
    if (t.id === 'wiz-local' || t.id === 'wiz-online') { ui.wizard.local = t.id === 'wiz-local'; ui.wizard.error = null; renderPanel(); return; }
    if (t.id === 'on-leave') {
        Online.leave();
        ui.wizard = newWizard();
        ui.wizard.zoneLock = zoneRuleOn();
        setBikeMarker(null);
        render();
        return;
    }
    if (t.dataset.share) { shareLink(t.dataset.share, t); return; }

    // Fiets gevonden en eindstand
    if (t.dataset.open === 'found') { openFound(); return; }
    if (t.dataset.open === 'end') {
        Object.assign(ui, { sheet: { type: 'end' }, returnSheet: null, mapCtx: null, plan: null });
        clearCardContext();
        render();
        fitToBikes();
        return;
    }
    if (t.id === 'end-share') { shareText(endSummary(), t); return; }
    if (t.id === 'found-claim') { claimFound(); return; }
    if (t.id === 'found-undo' || t.id === 'found-confirm' || t.id === 'found-deny') {
        const action = { 'found-undo': 'unfound', 'found-confirm': 'confirm', 'found-deny': 'deny' }[t.id];
        onlineAction(() => Online.act(action));
        return;
    }
    if (t.id === 'end-map') { ui.sheet = null; ui.tab = 'map'; render(); fitToBikes(); return; }
    if (t.id === 'end-new') {
        // Zelfde bevestiging als onder Meer: een nieuw spel wist de eindstand op dit toestel
        Object.assign(ui, { sheet: null, tab: 'more', confirmReset: true });
        render();
        $('#panel').scrollTop = $('#panel').scrollHeight;
        return;
    }

    // Kaartvenster
    if (t.id === 'seek-gps') { sheetGps(); return; }
    if (t.id === 'on-claim') { claimFromSheet(); return; }
    if (t.dataset.choice !== undefined) { ui.sheet.choice = t.dataset.choice; ui.sheet.error = null; renderOverlay(); return; }
    if (t.id === 'on-withdraw' || t.id === 'on-approve' || t.id === 'on-reject') {
        const sh = ui.sheet;
        const body = { card: Game.cm.deck.findIndex(c => c.id === sh.cardId) };
        if (t.id === 'on-approve' && sh.choice) body.choice = sh.choice;
        onlineAction(() => Online.act(t.id.slice(3), body));
        return;
    }

    // Meer
    if (t.id === 'leave' || t.id === 'leave-no') { ui.confirmLeave = t.id === 'leave'; renderPanel(); return; }
    if (t.id === 'leave-yes') {
        Online.leave();
        ui.confirmLeave = false;
        showToast('Dit toestel speelt verder zonder server', false);
        showBikeOnMap();
        render();
        return;
    }
});

document.addEventListener('input', (event) => {
    if (event.target.id === 'on-code') ui.wizard.joinCode = event.target.value;
});

document.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target.id === 'on-code') $('#on-join').click();
});
