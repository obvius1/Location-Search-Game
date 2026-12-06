// Spelserver voor Jet Lag Gent (Cloudflare Worker).
//
// Wat de server doet: de flop van beide teams gelijk houden. Zegt een team dat een kaart opgelost
// is, dan is ze dat bij beide teams en komt bij beide dezelfde volgende kaart. Vragen, antwoorden
// en bewijs gaan zoals altijd via de chat tussen de teams; de server rekent geen antwoorden uit.
//
// Eén Durable Object per spel (GameRoom): alles van dat spel wordt één voor één verwerkt, dus twee
// teams die tegelijk dezelfde kaart oplossen geeft altijd één duidelijke uitkomst.
//
// Wat een team NOOIT te zien krijgt: de fiets, de checklist, de sleutel en de ingevulde antwoorden
// (met posities en wijken) van het andere team. Die bewaart de server enkel zodat teamgenoten
// dezelfde stand hebben. Alles wat naar een toestel gaat, wordt in view() opgebouwd: wat daar niet
// in staat, verlaat de server niet.
// Enige uitzondering: is het spel gedaan (een team vond de fiets en het andere team bevestigde dat),
// dan krijgen beide teams elkaars fiets te zien.

import { DurableObject } from 'cloudflare:workers';
import { Answers, CardManager, calculateDistance, getNeighborhoodAtLocation, isWithinGameZone } from './engine.generated.js';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // zonder 0/O en 1/I: makkelijk over te typen
const CODE_PATTERN = /^[A-Z0-9]{6}(-Z)?$/;
const KEY_LENGTH = 20;                                  // 100 bits: niet te raden
const GAME_TTL_MS = 14 * 24 * 60 * 60 * 1000;           // daarna wist het spel zichzelf (met de fietslocaties)
const MAX_BODY = 8 * 1024;

function randomText(length) {
    const bytes = crypto.getRandomValues(new Uint8Array(length));
    return [...bytes].map(b => ALPHABET[b % ALPHABET.length]).join('');
}

const json = (status, body) => new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
});

export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
        try {
            return await api(request, env, url);
        } catch (error) {
            console.error(error);
            return json(500, { error: 'Er ging iets mis op de server.' });
        }
    }
};

async function api(request, env, url) {
    const parts = url.pathname.split('/').filter(Boolean);   // ['api', 'games', code, action]
    if (parts[1] === 'ping') return json(200, { ok: true });
    if (parts[1] !== 'games') return json(404, { error: 'Onbekend adres.' });

    let body = {};
    if (request.method === 'POST') {
        const text = await request.text();
        if (text.length > MAX_BODY) return json(413, { error: 'Te veel gegevens.' });
        try { body = text ? JSON.parse(text) : {}; } catch { return json(400, { error: 'Ongeldige gegevens.' }); }
        if (!body || typeof body !== 'object' || Array.isArray(body)) return json(400, { error: 'Ongeldige gegevens.' });
    } else if (request.method !== 'GET') {
        return json(405, { error: 'Niet toegestaan.' });
    }

    const key = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '') || null;
    const room = (code) => env.GAMES.get(env.GAMES.idFromName(code));

    // Nieuw spel: de server kiest de code
    if (parts.length === 2 && request.method === 'POST') {
        for (let attempt = 0; attempt < 5; attempt++) {
            const code = randomText(6) + (body.zoneLock === false ? '' : '-Z');
            const result = await room(code).handle('create', { code });
            if (result.status !== 409) return json(result.status, result.body);
        }
        return json(503, { error: 'Geen vrije spelcode gevonden. Probeer opnieuw.' });
    }

    const code = String(parts[2] || '').toUpperCase();
    const action = parts[3];
    const actions = {
        state: 'GET', join: 'POST', leave: 'POST', bike: 'POST', solve: 'POST', reopen: 'POST',
        found: 'POST', unfound: 'POST', confirm: 'POST', deny: 'POST', progress: 'POST'
    };
    if (!CODE_PATTERN.test(code)) return json(404, { error: 'Dit spel bestaat niet.' });
    if (actions[action] !== request.method) return json(404, { error: 'Onbekend adres.' });

    const result = await room(code).handle(action, { key, body, v: Number(url.searchParams.get('v')) || 0 });
    return json(result.status, result.body);
}

const ok = (body) => ({ status: 200, body });
const fail = (status, error) => ({ status, body: { error } });

const newTeam = () => ({
    key: randomText(KEY_LENGTH), bike: null, checklist: null, pct: null,
    answers: {}     // kaartnummer -> het antwoord dat dit team invulde (enkel voor dit team)
});

const short = (value) => String(value).slice(0, 80);

/** Een antwoord zoals de app het bewaart ({ answer, position, wijk, three }), ontdaan van al de rest */
function cleanAnswer(input) {
    const a = input && typeof input === 'object' ? input : {};
    const out = {};
    if (typeof a.answer === 'string' && a.answer) out.answer = short(a.answer);
    if (a.position && Number.isFinite(a.position.lat) && Number.isFinite(a.position.lng)) out.position = { lat: a.position.lat, lng: a.position.lng };
    if (typeof a.wijk === 'string' && a.wijk) out.wijk = short(a.wijk);
    if (Array.isArray(a.three) && a.three.length === 3 && a.three.every(w => typeof w === 'string')) out.three = a.three.map(short);
    return out;
}

export class GameRoom extends DurableObject {
    failedKeys = [];   // tijdstippen van foute sleutels, tegen gokken
    seen = [0, 0];     // wanneer elk team laatst de stand ophaalde (enkel in het geheugen: "heeft de app open")

    async handle(action, { code, key, body = {}, v = 0 }) {
        let game = await this.ctx.storage.get('game');

        if (action === 'create') {
            if (game) return fail(409, 'Deze code bestaat al.');
            game = {
                code, zoneLock: code.endsWith('-Z'), createdAt: Date.now(), v: 1,
                teams: [newTeam(), null],
                solved: {},     // kaartnummer in het deck -> { by, at, copy }: gedeeld door beide teams
                order: [],      // opgeloste kaarten in volgorde: daaruit volgt de flop
                played: false,  // er werd ooit een kaart opgelost: de fietsen liggen vast
                startedAt: null,        // beide fietsen verstopt: de klok loopt
                found: [null, null],    // per team: "wij vonden jullie fiets" ({ at, position }), wacht op bevestiging
                denied: [],             // ontkende vondsten: { by, v }
                ended: null             // { winner, at }
            };
            await this.ctx.storage.put('game', game);
            await this.ctx.storage.setAlarm(Date.now() + GAME_TTL_MS);
            return ok({ code, key: game.teams[0].key, team: 0 });
        }
        if (!game) return fail(404, 'Dit spel bestaat niet.');

        const now = Date.now();
        const team = key ? game.teams.findIndex(t => t && t.key === key) : -1;
        if (key && team < 0) {
            // Gokken naar een sleutel afremmen. Een juiste sleutel blijft altijd werken: wie enkel de
            // spelcode kent, mag het spel niet kunnen blokkeren voor de teams zelf.
            this.failedKeys = this.failedKeys.filter(t => now - t < 10 * 60 * 1000);
            if (this.failedKeys.length > 30) return fail(429, 'Te veel pogingen. Probeer later opnieuw.');
            this.failedKeys.push(now);
            return fail(403, 'Geen toegang tot dit spel.');
        }

        if (action === 'join') {
            // Met een teamsleutel: teamgenoot. Zonder: het tweede team, en dat kan maar één keer.
            if (team >= 0) return ok({ code: game.code, key, team });
            // Het ticket kiest het toestel zelf. Kwam het antwoord op "meedoen" nooit aan (slecht bereik),
            // dan krijgt datzelfde toestel met datzelfde ticket zijn sleutel opnieuw. Niemand anders kent het.
            const ticket = typeof body.ticket === 'string' && /^[A-Z0-9]{20}$/.test(body.ticket) ? body.ticket : null;
            if (game.teams[1]) {
                if (ticket && game.teams[1].ticket === ticket) return ok({ code: game.code, key: game.teams[1].key, team: 1 });
                return fail(409, 'Dit spel heeft al twee teams. Vraag je teamgenoot de teamlink.');
            }
            if (game.ended) return fail(409, 'Het spel is gedaan.');
            game.teams[1] = { ...newTeam(), ticket };
            await this.save(game);
            return ok({ code: game.code, key: game.teams[1].key, team: 1 });
        }
        if (team < 0) return fail(403, 'Geen toegang tot dit spel.');

        const deck = new CardManager(game.code).deck;
        const other = 1 - team;
        const index = body.card;
        const entry = Number.isInteger(index) ? game.solved[index] : undefined;
        this.seen[team] = now;

        // Na het einde verandert er niets meer aan het spel zelf
        if (game.ended && !['state', 'progress'].includes(action)) return fail(409, 'Het spel is gedaan.');

        switch (action) {
            case 'state':
                // Niets veranderd: enkel het versienummer, en of de tegenstander de app open heeft
                return ok(v === game.v ? { v, seen: this.seenAgo(other, now) } : this.view(game, team));

            case 'progress': {
                // Hoeveel van het speelveld dit team nog over heeft. Enkel voor de eindstand: tijdens
                // het spel krijgt de tegenstander dit niet te zien.
                const pct = body.pct;
                if (!Number.isFinite(pct) || pct < 0 || pct > 100) return fail(400, 'Ongeldige gegevens.');
                game.teams[team].pct = Math.round(pct * 10) / 10;
                if (game.ended) await this.save(game);                 // de eindstand van de tegenstander werkt bij
                else await this.ctx.storage.put('game', game);
                return ok({ v: game.v });
            }

            case 'leave': {
                // Per vergissing meegedaan als het tweede team (bv. een teamgenoot van het eerste team die
                // de spelcode opende): zolang er geen fiets verstopt is, komt de plaats weer vrij
                if (team !== 1 || game.teams[1].bike) return fail(409, 'Dit team speelt al mee.');
                game.teams[1] = null;
                this.seen[1] = 0;
                await this.save(game);
                return ok({ left: true });
            }

            case 'bike': {
                if (game.played || game.order.length) return fail(409, 'Het spel is al bezig: de fiets kan niet meer verplaatst worden.');
                const loc = body.location || {};
                if (!Number.isFinite(loc.lat) || !Number.isFinite(loc.lng) || !isWithinGameZone(loc.lat, loc.lng).valid) return fail(400, 'De fiets moet binnen het speelveld staan.');
                const notes = (body.checklist && body.checklist.notes) || {};
                const yesNo = (value) => (value === 'Ja' || value === 'Nee' ? value : null);
                game.teams[team].bike = { lat: loc.lat, lng: loc.lng };
                game.teams[team].checklist = {
                    photos: {},
                    notes: { straat: String(notes.straat || '').slice(0, 120), eenrichting: yesNo(notes.eenrichting), boom: yesNo(notes.boom) }
                };
                if (!game.startedAt && game.teams.every(t => t && t.bike)) game.startedAt = now;
                await this.save(game);
                return ok(this.view(game, team));
            }

            case 'solve': {
                // Een kaart is opgelost: ze verlaat de flop bij beide teams. `by` zegt wie de taak eerst deed.
                // Het team dat eerst was, stuurt ook het antwoord mee dat het in de chat kreeg; dat kan ook
                // later, of nog eens om het te verbeteren. Dat antwoord gaat nooit naar het andere team.
                if (!game.startedAt) return fail(409, game.teams[team].bike ? 'De tegenstander heeft zijn fiets nog niet verstopt.' : 'Verstop eerst je eigen fiets.');
                if (!Number.isInteger(index) || !deck[index]) return fail(400, 'Onbekende kaart.');
                if (body.by !== 'us' && body.by !== 'them') return fail(400, 'Ongeldige gegevens.');
                const asker = body.by === 'us' ? team : other;
                if (entry && entry.by !== asker) return fail(409, body.by === 'us' ? 'De tegenstander was hier eerst volgens de app. Zet de kaart terug in de flop als dat niet klopt.' : 'Deze kaart staat al op jullie naam. Zet ze terug in de flop als dat niet klopt.');
                if (!entry && !this.flop(game, deck).includes(index)) return fail(409, 'Deze kaart ligt niet in de flop.');
                const filled = this.fill(game, deck, team, index, asker, body);
                if (filled.error) return fail(400, filled.error);
                if (!entry) {
                    game.solved[index] = { by: asker, at: now, ...filled.shared };
                    game.order.push(index);
                    game.played = true;
                } else if (team === asker || entry.copy === undefined) {
                    // De kaart lag er al uit: enkel aanvullen. Welke vraag gekopieerd werd, weet de vrager het best.
                    Object.assign(entry, filled.shared);
                }
                await this.save(game);
                return ok(this.view(game, team));
            }

            case 'reopen': {
                // Verkeerd gekozen: de kaart gaat bij beide teams terug in de flop
                if (!entry) return fail(409, 'Deze kaart ligt al in de flop.');
                // `at` = het oplossen dat dit toestel zag. Werd de kaart intussen teruggezet en opnieuw
                // opgelost (bv. deze tik kwam een tweede keer aan), dan blijft dat nieuwe oplossen staan.
                if (Number.isFinite(body.at) && body.at !== entry.at) return fail(409, 'Deze kaart werd intussen opnieuw opgelost.');
                if (Object.values(game.solved).some(s => s.copy === index)) return fail(409, 'Deze vraag werd gekopieerd. Zet eerst die kaart terug in de flop.');
                delete game.solved[index];
                game.order = game.order.filter(i => i !== index);
                game.teams.forEach(t => { if (t) delete t.answers[index]; });
                await this.save(game);
                return ok(this.view(game, team));
            }

            case 'found': {
                if (!game.startedAt) return fail(409, 'Het spel is nog niet gestart.');
                // Nog eens tikken (het antwoord van de server ging verloren onderweg): gewoon de stand terug
                if (game.found[team]) return ok(this.view(game, team));
                const pos = body.position;
                const position = pos && Number.isFinite(pos.lat) && Number.isFinite(pos.lng) && Math.abs(pos.lat) <= 90 && Math.abs(pos.lng) <= 180
                    ? { lat: pos.lat, lng: pos.lng } : null;
                game.found[team] = { at: now, position };
                await this.save(game);
                return ok(this.view(game, team));
            }

            case 'unfound': {
                if (!game.found[team]) return fail(409, 'Deze melding loopt niet meer.');
                game.found[team] = null;
                await this.save(game);
                return ok(this.view(game, team));
            }

            case 'deny': {
                if (!game.found[other]) return fail(409, 'Deze melding loopt niet meer.');
                game.found[other] = null;
                game.denied = [...game.denied.slice(-9), { by: other, v: game.v + 1 }];
                await this.save(game);
                return ok(this.view(game, team));
            }

            case 'confirm': {
                // Het team van de fiets bevestigt: het andere team wint en het spel is gedaan
                if (!game.found[other]) return fail(409, 'Deze melding loopt niet meer.');
                game.ended = { winner: other, at: now };
                game.found = [null, null];
                await this.save(game);
                return ok(this.view(game, team));
            }
        }
        return fail(404, 'Onbekend adres.');
    }

    /**
     * Wat een team meestuurt bij een opgeloste kaart: welke vraag gekopieerd werd (gedeeld, beide teams
     * moeten dat weten) en, als het zelf de vraag stelde, het antwoord dat het kreeg (enkel voor dat team).
     * @returns { shared } of { error }
     */
    fill(game, deck, team, index, asker, body) {
        const card = deck[index];
        const shared = {};
        const mine = team === asker;
        let target = card;
        let answer = mine ? body.answer : null;
        if (card.answerType === 'copyQuestion') {
            const inner = mine && answer && typeof answer === 'object' && answer.copy && typeof answer.copy === 'object' ? answer.copy : null;
            const known = game.solved[index] ? game.solved[index].copy : undefined;
            // Welke vraag gekopieerd werd: de vrager weet het best; anders wat al bekend was
            const given = (mine ? [inner && inner.card, body.copy, known] : [known, body.copy]).find(c => c !== undefined && c !== null);
            if (given !== undefined) {
                // Kopiëren kan enkel een vraag die het andere team stelde, en elke vraag maar één keer
                const source = Number.isInteger(given) ? game.solved[given] : undefined;
                const used = Object.entries(game.solved).some(([i, s]) => Number(i) !== index && s.copy === given);
                if (!source || source.by === asker || deck[given].answerType === 'copyQuestion' || used) return { error: 'Die vraag kan niet gekopieerd worden.' };
                shared.copy = given;
                target = deck[given];
            } else if (inner) {
                // Een antwoord zonder te weten op welke vraag: daar kan de app geen zone mee tekenen
                return { error: 'Kies eerst welke vraag gekopieerd werd.' };
            }
            answer = inner;
        }
        if (mine && answer) {
            const clean = cleanAnswer(answer);
            // De app tekent zones uit dit antwoord: het moet dus een antwoord zijn dat bij de vraag past,
            // met de positie of wijken waar de vraag over gaat
            if (clean.answer && Answers.asksQuestion(target)) {
                const invalid = Answers.validatePayload(target, clean);
                if (invalid) return { error: invalid };
                const options = target.answerType === 'eliminateNeighborhood' ? clean.three : Answers.options(target);
                if (options && !options.includes(clean.answer)) return { error: 'Dat antwoord past niet bij deze vraag.' };
                if (Answers.wijkFromPosition(target)) clean.wijk = getNeighborhoodAtLocation(clean.position.lat, clean.position.lng).name;
            }
            game.teams[team].answers[index] = clean;
        }
        return { shared };
    }

    async save(game) {
        game.v += 1;
        await this.ctx.storage.put('game', game);
    }

    /** Hoeveel seconden geleden een team de stand ophaalde; null als dat lang geleden of onbekend is */
    seenAgo(team, now) {
        const age = now - this.seen[team];
        return this.seen[team] && age < 10 * 60 * 1000 ? Math.round(age / 1000) : null;
    }

    /**
     * Kaartnummers die nu in de flop liggen: het deck opnieuw afspelen met de opgeloste kaarten.
     * Zelfde regels als Game.applyView in de app, zodat app en server altijd dezelfde flop hebben.
     */
    flop(game, deck) {
        const manager = new CardManager(game.code);
        for (const index of game.order) {
            const slot = manager.flop.findIndex(c => c.id === deck[index].id);
            if (slot !== -1) manager.discardCard(slot);
            else manager.discarded.push(deck[index]);   // kwam in de flop door een kaart die later teruggezet werd
        }
        return manager.flop.map(c => deck.findIndex(d => d.id === c.id));
    }

    /**
     * Alles wat één team mag zien. Van het andere team zit hier enkel in: of het meedoet, of zijn
     * fiets verstopt is, of het de app open heeft, en welke kaarten opgelost zijn (door wie, en welke
     * vraag er gekopieerd werd). De antwoorden zijn enkel die van het team zelf.
     * Pas als het spel gedaan is, komt daar hun fiets bij en hoeveel van het speelveld ze nog over hadden.
     */
    view(game, team) {
        const other = 1 - team;
        const me = game.teams[team];
        const them = game.teams[other];
        const deck = new CardManager(game.code).deck;

        const solved = game.order.map(i => {
            const card = game.solved[i];
            const item = { i, by: card.by === team ? 'us' : 'them', at: card.at };
            if (card.copy !== undefined) item.copy = card.copy;
            if (card.by === team && me.answers[i]) item.answer = me.answers[i];
            return item;
        });

        // "Fiets gevonden": van de tegenstander enkel hoe ver hun gsm van jullie eigen fiets staat
        const now = Date.now();
        const theirs = game.found[other];
        const found = {
            us: game.found[team] ? { at: game.found[team].at } : null,
            them: theirs ? {
                at: theirs.at,
                distance: theirs.position && me.bike ? Math.round(calculateDistance(theirs.position.lat, theirs.position.lng, me.bike.lat, me.bike.lng)) : null
            } : null
        };
        const opponent = { joined: !!them, hidden: !!(them && them.bike), seen: this.seenAgo(other, now) };
        if (game.ended) Object.assign(opponent, { bike: them.bike, pct: them.pct });

        return {
            v: game.v, code: game.code, zoneLock: game.zoneLock, team,
            sig: Answers.deckSignature(deck),   // de app kijkt na of ze dezelfde kaarten heeft
            key: me.key,
            bike: me.bike, checklist: me.checklist, pct: me.pct,
            now, startedAt: game.startedAt,
            opponent, solved, found,
            ended: game.ended ? { winner: game.ended.winner === team ? 'us' : 'them', at: game.ended.at } : null,
            denied: game.denied.filter(d => d.by === team).map(d => ({ v: d.v }))
        };
    }

    /** Na twee weken wist het spel zichzelf */
    async alarm() {
        await this.ctx.storage.deleteAll();
    }
}
