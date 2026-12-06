// Verbinding met de spelserver (server/worker.js). Komt de app van een adres zonder server
// (bv. GitHub Pages), dan blijft alles werken zoals voorheen: elk toestel houdt zijn eigen spel bij.
//
// De server is de baas over het spel: dit bestand haalt de stand op (om de paar seconden) en
// stuurt acties door. Wat de stand betekent voor het scherm, staat in ui.js (onServerView).

const ONLINE_KEY = 'onlineSession';
const SERVER_SEEN_KEY = 'serverSeen';
const POLL_IDLE_MS = 6000;
const POLL_BUSY_MS = 3000;      // er loopt een vraag, of het spel is nog niet gestart
// Gebeurt er lang niets (een vergeten tabblad), dan veel trager: elke keer ophalen houdt het spel op de
// server ongeveer 10 seconden wakker, en die rekentijd is op het gratis abonnement beperkt per dag.
const QUIET_AFTER_MS = 10 * 60 * 1000;
const POLL_QUIET_MS = 20000;
const SLEEP_AFTER_MS = 60 * 60 * 1000;
const POLL_SLEEP_MS = 120000;
const CODE_RE = '[A-Za-z0-9]{6}(?:-[Zz])?';
const KEY_RE = '[A-Za-z0-9]{20}';

class OnlineError extends Error {
    constructor(message, status) {
        super(message);
        this.status = status;
    }
}

const Online = {
    available: false,   // staat er een spelserver achter dit adres?
    session: null,      // { code, key, team, seenRejected }
    view: null,         // laatste stand van de server (zie view() in server/worker.js)
    offline: false,     // de laatste poging om de stand op te halen mislukte
    gone: false,        // de server kent dit spel of deze sleutel niet meer
    outdated: false,    // de server heeft andere kaarten dan deze app: eerst de app bijwerken
    lastActive: Date.now(),   // laatste wijziging in het spel of tik op dit toestel
    onView: null,       // (view, vorige) => {} bij elke nieuwe stand
    onStatus: null,     // () => {} als offline/gone verandert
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
        const timer = setTimeout(() => controller.abort(), timeout);
        let response;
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
        } catch {
            throw new OnlineError('Geen verbinding. Probeer opnieuw.', 0);
        } finally {
            clearTimeout(timer);
        }
        let data = null;
        try { data = await response.json(); } catch { /* geen JSON: geen spelserver of een storing */ }
        if (!response.ok || !data) throw new OnlineError((data && data.error) || 'De server antwoordt niet. Probeer opnieuw.', response.status);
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
        this.enter(await this.request('POST', `/games/${code}/join`, {}, key));
        await this.sync();
    },

    enter(result) {
        this.session = { code: result.code, key: result.key, team: result.team, seenRejected: 0 };
        this.view = null;
        this.offline = false;
        this.gone = false;
        this.outdated = false;
        this.lastActive = Date.now();
        this.save();
        this.schedule();
    },

    leave() {
        clearTimeout(this.timer);
        this.session = null;
        this.view = null;
        this.offline = false;
        this.gone = false;
        this.outdated = false;
        this.save();
    },

    /* ===== Stand ophalen ===== */

    apply(view) {
        if (!view || !view.code || !this.session || view.code !== this.session.code) return;   // { v }: niets veranderd
        if (this.view && view.v < this.view.v) return;                                           // ouder antwoord dat later binnenkwam
        const previous = this.view;
        this.view = view;
        this.lastActive = Date.now();
        this.save();
        if (this.onView) this.onView(view, previous);
    },

    setStatus(offline, gone = false) {
        if (this.offline === offline && this.gone === gone) return;
        this.offline = offline;
        this.gone = gone;
        if (this.onStatus) this.onStatus();
    },

    async sync() {
        if (!this.session || this.syncing) return;
        const session = this.session;
        this.syncing = true;
        try {
            const view = await this.request('GET', `/games/${session.code}/state?v=${this.view ? this.view.v : 0}`);
            if (this.session !== session) return;
            this.setStatus(false);
            this.apply(view);
        } catch (error) {
            if (this.session !== session) return;
            // 403/404: het spel is gewist (na twee weken) of de sleutel klopt niet meer
            if (error.status === 403 || error.status === 404) this.setStatus(false, true);
            else this.setStatus(true);
        } finally {
            this.syncing = false;
        }
    },

    /** Een actie van dit team (bike, claim, withdraw, approve, reject). Gooit een OnlineError bij een weigering. */
    async act(action, body = {}) {
        const session = this.session;
        try {
            const view = await this.request('POST', `/games/${session.code}/${action}`, body);
            if (this.session !== session) return;
            this.setStatus(false);
            this.apply(view);
        } catch (error) {
            // De stand hier loopt mogelijk achter (bv. de vraag werd net ingetrokken): meteen bijwerken
            if (error.status === 409) this.sync();
            throw error;
        }
    },

    schedule() {
        clearTimeout(this.timer);
        if (!this.session || this.gone || document.hidden) return;
        this.timer = setTimeout(async () => {
            await this.sync();
            this.schedule();
        }, this.pollDelay());
    },

    pollDelay() {
        const quiet = Date.now() - this.lastActive;
        if (quiet > SLEEP_AFTER_MS) return POLL_SLEEP_MS;
        if (quiet > QUIET_AFTER_MS) return POLL_QUIET_MS;
        const view = this.view;
        const busy = !view || !view.bike || !view.opponent.hidden || view.claims.length > 0;
        return busy ? POLL_BUSY_MS : POLL_IDLE_MS;
    },

    /** Iemand gebruikt de app: weer vlot ophalen */
    touch() {
        const slow = Date.now() - this.lastActive > QUIET_AFTER_MS;
        this.lastActive = Date.now();
        if (slow && this.session && !document.hidden) this.sync().then(() => this.schedule());
    },

    /** Start het ophalen: meteen één keer, daarna om de paar seconden zolang de app zichtbaar is */
    start() {
        const now = () => { if (this.session && !document.hidden) this.sync().then(() => this.schedule()); else this.schedule(); };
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
