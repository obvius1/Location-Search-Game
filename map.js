// Kaartmodule voor Gent Location Game: Leaflet-kaart, uitgesloten zones,
// context per kaart, eigen fiets en live locatie

let map = null;
let gameZoneCircle = null;
let inverseMask = null;
let railwayLine = null;
let railwayBuffer = null;
let poiMarkers = {};             // vaste POI-markers (Dampoort, Weba, ...), enkel zichtbaar als context
let contextLayers = [];          // lagen die de geopende kaart uitleggen
let contextFocus = null;          // gebied waarop de kaartcontext inzoomt
let neighborhoodLayers = [];
let exclusionLayers = [];
let mergedExclusion = null;      // polygon-clipping MultiPolygon van alle uitgesloten zones (voor het %)
let bikeMarker = null;           // eigen fiets
let opponentBikeMarker = null;   // fiets van de tegenstander, pas zichtbaar als het spel gedaan is
let pinMarker = null;            // nagekeken coördinaten
let liveMarker = null;
let liveAccuracyCircle = null;
let liveWatchId = null;
let liveTrackingEnabled = false;
let currentLiveLat = null;
let currentLiveLng = null;

// De UI luistert hiernaar om de status op de kaart bij te werken
function onMapStateChanged() {
    if (typeof UI !== 'undefined') UI.refreshMapStatus();
}

// Markers als ingebouwde SVG: geen afbeeldingen van elders nodig, dus ook offline zichtbaar
const PIN_COLORS = { red: '#CB2B3E', blue: '#2A81CB', green: '#2AAD27', black: '#3D3D3D', orange: '#E8730C' };
const MARKER_ICON = (color) => L.icon({
    iconUrl: 'data:image/svg+xml,' + encodeURIComponent(
        `<svg xmlns="http://www.w3.org/2000/svg" width="50" height="82" viewBox="0 0 25 41">` +
        `<path d="M12.5 .75C6 .75 .75 6 .75 12.5c0 9 11.75 27.5 11.75 27.5S24.25 21.5 24.25 12.5C24.25 6 19 .75 12.5 .75z" fill="${PIN_COLORS[color]}" stroke="#fff" stroke-width="1.5"/>` +
        `<circle cx="12.5" cy="12.5" r="4.5" fill="#fff"/></svg>`),
    iconSize: [25, 41],
    iconAnchor: [12, 41],
    popupAnchor: [1, -34]
});

/**
 * Initialiseert de Leaflet kaart met speelveld
 */
function initializeMap() {
    map = L.map('map', { zoomControl: false }).setView([LOCATIONS.center.lat, LOCATIONS.center.lng], 13);
    L.control.zoom({ position: 'bottomright' }).addTo(map);

    // Custom pane voor exclusion zones met lage z-index
    map.createPane('exclusionPane');
    map.getPane('exclusionPane').style.zIndex = 350; // Onder overlayPane (400)

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '© OpenStreetMap contributors',
        maxZoom: 19,
        crossOrigin: true   // zo kan de service worker de tegels bewaren voor offline
    }).addTo(map);

    // Markeer de WEC (centrum)
    L.marker([LOCATIONS.center.lat, LOCATIONS.center.lng], { icon: MARKER_ICON('red') })
        .addTo(map).bindPopup('<b>WEC</b><br>Centrum van het speelveld');

    // Speelveldgrootte in teksten, afgeleid van GAME_RADIUS (bv. 3500 → "3,5")
    const gameRadiusKm = (GAME_RADIUS / 1000).toLocaleString('nl-BE');
    document.querySelectorAll('.game-radius-km').forEach(el => { el.textContent = gameRadiusKm; });

    // Speelveldgrens
    gameZoneCircle = L.circle([LOCATIONS.center.lat, LOCATIONS.center.lng], {
        color: '#111417',
        fillColor: 'transparent',
        fillOpacity: 0,
        radius: GAME_RADIUS,
        weight: 2,
        interactive: false
    }).addTo(map);

    // Inverse mask: alles buiten het speelveld wordt grijs
    const outerRing = [[52, 2], [52, 5], [50, 5], [50, 2]];
    const circlePoints = getCirclePoints(LOCATIONS.center.lat, LOCATIONS.center.lng, GAME_RADIUS, 360 / 64);
    inverseMask = L.polygon([outerRing, circlePoints], {
        color: 'transparent',
        fillColor: '#000000',
        fillOpacity: 0.35,
        weight: 0,
        interactive: false,
        pane: 'overlayPane'
    }).addTo(map);

    // R40 ring en Leie-Schelde lijn (altijd zichtbaar, rustig)
    L.polygon(R40_POLYGON.map(p => [p.lat, p.lng]), {
        color: '#C48A00', fill: false, weight: 2, opacity: 0.8, interactive: false
    }).addTo(map);
    if (LEIE_SCHELDE_LINE.length > 0) {
        L.polyline(LEIE_SCHELDE_LINE.map(p => [p.lat, p.lng]), {
            color: '#2A6FAE', weight: 3, opacity: 0.7, interactive: false
        }).addTo(map);
    }

    // Spoorlijn + buffer: enkel als context
    if (RAILWAY_LINE.length > 0) {
        railwayLine = L.polyline(RAILWAY_LINE.map(p => [p.lat, p.lng]), {
            color: '#111417', weight: 4, opacity: 0.85, interactive: false
        });
    }
    if (RAILWAY_BUFFER.length > 0) {
        railwayBuffer = L.polygon(RAILWAY_BUFFER.map(p => [p.lat, p.lng]), {
            color: '#2A6FAE', fillColor: '#2A6FAE', fillOpacity: 0.25, weight: 2, dashArray: '8, 6', interactive: false
        });
    }

    // Vaste POI's (enkel zichtbaar als context bij een kaart)
    poiMarkers.dampoort = L.marker([LOCATIONS.dampoort.lat, LOCATIONS.dampoort.lng], { icon: MARKER_ICON('blue') }).bindTooltip('Station Dampoort', { permanent: true, direction: 'top', offset: [0, -36] });
    poiMarkers.watersportbaan = L.marker([LOCATIONS.watersportbaan_tip.lat, LOCATIONS.watersportbaan_tip.lng], { icon: MARKER_ICON('blue') }).bindTooltip('Tip watersportbaan', { permanent: true, direction: 'top', offset: [0, -36] });
    poiMarkers.weba = L.marker([LOCATIONS.weba.lat, LOCATIONS.weba.lng], { icon: MARKER_ICON('blue') }).bindTooltip('Weba', { permanent: true, direction: 'top', offset: [0, -36] });
    poiMarkers.ikea = L.marker([LOCATIONS.ikea.lat, LOCATIONS.ikea.lng], { icon: MARKER_ICON('blue') }).bindTooltip('IKEA', { permanent: true, direction: 'top', offset: [0, -36] });

    L.control.scale({ position: 'bottomleft', imperial: false }).addTo(map);
}

/**
 * Zoom zodat het speelveld past in het zichtbare deel (boven een eventueel onderblad)
 */
function fitToField(bottomPadding = 0) {
    if (!map || !gameZoneCircle) return;
    map.invalidateSize();
    map.fitBounds(gameZoneCircle.getBounds(), { paddingTopLeft: [12, 12], paddingBottomRight: [12, 12 + bottomPadding], animate: false });
}

/**
 * Zoom in op waar de getoonde kaartcontext over gaat (anders het hele speelveld)
 */
function fitToContext(bottomPadding = 0) {
    if (!map || !gameZoneCircle) return;
    if (!contextFocus) { fitToField(bottomPadding); return; }
    map.invalidateSize();
    // Nooit verder uitzoomen dan het speelveld: beperk het gebied tot het veld
    const field = gameZoneCircle.getBounds().pad(0.05);
    const focus = L.latLngBounds(
        [Math.max(contextFocus.getSouth(), field.getSouth()), Math.max(contextFocus.getWest(), field.getWest())],
        [Math.min(contextFocus.getNorth(), field.getNorth()), Math.min(contextFocus.getEast(), field.getEast())]
    );
    map.fitBounds(focus, { paddingTopLeft: [24, 24], paddingBottomRight: [24, 24 + bottomPadding], animate: false, maxZoom: 16 });
}

/**
 * Centreer op een punt in het zichtbare deel (boven een eventueel onderblad)
 */
function centerOn(latlng, zoom, bottomPadding = 0) {
    map.invalidateSize();
    map.setView(latlng, zoom, { animate: false });
    map.panBy([0, bottomPadding / 2], { animate: false });
}

/* ===== Eigen fiets en pin ===== */

/**
 * Toon de eigen fiets (of verberg ze); draggable tijdens het instellen van de locatie
 */
function setBikeMarker(location, { visible, draggable = false, onDrag = null, label = null } = {}) {
    if (bikeMarker) { map.removeLayer(bikeMarker); bikeMarker = null; }
    if (!location || !visible) return null;
    bikeMarker = L.marker([location.lat, location.lng], { icon: MARKER_ICON('green'), draggable }).addTo(map);
    if (onDrag) bikeMarker.on('dragend', () => onDrag(bikeMarker.getLatLng()));
    if (label) bikeMarker.bindTooltip(label, BIKE_LABEL);
    return bikeMarker;
}

const BIKE_LABEL = { permanent: true, direction: 'top', offset: [0, -40], className: 'bike-label' };

/**
 * Toon (of wis) de fiets van de tegenstander
 */
function setOpponentBikeMarker(location, label) {
    if (opponentBikeMarker) { map.removeLayer(opponentBikeMarker); opponentBikeMarker = null; }
    if (!location) return;
    opponentBikeMarker = L.marker([location.lat, location.lng], { icon: MARKER_ICON('orange') }).addTo(map).bindTooltip(label, BIKE_LABEL);
}

/**
 * Zoom zodat alle gegeven punten in beeld zijn (boven een eventueel onderblad)
 */
function fitToPoints(points, bottomPadding = 0) {
    if (!map || !points.length) return;
    map.invalidateSize();
    map.fitBounds(L.latLngBounds(points.map(p => [p.lat, p.lng])), { paddingTopLeft: [48, 72], paddingBottomRight: [48, 24 + bottomPadding], animate: false, maxZoom: 16 });
}

/**
 * Zet (of wis) een pin op nagekeken coördinaten
 */
function setPinMarker(location) {
    if (pinMarker) { map.removeLayer(pinMarker); pinMarker = null; }
    if (!location) return;
    pinMarker = L.marker([location.lat, location.lng], { icon: MARKER_ICON('black') }).addTo(map);
}

/* ===== Context per kaart ===== */

function sideLabel(lat, lng, text) {
    return L.marker([lat, lng], {
        interactive: false,
        icon: L.divIcon({ className: 'map-side-label', html: `<span>${text}</span>`, iconSize: [120, 30], iconAnchor: [60, 15] })
    });
}

/**
 * Verwijder de context van de vorige kaart
 */
function clearCardContext() {
    contextLayers.forEach(layer => map.removeLayer(layer));
    contextLayers = [];
    contextFocus = null;
    hideNeighborhoods();
}

/**
 * Toon op de kaart waar een vraag over gaat
 * @param {Object} card - de kaart (of de gekopieerde kaart)
 * @param {Object} extra - { wijk, three, position } voor wijk- en afstandsvragen
 */
function showCardContext(card, extra = {}) {
    clearCardContext();
    if (!card || !map) return;
    const add = (layer) => { layer.addTo(map); contextLayers.push(layer); return layer; };
    const focus = (bounds) => { contextFocus = contextFocus ? contextFocus.extend(bounds) : L.latLngBounds(bounds.getSouthWest(), bounds.getNorthEast()); };
    const c = LOCATIONS.center;
    const lngOffset = 0.025;

    switch (card.answerType) {
        case 'r40': {
            const ring = add(L.polygon(R40_POLYGON.map(p => [p.lat, p.lng]), { color: '#111417', weight: 5, fill: false, interactive: false }));
            const b = ring.getBounds();
            focus(b.pad(0.35));
            // Labels net onder de WEC-marker binnen de ring, en net boven de ring erbuiten
            add(sideLabel(c.lat - 0.0028, c.lng, 'binnen'));
            add(sideLabel(b.getNorth() + (b.getNorth() - b.getSouth()) * 0.12, b.getCenter().lng, 'buiten'));
            break;
        }
        case 'leie-schelde':
            add(L.polyline(LEIE_SCHELDE_LINE.map(p => [p.lat, p.lng]), { color: '#2A6FAE', weight: 7, interactive: false }));
            add(sideLabel(c.lat + 0.02, c.lng - 0.02, 'noorden'));
            add(sideLabel(c.lat - 0.02, c.lng + 0.02, 'zuiden'));
            break;
        case 'dampoort':
        case 'watersportbaan': {
            const loc = card.answerType === 'dampoort' ? LOCATIONS.dampoort : LOCATIONS.watersportbaan_tip;
            add(L.polyline([[51.12, loc.lng], [50.98, loc.lng]], { color: '#111417', weight: 4, dashArray: '12, 8', interactive: false }));
            add(poiMarkers[card.answerType]);
            add(sideLabel(c.lat, loc.lng - lngOffset, 'westen'));
            add(sideLabel(c.lat, loc.lng + lngOffset, 'oosten'));
            break;
        }
        case 'proximity': {
            const w = LOCATIONS.weba, i = LOCATIONS.ikea;
            add(poiMarkers.weba); add(poiMarkers.ikea);
            // Middelloodlijn tussen Weba en IKEA: punten die even ver van beide liggen
            const mid = [(w.lat + i.lat) / 2, (w.lng + i.lng) / 2];
            const dx = (i.lng - w.lng) * Math.cos(c.lat * Math.PI / 180), dy = i.lat - w.lat;
            const len = 0.06;
            const perp = [dx / Math.hypot(dx, dy) * len, -dy / Math.hypot(dx, dy) * len / Math.cos(c.lat * Math.PI / 180)];
            add(L.polyline([[mid[0] - perp[0], mid[1] - perp[1]], [mid[0] + perp[0], mid[1] + perp[1]]], { color: '#111417', weight: 4, dashArray: '12, 8', interactive: false }));
            break;
        }
        case 'bufferLine':
            if (railwayBuffer) add(railwayBuffer);
            if (railwayLine) add(railwayLine);
            break;
        case 'radiusProximity':
        case 'FurthestDistance':
            if (card.answerType === 'FurthestDistance') {
                // Grenzen tussen de gebieden: binnen elk gebied is die plek de dichtste
                const pois = getPOIsByType(card.poiType);
                pois.forEach(poi => {
                    const cell = voronoiCell(pois, poi);
                    if (cell) add(L.polygon([cell], { color: '#111417', weight: 2.5, dashArray: '10, 7', fill: false, interactive: false }));
                });
            }
            getPOIsByType(card.poiType).forEach(poi => {
                add(L.circleMarker([poi.lat, poi.lng], { radius: 6, color: '#ffffff', weight: 2, fillColor: '#111417', fillOpacity: 1 })
                    .bindTooltip(poi.name, { permanent: card.answerType === 'FurthestDistance', direction: 'top' }));
                if (card.answerType === 'radiusProximity' && card.radius) {
                    add(L.circle([poi.lat, poi.lng], { radius: card.radius, color: '#111417', weight: 2, fill: false, dashArray: '8, 6', interactive: false }));
                }
            });
            break;
        case 'distanceFromBike': {
            const pos = extra.position !== undefined ? extra.position : (currentLiveLat ? { lat: currentLiveLat, lng: currentLiveLng } : null);
            if (pos && card.radius) {
                const circle = add(L.circle([pos.lat, pos.lng], { radius: card.radius, color: '#2A6FAE', weight: 3, fillColor: '#2A6FAE', fillOpacity: 0.08, dashArray: '10, 6', interactive: false }));
                focus(circle.getBounds().pad(0.1));
            }
            break;
        }
        case 'positionNS':
        case 'positionEW': {
            const pos = extra.position !== undefined ? extra.position : (currentLiveLat ? { lat: currentLiveLat, lng: currentLiveLng } : null);
            if (!pos) break;
            add(L.circleMarker([pos.lat, pos.lng], { radius: 7, color: '#ffffff', weight: 2, fillColor: '#2A6FAE', fillOpacity: 1, interactive: false }));
            if (card.answerType === 'positionNS') {
                add(L.polyline([[pos.lat, 3.55], [pos.lat, 3.90]], { color: '#111417', weight: 4, dashArray: '12, 8', interactive: false }));
                add(sideLabel(pos.lat + 0.012, c.lng, 'noorden'));
                add(sideLabel(pos.lat - 0.012, c.lng, 'zuiden'));
            } else {
                add(L.polyline([[51.15, pos.lng], [50.95, pos.lng]], { color: '#111417', weight: 4, dashArray: '12, 8', interactive: false }));
                add(sideLabel(c.lat, pos.lng - lngOffset, 'westen'));
                add(sideLabel(c.lat, pos.lng + lngOffset, 'oosten'));
            }
            break;
        }
        case 'edgeDistance': {
            const inner = Math.max(0, GAME_RADIUS - (card.distance || 0));
            add(L.circle([c.lat, c.lng], { radius: inner, color: '#111417', weight: 3, dashArray: '10, 7', fill: false, interactive: false }));
            const ringLat = c.lat + (GAME_RADIUS - (card.distance || 0) / 2) / 111320;
            add(sideLabel(ringLat, c.lng, 'rand'));
            add(sideLabel(c.lat - 0.006, c.lng, 'midden'));
            break;
        }
        case 'sameNeighborhood':
        case 'theftCompare': {
            const pos = extra.position !== undefined ? extra.position : (currentLiveLat ? { lat: currentLiveLat, lng: currentLiveLng } : null);
            const here = pos ? getNeighborhoodAtLocation(pos.lat, pos.lng) : null;
            if (here) {
                // Bij fietsdiefstallen: wijken met meer diefstallen dan de jouwe vallen op
                const more = card.answerType === 'theftCompare' ? Game.wijkenWithMoreThefts(here.name) : [];
                drawNeighborhoods({ main: [here.name], adjacent: more, thefts: card.answerType === 'theftCompare' });
                // Bij de wijkvraag inzoomen op de wijk; bij fietsdiefstallen het hele veld tonen
                if (card.answerType === 'sameNeighborhood') neighborhoodBounds([here.name]).forEach(focus);
                add(L.circleMarker([pos.lat, pos.lng], { radius: 7, color: '#ffffff', weight: 2, fillColor: '#2A6FAE', fillOpacity: 1, interactive: false }));
            } else {
                drawNeighborhoods({ main: [], adjacent: [], thefts: card.answerType === 'theftCompare' });
            }
            break;
        }
        case 'SameOrAdjacentNeighborhood': {
            const wijk = extra.wijk;
            const adjacent = wijk ? getAdjacentNeighborhoods(wijk) : [];
            drawNeighborhoods({ main: wijk ? [wijk] : [], adjacent });
            neighborhoodBounds([wijk, ...adjacent]).forEach(focus);
            break;
        }
        case 'eliminateNeighborhood':
            drawNeighborhoods({ main: extra.three || [], adjacent: [] });
            neighborhoodBounds(extra.three || []).forEach(focus);
            break;
    }
}

/**
 * Tekent alle stadswijken; de gekozen wijken (main) en buurwijken (adjacent) vallen op.
 * Met thefts krijgt elke wijk zijn naam en het aantal fietsdiefstallen.
 */
function drawNeighborhoods({ main = [], adjacent = [], thefts = false } = {}) {
    hideNeighborhoods();
    CITY_NEIGHBORHOODS.forEach(neighborhood => {
        const isMain = main.includes(neighborhood.name);
        const isAdjacent = adjacent.includes(neighborhood.name);
        const polygon = L.polygon(neighborhood.polygon.map(p => [p.lat, p.lng]), {
            color: '#111417',
            weight: isMain ? 4 : isAdjacent ? 2 : 1.5,
            opacity: isMain || isAdjacent ? 0.9 : 0.5,
            fillColor: isMain ? '#111417' : '#2A6FAE',
            fillOpacity: isMain ? 0.25 : isAdjacent ? 0.4 : 0,
            interactive: false
        }).addTo(map);
        neighborhoodLayers.push(polygon);
        if (isMain || main.length === 0 || thefts) {
            const name = neighborhood.name.split(' - ')[0];
            const html = thefts ? `${name}<br><span class="theft-count">${BIKE_THEFTS[neighborhood.name] ?? '?'}</span>` : name;
            const label = L.marker(labelPoint(neighborhood), {
                interactive: false,
                icon: L.divIcon({ className: 'neighborhood-label', html: `<div class="neighborhood-label-text">${html}</div>`, iconSize: [120, thefts ? 34 : 20] })
            }).addTo(map);
            neighborhoodLayers.push(label);
        }
    });
}

/**
 * Punt dat het verst van de rand van de wijk ligt (in plaats van het midden van de omhullende rechthoek,
 * dat bij grillige wijken naast of op de rand valt). Wordt per wijk één keer berekend.
 */
function labelPoint(neighborhood) {
    if (neighborhood.labelPoint) return neighborhood.labelPoint;
    const k = Math.cos(neighborhood.polygon[0].lat * Math.PI / 180);
    // Voor de snelheid met hoogstens ~120 hoekpunten rekenen; voor een label volstaat dat ruim
    const step = Math.ceil(neighborhood.polygon.length / 120);
    const pts = neighborhood.polygon.filter((_, i) => i % step === 0).map(p => [p.lng * k, p.lat]);
    const inside = (x, y) => {
        let res = false;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
            const [xi, yi] = pts[i], [xj, yj] = pts[j];
            if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) res = !res;
        }
        return res;
    };
    const edgeDist = (x, y) => {
        let min = Infinity;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
            const [ax, ay] = pts[j], [bx, by] = pts[i];
            const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
            const t = len ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len)) : 0;
            min = Math.min(min, Math.hypot(x - ax - t * dx, y - ay - t * dy));
        }
        return min;
    };
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    let [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    let best = null, bestD = -1;
    // Grof raster, daarna twee keer fijner rond het beste punt
    for (let round = 0; round < 3; round++) {
        const n = 14, sx = (x1 - x0) / n, sy = (y1 - y0) / n;
        for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) {
            const x = x0 + i * sx, y = y0 + j * sy;
            if (!inside(x, y)) continue;
            const d = edgeDist(x, y);
            if (d > bestD) { bestD = d; best = [x, y]; }
        }
        if (!best) break;
        [x0, x1, y0, y1] = [best[0] - 2 * sx, best[0] + 2 * sx, best[1] - 2 * sy, best[1] + 2 * sy];
    }
    neighborhood.labelPoint = best ? [best[1], best[0] / k] : L.polygon(neighborhood.polygon.map(p => [p.lat, p.lng])).getBounds().getCenter();
    return neighborhood.labelPoint;
}

function neighborhoodBounds(names) {
    return CITY_NEIGHBORHOODS.filter(n => names.includes(n.name)).map(n => L.latLngBounds(n.polygon.map(p => [p.lat, p.lng])).pad(0.15));
}

function hideNeighborhoods() {
    neighborhoodLayers.forEach(layer => map.removeLayer(layer));
    neighborhoodLayers = [];
}

/**
 * Gebied van het speelveld waar deze POI dichter is dan elke andere (exacte Voronoi-cel,
 * via Sutherland-Hodgman-knippen van de spelcirkel). Geeft [lat, lng]-punten of null.
 */
function voronoiCell(pois, selectedPOI) {
    if (!pois.length || !selectedPOI) return null;
    const center = LOCATIONS.center;
    const cosLat = Math.cos(center.lat * Math.PI / 180);
    const toXY = (lat, lng) => ({ x: (lng - center.lng) * 111320 * cosLat, y: (lat - center.lat) * 111320 });
    const fromXY = (xy) => [center.lat + xy.y / 111320, center.lng + xy.x / (111320 * cosLat)];

    // Start met spelcirkel als polygoon (64 punten)
    const N = 64;
    let cell = [];
    for (let i = 0; i < N; i++) {
        const angle = (2 * Math.PI * i) / N;
        cell.push({ x: GAME_RADIUS * Math.cos(angle), y: GAME_RADIUS * Math.sin(angle) });
    }
    const sel = toXY(selectedPOI.lat, selectedPOI.lng);

    // Knip de polygoon: behoud alleen de helft dichter bij selectedPOI dan bij elke andere POI
    for (const otherPOI of pois) {
        if (otherPOI.name === selectedPOI.name) continue;
        const oth = toXY(otherPOI.lat, otherPOI.lng);
        // Dichter bij sel dan bij oth: (oth-sel)·P < (|oth|²-|sel|²)/2
        const A = oth.x - sel.x;
        const B = oth.y - sel.y;
        const C = (oth.x * oth.x + oth.y * oth.y - sel.x * sel.x - sel.y * sel.y) / 2;
        const inside = (p) => A * p.x + B * p.y < C;
        const intersect = (p1, p2) => {
            const dx = p2.x - p1.x, dy = p2.y - p1.y;
            const denom = A * dx + B * dy;
            if (Math.abs(denom) < 1e-10) return null;
            const t = (C - A * p1.x - B * p1.y) / denom;
            return { x: p1.x + t * dx, y: p1.y + t * dy };
        };
        const clipped = [];
        for (let i = 0; i < cell.length; i++) {
            const curr = cell[i];
            const next = cell[(i + 1) % cell.length];
            const cIn = inside(curr), nIn = inside(next);
            if (cIn) clipped.push(curr);
            if (cIn !== nIn) { const pt = intersect(curr, next); if (pt) clipped.push(pt); }
        }
        cell = clipped;
        if (cell.length === 0) break;
    }
    return cell.length >= 3 ? cell.map(fromXY) : null;
}

/* ===== Uitgesloten gebied ===== */

/**
 * Teken alle uitsluitingen als één rode vlak binnen het speelveld
 */
function updateExclusionZones() {
    exclusionLayers.forEach(layer => map.removeLayer(layer));
    exclusionLayers = [];
    mergedExclusion = null;

    const zoneLayers = zoneLayersFor(loadGameData());

    // Lukt samenvoegen niet, dan worden de zones apart getekend zodat er nooit een zone ontbreekt
    const mergedLayer = mergeExclusionLayers(zoneLayers);
    (mergedLayer ? [mergedLayer] : zoneLayers).forEach(layer => {
        layer.addTo(map);
        exclusionLayers.push(layer);
    });

    if (inverseMask) inverseMask.bringToFront();
    onMapStateChanged();
    if (typeof UI !== 'undefined') UI.zonesUpdated();
}

/** De losse uitsluitingslagen voor deze spelgegevens (nog niet getekend) */
function zoneLayersFor(gameData) {
    const layers = [];
    (gameData.cardAnswers || []).forEach(answerData => {
        const layer = createExclusionLayer(answerData.opponentAnswer);
        if (layer) layers.push(layer);
    });
    (gameData.exclusionZones || []).forEach(exclusionData => {
        const layer = createExclusionLayerFromData(exclusionData);
        if (layer) layers.push(layer);
    });
    return layers;
}

/**
 * Welk deel (%) van het speelveld zou nog open zijn met deze spelgegevens, zonder iets te tekenen.
 * Voor het plannen van een vraag. Geeft null als samenvoegen niet lukt.
 */
function remainingPercentFor(gameData) {
    const excluded = excludedGeometry(zoneLayersFor(gameData));
    return excluded === null ? null : percentOpen(excluded, false);
}

/**
 * Oppervlakte (m²) van een polygon-clipping MultiPolygon in [lat, lng]
 */
function multiPolygonArea(multi) {
    const lat0 = LOCATIONS.center.lat * Math.PI / 180;
    const ringArea = (ring) => {
        let sum = 0;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const xi = ring[i][1] * 111320 * Math.cos(lat0), yi = ring[i][0] * 111320;
            const xj = ring[j][1] * 111320 * Math.cos(lat0), yj = ring[j][0] * 111320;
            sum += xj * yi - xi * yj;
        }
        return Math.abs(sum) / 2;
    };
    return (multi || []).reduce((total, polygon) =>
        total + ringArea(polygon[0]) - polygon.slice(1).reduce((h, ring) => h + ringArea(ring), 0), 0);
}

/**
 * Welk deel (%) van het speelveld is nog niet uitgesloten
 */
function remainingFieldPercent() {
    return percentOpen(mergedExclusion);
}

let fieldAreaCache = null;

function percentOpen(excluded, round = true) {
    // Zelfde cirkel als waarop de zones afgeknipt worden, anders klopt de verhouding net niet
    if (fieldAreaCache === null) {
        const center = LOCATIONS.center;
        fieldAreaCache = multiPolygonArea([[getCirclePoints(center.lat, center.lng, GAME_RADIUS, 1)]]);
    }
    const fieldArea = fieldAreaCache;
    const area = excluded ? multiPolygonArea(excluded) : 0;
    const pct = Math.max(0, Math.min(100, 100 * (1 - area / fieldArea)));
    return round ? Math.round(pct) : pct;
}

/* ===== Live locatie ===== */

function stopLiveLocation() {
    if (liveWatchId !== null) {
        navigator.geolocation.clearWatch(liveWatchId);
        liveWatchId = null;
    }
    liveTrackingEnabled = false;
    // Geen verouderde positie laten staan: de zonechip en "jouw positie" rekenen ermee
    currentLiveLat = null;
    currentLiveLng = null;
    if (liveMarker) { map.removeLayer(liveMarker); liveMarker = null; }
    if (liveAccuracyCircle) { map.removeLayer(liveAccuracyCircle); liveAccuracyCircle = null; }
    onMapStateChanged();
}

// Stijl van de samengevoegde uitgesloten zone
const EXCLUSION_AREA_STYLE = {
    color: '#ef4444',
    fillColor: '#ef4444',
    fillOpacity: 0.35,
    weight: 2,
    dashArray: '5, 5',
    interactive: false,
    pane: 'exclusionPane'
};

/**
 * Zet een exclusion layer om naar polygonen voor polygon-clipping
 * (per polygoon een lijst ringen van [lat, lng]; de eerste ring is de buitenrand)
 * @returns {Array|null} null als de laag een onbekend type heeft
 */
function layerToPolygons(layer) {
    if (layer instanceof L.LayerGroup) {
        const parts = layer.getLayers().map(layerToPolygons);
        return parts.includes(null) ? null : parts.flat();
    }
    if (layer instanceof L.Circle) {
        const center = layer.getLatLng();
        return [[getCirclePoints(center.lat, center.lng, layer.getRadius())]];
    }
    if (layer instanceof L.Polygon) {
        const latlngs = layer.getLatLngs();
        const polygons = Array.isArray(latlngs[0][0]) ? latlngs : [latlngs];
        return polygons.map(rings => rings.map(ring => ring.map(point => [point.lat, point.lng])));
    }
    return null;
}

/**
 * Voeg alle exclusion layers samen tot één laag, afgeknipt aan het speelveld
 * (overlappende zones worden zo niet dubbel rood en niets steekt buiten het speelveld)
 * @returns {L.Layer|null} null als samenvoegen niet lukt
 */
function mergeExclusionLayers(layers) {
    if (layers.length === 0) return null;
    const excluded = excludedGeometry(layers);
    if (!excluded || excluded.length === 0) {
        if (excluded) mergedExclusion = excluded;
        return excluded ? L.featureGroup([]) : null;
    }
    mergedExclusion = excluded;
    return L.polygon(excluded, EXCLUSION_AREA_STYLE);
}

/**
 * Alle lagen samen als één MultiPolygon, afgeknipt aan het speelveld.
 * [] als er niets uitgesloten is, null als samenvoegen niet lukt.
 */
function excludedGeometry(layers) {
    try {
        const parts = layers.map(layerToPolygons);
        if (parts.includes(null)) return null;
        const polygons = parts.flat().filter(rings => rings.length > 0 && rings[0].length >= 3);
        if (polygons.length === 0) return [];
        const center = LOCATIONS.center;
        const gameArea = [getCirclePoints(center.lat, center.lng, GAME_RADIUS, 1)];
        return polygonClipping.intersection(gameArea, polygonClipping.union(...polygons));
    } catch (error) {
        console.warn('Samenvoegen van uitgesloten zones mislukt, zones worden apart getekend:', error);
        return null;
    }
}

// FAR (ruime rechthoek rond Gent) en besideLeieSchelde staan in geoUtils.js
const FAR_BOX = [[FAR.north, FAR.west], [FAR.north, FAR.east], [FAR.south, FAR.east], [FAR.south, FAR.west]];
const westOf = (lng) => [[FAR.north, FAR.west], [FAR.north, lng], [FAR.south, lng], [FAR.south, FAR.west]];
const eastOf = (lng) => [[FAR.north, lng], [FAR.north, FAR.east], [FAR.south, FAR.east], [FAR.south, lng]];
const northOf = (lat) => [[FAR.north, FAR.west], [FAR.north, FAR.east], [lat, FAR.east], [lat, FAR.west]];
const southOf = (lat) => [[lat, FAR.west], [lat, FAR.east], [FAR.south, FAR.east], [FAR.south, FAR.west]];
const toRing = (points) => points.map(p => [p.lat, p.lng]);

/**
 * Alles wat dichter bij `target` ligt dan bij `other`: het halve vlak aan die kant van de
 * middelloodlijn, als ruime vierhoek. Gerekend in meters (lengtegraden geschaald met cos(lat)).
 */
function closerTo(target, other) {
    const midLat = (target.lat + other.lat) / 2, midLng = (target.lng + other.lng) / 2;
    const k = Math.cos(midLat * Math.PI / 180);
    const nx = (target.lng - other.lng) * k, ny = target.lat - other.lat;
    const len = Math.hypot(nx, ny), reach = 0.5;   // 0,5° is ruim buiten het speelveld
    const n = [nx / len * reach, ny / len * reach];   // van de lijn naar target
    const u = [-n[1], n[0]];                          // langs de lijn
    const point = (x, y) => [midLat + y, midLng + x / k];
    return [point(-u[0], -u[1]), point(u[0], u[1]), point(u[0] + n[0], u[1] + n[1]), point(-u[0] + n[0], -u[1] + n[1])];
}

/**
 * Uitgesloten gebied voor een vraag met twee vaste antwoorden: telkens de kant waar de fiets NIET staat
 */
function createExclusionLayer(answer) {
    const area = (rings) => L.polygon(rings, EXCLUSION_AREA_STYLE);
    switch (answer) {
        case 'Binnen R40': return area([FAR_BOX, toRing(R40_POLYGON)]);
        case 'Buiten R40': return area(toRing(R40_POLYGON));
        case 'Noorden van Leie-Schelde': return area(besideLeieSchelde(FAR.south));
        case 'Zuiden van Leie-Schelde': return area(besideLeieSchelde(FAR.north));
        case 'Dichter bij Weba': return area(closerTo(LOCATIONS.ikea, LOCATIONS.weba));
        case 'Dichter bij IKEA': return area(closerTo(LOCATIONS.weba, LOCATIONS.ikea));
        case 'Oosten van Dampoort': return area(westOf(LOCATIONS.dampoort.lng));
        case 'Westen van Dampoort': return area(eastOf(LOCATIONS.dampoort.lng));
        case 'Oosten van watersportbaan tip': return area(westOf(LOCATIONS.watersportbaan_tip.lng));
        case 'Westen van watersportbaan tip': return area(eastOf(LOCATIONS.watersportbaan_tip.lng));
        case 'Binnen 800m van spoorlijn': return area([FAR_BOX, toRing(RAILWAY_BUFFER)]);
        case 'Buiten 800m van spoorlijn': return area(toRing(RAILWAY_BUFFER));
        default: return null;
    }
}

/**
 * Maak een exclusion layer op basis van exclusion data (nieuwe methode)
 */
function createExclusionLayerFromData(exclusionData) {
    if (!exclusionData) return null;
    
    const exclusionStyle = EXCLUSION_AREA_STYLE;

    // Neighborhood exclusions
    if (exclusionData.type === 'neighborhood') {
        const { answer, allowedNeighborhoods, selectedNeighborhood } = exclusionData;
        
        // Bepaal welke wijken uit te sluiten
        let excludedNeighborhoods = [];
        
        if (answer === 'yes') {
            // "Ja" antwoord: alle wijken BEHALVE de allowed ones zijn uitgesloten
            excludedNeighborhoods = CITY_NEIGHBORHOODS.filter(
                n => !allowedNeighborhoods.includes(n.name)
            );
        } else if (answer === 'no') {
            // "Nee" antwoord: de allowed wijken zijn uitgesloten
            excludedNeighborhoods = CITY_NEIGHBORHOODS.filter(
                n => allowedNeighborhoods.includes(n.name)
            );
        }
        
        // Teken alle uitgesloten wijken
        const layers = excludedNeighborhoods.map(neighborhood => {
            const coords = neighborhood.polygon.map(point => [point.lat, point.lng]);
            return L.polygon(coords, exclusionStyle);
        });
        
        // Return een FeatureGroup van alle layers
        if (layers.length > 0) {
            return L.featureGroup(layers);
        }
    }
    
    // Eliminate Neighborhood exclusions
    if (exclusionData.type === 'eliminateNeighborhood') {
        const { answer, neighborhoodData } = exclusionData;
        
        if (!neighborhoodData) {
            console.warn('No neighborhood data provided for eliminateNeighborhood');
            return null;
        }
        
        // Teken de geëlimineerde wijk in het rood
        const coords = neighborhoodData.polygon.map(point => [point.lat, point.lng]);
        return L.polygon(coords, exclusionStyle);
    }
    
    // Radius Proximity exclusions (bijv. bibliotheken binnen 1km)
    if (exclusionData.type === 'radiusProximity') {
        const { answer, poiType, radius } = exclusionData;
        const pois = getPOIsByType(poiType);
        
        if (pois.length === 0) {
            console.warn(`No POIs found for type: ${poiType}`);
            return null;
        }
        
        // Speelveld en cirkels als polygonen, voor polygon-clipping.
        // Alles wordt afgeknipt aan het speelveld (LOCATIONS.center + GAME_RADIUS).
        const center = LOCATIONS.center;
        // Speelveldrand met 1° stappen: blijft ook bij een groot speelveld nauwkeurig
        const gameArea = [getCirclePoints(center.lat, center.lng, GAME_RADIUS, 1)];
        const circles = pois.map(poi => [getCirclePoints(poi.lat, poi.lng, radius)]);

        if (answer === 'no') {
            // "Nee" = er is GEEN POI binnen radius
            // Rood = unie van alle cirkels BINNEN het speelveld,
            // zodat overlappende cirkels niet dubbel rood worden.
            const excluded = polygonClipping.intersection(gameArea, polygonClipping.union(...circles));

            if (excluded.length === 0) {
                return null;
            }
            return L.polygon(excluded, exclusionStyle);
        } else {
            // "Ja" = er IS een POI binnen radius
            // Rood = speelveld MIN de unie van alle cirkels,
            // zodat overlappende cirkels NIET rood worden en de randen echte rondes zijn.
            const excluded = polygonClipping.difference(gameArea, ...circles);

            if (excluded.length === 0) {
                return null;
            }
            return L.polygon(excluded, exclusionStyle);
        }
    }
    
    // FurthestDistance exclusions
    // Vraag: "Welke locatie is zeker NIET de dichtste bij de fiets?"
    // Logica: sluit de exacte Voronoi-cel van de geselecteerde POI uit
    // (= de zone waar die POI het dichtst is). Berekend via Sutherland-Hodgman.
    if (exclusionData.type === 'furthestDistance') {
        const cell = voronoiCell(getPOIsByType(exclusionData.poiType), exclusionData.selectedPOI);
        // Teken de Voronoi-cel direct als exclusion zone (geen raster, exacte polygoon)
        return cell ? L.polygon([cell], exclusionStyle) : null;
    }
    
    // Ten noorden/zuiden of oosten/westen van een positie: de andere helft valt weg
    if (exclusionData.type === 'halfPlane') {
        const { axis, value, keep } = exclusionData;
        const box = axis === 'lat'
            ? (keep === 'above' ? southOf(value) : northOf(value))
            : (keep === 'above' ? westOf(value) : eastOf(value));
        return L.polygon(box, exclusionStyle);
    }

    // Afstand tot de rand van het speelveld: binnenste schijf of buitenste ring valt weg
    if (exclusionData.type === 'edgeDistance') {
        const { answer, distance } = exclusionData;
        const center = LOCATIONS.center;
        const inner = Math.max(0, GAME_RADIUS - distance);
        const innerCircle = getCirclePoints(center.lat, center.lng, inner, 360 / 128);
        if (answer === 'yes') {
            // Ja = fiets dicht bij de rand: het binnenste deel valt weg
            return L.polygon([innerCircle], exclusionStyle);
        }
        // Nee = fiets niet dicht bij de rand: de ring langs de rand valt weg
        const outer = getCirclePoints(center.lat, center.lng, GAME_RADIUS + 50, 360 / 128);
        return L.polygon([outer, innerCircle], exclusionStyle);
    }

    // Distance From Bike exclusions
    if (exclusionData.type === 'distanceFromBike') {
        const { answer, seekerLocation, radius } = exclusionData;
        
        if (!seekerLocation || !seekerLocation.lat || !seekerLocation.lng) {
            console.warn('No seeker location provided for distanceFromBike');
            return null;
        }
        
        if (answer === 'yes') {
            // "Ja" = seeker is BINNEN radius van de fiets
            // Sluit alles BUITEN de cirkel uit (rood)
            // Ruime rechthoek met de cirkel als gat
            const circlePoints = getCirclePoints(seekerLocation.lat, seekerLocation.lng, radius, 360 / 64);
            return L.polygon([FAR_BOX, circlePoints], exclusionStyle);
        } else {
            // "Nee" = seeker is BUITEN radius van de fiets
            // Sluit alles BINNEN de cirkel uit (rood)
            
            return L.circle([seekerLocation.lat, seekerLocation.lng], { ...exclusionStyle, radius });
        }
    }
    
    return null;
}

/**
 * Ligt een punt in het uitgesloten gebied? (gebruikt de samengevoegde zone, dus alle vraagtypes)
 */
function isPointExcluded(lat, lng) {
    if (!mergedExclusion || lat == null || lng == null) return false;
    let inside = false;
    for (const polygon of mergedExclusion) {
        for (const ring of polygon) {
            for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) {
                const [ya, xa] = ring[a], [yb, xb] = ring[b];
                if (((ya > lat) !== (yb > lat)) && (lng < (xb - xa) * (lat - ya) / (yb - ya) + xa)) inside = !inside;
            }
        }
    }
    return inside;
}

/**
 * Start live locatie tracking met blauw bolletje
 */
function startLiveLocation() {
    if (!navigator.geolocation) return;
    if (liveWatchId !== null) return; // Al bezig

    liveTrackingEnabled = true;

    liveWatchId = navigator.geolocation.watchPosition(
        (position) => {
            const { latitude: lat, longitude: lng, accuracy } = position.coords;

            // Sla huidige positie op voor zone-check
            currentLiveLat = lat;
            currentLiveLng = lng;
            onMapStateChanged();

            if (liveMarker) {
                liveMarker.setLatLng([lat, lng]);
            } else {
                liveMarker = L.circleMarker([lat, lng], {
                    radius: 8,
                    color: '#ffffff',
                    weight: 2,
                    fillColor: '#2563eb',
                    fillOpacity: 1,
                    className: 'live-location-dot'
                }).addTo(map);
            }

            if (liveAccuracyCircle) {
                liveAccuracyCircle.setLatLng([lat, lng]);
                liveAccuracyCircle.setRadius(accuracy);
            } else {
                liveAccuracyCircle = L.circle([lat, lng], {
                    radius: accuracy,
                    color: '#2563eb',
                    fillColor: '#93c5fd',
                    fillOpacity: 0.15,
                    weight: 1,
                    interactive: false
                }).addTo(map);
            }
        },
        (error) => {
            console.warn('Live locatie fout:', error);
            // Geen toestemming: er komt nooit een positie, dus uitzetten in plaats van te blijven wachten
            if (error.code === error.PERMISSION_DENIED) stopLiveLocation();
        },
        {
            // Nauwkeurige gps: deze positie wordt ingevuld bij de positievragen (binnen X m,
            // noord/zuid, zelfde wijk). De zuinige stand kan er 100 m of meer naast zitten.
            enableHighAccuracy: true,
            maximumAge: 5000,
            timeout: 20000
        }
    );
}
