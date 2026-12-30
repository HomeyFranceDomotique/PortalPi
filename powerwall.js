// Lecture seule d'une Powerwall sur le réseau de la maison (niveau de charge et puissances)
const https = require('https');
const fs = require('fs');

const privateIp = (h) => /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))(\.\d{1,3}){2,3}$/.test(h) && h.split('.').length === 4;

function request(host, port, method, path, headers, body) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    // certificat fait maison par la Powerwall, sur le réseau local uniquement
    const req = https.request({ host, port, method, path, rejectUnauthorized: false, servername: 'powerwall', timeout: 6000,
      headers: { ...headers, ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}) } }, (res) => {
      let raw = '';
      res.on('data', (c) => { raw += c; if (raw.length > 2e5) req.destroy(new Error('Réponse trop longue')); });
      res.on('end', () => { let json = null; try { json = JSON.parse(raw); } catch { /* pas du JSON */ } resolve({ status: res.statusCode, json }); });
    });
    req.on('timeout', () => req.destroy(new Error('pas de réponse')));
    req.on('error', reject);
    req.end(data);
  });
}

function powerwall(file, port = 443) {
  let token = null, cache = null, cacheAt = 0, refused = false, pending = null;
  const settings = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

  // un mot de passe refusé n'est jamais réessayé tout seul : la Powerwall se bloquerait
  async function login(s) {
    const r = await request(s.host, port, 'POST', '/api/login/Basic', {}, { username: 'customer', password: s.password, email: 'panneau@maison.local', force_sm_off: false });
    if (r.status === 401 || r.status === 403) { refused = true; throw new Error('Mot de passe refusé par la Powerwall'); }
    if (r.status === 429) throw new Error('La Powerwall demande d’attendre avant un nouvel essai');
    if (r.status !== 200 || !r.json || !r.json.token) throw new Error(`Cette adresse ne permet pas la lecture (réponse ${r.status})`);
    token = r.json.token;
  }
  async function get(s, path) {
    if (!token) await login(s);
    let r = await request(s.host, port, 'GET', path, { Authorization: `Bearer ${token}`, Cookie: `AuthCookie=${token}` });
    if (r.status === 401 || r.status === 403) { token = null; await login(s); r = await request(s.host, port, 'GET', path, { Authorization: `Bearer ${token}`, Cookie: `AuthCookie=${token}` }); }
    if (r.status !== 200 || !r.json) throw new Error(`La Powerwall ne donne pas cette information (réponse ${r.status})`);
    return r.json;
  }
  async function fetchNow() {
    const s = settings();
    if (!s) return { setup: true };
    if (refused) return { setup: true, error: 'Mot de passe refusé par la Powerwall' };
    try {
      const soe = await get(s, '/api/system_status/soe');
      const meters = await get(s, '/api/meters/aggregates').catch(() => ({}));
      const watts = (k) => (meters[k] && typeof meters[k].instant_power === 'number' ? Math.round(meters[k].instant_power) : null);
      return { level: Math.round(soe.percentage), battery: watts('battery'), home: watts('load'), grid: watts('site') };
    } catch (e) {
      return { error: e.code === 'ECONNREFUSED' || e.code === 'EHOSTUNREACH' || e.message === 'pas de réponse' ? 'La Powerwall ne répond pas à cette adresse' : e.message, setup: refused };
    }
  }
  return {
    async read() {
      if (cache && Date.now() - cacheAt < 20000) return cache;
      pending = pending || fetchNow().then((r) => { cache = r; cacheAt = Date.now(); return r; }).finally(() => { pending = null; });
      return pending;
    },
    save(host, password) {
      if (!privateIp(host)) throw new Error('Adresse IP locale attendue, comme 192.168.1.20');
      if (typeof password !== 'string' || !password || password.length > 64) throw new Error('Mot de passe manquant');
      fs.writeFileSync(file, JSON.stringify({ host, password }), { mode: 0o600 });
      token = cache = null; refused = false; cacheAt = 0;
    },
    forget() { fs.rmSync(file, { force: true }); token = cache = null; refused = false; },
  };
}
module.exports = { powerwall, privateIp };
