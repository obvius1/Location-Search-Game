// Test van de gedeelde spelcode (server/engine.generated.js), zonder server:
// het deck is voor elke code vast, en elke kaart is te beantwoorden voor elke fiets in het speelveld.
//
//   npm test

import { Answers, CardManager, CITY_NEIGHBORHOODS, GAME_RADIUS, LOCATIONS, isWithinGameZone } from './engine.generated.js';
import { choices as choicesFor, resolve } from './test-answers.mjs';

let checks = 0;
const assert = (condition, message) => { checks++; if (!condition) throw new Error('FOUT: ' + message); };

// Vaste "willekeur", zodat een fout altijd opnieuw te maken is
let seed = 20261206;
const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const pick = (list) => list[Math.floor(random() * list.length)];
const center = LOCATIONS.center;
function randomPoint() {
    for (;;) {
        const lat = center.lat + (random() - 0.5) * 2 * GAME_RADIUS / 111320;
        const lng = center.lng + (random() - 0.5) * 2 * GAME_RADIUS / (111320 * Math.cos(center.lat * Math.PI / 180));
        if (isWithinGameZone(lat, lng).valid) return { lat, lng };
    }
}

// --- Het deck ---
const ids = (code) => new CardManager(code).deck.map(c => c.question);
assert(JSON.stringify(ids('ABC234-Z')) === JSON.stringify(ids('ABC234-Z')), 'zelfde code geeft hetzelfde deck');
assert(JSON.stringify(ids('ABC234-Z')) !== JSON.stringify(ids('ABC234')), 'de regel in de code geeft een ander deck');
const manager = new CardManager('ABC234-Z');
assert(manager.flop.length === 12 && [1, 2, 3].every(phase => manager.flop.filter(c => c.phase === phase).length === 4), 'de flop start met 4 kaarten per fase');
assert(manager.deck.every((c, i) => i === 0 || c.phase >= manager.deck[i - 1].phase), 'het deck loopt van fase 1 naar fase 3');

// --- Elke kaart is te beantwoorden ---
const wijken = CITY_NEIGHBORHOODS.map(n => n.name);
const checklist = { photos: {}, notes: { straat: 'Teststraat', eenrichting: 'Ja', boom: 'Nee' } };
let answered = 0;
for (let n = 0; n < 400; n++) {
    const bike = randomPoint();
    const three = [];
    while (three.length < 3) { const w = pick(wijken); if (!three.includes(w)) three.push(w); }
    const payload = { position: randomPoint(), wijk: pick(wijken), three };
    for (const card of manager.deck) {
        if (card.answerType === 'copyQuestion') continue;
        const invalid = Answers.validatePayload(card, payload);
        const choices = invalid ? null : choicesFor(card, bike, payload);
        if (choices) assert(choices.length > 0, `er is altijd minstens één geldige keuze (${card.answerType})`);
        const result = resolve(card, bike, checklist, payload, choices ? pick(choices) : undefined);
        // Enige geldige reden om niet te antwoorden: de positie van de zoekers ligt in geen enkele wijk
        if (result.error) { assert(result.error === invalid, `${card.answerType || card.question}: ${result.error}`); continue; }
        answered++;
        const options = Answers.options(card);
        if (options && result.answer.answer) assert(options.includes(result.answer.answer), `${card.answerType}: "${result.answer.answer}" is één van de antwoordknoppen`);
        if (choices) assert(resolve(card, bike, checklist, payload, 'onzin').error, 'een keuze buiten de lijst wordt geweigerd');
    }
}

console.log(`OK: ${checks} controles, ${answered} antwoorden berekend.`);
