'use strict';
// Réglage du Wi-Fi du Raspberry (NetworkManager). Sans nmcli (le Mac) ou en essai : liste d'exemple, rien n'est changé.
const { execFile } = require('child_process');
const crypto = require('crypto');
const nm = (...args) => new Promise((ok, ko) => execFile('nmcli', args, { timeout: 45000 }, (e, out) => (e ? ko(e) : ok(out))));
const fields = (line) => line.split(/(?<!\\):/).map((x) => x.replace(/\\(.)/g, '$1'));
const HOTSPOT = 'Portal Pi';
const EXEMPLE = { list: ['Maison', 'Maison_5G', 'Livebox-1234', 'Freebox-ABCD', 'Voisin'], current: null };
const real = async () => { try { await nm('-v'); return true; } catch { return false; } };

let cache = EXEMPLE;
let precedent = null, ouvert = false; // precedent : la connexion à retrouver si le changement échoue
const active = async () => (await nm('-t', '-f', 'NAME,TYPE', 'connection', 'show', '--active')).split('\n').map(fields)
  .filter((r) => r[1] === '802-11-wireless' && r[0] !== 'Hotspot').map((r) => r[0])[0] || null;
const up = (name) => nm('connection', 'up', 'id', name);
async function scan(test) {
  if (test || !(await real())) return EXEMPLE;
  await revenir(); // le Pi ne peut pas chercher les réseaux tant qu'il émet le sien
  precedent = (await active().catch(() => null)) || precedent;
  const rows = (await nm('-t', '-f', 'IN-USE,SIGNAL,SSID', 'device', 'wifi', 'list', '--rescan', 'yes')).split('\n').filter(Boolean).map(fields);
  rows.sort((a, b) => b[1] - a[1]);
  cache = { list: [...new Set(rows.map((r) => r[2]).filter((s) => s && s !== HOTSPOT))].slice(0, 12), current: (rows.find((r) => r[0] === '*') || [])[2] || null };
  return cache;
}
async function hotspot(garder) { // garder : même mot de passe après une recherche, le QR code reste bon
  const password = garder || String(crypto.randomInt(1e7, 1e8));
  await nm('device', 'wifi', 'hotspot', 'ssid', HOTSPOT, 'password', password);
  ouvert = true;
  return { ssid: HOTSPOT, password };
}
const stopHotspot = () => { ouvert = false; return nm('connection', 'down', 'Hotspot').catch(() => {}); };
// annulation ou abandon : on coupe le réseau du panneau et on reprend l'ancien
async function revenir() {
  if (!ouvert) return;
  await stopHotspot();
  if (precedent) await up(precedent).catch(() => {});
}
// relié à un réseau (Wi-Fi ou câble) ? Le réseau créé par le panneau ne compte pas
async function online() {
  if (!(await real())) return true;
  const rows = (await nm('-t', '-f', 'TYPE,STATE,CONNECTION', 'device')).split('\n').map(fields);
  return rows.some(([type, state = '', name]) => (type === 'wifi' || type === 'ethernet') && state.startsWith('connected') && name !== 'Hotspot');
}
// un téléphone a-t-il rejoint le réseau du panneau ?
const lire = (cmd, args) => new Promise((ok) => execFile(cmd, args, { timeout: 4000 }, (e, out) => ok(e ? '' : out)));
async function invite() {
  if (!ouvert) return false;
  if (/^Station /m.test(await lire('iw', ['dev', 'wlan0', 'station', 'dump']))) return true;
  return (await lire('ip', ['-4', 'neigh', 'show', 'dev', 'wlan0'])).split('\n').some((l) => /^10\.42\./.test(l) && !/FAILED|INCOMPLETE/.test(l));
}
// Si le nouveau réseau ne répond pas, le panneau reprend tout seul l'ancien : on n'est jamais bloqué
async function join(ssid, password, cache_ = false) { // cache_ : nom tapé à la main, réseau peut-être masqué
  await stopHotspot();
  const secours = `${ssid}.secours`;
  let garde = false;
  try {
    if (!password) { // réseau actuel, déjà enregistré ou ouvert
      if (ssid === cache.current && precedent) return void await up(precedent);
      try { return void await up(ssid); } catch { /* pas encore enregistré */ }
    }
    await nm('device', 'wifi', 'rescan').catch(() => {});
    await new Promise((r) => setTimeout(r, 4000));
    if (password) { // on met l'ancien réglage de ce réseau de côté au lieu de l'effacer
      garde = await nm('connection', 'clone', 'id', ssid, secours).then(() => true, () => false);
      if (garde) await nm('connection', 'delete', 'id', ssid);
    }
    await nm('device', 'wifi', 'connect', ssid, ...(password ? ['password', password] : []), ...(cache_ ? ['hidden', 'yes'] : []));
    if (garde) await nm('connection', 'delete', 'id', secours).catch(() => {});
  } catch (e) {
    if (password) await nm('connection', 'delete', 'id', ssid).catch(() => {});
    if (garde) await nm('connection', 'modify', 'id', secours, 'connection.id', ssid).catch(() => {});
    if (precedent) await up(precedent).catch(() => {});
    throw e;
  }
}
// Le réseau auquel le panneau est connecté, avec son mot de passe (pour le QR code des invités)
async function current() {
  if (!(await real())) return null;
  const active = (await nm('-t', '-f', 'NAME,TYPE', 'connection', 'show', '--active')).split('\n').map(fields);
  const name = (active.find((r) => r[1] === '802-11-wireless' && r[0] !== 'Hotspot') || [])[0];
  if (!name) return null;
  const [ssid, password = ''] = (await nm('-s', '--escape', 'no', '-g', '802-11-wireless.ssid,802-11-wireless-security.psk', 'connection', 'show', name)).split('\n');
  const secured = !!(await nm('-g', '802-11-wireless-security.key-mgmt', 'connection', 'show', name)).trim();
  return { ssid, password, secured };
}
module.exports = { real, scan, hotspot, join, current, online, revenir, invite };
