// Test van de spelserver: speelt een volledig spel met twee teams tegen een draaiende server
// (standaard http://localhost:8787, start die met `npm run dev`) en kijkt na dat
//   - beide teams na elke opgeloste kaart dezelfde flop hebben, met dezelfde volgende kaart;
//   - er in geen enkel antwoord van de server iets van het andere team zit: fiets, checklist, sleutel,
//     of de antwoorden en posities die het invulde. Pas als het spel gedaan is, mag de fiets mee.
//
//   node server/test-api.mjs [adres]

import { Answers, CardManager, getNeighborhoodAtLocation } from './engine.generated.js';
import { choices, resolve } from './test-answers.mjs';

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

// Iemand opent per vergissing de spelcode (bv. een teamgenoot van team 1): zolang er geen fiets verstopt is,
// kan die de plaats weer vrijgeven
const TICKET = 'TESTTICKET2345678ABC';
const wrong = await call(null, 'POST', G + '/join', { ticket: 'VERGISSING2345678ABC' });
assert(wrong.status === 200 && wrong.data.team === 1, 'iemand doet mee als tweede team');
assert((await call(null, 'POST', G + '/join', { ticket: TICKET })).status === 409, 'het echte tweede team kan er dan niet bij');
assert((await call(0, 'POST', G + '/leave', {})).status === 409, 'het eerste team kan zijn plaats niet vrijgeven');
keys[1] = wrong.data.key;
assert((await call(1, 'POST', G + '/leave', {})).status === 200, 'wie per vergissing meedeed, geeft de plaats vrij');
assert((await call(1, 'GET', G + '/state')).status === 403, 'de sleutel van de vrijgegeven plaats werkt niet meer');
assert((await call(0, 'GET', G + '/state')).data.opponent.joined === false, 'de plaats van het tweede team is weer vrij');

const joined = await call(null, 'POST', G + '/join', { ticket: TICKET });
assert(joined.status === 200 && joined.data.team === 1, 'tweede team doet mee met de spelcode');
keys[1] = joined.data.key;
assert(keys[0] !== keys[1], 'elk team heeft een eigen sleutel');
assert(!JSON.stringify((await call(0, 'GET', G + '/state')).data).includes(TICKET), 'het ticket van het tweede team gaat nooit naar het eerste team');
const again = await call(null, 'POST', G + '/join', { ticket: TICKET });
assert(again.status === 200 && again.data.key === keys[1], 'zelfde toestel probeert opnieuw (antwoord ging verloren): zelfde sleutel');
assert((await call(null, 'POST', G + '/join', {})).status === 409, 'een derde kan niet meedoen met enkel de spelcode');
assert((await call(null, 'POST', G + '/join', { ticket: 'ANDERTICKET2345678AB' })).status === 409, 'ook niet met een ander ticket');
const mate = await call(0, 'POST', G + '/join', {});
assert(mate.status === 200 && mate.data.team === 0, 'teamgenoot doet mee met de teamsleutel');

// Wie enkel de spelcode kent en sleutels gokt, wordt afgeremd, maar blokkeert de teams zelf niet
let limited = 0;
for (let n = 0; n < 40; n++) {
    const guess = await fetch(BASE + G + '/state', { headers: { authorization: 'Bearer ' + 'B'.repeat(20) } });
    if (guess.status === 429) limited++;
    else assert(guess.status === 403, 'een foute sleutel wordt geweigerd');
}
assert(limited > 0, 'na veel foute sleutels remt de server het gokken af');
assert((await call(0, 'GET', G + '/state')).status === 200 && (await call(1, 'GET', G + '/state')).status === 200, 'de teams zelf kunnen gewoon verder');

// --- De flop zoals de app hem opbouwt uit de opgeloste kaarten (Game.applyView) ---
const deck = new CardManager(code).deck;
const flopNow = (solvedOrder) => {
    const manager = new CardManager(code);
    for (const i of solvedOrder) {
        const slot = manager.flop.findIndex(c => c.id === deck[i].id);
        if (slot !== -1) manager.discardCard(slot);
        else manager.discarded.push(deck[i]);
    }
    return manager.flop.map(c => deck.findIndex(d => d.id === c.id));
};
const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
const state = async (team) => (await call(team, 'GET', G + '/state')).data;
/** Beide teams hebben dezelfde opgeloste kaarten in dezelfde volgorde, en dus dezelfde flop */
async function inSync(expected, message) {
    const [x, y] = [await state(0), await state(1)];
    assert(same(x.solved.map(s => s.i), expected) && same(y.solved.map(s => s.i), expected), `${message}: beide teams hebben dezelfde opgeloste kaarten`);
    assert(x.solved.every((s, n) => s.by !== y.solved[n].by), `${message}: wat voor het ene team "wij" is, is voor het andere "zij"`);
    assert(same(flopNow(x.solved.map(s => s.i)), flopNow(y.solved.map(s => s.i))), `${message}: beide teams hebben dezelfde flop`);
    return [x, y];
}
const checklist = (t) => ({ photos: {}, notes: { straat: SECRETS[t].straat, eenrichting: t ? 'Nee' : 'Ja', boom: 'Ja' } });

// --- Fietsen verstoppen ---
assert((await call(0, 'POST', G + '/bike', { location: { lat: 51.2, lng: 3.72 }, checklist: checklist(0) })).status === 400, 'fiets buiten het speelveld wordt geweigerd');
const alone = await call(0, 'POST', G + '/bike', { location: SECRETS[0].bike, checklist: checklist(0) });
assert(alone.status === 200 && alone.data.startedAt === null, 'team 1 verstopt zijn fiets; de klok loopt nog niet');
assert((await call(0, 'POST', G + '/found', {})).status === 409, 'geen "fiets gevonden" voor het spel gestart is');
assert((await call(0, 'POST', G + '/solve', { card: flopNow([])[0], by: 'them' })).status === 409, 'geen kaarten oplossen voor beide fietsen verstopt zijn');
const hidden = await call(1, 'POST', G + '/bike', { location: SECRETS[1].bike, checklist: checklist(1) });
assert(hidden.status === 200 && hidden.data.bike.lat === SECRETS[1].bike.lat && hidden.data.opponent.hidden, 'team 2 verstopt zijn fiets en ziet zijn eigen fiets terug');
assert(Number.isFinite(hidden.data.startedAt) && Math.abs(hidden.data.now - hidden.data.startedAt) < 5000, 'beide fietsen verstopt: de klok loopt');
assert((await call(1, 'POST', G + '/leave', {})).status === 409, 'met een verstopte fiets kan de plaats niet meer vrijgegeven worden');
assert((await call(1, 'POST', G + '/bike', { location: SECRETS[1].bike, checklist: checklist(1) })).status === 200, 'de fiets nog eens sturen (antwoord ging verloren) mag zolang er geen kaart opgelost is');

// --- Wat het team dat eerst was invult: het antwoord dat het in de chat kreeg ---
// De test speelt zelf het andere team en berekent dat antwoord uit hun fiets (test-answers.mjs).
const payloadFor = (team) => ({ position: SECRETS[team].seeker, wijk: 'Binnenstad', three: ['Binnenstad', 'Ledeberg', 'Dampoort'] });
function answerFor(target, asker) {
    const hider = 1 - asker;
    const payload = payloadFor(asker);
    const options = choices(target, SECRETS[hider].bike, payload);
    const resolved = resolve(target, SECRETS[hider].bike, checklist(hider), payload, options ? options[options.length - 1] : undefined);
    assert(!resolved.error, `de test kan het antwoord zelf berekenen (${resolved.error})`);
    return resolved.answer;
}

// --- Regels rond één kaart ---
const first = flopNow([]).find(i => ['dampoort', 'r40', 'leie-schelde', 'edgeDistance'].includes(deck[i].answerType)) ?? flopNow([]).find(i => Answers.asksQuestion(deck[i]));
const firstAnswer = answerFor(deck[first], 0);
const notInFlop = deck.findIndex((_, i) => !flopNow([]).includes(i));
assert((await call(0, 'POST', G + '/solve', { card: 999, by: 'us' })).status === 400, 'onbekende kaart');
assert((await call(0, 'POST', G + '/solve', { card: first })).status === 400, 'oplossen zonder te zeggen wie eerst was');
assert((await call(0, 'POST', G + '/solve', { card: notInFlop, by: 'us', answer: {} })).status === 409, 'een kaart buiten de flop kan niet opgelost worden');
assert((await call(0, 'POST', G + '/reopen', { card: first })).status === 409, 'een kaart die in de flop ligt, kan er niet in teruggezet worden');
assert((await call(0, 'POST', G + '/solve', { card: first, by: 'us', answer: { answer: 'Misschien' } })).status === 400, 'een antwoord dat niet bij de vraag past, wordt geweigerd');

// Team 2 antwoordde in de chat en tikt "Geantwoord, kaart uit de flop": de kaart is weg bij beide teams
const out = await call(1, 'POST', G + '/solve', { card: first, by: 'them' });
assert(out.status === 200 && same(out.data.solved.map(s => [s.i, s.by]), [[first, 'them']]), 'team 2 haalt de kaart uit de flop: team 1 was eerst');
let [x, y] = await inSync([first], 'na "kaart uit de flop"');
assert(x.solved[0].by === 'us' && !('answer' in x.solved[0]), 'team 1 ziet de kaart als opgelost door zijn team, nog zonder antwoord');
assert(!flopNow([first]).includes(first) && flopNow([first]).length === 12, 'de kaart is uit de flop en er kwam een nieuwe in de plaats');
assert((await call(0, 'POST', G + '/bike', { location: SECRETS[0].bike, checklist: checklist(0) })).status === 409, 'fiets verplaatsen kan niet meer zodra er een kaart opgelost is');
assert((await call(1, 'POST', G + '/solve', { card: first, by: 'them' })).status === 200, 'dezelfde tik nog eens sturen (antwoord ging verloren) mag');
assert((await call(1, 'POST', G + '/solve', { card: first, by: 'us', answer: firstAnswer })).status === 409, 'team 2 kan niet alsnog zeggen dat het zelf eerst was');
assert((await call(0, 'POST', G + '/solve', { card: first, by: 'them' })).status === 409, 'team 1 kan niet alsnog zeggen dat team 2 eerst was');

// Team 1 vult het antwoord in dat het in de chat kreeg: enkel team 1 krijgt dat terug
const filled = await call(0, 'POST', G + '/solve', { card: first, by: 'us', answer: firstAnswer });
assert(filled.status === 200 && filled.data.solved[0].answer.answer === firstAnswer.answer, 'team 1 vult het antwoord in en krijgt het terug');
[x, y] = await inSync([first], 'na het invullen van het antwoord');
assert(!('answer' in y.solved[0]), 'team 2 krijgt het antwoord dat team 1 invulde niet te zien');
const other = Answers.options(deck[first]).find(o => o !== firstAnswer.answer);
assert((await call(0, 'POST', G + '/solve', { card: first, by: 'us', answer: { ...firstAnswer, answer: other } })).status === 200, 'team 1 verbetert zijn antwoord');
assert((await state(0)).solved[0].answer.answer === other, 'het verbeterde antwoord is bewaard');

// Verkeerd gekozen: terug in de flop, bij beide teams
const seenAt = (await state(1)).solved[0].at;
assert((await call(1, 'POST', G + '/reopen', { card: first, at: seenAt })).status === 200, 'team 2 zet de kaart terug in de flop');
[x, y] = await inSync([], 'na "terug in de flop"');
assert(same(flopNow([]), flopNow(x.solved.map(s => s.i))) && flopNow([]).includes(first), 'de kaart ligt weer in de flop en de kaart die in de plaats kwam is weg');
assert((await call(1, 'POST', G + '/reopen', { card: first, at: seenAt })).status === 409, 'twee keer terugzetten kan niet');
assert((await call(0, 'POST', G + '/bike', { location: SECRETS[0].bike, checklist: checklist(0) })).status === 409, 'ook met alle kaarten terug in de flop ligt de fiets vast');
// Dezelfde tik komt een tweede keer aan nadat het andere team de kaart opnieuw oploste: dat oplossen blijft staan
await new Promise(resolve => setTimeout(resolve, 5));
assert((await call(0, 'POST', G + '/solve', { card: first, by: 'us', answer: firstAnswer })).status === 200, 'team 1 lost de kaart opnieuw op');
assert((await call(1, 'POST', G + '/reopen', { card: first, at: seenAt })).status === 409, 'een oude tik op "terug in de flop" maakt het nieuwe oplossen niet ongedaan');
await inSync([first], 'na een oude tik');
assert((await call(0, 'POST', G + '/reopen', { card: first })).status === 200, 'terugzetten zonder tijdstip kan ook');
await inSync([], 'weer terug in de flop');

const posCard = flopNow([]).find(i => Answers.needsPosition(deck[i]));
if (posCard !== undefined) {
    const good = answerFor(deck[posCard], 0);
    assert((await call(0, 'POST', G + '/solve', { card: posCard, by: 'us', answer: { answer: good.answer } })).status === 400, 'antwoord op een positievraag zonder positie');
    assert((await call(0, 'POST', G + '/solve', { card: posCard, by: 'us', answer: { answer: good.answer, position: { lat: 3.72, lng: 51.05 } } })).status === 400, 'verwisselde positie');
}

// Een kaart die in de flop kwam door een kaart die later teruggezet werd, blijft opgelost
{
    const [p, q] = flopNow([]).filter(i => deck[i].phase === 1);
    const drawn = flopNow([p]).find(i => !flopNow([]).includes(i));
    assert((await call(0, 'POST', G + '/solve', { card: p, by: 'them' })).status === 200 && (await call(0, 'POST', G + '/solve', { card: drawn, by: 'them' })).status === 200, 'twee kaarten na elkaar oplossen');
    assert((await call(0, 'POST', G + '/reopen', { card: p })).status === 200, 'de eerste terugzetten');
    [x] = await inSync([drawn], 'na terugzetten van een oudere kaart');
    const flop = flopNow([drawn]);
    assert(flop.includes(p) && !flop.includes(drawn) && flop.filter(i => deck[i].phase === 1).length === 4, 'de teruggezette kaart ligt in de flop, de andere blijft opgelost');
    assert((await call(1, 'POST', G + '/solve', { card: q, by: 'us', answer: answerFor(deck[q], 1) })).status === 200, 'daarna gewoon verder spelen');
    await inSync([drawn, q], 'na verder spelen');
    assert((await call(0, 'POST', G + '/reopen', { card: drawn })).status === 200 && (await call(1, 'POST', G + '/reopen', { card: q })).status === 200, 'alles terug in de flop');
    await inSync([], 'terug bij het begin');
}

// --- Volledig spel: de teams zijn om beurten eerst tot de flop op is ---
// Afwisselend haalt het team dat eerst was de kaart uit de flop (met het antwoord erbij), of het andere
// team (dat net antwoordde in de chat), waarna het eerste team het antwoord invult.
const order = [];
const solvedBy = {};
let stuck = 0, turn = 0;
for (; stuck < 2 && turn < 200; turn++) {
    const asker = turn % 2, hider = 1 - asker;
    const copyable = order.filter(i => solvedBy[i] === hider && deck[i].answerType !== 'copyQuestion' && !order.some(j => solvedBy['copy' + j] === i));
    const index = flopNow(order).find(i => deck[i].answerType !== 'copyQuestion' || copyable.length);
    if (index === undefined) { stuck++; continue; }
    stuck = 0;
    const card = deck[index];
    const copy = card.answerType === 'copyQuestion' ? copyable[0] : undefined;
    const target = copy !== undefined ? deck[copy] : card;
    const expected = answerFor(target, asker);
    const answer = copy !== undefined ? { copy: { card: copy, ...expected } } : expected;

    if (Math.floor(turn / 2) % 2 === 0) {
        const solved = await call(asker, 'POST', G + '/solve', { card: index, by: 'us', answer });
        assert(solved.status === 200, `kaart ${index} oplossen (${target.answerType || 'taak'}): ${JSON.stringify(solved.data)}`);
    } else {
        const taken = await call(hider, 'POST', G + '/solve', { card: index, by: 'them', ...(copy !== undefined ? { copy } : {}) });
        assert(taken.status === 200, `kaart ${index} uit de flop halen: ${JSON.stringify(taken.data)}`);
        const waiting = (await state(asker)).solved.find(s => s.i === index);
        assert(waiting && waiting.by === 'us' && !('answer' in waiting) && waiting.copy === copy, 'het team dat eerst was ziet de kaart uit de flop, nog zonder antwoord');
        const late = await call(asker, 'POST', G + '/solve', { card: index, by: 'us', answer });
        assert(late.status === 200, `antwoord invullen voor kaart ${index}: ${JSON.stringify(late.data)}`);
    }
    order.push(index);
    solvedBy[index] = asker;
    if (copy !== undefined) solvedBy['copy' + index] = copy;

    const [mine, theirs] = [await state(asker), await state(hider)];
    const entry = mine.solved[mine.solved.length - 1], seen = theirs.solved[theirs.solved.length - 1];
    assert(same(mine.solved.map(s => s.i), order) && same(theirs.solved.map(s => s.i), order), 'beide teams hebben dezelfde opgeloste kaarten in dezelfde volgorde');
    assert(same(flopNow(mine.solved.map(s => s.i)), flopNow(order)) && same(flopNow(theirs.solved.map(s => s.i)), flopNow(order)), 'beide teams hebben dezelfde flop');
    assert(entry.i === index && entry.by === 'us' && seen.by === 'them', 'wie eerst was klopt voor beide teams');
    assert((entry.answer.answer ?? null) === (expected.answer ?? null), `het team dat eerst was krijgt zijn antwoord terug (${entry.answer.answer} / ${expected.answer})`);
    assert(!('answer' in seen) && same(Object.keys(seen).sort(), copy !== undefined ? ['at', 'by', 'copy', 'i'] : ['at', 'by', 'i']), 'het andere team ziet enkel dat de kaart opgelost is, niet wat er geantwoord werd');
    assert(entry.copy === copy && seen.copy === copy, 'welke vraag gekopieerd werd, weten beide teams');
    if (Answers.wijkFromPosition(target)) assert(entry.answer.wijk === getNeighborhoodAtLocation(SECRETS[asker].seeker.lat, SECRETS[asker].seeker.lng).name, 'de wijk van de positie komt mee terug');
}
const remaining = flopNow(order);
assert(remaining.every(i => deck[i].answerType === 'copyQuestion'), `alle kaarten zijn opgelost (over: ${remaining.length})`);
{
    const copier = order.find(i => deck[i].answerType === 'copyQuestion');
    if (copier !== undefined) {
        const copied = solvedBy['copy' + copier], asker = solvedBy[copier];
        assert((await call(0, 'POST', G + '/reopen', { card: copied })).status === 409, 'een gekopieerde vraag kan niet terug in de flop zolang de kopie bestaat');
        // Een antwoord op de museumkaart wordt altijd nagekeken tegen de gekopieerde vraag, ook als die er niet bij staat
        const nonsense = await call(asker, 'POST', G + '/solve', { card: copier, by: 'us', answer: { copy: { answer: 'Onzin' } } });
        if (Answers.asksQuestion(deck[copied])) assert(nonsense.status === 400, 'een antwoord dat niet bij de gekopieerde vraag past, wordt geweigerd');
        const kept = (await state(asker)).solved.find(s => s.i === copier);
        assert(kept.copy === copied && kept.answer.answer !== 'Onzin', 'het eerdere antwoord blijft staan');
    }
}

// --- Tijden, aanwezigheid en het zoekgebied ---
a = await state(0);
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
let b = await state(1);
assert(b.pct === 40 && !('pct' in b.opponent), 'elk team ziet enkel zijn eigen zoekgebied');

// --- Fiets gevonden: melden, ontkennen, intrekken, bevestigen ---
const near = { lat: SECRETS[1].bike.lat + 0.0001, lng: SECRETS[1].bike.lng };   // een tiental meter van de fiets van team 2
assert((await call(1, 'POST', G + '/confirm', {})).status === 409, 'bevestigen zonder melding kan niet');
const claimedFound = await call(0, 'POST', G + '/found', { position: near });
assert(claimedFound.status === 200 && Number.isFinite(claimedFound.data.found.us.at) && !('distance' in claimedFound.data.found.us), 'team 1 meldt dat het de fiets vond en krijgt geen afstand terug');
assert((await call(0, 'POST', G + '/found', { position: near })).status === 200, 'dezelfde melding nog eens sturen mag');
assert((await call(0, 'POST', G + '/confirm', {})).status === 409, 'je kan je eigen melding niet zelf bevestigen');
b = await state(1);
assert(b.found.them && b.found.them.distance > 5 && b.found.them.distance < 20 && !('position' in b.found.them), `team 2 ziet hoe ver hun gsm van zijn fiets staat (${b.found.them && b.found.them.distance} m), niet waar`);
assert((await call(1, 'POST', G + '/deny', {})).status === 200, 'team 2 ontkent');
a = await state(0);
assert(a.found.us === null && a.denied.length === 1 && a.ended === null, 'team 1 ziet dat er ontkend werd; het spel loopt verder');
assert((await call(1, 'POST', G + '/deny', {})).status === 409, 'twee keer ontkennen kan niet');
assert((await call(0, 'POST', G + '/found', {})).status === 200, 'melden zonder positie kan ook');
b = await state(1);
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
a = await state(0);
assert(a.ended.winner === 'us' && a.opponent.bike.lat === SECRETS[1].bike.lat && a.opponent.pct === 40 && a.found.us === null, 'team 1 ziet dat het won, en de fiets van team 2');
assert(same(a.solved.map(s => s.i), order) && a.solved.filter(s => s.by === 'them').every(s => !('answer' in s)), 'ook na het einde blijven de antwoorden van het andere team geheim');
const actions = [['solve', { card: remaining[0] ?? 0, by: 'them' }], ['reopen', { card: order[0] }], ['found', {}], ['unfound', {}], ['confirm', {}], ['deny', {}], ['bike', { location: SECRETS[0].bike, checklist: checklist(0) }]];
for (const [action, body] of actions) {
    assert((await call(0, 'POST', G + '/' + action, body)).status === 409, `na het einde kan "${action}" niet meer`);
}
assert((await call(0, 'POST', G + '/progress', { pct: 9 })).status === 200, 'het zoekgebied kan na het einde nog bijgewerkt worden');
b = (await call(1, 'GET', G + `/state?v=${b.v}`)).data;
assert(b.opponent && b.opponent.pct === 9, 'de eindstand van de tegenstander werkt bij');
const late = await call(0, 'POST', G + '/join', {});
assert(late.status === 200 && late.data.team === 0, 'een teamgenoot kan na het einde nog meedoen om de eindstand te zien');

console.log(`OK: ${checks} controles, ${order.length} kaarten opgelost in spel ${code}, beide flops altijd gelijk, geen enkel geheim gelekt.`);
