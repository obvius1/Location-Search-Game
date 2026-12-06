// Antwoorden over een fiets: pure functies zonder opslag of scherm, alles komt binnen als argument.
// Gedeeld door de app (game.js) en de spelserver (server/): de app toont ermee wat je antwoordt over
// je eigen fiets, de server kijkt ermee na of een ingevuld antwoord bij de vraag past.

// Vragen waarbij de zoekers hun eigen positie meegeven
const POSITION_TYPES = ['distanceFromBike', 'positionNS', 'positionEW', 'sameNeighborhood', 'theftCompare'];
// Vragen die over de wijk van die positie gaan
const WIJK_FROM_POSITION = ['sameNeighborhood', 'theftCompare'];

const PHOTO_QUESTIONS = [
    [/links/i, 'naar links', 'links'],
    [/rechts/i, 'naar rechts', 'rechts'],
    [/voor|voren/i, 'naar voren', 'voren'],
    [/achter/i, 'naar achteren', 'achteren'],
    [/onder|beneden/i, 'naar beneden', 'beneden'],
    [/gebouw/i, 'van het dichtstbijzijnde gebouw', 'gebouw']
];

function formatMeters(m) {
    return m >= 1000 ? `${(m / 1000).toLocaleString('nl-BE', { maximumFractionDigits: 1 })} km` : `${Math.round(m)} m`;
}

function shortWijk(name) {
    return (name || '').split(' - ')[0];
}

/**
 * Antwoordknoppen voor vragen met twee vaste antwoorden
 */
function getAnswerButtonsForQuestion(question) {
    if (question.includes('Binnen of buiten R40')) return ['Binnen R40', 'Buiten R40'];
    if (question.includes('Noorden of zuiden')) return ['Noorden van Leie-Schelde', 'Zuiden van Leie-Schelde'];
    if (question.includes('Dichter bij Weba of IKEA')) return ['Dichter bij Weba', 'Dichter bij IKEA'];
    if (question.includes('Dampoort')) return ['Oosten van Dampoort', 'Westen van Dampoort'];
    if (question.includes('watersportbaan')) return ['Oosten van watersportbaan tip', 'Westen van watersportbaan tip'];
    if (question.includes('spoorlijn')) return ['Binnen 800m van spoorlijn', 'Buiten 800m van spoorlijn'];
    return ['Ja', 'Nee'];
}

const Answers = {
    /** Antwoordkeuzes voor een kaart (null = geen keuzes: taakkaart, wijk- of eliminatiekaart) */
    options(card) {
        switch (card.answerType) {
            case 'r40':
            case 'leie-schelde':
            case 'proximity':
            case 'dampoort':
            case 'watersportbaan':
            case 'bufferLine':
                return getAnswerButtonsForQuestion(card.question);
            case 'radiusProximity':
            case 'distanceFromBike':
            case 'SameOrAdjacentNeighborhood':
            case 'edgeDistance':
            case 'sameNeighborhood':
            case 'theftCompare':
                return ['Ja', 'Nee'];
            case 'positionNS':
                return ['Ten noorden', 'Ten zuiden'];
            case 'positionEW':
                return ['Ten oosten', 'Ten westen'];
            case 'FurthestDistance':
                return getPOIsByType(card.poiType || 'colruyts').map(p => p.name);
            default:
                return null;
        }
    },

    /** Moeten de zoekers hun positie meegeven bij deze vraag? */
    needsPosition(card) { return POSITION_TYPES.includes(card.answerType); },
    /** Gaat de vraag over de wijk van die positie? */
    wijkFromPosition(card) { return WIJK_FROM_POSITION.includes(card.answerType); },
    /** Kaart die zones oplevert zodra de tegenstander antwoordt */
    asksQuestion(card) { return card.requiresAnswer !== false && card.answerType !== 'copyQuestion'; },

    /** Wijken met meer fietsdiefstallen dan de gegeven wijk */
    wijkenWithMoreThefts(wijk) {
        const mine = BIKE_THEFTS[wijk];
        return Object.keys(BIKE_THEFTS).filter(n => BIKE_THEFTS[n] > mine);
    },

    /**
     * Wat je moet antwoorden over een fiets
     * @returns { kind, ... }: big (één antwoord), valid (lijst om uit te kiezen), distance / coords
     *          (positie van de zoekers nodig), wijk, elim, copy of text
     */
    hide(card, bike, checklist) {
        if (!bike) return { kind: 'text', text: 'Geen fietslocatie ingesteld.' };
        const checks = performAllChecks(bike.lat, bike.lng).checks;
        if (!checks) return { kind: 'text', text: 'De fiets staat buiten het speelveld.' };
        const near = (type) => getPOIsByType(type)
            .map(p => ({ name: p.name, d: calculateDistance(bike.lat, bike.lng, p.lat, p.lng) }))
            .sort((a, b) => a.d - b.d);

        switch (card.answerType) {
            case 'r40': return { kind: 'big', text: checks.r40.answer, why: checks.r40.inside ? 'Je fiets staat binnen de ring.' : 'Je fiets staat buiten de ring.' };
            case 'leie-schelde': return { kind: 'big', text: checks.leieSchelde.answer };
            case 'dampoort': return { kind: 'big', text: checks.dampoort.answer };
            case 'watersportbaan': return { kind: 'big', text: checks.watersportbaan.answer };
            case 'bufferLine': return { kind: 'big', text: checks.railwayBuffer.answer, tone: checks.railwayBuffer.inside ? 'yes' : 'no' };
            case 'proximity': {
                const w = checks.webaIkea;
                return { kind: 'big', text: w.answer, why: `Weba op ${formatMeters(w.distanceWeba)}, IKEA op ${formatMeters(w.distanceIkea)}.` };
            }
            case 'radiusProximity': {
                const [closest] = near(card.poiType);
                const yes = !!closest && closest.d <= card.radius;
                return { kind: 'big', text: yes ? 'Ja' : 'Nee', tone: yes ? 'yes' : 'no', why: closest ? `Dichtste: ${closest.name} op ${formatMeters(closest.d)}.` : '' };
            }
            case 'FurthestDistance': {
                const [closest, ...rest] = near(card.poiType || 'colruyts');
                return { kind: 'valid', label: 'Noem één van deze', valid: rest.map(p => [p.name, formatMeters(p.d)]), invalid: closest ? [[closest.name, `dichtste · ${formatMeters(closest.d)}`]] : [] };
            }
            case 'distanceFromBike': return { kind: 'distance', radius: card.radius };
            case 'SameOrAdjacentNeighborhood': return { kind: 'wijk' };
            case 'eliminateNeighborhood': return { kind: 'elim' };
            case 'copyQuestion': return { kind: 'copy' };
            case 'positionNS':
            case 'positionEW':
            case 'sameNeighborhood':
            case 'theftCompare':
                return { kind: 'coords' };
            case 'edgeDistance': {
                const toEdge = GAME_RADIUS - calculateDistance(LOCATIONS.center.lat, LOCATIONS.center.lng, bike.lat, bike.lng);
                const yes = toEdge < card.distance;
                return { kind: 'big', text: yes ? 'Ja' : 'Nee', tone: yes ? 'yes' : 'no', why: `Je fiets staat op ${formatMeters(Math.max(0, toEdge))} van de rand. De grens is ${formatMeters(card.distance)}.` };
            }
        }

        // Kaarten zonder vraag: antwoord uit de checklist
        const q = card.question || '';
        const notes = (checklist && checklist.notes) || {};
        if (/eenrichting/i.test(q)) return { kind: 'big', text: notes.eenrichting || '?', tone: notes.eenrichting === 'Ja' ? 'yes' : 'no', why: 'Zo ingevuld bij het verstoppen.' };
        if (/boom/i.test(q)) return { kind: 'big', text: notes.boom || '?', tone: notes.boom === 'Ja' ? 'yes' : 'no', why: 'Zo ingevuld bij het verstoppen.' };
        if (/straatnaam/i.test(q)) {
            const name = notes.straat || '';
            return { kind: 'big', text: `${name.length} tekens`, why: `“${name}”, spaties en leestekens meegeteld.` };
        }
        if (/foto/i.test(q)) {
            const photo = PHOTO_QUESTIONS.find(([re]) => re.test(q));
            return { kind: 'big', small: true, photo: true, text: `Stuur je foto ${photo ? photo[1] : ''}`.trim(), why: 'Die nam je bij het verstoppen. Je vindt hem in je galerij.' };
        }
        return { kind: 'text', task: true, text: 'Stuur het bewijs van de taak door.' };
    },

    /** Afstandsvraag: staat de fiets binnen de straal van hun positie? */
    distance(bike, position, radius) {
        const d = calculateDistance(position.lat, position.lng, bike.lat, bike.lng);
        return { yes: d <= radius, distance: d };
    },

    /**
     * Antwoord over de fiets op basis van de positie van de zoekers
     * @returns { text, tone, why } of { error }
     */
    position(card, bike, position) {
        switch (card.answerType) {
            case 'positionNS': {
                const north = bike.lat > position.lat;
                return { text: north ? 'Ten noorden' : 'Ten zuiden', why: `Je fiets ligt ${formatMeters(Math.abs(bike.lat - position.lat) * 111320)} ${north ? 'noordelijker' : 'zuidelijker'} dan hun positie.` };
            }
            case 'positionEW': {
                const east = bike.lng > position.lng;
                const d = Math.abs(bike.lng - position.lng) * 111320 * Math.cos(position.lat * Math.PI / 180);
                return { text: east ? 'Ten oosten' : 'Ten westen', why: `Je fiets ligt ${formatMeters(d)} ${east ? 'oostelijker' : 'westelijker'} dan hun positie.` };
            }
            case 'sameNeighborhood': {
                const theirs = getNeighborhoodAtLocation(position.lat, position.lng);
                const own = getNeighborhoodAtLocation(bike.lat, bike.lng);
                if (!theirs) return { error: 'Die positie ligt in geen enkele wijk.' };
                const yes = !!own && own.name === theirs.name;
                return { text: yes ? 'Ja' : 'Nee', tone: yes ? 'yes' : 'no', why: `Zij staan in ${theirs.name}, je fiets staat in ${own ? own.name : 'geen wijk'}.` };
            }
            case 'theftCompare': {
                const theirs = getNeighborhoodAtLocation(position.lat, position.lng);
                const own = getNeighborhoodAtLocation(bike.lat, bike.lng);
                if (!theirs || !own) return { error: 'Die positie of je fiets ligt in geen enkele wijk.' };
                const a = BIKE_THEFTS[own.name], b = BIKE_THEFTS[theirs.name];
                const yes = a > b;
                return { text: yes ? 'Ja' : 'Nee', tone: yes ? 'yes' : 'no', why: `${own.name}: ${a} fietsdiefstallen, ${theirs.name}: ${b} (2024).` };
            }
        }
        return { error: 'Onbekende vraag.' };
    },

    /** Wijkvraag: staat de fiets in die wijk of een buurwijk? */
    wijk(bike, wijk) {
        const own = getNeighborhoodAtLocation(bike.lat, bike.lng);
        const ownName = own ? own.name : null;
        return { yes: wijk === ownName || getAdjacentNeighborhoods(ownName || '').includes(wijk), own: ownName };
    },

    /** Eliminatievraag: welke van de 3 wijken mag geëlimineerd worden? */
    elim(bike, three) {
        const own = this.wijk(bike, three[0]).own;
        return { valid: three.filter(w => w !== own), own, ownInList: three.includes(own) };
    },

    /* ===== Voor de server en de tests: een antwoord nakijken en berekenen ===== */

    /**
     * Vingerafdruk van een deck. Verschilt die tussen app en server, dan heeft een van beide andere
     * kaarten (een toestel met een oude versie): kaartnummers zouden dan naar andere vragen wijzen.
     */
    deckSignature(deck) {
        let hash = 2166136261;
        for (const card of deck) {
            for (const ch of `${card.phase}|${card.answerType || ''}|${card.question}\n`) {
                hash = Math.imul(hash ^ ch.codePointAt(0), 16777619) >>> 0;
            }
        }
        return hash.toString(36);
    },

    /**
     * Klopt wat bij de vraag hoort (positie, wijk of 3 wijken van de zoekers)? Geeft een foutmelding of null.
     * @param payload - { position, wijk, three }
     */
    validatePayload(card, payload) {
        const p = payload || {};
        const isWijk = (name) => typeof name === 'string' && CITY_NEIGHBORHOODS.some(n => n.name === name);
        if (this.needsPosition(card)) {
            const pos = p.position;
            if (!pos || !Number.isFinite(pos.lat) || !Number.isFinite(pos.lng)) return 'Vul eerst je positie in.';
            // Ruim rond het speelveld: een verwisselde of foute positie geeft anders een onzinnige zone
            if (calculateDistance(pos.lat, pos.lng, LOCATIONS.center.lat, LOCATIONS.center.lng) > GAME_RADIUS + 20000) return 'Die positie ligt ver buiten Gent.';
            if (this.wijkFromPosition(card) && !getNeighborhoodAtLocation(pos.lat, pos.lng)) return 'Die positie ligt in geen enkele wijk.';
        }
        if (card.answerType === 'SameOrAdjacentNeighborhood' && !isWijk(p.wijk)) return 'Kies eerst de wijk waar jullie de taak afrondden.';
        if (card.answerType === 'eliminateNeighborhood') {
            const three = p.three;
            if (!Array.isArray(three) || three.length !== 3 || new Set(three).size !== 3 || !three.every(isWijk)) return 'Kies 3 verschillende wijken.';
        }
        return null;
    },

    /**
     * Moet het team van de fiets zelf iets kiezen? Geeft de geldige keuzes, of null als het antwoord vastligt.
     * (choices en resolve gebruiken enkel de tests nog: zij spelen het team dat antwoordt in de chat.)
     */
    choices(card, bike, payload) {
        if (card.answerType === 'FurthestDistance') return this.hide(card, bike, null).valid.map(v => v[0]);
        if (card.answerType === 'eliminateNeighborhood') return this.elim(bike, payload.three).valid;
        return null;
    },

    /**
     * Het antwoord op een vraag, in de vorm waarin de app het bewaart ({ answer, position, wijk, three }).
     * @param choice - de keuze van het team van de fiets, bij vragen met choices()
     * @returns { answer: {...} } of { error }
     */
    resolve(card, bike, checklist, payload, choice) {
        const p = payload || {};
        const invalid = this.validatePayload(card, p);
        if (invalid) return { error: invalid };
        const options = this.choices(card, bike, p);
        if (options) {
            if (!options.includes(choice)) return { error: 'Kies één van de geldige antwoorden.' };
            return { answer: card.answerType === 'eliminateNeighborhood' ? { answer: choice, three: [...p.three] } : { answer: choice } };
        }
        const position = p.position ? { lat: p.position.lat, lng: p.position.lng } : undefined;
        switch (card.answerType) {
            case 'distanceFromBike':
                return { answer: { answer: this.distance(bike, position, card.radius).yes ? 'Ja' : 'Nee', position } };
            case 'positionNS':
            case 'positionEW':
            case 'sameNeighborhood':
            case 'theftCompare': {
                const r = this.position(card, bike, position);
                if (r.error) return { error: r.error };
                const answer = { answer: r.text, position };
                if (this.wijkFromPosition(card)) answer.wijk = getNeighborhoodAtLocation(position.lat, position.lng).name;
                return { answer };
            }
            case 'SameOrAdjacentNeighborhood':
                return { answer: { answer: this.wijk(bike, p.wijk).yes ? 'Ja' : 'Nee', wijk: p.wijk } };
        }
        const info = this.hide(card, bike, checklist);
        if (info.task) return { answer: {} };   // enkel een taak, geen vraag: er valt niets te antwoorden
        if (info.kind !== 'big') return { error: info.text || 'Deze vraag kan niet beantwoord worden.' };
        // Foto's gaan via de chat: daar is geen antwoord om door te geven
        return { answer: info.photo ? {} : { answer: info.text } };
    }
};
