// Test van de spelserver: speelt een volledig spel met twee teams tegen een draaiende server
// (standaard http://localhost:8787, start die met `npm run dev`) en kijkt bij elk antwoord na dat
// er niets van het andere team in zit.
//
//   node server/test-api.mjs [adres]

import { Answers, CardManager, getNeighborhoodAtLocation } from './engine.generated.js';

const BASE = (process.argv[2] || 'http://localhost:8787').replace(/\/$/, '') + '/api';
let checks = 0;
const assert = (condition, message) => { checks++; if (!condition) throw new Error('FOUT: ' + message); };

// Herkenbare geheimen per team: komen die in een antwoord voor het andere team voor, dan lekt de server
const SECRETS = [
    { bike: { lat: 51.052137, lng: 3.720419 }, straat: 'Geheimestraat Alfa', seeker: { lat: 51.061273, lng: 3.731946 } },
    { bike: { lat: 51.040861, lng: 3.746895 }, straat: 'Verborgenlaan Beta', seeker: { lat: 51.043518, lng: 3.708264 } }
];
const keys = [];
const fingerprints = (t) => [String(SECRETS[t].bike.lat), String(SECRETS[t].bike.lng), SECRETS[t].straat, String(SECRETS[t].seeker.lat), String(SECRETS[t].seeker.lng), keys[t]].filter(Boolean);

async function call(team, method, path, body) {
    const response = await fetch(BASE + path, {
        method,
        headers: { 'content-type': 'application/json', ...(team !== null && keys[team] ? { authorization: 'Bearer ' + keys[team] } : {}) },
        body: body ? JSON.stringify(body) : undefined
    });
    const text = await response.text();
    if (team !== null) {
        for (const secret of fingerprints(1 - team)) assert(!text.includes(secret), `antwoord voor team ${team} bevat een geheim van het andere team (${secret}) bij ${path}`);
    }
    return { status: response.status, data: JSON.parse(text) };
}

const ping = await call(null, 'GET', '/ping');
assert(ping.status === 200 && ping.data.ok, 'ping');

// --- Spel maken en meedoen ---
const created = await call(null, 'POST', '/games', { zoneLock: true });
assert(created.status === 200 && /^[A-Z0-9]{6}-Z$/.test(created.data.code), 'spel maken geeft een code met -Z');
const code = created.data.code;
keys[0] = created.data.key;
const G = '/games/' + code;

assert((await call(null, 'GET', G + '/state')).status === 403, 'stand zonder sleutel wordt geweigerd');
assert((await fetch(BASE + G + '/state', { headers: { authorization: 'Bearer ' + 'A'.repeat(20) } })).status === 403, 'stand met een foute sleutel wordt geweigerd');
assert((await call(null, 'GET', '/games/ZZZZZZ/state')).status === 404, 'onbekend spel');

let a = (await call(0, 'GET', G + '/state')).data;
assert(a.team === 0 && a.opponent.joined === false, 'team 1 ziet dat de tegenstander nog niet meedoet');
assert(a.sig === Answers.deckSignature(new CardManager(code).deck), 'de server stuurt de vingerafdruk van zijn kaarten mee');

const joined = await call(null, 'POST', G + '/join', {});
assert(joined.status === 200 && joined.data.team === 1, 'tweede team doet mee met de spelcode');
keys[1] = joined.data.key;
assert(keys[0] !== keys[1], 'elk team heeft een eigen sleutel');
assert((await call(null, 'POST', G + '/join', {})).status === 409, 'een derde kan niet meedoen met enkel de spelcode');
const mate = await call(0, 'POST', G + '/join', {});
assert(mate.status === 200 && mate.data.team === 0, 'teamgenoot doet mee met de teamsleutel');

// --- Fietsen verstoppen ---
const deck = new CardManager(code).deck;
const flopNow = (solvedOrder) => {
    const manager = new CardManager(code);
    for (const i of solvedOrder) manager.discardCard(manager.flop.findIndex(c => c.id === deck[i].id));
    return manager.flop.map(c => deck.findIndex(d => d.id === c.id));
};
const checklist = (t) => ({ photos: {}, notes: { straat: SECRETS[t].straat, eenrichting: t ? 'Nee' : 'Ja', boom: 'Ja' } });

assert((await call(0, 'POST', G + '/bike', { location: { lat: 51.2, lng: 3.72 }, checklist: checklist(0) })).status === 400, 'fiets buiten het speelveld wordt geweigerd');
assert((await call(0, 'POST', G + '/bike', { location: SECRETS[0].bike, checklist: checklist(0) })).status === 200, 'team 1 verstopt zijn fiets');
assert((await call(0, 'POST', G + '/claim', { card: flopNow([])[0], payload: {} })).status === 409, 'geen vragen voor beide fietsen verstopt zijn');
const hidden = await call(1, 'POST', G + '/bike', { location: SECRETS[1].bike, checklist: checklist(1) });
assert(hidden.status === 200 && hidden.data.bike.lat === SECRETS[1].bike.lat && hidden.data.opponent.hidden, 'team 2 verstopt zijn fiets en ziet zijn eigen fiets terug');

// --- Regels rond één vraag ---
const first = flopNow([]).find(i => deck[i].answerType === 'dampoort' || deck[i].answerType === 'r40' || deck[i].answerType === 'leie-schelde' || deck[i].answerType === 'edgeDistance') ?? flopNow([])[0];
const payloadFor = (card, team) => ({ position: SECRETS[team].seeker, wijk: 'Binnenstad', three: ['Binnenstad', 'Ledeberg', 'Dampoort'] });
assert((await call(0, 'POST', G + '/claim', { card: 999, payload: {} })).status === 400, 'onbekende kaart');
const notInFlop = deck.findIndex((_, i) => !flopNow([]).includes(i));
assert((await call(0, 'POST', G + '/claim', { card: notInFlop, payload: payloadFor(deck[notInFlop], 0) })).status === 409, 'kaart buiten de flop kan niet gevraagd worden');
assert((await call(0, 'POST', G + '/claim', { card: first, payload: payloadFor(deck[first], 0) })).status === 200, 'team 1 stelt een vraag');
assert((await call(0, 'POST', G + '/claim', { card: first, payload: payloadFor(deck[first], 0) })).status === 200, 'dezelfde vraag nog eens sturen (antwoord ging verloren) mag');
assert((await call(1, 'POST', G + '/claim', { card: first, payload: payloadFor(deck[first], 1) })).status === 409, 'dezelfde kaart kan niet twee keer gevraagd worden');
assert((await call(0, 'POST', G + '/approve', { card: first })).status === 409, 'je kan je eigen vraag niet zelf beantwoorden');
assert((await call(1, 'POST', G + '/withdraw', { card: first })).status === 409, 'enkel de vrager kan intrekken');
assert((await call(0, 'POST', G + '/bike', { location: SECRETS[0].bike, checklist: checklist(0) })).status === 409, 'fiets verplaatsen kan niet meer zodra er gevraagd is');
assert((await call(1, 'POST', G + '/reject', { card: first })).status === 200, 'de tegenstander weigert');
a = (await call(0, 'GET', G + '/state')).data;
assert(a.claims.length === 0 && a.rejected.some(r => r.i === first), 'de vrager ziet dat er geweigerd werd');
assert((await call(0, 'POST', G + '/claim', { card: first, payload: payloadFor(deck[first], 0) })).status === 200, 'opnieuw vragen kan');
assert((await call(0, 'POST', G + '/withdraw', { card: first })).status === 200, 'de vrager trekt in');

const posCard = deck.findIndex(c => Answers.needsPosition(c));
if (flopNow([]).includes(posCard)) {
    assert((await call(0, 'POST', G + '/claim', { card: posCard, payload: {} })).status === 400, 'positievraag zonder positie');
    assert((await call(0, 'POST', G + '/claim', { card: posCard, payload: { position: { lat: 3.72, lng: 51.05 } } })).status === 400, 'verwisselde positie');
}

// --- Volledig spel: de teams vragen om beurten tot de flop op is ---
const order = [];
const solvedBy = {};
let stuck = 0;
for (let turn = 0; stuck < 2 && turn < 200; turn++) {
    const asker = turn % 2, hider = 1 - asker;
    const copyable = order.filter(i => solvedBy[i] === hider && deck[i].answerType !== 'copyQuestion' && !order.some(j => deck[j].answerType === 'copyQuestion' && solvedBy['copy' + j] === i));
    const index = flopNow(order).find(i => deck[i].answerType !== 'copyQuestion' || copyable.length);
    if (index === undefined) { stuck++; continue; }
    stuck = 0;
    const card = deck[index];
    const copy = card.answerType === 'copyQuestion' ? copyable[0] : undefined;
    const target = copy !== undefined ? deck[copy] : card;
    const payload = { ...payloadFor(target, asker), ...(copy !== undefined ? { copy } : {}) };

    const claimed = await call(asker, 'POST', G + '/claim', { card: index, payload });
    assert(claimed.status === 200, `vraag stellen voor kaart ${index} (${target.answerType || 'taak'}): ${JSON.stringify(claimed.data)}`);

    const seen = (await call(hider, 'GET', G + '/state')).data.claims.find(c => c.i === index);
    assert(seen && seen.by === 'them' && !('payload' in seen), 'het andere team ziet de vraag, zonder positie of wijken van de vrager');
    const choice = seen.choices ? seen.choices[seen.choices.length - 1] : undefined;
    const expected = Answers.resolve(target, SECRETS[hider].bike, checklist(hider), payload, choice);
    assert(!expected.error, `de test kan het antwoord zelf berekenen (${expected.error})`);
    if (!seen.choices && Answers.asksQuestion(target)) assert(seen.say === expected.answer.answer, `het team van de fiets ziet zijn antwoord vooraf (${seen.say} / ${expected.answer.answer})`);

    const approved = await call(hider, 'POST', G + '/approve', { card: index, choice });
    assert(approved.status === 200, `antwoorden op kaart ${index}: ${JSON.stringify(approved.data)}`);
    order.push(index);
    solvedBy[index] = asker;
    if (copy !== undefined) solvedBy['copy' + index] = copy;

    const mine = (await call(asker, 'GET', G + '/state')).data;
    const entry = mine.solved[mine.solved.length - 1];
    const got = entry.answer.copy ? entry.answer.copy : entry.answer;
    assert(entry.i === index && entry.by === 'us', 'de vrager ziet de kaart als opgelost door zijn team');
    assert((got.answer ?? null) === (expected.answer.answer ?? null), `antwoord van de server (${got.answer}) = antwoord uit de app-code (${expected.answer.answer}) voor ${target.answerType || 'taak'}`);
    if (Answers.wijkFromPosition(target)) assert(got.wijk === getNeighborhoodAtLocation(SECRETS[asker].seeker.lat, SECRETS[asker].seeker.lng).name, 'de wijk van de vrager komt mee terug');
    assert(JSON.stringify(mine.solved.map(s => s.i)) === JSON.stringify(order), 'beide teams hebben dezelfde volgorde van opgeloste kaarten');
}
const remaining = flopNow(order);
assert(remaining.every(i => deck[i].answerType === 'copyQuestion'), `alle kaarten zijn opgelost (over: ${remaining.length})`);
const unchanged = await call(0, 'GET', G + `/state?v=${(await call(0, 'GET', G + '/state')).data.v}`);
assert(Object.keys(unchanged.data).length === 1, 'zonder wijziging stuurt de server enkel het versienummer');

console.log(`OK: ${checks} controles, ${order.length} kaarten opgelost in spel ${code}, geen enkel geheim gelekt.`);
