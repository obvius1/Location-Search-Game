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
- Cirkel van 3,5 km rond de WEC. `GAME_RADIUS` in geoUtils.js is de enige bron: zones, kaart en teksten (`.game-radius-km`) volgen automatisch. Het middelpunt is `LOCATIONS.center` in geo-data.json. Enkel de lijst met straatnamen volgt niet vanzelf: draai `npm run streets` als het speelveld verandert.
- Alleen locaties binnen het speelveld zijn geldig.

### Flow
```
1. Beide teams kiezen DEZELFDE spelcode (seed) -> dezelfde kaarten in dezelfde volgorde
2. Wizard stap 1: spelcode + optionele regel (zoneLockEnabled), vast tijdens het spel
3. Wizard stap 2: fiets op de kaart zetten (GPS of tikken, versleepbare pin, moet binnen het speelveld)
4. Wizard stap 3: 6 foto's afvinken + notities (straatnaam met voorstellen terwijl je typt, eenrichting Ja/Nee, boom Ja/Nee)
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
5. Een kaart oplossen gaat zoals zonder server: "Wie deed de taak eerst?" -> Wij (het antwoord uit de chat
   invullen) of De tegenstander (de app toont jouw antwoord; "Geantwoord, kaart uit de flop").
   Vragen, antwoorden, coördinaten en bewijs gaan via de chat (WhatsApp/Messenger), niet via de server
6. Het enige wat de server doet: de kaart is bij BEIDE teams opgelost (`solve`), verlaat bij beide de flop en
   bij beide komt dezelfde volgende kaart. "Terug in de flop" (`reopen`) geldt ook voor beide teams
7. Haalt de tegenstander een kaart uit de flop waarop jullie eerst waren, dan staat ze bij jullie bovenaan de
   Flop onder "Antwoord invullen" tot iemand van jullie team het antwoord uit de chat invult (dan pas de zone)
8. Fiets gevonden: "Fiets gevonden" bovenaan de Flop (found, met de positie van de gsm als die er is). Het andere
   team ziet hoe ver die gsm van zijn fiets staat en kiest "Ja · gevonden" (confirm) of "Nee · ontken" (deny);
   de melder kan intrekken (unfound)
9. Na confirm is het spel gedaan: eindstand (speeltijd, kaarten per team, zoekgebied over, wijk van elke fiets),
   beide fietsen op de kaart, kaarten enkel nog om te lezen
```
Uitdrukkelijke keuze van de eigenaar (2026-12-06): het sociale deel (vragen stellen, antwoorden en bewijs doorsturen) blijft in de chat. De server rekent dus GEEN antwoorden uit en stuurt geen vragen door; hij houdt enkel de flop gelijk. Een eerdere versie deed dat wel (claim/approve) en is daarom teruggedraaid. Online is er geen undo-knop in de melding; een fout herstel je door de opgeloste kaart te openen (antwoord aanpassen of "Terug in de flop").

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
├── ui-online.js        # Schermen voor een spel met de server: startscherm, delen, onServerView, fiets gevonden, eindstand
├── service-worker.js   # Offline cache: app network-first (na 3 s de bewaarde kopie), kaarttegels en lettertypes cache-first in een eigen cache
├── manifest.json
└── data/
    ├── cards.json      # hiderChecklist + kaarten (3 fases)
    ├── geo-data.json   # POI's, R40, Leie-Schelde, spoorlijn, ...
    ├── rules.json      # Vaste regels + optionele regels (key = gameRules-sleutel)
    ├── streets.json    # Straatnamen in het speelveld met hun tracé (gemaakt door server/build-streets.mjs)
    └── stadswijken-gent.geojson
server/                 # Niet als statisch bestand geserveerd (.assetsignore)
├── worker.js           # Cloudflare Worker: /api/* + Durable Object GameRoom (één per spel)
├── build.mjs           # Maakt engine.generated.js: geoUtils + cards + answers + data als één module
├── test-engine.mjs     # npm test: deck en antwoorden, zonder server
├── build-streets.mjs   # npm run streets: maakt data/streets.json uit het adressenregister, Stad Gent en OpenStreetMap
├── test-answers.mjs    # Enkel voor de tests: het antwoord dat een team in de chat zou geven, berekend uit zijn fiets
└── test-api.mjs        # npm run test:api: volledig spel met twee teams tegen de lokale server (zelfde flop + lektest)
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
- Online: `applyView(view)` bouwt opgeloste kaarten, flop en zones opnieuw op uit de stand van de server (zelfde afspeelregels als `flop()` in server/worker.js). `needsAnswer(s)`: kaart al uit de flop met jullie als eerste, maar het antwoord is nog niet ingevuld (geen zone).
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
- Onderblad per kaart (`cardSheet`): eerst "Wie deed de taak eerst?", dan `seekControls` (Wij) of `hideBlock` (Tegenstander). Zelfde venster met en zonder server; online gaan drie tikken naar de server in plaats van naar `Game` (`answerFromSheet` -> `solveOnline`, "Geantwoord" -> `solveOnline`, "Terug in de flop" -> `reopenOnline`)
- Alles wat je in het kaartvenster invult staat in `ui.sheet` (ook de coördinaten/wijken van de tegenstander: `oppPos`, `hideWijk`, `hideThree`), want online wordt het venster opnieuw getekend als de stand verandert. `syncSheetMode()` zet een open venster gelijk met de stand (kaart intussen opgelost of teruggezet)
- "Gebruik mijn GPS" onder het positieveld (`sheetGps`): vult de positie in, ook als de live locatie uit staat
- De positie bij een vraag (`openCard`): wat al bij het antwoord staat, anders wat je voor die kaart doorstuurde (`sentPositions()`: onthouden per kaart op dit toestel bij Kopieer, GPS of zelf intikken), en enkel als de kaart nog in de flop ligt de positie van de gsm nu. Ligt de kaart er al uit, dan blijft het veld leeg: het antwoord van de tegenstander gaat over de plek van toen, en de plek van nu zou stil een foute zone geven
- Straatnaam in wizardstap 3 (`#wiz-straat`): een gewoon tekstveld met voorstellen eronder (`streetMatches`, hoogstens `STREET_ROWS`) uit data/streets.json. Zoeken zonder hoofdletters, accenten en koppeltekens (`streetKey`); eerst namen die zo beginnen, dan een woord dat zo begint, dan de rest. Een naam die er niet bij staat mag ook, en laadt de lijst niet (`loadStreets` wacht nergens op), dan werkt het veld gewoon. Het paneel wordt niet opnieuw getekend terwijl je typt: `showStreets()` vult enkel `#straat-list`. Op een gsm schuift het veld bij focus naar boven (`.pad.typing` geeft ruimte onderaan) zodat de voorstellen boven het toetsenbord passen; de lijst verdwijnt 200 ms na het verlaten van het veld, zodat een tik op een voorstel nog aankomt. Desktop: pijltjes, Enter, Escape
- Bij elke naam staat het tracé (meters tegenover het centrum, elk punt als verschil met het vorige). `streetMeters()` rekent daarmee één keer per pin de afstand tot elke straat uit. Is het veld leeg, dan staan de straten binnen `STREET_NEAR` (150 m) van de pin er meteen onder, dichtste eerst (`nearestStreets`); één tik neemt er een over. Kies je een straat uit de lijst die verder dan dat van de pin ligt, dan komt de afstand in het rood naast het aantal tekens (`streetNote`): een vergissing of een verkeerde pin. Het is een hint, geen blokkade
- In de lijst staat een straat als haar tracé ergens binnen het speelveld komt (server/build-streets.mjs meet dat met de lijnen van Stad Gent en OpenStreetMap; een straat die het veld net niet raakt, staat er niet in). De schrijfwijze is de officiële uit het adressenregister (Basisregisters Vlaanderen). Eén uitzondering (`ON_SIGNS` in het script): de Coupure is officieel één straat, maar op de borden en op elke kaart staat "Coupure Links" en "Coupure Rechts". Wie verstopt leest het bord en wie zoekt kijkt op de kaart, dus die twee staan in de lijst en "Coupure" niet. `npm run streets -- --all` toont welke officiële namen niet zo op de kaart staan; bij de laatste controle (2026-12-07) waren dat enkel parken, paadjes en straten in aanleg, zonder ander geval met een andere lengte
- "Groot op de kaart" houdt de context vast op de Kaart-tab (chip met ×)
- Coördinaten-onderblad: eigen positie kopiëren, geplakte coördinaten nakijken (in het veld, afstand tot fiets en jou, uitgesloten zone, pin op de kaart)
- Toast bovenaan onder de kopbalk, 4,5 s, tik om te sluiten, "Ongedaan maken", balkje dat aftelt
- Rondleiding "Hoe werkt het spel" (`TOUR_LOCAL`, 6 stappen, onderblad type `tour`): bereikbaar onder Meer en in wizardstap 1; verandert niets aan het spel
- Desktop (>= 900px, `isDesktop()`): kaart links altijd zichtbaar met haar knoppen (`mapVisible()`), vaste kolom rechts (`--side`, versleepbaar 360–720 px via `#side-resizer`, bewaard in localStorage `sideWidth`) met tabs Flop · Meer; geen Kaart-tab (`render()` zet 'map' om naar 'cards'); onderbladen vullen de kolom. Het desktopblok staat onderaan styles.css zodat het de basisregels overschrijft
- Bevestigingen gebeuren in de pagina zelf (geen `confirm()`/`alert()`)

---

## Spelserver

### Waarom zo
Eisen van de eigenaar: enorm betrouwbaar, gratis, en het ene team mag niet in het spel van het andere kunnen kijken. En: het sociale deel blijft in de chat; de server zorgt er enkel voor dat een kaart die bij team A opgelost is, dat ook bij team B is, met dezelfde volgende kaart. Daarom: één Durable Object per spel (alles van een spel wordt één voor één verwerkt, dus twee teams die tegelijk dezelfde kaart oplossen geeft één duidelijke uitkomst), gewone HTTP-verzoeken met polling (geen WebSockets: eenvoudiger en bestand tegen slecht bereik), en zo weinig mogelijk op de server.

### server/worker.js
- `GET /api/ping`; `POST /api/games {zoneLock}` -> `{code, key, team: 0}`; `/api/games/:code/` + `state` (GET, `?v=` = laatst geziene versie, antwoord `{v, seen}` als er niets veranderde), `join`, `leave`, `bike`, `solve`, `reopen`, `found`, `unfound`, `confirm`, `deny`, `progress` (POST). Toegang met `Authorization: Bearer <teamsleutel>` (20 tekens).
- `solve {card, by: 'us'|'them', answer?, copy?}`: de kaart moet in de flop liggen. `by` zegt wie eerst was, gezien vanuit het team dat tikt. Ligt de kaart er al uit met hetzelfde team als eerste, dan vult de aanroep enkel aan (zo vult het team dat eerst was later zijn antwoord in, of verbetert het); met het andere team als eerste: 409. `answer` (enkel bij `by: 'us'`) is het antwoord dat het team in de chat kreeg, in de vorm van `Game.solve` (`{answer, position, wijk, three}`, of `{copy: {card, ...}}` bij de museumkaart); de server kijkt enkel na dat het bij de vraag past (`Answers.validatePayload` + `Answers.options`), want de app tekent er zones mee. `copy` (bij `by: 'them'` op de museumkaart): welke vraag gekopieerd werd.
- `reopen {card, at?}`: beide teams mogen het; de kaart gaat terug bij de open kaarten en de antwoorden erbij worden gewist. Kan niet zolang een museumkaart die vraag kopieerde. `at` = het tijdstip van het oplossen dat het toestel zag: werd de kaart intussen teruggezet en opnieuw opgelost, dan weigert de server (409) en blijft dat nieuwe oplossen staan. Let op: de flop is altijd de eerste 4 open kaarten per fase, dus na meerdere keren terugzetten kan een kaart ook terug in het deck belanden (de app zegt dan "terug in het deck").
- `GameRoom.handle(action, input)`: de stand staat als één object in de opslag van het Durable Object (`game`): `{ code, zoneLock, v, teams: [{key, bike, checklist, pct, answers: {[kaartnummer]: antwoord}}, ...], solved: {[kaartnummer]: {by, at, copy}}, order, startedAt, found: [per team {at, position} of null], denied, ended: {winner, at} }`. `solved` en `order` zijn gedeeld; `answers` is per team. De flop wordt nooit bewaard maar telkens nagespeeld uit `order` (`flop()`, zelfde `CardManager` als de app): een opgeloste kaart die op dat moment niet in de nagespeelde flop ligt (ze kwam erin door een kaart die later teruggezet werd) gaat rechtstreeks naar `discarded`.
- `view(game, team)` bouwt ALLES wat naar een toestel gaat. Van het andere team zit daar enkel in: of het meedoet, of zijn fiets verstopt is, of het de app open heeft (`opponent.seen`, seconden geleden), welke kaarten opgelost zijn en door wie (`solved: [{i, by, at, copy?}]`) en, bij hun melding "fiets gevonden", hoe ver hun gsm van JULLIE fiets staat (`found.them.distance`). Het veld `answer` zit enkel bij kaarten waarop het eigen team eerst was. Nooit: fiets, checklist, sleutel, of de antwoorden, posities en wijken die het andere team invulde. Wie iets toevoegt aan `view`, breidt ook de lektest in test-api.mjs uit.
- Enige uitzondering: na `ended` bevat `opponent` ook `bike` en `pct` (zoekgebied over). `pct` meldt elke app zelf (`progress`, na elke herberekening van de zones); tijdens het spel krijgt de tegenstander het niet. Na `ended` weigert de server alles behalve `state`, `progress` en `join` (409 "Het spel is gedaan.").
- Aanwezigheid (`seen`) staat enkel in het geheugen van het Durable Object, niet in de opslag: na een slaap is ze onbekend (null).
- Kaarten zijn nummers in het deck (`deck[i]`), in de app kaart-ID's (`${seed}_${index}`); `Game.applyView` en `solveOnline` zetten om.
- `sig`: vingerafdruk van het deck en van de afspraken tussen app en server (`Answers.deckSignature`; bevat per kaart fase, type, vraag, straal, afstand, soort plek en of er een antwoord hoort, plus `PROTOCOL` in answers.js). Verschilt die (oude versie in de cache), dan neemt de app de stand niet over en toont ze "Werk de app bij". Verhoog `PROTOCOL` als app en server anders met elkaar gaan praten.
- Een spel wist zichzelf na 14 dagen (`alarm`). Foute sleutels: na 30 per 10 minuten per spel krijgen verdere foute sleutels 429. Een juiste sleutel werkt altijd: wie enkel de spelcode kent, kan de teams niet buitensluiten.
- `join` zonder sleutel (het tweede team) kan maar één keer. Het toestel stuurt een zelfgekozen `ticket` mee (20 tekens, bewaard in localStorage): ging het antwoord verloren, dan geeft dezelfde aanroep met hetzelfde ticket dezelfde sleutel terug. `leave` (enkel het tweede team, enkel zolang het geen fiets verstopte) maakt de plaats weer vrij, voor wie per vergissing de spelcode opende in plaats van de teamlink; `Online.leave()` doet dat vanzelf.
- De fietsen liggen vast zodra er ooit een kaart opgelost is (`game.played`), ook als die kaart later teruggezet wordt. Daarvoor mag `bike` opnieuw (een verloren antwoord).
- De server gebruikt dezelfde code en data als de app via `server/engine.generated.js` (gemaakt door `server/build.mjs`, draait vanzelf bij `wrangler dev/deploy`, staat in .gitignore).

### answers.js (`Answers`)
Pure functies zonder opslag of scherm: `hide(card, bike, checklist)`, `position`, `distance`, `wijk`, `elim` (wat je antwoordt over een fiets), `options(card)`, en `validatePayload(card, payload)` (klopt de positie, wijk of 3 wijken bij de vraag?). `Game.hideAnswer` enz. roepen dit aan; de server gebruikt `validatePayload`, `options` en `deckSignature`. Het antwoord berekenen uit een fiets (`choices`, `resolve`) staat niet in de app maar in server/test-answers.mjs: enkel de tests spelen het team dat in de chat antwoordt.

### online.js (`Online`)
- `session` `{code, key, team, seenDenied, sentPct}` en laatste `view` in localStorage (`onlineSession`). `available` = er is een server (ping, of ooit gezien op dit adres).
- `create`, `join(code, key)`, `act(action, body, own)`, `sync()`, `leave()`, `reportProgress(pct)`; `onView(view, vorige, own)` bij elke nieuwe stand (`own` = wat `act` meekreeg: deze stand volgt op een tik op dit toestel), `onStatus()` als `offline`/`gone`/`failed`/`oppActive` verandert.
- Een toestel mag nooit stil achterblijven: gooit `onView` een fout, dan blijft de vorige stand gelden (`apply` geeft false, `failed` = true, kopbalk "herlaad de app") en haalt de volgende poll alles opnieuw op. Na het laden van de pagina vraagt de eerste `sync` altijd de volledige stand (`fresh`), dus herladen zet een toestel altijd juist. De klok van een verzoek (10 s) loopt tot het hele antwoord binnen is. Enkel een 403/404 van de spelserver zelf (JSON met `error`) betekent "spel weg" (`gone`); al de rest is "geen verbinding". `schedule()` plant altijd opnieuw, ook na een fout.
- `now()` = tijd volgens de server (`clock` = verschil met de klok van het toestel), voor de speeltijd. `oppActive`: de tegenstander haalde minder dan 30 s geleden de stand op (true), niet (false) of onbekend (null).
- Polling: 3 s als het spel nog niet gestart is of er een melding "fiets gevonden" loopt, anders 6 s (zo lang duurt het hoogstens voor een opgeloste kaart ook bij het andere team weg is); na het einde 20 s; na 10 minuten zonder wijziging of tik 20 s, na een uur 2 minuten; niet als de pagina verborgen is; meteen bij focus/terug online. Elke poll houdt het Durable Object ~10 s wakker en die rekentijd is op het gratis abonnement beperkt (13.000 GB-s per dag; een spel van 3 uur kost ongeveer 1.400), vandaar het vertragen.
- Links: `#spel=CODE` (andere team) en `#team=CODE.SLEUTEL` (eigen team; wie die heeft, ziet de fiets). De sleutel wordt meteen uit de adresbalk gehaald.

### ui-online.js
- `onServerView(view, vorige, own)`: `Game.applyView(view)` bouwt gameData, flop en zones opnieuw op uit de stand en schrijft ze in de gewone lokale opslag (de kaart en de zones werken dus ook zonder bereik). Daarna meldingen voor wat veranderde tegenover de stand op dit toestel: "De tegenstander was eerst: …", "Vul het antwoord in: …", "vraag → antwoord" (een teamgenoot vulde in), "Terug in de flop: …", "nieuw: …". De kaart van een tik op dit toestel (`own`) krijgt de melding van die tik en haar venster gaat dicht; een ander open kaartvenster volgt de stand (`syncSheetMode`). Typt iemand in het onderblad, dan wordt enkel de melding getekend (`renderToastOnly`).
- `solveOnline(card, by, answer, text, toMap)` / `reopenOnline(cardId)` -> `cardAction(action, body, own)`: stuurt de tik naar de server; een weigering (bv. beide teams tikten "Wij") komt als melding in het venster.
- `pendingAnswers()`: kaarten die de tegenstander al uit de flop haalde met jullie als eerste. Ze staan bovenaan de Flop ("Antwoord invullen"), tellen mee in `waitingCount()` (cijfer op de Flop-tab, in de titel van het tabblad en op het app-icoon: `updateBadge`) en geven een melding die blijft staan tot je ze opent (`showToast(tekst, false, { sticky, action })`, `runToastAction`, `toastActionValid`). Ook "fiets gevonden" van de tegenstander en "fiets niet gevonden" blijven staan. Daarbij: trillen (`vibrate`).
- `onlineWait()`: waarom er nu geen kaart opgelost kan worden (tegenstander doet nog niet mee of verstopt nog, spel gedaan, spel weg van de server). Het kaartvenster toont dan enkel de kaart en die reden.
- Fiets gevonden: `foundSheet()` (onderblad `type: 'found'`) heeft drie toestanden volgens `foundSide()`: zij melden (bevestig of ontken; opent vanzelf als er geen ander venster open staat), wij meldden (wacht, intrekken) of nog niets (melden). Bevestigen is twee tikken ("Ja · gevonden", dan "Bevestig" op een andere plek), want het einde kan niet teruggedraaid worden. Einde: `showEnd()` opent `endSheet()` (`type: 'end'`) en zet beide fietsen op de kaart (`showBikeOnMap` -> `setOpponentBikeMarker`, `fitToBikes`). `gameEnded()` schakelt kaarten oplossen, de fietsknop en "Verder zonder server" uit.
- `scoreBlock()` bovenaan de Flop: speeltijd (`#clock`, tikt elke 5 s), % nog mogelijk (`#pct-left`, bijgewerkt door `UI.zonesUpdated`), kaarten wij – zij, en de knop/rij voor "Fiets gevonden" of de eindstand.
- Wizard stap 1: `onlineStartScreen` (spel maken / meedoen / "Spelen zonder internet") en `onlineShareScreen` (code en teamlink delen).
- Meer: teamlink delen, verbindingsstatus, "Verder zonder server" (`Online.leave()`: het spel loopt lokaal verder, als noodrem).
- Eigen rondleiding (`TOUR_ONLINE`); `tourSteps()` kiest.

### Lokaal draaien en uitrollen
- `npm run dev` (wrangler dev, poort 8787; in `.claude/launch.json` als "server"). Let op: wrangler dev leest de lijst van statische bestanden bij de start. Na het wijzigen of toevoegen van een app-bestand de server herstarten, anders krijgt de browser het oude bestand (zelfde ETag).
- `npm run streets` maakt data/streets.json opnieuw (haalt de drie bronnen op, duurt een halve minuut). Nodig als `GAME_RADIUS` of het centrum verandert.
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
- `sentPositions`: `{ seed, positions: { [kaart-ID]: "lat, lng" } }`, de positie die je per kaart doorstuurde
- `joinTicket:CODE`: ticket waarmee dit toestel als tweede team meedeed (zie `join` op de server)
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
11. De flop op de server (`flop()` in server/worker.js) en in de app (`Game.applyView`) moeten dezelfde afspeelregels volgen, anders zien de teams andere kaarten. Een antwoord waar geen zone van te maken valt, mag `applyView` nooit laten stoppen (try/catch per kaart): de flop gaat voor. Antwoordlogica staat enkel in answers.js (gedeeld), niet apart in server/worker.js of game.js.
13. De server rekent geen antwoorden uit en stuurt geen vragen door: dat blijft in de chat (keuze van de eigenaar). Bouw dat niet opnieuw in zonder het te vragen.
12. Spelen zonder server moet blijven werken (GitHub Pages): online code staat achter `Online.session` / `Online.available`.

## Later (besproken, nog niet gebouwd)
- Rand-van-speelveld vraag, meer optionele regels, andere steden
