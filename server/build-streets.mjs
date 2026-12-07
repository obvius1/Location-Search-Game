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

import { writeFileSync } from 'node:fs';
import { GAME_RADIUS, LOCATIONS, calculateDistance } from './engine.generated.js';

const TOWNS = ['Gent', 'Destelbergen', 'Merelbeke-Melle'];     // de gemeenten waar het speelveld in ligt; Gent gaat voor
const EDGE = 25;            // de middellijn van een straat mag net buiten het veld liggen: de stoep ligt er dan nog in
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

/** Kleinste afstand van het centrum tot een lijn van [lng, lat]-punten */
function distanceToCenter(line) {
    const points = line.map(([lng, lat]) => [(lng - center.lng) * perLng, (lat - center.lat) * perLat]);
    let best = Math.hypot(...points[0]);
    for (let i = 1; i < points.length; i++) {
        const [ax, ay] = points[i - 1], [bx, by] = points[i];
        const dx = bx - ax, dy = by - ay;
        const along = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
        best = Math.min(best, Math.hypot(ax + along * dx, ay + along * dy));
    }
    return best;
}

const located = new Map();      // naam -> { gent: komt uit de wegsegmenten van Gent, kinds: soorten weg op OpenStreetMap }
function seen(name, lines, gent, kind) {
    name = tidy(name);
    if (!name || !lines.some(line => line.length && distanceToCenter(line) <= reach)) return;
    const where = located.get(name) || { gent: false, kinds: new Set() };
    if (gent) where.gent = true; else where.kinds.add(kind);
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
const leftOut = [];
for (const [name, where] of [...located].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const hits = byNorm.get(norm(name)) || byLoose.get(loose(name));
    if (!hits) { leftOut.push(name); continue; }
    // Een wegsegment van Gent is een Gentse straat; anders de eerste gemeente die de naam kent
    const hit = (where.gent && hits.find(h => h.town === 'Gent')) || hits[0];
    const key = norm(hit.name);
    if (!chosen.has(key) || (hit.town === 'Gent' && chosen.get(key).town !== 'Gent')) chosen.set(key, hit);
}

const names = new Set([...chosen.values()].map(hit => hit.name));
for (const [official, signs] of Object.entries(ON_SIGNS)) {
    if (!names.delete(official)) throw new Error(`ON_SIGNS: "${official}" staat niet (meer) in de lijst`);
    for (const sign of signs) {
        if (!located.has(sign)) throw new Error(`ON_SIGNS: "${sign}" staat niet (meer) op de kaart in het speelveld`);
        names.add(sign);
    }
}
const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const streets = [...names].sort((a, b) => order(norm(a), norm(b)) || order(a, b));
const source = `Straatnamen: Basisregisters Vlaanderen (Digitaal Vlaanderen), stand ${new Date().toISOString().slice(0, 10)}. Ligging: Wegsegmenten Stad Gent en OpenStreetMap.`;
// Eén naam per regel: zo toont een diff welke straten erbij kwamen of wegvielen
const output = `{"source":${JSON.stringify(source)},\n"streets":[\n${streets.map(name => JSON.stringify(name)).join(',\n')}\n]}\n`;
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
