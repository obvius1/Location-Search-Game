// Verbinding met de spelserver (server/worker.js). Komt de app van een adres zonder server
// (bv. GitHub Pages), dan blijft alles werken zoals voorheen: elk toestel houdt zijn eigen spel bij.
//
// De server houdt de flop van beide teams gelijk: dit bestand haalt de stand op (om de paar seconden)
// en stuurt door welke kaart opgelost is. Vragen en antwoorden gaan via de chat tussen de teams.
// Wat de stand betekent voor het scherm, staat in ui-online.js (onServerView).

const ONLINE_KEY = 'onlineSession';
const SERVER_SEEN_KEY = 'serverSeen';
const POLL_IDLE_MS = 6000;
const POLL_BUSY_MS = 3000;      // het spel is nog niet gestart, of er loopt een melding "fiets gevonden"
// Gebeurt er lang niets (een vergeten tabblad), dan veel trager: elke keer ophalen houdt het spel op de
// server ongeveer 10 seconden wakker, en die rekentijd is op het gratis abonnement beperkt per dag.
const QUIET_AFTER_MS = 10 * 60 * 1000;
const POLL_QUIET_MS = 20000;
const SLEEP_AFTER_MS = 60 * 60 * 1000;
const POLL_SLEEP_MS = 120000;
const CODE_RE = '[A-Za-z0-9]{6}(?:-[Zz])?';
const KEY_RE = '[A-Za-z0-9]{20}';

class OnlineError extends Error {
    /** @param fromServer - het antwoord kwam van de spelserver zelf (en niet van bv. een wifi-inlogpagina) */
    constructor(message, status, fromServer = false) {
        super(message);
        this.status = status;
        this.fromServer = fromServer;
    }
}

const Online = {
    available: false,   // staat er een spelserver achter dit adres?
    session: null,      // { code, key, team, seenDenied, sentPct }
    view: null,         // laatste stand van de server (zie view() in server/worker.js)
    offline: false,     // de laatste poging om de stand op te halen mislukte
    gone: false,        // de server kent dit spel of deze sleutel niet meer
    outdated: false,    // de server heeft andere kaarten dan deze app: eerst de app bijwerken
    failed: false,      // de laatste stand kon niet verwerkt worden op dit toestel; bij de volgende keer opnieuw
    fresh: true,        // net geladen: de eerste keer de volledige stand ophalen, ook als de versie al bekend is
    clock: 0,           // klok van de server min de klok van dit toestel (ms), voor de speeltijd
    oppActive: null,    // heeft de tegenstander de app open? null = onbekend
    reporting: false,
    lastActive: Date.now(),   // laatste wijziging in het spel of tik op dit toestel
    onView: null,       // (view, vorige, own) => {} bij elke nieuwe stand; own = wat act() meekreeg
    onStatus: null,     // () => {} als offline/gone/failed/oppActive verandert
    timer: null,
    syncing: false,

    /* ===== Opslag ===== */

    load() {
        try {
            const saved = JSON.parse(localStorage.getItem(ONLINE_KEY));
            if (saved && saved.session && saved.session.code && saved.session.key) {
                this.session = saved.session;
                this.view = saved.view || null;
            }
        } catch { /* geen of kapotte opslag: geen online spel */ }
    },

    save() {
        try {
            if (this.session) localStorage.setItem(ONLINE_KEY, JSON.stringify({ session: this.session, view: this.view }));
            else localStorage.removeItem(ONLINE_KEY);
        } catch { /* enkel deze sessie */ }
    },

    /* ===== Verzoeken ===== */

    async request(method, path, body, key = this.session && this.session.key, timeout = 10000) {
        const controller = new AbortController();
        // De klok loopt tot het hele antwoord binnen is: een verbinding die halverwege blijft hangen, telt als mislukt
        const timer = setTimeout(() => controller.abort(), timeout);
        let response, data = null;
        try {
            response = await fetch('./api' + path, {
                method,
                cache: 'no-store',
                signal: controller.signal,
                headers: {
                    ...(body ? { 'content-type': 'application/json' } : {}),
                    ...(key ? { authorization: 'Bearer ' + key } : {})
                },
                body: body ? JSON.stringify(body) : undefined
            });
            try { data = await response.json(); } catch { /* geen JSON: geen spelserver, een storing of afgebroken */ }
        } catch {
            throw new OnlineError('Geen verbinding. Probeer opnieuw.', 0);
        } finally {
            clearTimeout(timer);
        }
        if (controller.signal.aborted) throw new OnlineError('Geen verbinding. Probeer opnieuw.', 0);
        if (!response.ok || !data) throw new OnlineError((data && data.error) || 'De server antwoordt niet. Probeer opnieuw.', response.status, !!(data && data.error));
        return data;
    },

    /** Kijk bij de start of dit adres een spelserver heeft */
    async detect() {
        let seen = false;
        try { seen = localStorage.getItem(SERVER_SEEN_KEY) === 'true'; } catch { /* onbekend */ }
        if (this.session) { this.available = true; return; }
        try {
            const data = await this.request('GET', '/ping', null, null, 3000);
            this.available = data.ok === true;
            if (this.available && !seen) { try { localStorage.setItem(SERVER_SEEN_KEY, 'true'); } catch { /* enkel deze sessie */ } }
        } catch (error) {
            // Even geen bereik op een adres dat wel een server heeft: toon toch het online startscherm
            this.available = seen && error.status === 0;
        }
    },

    /* ===== Spel maken, meedoen, verlaten ===== */

    async create(zoneLock) {
        this.enter(await this.request('POST', '/games', { zoneLock }, null));
        await this.sync();
    },

    /** Met enkel de code: als het andere team. Met de teamsleutel erbij: als teamgenoot. */
    async join(code, key = null) {
        this.enter(await this.request('POST', `/games/${code}/join`, key ? {} : { ticket: this.ticket(code) }, key));
        await this.sync();
    },

    /**
     * Meedoen als het tweede team kan maar één keer. Gaat het antwoord verloren (slecht bereik), dan
     * herkent de server dit toestel aan zijn ticket en geeft hij dezelfde teamsleutel opnieuw.
     */
    ticket(code) {
        const name = 'joinTicket:' + code;
        try {
            let ticket = localStorage.getItem(name);
            if (!ticket) {
                const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
                ticket = [...crypto.getRandomValues(new Uint8Array(20))].map(b => letters[b % letters.length]).join('');
                localStorage.setItem(name, ticket);
            }
            return ticket;
        } catch { return undefined; }   // geen opslag: dan kan opnieuw proberen niet, meedoen wel
    },

    enter(result) {
        this.session = { code: result.code, key: result.key, team: result.team, seenDenied: 0 };
        this.view = null;
        this.offline = false;
        this.gone = false;
        this.outdated = false;
        this.failed = false;
        this.oppActive = null;
        this.lastActive = Date.now();
        this.save();
        this.schedule();
    },

    leave() {
        clearTimeout(this.timer);
        // Meegedaan als het tweede team maar nog geen fiets verstopt (bv. per vergissing de spelcode geopend
        // in plaats van de teamlink): de plaats komt weer vrij voor het echte tweede team
        const s = this.session;
        if (s && s.team === 1 && this.view && !this.view.bike && !this.gone) this.request('POST', `/games/${s.code}/leave`, {}, s.key).catch(() => {});
        this.session = null;
        this.view = null;
        this.offline = false;
        this.gone = false;
        this.outdated = false;
        this.failed = false;
        this.oppActive = null;
        this.save();
    },

    /* ===== Stand ophalen ===== */

    /**
     * Neem een stand van de server over.
     * @returns false als dit toestel de stand niet kon verwerken. De vorige stand blijft dan gelden,
     *          zodat de volgende keer alles opnieuw opgehaald wordt (en niet "niets veranderd" terugkomt).
     */
    apply(view, own = null) {
        if (!view || !view.code || !this.session || view.code !== this.session.code) return true;   // { v }: niets veranderd
        if (this.view && view.v < this.view.v) return true;                                           // ouder antwoord dat later binnenkwam
        const previous = this.view;
        this.view = view;
        this.lastActive = Date.now();
        if (Number.isFinite(view.now)) this.clock = view.now - Date.now();
        this.oppActive = this.isActive(view.opponent.seen);
        try {
            if (this.onView) this.onView(view, previous, own);
        } catch (error) {
            console.error('De stand van de server kon niet verwerkt worden:', error);
            this.view = previous;
            this.setFailed(true);
            return false;
        }
        this.setFailed(false);
        this.save();
        return true;
    },

    /** Het scherm verwittigen; een fout daar mag het ophalen van de stand nooit stilleggen */
    notify() {
        try { if (this.onStatus) this.onStatus(); } catch (error) { console.error(error); }
    },

    setStatus(offline, gone = false) {
        if (this.offline === offline && this.gone === gone) return;
        this.offline = offline;
        this.gone = gone;
        if (offline || gone) this.oppActive = null;
        this.notify();
    },

    setFailed(failed) {
        if (this.failed === failed) return;
        this.failed = failed;
        this.notify();
    },

    /** Een toestel met de app open haalt om de paar seconden de stand op */
    isActive(seen) { return Number.isFinite(seen) && seen < 30; },

    setPresence(seen) {
        const active = this.isActive(seen);
        if (active === this.oppActive) return;
        this.oppActive = active;
        this.notify();
    },

    /** Tijd volgens de server: de klokken van twee gsm's lopen zelden gelijk */
    now() { return Date.now() + this.clock; },

    async sync() {
        if (!this.session || this.syncing) return;
        const session = this.session;
        this.syncing = true;
        try {
            // Net geladen: altijd de volledige stand. Zo zet herladen een toestel dat achterliep altijd weer juist.
            const known = this.view && !this.fresh ? this.view.v : 0;
            const view = await this.request('GET', `/games/${session.code}/state?v=${known}`);
            if (this.session !== session) return;
            this.fresh = false;
            this.setStatus(false);
            if (view.code) this.apply(view);
            else this.setPresence(view.seen);   // niets veranderd: enkel of de tegenstander de app open heeft
        } catch (error) {
            if (this.session !== session) return;
            // 403/404 van de spelserver zelf: het spel is gewist (na twee weken) of de sleutel klopt niet meer.
            // Een 404 van iets anders (bv. een wifi-inlogpagina) is gewoon geen verbinding.
            if ((error.status === 403 || error.status === 404) && error.fromServer) this.setStatus(false, true);
            else this.setStatus(true);
        } finally {
            this.syncing = false;
        }
    },

    /**
     * Een actie van dit team (bike, solve, reopen, found, unfound, confirm, deny).
     * Gooit een OnlineError bij een weigering.
     * @param own - gaat mee naar onView, zodat het scherm weet dat deze stand het gevolg is van een tik hier
     */
    async act(action, body = {}, own = null) {
        const session = this.session;
        try {
            const view = await this.request('POST', `/games/${session.code}/${action}`, body);
            if (this.session !== session) return;
            this.setStatus(false);
            if (!this.apply(view, own)) throw new OnlineError('Gelukt, maar dit toestel kon de stand niet tonen. Herlaad de app.', 0);
        } catch (error) {
            // De stand hier loopt mogelijk achter (bv. het andere team loste de kaart net op): meteen bijwerken
            if (error.status === 409) this.sync();
            throw error;
        }
    },

    schedule() {
        clearTimeout(this.timer);
        if (!this.session || this.gone || document.hidden) return;
        this.timer = setTimeout(async () => {
            try { await this.sync(); } finally { this.schedule(); }
        }, this.pollDelay());
    },

    pollDelay() {
        const quiet = Date.now() - this.lastActive;
        if (quiet > SLEEP_AFTER_MS) return POLL_SLEEP_MS;
        if (quiet > QUIET_AFTER_MS) return POLL_QUIET_MS;
        const view = this.view;
        if (view && view.ended) return POLL_QUIET_MS;   // enkel nog de eindstand van de tegenstander kan bijwerken
        const busy = !view || !view.bike || !view.opponent.hidden || view.found.us || view.found.them;
        return busy ? POLL_BUSY_MS : POLL_IDLE_MS;
    },

    /**
     * Meld hoeveel van het speelveld jullie nog over hebben. De tegenstander ziet dat pas in de
     * eindstand. Mislukt het, dan gaat het mee met de volgende wijziging.
     */
    async reportProgress(pct) {
        const session = this.session;
        if (!session || !this.view || !this.view.startedAt || this.gone || this.outdated || this.reporting || !Number.isFinite(pct)) return;
        const value = Math.round(pct * 10) / 10;
        if (session.sentPct === value) return;
        this.reporting = true;
        try {
            await this.request('POST', `/games/${session.code}/progress`, { pct: value });
            if (this.session === session) { session.sentPct = value; this.save(); }
        } catch { /* geen bereik: later opnieuw */ }
        this.reporting = false;
    },

    /** Iemand gebruikt de app: weer vlot ophalen */
    touch() {
        const slow = Date.now() - this.lastActive > QUIET_AFTER_MS;
        this.lastActive = Date.now();
        if (slow && this.session && !document.hidden) this.sync().finally(() => this.schedule());
    },

    /** Start het ophalen: meteen één keer, daarna om de paar seconden zolang de app zichtbaar is */
    start() {
        const now = () => { if (this.session && !document.hidden) this.sync().finally(() => this.schedule()); else this.schedule(); };
        document.addEventListener('visibilitychange', now);
        window.addEventListener('online', now);
        window.addEventListener('focus', now);
        document.addEventListener('pointerdown', () => this.touch(), { passive: true });
        now();
    },

    /* ===== Links om door te sturen ===== */

    base() { return location.origin + location.pathname; },
    /** Voor het andere team: enkel de spelcode */
    gameLink() { return `${this.base()}#spel=${this.session.code}`; },
    /** Voor je eigen team: met de teamsleutel. Wie deze link heeft, ziet jullie fiets. */
    teamLink() { return `${this.base()}#team=${this.session.code}.${this.session.key}`; },

    /** Haal een spelcode (en eventueel teamsleutel) uit een link of uit wat iemand intikt */
    parseInvite(text) {
        const t = String(text || '').trim();
        let m = t.match(new RegExp(`team=(${CODE_RE})\\.(${KEY_RE})`)) || t.match(new RegExp(`^(${CODE_RE})\\.(${KEY_RE})$`));
        if (m) return { code: m[1].toUpperCase(), key: m[2].toUpperCase() };
        m = t.match(new RegExp(`spel=(${CODE_RE})`)) || t.match(new RegExp(`^(${CODE_RE})$`));
        return m ? { code: m[1].toUpperCase() } : null;
    },

    /** Uitnodiging uit het adres (#spel=… of #team=…); haalt ze meteen uit de adresbalk */
    inviteFromHash() {
        const invite = this.parseInvite(location.hash);
        if (location.hash && invite) {
            try { history.replaceState(null, '', location.pathname + location.search); } catch { /* adres blijft staan */ }
        }
        return invite;
    }
};
