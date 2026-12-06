# AI Context - Gent Location Game

Dit bestand is voor AI-assistenten, zodat ze het project snel begrijpen zonder de hele code te moeten doorzoeken.

---

## Project

**Naam**: Jet Lag Gent (Gent Location Game)
**Type**: Progressive Web App (PWA), gemaakt voor de gsm
**Doel**: Locatiespel voor 2 teams in Gent. Elk team verstopt een fiets, het andere team zoekt die via taken en vragen.
**Stack**: Vanilla JavaScript, HTML/CSS, Leaflet 1.9.4, polygon-clipping 0.15.7 (via unpkg), localStorage. Server: Cloudflare Worker + Durable Objects (wrangler)
**Deployment**: GitHub Pages (statische site, zonder server) en/of Cloudflare Workers (dezelfde app + spelserver, `npm run deploy`)
**Laatst bijgewerkt**: 6 december 2026

Er speelt op dit moment niemand een spel. Oude opgeslagen spellen hoeven niet compatibel te blijven.

---

## Spelverloop

### Speelveld
- Cirkel van 3,5 km rond de WEC. `GAME_RADIUS` in geoUtils.js is de enige bron: zones, kaart en teksten (`.game-radius-km`) volgen automatisch. Het middelpunt is `LOCATIONS.center` in geo-data.json.
- Alleen locaties binnen het speelveld zijn geldig.

### Flow
```
1. Beide teams kiezen DEZELFDE spelcode (seed) -> dezelfde kaarten in dezelfde volgorde
2. Wizard stap 1: spelcode + optionele regel (zoneLockEnabled), vast tijdens het spel
3. Wizard stap 2: fiets op de kaart zetten (GPS of tikken, versleepbare pin, moet binnen het speelveld)
4. Wizard stap 3: 6 foto's afvinken + notities (straatnaam, eenrichting Ja/Nee, boom Ja/Nee)
5. Beide teams zien dezelfde flop: 4 kaarten per fase
6. Wie een taak eerst doet, stelt de vraag. In de app duid je per kaart aan: "Wij" of "De tegenstander"
   - Wij: je vult het antwoord van de tegenstander in -> uitgesloten zone op de kaart
   - De tegenstander: de app toont wat JIJ moet antwoorden over je eigen fiets
7. De kaart verlaat de flop; de volgende kaart van dezelfde fase komt op DEZELFDE plek
```

### Zonder server
Bovenstaande flow: alles is lokaal. De teams communiceren via WhatsApp/Messenger (antwoorden, foto's, coördinaten). Zo werkt de app op GitHub Pages en via "Spelen zonder internet".

### Met de spelserver (online)
Komt de app van een adres met een spelserver (`GET ./api/ping` antwoordt), dan is dit de standaard:
```
1. Team A: "Maak een spel" -> de server kiest de code (6 tekens, -Z = optionele regel) en geeft een teamsleutel
2. Team B: tikt de code in of opent de link (#spel=CODE) -> krijgt zijn eigen teamsleutel (kan maar één keer)
3. Teamgenoten openen de teamlink (#team=CODE.SLEUTEL) -> zelfde team, zelfde stand
4. Elk team verstopt zijn fiets (wizard stap 2 en 3) -> de fiets gaat naar de server
5. Wie een taak deed: "Wij deden de taak" (met positie, wijk of 3 wijken als de vraag dat vraagt) = claim
6. Het andere team ziet de vraag bovenaan de Flop met zijn eigen antwoord, kijkt het bewijs na:
   "Ja · antwoord" (approve) of "Nee · weiger" (reject). De vrager kan intrekken (withdraw) zolang er niet geantwoord is
7. Bij approve rekent de SERVER het antwoord uit met de fiets van het antwoordende team; de kaart is opgelost,
   de vrager krijgt het antwoord en zijn app tekent de zone
8. Fiets gevonden: "Fiets gevonden" bovenaan de Flop (found, met de positie van de gsm als die er is). Het andere
   team ziet hoe ver die gsm van zijn fiets staat en kiest "Ja · gevonden" (confirm) of "Nee · ontken" (deny);
   de melder kan intrekken (unfound)
9. Na confirm is het spel gedaan: eindstand (speeltijd, kaarten per team, zoekgebied over, wijk van elke fiets),
   beide fietsen op de kaart, geen vragen meer
```
Er is online geen "Wie deed de taak eerst?", geen undo en geen "Terug in de flop": een fout antwoord kan niet, enkel een onterechte goedkeuring. Bewijs (foto, filmpje) gaat nog via de chat.

De klok loopt vanaf het moment dat beide fietsen verstopt zijn (`startedAt`); elke opgeloste kaart krijgt een tijdstip (`at`), getoond als speeltijd in de lijst Opgelost. Bovenaan de Flop staat de stand: speeltijd, % nog mogelijk, kaarten wij – zij.

### Antwoordtypes (`answerType` in cards.json)

| answerType | Vraag | Zone (Wij) / jouw antwoord (Tegenstander) |
|---|---|---|
| `r40` | Binnen/buiten R40? | Point-in-polygon op R40_POLYGON |
| `leie-schelde` | Noorden/zuiden van Leie-Schelde? | Kant van de lijn: `besideLeieSchelde` (geoUtils.js) geeft het vlak voor zowel het antwoord als de zone |
| `proximity` | Dichter bij Weba of IKEA? | Middelloodlijn |
| `dampoort` / `watersportbaan` | Oosten/westen van ...? | Longitude |
| `bufferLine` | Binnen 800 m van de spoorlijn? | Buffer rond de lijn |
| `distanceFromBike` | Fiets binnen X m van jouw positie? | Wij: positie meegeven (`answer.position`). Tegenstander: hun coördinaten plakken, app rekent de afstand |
| `FurthestDistance` | Welke [POI] is zeker NIET de dichtste? | Voronoi-cel van de genoemde POI (Sutherland-Hodgman) |
| `radiusProximity` | Is er een [POI] binnen X m? | Nee: unie van cirkels; Ja: speelveld min de unie (polygon-clipping) |
| `SameOrAdjacentNeighborhood` | Zelfde of aangrenzende wijk als het item? | Wij kiezen de wijk van het item (`answer.wijk`) |
| `eliminateNeighborhood` | 3 wijken, 1 wordt geëlimineerd | Wij kiezen 3 wijken (`answer.three`) en daarna welke geëlimineerd werd |
| `copyQuestion` | Museumkaart: kopieer een vraag | Zie hieronder |
| `positionNS` / `positionEW` | Ten noorden/zuiden of oosten/westen van mijn positie? | Wij: positie meegeven; zone `halfPlane` (de andere helft valt weg). Zij: hun coördinaten plakken |
| `edgeDistance` | Minder dan `distance` m van de rand van het speelveld? | Zone `edgeDistance`: Ja = binnenste schijf weg, Nee = ring langs de rand weg |
| `sameNeighborhood` | In dezelfde wijk als mijn positie? | Wijk volgt uit de positie; zone `neighborhood` met enkel die wijk |
| `theftCompare` | Meer fietsdiefstallen in de wijk van de fiets dan in mijn wijk? | `BIKE_THEFTS` (geo-data.json `bike_thefts`, 2024: open data per wijk; Destelbergen en Merelbeke-Melle uit de politiestatistiek). Zone `neighborhood` met de wijken die meer hebben |
| `requiresAnswer: false` | Foto's, straatnaam, eenrichting, boom | Taakkaart. Tegenstander-kant toont de foto/notitie uit de checklist |

### Kopieer een vraag (`copyQuestion`)
- **Wij**: kies een vraag die de tegenstander jullie al stelde (kaart opgelost door `them`) en beantwoord ze met de gewone knoppen van die kaart. De zone hoort bij de museumkaart: `solved` krijgt `{ answer: { copy: { cardId, ...antwoord } } }`.
- **Tegenstander**: kies welke van jullie vragen (opgelost door `us`) ze kopiëren; de app toont jouw antwoord.
- Elke vraag kan maar één keer gekopieerd worden (`Game.copyCandidates`). Is er niets te kopiëren, dan blijft de kaart in de flop.

---

## Architectuur

```
gent-location-game/
├── index.html          # Schil: kopbalk, #stage (kaart, overlay, paneel), tabs
├── styles.css          # Alle stijlen (tokens licht/donker, gsm eerst; desktopblok onderaan)
├── version.js          # APP_VERSION: getoond onder Meer, ook de cachenaam (verhogen bij elke release)
├── storage.js          # localStorage: gameData + gameRules
├── geoUtils.js         # Geodata laden, afstanden, wijken, automatische antwoorden (performAllChecks)
├── cards.js            # Kaarten laden, seed-shuffle, CardManager (flop)
├── map.js              # Leaflet-kaart, uitgesloten zones, kaartcontext, live locatie
├── answers.js          # Antwoorden over een fiets: pure functies, gedeeld door de app en de server
├── game.js             # Spelregels: flop, oplossen, zones, kopiëren, antwoorden over je fiets, undo, applyView (online)
├── online.js           # Verbinding met de spelserver: sessie, stand ophalen (polling), acties
├── ui.js               # Schermen: wizard, tabs Kaart/Flop/Meer, onderbladen, toast
├── ui-online.js        # Schermen voor een spel met de server: startscherm, delen, vragen/antwoorden, onServerView
├── service-worker.js   # Offline cache: app network-first (na 3 s de bewaarde kopie), kaarttegels en lettertypes cache-first in een eigen cache
├── manifest.json
└── data/
    ├── cards.json      # hiderChecklist + kaarten (3 fases)
    ├── geo-data.json   # POI's, R40, Leie-Schelde, spoorlijn, ...
    ├── rules.json      # Vaste regels + optionele regels (key = gameRules-sleutel)
    └── stadswijken-gent.geojson
server/                 # Niet als statisch bestand geserveerd (.assetsignore)
├── worker.js           # Cloudflare Worker: /api/* + Durable Object GameRoom (één per spel)
├── build.mjs           # Maakt engine.generated.js: geoUtils + cards + answers + data als één module
├── test-engine.mjs     # npm test: deck en antwoorden, zonder server
└── test-api.mjs        # npm run test:api: volledig spel met twee teams tegen de lokale server + lektest
wrangler.jsonc, package.json, .assetsignore   # Cloudflare: Worker + statische bestanden uit de repo-root
```

Laadvolgorde in index.html: leaflet, polygon-clipping, version, storage, geoUtils, cards, answers, map, game, online, ui, ui-online.
`map.js` roept `UI.refreshMapStatus()` aan als zones of de live positie veranderen.

### game.js (`Game`)
- `restore()`, `start({seed, location, checklist, zoneLock})`, `reset()`
- `flop()`, `card(id)`, `deckLeft(phase)`, `solved()`, `solvedOf(id)`
- `answerOptions(card)`, `asksQuestion(card)`, `applyZone(data, card, answer, ownerId)`
- `needsPosition(card)` / `wijkFromPosition(card)`: vragen waarbij de zoekers hun positie meegeven (`POSITION_TYPES`); `positionAnswer(card, position)` geeft jouw antwoord op basis van hun coördinaten
- `exportCode()` / `importCode(code)`: de volledige stand als tekstcode voor een teamgenoot (Meer > Stand delen, en in de wizard). Bevat de fietslocatie, dus enkel voor het eigen team. Kaarten als index in het deck; zones worden bij het overnemen opnieuw berekend uit de antwoorden. `packCode`/`unpackCode` in storage.js (base64 van JSON met prefix `JLG1`). Overnemen kan ongedaan gemaakt worden.
- Optionele regel in de spelcode (ui.js `RULE_SUFFIX`): "-Z" achteraan de code = "geen taken in uitgesloten zones". De schakelaar in de wizard past de code aan en een getypte code zet de schakelaar. De volledige code (met -Z) is de seed, dus een andere keuze geeft ook andere kaarten en valt meteen op.
- Plek uitproberen (ui.js `ui.plan`, `setPlanPos`): bij een positievraag (zoekerskant) opent "Probeer een plek op de kaart" de grote kaart; een tik tekent de vraag vanaf die plek en toont per antwoord het open % via `remainingPercentFor(data)` (map.js, rekent zonder te tekenen). Vult de echte positie niet in: de vraag stel je vanaf waar je staat.
- `solve(card, by, answer)`: `by` = `'us'` of `'them'`. Eerste keer: kaart naar `discarded`, nieuwe kaart op dezelfde plek, geeft de nieuwe kaart terug. Opnieuw oplossen = antwoord wijzigen (zone wordt vervangen, geen nieuwe kaart).
- `unsolve(cardId)`: zet een opgeloste kaart terug in de flop (antwoord en zone weg). Neemt de plek in van de laatst getrokken kaart van die fase, die terug naar het deck gaat. Kan niet zolang een museumkaart die vraag kopieerde (`copiedBy`).
- `undo()`: zet een volledige momentopname terug (gameData + kaartstand) van vóór de laatste `solve`.
- `hideAnswer(card)`: wat je antwoordt over je eigen fiets (`kind`: big, valid, distance, wijk, elim, text)
- `showBike()` / `setShowBike(v)`: eigen fiets tonen, standaard verborgen, onthouden in localStorage (`showBike`)

### map.js
- `initializeMap()`, `fitToField(bottomPadding)`, `fitToContext(bottomPadding)`, `centerOn(latlng, zoom, bottomPadding)`
- `setBikeMarker(location, {visible, draggable, onDrag})`, `setPinMarker(location)`
- `showCardContext(card, {wijk, three, position})` / `clearCardContext()`: tekent waar een vraag over gaat (R40, lijnen, POI's, cirkels, wijken) en zet `contextFocus` om op in te zoomen (begrensd tot het speelveld)
- `updateExclusionZones()`: alle zones -> één unie, afgeknipt aan het speelveld (`mergeExclusionLayers`) -> `mergedExclusion`
- `remainingFieldPercent()`, `isPointExcluded(lat, lng)`
- `startLiveLocation()` / `stopLiveLocation()`; `currentLiveLat` / `currentLiveLng`

### ui.js
- Staat in `ui`: `screen` (wizard/game), `tab` (map/cards/more), `sheet`, `toast`, `mapCtx`, `pin`, `wizard`
- `render()` = kopbalk + tabs + paneel + kaart-overlay + onderblad/toast
- Onderblad per kaart (`cardSheet`): eerst "Wie deed de taak eerst?", dan `seekControls` (Wij) of `hideBlock` (Tegenstander)
- "Groot op de kaart" houdt de context vast op de Kaart-tab (chip met ×)
- Coördinaten-onderblad: eigen positie kopiëren, geplakte coördinaten nakijken (in het veld, afstand tot fiets en jou, uitgesloten zone, pin op de kaart)
- Toast bovenaan onder de kopbalk, 4,5 s, tik om te sluiten, "Ongedaan maken", balkje dat aftelt
- Rondleiding "Hoe werkt het spel" (`TOUR`, 6 stappen, onderblad type `tour`): bereikbaar onder Meer en in wizardstap 1; verandert niets aan het spel
- Desktop (>= 900px, `isDesktop()`): kaart links altijd zichtbaar met haar knoppen (`mapVisible()`), vaste kolom rechts (`--side`, versleepbaar 360–720 px via `#side-resizer`, bewaard in localStorage `sideWidth`) met tabs Flop · Meer; geen Kaart-tab (`render()` zet 'map' om naar 'cards'); onderbladen vullen de kolom. Het desktopblok staat onderaan styles.css zodat het de basisregels overschrijft
- Bevestigingen gebeuren in de pagina zelf (geen `confirm()`/`alert()`)

---

## Spelserver

### Waarom zo
Eisen van de eigenaar: enorm betrouwbaar, gratis, en het ene team mag niet in het spel van het andere kunnen kijken. Daarom: één Durable Object per spel (alles van een spel wordt één voor één verwerkt, dus twee teams die tegelijk dezelfde kaart vragen geeft één duidelijke uitkomst), gewone HTTP-verzoeken met polling (geen WebSockets: eenvoudiger en bestand tegen slecht bereik), en de server rekent de antwoorden zelf uit zodat een fietslocatie nooit naar het andere team hoeft.

### server/worker.js
- `GET /api/ping`; `POST /api/games {zoneLock}` -> `{code, key, team: 0}`; `/api/games/:code/` + `state` (GET, `?v=` = laatst geziene versie, antwoord `{v, seen}` als er niets veranderde), `join`, `bike`, `claim`, `withdraw`, `approve`, `reject`, `found`, `unfound`, `confirm`, `deny`, `progress` (POST). Toegang met `Authorization: Bearer <teamsleutel>` (20 tekens).
- `GameRoom.handle(action, input)`: de stand staat als één object in de opslag van het Durable Object (`game`): `{ code, zoneLock, v, teams: [{key, bike, checklist, pct}, ...], cards: { [kaartnummer]: {status: 'claimed'|'solved', by, payload, answer, at} }, order, rejected, startedAt, found: [per team {at, position} of null], denied, ended: {winner, at} }`. De flop wordt nooit bewaard maar telkens nagespeeld uit `order` (zelfde `CardManager` als de app).
- `view(game, team, deck)` bouwt ALLES wat naar een toestel gaat. Van het andere team zit daar enkel in: of het meedoet, of zijn fiets verstopt is, of het de app open heeft (`opponent.seen`, seconden geleden), welke kaarten het vroeg/oploste, de antwoorden die jullie zelf gaven en, bij hun melding "fiets gevonden", hoe ver hun gsm van JULLIE fiets staat (`found.them.distance`). Nooit: fiets, checklist, sleutel, positie of wijken van de vragers. Wie iets toevoegt aan `view`, breidt ook de lektest in test-api.mjs uit.
- Enige uitzondering: na `ended` bevat `opponent` ook `bike` en `pct` (zoekgebied over). `pct` meldt elke app zelf (`progress`, na elke herberekening van de zones); tijdens het spel krijgt de tegenstander het niet. Na `ended` weigert de server alles behalve `state`, `progress` en `join` (409 "Het spel is gedaan.").
- Aanwezigheid (`seen`) staat enkel in het geheugen van het Durable Object, niet in de opslag: na een slaap is ze onbekend (null).
- Kaarten zijn nummers in het deck (`deck[i]`), in de app kaart-ID's (`${seed}_${index}`); `Game.applyView` zet om.
- `sig`: vingerafdruk van het deck (`Answers.deckSignature`). Heeft een toestel andere kaarten (oude versie in de cache), dan neemt de app de stand niet over en toont ze "Werk de app bij".
- Een spel wist zichzelf na 14 dagen (`alarm`). Foute sleutels: 30 pogingen per 10 minuten per spel.
- De server gebruikt dezelfde code en data als de app via `server/engine.generated.js` (gemaakt door `server/build.mjs`, draait vanzelf bij `wrangler dev/deploy`, staat in .gitignore).

### answers.js (`Answers`)
Pure functies zonder opslag of scherm: `hide(card, bike, checklist)`, `position`, `distance`, `wijk`, `elim` (wat je antwoordt over een fiets), en voor de server `validatePayload(card, payload)`, `choices(card, bike, payload)` (vragen waarbij het antwoordende team zelf kiest: FurthestDistance, eliminateNeighborhood) en `resolve(card, bike, checklist, payload, choice)` -> `{ answer }` in de vorm die `Game.applyZone` verwacht. `Game.hideAnswer` enz. roepen dit aan.

### online.js (`Online`)
- `session` `{code, key, team, seenRejected, seenDenied, sentPct}` en laatste `view` in localStorage (`onlineSession`). `available` = er is een server (ping, of ooit gezien op dit adres).
- `create`, `join(code, key)`, `act(action, body)`, `sync()`, `leave()`, `reportProgress(pct)`; `onView(view, vorige)` bij elke nieuwe stand, `onStatus()` als `offline`/`gone`/`oppActive` verandert.
- `now()` = tijd volgens de server (`clock` = verschil met de klok van het toestel), voor de speeltijd. `oppActive`: de tegenstander haalde minder dan 30 s geleden de stand op (true), niet (false) of onbekend (null).
- Polling: 3 s als er een vraag of een melding "fiets gevonden" loopt of het spel nog niet gestart is, anders 6 s; na het einde 20 s; na 10 minuten zonder wijziging of tik 20 s, na een uur 2 minuten; niet als de pagina verborgen is; meteen bij focus/terug online. Elke poll houdt het Durable Object ~10 s wakker en die rekentijd is op het gratis abonnement beperkt (13.000 GB-s per dag; een spel van 3 uur kost ongeveer 1.400), vandaar het vertragen.
- Links: `#spel=CODE` (andere team) en `#team=CODE.SLEUTEL` (eigen team; wie die heeft, ziet de fiets). De sleutel wordt meteen uit de adresbalk gehaald.

### ui-online.js
- `onServerView(view, vorige)`: `Game.applyView(view)` bouwt gameData, flop en zones opnieuw op uit de stand en schrijft ze in de gewone lokale opslag (de kaart en de zones werken dus ook zonder bereik). Daarna meldingen voor wat nieuw is en het open kaartvenster bijwerken. Typt iemand in het onderblad, dan wordt enkel de melding getekend (`renderToastOnly`).
- Meldingen waar jullie iets mee moeten (vraag van de tegenstander, weigering, "fiets niet gevonden") blijven staan tot je ze wegtikt (`showToast(tekst, false, { sticky, action })`); een tik opent de kaart (`runToastAction`). Is de vraag intussen weg, dan verdwijnt de melding (`toastActionValid`). Daarbij: trillen (`vibrate`), en het aantal wachtende vragen in de titel van het tabblad en op het app-icoon (`updateBadge`).
- Fiets gevonden: `foundSheet()` (onderblad `type: 'found'`) heeft drie toestanden volgens `foundSide()`: zij melden (bevestig of ontken; opent vanzelf als er geen ander venster open staat), wij meldden (wacht, intrekken) of nog niets (melden). Einde: `showEnd()` opent `endSheet()` (`type: 'end'`) en zet beide fietsen op de kaart (`showBikeOnMap` -> `setOpponentBikeMarker`, `fitToBikes`). `gameEnded()` schakelt vragen stellen, de fietsknop en "Verder zonder server" uit.
- `scoreBlock()` bovenaan de Flop: speeltijd (`#clock`, tikt elke 5 s), % nog mogelijk (`#pct-left`, bijgewerkt door `UI.zonesUpdated`), kaarten wij – zij, en de knop/rij voor "Fiets gevonden" of de eindstand.
- GPS-knop naast het positieveld (`sheetGps`): vult de positie in, ook als de live locatie uit staat.
- Kaartvenster (`onlineCardSheet`) volgens `onlineCardState`: `open` (invoer + "Wij deden de taak"), `ours` (wacht + intrekken), `theirs` (jouw antwoord of keuzes + Ja/Nee), `solved` (enkel bekijken).
- Wizard stap 1: `onlineStartScreen` (spel maken / meedoen / "Spelen zonder internet") en `onlineShareScreen` (code en teamlink delen).
- Meer: teamlink delen, verbindingsstatus, "Verder zonder server" (`Online.leave()`: het spel loopt lokaal verder, als noodrem).
- Eigen rondleiding (`TOUR_ONLINE`); `tourSteps()` kiest.

### Lokaal draaien en uitrollen
- `npm run dev` (wrangler dev, poort 8787; in `.claude/launch.json` als "server"). Let op: wrangler dev leest de lijst van statische bestanden bij de start. Na het wijzigen of toevoegen van een app-bestand de server herstarten, anders krijgt de browser het oude bestand (zelfde ETag).
- `npm run deploy` rolt app + server uit. Niet doen met gewijzigde kaarten terwijl er een spel loopt.
- Twee teams in één browser delen localStorage: simuleer het tweede team met rechtstreekse `fetch`-aanroepen of gebruik test-api.mjs.

---

## Opslag

### gameData (`jetlag_game_data`)
```javascript
{
  seed: "ABC123",
  location: { lat, lng, timestamp },
  checklist: { photos: {0: true, ...}, notes: { straat, eenrichting: "Ja"|"Nee", boom: "Ja"|"Nee" } },
  cardAnswers: [{ cardId, cardTask, opponentAnswer }],      // zones met een tekstantwoord (r40, ...)
  exclusionZones: [{ type, cardId, ... }],                  // radiusProximity, distanceFromBike, furthestDistance, neighborhood, eliminateNeighborhood
  solved: [{ cardId, by: "us"|"them", answer }],
  gameStarted: true,
  version: 2
}
```
Zones hangen aan de vaste kaart-ID (`${seed}_${index}`), nooit aan de plek in de flop.

### Andere sleutels
- `cardManagerState`: `{ flop, discarded, deckIndex }`
- `gameRules`: `{ zoneLockEnabled }`, gekozen in de wizard, daarna vergrendeld
- `showBike`, `liveLocation`: voorkeuren per toestel, blijven bij een nieuw spel
- `onlineSession`: `{ session, view }` van een spel met de server; `serverSeen`: dit adres heeft een spelserver

---

## Optionele regel: geen taken in uitgesloten zones
- `zoneLockEnabled`, standaard aan, gekozen bij de start, vast tijdens het spel (Meer toont de regel uitgeschakeld)
- Kaart-tab: chip linksonder "Open zone · taken mogen" / "Uitgesloten zone · geen taken hier" (via `isPointExcluded` op de live positie)
- Bij het openen van een kaart in een uitgesloten zone: waarschuwing. Er is geen harde blokkering.

---

## Bekende aandachtspunten
1. Het middelpunt is de WEC. Gebruik nergens nog "Belfort".
2. FurthestDistance: "zeker NIET de dichtste" (Voronoi-cel), niet "de verste".
3. Undo kan enkel de laatste actie terugdraaien, via de toast. Later: een opgeloste kaart openen en het antwoord aanpassen, of "Terug in de flop" (ook als Wij/De tegenstander verkeerd gekozen werd).
4. De ingebouwde browser van de editor onderdrukt `confirm()`; daarom alles in de pagina.
6. iPhone-app op het beginscherm: houd `apple-mobile-web-app-status-bar-style` op `default`. Met `black-translucent` maakt iOS 26 de app een statusbalk te kort (zwarte balk onderaan, WebKit-bug 301108); dat is niet met CSS op te lossen.
5. Bij elke release `APP_VERSION` in version.js verhogen: dat is de versie onder Meer én de cachenaam van de service worker. Nieuwe JS- en databestanden ook toevoegen aan `urlsToCache` in service-worker.js.
7. Het antwoord over je eigen fiets (`Game.hideAnswer`) en de zone bij de tegenstander (`createExclusionLayer*`) moeten altijd dezelfde geometrie gebruiken. Wijzig je een van de twee, test dan met willekeurige posities dat het juiste antwoord de fiets nooit uitsluit en het foute antwoord wel.
8. Laad databestanden zonder tijdstempel in de URL (`fetch(url, { cache: 'no-cache' })`): met `?t=...` vindt de service worker offline geen kopie.
9. Markers zijn ingebouwde SVG's (`MARKER_ICON` in map.js), geen afbeeldingen van een andere site.
10. De service worker laat `/api/` altijd door naar het netwerk (nooit cachen).
11. Wat de server berekent en wat de app tekent moet hetzelfde blijven: wijzig antwoordlogica enkel in answers.js (gedeeld), niet apart in server/worker.js of game.js.
12. Spelen zonder server moet blijven werken (GitHub Pages): online code staat achter `Online.session` / `Online.available`.

## Later (besproken, nog niet gebouwd)
- Rand-van-speelveld vraag, meer optionele regels, andere steden
