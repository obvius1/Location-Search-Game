// Schermen voor een spel met de spelserver: startscherm, delen, de stand van de server volgen.
// Hoort bij ui.js (zelfde globale functies en dezelfde `ui`); de verbinding zelf zit in online.js.
//
// Een kaart oplossen gaat zoals zonder server: je kiest wie eerst was, en vragen, antwoorden en bewijs
// gaan via de chat. Het enige verschil: de kaart verdwijnt bij beide teams uit de flop en bij beide
// komt dezelfde volgende kaart. Wat een team invult als antwoord blijft bij dat team.
//
// Er is geen einde in de app: dat een fiets gevonden is, zeggen de teams in de chat. De app toont de
// fiets van de tegenstander nooit.

/**
 * Kaarten die al uit de flop zijn met jullie als eerste (dat tikte de tegenstander), maar waarvan
 * hun antwoord hier nog ingevuld moet worden
 */
function pendingAnswers() {
    if (!Online.session || !Game.cm) return [];
    return Game.solved().filter(s => Game.needsAnswer(s));
}

/** De vraag waar een opgeloste kaart over gaat: bij de museumkaart is dat de gekopieerde vraag */
function askedCard(s) {
    return (s.answer.copy && Game.card(s.answer.copy.cardId)) || Game.card(s.cardId);
}

function onlineStatusSuffix() {
    if (!Online.session) return '';
    return Online.outdated ? ' · werk de app bij' : Online.gone ? ' · niet op de server' : Online.offline ? ' · geen verbinding' : Online.failed ? ' · herlaad de app' : '';
}

/** Speeltijd als u:mm */
function fmtClock(ms) {
    const minutes = Math.max(0, Math.floor(ms / 60000));
    return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
}

/** Hoe lang het spel loopt, in ms; null zolang niet beide fietsen verstopt zijn */
function playTime() {
    const view = Online.session ? Online.view : null;
    if (!view || !view.startedAt) return null;
    return Online.now() - view.startedAt;
}

/** Op welke speeltijd een kaart opgelost werd */
function solvedClock(solved) {
    const view = Online.session ? Online.view : null;
    return view && view.startedAt && solved.at ? fmtClock(solved.at - view.startedAt) : '';
}

/** Wat op jullie wacht: antwoorden die nog ingevuld moeten worden */
function waitingCount() {
    return pendingAnswers().length;
}

/** Zelfde cijfer in de titel van het tabblad en op het icoon van de geïnstalleerde app */
function updateBadge() {
    const count = ui.screen === 'game' ? waitingCount() : 0;
    document.title = (count ? `(${count}) ` : '') + 'Jet Lag: The Knock-Off';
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

function onServerView(view, previous, own = null) {
    // Andere kaarten dan de server: niets overnemen, want kaartnummers wijzen dan naar andere vragen
    Online.outdated = !!view.sig && view.sig !== Answers.deckSignature(new CardManager(view.code).deck);
    if (Online.outdated) { render(); return; }
    if (!view.bike) {
        // Nog bezig met verstoppen: enkel het deelscherm toont iets van de server
        if (ui.screen === 'wizard' && ui.wizard.step === 1) renderPanel();
        return;
    }
    const inGame = ui.screen === 'game';
    // De stand op dit toestel voor de nieuwe binnenkomt: daarmee vergelijken we wat er veranderde
    const flopBefore = inGame ? new Set(Game.flop().map(c => c.id)) : null;
    const solvedBefore = inGame ? new Map(Game.solved().map(s => [s.cardId, s])) : null;
    const zonesChanged = Game.applyView(view);

    if (!inGame) {
        Object.assign(ui, { screen: 'game', tab: 'cards', sheet: null, returnSheet: null, mapCtx: null, plan: null });
        clearCardContext();
        showBikeOnMap();
        updateExclusionZones();
        showToast(view.startedAt ? 'Spel gestart' : 'Fiets verstopt', false);
        render();
        $('#panel').scrollTop = 0;
        fitToField();
        return;
    }


    // Wat is er nieuw sinds de vorige stand? { text, action, sticky, buzz }
    // `own` = deze stand volgt op een tik hier (zie cardAction): die kaart krijgt de melding van die tik.
    const notes = [];
    const isOwn = (cardId) => !!own && own.cardId === cardId;
    if (own && own.reopened) notes.push({ text: `Kaart terug ${backWhere(own.cardId)}` });
    else if (own && own.text) notes.push({ text: own.text });
    for (const s of Game.solved()) {
        if (isOwn(s.cardId)) continue;
        const card = Game.card(s.cardId);
        const was = solvedBefore.get(s.cardId);
        const fresh = !was || was.by !== s.by;
        if (s.by === 'them') {
            if (fresh) notes.push({ text: `De tegenstander was eerst: ${card.question}` });
        } else if (Game.needsAnswer(s)) {
            // De tegenstander haalde de kaart uit de flop: hun antwoord uit de chat moet hier nog in.
            // Blijft staan tot je de kaart opent.
            if (fresh) notes.push({ text: `Vul het antwoord in: ${askedCard(s).question}`, action: { card: card.id }, sticky: true, buzz: true });
        } else if (fresh || JSON.stringify(was.answer) !== JSON.stringify(s.answer)) {
            // Een teamgenoot vulde het antwoord in (of verbeterde het)
            const answer = s.answer.copy || s.answer;
            notes.push({ text: answer.answer ? `${askedCard(s).question} → ${Game.answerText(askedCard(s), answer)}` : `Wij waren eerst: ${card.question}`, buzz: fresh });
        }
    }
    for (const cardId of solvedBefore.keys()) {
        const card = Game.card(cardId);
        if (card && !Game.solvedOf(cardId) && !isOwn(cardId)) notes.push({ text: `Terug ${backWhere(cardId)}: ${card.question}` });
    }
    const drawn = Game.flop().filter(c => !flopBefore.has(c.id) && !solvedBefore.has(c.id));
    if (drawn.length) notes.push({ text: `nieuw: ${drawn.map(c => c.question).join(', ')}` });

    if (previous && !previous.opponent.hidden && view.opponent.hidden) notes.push({ text: 'De tegenstander heeft zijn fiets verstopt · de klok loopt', buzz: true });
    else if (previous && !previous.opponent.joined && view.opponent.joined) notes.push({ text: 'De tegenstander doet mee' });

    // Het open kaartvenster volgt de stand. Na een tik hier gaat het dicht (bij een nieuw stuk rood meteen
    // naar de kaart); loste het andere team de kaart op of zette het ze terug, dan toont het venster dat.
    let sheetChanged = false, toMap = false;
    const sh = ui.sheet && ui.sheet.type === 'card' ? ui.sheet : null;
    if (sh && isOwn(sh.cardId)) {
        toMap = !!own.toMap;
        ui.sheet = null;
        ui.returnSheet = null;
        if (toMap) { ui.tab = 'map'; ui.mapCtx = null; }
        if (ui.mapCtx) showCardContext(Game.card(ui.mapCtx.cardId), ui.mapCtx.extra);
        else clearCardContext();
        sheetChanged = true;
    } else if (sh && syncSheetMode()) {
        clearHideInputs();
        showSheetContext();
        sheetChanged = true;
    }

    if (notes.length) {
        const lead = notes.find(n => n.action);
        showToast(notes.map(n => n.text).join(' · '), false, { sticky: notes.some(n => n.sticky), action: lead ? lead.action : null });
        if (notes.some(n => n.buzz)) vibrate(200);
    } else if (!toastActionValid()) {
        hideToast();   // het antwoord waar de melding om vroeg, is intussen ingevuld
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
}

/** Gaat de melding met een actie nog ergens over? */
function toastActionValid() {
    const action = ui.toastAction;
    if (!action) return true;
    if (action.card) return !!Game.card(action.card) && Game.needsAnswer(Game.solvedOf(action.card));
    return true;
}

/** Tik op een melding: open waar ze over gaat */
function runToastAction(action) {
    if (action.card && Game.card(action.card)) {
        ui.tab = 'cards';
        openCard(action.card);
        render();
        fitAboveSheet();
    }
}

/* ===== Startscherm: spel maken of meedoen ===== */

function onlineStartScreen(steps) {
    const w = ui.wizard;
    const off = w.busy ? 'disabled' : '';
    return `<div class="pad">${steps}
        <h2 class="step-title">Samen spelen</h2>
        ${w.error ? `<div class="note bad">${esc(w.error)}</div>` : ''}
        <section class="block"><button class="btn ${w.joinCode ? '' : 'btn-main'}" id="on-create" ${off}>${w.busy === 'create' ? 'Bezig…' : 'Maak een spel'}</button>
            ${ruleToggle(false, w.zoneLock, true)}</section>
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
                <div class="inline"><input class="input code-in" style="font-size:24px;text-align:left" value="${esc(session.code)}" readonly aria-label="Spelcode"><button class="btn" data-share="game">Deel</button></div>
                <div class="status-line">Doet nog niet mee</div></section>`}
        <button class="btn btn-main" id="wiz-next">Verstop je fiets</button>
        <section class="block"><h2 class="head">Jouw team</h2>
            <button class="btn btn-quiet" data-share="team">Deel de teamlink</button>
            <p class="why">Niet naar de tegenstander: met deze link zie je jullie fiets.</p></section>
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
        // De fiets is bewaard, maar dit toestel heeft een oudere versie: na het herladen sta je in het spel
        if (Online.outdated) w.error = 'Je fiets is bewaard. De server heeft andere kaarten dan deze app: herlaad de app.';
    } catch (error) {
        w.error = error.message;
    }
    w.busy = false;
    if (ui.screen === 'wizard') renderPanel();
}

function shareLink(kind, btn) {
    const code = Online.session.code;
    return shareText(kind === 'team'
        ? `Jet Lag: The Knock-Off, spel ${code}. Link voor ons team (niet naar de tegenstander sturen):\n${Online.teamLink()}`
        : `Jet Lag: The Knock-Off: doe mee als het andere team. Spelcode ${code}\n${Online.gameLink()}`, btn);
}

/** Op een gsm het deelmenu (WhatsApp, Messenger); elders kopiëren */
async function shareText(text, btn) {
    if (navigator.share && window.matchMedia('(pointer: coarse)').matches) {
        try { await navigator.share({ text }); return; } catch (error) { if (error.name === 'AbortError') return; }
    }
    copyText(text, btn);
}

/* ===== Flop en Meer ===== */

/** Bovenaan de flop: wat het spel tegenhoudt, de stand, en de antwoorden die nog ingevuld moeten worden */
function onlineFlopTop() {
    if (!Online.session) return '';
    const view = Online.view;
    const opp = view ? view.opponent : null;
    let status = '';
    if (Online.outdated) status = outdatedNote();
    else if (Online.gone) status = '<div class="status-line bad">Dit spel staat niet meer op de server</div>';
    else if (opp && !opp.joined) status = '<div class="status-line">De tegenstander doet nog niet mee</div><button class="btn" data-share="game">Deel de spelcode</button>';
    else if (opp && !opp.hidden) status = '<div class="status-line">De tegenstander verstopt zijn fiets nog</div>';
    const pending = pendingAnswers();
    return (status ? `<section class="block">${status}</section>` : '') + scoreBlock() + (pending.length
        ? `<section class="block"><h2 class="head">Antwoord invullen<span class="n">${pending.length}</span></h2>
            <div class="list">${pending.map(s => `<button class="row asked" data-card="${esc(s.cardId)}">
                <div class="txt"><div class="q">${esc(askedCard(s).question)}</div><div class="meta">Jullie waren eerst · al uit de flop</div></div>${ARROW}</button>`).join('')}</div></section>`
        : '');
}

/** Zodra beide fietsen verstopt zijn: speeltijd, zoekgebied en kaarten per team */
function scoreBlock() {
    const view = Online.view;
    if (!view || !view.startedAt) return '';
    const count = (by) => view.solved.filter(s => s.by === by).length;
    return `<section class="block"><div class="score">
            <div><strong id="clock">${fmtClock(playTime())}</strong><span>speeltijd</span></div>
            <div><strong id="pct-left">${fmtPct(percentOpen(mergedExclusion, false))}</strong><span>nog mogelijk</span></div>
            <div><strong>${count('us')} – ${count('them')}</strong><span>kaarten wij – zij</span></div>
        </div></section>`;
}

function onlineMoreBlock() {
    const opp = Online.view ? Online.view.opponent : null;
    const server = Online.gone ? ['Spel niet meer op de server', 'no'] : Online.offline ? ['Geen verbinding', 'no'] : ['Verbonden', 'yes'];
    const them = !opp ? '' : !opp.joined ? 'Doet nog niet mee' : (!opp.hidden ? 'Verstopt zijn fiets' : 'Speelt mee') + presenceText();
    return `<div class="pair"><button class="btn" data-share="team">Deel teamlink</button>${opp && !opp.joined ? '<button class="btn" data-share="game">Deel spelcode</button>' : ''}</div>
        <dl class="kv"><dt>Server</dt><dd class="${server[1]}">${server[0]}</dd>${them ? `<dt>Tegenstander</dt><dd>${them}</dd>` : ''}</dl>`;
}

/** Noodrem: de server werkt niet meer mee, dus dit toestel speelt verder zoals zonder internet */
function onlineLeaveBlock() {
    return ui.confirmLeave
        ? `<p><strong>Dit toestel volgt de server daarna niet meer: de flop loopt niet meer gelijk met de andere toestellen.</strong></p>
           <div class="pair"><button class="btn" id="leave-yes">Losmaken</button><button class="btn" id="leave-no">Annuleer</button></div>`
        : '<button class="link" id="leave">Verder zonder server</button>';
}

/* ===== Kaart oplossen: de flop van beide teams blijft gelijk ===== */

/** Waarom er nu geen kaart opgelost kan worden; '' als het kan (of als er geen server meespeelt) */
function onlineWait() {
    if (!Online.session) return '';
    const opp = Online.view ? Online.view.opponent : null;
    return Online.outdated ? 'Werk eerst de app bij'
        : Online.gone ? 'Dit spel staat niet meer op de server'
        : opp && !opp.joined ? 'De tegenstander doet nog niet mee'
        : opp && !opp.hidden ? 'De tegenstander verstopt zijn fiets nog' : '';
}

/** De server telt kaarten in het deck; de app werkt met kaart-ID's */
function deckIndexOf(cardId) {
    return Game.cm.deck.findIndex(c => c.id === cardId);
}

/**
 * Een kaart is opgelost: de server haalt ze bij beide teams uit de flop.
 * @param by - 'us': wij waren eerst; het antwoord dat we in de chat kregen gaat mee, enkel voor ons team.
 *             'them': de tegenstander was eerst; enkel bij de museumkaart gaat mee welke vraag ze kopieerden.
 * @param text - melding na het oplossen; toMap - daarna naar de Kaart-tab (er kwam rood bij)
 */
function solveOnline(card, by, answer, text, toMap) {
    const body = { card: deckIndexOf(card.id), by };
    const copy = answer.copy;
    if (by === 'them') {
        if (copy) body.copy = deckIndexOf(copy.cardId);
    } else if (copy) {
        const { cardId, ...rest } = copy;
        body.answer = { copy: { card: deckIndexOf(cardId), ...rest } };
    } else {
        body.answer = answer;
    }
    cardAction('solve', body, { cardId: card.id, text, toMap });
}

/** Verkeerd gekozen: de kaart gaat bij beide teams terug in de flop */
function reopenOnline(cardId) {
    const s = Game.solvedOf(cardId);
    cardAction('reopen', { card: deckIndexOf(cardId), at: s ? s.at : undefined }, { cardId, reopened: true, toMap: false });
}

/** Na meerdere keren terugzetten kan een kaart ook terug in het deck belanden: de flop is altijd de eerste 4 open kaarten per fase */
function backWhere(cardId) {
    return Game.flop().some(c => c.id === cardId) ? 'in de flop' : 'in het deck';
}

/**
 * Een tik in het kaartvenster naar de server. Lukt het, dan sluit onServerView het venster en toont de
 * melding (`own`); een weigering komt als melding in het venster.
 */
async function cardAction(action, body, own) {
    const sh = ui.sheet;
    if (!sh || sh.busy) return;
    sh.busy = true; sh.error = null;
    const sheet = $('.sheet');
    if (sheet) sheet.classList.add('busy');
    try {
        await Online.act(action, body, own);
    } catch (error) {
        sh.error = error.message;
    }
    sh.busy = false;
    if (ui.sheet === sh) renderOverlay();
}

/* ===== Rondleiding ===== */

const TOUR_ONLINE = [
    ['Verstop je fiets, vind die van hen', `
        <p>Twee teams verstoppen elk een fiets binnen ${formatMeters(GAME_RADIUS)} rond de WEC. Wie als eerste de fiets van het andere team vindt, wint.</p>
        <p>De app houdt de flop gelijk voor beide teams. Vragen, antwoorden, foto's en coördinaten stuur je via WhatsApp of Messenger.</p>
        <p>Gevonden? Zeg het in de chat.</p>`],
    ['Eén spel, dezelfde kaarten', `
        <p>Eén team maakt het spel en deelt de <strong>spelcode</strong>. Teamgenoten doen mee met de <strong>teamlink</strong>.</p>
        <p>Er liggen altijd 4 kaarten per fase open, voor beide teams samen: de <strong>flop</strong>.</p>
        <dl class="kv"><dt><i class="line-mark lm1"></i> Fase 1</dt><dd>Brede vragen, geven een richting</dd>
        <dt><i class="line-mark lm2"></i> Fase 2</dt><dd>Delen de kaart verder op</dd>
        <dt><i class="line-mark lm3"></i> Fase 3</dt><dd>Hints naar de exacte plek</dd></dl>`],
    ['Wie de taak eerst doet, stelt de vraag', `
        <p>Elke kaart heeft een taak en een vraag. Het team dat de taak eerst doet (en het bewijs doorstuurt), mag de vraag stellen.</p>
        <p>Open de kaart en kies wie eerst was. Daarna verdwijnt ze bij <strong>beide teams</strong> uit de flop en komt bij beide dezelfde volgende kaart.</p>`],
    ['Wij eerst: vul hun antwoord in', `
        <p>Stuur de vraag naar de tegenstander en tik hun antwoord aan. De app kleurt het deel van het speelveld <strong>rood</strong> waar hun fiets niet kan staan.</p>
        <p>Haalde de tegenstander de kaart al uit de flop, dan staat ze bovenaan de Flop tot je hun antwoord invult.</p>`],
    ['Zij eerst: de app geeft jouw antwoord', `
        <p>Was de tegenstander eerst, dan toont de app meteen wat jij moet antwoorden over je eigen fiets. Bij een afstandsvraag plak je hun coördinaten; bij foto's zie je welke foto je moet sturen.</p>
        <p>Niemand ziet de fiets van het andere team. Ook op je eigen scherm is je fiets standaard verborgen; tonen kan via het fietsknopje op de kaart.</p>`],
    ['Handig om te weten', `
        <ul class="tour-list">
            <li><strong>Verkeerd gekozen?</strong> Open de opgeloste kaart om het antwoord aan te passen of ze terug in de flop te zetten.</li>
            <li><strong>Coördinaten</strong>: kopieer je positie of kijk die van de tegenstander na via het richtkruisje op de kaart.</li>
            <li><strong>Optionele regel</strong>: geen taken in uitgesloten zones. De kaart toont linksonder of je in een open zone staat.</li>
            <li><strong>Geen bereik?</strong> De kaart en je zones blijven werken. Een kaart oplossen kan weer zodra je verbinding hebt.</li>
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
