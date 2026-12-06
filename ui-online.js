// Schermen voor een spel met de spelserver: startscherm, delen, een vraag stellen en beantwoorden.
// Hoort bij ui.js (zelfde globale functies en dezelfde `ui`); de verbinding zelf zit in online.js.
//
// Verschil met spelen zonder internet: je kiest niet meer wie eerst was en tikt geen antwoorden over.
// Het team dat de taak deed, tikt "Wij deden de taak"; het andere team kijkt het bewijs na en stuurt
// zijn antwoord, dat de server zelf berekent uit hun fietslocatie.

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

/* ===== Opstart ===== */

function startOnline() {
    Online.onView = onServerView;
    Online.onStatus = () => {
        if (ui.screen !== 'game') return;
        renderHeader();
        if (!ui.sheet || isDesktop()) renderPanel();
    };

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

    if (ui.screen !== 'game') {
        Online.session.seenRejected = Math.max(0, ...view.rejected.map(r => r.v));
        Online.save();
        Object.assign(ui, { screen: 'game', tab: 'cards', sheet: null, returnSheet: null, mapCtx: null, plan: null });
        clearCardContext();
        showBikeOnMap();
        updateExclusionZones();
        showToast('Spel gestart', false);
        render();
        $('#panel').scrollTop = 0;
        fitToField();
        return;
    }

    // Wat is er nieuw sinds de vorige stand?
    const messages = [];
    const solvedBefore = new Set((previous || view).solved.map(s => s.i));
    for (const s of view.solved.filter(x => !solvedBefore.has(x.i))) {
        const card = deck[s.i];
        if (s.by === 'us') {
            const answer = s.answer.copy || s.answer;
            const target = s.answer.copy ? deck[s.answer.copy.card] : card;
            const text = answer.answer ? Game.answerText(target, answer) : 'voltooid';
            messages.push(`${card.answerType === 'copyQuestion' ? target.question : card.question} → ${text}`);
        } else {
            messages.push(`Beantwoord: ${card.question}`);
        }
    }
    const drawn = flopBefore ? Game.flop().filter(c => !flopBefore.has(c.id)) : [];
    if (drawn.length) messages.push(`nieuw: ${drawn.map(c => c.question).join(', ')}`);

    const claimedBefore = new Set((previous || view).claims.map(c => c.i));
    view.claims.filter(c => c.by === 'them' && !claimedBefore.has(c.i))
        .forEach(c => messages.push(`De tegenstander vraagt: ${deck[c.i].question}`));

    // Een weigering melden we één keer per toestel; een toestel dat net meedoet, krijgt geen oude meer te zien
    const seen = Online.session.seenRejected || 0;
    const rejected = view.rejected.filter(r => r.v > seen && deck[r.i]);
    if (rejected.length) {
        if (previous) rejected.forEach(r => messages.push(`Geweigerd: ${deck[r.i].question}`));
        Online.session.seenRejected = Math.max(...view.rejected.map(r => r.v));
        Online.save();
    }
    if (previous && !previous.opponent.hidden && view.opponent.hidden) messages.push('De tegenstander heeft zijn fiets verstopt');
    else if (previous && !previous.opponent.joined && view.opponent.joined) messages.push('De tegenstander doet mee');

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

    if (messages.length) showToast(messages.join(' · '), false);
    showBikeOnMap();
    // Niet het hele onderblad opnieuw tekenen terwijl iemand typt: dan klapt het toetsenbord dicht
    const active = document.activeElement;
    const typing = !!(active && active.closest && active.closest('.sheet') && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName));
    if (sheetChanged || !ui.sheet || (ui.sheet.type === 'card' && !typing)) {
        render();
    } else {
        renderHeader(); renderTabs(); renderPanel(); renderMapOverlay(); renderToastOnly();
    }
    if (toMap) fitToField();
    if (zonesChanged) scheduleZoneUpdate();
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

async function shareLink(kind, btn) {
    const code = Online.session.code;
    const text = kind === 'team'
        ? `Jet Lag Gent, spel ${code}. Link voor ons team (niet naar de tegenstander sturen):\n${Online.teamLink()}`
        : `Jet Lag Gent: doe mee als het andere team. Spelcode ${code}\n${Online.gameLink()}`;
    // Op een gsm het deelmenu (WhatsApp, Messenger); elders kopiëren
    if (navigator.share && window.matchMedia('(pointer: coarse)').matches) {
        try { await navigator.share({ text }); return; } catch (error) { if (error.name === 'AbortError') return; }
    }
    copyText(text, btn);
}

/* ===== Flop en Meer ===== */

/** Bovenaan de flop: wat het spel tegenhoudt, en de vragen waarop de tegenstander wacht */
function onlineFlopTop() {
    if (!Online.session) return '';
    const opp = Online.view ? Online.view.opponent : null;
    let status = '';
    if (Online.outdated) status = outdatedNote();
    else if (Online.gone) status = '<div class="status-line bad">Dit spel staat niet meer op de server</div>';
    else if (opp && !opp.joined) status = '<div class="status-line">De tegenstander doet nog niet mee</div><button class="btn" data-share="game">Deel de spelcode</button>';
    else if (opp && !opp.hidden) status = '<div class="status-line">De tegenstander verstopt zijn fiets nog</div>';
    const asked = theirClaims();
    return (status ? `<section class="block">${status}</section>` : '') + (asked.length
        ? `<section class="block"><h2 class="head">De tegenstander vraagt<span class="n">${asked.length}</span></h2>
            <div class="list">${asked.map(c => `<button class="row asked" data-card="${esc(c.id)}">
                <div class="txt"><div class="q">${esc(c.question)}</div><div class="meta">${esc(c.task)}</div></div>${ARROW}</button>`).join('')}</div></section>`
        : '');
}

/** Regel onder een kaart in de flop waarvoor een vraag loopt */
function claimMeta(cardId) {
    if (!Online.session || !Online.view) return '';
    const kind = onlineCardState(cardId).kind;
    if (kind === 'ours') return '<div class="state">Gevraagd · wacht op de tegenstander</div>';
    if (kind === 'theirs') return '<div class="state">De tegenstander vraagt dit</div>';
    return '';
}

function onlineMoreBlock() {
    const opp = Online.view ? Online.view.opponent : null;
    const server = Online.gone ? ['Spel niet meer op de server', 'no'] : Online.offline ? ['Geen verbinding', 'no'] : ['Verbonden', 'yes'];
    const them = !opp ? '' : !opp.joined ? 'Doet nog niet mee' : !opp.hidden ? 'Verstopt zijn fiets' : 'Speelt mee';
    return `<div class="pair"><button class="btn" data-share="team">Deel teamlink</button>${opp && !opp.joined ? '<button class="btn" data-share="game">Deel spelcode</button>' : ''}</div>
        <dl class="kv"><dt>Server</dt><dd class="${server[1]}">${server[0]}</dd>${them ? `<dt>Tegenstander</dt><dd>${them}</dd>` : ''}</dl>`;
}

/** Noodrem: de server werkt niet meer mee, dus dit toestel speelt verder zoals zonder internet */
function onlineLeaveBlock() {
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
        choice: null, theirThree: [], error: null, busy: false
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
            <input class="input mono" id="seek-pos" value="${esc(sh.position)}" placeholder="51.0543, 3.7234" inputmode="decimal">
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
            answer = `<div class="field"><span class="label">Jouw antwoord over je fiets</span>
                <div class="answer-big ${tone} ${say.length > 12 ? 'small' : ''}">${esc(say)}</div>
                ${info.kind === 'big' && info.why ? `<p class="why">${esc(info.why)}</p>` : ''}</div>`;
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
        return head + copied + error + '<div class="status-line">Wacht op de tegenstander</div>'
            + (rows.length ? `<dl class="kv">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>` : '')
            + `<button class="btn btn-quiet" id="on-withdraw" ${off}>Vraag intrekken</button>`;
    }

    // Kaart in de flop: wie de taak deed, stelt de vraag
    const opp = Online.view ? Online.view.opponent : null;
    const wait = Online.outdated ? 'Werk eerst de app bij'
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
        <p>De app houdt het spel bij voor beide teams. Bewijs van een taak (foto, filmpje) stuur je via WhatsApp of Messenger.</p>`],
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

    // Kaartvenster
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
