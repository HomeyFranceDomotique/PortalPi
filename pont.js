'use strict';
// Pont avec l'appli Homey « Portal Pi » : le seul accès ouvert sur le réseau, protégé par un secret
// obtenu avec un code à 6 chiffres affiché sur l'écran du panneau.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SOUNDBOARD_CARD = 'homey:app:com.athom.soundboard:play';

module.exports = ({ dir, suffix, port, addresses, config, homey, saveHomey, setLight, readState, listeAppareils, saveAppareils, maj }) => {
  const FILE = path.join(dir, `.pont-homey${suffix}.json`);
  const read = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; } };
  const store = read();
  store.auto = { fire: true, water: true, intrusion: true, doorbell: true, mail: true, ...store.auto };
  store.delay = store.delay || 0; // veille après (s) ; 0 : réglage d'origine
  const write = () => fs.writeFileSync(FILE, JSON.stringify(store), { mode: 0o600 });

  // ordres pour l'écran, et ce que l'écran renvoie à la Homey
  const orders = [], events = [], waiting = new Set();
  let orderN = Date.now(), eventN = Date.now();
  const order = (o) => { orders.push({ ...o, n: ++orderN, at: Date.now() }); while (orders.length > 40) orders.shift(); };
  const emit = (e) => {
    events.push({ ...e, n: ++eventN }); while (events.length > 100) events.shift();
    for (const w of [...waiting]) w();
  };

  let pairing = null, asked = [];
  const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
  const authorised = (req) => !!store.secret && same(String(req.headers.authorization || ''), `Bearer ${store.secret}`);

  async function giveHomey(h) {
    if (!h || typeof h.address !== 'string' || typeof h.token !== 'string' || !/^http:\/\/[\d.]+(:\d+)?$/.test(h.address)) return false;
    const current = config();
    if (current && current.source !== 'homey') return false; // une clé saisie à la main reste la bonne
    try { await saveHomey(h.address, h.token, 'homey'); return true; } catch (e) { console.log(`Homey refusée : ${e.message}`); return false; }
  }

  // l'image de ce que montre l'écran, prise par « grim » sur le Pi (pour la fiche du panneau dans Homey)
  function capture() {
    const runtime = `/run/user/${process.getuid ? process.getuid() : 0}`;
    let display = process.env.WAYLAND_DISPLAY;
    try { display = display || fs.readdirSync(runtime).find((f) => /^wayland-\d+$/.test(f)); } catch { /* pas de bureau */ }
    return new Promise((done, fail) => require('child_process').execFile(process.env.PORTAL_GRIM || 'grim', ['-t', 'jpeg', '-q', '75', '-'],
      { encoding: 'buffer', maxBuffer: 6e6, timeout: 5000, env: { ...process.env, XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display || 'wayland-0' } },
      (err, out) => (err || !out.length ? fail(new Error('Image de l’écran indisponible')) : done(out))));
  }

  async function sounds() {
    const list = [['carillon', 'Carillon'], ['sonnette', 'Sonnette'], ['notification', 'Notification'], ['succes', 'Réussite'], ['erreur', 'Erreur'], ['alarme', 'Sirène']]
      .map(([id, name]) => ({ id: `bip-${id}`, name: `${name} (panneau)` }));
    try {
      for (const f of fs.readdirSync(path.join(dir, 'perso', 'sons'))) if (/^[\w-]+\.mp3$/i.test(f)) list.push({ id: `perso-${f}`, name: `${f.slice(0, -4)} (panneau)` });
    } catch { /* pas de sons à soi */ }
    try {
      const h = await homey();
      const found = h && await h.flow.getFlowCardAutocomplete({ id: SOUNDBOARD_CARD, uri: 'homey:app:com.athom.soundboard', type: 'flowcardaction', name: 'sound', query: '' });
      for (const s of Object.values(found || {})) {
        const ext = (String(s.name).trim().match(/\.(mp3|wav|ogg|m4a)$/i) || [, 'mp3'])[1].toLowerCase();
        if (/^\w+$/.test(s.id)) list.push({ id: `sb-${s.id}.${ext}`, name: `${String(s.name).replace(/\s*\.(mp3|wav|ogg|m4a)$/i, '')} (Soundboard)` });
      }
    } catch (e) { console.log(`Soundboard illisible : ${e.message}`); }
    return list;
  }

  async function handle(req, url, body) {
    const route = `${req.method} ${url.pathname}`;
    if (route === 'GET /pont/info') return [200, { portal: true, linked: !!store.secret, version: require('./package.json').version }];
    if (route === 'POST /pont/association') {
      asked = asked.filter((t) => t > Date.now() - 6e5);
      if (asked.length >= 10) return [429, { error: 'Trop d’essais : attendez 10 minutes' }];
      asked.push(Date.now());
      pairing = { code: String(crypto.randomInt(0, 1e6)).padStart(6, '0'), until: Date.now() + 120000, tries: 0 };
      order({ type: 'code', code: pairing.code });
      return [200, { ok: true }];
    }
    if (route === 'POST /pont/association/valider') {
      if (!pairing || Date.now() > pairing.until) return [403, { error: 'Code expiré, demandez-en un autre' }];
      if (!same(String(body.code || ''), pairing.code)) {
        if (++pairing.tries >= 5) pairing = null;
        return [403, { error: 'Code incorrect' }];
      }
      pairing = null;
      store.secret = crypto.randomBytes(32).toString('hex'); write();
      const homeyOk = await giveHomey(body.homey);
      order({ type: 'linked', reload: homeyOk });
      return [200, { secret: store.secret, homey: homeyOk || !!config() }];
    }
    if (!authorised(req)) return [401, { error: 'Panneau non associé' }];
    if (route === 'POST /pont/homey') return [200, { ok: await giveHomey(body) }];
    if (route === 'POST /pont/commande') {
      if (typeof body.type !== 'string') return [400, { error: 'Commande sans type' }];
      order(body);
      return [200, { ok: true }];
    }
    if (route === 'POST /pont/reglages') {
      for (const k of Object.keys(store.auto)) if (typeof (body.auto || {})[k] === 'boolean') store.auto[k] = body.auto[k];
      if (Number.isFinite(body.delay)) store.delay = Math.min(600, Math.max(0, Math.round(body.delay)));
      write();
      if (body.light) { setLight({ ...body.light, save: true }); order({ type: 'light' }); }
      return [200, { ok: true }];
    }
    if (route === 'POST /pont/logo') { // le logo choisi dans Homey ; null : celui d'origine
      const file = path.join(dir, '.logo-homey.png');
      if (body.image === null) fs.rmSync(file, { force: true });
      else {
        const png = Buffer.from(String(body.image).replace(/^data:image\/png;base64,/, ''), 'base64');
        if (png.length < 8 || png.readUInt32BE(0) !== 0x89504e47) return [400, { error: 'Image illisible' }];
        fs.writeFileSync(file, png);
      }
      order({ type: 'logo' });
      return [200, { ok: true }];
    }
    // quels appareils pour chaque option : choisis depuis l'appli Homey
    if (route === 'GET /pont/appareils') return [200, await listeAppareils()];
    if (route === 'POST /pont/appareils') { await saveAppareils(String(body.key), body.ids); return [200, { ok: true }]; }
    // mises à jour du panneau, pilotées depuis l'appli Homey
    if (route === 'GET /pont/maj') return [200, maj.statut()];
    if (route === 'POST /pont/maj') {
      if (body.action === 'auto') return [200, maj.auto(body.auto)];
      if (body.action === 'installer') return [200, await maj.installer()];
      if (body.action === 'revenir') return [200, maj.revenir()];
      return [200, await maj.verifier()];
    }
    if (route === 'GET /pont/etat') return [200, readState()];
    if (route === 'GET /pont/sons') return [200, await sounds()];
    if (route === 'GET /pont/evenements') {
      const since = Number(url.searchParams.get('depuis')) || 0;
      const fresh = () => events.filter((e) => e.n > since);
      if (since && !fresh().length) {
        await new Promise((done) => {
          const stop = () => { clearTimeout(t); waiting.delete(stop); done(); };
          const t = setTimeout(stop, 20000);
          waiting.add(stop);
          req.on('close', stop);
        });
      }
      // premier appel (depuis=0) : on donne seulement le point de départ, pas les anciens événements
      return [200, { n: eventN, events: since ? fresh() : [] }];
    }
    return [404, {}];
  }

  return {
    // côté écran (cette machine seulement)
    screen: (since) => ({ n: orderN, orders: since ? orders.filter((o) => o.n > since && Date.now() - o.at < 30000) : [], auto: store.auto, delay: store.delay,
      linked: !!store.secret, addresses: addresses() }),
    emit,
    capture,
    start() {
      http.createServer(async (req, res) => {
        const send = (code, data) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
        try {
          if (req.method === 'GET' && req.url.startsWith('/pont/ecran')) {
            if (!authorised(req)) return send(401, { error: 'Panneau non associé' });
            try {
              const image = await capture();
              res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' });
              return res.end(image);
            } catch (e) { return send(503, { error: e.message }); }
          }
          // « application/json » obligatoire : une page web d'un autre site ne peut pas l'envoyer sans autorisation
          if (req.method === 'POST' && !String(req.headers['content-type']).startsWith('application/json')) return send(415, {});
          let raw = '';
          const max = req.url === '/pont/logo' && authorised(req) ? 2e6 : 2e4; // une image : seulement après association
          for await (const chunk of req) { raw += chunk; if (raw.length > max) return send(413, {}); }
          const [code, data] = await handle(req, new URL(req.url, 'http://portal'), raw ? JSON.parse(raw) : {});
          return send(code, data);
        } catch (e) { return send(500, { error: e.message }); }
      }).on('error', (e) => console.log(`Pont Homey indisponible : ${e.message}`)).listen(port, '0.0.0.0');
    },
  };
};
