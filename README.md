# 🎯 Gent Location Game

Een locatiegebaseerd spel voor 2 teams in Gent, geïnspireerd door Jet Lag: The Game. Elk team verstopt een fiets — het andere team probeert die te vinden via kaarten, vragen en uitsluitingszones op de kaart.

## 🎮 Spelconcept

- **2 teams**, elk met een fiets die ze verstoppen in Gent
- **Hider**: verstopt de fiets, neemt 6 foto's en noteert straatnaam, eenrichting en boom, en beantwoordt vragen van het andere team
- **Seeker**: voert taken uit op kaarten, stelt vragen aan de hider via WhatsApp/Messenger, en probeert de fiets te lokaliseren via uitsluitingszones op de kaart
- **Doel**: als eerste de fiets van het andere team vinden

### Speelveld
- **Locatie**: Gent (België)
- **Radius**: 3,5 km rond de WEC
- Locaties buiten deze zone zijn ongeldig

## 🕹️ Hoe te spelen

1. **Nieuw spel**: beide teams kiezen **exact dezelfde** spelcode. De optionele regel zit in de code (`-Z` achteraan), dus die is vanzelf gelijk
2. **Verstop de fiets**: zet de fiets op de kaart (GPS of tikken, versleep de pin) en vul de checklist in
3. **De flop**: beide teams zien dezelfde kaarten, 4 per fase (tab **Flop**)
4. **Wie was eerst?**: open een kaart en kies **Wij** of **De tegenstander**
   - **Wij**: vul het antwoord van de tegenstander in, de app tekent een uitgesloten zone op de kaart
   - **De tegenstander**: de app toont meteen wat jij moet antwoorden over je fiets
5. **Volgende kaart**: de kaart verlaat de flop en de volgende kaart van die fase komt op dezelfde plek
6. **Zoekgebied verkleint**: de tab **Kaart** toont hoeveel procent van het speelveld nog mogelijk is
7. **Fiets gevonden**: het team dat als eerste de fiets van de tegenstander vindt, wint

### Met of zonder server
De app werkt op twee manieren, afhankelijk van waar ze gehost wordt:

- **Met de spelserver (Cloudflare)**: één team maakt een spel en deelt de spelcode; teamgenoten doen mee met de teamlink. Vragen, antwoorden, bewijsfoto's en GPS-coördinaten gaan nog altijd via WhatsApp/Messenger. De server houdt enkel de flop gelijk: lost een team een kaart op, dan is ze ook bij het andere team (en bij elke teamgenoot) opgelost en komt bij iedereen dezelfde volgende kaart. Geen team kan de fiets of de ingevulde antwoorden van het andere team zien. Dat een fiets gevonden is, zeggen de teams ook in de chat: de app kent geen einde en toont de fiets van de tegenstander nooit.
- **Zonder server (GitHub Pages, of "Spelen zonder internet")**: alles verloopt lokaal zoals hierboven beschreven. Antwoorden, bewijsfoto's en GPS-coördinaten worden via chat gedeeld.

## 🗺️ Vragen

Bij elke vraag toont de kaart waar ze over gaat. Was de tegenstander eerst, dan berekent de app jouw antwoord op basis van de locatie van je fiets:

| Type | Vraag |
|---|---|
| **R40** | Binnen of buiten de R40 binnenring? |
| **Leie-Schelde** | Noorden of zuiden van de Leie-Schelde lijn? |
| **Weba/IKEA** | Dichter bij Weba of IKEA? |
| **Dampoort** | Oosten of westen van Dampoort-station? |
| **Watersportbaan** | Oosten of westen van de watersportbaantip? |
| **Spoorlijn buffer** | Binnen 800m van de spoorlijn Oostende–Antwerpen? |
| **Afstand van fiets** | Is de fiets binnen X meter van een bepaalde positie? *(plak de coördinaten van de tegenstander)* |
| **Verste POI** | Welke [POI] is zeker NIET de dichtste? *(Voronoi-cel exclusion)* |
| **Radius POI** | Is er een [bibliotheek/ziekenhuis/watertoren] binnen X meter? |
| **Wijk** | In welke of aangrenzende wijk staat de fiets? |
| **Wijk elimineren** | Welke van deze 3 wijken kan je uitsluiten? |
| **Kopieer een vraag** | Museumkaart: stel een vraag opnieuw die al gesteld is *(elke vraag één keer)* |
| **Foto-hints** | Foto van links/rechts/voor/achter/beneden/gebouw *(hider stuurt via chat)* |

## ⚙️ Optionele spelregels

Kies je bij de start van een nieuw spel. De keuze staat in de spelcode (`-Z` achteraan = regel aan), zodat beide teams dezelfde hebben. Tijdens het spel liggen ze vast (zichtbaar onder **Meer**).

| Regel | Default | Beschrijving |
|---|---|---|
| **Geen taken in uitgesloten zones** | AAN | Taken mogen niet uitgevoerd worden in al-uitgesloten zones. De kaart toont of je in een open of uitgesloten zone staat |

## 🚀 Deployment

### Cloudflare (app + spelserver, gratis)
De app en de spelserver draaien samen als één Cloudflare Worker (`server/worker.js`), met één Durable Object per spel. Het gratis abonnement volstaat; een betaalkaart of eigen domein is niet nodig.

1. Maak een gratis account op [dash.cloudflare.com](https://dash.cloudflare.com)
2. `npm install`
3. `npx wrangler login` (opent de browser om toegang te geven)
4. `npm run deploy`
5. De app staat op `https://jet-lag-gent.<jouw-subdomein>.workers.dev`

Lokaal uitproberen: `npm run dev` (http://localhost:8787). Testen: `npm test` (spelcode) en, met de lokale server aan, `npm run test:api` (volledig spel met twee teams, kijkt na dat beide teams altijd dezelfde flop hebben en dat er niets van het andere team lekt).

Niet uitrollen met gewijzigde kaarten (`data/cards.json`) terwijl er een spel loopt: de kaartnummers van dat spel wijzen dan naar andere vragen.

### GitHub Pages (oud adres)
Op het GitHub Pages-adres staat enkel een doorverwijzing naar Cloudflare (`.github/verhuisd/`). De laatste versie zonder server is bewaard als tag `oude-versie`.

Die oude versie terug online zetten: op GitHub **Actions → GitHub Pages → Run workflow** en kies **oude versie**. Terug naar de doorverwijzing: hetzelfde met **doorverwijzing**.

## 🛠️ Technische details

### Bestandsstructuur
```
gent-location-game/
├── index.html              # PWA entry point
├── styles.css              # Mobile-first CSS
├── ui.js                   # Schermen (wizard, Kaart/Flop/Meer, onderbladen)
├── ui-online.js            # Schermen voor een spel met de spelserver
├── online.js               # Verbinding met de spelserver
├── game.js                 # Spelregels (flop, antwoorden, kopiëren, undo)
├── answers.js              # Antwoorden over een fiets (gedeeld door app en server)
├── map.js                  # Kaart, uitgesloten zones, kaartcontext, live locatie
├── cards.js                # Kaartensysteem + seed-based shuffling
├── geoUtils.js             # Geografische berekeningen
├── storage.js              # LocalStorage
├── service-worker.js       # Offline PWA support
├── version.js              # Versienummer (verhogen bij elke release)
├── manifest.json           # PWA manifest
├── data/
│   ├── cards.json          # Kaartdefinities (hider checklist + speelkaarten)
│   ├── geo-data.json       # POI-locaties (colruyts, bibliotheken, etc.)
│   ├── rules.json          # Vaste + optionele spelregels
│   ├── streets.json        # Officiële straatnamen in het speelveld (voorstellen bij het typen)
│   ├── stadswijken-gent.geojson  # GeoJSON met Gentse wijken
│   └── Oostende-Antwerpen-Spoorlijn(-Buffer).geojson  # Spoorlijn en 800 m-zone
├── icons/                  # PWA app icons
├── server/
│   ├── worker.js           # Spelserver (Cloudflare Worker + Durable Object per spel)
│   ├── build.mjs           # Bundelt de spelcode en data van de app voor de server
│   ├── test-engine.mjs     # Test van de gedeelde spelcode
│   ├── build-streets.mjs   # Maakt data/streets.json opnieuw (npm run streets)
│   ├── test-answers.mjs    # Enkel voor de tests: het antwoord van een team, berekend uit zijn fiets
│   └── test-api.mjs        # Test van de server: volledig spel met twee teams
├── wrangler.jsonc          # Cloudflare-configuratie
└── package.json            # Enkel voor de server (wrangler)
```

### Features
- ✅ **Werkt zonder server** — volledig client-side op GitHub Pages
- ✅ **Optionele spelserver** — op Cloudflare houdt de server de flop gelijk voor beide teams
- ✅ **Mobile-first** — geoptimaliseerd voor smartphones
- ✅ **PWA** — installeerbaar, werkt offline na eerste load
- ✅ **Live locatie** — blauw pulserende dot toont je huidige positie
- ✅ **Seed-based randomization** — identieke kaartvolgorde voor beide teams
- ✅ **Exacte uitsluitingszones** — wiskundig berekende polygonen (Voronoi, Sutherland-Hodgman)
- ✅ **Undo** — laatste actie ongedaan maken via de melding bovenaan
- ✅ **Fiets verbergen** — je eigen fiets is standaard verborgen op je scherm
- ✅ **Coördinaten** — je positie kopiëren en coördinaten van de tegenstander nakijken

### Kaarten aanpassen
Bewerk `data/cards.json` om kaarten toe te voegen of aan te passen:
```json
{
  "task": "Beschrijving van de task",
  "question": "Vraag aan de tegenstander?",
  "phase": 1,
  "answerType": "r40"
}
```

### Browser vereisten
- Moderne browser (Chrome, Safari, Firefox, Edge)
- Geolocation API support
- JavaScript enabled
- HTTPS (vereist voor geolocation — GitHub Pages gebruikt automatisch HTTPS)

## 🐛 Problemen?

- **Locatie werkt niet**: Controleer browser-permissies voor locatietoegang
- **Kaarten niet hetzelfde**: Zorg dat beide spelers exact dezelfde seed gebruiken
- **Site niet bereikbaar**: Wacht een paar minuten na het activeren van GitHub Pages

---

Made with ❤️ for playing in Gent! Veel plezier! 🎉
