// Enkel voor de tests: het antwoord dat een team in de chat zou geven, berekend uit zijn fiets.
// De app en de server doen dit niet: daar gaan vragen en antwoorden via de chat tussen de teams.

import { Answers, getNeighborhoodAtLocation } from './engine.generated.js';

/** Moet het team van de fiets zelf iets kiezen? Geeft de geldige keuzes, of null als het antwoord vastligt. */
export function choices(card, bike, payload) {
    if (card.answerType === 'FurthestDistance') return Answers.hide(card, bike, null).valid.map(v => v[0]);
    if (card.answerType === 'eliminateNeighborhood') return Answers.elim(bike, payload.three).valid;
    return null;
}

/**
 * Het antwoord op een vraag, in de vorm waarin de app het bewaart ({ answer, position, wijk, three }).
 * @param payload - wat de zoekers meesturen: { position, wijk, three }
 * @param choice - de keuze van het team van de fiets, bij vragen met choices()
 * @returns { answer: {...} } of { error }
 */
export function resolve(card, bike, checklist, payload, choice) {
    const p = payload || {};
    const invalid = Answers.validatePayload(card, p);
    if (invalid) return { error: invalid };
    const options = choices(card, bike, p);
    if (options) {
        if (!options.includes(choice)) return { error: 'Kies één van de geldige antwoorden.' };
        return { answer: card.answerType === 'eliminateNeighborhood' ? { answer: choice, three: [...p.three] } : { answer: choice } };
    }
    const position = p.position ? { lat: p.position.lat, lng: p.position.lng } : undefined;
    switch (card.answerType) {
        case 'distanceFromBike':
            return { answer: { answer: Answers.distance(bike, position, card.radius).yes ? 'Ja' : 'Nee', position } };
        case 'positionNS':
        case 'positionEW':
        case 'sameNeighborhood':
        case 'theftCompare': {
            const r = Answers.position(card, bike, position);
            if (r.error) return { error: r.error };
            const answer = { answer: r.text, position };
            if (Answers.wijkFromPosition(card)) answer.wijk = getNeighborhoodAtLocation(position.lat, position.lng).name;
            return { answer };
        }
        case 'SameOrAdjacentNeighborhood':
            return { answer: { answer: Answers.wijk(bike, p.wijk).yes ? 'Ja' : 'Nee', wijk: p.wijk } };
    }
    const info = Answers.hide(card, bike, checklist);
    if (info.kind !== 'big') return info.task ? { answer: {} } : { error: info.text || 'Deze vraag kan niet beantwoord worden.' };
    // Foto's gaan via de chat: daar is geen antwoord om door te geven
    return { answer: info.photo ? {} : { answer: info.text } };
}
