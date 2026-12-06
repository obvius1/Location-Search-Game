// Maakt server/engine.generated.js: de spelcode van de app (geoUtils, cards, answers) en de
// databestanden, samen als één module voor de server. Zo rekent de server met exact dezelfde
// code en data als de app. Draait vanzelf voor `wrangler dev` en `wrangler deploy`.

import { readFileSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const json = (path) => JSON.stringify(JSON.parse(read(path)));

const sources = ['geoUtils.js', 'cards.js', 'answers.js']
    .map(file => `// ---- ${file} ----\n${read(file)}`)
    .join('\n');

const output = `// GEGENEREERD door server/build.mjs. Niet met de hand aanpassen.
${sources}
// ---- data ----
setGeoData(${json('data/geo-data.json')});
setRailwayData(${json('data/Oostende-Antwerpen-Spoorlijn.geojson')}, ${json('data/Oostende-Antwerpen-Spoorlijn-Buffer.geojson')});
setNeighborhoods(${json('data/stadswijken-gent.geojson')});
GAME_CARDS = ${json('data/cards.json')};

export { Answers, CardManager, GAME_CARDS, CITY_NEIGHBORHOODS, LOCATIONS, GAME_RADIUS, calculateDistance, isWithinGameZone, getNeighborhoodAtLocation };
`;

writeFileSync(new URL('server/engine.generated.js', root), output);
console.log(`server/engine.generated.js: ${Math.round(output.length / 1024)} kB`);
