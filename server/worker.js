// Spelserver voor Jet Lag Gent (Cloudflare Worker).
//
// Eén Durable Object per spel (GameRoom): alles van dat spel wordt één voor één verwerkt, dus twee
// teams die tegelijk dezelfde kaart vragen geeft altijd één duidelijke uitkomst.
//
// Wat een team NOOIT te zien krijgt: de fiets, de checklist, de positie en de wijken van het andere
// team. De server berekent de antwoorden zelf en stuurt alleen het antwoord door. Alles wat naar
// een toestel gaat, wordt in view() opgebouwd: wat daar niet in staat, verlaat de server niet.

import { DurableObject } from 'cloudflare:workers';
import { Answers, CardManager, isWithinGameZone } from './engine.generated.js';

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
    const actions = { state: 'GET', join: 'POST', bike: 'POST', claim: 'POST', withdraw: 'POST', approve: 'POST', reject: 'POST' };
    if (!CODE_PATTERN.test(code)) return json(404, { error: 'Dit spel bestaat niet.' });
    if (actions[action] !== request.method) return json(404, { error: 'Onbekend adres.' });

    const result = await room(code).handle(action, { key, body, v: Number(url.searchParams.get('v')) || 0 });
    return json(result.status, result.body);
}

const ok = (body) => ({ status: 200, body });
const fail = (status, error) => ({ status, body: { error } });

export class GameRoom extends DurableObject {
    failedKeys = [];   // tijdstippen van foute sleutels, tegen gokken

    async handle(action, { code, key, body = {}, v = 0 }) {
        let game = await this.ctx.storage.get('game');

        if (action === 'create') {
            if (game) return fail(409, 'Deze code bestaat al.');
            game = {
                code, zoneLock: code.endsWith('-Z'), createdAt: Date.now(), v: 1,
                teams: [{ key: randomText(KEY_LENGTH), bike: null, checklist: null }, null],
                cards: {},      // kaartnummer in het deck -> { status: 'claimed' | 'solved', by, payload, answer }
                order: [],      // opgeloste kaarten in volgorde: daaruit volgt de flop
                rejected: []    // geweigerde vragen: { i, by, v }
            };
            await this.ctx.storage.put('game', game);
            await this.ctx.storage.setAlarm(Date.now() + GAME_TTL_MS);
            return ok({ code, key: game.teams[0].key, team: 0 });
        }
        if (!game) return fail(404, 'Dit spel bestaat niet.');

        const now = Date.now();
        this.failedKeys = this.failedKeys.filter(t => now - t < 10 * 60 * 1000);
        if (this.failedKeys.length > 30) return fail(429, 'Te veel pogingen. Probeer later opnieuw.');
        const team = key ? game.teams.findIndex(t => t && t.key === key) : -1;
        if (key && team < 0) {
            this.failedKeys.push(now);
            return fail(403, 'Geen toegang tot dit spel.');
        }

        if (action === 'join') {
            // Met een teamsleutel: teamgenoot. Zonder: het tweede team, en dat kan maar één keer.
            if (team >= 0) return ok({ code: game.code, key, team });
            if (game.teams[1]) return fail(409, 'Dit spel heeft al twee teams. Vraag je teamgenoot de teamlink.');
            game.teams[1] = { key: randomText(KEY_LENGTH), bike: null, checklist: null };
            await this.save(game);
            return ok({ code: game.code, key: game.teams[1].key, team: 1 });
        }
        if (team < 0) return fail(403, 'Geen toegang tot dit spel.');

        const deck = new CardManager(game.code).deck;
        const other = 1 - team;
        const index = body.card;
        const entry = Number.isInteger(index) ? game.cards[index] : undefined;

        switch (action) {
            case 'state':
                return ok(v === game.v ? { v } : this.view(game, team, deck));

            case 'bike': {
                if (game.order.length || Object.keys(game.cards).length) return fail(409, 'Het spel is al bezig: de fiets kan niet meer verplaatst worden.');
                const loc = body.location || {};
                if (!Number.isFinite(loc.lat) || !Number.isFinite(loc.lng) || !isWithinGameZone(loc.lat, loc.lng).valid) return fail(400, 'De fiets moet binnen het speelveld staan.');
                const notes = (body.checklist && body.checklist.notes) || {};
                const yesNo = (value) => (value === 'Ja' || value === 'Nee' ? value : null);
                game.teams[team].bike = { lat: loc.lat, lng: loc.lng };
                game.teams[team].checklist = {
                    photos: {},
                    notes: { straat: String(notes.straat || '').slice(0, 120), eenrichting: yesNo(notes.eenrichting), boom: yesNo(notes.boom) }
                };
                await this.save(game);
                return ok(this.view(game, team, deck));
            }

            case 'claim': {
                if (!game.teams[other] || !game.teams[other].bike) return fail(409, 'De tegenstander heeft zijn fiets nog niet verstopt.');
                if (!game.teams[team].bike) return fail(409, 'Verstop eerst je eigen fiets.');
                if (!Number.isInteger(index) || !deck[index]) return fail(400, 'Onbekende kaart.');
                // Dezelfde vraag nog eens (het antwoord van de server ging verloren onderweg): gewoon de stand terug
                if (entry && entry.status === 'claimed' && entry.by === team) return ok(this.view(game, team, deck));
                if (entry) return fail(409, entry.status === 'solved' ? 'Deze kaart is al opgelost.' : 'Voor deze kaart loopt al een vraag.');
                if (!this.flop(game, deck).includes(index)) return fail(409, 'Deze kaart ligt niet in de flop.');
                const card = deck[index];
                const input = body.payload || {};
                const payload = {};
                let target = card;
                if (card.answerType === 'copyQuestion') {
                    // Kopiëren kan enkel een vraag die de tegenstander jullie stelde, en elke vraag maar één keer
                    const copy = input.copy;
                    const source = Number.isInteger(copy) ? game.cards[copy] : undefined;
                    const used = Object.values(game.cards).some(c => (c.payload && c.payload.copy === copy) || (c.answer && c.answer.copy && c.answer.copy.card === copy));
                    if (!source || source.status !== 'solved' || source.by !== other || deck[copy].answerType === 'copyQuestion' || used) return fail(400, 'Die vraag kan niet gekopieerd worden.');
                    payload.copy = copy;
                    target = deck[copy];
                }
                const invalid = Answers.validatePayload(target, input);
                if (invalid) return fail(400, invalid);
                if (Answers.needsPosition(target)) payload.position = { lat: input.position.lat, lng: input.position.lng };
                if (target.answerType === 'SameOrAdjacentNeighborhood') payload.wijk = input.wijk;
                if (target.answerType === 'eliminateNeighborhood') payload.three = [...input.three];
                game.cards[index] = { status: 'claimed', by: team, payload };
                await this.save(game);
                return ok(this.view(game, team, deck));
            }

            case 'withdraw':
            case 'reject': {
                // Intrekken doet het team dat vroeg, weigeren het andere team
                if (!entry || entry.status !== 'claimed' || entry.by !== (action === 'withdraw' ? team : other)) return fail(409, 'Deze vraag loopt niet meer.');
                delete game.cards[index];
                if (action === 'reject') game.rejected = [...game.rejected.slice(-9), { i: index, by: entry.by, v: game.v + 1 }];
                await this.save(game);
                return ok(this.view(game, team, deck));
            }

            case 'approve': {
                // Het team van de fiets bevestigt dat de taak gedaan is; pas dan rekent de server het antwoord uit
                if (!entry || entry.status !== 'claimed' || entry.by !== other) return fail(409, 'Deze vraag loopt niet meer.');
                const target = entry.payload.copy !== undefined ? deck[entry.payload.copy] : deck[index];
                const result = Answers.resolve(target, game.teams[team].bike, game.teams[team].checklist, entry.payload, body.choice);
                if (result.error) return fail(400, result.error);
                game.cards[index] = {
                    status: 'solved', by: other,
                    answer: entry.payload.copy !== undefined ? { copy: { card: entry.payload.copy, ...result.answer } } : result.answer
                };
                game.order.push(index);
                await this.save(game);
                return ok(this.view(game, team, deck));
            }
        }
        return fail(404, 'Onbekend adres.');
    }

    async save(game) {
        game.v += 1;
        await this.ctx.storage.put('game', game);
    }

    /** Kaartnummers die nu in de flop liggen: het deck opnieuw afspelen met de opgeloste kaarten */
    flop(game, deck) {
        const manager = new CardManager(game.code);
        for (const index of game.order) {
            const slot = manager.flop.findIndex(c => c.id === deck[index].id);
            if (slot !== -1) manager.discardCard(slot);
        }
        return manager.flop.map(c => deck.findIndex(d => d.id === c.id));
    }

    /**
     * Alles wat één team mag zien. Van het andere team zit hier enkel in: of het meedoet, of zijn
     * fiets verstopt is, welke kaarten het vroeg of oploste, en de antwoorden die jullie zelf gaven.
     */
    view(game, team, deck) {
        const other = 1 - team;
        const me = game.teams[team];
        const them = game.teams[other];
        const textOf = (answer) => (answer.copy ? answer.copy.answer : answer.answer) || null;

        const solved = game.order.map(i => {
            const card = game.cards[i];
            if (card.by === team) return { i, by: 'us', answer: card.answer };
            // Jullie eigen antwoord: enkel de tekst, niet de positie of wijken van de vragers
            const answer = { answer: textOf(card.answer) };
            return { i, by: 'them', answer: card.answer.copy ? { copy: { card: card.answer.copy.card, ...answer } } : answer };
        });

        const claims = Object.entries(game.cards).filter(([, c]) => c.status === 'claimed').map(([i, card]) => {
            const index = Number(i);
            if (card.by === team) return { i: index, by: 'us', payload: card.payload };
            // Vraag van de tegenstander: wat jullie nodig hebben om te antwoorden, berekend met jullie eigen fiets
            const copy = card.payload.copy;
            const target = copy !== undefined ? deck[copy] : deck[index];
            const claim = { i: index, by: 'them' };
            if (copy !== undefined) claim.copy = copy;
            const choices = Answers.choices(target, me.bike, card.payload);
            if (choices) {
                claim.choices = choices;
                if (card.payload.three) claim.three = card.payload.three;   // de 3 wijken die ze noemen: dat hoort bij de vraag
            } else if (!Answers.asksQuestion(target) && Answers.hide(target, me.bike, me.checklist).photo) {
                claim.say = Answers.hide(target, me.bike, me.checklist).text;   // "Stuur je foto naar links"
            } else {
                const result = Answers.resolve(target, me.bike, me.checklist, card.payload);
                claim.say = result.error ? null : textOf(result.answer);
                if (result.error) claim.error = result.error;
            }
            return claim;
        });

        return {
            v: game.v, code: game.code, zoneLock: game.zoneLock, team,
            sig: Answers.deckSignature(deck),   // de app kijkt na of ze dezelfde kaarten heeft
            key: me.key,
            bike: me.bike, checklist: me.checklist,
            opponent: { joined: !!them, hidden: !!(them && them.bike) },
            solved, claims,
            rejected: game.rejected.filter(r => r.by === team).map(r => ({ i: r.i, v: r.v }))
        };
    }

    /** Na twee weken wist het spel zichzelf */
    async alarm() {
        await this.ctx.storage.deleteAll();
    }
}
