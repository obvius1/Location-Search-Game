// Test van de spelserver: speelt een volledig spel met twee teams tegen een draaiende server
// (standaard http://localhost:8787, start die met `npm run dev`) en kijkt bij elk antwoord na dat
// er niets van het andere team in zit. Pas als het spel gedaan is, mag de fiets van het andere team mee.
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
let gameOver = false;   // na het einde krijgen beide teams elkaars fiets te zien; al de rest blijft geheim
const fingerprints = (t) => [
    ...(gameOver ? [] : [String(SECRETS[t].bike.lat), String(SECRETS[t].bike.lng)]),
    SECRETS[t].straat, String(SECRETS[t].seeker.lat), String(SECRETS[t].seeker.lng), keys[t]
].filter(Boolean);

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
const alone = await call(0, 'POST', G + '/bike', { location: SECRETS[0].bike, checklist: checklist(0) });
assert(alone.status === 200 && alone.data.startedAt === null, 'team 1 verstopt zijn fiets; de klok loopt nog niet');
assert((await call(0, 'POST', G + '/found', {})).status === 409, 'geen "fiets gevonden" voor het spel gestart is');
assert((await call(0, 'POST', G + '/claim', { card: flopNow([])[0], payload: {} })).status === 409, 'geen vragen voor beide fietsen verstopt zijn');
const hidden = await call(1, 'POST', G + '/bike', { location: SECRETS[1].bike, checklist: checklist(1) });
assert(hidden.status === 200 && hidden.data.bike.lat === SECRETS[1].bike.lat && hidden.data.opponent.hidden, 'team 2 verstopt zijn fiets en ziet zijn eigen fiets terug');
assert(Number.isFinite(hidden.data.startedAt) && Math.abs(hidden.data.now - hidden.data.startedAt) < 5000, 'beide fietsen verstopt: de klok loopt');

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

// --- Tijden, aanwezigheid en het zoekgebied ---
a = (await call(0, 'GET', G + '/state')).data;
assert(a.solved.every(s => Number.isFinite(s.at) && s.at >= a.startedAt), 'elke opgeloste kaart heeft een tijdstip');
assert(a.ended === null && a.found.us === null && a.found.them === null, 'het spel loopt nog');
assert(!('bike' in a.opponent) && !('pct' in a.opponent), 'tijdens het spel zit er niets over de fiets of het zoekgebied van de tegenstander in de stand');
assert(Number.isFinite(a.opponent.seen) && a.opponent.seen < 30, 'de stand zegt dat de tegenstander de app open heeft');
const unchanged = await call(0, 'GET', G + `/state?v=${a.v}`);
assert(JSON.stringify(Object.keys(unchanged.data)) === '["v","seen"]' && unchanged.data.seen < 30, 'zonder wijziging stuurt de server enkel het versienummer en of de tegenstander de app open heeft');
assert((await call(1, 'POST', G + '/progress', { pct: 150 })).status === 400, 'een onmogelijk percentage wordt geweigerd');
const progress = await call(0, 'POST', G + '/progress', { pct: 12.34 });
assert(progress.status === 200 && progress.data.v === a.v, 'het zoekgebied melden verandert de stand niet');
assert((await call(1, 'POST', G + '/progress', { pct: 40 })).status === 200, 'team 2 meldt zijn zoekgebied');
let b = (await call(1, 'GET', G + '/state')).data;
assert(b.pct === 40 && !('pct' in b.opponent), 'elk team ziet enkel zijn eigen zoekgebied');

// --- Fiets gevonden: melden, ontkennen, intrekken, bevestigen ---
const near = { lat: SECRETS[1].bike.lat + 0.0001, lng: SECRETS[1].bike.lng };   // een tiental meter van de fiets van team 2
assert((await call(1, 'POST', G + '/confirm', {})).status === 409, 'bevestigen zonder melding kan niet');
const claimedFound = await call(0, 'POST', G + '/found', { position: near });
assert(claimedFound.status === 200 && Number.isFinite(claimedFound.data.found.us.at) && !('distance' in claimedFound.data.found.us), 'team 1 meldt dat het de fiets vond en krijgt geen afstand terug');
assert((await call(0, 'POST', G + '/found', { position: near })).status === 200, 'dezelfde melding nog eens sturen mag');
assert((await call(0, 'POST', G + '/confirm', {})).status === 409, 'je kan je eigen melding niet zelf bevestigen');
b = (await call(1, 'GET', G + '/state')).data;
assert(b.found.them && b.found.them.distance > 5 && b.found.them.distance < 20 && !('position' in b.found.them), `team 2 ziet hoe ver hun gsm van zijn fiets staat (${b.found.them && b.found.them.distance} m), niet waar`);
assert((await call(1, 'POST', G + '/deny', {})).status === 200, 'team 2 ontkent');
a = (await call(0, 'GET', G + '/state')).data;
assert(a.found.us === null && a.denied.length === 1 && a.ended === null, 'team 1 ziet dat er ontkend werd; het spel loopt verder');
assert((await call(1, 'POST', G + '/deny', {})).status === 409, 'twee keer ontkennen kan niet');
assert((await call(0, 'POST', G + '/found', {})).status === 200, 'melden zonder positie kan ook');
b = (await call(1, 'GET', G + '/state')).data;
assert(b.found.them && b.found.them.distance === null, 'zonder positie is de afstand onbekend');
assert((await call(0, 'POST', G + '/unfound', {})).status === 200, 'team 1 trekt zijn melding in');
assert((await call(0, 'POST', G + '/unfound', {})).status === 409, 'twee keer intrekken kan niet');
assert((await call(1, 'POST', G + '/confirm', {})).status === 409, 'een ingetrokken melding kan niet bevestigd worden');

// --- Het einde ---
assert((await call(0, 'POST', G + '/found', { position: near })).status === 200, 'team 1 meldt opnieuw');
gameOver = true;
const confirmed = await call(1, 'POST', G + '/confirm', {});
b = confirmed.data;
assert(confirmed.status === 200 && b.ended.winner === 'them' && Number.isFinite(b.ended.at), 'team 2 bevestigt: team 1 wint');
assert(b.opponent.bike.lat === SECRETS[0].bike.lat && b.opponent.bike.lng === SECRETS[0].bike.lng && b.opponent.pct === 12.3, 'na het einde ziet team 2 de fiets en het zoekgebied van team 1');
a = (await call(0, 'GET', G + '/state')).data;
assert(a.ended.winner === 'us' && a.opponent.bike.lat === SECRETS[1].bike.lat && a.opponent.pct === 40 && a.found.us === null, 'team 1 ziet dat het won, en de fiets van team 2');
assert(a.claims.length === 0, 'na het einde lopen er geen vragen meer');
for (const [action, body] of [['claim', { card: remaining[0] ?? 0, payload: {} }], ['found', {}], ['unfound', {}], ['confirm', {}], ['deny', {}], ['bike', { location: SECRETS[0].bike, checklist: checklist(0) }], ['approve', { card: 0 }]]) {
    assert((await call(0, 'POST', G + '/' + action, body)).status === 409, `na het einde kan "${action}" niet meer`);
}
assert((await call(0, 'POST', G + '/progress', { pct: 9 })).status === 200, 'het zoekgebied kan na het einde nog bijgewerkt worden');
b = (await call(1, 'GET', G + `/state?v=${b.v}`)).data;
assert(b.opponent && b.opponent.pct === 9, 'de eindstand van de tegenstander werkt bij');
const late = await call(0, 'POST', G + '/join', {});
assert(late.status === 200 && late.data.team === 0, 'een teamgenoot kan na het einde nog meedoen om de eindstand te zien');

console.log(`OK: ${checks} controles, ${order.length} kaarten opgelost in spel ${code}, geen enkel geheim gelekt.`);
