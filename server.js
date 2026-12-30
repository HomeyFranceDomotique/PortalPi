'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

// Mode démo (PANNEAU_DEMO=1) : fausse maison, sans la Homey ni le Wi-Fi de la maison, réglages à part
const DEMO = process.env.PANNEAU_DEMO === '1';
const SUFFIX = DEMO ? '-demo' : '';
const PORT = Number(process.env.PORT || (DEMO ? 8421 : 8420));
const CONFIG = path.join(__dirname, 'config.json');
// Accès depuis un iPad du même Wi-Fi : seulement avec « Lancer le panneau pour iPad », protégé par un code
const LAN = process.env.PANNEAU_IPAD === '1';
const ACCESS = path.join(__dirname, '.acces-ipad.json');
let access = null, tries = [];
if (LAN) {
  try { access = JSON.parse(fs.readFileSync(ACCESS, 'utf8')); } catch {
    const crypto = require('crypto');
    access = { code: String(crypto.randomInt(0, 1e6)).padStart(6, '0'), jeton: crypto.randomBytes(24).toString('hex') };
    fs.writeFileSync(ACCESS, JSON.stringify(access), { mode: 0o600 });
  }
}
const lanAddresses = () => Object.values(require('os').networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
const isLocal = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
const codePage = (message) => `<!DOCTYPE html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Panneau maison</title>
<body style="background:#000;color:#fff;font:20px -apple-system,sans-serif;display:grid;place-items:center;height:90vh;margin:0">
<form method="post" action="/code" style="text-align:center"><p>${message}</p><input name="code" inputmode="numeric" autocomplete="off" maxlength="6" style="font-size:32px;width:7ch;text-align:center;border-radius:12px;border:0;padding:10px"><p><button style="font-size:20px;border:0;border-radius:20px;padding:10px 34px">Entrer</button></p></form>`;
// Renvoie true si la demande a été traitée ici (code demandé ou refusé)
async function gate(req, res) {
  if (isLocal(req)) return false;
  const html = (code, message) => { res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(codePage(message)); return true; };
  if (req.method === 'POST' && req.url === '/code') {
    let raw = '';
    for await (const chunk of req) { raw += chunk; if (raw.length > 200) break; }
    tries = tries.filter((t) => t > Date.now() - 6e5);
    if (tries.length >= 5) return html(429, 'Trop d’essais : attends 10 minutes.');
    if (new URLSearchParams(raw).get('code') !== access.code) { tries.push(Date.now()); return html(403, 'Code incorrect.'); }
    res.writeHead(303, { 'Set-Cookie': `acces=${access.jeton}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict`, Location: '/?rect' });
    res.end();
    return true;
  }
  if (String(req.headers.cookie || '').split('; ').includes(`acces=${access.jeton}`)) return false;
  return html(401, 'Tape le code affiché dans le Terminal du Mac.');
}
let api = null;

async function saveHomey(address, token, source) {
  const cfg = { address, token, ...(source && { source }) };
  const test = await connect(cfg);
  await test.zones.getZones(); // fails on a wrong address or key
  fs.writeFileSync(CONFIG, JSON.stringify(cfg), { mode: 0o600 });
  api = test;
}
const pairing = require('./appairage')({ port: PORT + 2, addresses: lanAddresses, save: saveHomey });
const wifiNet = require('./wifi');
const maj = require('./maj')(__dirname); // mises à jour depuis GitHub
maj.surveiller();
// Appli Homey « Portal Pi » : un accès à part, protégé, pour les cartes de flow et les réglages
const pont = require('./pont')({ dir: __dirname, suffix: SUFFIX, port: PORT + 3, addresses: () => lanAddresses(), config: () => config(), homey: () => homey(),
  saveHomey, setLight: (b) => setLight(b), readState: () => ({ light: setLight({}) }),
  listeAppareils: () => listeAppareils(), saveAppareils: (key, ids) => saveAppareils(key, ids), maj });
if (process.platform === 'linux' || process.env.PONT === '1') pont.start();
let wifiState = { done: false, error: '' };
const qr = (text) => require('qrcode').toString(text, { type: 'svg', margin: 2 });
// le réseau du panneau ne reste pas ouvert plus de 5 minutes : ensuite il revient à ses réseaux connus
let hotspotFin = null, tour = 0; // tour : change à chaque annulation, pour ne pas rouvrir après coup
async function fermerHotspot() { tour += 1; clearTimeout(hotspotFin); if (!DEMO) await wifiNet.revenir().catch(() => {}); }
// Le panneau crée son réseau ; tout le reste (choix du Wi-Fi, mot de passe) se fait sur le téléphone
async function chooseWifi(test) {
  wifiState = { done: false, error: '' };
  if (test || !(await wifiNet.real())) {
    if (!test) return { done: true };
    const w = await wifiNet.scan(true); // essai : mêmes écrans que sur le Pi, sans toucher au Wi-Fi
    const page = await pairing.start(true, { reseaux: w.list, actuel: w.current, join: () => {}, rechercher: () => {} });
    return { essai: true, wifiSvg: await qr('WIFI:T:WPA;S:Portal Pi;P:00000000;;'), pageSvg: page.svg, url: page.url };
  }
  const moi = ++tour;
  const ouvrir = async () => {
    const w = await wifiNet.scan(); // avant d'émettre notre réseau
    if (moi !== tour) return {};
    const h = await wifiNet.hotspot();
    clearTimeout(hotspotFin);
    hotspotFin = setTimeout(() => { pairing.stop(); fermerHotspot(); }, 5 * 60000);
    await new Promise((r) => setTimeout(r, 2000)); // le temps que l'adresse arrive
    if (moi !== tour) { await wifiNet.revenir(); return {}; }
    const choix = { reseaux: w.list, actuel: w.current, erreur: wifiState.error, join: async (ssid, password, main) => {
      clearTimeout(hotspotFin); pairing.stop();
      try { await wifiNet.join(ssid, password, main); wifiState = { done: true, error: '' }; }
      catch { wifiState = { done: false, error: 'Connexion refusée, recommencez' }; await ouvrir().catch(() => {}); }
    },
    // demandé depuis le téléphone : le Pi coupe son réseau le temps de chercher, puis le rouvre à l'identique
    rechercher: async () => {
      clearTimeout(hotspotFin);
      try { const n = await wifiNet.scan(); choix.reseaux = n.list; choix.actuel = n.current; } catch (e) { console.log(`Recherche Wi-Fi : ${e.message}`); }
      if (moi !== tour) return;
      await wifiNet.hotspot(h.password);
      hotspotFin = setTimeout(() => { pairing.stop(); fermerHotspot(); }, 5 * 60000);
    } };
    const page = await pairing.start(false, choix);
    wifiState.codes = { wifiSvg: await qr(`WIFI:T:WPA;S:${h.ssid};P:${h.password};;`), pageSvg: page.svg, actuel: w.current };
    return wifiState.codes;
  };
  return ouvrir();
}

const config = () => { if (DEMO) return null; try { return JSON.parse(fs.readFileSync(CONFIG, 'utf8')); } catch { return null; } };

async function connect(cfg) {
  const { HomeyAPI } = require('homey-api');
  const address = /^https?:\/\//.test(cfg.address) ? cfg.address : `http://${cfg.address}`;
  return HomeyAPI.createLocalAPI({ address, token: cfg.token });
}
async function homey() {
  if (api) return api;
  const cfg = config();
  if (!cfg) return null;
  api = await connect(cfg);
  return api;
}

// Icône propre à chaque appareil, lue sur la Homey
const icons = new Map(); // id d'appareil -> icône choisie et icône d'origine

async function icon(id, res) {
  const cfg = config(), ref = icons.get(id);
  if (!cfg || !ref) { res.writeHead(404); return res.end(); }
  const base = new URL(/^https?:\/\//.test(cfg.address) ? cfg.address : `http://${cfg.address}`);
  // d'abord l'icône choisie dans Homey (servie par sa page web), sinon celle d'origine
  const essais = [ref.choisie && `/web/img/devices/${encodeURIComponent(ref.choisie)}.svg`, ref.origine].filter(Boolean);
  for (const chemin of essais) {
    const url = new URL(chemin, base);
    // la clé n'est envoyée qu'à la Homey elle-même
    const r = await fetch(url, { headers: url.origin === base.origin ? { Authorization: `Bearer ${cfg.token}` } : {} }).catch(() => null);
    if (!r || !r.ok) continue;
    const body = Buffer.from(await r.arrayBuffer());
    if (!/^\uFEFF?\s*(<\?xml|<!--|<!DOCTYPE svg|<svg)/i.test(body.toString('utf8', 0, 200))) continue; // un nom inconnu renvoie une page web, pas un dessin
    res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'max-age=86400', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", 'X-Content-Type-Options': 'nosniff' });
    return res.end(body);
  }
  res.writeHead(404);
  res.end();
}

// Dessins des pièces, tels que dans Homey (servis par la page web de la Homey)
const ZONE_FILES = {
  firstFloor: 'first-floor', groundFloor: 'ground-floor', officeBuildings: 'office-buildings', singleFloor: 'single-floor',
  topFloor: 'top-floor', home: 'home', 'stairs-down': 'basement', basement: 'basement', 'stairs-up': 'floor', floor: 'floor',
  roof: 'attic', attic: 'attic', roofSolar: 'roof_solar_panels', garage: 'garage', pool: 'pool', garden: 'garden',
  gardenShed: 'garden_shed', terrace: 'terrace', carport: 'carport', hallway: 'hallway', living: 'living_room',
  livingRoom: 'living_room', kitchen: 'kitchen', diningRoom: 'dining_room', bedroomSingle: 'bedroom', bed: 'master_bedroom',
  bedroomDouble: 'master_bedroom', bedroomKids: 'kinder_room', shower: 'bathroom', bathroom: 'bathroom', office: 'office',
  gym: 'gym', toilet: 'toilet', entrance: 'entrance_front_door', books: 'study_room', studyRoom: 'study_room',
  gameRoom: 'game_room', utilitiesRoom: 'utilities_room', recreationRoom: 'recreation_room', tipi: 'tipi_tent',
  wardrobe: 'wardrobe', doorClosed: 'door-closed', lounge: 'lounge-chair', fuseBox: 'lightning-bolt',
  laundryRoom: 'laundry-basket', phone: 'phone', coffeeMachine: 'coffee-machine', drinks: 'drinks', pantry: 'pantry',
  suitcase: 'suitcase', door: 'door', toothbrush: 'toothbrush', sink: 'sink',
};
async function zoneIcon(name, res) {
  const cfg = config();
  if (!cfg) { res.writeHead(404); return res.end(); }
  const base = new URL(/^https?:\/\//.test(cfg.address) ? cfg.address : `http://${cfg.address}`);
  const file = Object.hasOwn(ZONE_FILES, String(name)) ? ZONE_FILES[name] : 'zone';
  const r = await fetch(new URL(`/web/img/zones/${file}.svg`, base), { headers: { Authorization: `Bearer ${cfg.token}` } }).catch(() => null);
  const body = r && r.ok ? Buffer.from(await r.arrayBuffer()) : null;
  if (!body || !/^\uFEFF?\s*(<\?xml|<!--|<!DOCTYPE svg|<svg)/i.test(body.toString('utf8', 0, 200))) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'max-age=3600', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", 'X-Content-Type-Options': 'nosniff' });
  res.end(body);
}

// Alarme : un code propre au panneau, choisi sur la machine qui le fait tourner et gardé sous forme brouillée
const PIN = path.join(__dirname, `.code-alarme${SUFFIX}.json`);
let pinTries = [];
const pinSet = () => fs.existsSync(PIN);
const hashPin = (code, salt) => require('crypto').scryptSync(code, salt, 32).toString('hex');
function createPin(code) {
  if (pinSet()) return { error: 'Un code existe déjà' };
  if (!/^\d{4,8}$/.test(code)) return { error: '4 à 8 chiffres' };
  const salt = require('crypto').randomBytes(16).toString('hex');
  fs.writeFileSync(PIN, JSON.stringify({ salt, hash: hashPin(code, salt) }), { mode: 0o600 });
  return { ok: true };
}
const ALARM_MODES = { armed: 'armed', night: 'partially_armed', disarmed: 'disarmed' };
async function setAlarm(mode, code) {
  if (!Object.hasOwn(ALARM_MODES, mode)) return { error: 'Commande non autorisée' };
  if (!pinSet()) return { error: 'Aucun code créé' };
  pinTries = pinTries.filter((t) => t > Date.now() - 6e5);
  if (pinTries.length >= 5) return { error: 'Trop d’essais : attends 10 minutes' };
  const saved = JSON.parse(fs.readFileSync(PIN, 'utf8'));
  if (hashPin(code, saved.salt) !== saved.hash) { pinTries.push(Date.now()); return { error: 'Code incorrect' }; }
  pinTries = [];
  const h = await homey();
  if (!h) { demo.house.alarm.state = ALARM_MODES[mode]; return { ok: true }; }
  const d = myAlarm(Object.values(await h.devices.getDevices()));
  if (!d || !d.capabilities.includes('homealarm_state')) return { error: 'Alarme introuvable' };
  await h.devices.setCapabilityValue({ deviceId: d.id, capabilityId: 'homealarm_state', value: ALARM_MODES[mode] });
  return { ok: true };
}

const VACUUM = { start: ['vacuumcleaner_job_mode', '1'], pause: ['button.operational_state_pause', true], resume: ['button.operational_state_resume', true],
  stop: ['vacuumcleaner_job_mode', '0'], home: ['button.operational_state_go_home', true], find: ['button.identify', true] };
const CLEAN = 'vacuumcleaner_job_mode.clean_mode'; // 1 à 9 : (aspirer, laver, les deux) x (silencieux, auto, profond)
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function vacuum(cmd, mode) {
  const clean = cmd === 'mode' && /^[1-9]$/.test(mode);
  if (!clean && !Object.hasOwn(VACUUM, cmd)) throw new Error('Commande non autorisée');
  const h = await homey();
  if (!h) {
    if (clean) demo.house.vacuum.mode = mode;
    else if (cmd !== 'find') demo.house.vacuum.state = { start: '1', pause: '2', resume: '1', stop: '0', home: '64' }[cmd];
    return;
  }
  const d = Object.values(await h.devices.getDevices()).find((x) => x.class === 'vacuumcleaner');
  const [capabilityId, value] = clean ? [CLEAN, mode] : VACUUM[cmd];
  // autres marques : commandes standard de Homey (vacuumcleaner_state, sinon marche/arrêt)
  if (d && !clean && !d.capabilities.includes(capabilityId)) {
    const state = { start: 'cleaning', resume: 'cleaning', pause: 'stopped', stop: 'stopped', home: 'docked' }[cmd];
    const power = { start: true, resume: true, pause: false, stop: false }[cmd];
    if (state && d.capabilities.includes('vacuumcleaner_state')) return h.devices.setCapabilityValue({ deviceId: d.id, capabilityId: 'vacuumcleaner_state', value: state });
    if (power !== undefined && d.capabilities.includes('onoff')) return h.devices.setCapabilityValue({ deviceId: d.id, capabilityId: 'onoff', value: power });
  }
  if (!d || !d.capabilities.includes(capabilityId)) throw new Error('L’aspirateur ne propose pas cette commande');
  const send = () => h.devices.setCapabilityValue({ deviceId: d.id, capabilityId, value });
  // Pendant la préparation, la Homey peut croire le robot à l'arrêt : on envoie aussi « pause » pour annuler
  if (cmd === 'stop') {
    const paused = d.capabilities.includes(VACUUM.pause[0])
      && await h.devices.setCapabilityValue({ deviceId: d.id, capabilityId: VACUUM.pause[0], value: true }).then(() => true, () => false);
    try { await send(); } catch (err) { if (!paused) throw err; }
    return;
  }
  if (cmd !== 'home') return send();
  // En plein ménage, le Roborock refuse de rentrer : on le met d'abord en pause et on attend qu'il le soit
  const now = async () => String((await h.devices.getDevice({ id: d.id, $skipCache: true })).capabilitiesObj.operational_state.value);
  if (await now() === '1') {
    await h.devices.setCapabilityValue({ deviceId: d.id, capabilityId: VACUUM.pause[0], value: true });
    for (let i = 0; i < 16 && await now() === '1'; i += 1) await wait(500);
  }
  try { await send(); } catch {
    await h.devices.setCapabilityValue({ deviceId: d.id, capabilityId: 'vacuumcleaner_job_mode', value: '0' }).catch(() => {});
    await wait(2000);
    await send();
  }
}

// Couleurs d'une ambiance : celles des lampes qu'elle allume (3 au plus, les plus différentes d'abord)
function moodColors(mood) {
  const found = [];
  for (const entry of Object.values(mood.devices || {})) {
    const st = (entry && entry.state) || entry || {};
    if (st.onoff === false || st.dim === 0) continue;
    let c = null;
    const white = st.light_mode === 'temperature' || typeof st.light_hue !== 'number';
    if (!white) c = { h: Math.round(st.light_hue * 360), s: Math.round(35 + 50 * (st.light_saturation ?? 1)), l: Math.round(72 - 22 * (st.light_saturation ?? 1)) };
    else if (typeof st.light_temperature === 'number') c = st.light_temperature >= 0.5 ? { h: 34, s: 90, l: Math.round(78 - 40 * (st.light_temperature - 0.5)) } : { h: 210, s: 60, l: Math.round(62 + 40 * (0.5 - st.light_temperature)) };
    if (c && !found.some((o) => Math.abs(((o.h - c.h + 540) % 360) - 180) < 18 && Math.abs(o.l - c.l) < 12)) found.push(c);
  }
  return found.slice(0, 3).map((c) => `hsl(${c.h}, ${c.s}%, ${c.l}%)`);
}

// Deuxième accueil : les ronds choisis sur le panneau, gardés pour tous les écrans
const PAGE = path.join(__dirname, `.panneau-page${SUFFIX}.json`);
const PAGE_DEFAULT = ['solar', 'vacuum', 'security', 'guest', 'wifi'];
const pageItems = () => { try { const x = JSON.parse(fs.readFileSync(PAGE, 'utf8')); return Array.isArray(x) ? x : PAGE_DEFAULT; } catch { return PAGE_DEFAULT; } };
function savePage(items) {
  if (!Array.isArray(items) || items.length > 8 || !items.every((x) => /^(solar|vacuum|security|guest|wifi|dev:[\w-]{1,64})$/.test(x))) throw new Error('Liste non valide');
  fs.writeFileSync(PAGE, JSON.stringify(items), { mode: 0o600 });
}
// Les appareils cochés dans l'appli Homey, option par option. Rien de coché : détection automatique.
const APPAREILS = path.join(__dirname, `.panneau-appareils${SUFFIX}.json`);
const choisis = (key) => { try { const l = JSON.parse(fs.readFileSync(APPAREILS, 'utf8'))[key]; return Array.isArray(l) ? l : []; } catch { return []; } };
const isAlarm = (d) => d.class === 'homealarm' || d.capabilities.includes('homealarm_state');
const hasAny = (d, ...caps) => caps.some((c) => d.capabilities.includes(c));
// label, un seul choix ?, appareils qu'on peut cocher, appareils pris en automatique
const OPTIONS = {
  doorbell: ['Sonnette', false, (d) => !isAlarm(d) && (isBell(d) || d.class === 'doorbell' || d.capabilities.includes('alarm_generic') || (hasAny(d, 'alarm_contact') && /sonnette|doorbell/i.test(d.name))), (d) => isBell(d)],
  fire: ['Fumée', false, (d) => hasAny(d, 'alarm_smoke', 'alarm_fire', 'alarm_heat'), (d) => hasAny(d, 'alarm_smoke', 'alarm_fire')],
  water: ['Fuite d’eau', false, (d) => hasAny(d, 'alarm_water'), (d) => hasAny(d, 'alarm_water')],
  alarm: ['Alarme', true, isAlarm, isAlarm],
  vacuum: ['Aspirateur', true, (d) => d.class === 'vacuumcleaner', (d) => d.class === 'vacuumcleaner'],
  solar: ['Solaire', false, (d) => isSolar(d) || (hasAny(d, 'measure_power') && /solaire|solar|onduleur|inverter|photovolta/i.test(d.name)), (d) => isSolar(d)],
  mail: ['Courrier', true, (d) => hasAny(d, 'mail'), (d) => hasAny(d, 'mail')],
};
// les appareils cochés s'ils existent encore, sinon ceux de la détection automatique
function retenus(key, devices) {
  const [, , possible, auto] = OPTIONS[key];
  const mine = devices.filter((d) => choisis(key).includes(d.id) && possible(d));
  return mine.length ? mine : devices.filter(auto);
}
const myAlarm = (devices) => { const l = retenus('alarm', devices); return l.find((d) => d.class === 'homealarm') || l[0]; };
const DEMO_APPAREILS = {
  doorbell: [['b1', 'Sonnette entrée', 'Entrée'], ['b2', 'Sonnette portail', 'Jardin']], fire: [['f1', 'Détecteur de fumée', 'Couloir'], ['f2', 'Détecteur de fumée', 'Garage']],
  water: [['w1', 'Fuite évier', 'Cuisine'], ['w2', 'Fuite machine', 'Buanderie']], alarm: [['al1', 'Alarme maison', 'Entrée'], ['al2', 'Alarme atelier', 'Garage']],
  vacuum: [['v1', 'Roborock', 'Séjour']], solar: [['s1', 'Panneaux toit', 'Maison']], mail: [['m1', 'Boîte aux lettres', 'Entrée']],
};
async function listeAppareils() {
  const h = await homey();
  const [devices, zones] = h ? await Promise.all([h.devices.getDevices(), h.zones.getZones()]) : [null, null];
  return Object.entries(OPTIONS).map(([key, [label, seul, possible]]) => {
    const all = !h ? DEMO_APPAREILS[key].map(([id, name, room]) => ({ id, name, room }))
      : Object.values(devices).filter(possible).map((d) => ({ id: d.id, name: d.name.trim(), room: ((zones[d.zone] || {}).name || '').trim() }))
        .sort((a, b) => a.room.localeCompare(b.room, 'fr') || a.name.localeCompare(b.name, 'fr'));
    return { key, label, seul, devices: all, choisis: choisis(key).filter((id) => all.some((d) => d.id === id)) };
  });
}
async function saveAppareils(key, ids) {
  const option = (await listeAppareils()).find((o) => o.key === key);
  if (!option || !Array.isArray(ids) || ids.length > (option.seul ? 1 : 30) || !ids.every((id) => option.devices.some((d) => d.id === id))) throw new Error('Choix non valide');
  let all = {};
  try { all = JSON.parse(fs.readFileSync(APPAREILS, 'utf8')); } catch { /* premier choix */ }
  fs.writeFileSync(APPAREILS, JSON.stringify({ ...all, [key]: ids }), { mode: 0o600 });
  bells.searched = 0; // la sonnette choisie est prise en compte tout de suite
  if (key === 'doorbell') door = { id: null, photo: null };
}
// Code QR du Wi-Fi : nom et mot de passe lus dans wifi.txt (deux lignes, « Nom : » et « Mot de passe : »)
const WIFI = path.join(__dirname, 'wifi.txt');
function readWifi() {
  const text = fs.readFileSync(WIFI, 'utf8');
  const line = (label) => ((text.match(new RegExp(`^${label}[ \\t\\u00a0]*:[ \\t]*(.*)$`, 'mi')) || [])[1] || '').trim();
  return { ssid: line('Nom'), password: line('Mot de passe') };
}
async function wifiCode() {
  let w = { ssid: 'Wi-Fi de démo', password: 'demo-1234' };
  if (!DEMO) {
    try { w = readWifi(); } catch { w = {}; } // wifi.txt rempli à la main : il passe avant
    if (!w.ssid) {
      const box = await wifiNet.current().catch(() => null);
      if (box && box.secured && !box.password) return { error: 'Mot de passe du Wi-Fi illisible' };
      w = box || {};
    }
  }
  if (!w.ssid) return { error: 'Aucun réseau Wi-Fi connecté' };
  const esc = (t) => String(t).replace(/([\\;,:"])/g, '\\$1');
  const text = `WIFI:T:${w.password ? 'WPA' : 'nopass'};S:${esc(w.ssid)};${w.password ? `P:${esc(w.password)};` : ''};`;
  return { ssid: w.ssid, svg: await require('qrcode').toString(text, { type: 'svg', margin: 2 }) };
}
// Pièces masquées : ni affichées ni commandables depuis le panneau (les alertes les surveillent toujours)
const HIDDEN = path.join(__dirname, `.panneau-pieces${SUFFIX}.json`);
const hiddenZones = () => { try { const x = JSON.parse(fs.readFileSync(HIDDEN, 'utf8')); return Array.isArray(x) ? x : []; } catch { return []; } };
function saveHidden(ids) {
  if (!Array.isArray(ids) || ids.length > 200 || !ids.every((x) => /^[\w-]{1,64}$/.test(x))) throw new Error('Liste non valide');
  fs.writeFileSync(HIDDEN, JSON.stringify(ids), { mode: 0o600 });
}
// la maison entière (sans parent) reste toujours visible
function split(zones) {
  const hidden = new Set(hiddenZones().filter((id) => zones.some((z) => z.id === id && z.parent)));
  return { hidden, zones: zones.filter((z) => !hidden.has(z.id)), allZones: zones.map((z) => ({ id: z.id, name: z.name, parent: z.parent, hidden: hidden.has(z.id) })) };
}

const isApple = (d) => d.driverId === 'homey:app:com.apple.findmy:apple-device';
const canRing = (d) => isApple(d) || (d.capabilities || []).includes('send_sound');
// Page « Téléphones » : ceux que Homey sait faire sonner, même masqués dans l'appli Homey
const phones = (devices) => devices.filter((d) => canRing(d) && !/ipad|macbook|imac|watch|airpods|airtag/i.test(d.name))
  .map((d) => ({ id: d.id, name: d.name.trim(), kind: 'phone' })).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
// Fait sonner un iPhone par la carte « Jouer un son sur l'appareil » de l'appli Localiser
// Page « Personnes » : présence et sommeil des utilisateurs, et alerte critique sur leur téléphone
const DEMO_PEOPLE = [['u1', 'Alex Démo', true, false], ['u2', 'Camille Démo', true, true], ['u3', 'Sam Démo', false, false]]
  .map(([id, name, present, asleep]) => ({ id, name, present, asleep, avatar: null }));
const calls = new Map(); // personne -> alerte en cours
const RING_EVERY = 5000, RING_MAX = 12; // toutes les 5 secondes, une minute au plus
async function people(h) {
  if (!h) return DEMO_PEOPLE.map((u) => ({ ...u, ringing: calls.has(u.id) }));
  try {
    return Object.values(await h.users.getUsers()).filter((u) => u.enabled !== false && u.name)
      .map((u) => ({ id: u.id, name: u.name.trim(), avatar: /^https:\/\//.test(u.avatar || '') ? u.avatar : null, present: !!u.present, asleep: !!u.asleep, ringing: calls.has(u.id) }));
  } catch (e) {
    return { error: /scope|permission|unauthori[sz]ed|forbidden/i.test(e.message) ? 'La clé Homey ne donne pas accès aux utilisateurs' : e.message };
  }
}
const noScope = (e, what) => new Error(/scope|permission|unauthori[sz]ed|forbidden/i.test(e.message) ? `La clé Homey ne permet pas ${what}. Ajoutez une clé API depuis les réglages de l’appli Portal Pi dans Homey.` : e.message);
async function presence(id, key, value) {
  if (!['present', 'asleep'].includes(key) || typeof value !== 'boolean') throw new Error('Commande non autorisée');
  const h = await homey();
  if (!h) { const u = DEMO_PEOPLE.find((x) => x.id === id); if (u) u[key] = value; return; }
  try { await h.presence[key === 'present' ? 'setPresent' : 'setAsleep']({ id, value }); } catch (e) { throw noScope(e, 'de changer la présence'); }
}
const nomDe = async (id) => { try { return Object.values(await (await homey()).users.getUsers()).find((u) => u.id === id)?.name.trim(); } catch { return ''; } };
function stopCall(id) { clearInterval((calls.get(id) || {}).timer); calls.delete(id); }
async function callPhone(id, stop) {
  if (stop) return stopCall(id);
  if (calls.has(id)) return;
  const call = { left: RING_MAX };
  calls.set(id, call); // réservé tout de suite : un double appui ne lance pas deux sonneries
  try {
    const h = await homey();
    let send = async () => {}; // démo : rien n'est envoyé
    if (h) {
      const card = Object.values(await h.flow.getFlowCardActions()).find((c) => String(c.id).endsWith('push_text_critical'));
      if (!card) throw new Error('Cette Homey ne propose pas les alertes critiques');
      const uri = card.uri || card.ownerUri;
      const users = Object.values(await h.flow.getFlowCardAutocomplete({ type: 'flowcardaction', uri, id: card.id, name: 'user', query: '' }));
      const user = users.find((u) => u.id === id);
      if (!user) throw new Error('Cette personne n’a pas l’application Homey sur son téléphone');
      send = () => h.flow.runFlowCardAction({ uri, id: card.id, args: { user, text: '📍 On cherche ton téléphone (demandé depuis le panneau de la maison)' } });
    }
    await send();
    if (calls.get(id) !== call) return; // arrêté entre-temps
    call.timer = setInterval(() => {
      if (--call.left <= 0) return stopCall(id);
      send().catch(() => stopCall(id));
    }, RING_EVERY);
  } catch (e) {
    // la clé donnée par l'appli Homey n'a pas le droit d'envoyer l'alerte : un flow Homey s'en charge à sa place
    const nom = /scope|permission|unauthori[sz]ed|forbidden/i.test(e.message) && pont.screen(0).linked && await nomDe(id);
    if (!nom || calls.get(id) !== call) { stopCall(id); throw noScope(e, 'd’envoyer l’alerte'); }
    const prevenir = () => pont.emit({ type: 'ring', person: nom });
    prevenir();
    call.timer = setInterval(() => { if (--call.left <= 0) return stopCall(id); prevenir(); }, RING_EVERY);
  }
}
async function ring(id) {
  const h = await homey();
  if (!h) return;
  const d = Object.values(await h.devices.getDevices()).find((x) => x.id === id && canRing(x));
  if (!d) throw new Error('Appareil introuvable');
  const cards = Object.values(await h.flow.getFlowCardActions());
  const card = cards.find((c) => String(c.id).endsWith('send_sound') && `${c.uri || c.ownerUri} ${c.id}`.includes(d.id));
  if (!card) throw new Error('Cet appareil ne propose pas de sonnerie');
  await h.flow.runFlowCardAction({ uri: card.uri || card.ownerUri, id: card.id, args: {} });
}
// Les appareils qu'on peut poser sur cette page (ni serrures, ni alarme)
function choices(devices, zones) {
  return devices.filter((d) => !d.hidden && !['lock', 'homealarm', 'vacuumcleaner'].includes(d.virtualClass || d.class))
    .map((d) => {
      const cap = (c) => (d.capabilitiesObj && d.capabilitiesObj[c] ? d.capabilitiesObj[c].value : null);
      const has = (c) => d.capabilities.includes(c);
      const base = { id: d.id, name: d.name.trim(), room: ((zones[d.zone] || {}).name || '').trim() };
      if (isCamera(d)) return { ...base, kind: 'cameras' }; // sonnettes vidéo et caméras : en direct
      if (phones([d]).length) return null; // les téléphones ont leur propre page
      if (has('garagedoor_closed')) return { ...base, kind: 'garage', closed: !!cap('garagedoor_closed') };
      if (has('windowcoverings_set')) return { ...base, kind: 'shutters', position: cap('windowcoverings_set') };
      if (has('windowcoverings_state')) return { ...base, kind: 'shutters', position: null };
      if (has('onoff')) return { ...base, kind: (d.virtualClass || d.class) === 'light' ? 'lights' : /garage|portail/i.test(d.name) ? 'garage' : 'plug', on: !!cap('onoff') };
      return null;
    }).filter(Boolean).sort((a, b) => a.room.localeCompare(b.room, 'fr') || a.name.localeCompare(b.name, 'fr'));
}

// Page « Maison » : panneaux solaires, aspirateur, alarme, mode invité (toute la maison, quelle que soit la pièce)
// Ce qui ne va pas : hors ligne, pile faible, sabotage, panne signalée par l'appareil
function faults(devices) {
  const out = [];
  for (const d of devices) {
    const value = (c) => d.capabilitiesObj?.[c]?.value;
    const vacuum = d.class === 'vacuumcleaner';
    const texts = [];
    if (d.available === false) texts.push('Hors ligne');
    else {
      if (value('alarm_tamper')) texts.push('Sabotage détecté');
      if (value('alarm_problem') || value('alarm_fault')) texts.push('En défaut');
      if (vacuum) texts.push(...Object.entries(VACUUM_FAULTS).filter(([k]) => value(`alarm_${k}`)).map(([, t]) => t));
      const level = value('measure_battery');
      if (!vacuum && (value('alarm_battery') || (typeof level === 'number' && level <= 15))) texts.push(typeof level === 'number' ? `Pile faible · ${level} %` : 'Pile faible');
    }
    for (const text of texts) out.push({ id: d.id, name: d.name.trim(), text, battery: text.startsWith('Pile') });
  }
  return out.sort((a, b) => a.battery - b.battery);
}
const wall = require('./powerwall').powerwall(path.join(__dirname, '.powerwall.json'));
const DEMO_WALL = { level: 72, battery: -1850, home: 940, grid: -450 };
// Courbe de production de la journée, lue dans l'historique Homey (un point toutes les 5 minutes)
async function solarDay() {
  const h = await homey();
  if (!h) { // démo : une belle journée jusqu'à maintenant
    const start = new Date().setHours(0, 0, 0, 0), points = [];
    for (let t = start; t <= Date.now(); t += 15 * 60000) { const hour = (t - start) / 3600000; points.push([t, Math.round(Math.max(0, Math.sin(((hour - 8) / 10) * Math.PI)) * 4600 * (0.92 + 0.08 * Math.sin(hour * 9)))]); }
    return { points };
  }
  const solars = retenus('solar', Object.values(await h.devices.getDevices()));
  if (!solars.length) return { error: 'Aucun panneau solaire trouvé' };
  let problem = 'Pas encore d’historique';
  const sums = new Map();
  for (const solar of solars) {
    for (const cap of ['measure_power', 'energy_power']) {
      try {
        const log = await h.insights.getLogEntries({ id: `homey:device:${solar.id}:${cap}`, resolution: 'today' });
        const points = (log.values || log.entries || []).map((e) => [new Date(e.t).getTime(), e.v]).filter(([t, v]) => t && typeof v === 'number');
        if (points.length) { for (const [t, v] of points) sums.set(t, (sums.get(t) || 0) + v); break; }
      } catch (e) { if (/scope|permission|unauthori[sz]ed|forbidden/i.test(e.message)) problem = 'La clé Homey ne donne pas accès à l’historique'; }
    }
  }
  return sums.size ? { points: [...sums].sort((a, b) => a[0] - b[0]) } : { error: problem };
}
const VACUUM_FAULTS = { stuck: 'Bloqué', bin_full: 'Bac plein', bin_missing: 'Bac absent', tank_empty: 'Réservoir vide', tank_missing: 'Réservoir absent', tank_open: 'Réservoir ouvert', cleaning_pad_missing: 'Serpillière absente', lost: 'Perdu' };
// même code pour toutes les marques : 0 arrêté, 1 nettoie, 65 en charge, 66 à la base
function vacuumState(d) {
  const v = (c) => ((d.capabilitiesObj || {})[c] || {}).value;
  if (v('operational_state') != null) return String(v('operational_state'));
  const known = { cleaning: '1', spot_cleaning: '1', stopped: '0', charging: '65', docked: '66' }[v('vacuumcleaner_state')];
  return known ?? (v('onoff') == null ? '' : v('onoff') ? '1' : '0');
}
// panneaux solaires : plusieurs onduleurs s'additionnent
const isSolar = (d) => (d.virtualClass || d.class) === 'solarpanel';
function house(devices, zones = {}) {
  const cap = (d, c) => (d && d.capabilitiesObj && d.capabilitiesObj[c]) || {};
  const solars = retenus('solar', devices), solar = solars[0];
  const sum = (c) => { const v = solars.map((d) => cap(d, c).value).filter((x) => typeof x === 'number'); return v.length ? v.reduce((a, b) => a + b, 0) : null; };
  // la borne de la voiture : sa puissance anime le câble sur la page Maison du solaire
  const charger = devices.find((d) => d.class === 'evcharger') || devices.find((d) => /wall connector|borne/i.test(d.name));
  const robot = retenus('vacuum', devices)[0];
  const alarm = myAlarm(devices);
  const guest = devices.find((d) => /invit/i.test(d.name) && d.capabilities.includes('onoff'));
  const leaks = retenus('water', devices);
  const leak = leaks.find((d) => /cuisine/i.test((zones[d.zone] || {}).name || '')) || leaks[0]; // pour le dessin de l'alerte simulée
  const smoke = retenus('fire', devices)[0];
  const mailbox = retenus('mail', devices)[0];
  return {
    car: charger ? { watts: cap(charger, 'measure_power').value ?? null } : null,
    solar: solar ? { id: solar.id, watts: sum('measure_power'), at: Math.max(0, ...solars.map((d) => new Date(cap(d, 'measure_power').lastUpdated || 0).getTime())), today: sum('meter_power.day'), total: sum('meter_power') } : null,
    vacuum: robot ? { id: robot.id, name: robot.name.trim(), battery: cap(robot, 'measure_battery').value ?? null, state: vacuumState(robot), can: { home: ['button.operational_state_go_home', 'vacuumcleaner_state'].some((c) => robot.capabilities.includes(c)), find: robot.capabilities.includes('button.identify') }, mode: String(cap(robot, 'vacuumcleaner_job_mode.clean_mode').value ?? ''),
      alarms: Object.entries(VACUUM_FAULTS).filter(([k]) => cap(robot, `alarm_${k}`).value).map(([, t]) => t) } : null,
    alarm: alarm ? { id: alarm.id, state: cap(alarm, 'homealarm_state').value ?? null, ringing: !!cap(alarm, 'alarm_generic').value } : null,
    guest: guest ? { id: guest.id, on: !!cap(guest, 'onoff').value } : null,
    leak: leak ? { id: leak.id } : null,
    smoke: smoke ? { id: smoke.id } : null,
    faults: faults(devices), // défauts de toute la maison, pour le diaporama de veille
    mail: mailbox ? { id: mailbox.id, full: !!cap(mailbox, 'mail').value } : null, // appli Build My Letterbox
    pin: pinSet(),
  };
}

// Demo house, shown until a Homey is configured
const isCamera = (d) => /ring:(stickupcam|doorbell)/.test(d.driverId || '') || ['camera', 'doorbell'].includes(d.virtualClass || d.class);
const photos = new Map(); // id de caméra -> adresse de sa dernière image
const arts = new Map(); // id d'enceinte -> adresse de la pochette en cours
// la pochette d'une enceinte : on renvoie un repère qui change avec le morceau, ou rien s'il n'y a pas d'image
function artOf(d, v) {
  const list = Object.values(d.images || {});
  const found = list.find((x) => x.type === 'albumart') || list[0];
  const image = found && (found.imageObj || found);
  if (!image || !image.url) { arts.delete(d.id); return null; }
  arts.set(d.id, image.url);
  return [v(d, 'speaker_track'), v(d, 'speaker_artist'), image.lastUpdated].join('|');
}
const imageOf = (d) => { const i = (d.images || []).map((x) => x.imageObj || x).find((x) => x && x.url); return i ? i.url : null; };

// Sonnette : on surveille le bouton et on relaie la photo de la porte
// Toutes les sonnettes de la Homey ; pour une marque non reconnue, un flow met la variable « Sonnette » à Oui
let door = { id: null, photo: null }, bells = { ids: [], searched: 0 }, lastBell = 0;
const bellSeen = new Map();
let bellVar = null, bellVarAt = 0;
const isBell = (d) => d.capabilities.includes('alarm_generic') && ((d.virtualClass || d.class) === 'doorbell' || /doorbell/.test(d.driverId || ''));
async function bell() {
  const h = await homey();
  if (!h) return { at: 0 };
  if (Date.now() - bells.searched > 60000) {
    bells.searched = Date.now();
    bells.ids = retenus('doorbell', Object.values(await h.devices.getDevices())).map((d) => d.id);
    if (!door.id) door.id = bells.ids[0] || null;
  }
  let hit = null;
  for (const id of bells.ids) {
    const d = await h.devices.getDevice({ id, $skipCache: true }).catch(() => null);
    if (!d) continue;
    const cap = (d.capabilitiesObj || {}).alarm_generic || (d.capabilitiesObj || {}).alarm_contact || {};
    const at = cap.lastUpdated ? new Date(cap.lastUpdated).getTime() : 0;
    const first = !bellSeen.has(id), changed = at !== bellSeen.get(id);
    bellSeen.set(id, at);
    if (Date.now() - at < 60000 && (cap.value === true ? changed : !first && changed)) {
      door = { id, photo: imageOf(d) };
      lastBell = at;
      hit = { at, name: d.name, photo: !!door.photo };
    }
  }
  const variables = await h.logic.getVariables({ $skipCache: true }).catch(() => null);
  const v = variables && Object.values(variables).find((x) => x.type === 'boolean' && /^sonnette$/i.test(x.name.trim()));
  if (v) {
    if (bellVar === false && v.value === true) bellVarAt = Date.now();
    bellVar = !!v.value;
  }
  if (hit) return hit;
  // ignorée si la sonnette elle-même vient déjà de sonner
  if (Date.now() - bellVarAt < 4000 && Math.abs(bellVarAt - lastBell) > 20000) return { at: bellVarAt, name: 'Sonnette', photo: !!door.photo };
  return { at: 0 };
}

// Vraies alertes : fumée, alarme qui sonne, fuite d'eau (lecture seule), la plus grave d'abord
// Les sons des flows d'alerte (fumée, fuite d'eau, intrusion) : repris tels quels, gardés en mémoire
// Sons d'alerte et de sonnette : déposez vos fichiers dans perso/sons/ (sinon le panneau fait des bips)
const SOUNDS = ['couloir', 'sejour', 'sonnette', 'sonnette-noel', 'evacuation', 'water', 'intrusion'];

async function sound(res, name) {
  const board = /^sb-(\w+\.(mp3|wav|ogg|m4a))$/.exec(name || ''); // sons du Soundboard de la Homey
  let data;
  if (board) {
    const cfg = config();
    if (cfg) {
      const base = /^https?:\/\//.test(cfg.address) ? cfg.address : `http://${cfg.address}`;
      const r = await fetch(new URL(`/app/com.athom.soundboard/userdata/${board[1]}`, base), { headers: { Authorization: `Bearer ${cfg.token}` }, signal: AbortSignal.timeout(15000) }).catch(() => null);
      if (r && r.ok) data = Buffer.from(await r.arrayBuffer());
    }
  } else {
    const own = SOUNDS.includes(name) ? `${name}.mp3` : (/^perso-([\w-]+\.mp3)$/i.exec(name || '') || [])[1];
    const file = own && path.join(__dirname, 'perso', 'sons', own);
    if (file && fs.existsSync(file)) data = fs.readFileSync(file);
  }
  if (!data) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': data.length, 'X-Content-Type-Options': 'nosniff' });
  res.end(data);
}

// Personnalisation : nom de la maison (perso/reglages.json) et images du dossier perso/
function perso() {
  try { return { nom: String(JSON.parse(fs.readFileSync(path.join(__dirname, 'perso', 'reglages.json'), 'utf8')).nom || 'Ma maison').slice(0, 40) }; } catch { return { nom: 'Ma maison' }; }
}

async function alerts() {
  const h = await homey();
  if (!h) return [];
  const [devicesMap, zones] = await Promise.all([h.devices.getDevices({ $skipCache: true }), h.zones.getZones()]);
  const on = (d, c) => !!((d.capabilitiesObj || {})[c] || {}).value;
  const kinds = [['fire', (d) => on(d, 'alarm_smoke') || on(d, 'alarm_fire') || (choisis('fire').includes(d.id) && on(d, 'alarm_heat'))],
    ['intrusion', (d) => isAlarm(d) && on(d, 'alarm_generic')],
    ['water', (d) => on(d, 'alarm_water')]];
  const all = Object.values(devicesMap);
  // ce qui est coché dans les réglages limite chaque alerte à ces appareils-là
  const limite = { fire: retenus('fire', all), water: retenus('water', all), intrusion: [myAlarm(all)] };
  const coche = (kind, d) => (kind === 'intrusion' ? limite.intrusion.includes(d) : !choisis(kind).length || limite[kind].includes(d));
  const devices = all.filter((d) => d.available !== false);
  return kinds.flatMap(([kind, active]) => devices.filter((d) => active(d) && coche(kind, d)).map((d) => ({
    kind, id: d.id, name: d.name.trim(), room: ((zones[d.zone] || {}).name || '').trim() })));
}

async function doorPhoto(res, photo = door.photo) {
  const cfg = config();
  if (!cfg || !photo) { res.writeHead(404); return res.end(); }
  const base = new URL(/^https?:\/\//.test(cfg.address) ? cfg.address : `http://${cfg.address}`);
  const url = new URL(photo, base);
  // la clé n'est envoyée qu'à la Homey elle-même
  const r = await fetch(url, { headers: url.origin === base.origin ? { Authorization: `Bearer ${cfg.token}` } : {} });
  const type = String(r.headers.get('content-type'));
  if (!r.ok || !/^image\/(jpeg|png|gif|webp)/.test(type)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(Buffer.from(await r.arrayBuffer()));
}

// Direct de la caméra d'entrée (WebRTC, négocié par la Homey)
const streams = new Map(); // flux ouvert -> vidéo de la caméra
async function liveStart(offer, camId) {
  try {
    const h = await homey();
    if (!h) return { error: 'Pas de Homey connectée' };
    const all = Object.values(await h.devices.getDevices());
    const bellDevice = all.find((d) => d.id === door.id) || all.find((d) => /ring:doorbell/.test(d.driverId || ''));
    const cams = all.filter((d) => /ring:stickupcam/.test(d.driverId || ''));
    // une caméra choisie dans la page Caméras ; pour la sonnette, sa propre caméra, sinon celle devant
    const cam = camId ? all.find((d) => d.id === camId && isCamera(d))
      : (bellDevice && (bellDevice.videos || []).length ? bellDevice : null)
        || cams.find((d) => d.name.trim().toLowerCase() === 'devant') || cams.find((d) => bellDevice && d.zone === bellDevice.zone)
        || all.find((d) => bellDevice && d.zone === bellDevice.zone && isCamera(d))
        || all.find((d) => isCamera(d) && /entr[ée]e|porte|sonnette|door/i.test(d.name));
    if (!cam) return { error: 'Caméra introuvable' };
    const videos = Object.values(await h.videos.getVideos());
    const mine = (cam.videos || []).map((x) => (x.videoObj || x).id);
    const video = videos.find((x) => String(x.ownerUri || '').includes(cam.id) || mine.includes(x.id));
    const id = video ? video.id : mine[0];
    if (!id) return { error: 'La caméra ne propose pas de direct' };
    const r = await h.videos.videoOffer({ id, offer });
    if (r.streamId) streams.set(String(r.streamId), id);
    return { answer: r.answerSdp || r.answer || r.sdp, streamId: r.streamId };
  } catch (err) {
    return { error: err.message };
  }
}

const demo = {
  demo: true,
  house: { car: { watts: 0 }, faults: [{ id: 'd1', name: 'Caméra Piscine', text: 'Hors ligne' }, { id: 'b1', name: 'Détecteur de fumée Garage', text: 'Pile faible · 10 %', battery: true }], solar: { watts: 3240, at: Date.now() - 120000, today: 12.4, total: 32550 }, vacuum: { name: 'Roborock', battery: 100, state: '66', mode: '8', alarms: [] }, alarm: { state: 'disarmed', ringing: false }, guest: { id: 'guest', on: false }, pin: false, phones: [{ id: 'ph', name: 'iPhone de démo', kind: 'phone' }], choices: [
    { id: 'gar', name: 'Porte de Garage', room: 'Garage', kind: 'garage', on: false },
    { id: 'v1', name: 'Volet salon', room: 'Séjour', kind: 'shutters', position: 0.6 },
    { id: 'pr', name: 'Prise sapin', room: 'Séjour', kind: 'plug', on: true },
    { id: 'so', name: 'Sonnette', room: 'Entrée', kind: 'cameras' }] },
  zones: [{ id: 'm', name: 'Maison', icon: 'home' }, { id: 's', name: 'Séjour', icon: 'livingRoom', parent: 'm' }, { id: 'c', name: 'Chambre', icon: 'bed', parent: 'm' }],
  zone: 's',
  lights: [
    { id: 'l1', name: 'Ruban LED', on: true, dim: 0.7, color: true, white: true, hue: 0.62, sat: 0.9, temperature: 0.6 },
    { id: 'l2', name: 'LED TV', on: false, dim: 1, color: true, white: true, hue: 0.9, sat: 0.6, temperature: 0.3 },
    { id: 'l3', name: 'Salon', on: false, dim: null, color: false, white: false }],
  speakers: [{ id: 'sp', name: 'Séjour', playing: false, volume: 0.35, track: 'Titre de démo', artist: 'Artiste' }],
  climate: [{ id: 'cl', name: 'Clim Séjour', on: true, target: 21.5, temp: 21.4, humidity: 48, mode: 'heat', modes: ['off', 'auto', 'cool', 'heat', 'vent', 'dry'] }, { id: 'cl2', name: 'Clim Chambre', on: false, target: 19, temp: 20.1, humidity: 51, mode: 'cool', modes: ['off', 'auto', 'cool', 'heat', 'vent', 'dry'] }],
  moods: [['Off', []], ['Soirée', ['#ff9a3c', '#ff4f7b']], ['Cinéma', ['#3b4cff', '#8a2be2']], ['Lecture', ['#ffd9a0']], ['Nuit', ['#1f2f8f', '#4a2a7a']], ['Galaxy', ['#7b4dff', '#00b7ff', '#ff4fd8']], ['Détente', ['#ff7a45', '#ffc247']], ['Jardin', ['#22c55e', '#a3e635']], ['Concentration', ['#e8f4ff', '#7cc4ff']]]
    .map(([name, colors], i) => ({ id: `m${i + 1}`, name, colors })),
  flows: [{ id: 'f1', name: 'Bonne nuit', type: 'flow' }, { id: 'f2', name: 'Je pars', type: 'advanced' }],
  sensors: [{ id: 'se', name: 'Entrée', on: false, at: Date.now() - 4 * 60000 }],
  power: [{ id: 'p1', name: 'TV', watts: 76, total: false }, { id: 'p2', name: 'Box', watts: 22, total: false }],
  batteries: [{ id: 'b1', name: 'Bouton', level: 12, low: true }, { id: 'b2', name: 'Détecteur', level: 84, low: false }],
  cameras: [{ id: 'ca1', name: 'Devant' }, { id: 'ca2', name: 'Piscine' }],
  shutters: [{ id: 'v1', name: 'Volet salon', position: 0.6, move: 'idle' }, { id: 'v2', name: 'Volet chambre', position: 0, move: 'idle' }],
  weather: { temp: 7, text: 'Partiellement nuageux', humidity: 0.72,
    hours: [7, 6, 5, 5, 4, 3].map((temp, i) => ({ at: Date.now() + i * 36e5, temp, text: ['Nuageux', 'Nuageux', 'Pluie', 'Pluie', 'Dégagé', 'Dégagé'][i] })),
    days: [[3, 7, 'Pluie'], [7, 9, 'Pluie'], [6, 16, 'Brouillard'], [6, 16, 'Nuageux'], [8, 20, 'Pluie'], [9, 20, 'Dégagé'], [6, 12, 'Pluie']]
      .map(([min, max, text], i) => ({ day: new Date(Date.now() + i * 864e5).toISOString().slice(0, 10), min, max, text })) },
};

const members = new Map(); // groupe -> nombre de lampes dedans
// Groupes Homey : on affiche le groupe et on masque les lampes qu'il contient
function sansMembres(lights) {
  const groups = lights.filter((d) => d.driverId === 'homey:virtualdrivergroup:driver');
  const norm = (n) => String(n).trim().toLowerCase();
  const dedans = (d, g) => d.id !== g.id && (d.group === g.id
    || ((g.settings && g.settings.deviceIds) || []).includes(d.id)
    // repli : « Led TV » contient « Led Tv 1 », « Led Tv 2 »…
    || (norm(d.name).startsWith(norm(g.name)) && /^\s*\d+$/.test(norm(d.name).slice(norm(g.name).length))));
  // count : le nombre de vraies lampes derrière un groupe, pour que le panneau leur laisse le temps de suivre
  for (const g of groups) members.set(g.id, lights.filter((d) => dedans(d, g)).length);
  return lights.filter((d) => !groups.some((g) => dedans(d, g)));
}

// Prévisions heure par heure de la Homey (le format exact varie : on cherche la liste)
function heures(raw) {
  const find = (o, depth) => {
    if (Array.isArray(o)) return o.length && typeof o[0] === 'object' ? o : null;
    if (o && typeof o === 'object' && depth < 3) for (const x of Object.values(o)) { const r = find(x, depth + 1); if (r) return r; }
    return null;
  };
  const when = (t) => (typeof t === 'number' ? (t < 1e11 ? t * 1000 : t) : Date.parse(t));
  return (find(raw, 0) || []).map((h) => ({
    at: when(h.timestamp ?? h.time ?? h.date ?? h.datetime ?? h.dateTime ?? h.dt),
    temp: typeof h.temperature === 'number' ? h.temperature : h.temp,
    text: h.state ?? h.condition ?? h.description ?? '',
  })).filter((h) => Number.isFinite(h.at) && typeof h.temp === 'number' && h.at > Date.now() - 36e5).slice(0, 24);
}

// Prévisions par jour : la Homey n'en donne pas, on les demande à Open-Meteo (gratuit, sans compte).
// Seule la position arrondie à environ 10 km est envoyée.
let jours = { at: 0, list: [], hours: [] };
const CIEL = (c) => (c === 0 ? 'Dégagé' : c <= 2 ? 'Partiellement nuageux' : c === 3 ? 'Couvert' : c <= 48 ? 'Brouillard'
  : c >= 95 ? 'Orage' : (c >= 71 && c <= 77) || c === 85 || c === 86 ? 'Neige' : 'Pluie');
async function previsions(h) {
  if (Date.now() - jours.at < (jours.list.length ? 30 : 2) * 60000) return jours;
  jours.at = Date.now(); // en cas d'échec, nouvel essai dans 2 minutes
  try {
    const option = await h.geolocation.getOptionLocation();
    const { latitude, longitude } = option.value || option;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return jours;
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${latitude.toFixed(1)}&longitude=${longitude.toFixed(1)}`
      + '&daily=weather_code,temperature_2m_max,temperature_2m_min&hourly=temperature_2m,weather_code&timeformat=unixtime&timezone=auto&forecast_days=7', { signal: AbortSignal.timeout(5000) });
    const all = await r.json(), d = all.daily, t = all.hourly;
    jours.hours = t.time.map((at, i) => ({ at: at * 1000, temp: t.temperature_2m[i], text: CIEL(t.weather_code[i]) }));
    jours.list = d.time.map((at, i) => ({ day: new Date((at + all.utc_offset_seconds) * 1000).toISOString().slice(0, 10), text: CIEL(d.weather_code[i]), min: d.temperature_2m_min[i], max: d.temperature_2m_max[i] }));
  } catch { /* pas d'internet ou pas de position : la page des jours le dira */ }
  return jours;
}
async function meteo(h, weather, hourly) {
  const p = await previsions(h), homey = heures(hourly);
  const hours = homey.length ? homey : p.hours.filter((x) => x.at > Date.now() - 36e5).slice(0, 24);
  return { temp: weather.temperature, text: weather.state, humidity: weather.humidity, hours, days: p.list };
}

const capValue = (d, c) => (d.capabilitiesObj && d.capabilitiesObj[c] ? d.capabilitiesObj[c].value : null);
const speakerOf = (d) => { const v = capValue; return { id: d.id, name: d.name, playing: !!v(d, 'speaker_playing'), volume: v(d, 'volume_set'), track: v(d, 'speaker_track'), artist: v(d, 'speaker_artist'), art: artOf(d, v) }; };
const climateOf = (d) => { const v = capValue, has = (x, c) => x.capabilities.includes(c); return { id: d.id, name: d.name, on: has(d, 'onoff') ? !!v(d, 'onoff') : null, target: v(d, 'target_temperature'), temp: v(d, 'measure_temperature'), humidity: v(d, 'measure_humidity'),
        mode: v(d, 'thermostat_mode'), modes: has(d, 'thermostat_mode') ? (((d.capabilitiesObj || {}).thermostat_mode || {}).values || []).map((x) => x.id) : [] }; };
const shutterOf = (d) => { const v = capValue, has = (x, c) => x.capabilities.includes(c); return { id: d.id, name: d.name.trim(), position: has(d, 'windowcoverings_set') ? v(d, 'windowcoverings_set') : null, move: has(d, 'windowcoverings_state') ? v(d, 'windowcoverings_state') : null }; };
// Rafraîchissement rapide de la page affichée (musique, clim, volets) : seulement ses appareils, relus un par un
async function quick(kind, ids) {
  const h = await homey();
  const of = { speakers: speakerOf, climate: climateOf, shutters: shutterOf }[kind];
  if (!h || !of) return [];
  const devices = await Promise.all(ids.slice(0, 12).map((id) => h.devices.getDevice({ id, $skipCache: true })));
  return devices.map(of);
}
async function state(zoneId) {
  const h = await homey();
  if (!h) {
    const { hidden, zones, allZones } = split(demo.zones);
    return { ...demo, zones, allZones, house: { ...demo.house, pin: pinSet(), page: pageItems(), people: await people(null) }, zone: zoneId && !hidden.has(zoneId) ? zoneId : hidden.has('s') ? 'm' : 's' };
  }
  const [zonesMap, devicesMap, flows, advanced, weather, moods, hourly] = await Promise.all([
    h.zones.getZones(), h.devices.getDevices(),
    h.flow.getFlows().catch(() => ({})), h.flow.getAdvancedFlows().catch(() => ({})),
    h.weather.getWeather().catch(() => null),
    h.moods.getMoods().catch(() => ({})),
    h.weather.getWeatherHourly().catch(() => null),
  ]);
  // courrier : la variable Homey « Le facteur est t'il passer ? » (sinon l'ancien appareil boîte aux lettres)
  const variables = await h.logic.getVariables().catch(() => null);
  const facteur = variables && Object.values(variables).find((x) => x.type === 'boolean' && /facteur/i.test(x.name));
  const { hidden, zones, allZones } = split(Object.values(zonesMap));
  const usable = Object.values(devicesMap).filter((d) => !hidden.has(d.zone));
  // nombre d'appareils par pièce, sous-pièces comprises (pour classer le choix de la pièce)
  const count = {};
  for (const d of usable) for (let z = zonesMap[d.zone]; z; z = zonesMap[z.parent]) count[z.id] = (count[z.id] || 0) + 1;
  const zone = zonesMap[zoneId] && !hidden.has(zoneId) ? zoneId
    : (zones.find((z) => z.id === (config() || {}).zone) || zones.find((z) => !z.parent) || zones[0]).id;
  const inZone = (id) => { for (let z = zonesMap[id]; z; z = zonesMap[z.parent]) if (z.id === zone) return true; return false; };
  const devices = usable.filter((d) => inZone(d.zone));
  const v = (d, c) => (d.capabilitiesObj && d.capabilitiesObj[c] ? d.capabilitiesObj[c].value : null);
  const has = (d, c) => d.capabilities.includes(c);
  for (const d of Object.values(devicesMap)) icons.set(d.id, { choisie: d.iconOverride, origine: d.iconObj && d.iconObj.url });
  // change dès qu'une icône est modifiée dans Homey : le panneau recharge alors les dessins
  const iconStamp = require('crypto').createHash('md5').update(JSON.stringify([...icons].sort())).digest('hex').slice(0, 8);
  return {
    demo: false, zone, iconStamp,
    house: { ...house(Object.values(devicesMap), zonesMap), page: pageItems(), people: await people(h), ...(facteur && !choisis('mail').length ? { mail: { id: facteur.id, full: !!facteur.value } } : {}), phones: phones(Object.values(devicesMap)), choices: choices(usable, zonesMap) },
    allZones,
    zones: zones.map((z) => ({ id: z.id, name: z.name, icon: z.icon, parent: z.parent, count: count[z.id] || 0 })),
    lights: sansMembres(devices.filter((d) => (d.virtualClass || d.class) === 'light' && has(d, 'onoff')))
      .map((d) => ({ id: d.id, zone: d.zone, name: d.name, count: members.get(d.id) || 1, mode: v(d, 'light_mode'), on: !!v(d, 'onoff'), dim: has(d, 'dim') ? v(d, 'dim') : null, color: has(d, 'light_hue'), white: has(d, 'light_temperature'),
        hue: v(d, 'light_hue'), sat: v(d, 'light_saturation'), temperature: v(d, 'light_temperature') })),
    speakers: devices.filter((d) => has(d, 'speaker_playing'))
      .map(speakerOf),
    climate: devices.filter((d) => has(d, 'target_temperature'))
      .map(climateOf),
    sensors: devices.filter((d) => has(d, 'alarm_motion') || has(d, 'alarm_contact'))
      .map((d) => {
        const cap = d.capabilitiesObj && d.capabilitiesObj[has(d, 'alarm_motion') ? 'alarm_motion' : 'alarm_contact'];
        return { id: d.id, name: d.name, on: !!(cap && cap.value), at: cap && cap.lastUpdated ? new Date(cap.lastUpdated).getTime() : 0 };
      }).sort((a, b) => b.at - a.at),
    power: devices.filter((d) => typeof v(d, 'measure_power') === 'number')
      .map((d) => ({ id: d.id, name: d.name, watts: v(d, 'measure_power'), total: !!(d.energyObj || d.energy || {}).cumulative }))
      .sort((a, b) => b.watts - a.watts),
    batteries: devices.filter((d) => has(d, 'measure_battery') || has(d, 'alarm_battery'))
      .map((d) => ({ id: d.id, name: d.name, level: v(d, 'measure_battery'), low: !!v(d, 'alarm_battery') || (has(d, 'measure_battery') && v(d, 'measure_battery') != null && v(d, 'measure_battery') <= 20) }))
      .sort((a, b) => (b.low - a.low) || ((a.level ?? 101) - (b.level ?? 101))),
    // toutes les caméras de la maison (mosaïque de la version rectangulaire)
    allCameras: usable.filter(isCamera)
      .map((d) => { photos.set(d.id, imageOf(d)); return { id: d.id, name: d.name.trim() }; }),
    cameras: usable.filter((d) => inZone(d.zone) && isCamera(d))
      .map((d) => { photos.set(d.id, imageOf(d)); return { id: d.id, name: d.name.trim() }; })
      .sort((a, b) => a.name.localeCompare(b.name)),
    shutters: devices.filter((d) => has(d, 'windowcoverings_set') || has(d, 'windowcoverings_state'))
      .map(shutterOf)
      .sort((a, b) => a.name.localeCompare(b.name)),
    flows: [
      ...Object.values(flows).map((f) => ({ ...f, type: 'flow' })),
      ...Object.values(advanced).map((f) => ({ ...f, type: 'advanced' })),
    ].filter((f) => f.enabled !== false && f.triggerable !== false)
      .map((f) => ({ id: f.id, name: f.name, type: f.type })).sort((a, b) => a.name.localeCompare(b.name)),
    moods: Object.values(moods).filter((m) => inZone(m.zone) && !hidden.has(m.zone)).map((m) => ({ id: m.id, name: m.name, colors: moodColors(m) })),
    weather: weather ? await meteo(h, weather, hourly) : null,
  };
}

const WRITABLE = ['onoff', 'dim', 'light_hue', 'light_saturation', 'light_temperature', 'light_mode', 'speaker_playing', 'speaker_next', 'speaker_prev', 'volume_set', 'target_temperature', 'thermostat_mode', 'windowcoverings_set', 'windowcoverings_state', 'garagedoor_closed'];

async function action(url, body) {
  if (url === '/api/live') return liveStart(String(body.offer), body.id ? String(body.id) : null);
  if (url === '/api/alarm') return setAlarm(String(body.mode), String(body.code));
  if (url === '/api/alarm-code') return createPin(String(body.code));
  if (url === '/api/powerwall') return body.forget ? wall.forget() : wall.save(String(body.host || '').trim(), String(body.password || '').trim());
  if (url === '/api/ring') return ring(String(body.id));
  if (url === '/api/presence') return presence(String(body.id), body.key, body.value);
  if (url === '/api/people/ring') return callPhone(String(body.id), !!body.stop);
  if (url === '/api/pont') return pont.emit(body);
  if (url === '/api/vacuum') return vacuum(String(body.cmd), String(body.mode));
  if (url === '/api/page') return savePage(body.items);
  if (url === '/api/hidden-zones') return saveHidden(body.ids);
  if (url === '/api/live-keep') {
    const h = await homey();
    const id = streams.get(String(body.streamId));
    if (h && id) await h.videos.videoKeepAlive({ id, streamId: String(body.streamId) }).catch(() => {});
    return;
  }
  if (url === '/api/wifi-choose') return chooseWifi(!!body.test || DEMO);
  if (url === '/api/setup') {
    if (DEMO) throw new Error('Mode démo : lance le panneau normal pour connecter la Homey');
    await saveHomey(String(body.address).trim(), String(body.token).trim());
    pairing.stop();
    return;
  }
  const h = await homey();
  if (url === '/api/zone') {
    const cfg = config();
    if (cfg) fs.writeFileSync(CONFIG, JSON.stringify({ ...cfg, zone: body.zone }), { mode: 0o600 });
    return;
  }
  if (url === '/api/set') {
    if (!WRITABLE.includes(body.cap)) throw new Error('Commande non autorisée');
    if (h) return h.devices.setCapabilityValue({ deviceId: body.id, capabilityId: body.cap, value: body.value });
    const item = [...demo.lights, ...demo.speakers, ...demo.climate, ...demo.shutters].find((d) => d.id === body.id);
    const key = { onoff: 'on', dim: 'dim', speaker_playing: 'playing', light_hue: 'hue', light_saturation: 'sat', light_temperature: 'temperature', volume_set: 'volume', target_temperature: 'target', thermostat_mode: 'mode', windowcoverings_set: 'position', windowcoverings_state: 'move' }[body.cap];
    if (item && key) item[key] = body.value;
    if (body.id === 'guest') demo.house.guest.on = !!body.value;
    return;
  }
  if (url === '/api/mood' && h) return h.moods.setMood({ id: body.id });
  if (url === '/api/flow' && h) {
    return body.type === 'advanced' ? h.flow.triggerAdvancedFlow({ id: body.id }) : h.flow.triggerFlow({ id: body.id });
  }
}

// Luminosité de l'écran : en utilisation et en veille (en %). Sur le Pi, c'est le rétroéclairage qu'on règle ;
// ailleurs (Mac), la page assombrit elle-même l'image.
const LIGHT = path.join(__dirname, DEMO ? '.luminosite-demo.json' : '.luminosite.json');
const BACKLIGHT = '/sys/class/backlight';
let light = { use: 100, sleep: 30, contrast: 100, color: 100, volume: 100 };
// bornes de chaque réglage ; 0 en veille = écran éteint
const LIMITS = { use: [5, 100], sleep: [0, 100], contrast: [80, 150], color: [50, 150], volume: [0, 100] };
try { light = { ...light, ...JSON.parse(fs.readFileSync(LIGHT, 'utf8')) }; } catch { /* valeurs par défaut */ }
function backlight(percent) {
  try {
    const dir = path.join(BACKLIGHT, fs.readdirSync(BACKLIGHT)[0]);
    const max = Number(fs.readFileSync(path.join(dir, 'max_brightness'), 'utf8'));
    fs.writeFileSync(path.join(dir, 'brightness'), String(percent ? Math.max(1, Math.round((max * percent) / 100)) : 0));
    return true;
  } catch { return false; } // pas d'écran réglable, ou pas le droit
}
let dernier = 'use'; // l'écran est-il en utilisation ou en veille ? Un réglage venu de Homey ne doit pas le changer
function setLight(body) {
  if (body.now) dernier = body.now === 'sleep' ? 'sleep' : 'use';
  for (const [key, [low, high]] of Object.entries(LIMITS)) if (Number.isFinite(body[key])) light[key] = Math.min(high, Math.max(low, Math.round(body[key])));
  if (body.save) fs.writeFileSync(LIGHT, JSON.stringify(light), { mode: 0o600 });
  return { ...light, hardware: backlight(light[dernier]) };
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };

http.createServer(async (req, res) => {
  const send = (code, data) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
  // Only this machine's own page may talk to the server
  const allowed = ['127.0.0.1', 'localhost', ...(LAN ? lanAddresses() : [])];
  if (!allowed.includes(String(req.headers.host).split(':')[0])) return send(403, {});
  if (LAN && await gate(req, res)) return;
  const url = new URL(req.url, 'http://localhost');
  try {
    if (req.method === 'POST') {
      if (req.headers['x-panneau'] !== '1') return send(403, {});
      if (url.pathname === '/api/setup' && !isLocal(req)) return send(403, {}); // la clé Homey ne se règle que sur le Mac
      if (url.pathname === '/api/powerwall' && !isLocal(req)) return send(403, { error: 'La Powerwall se règle sur la machine du panneau' });
      if (url.pathname === '/api/alarm-code' && !isLocal(req)) return send(403, { error: 'Le code se crée sur la machine du panneau' });
      if (url.pathname === '/api/wifi-choose' && !isLocal(req)) return send(403, {});
      if (url.pathname === '/api/pont' && !isLocal(req)) return send(403, {});
      let raw = '';
      for await (const chunk of req) { raw += chunk; if (raw.length > 1e5) return send(413, {}); }
      // Redémarrer : sur le Pi, le service relance le panneau tout seul ; ailleurs, l'écran se recharge simplement
      if (url.pathname === '/api/restart') {
        if (!isLocal(req)) return send(403, {});
        if (process.env.INVOCATION_ID) setTimeout(() => process.exit(0), 500);
        return send(200, { ok: true });
      }
      if (url.pathname === '/api/maj') {
        if (!isLocal(req)) return send(403, {});
        const b = JSON.parse(raw || '{}');
        if (b.action === 'auto') return send(200, maj.auto(b.auto));
        if (b.action === 'installer') return send(200, await maj.installer());
        if (b.action === 'revenir') return send(200, maj.revenir());
        return send(200, await maj.verifier());
      }
      if (url.pathname === '/api/brightness') return isLocal(req) ? send(200, setLight(JSON.parse(raw || '{}'))) : send(403, {});
      const result = await action(url.pathname, JSON.parse(raw || '{}'));
      return send(200, ['/api/live', '/api/alarm', '/api/alarm-code', '/api/wifi-choose'].includes(url.pathname) ? result : { ok: true });
    }
    // QR code du premier démarrage : jamais montré à un autre appareil que le panneau
    if (url.pathname === '/api/pairing') {
      if (!isLocal(req)) return send(403, {});
      const test = url.searchParams.has('test');
      if (url.searchParams.has('stop')) { pairing.stop(); await fermerHotspot(); return send(200, { needed: false }); }
      const needed = !DEMO && !config();
      const again = url.searchParams.has('again') && !DEMO; // changer la clé d'un panneau déjà réglé
      if (!needed && !test && !again) return send(200, { needed: false, demo: DEMO });
      return send(200, { needed, ...(await pairing.start(!needed && !again)) });
    }
    if (url.pathname === '/perso.js') { res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end(`window.PERSO = ${JSON.stringify(perso()).replace(/</g, '\\u003c')};`); }
    if (url.pathname === '/api/video') { // position de la vidéo, pour le son sur le téléphone
      if (!isLocal(req)) return send(403, {});
      pairing.lecture(Number(url.searchParams.get('t')) || 0, url.searchParams.get('on') === '1');
      return send(200, {});
    }
    if (url.pathname === '/api/wifi-list') {
      if (!isLocal(req)) return send(403, {});
      return send(200, await wifiNet.scan(url.searchParams.has('test') || DEMO || (!!config() && !url.searchParams.has('again'))));
    }
    if (url.pathname === '/api/net') return isLocal(req) ? send(200, { online: DEMO || await wifiNet.online().catch(() => true) }) : send(403, {});
    if (url.pathname === '/api/wifi-status') return isLocal(req) ? send(200, { ...wifiState, rejoint: await wifiNet.invite().catch(() => false) }) : send(403, {});
    if (url.pathname === '/api/wifi') return send(200, await wifiCode());
    if (url.pathname === '/api/pont') return isLocal(req) ? send(200, pont.screen(Number(url.searchParams.get('depuis')) || 0)) : send(403, {});
    if (url.pathname === '/api/maj') return isLocal(req) ? send(200, maj.statut()) : send(403, {});
    if (url.pathname === '/api/ecran') { // essai de la capture (touche 8), sur le panneau seulement
      if (!isLocal(req)) return send(403, {});
      const image = await pont.capture();
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' });
      return res.end(image);
    }
    if (url.pathname === '/api/appareils') return isLocal(req) ? send(200, await listeAppareils()) : send(403, {});
    if (url.pathname === '/api/solar-day') return send(200, await solarDay());
    if (url.pathname === '/api/powerwall') return send(200, (await homey()) ? await wall.read() : DEMO_WALL);
    if (url.pathname === '/api/bell') return send(200, await bell());
    if (url.pathname === '/api/alerts') return send(200, await alerts());
    if (url.pathname === '/api/art') return await doorPhoto(res, arts.get(url.searchParams.get('id')));
    if (url.pathname === '/api/camera-photo') return await doorPhoto(res, photos.get(url.searchParams.get('id')));
    if (url.pathname === '/api/door-photo') return await doorPhoto(res);
    if (url.pathname === '/api/sound') return await sound(res, url.searchParams.get('name'));
    if (url.pathname === '/api/icon') return await icon(url.searchParams.get('id'), res);
    if (url.pathname === '/api/zone-icon') return await zoneIcon(url.searchParams.get('name'), res);
    if (url.pathname === '/api/quick') return send(200, await quick(url.searchParams.get('kind'), String(url.searchParams.get('ids') || '').split(',').filter(Boolean)));
    if (url.pathname === '/api/state') return send(200, await state(url.searchParams.get('zone')));
    const logo = path.join(__dirname, '.logo-homey.png'); // logo choisi dans l'appli Homey
    if (url.pathname === '/logo.png' && fs.existsSync(logo)) {
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
      return res.end(fs.readFileSync(logo));
    }
    const file = { '/': 'index.html', '/app.js': 'app.js', '/style.css': 'style.css',
      '/logo.png': 'logo.png', '/marque.svg': 'marque.svg', '/demarrage.png': 'demarrage.png', '/hello-o.png': 'hello-o.png', '/installation.js': 'installation.js', '/homey.js': 'homey.js', '/maj.js': 'maj.js', '/maison.png': 'maison.png', '/porte-test.svg': 'porte-test.svg', '/icons/light.svg': 'icons/light.svg', '/icons/climate.svg': 'icons/climate.svg' }[url.pathname];
    if (!file) return send(404, {});
    // vos images (perso/logo.png, perso/maison.png, perso/demarrage.png) passent avant celles fournies
    const mine = ['logo.png', 'maison.png', 'demarrage.png'].includes(file) && path.join(__dirname, 'perso', file);
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] });
    res.end(fs.readFileSync(mine && fs.existsSync(mine) ? mine : path.join(__dirname, 'public', file)));
  } catch (err) {
    // un refus d'une lampe ou une saisie fausse ne coupe pas la connexion à la Homey
    if (/ECONN|EHOST|ENET|ETIMEDOUT|EAI_AGAIN|timeout|timed out|fetch failed|socket|unauthori[sz]ed|401/i.test(`${err.code} ${err.message}`)) api = null;
    if (res.headersSent) return res.end();
    send(500, { error: err.message });
  }
}).listen(PORT, LAN ? '0.0.0.0' : '127.0.0.1', () => {
  console.log(`Panneau maison : http://127.0.0.1:${PORT}  (rectangle : http://127.0.0.1:${PORT}/?rect)`);
  if (LAN) console.log(`\nSur l'iPad (même Wi-Fi), ouvre dans Safari : ${lanAddresses().map((a) => `http://${a}:${PORT}/?rect`).join('  ou  ')}\nCode à taper : ${access.code}\n`);
});
