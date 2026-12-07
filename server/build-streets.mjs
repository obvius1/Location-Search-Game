// Maakt data/streets.json: de officiële straatnamen in het speelveld, voor de voorstellen bij
// "Straatnaam" in stap 3. Draai dit opnieuw als het speelveld verandert (GAME_RADIUS, het centrum)
// of om de lijst te verversen: npm run streets
//
// - De schrijfwijze komt uit het adressenregister van Vlaanderen (Basisregisters), per gemeente.
// - Waar een straat ligt, komt uit de wegsegmenten van Stad Gent en uit OpenStreetMap: een straat telt mee
//   als haar tracé ergens binnen het speelveld komt. Hun schrijfwijze wordt niet overgenomen (OpenStreetMap
//   heeft tikfouten als "Rooigemoaan"). Wat daar een naam heeft maar geen officiële straat is (bruggen,
//   parken, perrons, paadjes), valt zo vanzelf weg.
// - Eén uitzondering, in ON_SIGNS: waar de borden en de kaarten iets anders tonen dan het register, telt
//   wat de teams kunnen zien. Het script toont onderaan welke officiële namen niet zo op de kaart staan
//   (--all), zodat een nieuw geval opvalt.
// - Bij elke naam staat het tracé (in meters tegenover het centrum, elk punt als verschil met het vorige).
//   Daarmee stelt de app de straten bij de pin voor en merkt ze een straat op die ver van de pin ligt.

import { writeFileSync } from 'node:fs';
import { GAME_RADIUS, LOCATIONS, calculateDistance } from './engine.generated.js';

const TOWNS = ['Gent', 'Destelbergen', 'Merelbeke-Melle'];     // de gemeenten waar het speelveld in ligt; Gent gaat voor
const EDGE = 25;            // de middellijn van een straat mag net buiten het veld liggen: de stoep ligt er dan nog in
const DETAIL = 4;           // meter: bochten die minder afwijken, worden rechtgetrokken (kleiner bestand)
const REGISTER = 'https://api.basisregisters.vlaanderen.be/v2/straatnamen';
const SEGMENTS = 'https://data.stad.gent/api/explore/v2.1/catalog/datasets/wegsegmenten-gent/exports/json?select=straatnaam,geometry';
const OVERPASS = 'https://overpass-api.de/api/interpreter';
const NO_STREET = new Set(['platform', 'proposed', 'construction']);    // OpenStreetMap: perrons en wat nog niet bestaat
// De Coupure is officieel één straat (oneven huisnummers op de linkeroever, even op de rechter), maar op de
// borden en op elke kaart staat de oever erbij. Wie de fiets verstopt leest het bord, wie zoekt kijkt op de
// kaart: die naam telt, anders komen de teams op een ander aantal tekens uit.
const ON_SIGNS = { 'Coupure': ['Coupure Links', 'Coupure Rechts'] };

const center = LOCATIONS.center;
const reach = GAME_RADIUS + EDGE;
const tidy = (name) => String(name || '').replace(/\s+/g, ' ').trim();
const norm = (name) => tidy(name).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const loose = (name) => norm(name).replace(/[^\p{L}\p{N}]/gu, '');     // "Ter Luchte doorgang" = "Ter Luchtedoorgang"

async function getJson(url, options = {}) {
    for (let attempt = 0; ; attempt++) {
        try {
            const response = await fetch(url, { ...options, headers: { 'user-agent': 'street-list-builder/1.0', ...options.headers } });
            if (!response.ok) throw new Error(`${response.status} bij ${url}`);
            return await response.json();
        } catch (error) {
            if (attempt === 3) throw error;
            await new Promise(resolve => setTimeout(resolve, 2000 * (attempt + 1)));
        }
    }
}

// --- Welke straten komen in het speelveld? ---
// Meters per graad rond het centrum, met dezelfde afstandsmaat als het spel. Plat rekenen scheelt op
// deze schaal centimeters.
const perLat = calculateDistance(center.lat, center.lng, center.lat + 0.01, center.lng) * 100;
const perLng = calculateDistance(center.lat, center.lng, center.lat, center.lng + 0.01) * 100;

const flat = (line) => line.map(([lng, lat]) => [(lng - center.lng) * perLng, (lat - center.lat) * perLat]);

/** Kleinste afstand van het centrum tot een lijn van platte punten (meters) */
function distanceToCenter(points) {
    let best = Math.hypot(...points[0]);
    for (let i = 1; i < points.length; i++) {
        const [ax, ay] = points[i - 1], [bx, by] = points[i];
        const dx = bx - ax, dy = by - ay;
        const along = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
        best = Math.min(best, Math.hypot(ax + along * dx, ay + along * dy));
    }
    return best;
}

/** Punten weglaten die minder dan DETAIL van de rechte lijn afwijken (Douglas-Peucker) */
function simplify(points) {
    if (points.length < 3) return points;
    const [ax, ay] = points[0], [bx, by] = points[points.length - 1];
    const dx = bx - ax, dy = by - ay, length = Math.hypot(dx, dy) || 1;
    let worst = 0, at = 0;
    for (let i = 1; i < points.length - 1; i++) {
        const off = Math.abs((points[i][0] - ax) * dy - (points[i][1] - ay) * dx) / length;
        if (off > worst) { worst = off; at = i; }
    }
    if (worst <= DETAIL) return [points[0], points[points.length - 1]];
    return [...simplify(points.slice(0, at + 1)).slice(0, -1), ...simplify(points.slice(at))];
}

// naam -> { gent: komt uit de wegsegmenten van Gent, kinds: soorten weg op OpenStreetMap, lines: tracé per bron }
const located = new Map();
function seen(name, lines, gent, kind) {
    name = tidy(name);
    const inside = lines.filter(line => line.length).map(flat).filter(points => distanceToCenter(points) <= reach);
    if (!name || !inside.length) return;
    const where = located.get(name) || { gent: false, kinds: new Set(), lines: { gent: [], osm: [] } };
    if (gent) where.gent = true; else where.kinds.add(kind);
    where.lines[gent ? 'gent' : 'osm'].push(...inside);
    located.set(name, where);
}
for (const segment of await getJson(SEGMENTS)) {
    const shape = segment.geometry && segment.geometry.geometry;
    if (shape) seen(segment.straatnaam, shape.type === 'MultiLineString' ? shape.coordinates : [shape.coordinates], true);
}
const query = `[out:json][timeout:120];way[highway][name](around:${reach + 100},${center.lat},${center.lng});out tags geom;`;
const osm = await getJson(OVERPASS, { method: 'POST', body: new URLSearchParams({ data: query }) });
for (const way of osm.elements) {
    if (way.geometry && !NO_STREET.has(way.tags.highway)) seen(way.tags.name, [way.geometry.map(point => [point.lon, point.lat])], false, way.tags.highway);
}

// --- De officiële schrijfwijze ---
const byNorm = new Map(), byLoose = new Map();
const add = (map, key, entry) => map.set(key, [...(map.get(key) || []), entry]);
for (const town of TOWNS) {
    let url = `${REGISTER}?${new URLSearchParams({ gemeentenaam: town, status: 'inGebruik', limit: 500 })}`;
    while (url) {
        if (!url.startsWith(REGISTER)) throw new Error(`Onverwachte verwijzing: ${url}`);
        const page = await getJson(url, { headers: { accept: 'application/json' } });
        for (const street of page.straatnamen || []) {
            const name = tidy(street.straatnaam.geografischeNaam.spelling);
            add(byNorm, norm(name), { town, name });
            add(byLoose, loose(name), { town, name });
        }
        url = page.volgende;
    }
}

const chosen = new Map();       // genormaliseerde naam -> { town, name }: één schrijfwijze per naam
const traces = new Map();       // genormaliseerde naam -> alles wat de bronnen onder die naam tekenden
const leftOut = [];
for (const [name, where] of [...located].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const hits = byNorm.get(norm(name)) || byLoose.get(loose(name));
    if (!hits) { leftOut.push(name); continue; }
    // Een wegsegment van Gent is een Gentse straat; anders de eerste gemeente die de naam kent
    const hit = (where.gent && hits.find(h => h.town === 'Gent')) || hits[0];
    const key = norm(hit.name);
    if (!chosen.has(key) || (hit.town === 'Gent' && chosen.get(key).town !== 'Gent')) chosen.set(key, hit);
    const trace = traces.get(key) || { gent: [], osm: [] };
    trace.gent.push(...where.lines.gent);
    trace.osm.push(...where.lines.osm);
    traces.set(key, trace);
}

const names = new Set([...chosen.values()].map(hit => hit.name));
for (const [official, signs] of Object.entries(ON_SIGNS)) {
    if (!names.delete(official)) throw new Error(`ON_SIGNS: "${official}" staat niet (meer) in de lijst`);
    for (const sign of signs) {
        if (!located.has(sign)) throw new Error(`ON_SIGNS: "${sign}" staat niet (meer) op de kaart in het speelveld`);
        names.add(sign);
        traces.set(norm(sign), located.get(sign).lines);
    }
}

/** Het tracé van een straat: de lijnen van Stad Gent als die er zijn, anders die van OpenStreetMap */
function traceOf(name) {
    const trace = traces.get(norm(name));
    return (trace.gent.length ? trace.gent : trace.osm).map(points => {
        const rounded = simplify(points).map(([x, y]) => [Math.round(x), Math.round(y)]);
        return rounded.flatMap(([x, y], i) => (i ? [x - rounded[i - 1][0], y - rounded[i - 1][1]] : [x, y]));
    });
}
const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const streets = [...names].sort((a, b) => order(norm(a), norm(b)) || order(a, b));
const source = `Straatnamen: Basisregisters Vlaanderen (Digitaal Vlaanderen), stand ${new Date().toISOString().slice(0, 10)}. Ligging: Wegsegmenten Stad Gent en OpenStreetMap.`;
// Eén naam per regel: zo toont een diff welke straten erbij kwamen of wegvielen
const output = `{"source":${JSON.stringify(source)},\n"streets":[\n${streets.map(name => JSON.stringify([name, traceOf(name)])).join(',\n')}\n]}\n`;
writeFileSync(new URL('../data/streets.json', import.meta.url), output);

const perTown = TOWNS.map(town => `${town} ${[...chosen.values()].filter(hit => hit.town === town).length}`).join(', ');
console.log(`data/streets.json: ${streets.length} straatnamen (${perTown}), ${Math.round(output.length / 1024)} kB`);
// Controle: officiële namen die OpenStreetMap niet (zo) kent. Meestal parken en paadjes zonder naam op de
// kaart; staat er een gewone straat tussen, dan toont de kaart misschien een andere naam (zie ON_SIGNS).
const onMap = new Set([...located].filter(([, where]) => where.kinds.size).flatMap(([name]) => [norm(name), loose(name)]));
const notOnMap = streets.filter(name => !onMap.has(norm(name)) && !onMap.has(loose(name)));
const all = process.argv.includes('--all');
const list = (items) => (all ? ':\n  ' + items.join('\n  ') : ' (toon ze met --all)');
console.log(`${notOnMap.length} officiële namen staan niet zo op OpenStreetMap${list(notOnMap)}`);
console.log(`${leftOut.length} namen in het veld zijn geen officiële straat en staan er niet in${list(leftOut.map(name => `${name}  [${[...located.get(name).kinds].join(', ') || 'enkel Stad Gent'}]`))}`);
