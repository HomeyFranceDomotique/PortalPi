'use strict';
const $ = (id) => document.getElementById(id);
let tab = location.hash.slice(1) || 'home';
$('back').onclick = () => { tab = 'home'; setup = false; render(); };
// Écran rond par défaut ; ajouter ?carre à l'adresse pour l'écran carré
// ?rect : écran rectangulaire (mêmes fonctions, disposition élargie)
const rect = new URLSearchParams(location.search).has('rect');
const round = !new URLSearchParams(location.search).has('carre');
$('panel').classList.toggle('round', round);
$('panel').classList.toggle('rect', rect);
let data = null, zone = '', busy = false, setup = false;
let timerEnd = 0, timerSecs = 600; // durée choisie sur le cercle, en secondes
// le minuteur survit à un rechargement de la page ou à un redémarrage (oublié s'il est fini depuis plus d'une heure)
let testTimer = false, timerKept = '';
try {
  const kept = JSON.parse(localStorage.getItem('panneau-minuteur'));
  if (kept?.secs > 0 && kept.secs <= 3600) timerSecs = kept.secs;
  if (kept?.end > Date.now() - 3600000) timerEnd = kept.end;
} catch {}
function keepTimer() {
  const now = JSON.stringify({ end: testTimer ? 0 : timerEnd, secs: timerSecs });
  if (now === timerKept) return;
  timerKept = now;
  try { localStorage.setItem('panneau-minuteur', now); } catch {}
}

function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) n[k] = v; else if (v !== false && v != null) n.setAttribute(k, v);
  }
  n.append(...kids.filter((k) => k != null && k !== false));
  return n;
}
// Après un geste, la Homey met quelques secondes à suivre : on garde la valeur choisie
const pending = new Map(); // « appareil|réglage » -> valeur choisie et durée de maintien
const FIELDS = { onoff: 'on', dim: 'dim', light_hue: 'hue', light_saturation: 'sat', light_temperature: 'temperature', volume_set: 'volume', target_temperature: 'target', thermostat_mode: 'mode', speaker_playing: 'playing', windowcoverings_set: 'position' };
function hold(id, cap, value) {
  // Un groupe de spots met longtemps à suivre et renvoie des valeurs de passage : intensité et couleur sont gardées plus longtemps
  const count = data?.lights?.find((l) => l.id === id)?.count || 1; // vraies lampes derrière un groupe Homey
  if (FIELDS[cap]) pending.set(`${id}|${cap}`, { id, field: FIELDS[cap], value, until: Date.now() + (SLOW.includes(FIELDS[cap]) ? Math.min(90000, 20000 + 5000 * count) : 6000) });
}
const SLOW = ['dim', 'hue', 'sat', 'temperature'];
// Ensuite, un petit écart avec la Homey ne fait pas bouger la pastille (la teinte est un cercle : 0 = 1)
function nearly(field, a, b) {
  const d = Math.abs(a - b);
  return (field === 'hue' ? Math.min(d, 1 - d) : d) < 0.08;
}
function keepChoices(next) {
  for (const [key, p] of pending) {
    const late = Date.now() > p.until;
    if (late && !SLOW.includes(p.field)) { pending.delete(key); continue; }
    for (const list of [next.lights, next.speakers, next.climate, next.shutters]) {
      const item = (list || []).find((x) => x.id === p.id);
      if (!item || !(p.field in item)) continue;
      if (late && !(typeof item[p.field] === 'number' && nearly(p.field, item[p.field], p.value))) pending.delete(key); // réglée autrement depuis
      else item[p.field] = p.value;
    }
  }
}
let lastSent = 0;
async function post(url, body) {
  lastSent += 1;
  if (url === '/api/set') hold(body.id, body.cap, body.value);
  const r = await fetch(url, { method: 'POST', headers: { 'x-panneau': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) { if (url === '/api/set') pending.delete(`${body.id}|${body.cap}`); throw new Error((await r.json()).error || 'Erreur'); }
}
const set = async (id, cap, value) => { try { await post('/api/set', { id, cap, value }); } catch (e) { alert(e.message); } setTimeout(load, 400); };
const slider = (value, done) => el('input', { type: 'range', min: 0, max: 100, value: Math.round((value || 0) * 100), onpointerdown: () => { busy = true; }, onchange: (e) => { busy = false; done(e.target.value / 100); } });
const device = (kind) => el('img', { class: 'device', src: `/icons/${kind}.svg`, alt: '', draggable: 'false' });
const empty = (t) => el('p', { class: 'muted center' }, t);

// sur le Pi (?pi) : jamais de flèche de souris
if (new URLSearchParams(location.search).has('pi')) document.documentElement.classList.add('pi');
const pages = {
  home: () => homePage(),
  solar: () => solarPage(),
  vacuum: () => vacuumPage(),
  security: () => securityPage(),
  zones: () => zonesPage(),
  hide: () => hidePage(),
  activity: () => rows('Aucun détecteur ici', (data.sensors || []).map((s) => [s.name, s.on ? 'Détection en cours' : ago(s.at)])),
  weather: () => weatherPage(), settings: () => settingsPage(),
  scenes: () => {
    const run = (url, item) => el('button', { onclick: async (e) => {
      const b = e.currentTarget;
      try { await post(url, item); b.classList.add('on'); setTimeout(() => b.classList.remove('on'), 1200); } catch (err) { alert(err.message); }
    } }, item.name);
    const moods = data.moods || [];
    return [
      moods.length && el('h2', {}, 'Ambiances'), moods.length && el('div', { class: 'grid' }, ...moods.map((m) => run('/api/mood', m))),
      data.flows.length && el('h2', {}, 'Flows'), data.flows.length && el('div', { class: 'grid' }, ...data.flows.map((f) => run('/api/flow', f))),
      !moods.length && !data.flows.length && empty('Aucune scène'),
    ];
  },
  lights: () => lightsPage(),
  pick: () => pickPage(),
  person: () => personPage(),
  blind: () => blindPage(),
  cameras: () => cameraPage(),
  shutters: () => shutterPage(),
  music: () => musicPage(),
  climate: () => thermostatPage(),
  timer: () => timerPage(),
  wifi: () => wifiPage(),
};

function ago(at) {
  if (!at) return 'Jamais';
  const min = Math.floor((Date.now() - at) / 60000);
  if (min < 1) return 'À l’instant';
  if (min < 60) return `il y a ${min} min`;
  return min < 1440 ? `il y a ${Math.floor(min / 60)} h` : `il y a ${Math.floor(min / 1440)} j`;
}
const rows = (none, list) => (list.length
  ? list.map(([name, value, warn]) => el('div', { class: `line${warn ? ' warn' : ''}` }, el('strong', {}, name), el('span', {}, value)))
  : [empty(none)]);

let palette = 'color', selected = null;
const clamp = (n) => Math.min(1, Math.max(0, n));
const RADIUS = 0.38; // rayon utile de la roue, en fraction de l'écran

function lampIcon(l) {
  const img = el('img', { class: 'device', src: data.demo ? '/icons/light.svg' : iconUrl(l.id), alt: '', draggable: 'false' });
  img.onerror = () => { img.onerror = null; img.src = '/icons/light.svg'; };
  return img;
}
const lamp = (l) => el('button', { class: `puck${l.on ? '' : ' off'}${l.id === selected ? ' sel' : ''}`, 'aria-label': l.name, title: l.name }, lampIcon(l));

// Écarte à l'écran les lampes de même couleur, sans toucher à leur réglage
function spread(points) {
  const gap = 0.082;
  for (let n = 0; n < 60; n++) {
    for (let i = 0; i < points.length; i++) {
      for (let j = i + 1; j < points.length; j++) {
        const a = points[i], b = points[j];
        let dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
        if (d >= gap) continue;
        if (d < 0.001) { dx = Math.cos(j * 2.4); dy = Math.sin(j * 2.4); d = 1; }
        const push = (gap - Math.hypot(b.x - a.x, b.y - a.y)) / 2;
        a.x -= (dx / d) * push; a.y -= (dy / d) * push; b.x += (dx / d) * push; b.y += (dy / d) * push;
      }
    }
    for (const p of points) {
      const d = Math.hypot(p.x - 0.5, p.y - 0.5);
      if (!rect && d > RADIUS) { p.x = 0.5 + ((p.x - 0.5) * RADIUS) / d; p.y = 0.5 + ((p.y - 0.5) * RADIUS) / d; }
    }
  }
}

// Position à l'écran <-> réglage de la lampe
function toScreen(u, v) {
  if (palette === 'color' && rect) return { x: 0.08 + u * 0.84, y: 0.16 + v * 0.62 };
  if (palette === 'color') return { x: 0.5 + RADIUS * v * Math.sin(u * 2 * Math.PI), y: 0.5 - RADIUS * v * Math.cos(u * 2 * Math.PI) };
  return { x: 0.14 + u * 0.72, y: v };
}
function fromScreen(x, y) {
  if (palette === 'color' && rect) return [clamp((x - 0.08) / 0.84), clamp((y - 0.16) / 0.62)];
  if (palette === 'color') return [(Math.atan2(x - 0.5, 0.5 - y) / (2 * Math.PI) + 1) % 1, clamp(Math.hypot(x - 0.5, y - 0.5) / RADIUS)];
  return [clamp((x - 0.14) / 0.72), y];
}

let lightsIndex = 0;
// les ambiances de la pièce sont à gauche de l'allumage (-1), seulement si la pièce en a
const moodList = () => (data.moods || []);
// neuf ambiances par page ; les pages suivantes sont encore plus à gauche (-2, -3…)
const MOODS_PER_PAGE = 9;
const firstLight = () => -Math.ceil(moodList().length / MOODS_PER_PAGE);
const lightDots = () => {
  const pages = [];
  for (let i = firstLight(); i <= 2; i += 1) pages.push(i);
  return el('div', { class: `dots lights-dots p${lightsIndex < 0 ? 'm' : lightsIndex}` }, ...pages.map((i) =>
    el('button', { class: i === lightsIndex ? 'on' : '', 'aria-label': i < 0 ? `Ambiances ${-i}` : ['Allumage', 'Couleurs', 'Blancs'][i], onclick: () => { lightsIndex = i; render(); } })));
};
// Les mêmes petites étoiles pour toutes les ambiances : la couleur du rond les distingue
const MOOD_STARS = '<path d="M44.3 21.5Q46.22 31.58 56.3 33.5Q46.22 35.42 44.3 45.5Q42.38 35.42 32.3 33.5Q42.38 31.58 44.3 21.5ZM34 16.5Q34.96 21.54 40 22.5Q34.96 23.46 34 28.5Q33.04 23.46 28 22.5Q33.04 21.54 34 16.5ZM41.5 10.3Q42.09 13.41 45.2 14Q42.09 14.59 41.5 17.7Q40.91 14.59 37.8 14Q40.91 13.41 41.5 10.3Z"/>';
// Ambiances Homey : un dessin et deux couleurs d'après le nom
const MOOD_STYLES = [
  [/^off\b|éteint/i, '#8e8e93', '#48484a', '<path d="M24 6v17M15 13a15 15 0 1 0 18 0"/>'],
  [/netflix|disney|cin[eé]|film|s[eé]rie|tv/i, '#ff6b5e', '#a3201a', '<path d="M8 20h32v18a3 3 0 0 1-3 3H11a3 3 0 0 1-3-3zM8 20l-2-8 31-6 2 8zM15 10l5 7M26 8l5 7"/>'],
  [/lecture|lire/i, '#ffb340', '#b76a00', '<path d="M24 13c-4-4-10-5-17-4v28c7-1 13 0 17 4 4-4 10-5 17-4V9c-7-1-13 0-17 4zM24 13v28"/>'],
  [/concentr|travail/i, '#40c8e0', '#0a6f92', '<circle cx="24" cy="24" r="17"/><circle cx="24" cy="24" r="8"/><circle cx="24" cy="24" r="1.5"/>'],
  [/galax|aurore|[eé]toile|magn/i, '#a678f5', '#4b2a99', '<path d="M20 9l4 11 11 4-11 4-4 11-4-11-11-4 11-4zM36 7l2 5 5 2-5 2-2 5-2-5-5-2 5-2z"/>'],
  [/nuit|dodo|sommeil/i, '#6e7bf2', '#27307f', '<path d="M38 30A16 16 0 0 1 18 10a16 16 0 1 0 20 20z"/>'],
  [/d[eé]tente|soir|soul|lounge|cosy/i, '#ff8a65', '#b3451f', '<path d="M11 22v-6a5 5 0 0 1 5-5h16a5 5 0 0 1 5 5v6M6 24a4 4 0 0 1 8 0v5h20v-5a4 4 0 0 1 8 0v12H6zM11 36v4M37 36v4"/>'],
  [/azur|oc[eé]an|exotique|jardin|nature/i, '#3ecf9a', '#0f7a5a', '<path d="M9 39C8 20 20 9 40 9c0 20-11 31-31 30zM9 39l20-20"/>'],
];
const moodStyle = (name) => MOOD_STYLES.find((x) => x[0].test(name.trim())) || [null, '#ff5c85', '#a81652', '<path d="M24 6a13 13 0 0 1 8 23c-2 2-3 4-3 6H19c0-2-1-4-3-6A13 13 0 0 1 24 6zM19 40h10"/>'];
// le nom sans celui de la pièce (« Off Séjour » → « Off »)
const moodName = (name) => {
  const room = (data.zones.find((z) => z.id === data.zone) || {}).name || '';
  let short = name.trim();
  for (const word of [room, 'SDB', 'Séjour', 'Parents', 'Jardin']) if (word) short = short.replace(new RegExp(`\\s+${word.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'), '');
  return short.trim() || name.trim();
};
let moodDone = null; // { id, texte } : retour visuel après avoir touché une ambiance
async function playMood(id) {
  const mine = moodDone = { id, text: '' }; render();
  // l'ambiance remplace les réglages faits à la main : on ne les retient plus par-dessus ce que dit la Homey
  for (const [key, p] of pending) if (data.lights.some((l) => l.id === p.id)) pending.delete(key);
  try { await post('/api/mood', { id }); } catch { mine.text = 'Homey a refusé'; }
  render();
  setTimeout(() => { if (moodDone === mine) { moodDone = null; render(); } }, 2500);
  setTimeout(load, 600);
}
function moodsPage() {
  // « Off » passe devant : il reste au centre de la première page
  const off = (m) => (/^off\b/i.test(m.name.trim()) ? 0 : 1);
  const start = (-lightsIndex - 1) * MOODS_PER_PAGE;
  const [middle, ...around] = [...moodList()].sort((a, b) => off(a) - off(b)).slice(start, start + MOODS_PER_PAGE);
  const bubble = (m, x, y) => {
    const [, c1, c2, path] = moodStyle(m.name);
    const icon = el('i', {});
    icon.innerHTML = /^off\b/i.test(m.name.trim()) ? `<svg viewBox="0 0 48 48">${path}</svg>` : `<svg class="pleine" viewBox="22 8 38 40">${MOOD_STARS}</svg>`;
    const b = el('button', { class: `mood${m === middle ? ' center' : ''}${moodDone && moodDone.id === m.id ? ' played' : ''}`, 'aria-label': m.name, onclick: () => playMood(m.id) },
      icon, el('span', {}, moodDone && moodDone.id === m.id && moodDone.text ? moodDone.text : moodName(m.name)));
    b.style.setProperty('--c1', c1); b.style.setProperty('--c2', c2);
    const tones = m.colors || []; // dégradé avec les couleurs réelles de l'ambiance
    if (tones.length) b.style.setProperty('--mix', `linear-gradient(150deg, ${tones.length > 1 ? tones.join(', ') : `${tones[0]}, color-mix(in srgb, ${tones[0]} 55%, #000)`})`);
    b.style.setProperty('--x', `${x}%`); b.style.setProperty('--y', `${y}%`);
    return b;
  };
  return el('div', { class: 'field moods' },
    bubble(middle, 50, 50),
    ...around.map((m, i) => {
      const a = (i / around.length) * 2 * Math.PI;
      return bubble(m, 50 + 34 * Math.sin(a), 49 - 34 * Math.cos(a));
    }));
}
async function setMany(changes) {
  for (const [id, cap, value] of changes) hold(id, cap, value);
  // toutes les lampes en même temps ; pour une même lampe, les ordres restent dans l'ordre
  const byDevice = new Map();
  for (const c of changes) byDevice.set(c[0], [...(byDevice.get(c[0]) || []), c]);
  const results = await Promise.allSettled([...byDevice.values()].map(async (list) => {
    for (const [id, cap, value] of list) await post('/api/set', { id, cap, value });
  }));
  const failed = results.find((r) => r.status === 'rejected');
  if (failed) alert(failed.reason.message);
  setTimeout(load, 400);
}
// Couleur ou blanc d'une lampe ; certaines n'ont pas de « mode » : ce refus-là n'arrête pas le reste
async function sendLight(id, changes, warn, wanted = () => true) {
  for (const [cap, value] of changes) {
    if (!wanted()) return;
    try { await post('/api/set', { id, cap, value }); } catch (e) { if (warn && cap !== 'light_mode') alert(e.message); }
  }
}
// Groupes de lumières, gardés par l'écran
let groups = [], openGroup = null, popFrom = null, picked = null; // picked : la lampe touchée dans le cercle d'un groupe ; popFrom : d'où le cercle doit grandir, une seule fois
try { groups = JSON.parse(localStorage.getItem('panneau-groupes')) || []; } catch {}
const saveGroups = () => { try { localStorage.setItem('panneau-groupes', JSON.stringify(groups)); } catch {} };
const whiteY = new Map(); // hauteur choisie pour chaque lampe sur la page des blancs
// Bouton allumé : disque blanc dont le symbole est découpé, on voit le fond à travers
function powerButton(on, action) {
  const b = el('button', { class: `big-power${on ? ' on' : ''}`, 'aria-label': on ? 'Tout éteindre' : 'Tout allumer', onclick: action });
  const glyph = (color) => `<path fill="none" stroke="${color}" stroke-width="7" stroke-linecap="round" d="M50 27v23M36.5 35.5a20 20 0 1 0 27 0"/>`;
  b.innerHTML = on
    ? `<svg viewBox="0 0 100 100"><mask id="cut"><rect width="100" height="100" fill="#fff"/>${glyph('#000')}</mask><circle cx="50" cy="50" r="50" fill="#fff" mask="url(#cut)"/></svg>`
    : `<svg viewBox="0 0 100 100">${glyph('#fff')}</svg>`;
  return b;
}
// la couleur d'une lampe pour le fond : en mode blanc, son ancienne teinte ne compte plus
function toneOf(l) {
  const blanc = l.mode === 'temperature' || !l.color;
  if (!blanc && l.sat > 0.25) return `hsl(${Math.round(l.hue * 360 / 20) * 20} 75% 50%)`;
  if (l.temperature != null && (blanc || l.sat <= 0.25)) return l.temperature > 0.6 ? '#e89a2c' : l.temperature > 0.35 ? '#bcae94' : '#86a9d6';
  return '#e89a2c';
}
// Première page : allumer la pièce et régler l'intensité avec la molette
function powerPage() {
  const lit = data.lights.filter((l) => l.on);
  const dimmable = data.lights.filter((l) => l.dim != null);
  const targets = () => (dimmable.some((l) => l.on) ? dimmable.filter((l) => l.on) : dimmable);
  let level = lit.length && dimmable.length ? targets().reduce((sum, l) => sum + l.dim, 0) / targets().length : 0;
  const zoneName = (data.zones.find((z) => z.id === data.zone) || {}).name || '';
  const field = el('div', { class: 'field power-page' });
  // le fond reprend les couleurs des lampes allumées
  const tones = [...new Set(lit.map((l) => toneOf(l)))].slice(0, 3);
  if (tones.length) field.style.background = `linear-gradient(210deg, ${tones.length > 1 ? tones.join(', ') : `${tones[0]}, color-mix(in srgb, ${tones[0]} 55%, #000)`})`;
  const percent = el('div', { class: 'percent' });
  let arc = null;
  const paint = () => {
    arc?.show(level);
    // moins d'intensité = fond plus sombre (suit le doigt en direct)
    field.style.setProperty('--shade', level > 0 ? ((1 - level) * 0.72).toFixed(3) : 0);
    percent.textContent = level > 0 ? `${Math.round(level * 100)} %` : 'Éteint';
  };
  const toggle = () => {
    const on = !lit.length;
    data.lights.forEach((l) => { l.on = on; });
    render();
    setMany(data.lights.map((l) => [l.id, 'onoff', on]));
  };
  if (dimmable.length) arc = ring(field, level, {
    big: (f) => [Math.max(1, Math.round(f * 100)), '%', 'Luminosité'],
    live: (f) => { const was = level; level = Math.max(0.01, f); notch(was * 10, level * 10, level); paint(); },
    done: () => {
      const changes = [];
      for (const l of targets()) { if (!l.on) changes.push([l.id, 'onoff', true]); l.dim = level; l.on = true; changes.push([l.id, 'dim', level]); }
      render(); setMany(changes);
    },
  });
  const others = data.lights.filter((l) => !l.color && !l.white);
  field.append(...(arc ? arc.nodes : []),
    el('strong', { class: 'room' }, zoneName),
    powerButton(lit.length > 0, toggle),
    percent,
    // trop de lampes (toute la maison…) : pas de pastilles, seulement le bouton général
    others.length > 0 && others.length <= 4 && data.lights.length <= 8 && el('div', { class: 'singles' }, ...others.map((l) => {
      const b = lamp(l);
      b.onclick = () => { l.on = !l.on; render(); set(l.id, 'onoff', l.on); };
      return b;
    })));
  paint();
  return field;
}

// Les lampes de la pièce sur une roue plein écran : glisser pour la couleur, toucher pour allumer
// Intensité sur les pages de couleur : un arc sur le bord droit, loin de la barre d'accueil
function dimArc(l) {
  const at = (deg) => [50 + 45 * Math.sin(deg * Math.PI / 180), 50 - 45 * Math.cos(deg * Math.PI / 180)];
  const arc = (from, to) => `M${at(from).join(' ')} A45 45 0 0 ${to > from ? 1 : 0} ${at(to).join(' ')}`;
  const LOW = 125, HIGH = 55; // bas = faible, haut = fort
  const root = svg('svg', { viewBox: '0 0 100 100', class: 'dim-arc' });
  const track = svg('path', { class: 'rail', d: arc(LOW, HIGH) }), fill = svg('path', { class: 'level' });
  const knob = svg('circle', { r: 2.6 }), grip = svg('path', { class: 'grip', d: arc(LOW + 6, HIGH - 6) });
  let level = l.dim ?? 0;
  const paint = () => {
    const deg = LOW - Math.max(0.001, level) * (LOW - HIGH), [x, y] = at(deg);
    fill.setAttribute('d', arc(LOW, deg)); knob.setAttribute('cx', x); knob.setAttribute('cy', y);
  };
  const read = (e) => {
    const r = root.getBoundingClientRect();
    const deg = Math.atan2(e.clientX - r.left - r.width / 2, -(e.clientY - r.top - r.height / 2)) * 180 / Math.PI;
    const was = level;
    level = Math.min(1, Math.max(0.01, (LOW - (deg < 0 ? (deg < -90 ? 180 : 0) : deg)) / (LOW - HIGH))); notch(was * 10, level * 10, level); paint();
  };
  grip.onpointerdown = (down) => {
    busy = true; grip.setPointerCapture(down.pointerId); read(down);
    grip.onpointermove = read;
    grip.onpointerup = () => {
      grip.onpointermove = grip.onpointerup = null; busy = false;
      l.dim = level; l.on = true; render(); setMany([[l.id, 'onoff', true], [l.id, 'dim', level]]);
    };
    grip.onpointercancel = () => { grip.onpointermove = null; busy = false; render(); };
  };
  root.append(track, fill, knob, grip);
  paint();
  return root;
}

// Toute la maison : une ligne par pièce (allumer/éteindre et niveau) ; toucher le nom ouvre la pièce
let fromHouse = null; // zone « maison » à retrouver en revenant d'une pièce
const isHouse = () => { const z = data.zones.find((x) => x.id === data.zone); return !!z && !z.parent; };
function openRoom(id) {
  fromHouse = data.zone; zone = id; lightsIndex = 0; selected = null; openGroup = null;
  data.zone = id; data.lights = data.lights.filter((l) => l.zone === id);
  render(); load();
}
function roomsPage() {
  const rooms = new Map();
  for (const l of data.lights) {
    const id = l.zone || data.zone;
    if (!rooms.has(id)) rooms.set(id, []);
    rooms.get(id).push(l);
  }
  const nameOf = (id) => ((data.zones.find((z) => z.id === id) || {}).name || 'Pièce').trim();
  const power = (lights, on) => { lights.forEach((l) => { l.on = on; }); render(); setMany(lights.map((l) => [l.id, 'onoff', on])); };
  const anyOn = data.lights.some((l) => l.on);
  const rows = [...rooms].sort((a, b) => nameOf(a[0]).localeCompare(nameOf(b[0]), 'fr')).map(([id, lights]) => {
    const lit = lights.filter((l) => l.on).length;
    const dimmable = lights.filter((l) => l.dim != null);
    const targets = () => (dimmable.some((l) => l.on) ? dimmable.filter((l) => l.on) : dimmable);
    const level = lit && dimmable.length ? targets().reduce((sum, l) => sum + l.dim, 0) / targets().length : 0;
    const percent = el('em', {}, !lit ? 'Éteint' : level ? `${Math.round(level * 100)} %` : 'Allumé');
    const bar = dimmable.length > 0 && slider(level, (value) => {
      const v = Math.max(0.01, value), changes = [];
      for (const l of targets()) { if (!l.on) changes.push([l.id, 'onoff', true]); l.dim = v; l.on = true; changes.push([l.id, 'dim', v]); }
      render(); setMany(changes);
    });
    if (bar) { bar.style.setProperty('--level', `${level * 100}%`); bar.oninput = () => { bar.style.setProperty('--level', `${bar.value}%`); percent.textContent = `${bar.value} %`; }; }
    return el('div', { class: `room-row${lit ? ' on' : ''}` },
      el('button', { class: 'open', onclick: () => { if (id !== data.zone) openRoom(id); } }, el('strong', {}, `${nameOf(id)}${id !== data.zone ? ' ›' : ''}`), percent),
      el('button', { class: 'switch', role: 'switch', 'aria-checked': String(lit > 0), 'aria-label': `Lumières ${nameOf(id)}`, onclick: () => power(lights, !lit) }),
      bar);
  });
  return el('div', { class: 'field rooms' },
    el('button', { class: 'all', onclick: () => power(data.lights, !anyOn) }, anyOn ? 'Tout éteindre' : 'Tout allumer'),
    el('div', { class: 'list' }, ...rows));
}
function lightsPage() {
  if (!data.lights.length) return [empty('Aucune lumière dans cette pièce')];
  if (isHouse()) { lightsIndex = 0; return [roomsPage()]; }
  if (lightsIndex < firstLight()) lightsIndex = firstLight(); // une ambiance a pu être supprimée
  if (lightsIndex < 0) return [moodsPage(), lightDots()];
  if (lightsIndex === 0) return [powerPage(), lightDots()];
  palette = lightsIndex === 1 ? 'color' : 'white';
  const fits = (l) => (palette === 'color' ? l.color : l.white);
  const current = data.lights.find((l) => l.id === selected);
  const field = el('div', { class: `field ${palette}` });
  const shown = data.lights.filter(fits);
  // Une « unité » à l'écran : une lampe seule ou un groupe
  const units = [], seen = new Set();
  for (const l of shown) {
    if (seen.has(l.id)) continue;
    const group = groups.find((g) => g.includes(l.id));
    const lamps = group ? shown.filter((x) => group.includes(x.id)) : [l];
    lamps.forEach((x) => seen.add(x.id));
    units.push(lamps);
  }
  const grouped = current && units.find((u) => u.length > 1 && u.includes(current));
  const overlay = [lightDots(),
    current && el('div', { class: 'name' }, grouped ? (openGroup && grouped.find((l) => l.id === picked)?.name) || `Groupe de ${grouped.length} lumières` : current.name),
    current && !grouped && current.dim != null && dimArc(current)];

  const points = units.map(([l], i) => (palette === 'color'
    ? toScreen(l.hue ?? 0, l.sat ?? 0)
    : toScreen(l.temperature ?? 0.5, whiteY.get(l.id) ?? 0.32 + (i % 5) * 0.09))); // Homey : 0 = froid (à gauche), 1 = chaud
  spread(points);
  units.forEach((lamps, i) => {
    const group = lamps.length > 1;
    const puck = group
      ? el('button', { class: `puck group n${Math.min(lamps.length, 5)}${lamps.some((l) => l.on) ? '' : ' off'}${lamps.some((l) => l.id === selected) ? ' sel' : ''}`, 'aria-label': `Groupe de ${lamps.length} lumières` }, ...(lamps.length <= 4 ? lamps.map(lampIcon) : [el('b', {}, String(lamps.length))]))
      : lamp(lamps[0]);
    place(puck, points[i]);
    teinter(puck, lamps[0].hue, lamps[0].mode === 'temperature' ? 0 : lamps[0].sat);
    drag(puck, field, lamps, {
      tap: () => {
        selected = lamps[0].id;
        if (group) { openGroup = lamps[0].id; popFrom = points[i]; picked = null; return render(); }
        const l = lamps[0]; l.on = !l.on; render(); set(l.id, 'onoff', l.on);
      },
      dropped: (spot) => join(lamps, spot, units[i]),
    });
    field.append(puck);
  });

  // posées tout près d'une autre, les lampes se groupent d'elles-mêmes
  function join(moved, spot, self) {
    const near = units.findIndex((u, j) => u !== self && Math.hypot(points[j].x - spot.x, points[j].y - spot.y) < 0.09);
    if (near < 0) return;
    const ids = [...new Set([...units[near], ...moved].map((l) => l.id))];
    groups = groups.filter((g) => !g.some((id) => ids.includes(id)));
    groups.push(ids); saveGroups(); selected = ids[0];
  }
  const open = units.find((u) => u.length > 1 && u.some((l) => l.id === openGroup));
  if (!open) openGroup = null;
  else field.append(groupCircle(field, open, join));
  return [field, ...overlay];
}

const place = (node, p) => { node.style.left = `${p.x * 100}%`; node.style.top = `${p.y * 100}%`; };
// sur la roue des couleurs, la pastille d'une lampe allumée prend la teinte réglée, en transparence
function teinter(puck, hue, sat) {
  const on = palette === 'color' && hue != null && sat > 0.08;
  puck.classList.toggle('teinte', !!on);
  puck.classList.toggle('vive', on && sat > 0.55);
  if (on) puck.style.setProperty('--teinte', `hsl(${Math.round(hue * 360)} 90% ${Math.round(92 - 40 * Math.min(1, sat))}% / .72)`);
}
const lightValues = (uv) => (palette === 'color' ? [['light_hue', uv[0]], ['light_saturation', uv[1]]] : [['light_temperature', uv[0]]]);
const lightMode = () => (palette === 'color' ? 'color' : 'temperature');

// Règle une ou plusieurs lampes sur le même point de la roue ou des blancs
const lightOrders = new Map(); // dernier ordre de couleur de chaque lampe
async function applyLight(lamps, uv) {
  const orders = lamps.map((l) => {
    const changes = [...(l.on ? [] : [['onoff', true]]), ...(l.mode === lightMode() ? [] : [['light_mode', lightMode()]]), ...lightValues(uv)];
    l.mode = lightMode();
    l.on = true;
    if (palette === 'color') [l.hue, l.sat] = uv;
    else { l.temperature = uv[0]; whiteY.set(l.id, Math.min(0.5 + RADIUS, Math.max(0.5 - RADIUS, uv[1]))); }
    for (const [cap, value] of changes) hold(l.id, cap, value);
    return [l.id, changes];
  });
  render();
  // un nouvel ordre remplace le précédent : ce qui n'est pas encore parti est abandonné
  await Promise.all(orders.map(([id, changes]) => {
    const order = { };
    const before = lightOrders.get(id)?.done;
    lightOrders.set(id, order);
    order.done = Promise.resolve(before).then(() => sendLight(id, changes, true, () => lightOrders.get(id) === order));
    return order.done;
  }));
  setTimeout(load, 400);
}

// Fait glisser une pastille (lampe ou groupe) ; les lampes suivent le doigt
function drag(puck, field, lamps, { tap, dropped, keep, press: pressed }) {
  puck.dataset.drag = '1'; // son joué au relâchement : la pastille est redessinée avant que le « click » arrive
  puck.onpointerdown = (down) => {
    down.stopPropagation();
    busy = true; puck.setPointerCapture(down.pointerId);
    pressed?.();
    let moved = false, uv = null, spot = null; // rien n'est envoyé tant que le doigt n'a pas lâché
    const wasOff = lamps.filter((l) => !l.on).map((l) => l.id);
    puck.onpointermove = (e) => {
      if (Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) > 6) moved = true;
      if (!moved) return;
      puck.classList.add('dragging');
      const r = field.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
      if (keep && keep(e)) { uv = null; puck.style.transform = `translate(${e.clientX - down.clientX}px, ${e.clientY - down.clientY}px) translate(-50%, -50%)`; return; } // encore dans le cercle du groupe
      uv = fromScreen(x, y);
      spot = toScreen(...uv);
      if (palette === 'white') spot.y = Math.min(0.5 + RADIUS, Math.max(0.5 - RADIUS, spot.y));
      if (keep) puck.style.transform = `translate(${e.clientX - down.clientX}px, ${e.clientY - down.clientY}px) translate(-50%, -50%)`;
      else place(puck, spot);
      if (palette === 'color') teinter(puck, ...uv); // la teinte suit le doigt
    };
    puck.onpointercancel = () => { busy = false; render(); };
    puck.onpointerup = () => {
      puck.onpointermove = null; busy = false;
      if (!moved) { sound('tap'); return tap(); }
      if (!uv) return render();
      selected = lamps[0].id;
      dropped(spot, uv);
      // applyLight remet « allumée » celles qu'on vient de déplacer
      lamps.forEach((l) => { l.on = !wasOff.includes(l.id); });
      applyLight(lamps, uv);
    };
  };
}

// Le petit cercle d'un groupe : toucher une lampe l'éteint ou l'allume, la faire sortir la détache
function groupCircle(field, lamps, join) {
  const circle = el('div', { class: 'group-circle' });
  const inside = (e) => {
    const r = circle.getBoundingClientRect();
    return Math.hypot(e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2) < r.width / 2;
  };
  const step = (2 * Math.PI) / lamps.length;
  lamps.forEach((l, i) => {
    const a = step * i - Math.PI / 2;
    const puck = lamp(l);
    puck.classList.toggle('sel', l.id === picked);
    teinter(puck, l.hue, l.mode === 'temperature' ? 0 : l.sat);
    place(puck, lamps.length === 2 ? { x: 0.28 + 0.44 * i, y: 0.5 } : { x: 0.5 + 0.3 * Math.cos(a), y: 0.5 + 0.3 * Math.sin(a) });
    drag(puck, field, [l], {
      // dès que le doigt se pose, son nom s'affiche en haut (sans redessiner : on peut la faire sortir aussitôt)
      press: () => {
        picked = l.id;
        const title = document.querySelector('#page .name');
        if (title) title.textContent = l.name;
        for (const other of circle.children) other.classList.toggle('sel', other === puck);
      },
      keep: inside,
      tap: () => { l.on = !l.on; render(); set(l.id, 'onoff', l.on); },
      dropped: (spot) => {
        groups = groups.map((g) => g.filter((id) => id !== l.id)).filter((g) => g.length > 1);
        saveGroups(); openGroup = null;
        join([l], spot, null);
      },
    });
    circle.append(puck);
  });
  // sur « pointerdown » : au doigt, le « click » du toucher qui vient d'ouvrir arrive après et refermait aussitôt
  const close = (e) => { e.stopPropagation(); if (e.target === e.currentTarget) { openGroup = null; render(); } };
  const pop = el('div', { class: `group-pop${popFrom ? ' opening' : ''}`, onpointerdown: close }, circle);
  if (popFrom) { circle.style.setProperty('--x', `${popFrom.x * 100}%`); circle.style.setProperty('--y', `${popFrom.y * 100}%`); popFrom = null; }
  return pop;
}

// Thermostat plein écran : molette crantée tout autour, on la fait tourner au doigt
let thermo = 0;
const TMIN = 16, TMAX = 30, SWEEP = 270;
const SVG = 'http://www.w3.org/2000/svg';
// Le même arc fin partout (intensité, température, volume) : on fait glisser le doigt sur le bord
// Pendant un réglage sur le tour : fond flou, le curseur seul et la valeur en grand
function focusView(field, [value, unit, label, half = '']) {
  let view = field.querySelector(':scope > .focus');
  if (!view) {
    view = el('div', { class: 'focus', 'aria-hidden': 'true' }, el('p', {}, el('b', {}), el('sup', {}), el('i', {})), el('span', {}));
    field.append(view);
    field.classList.add('tuning');
  }
  view.querySelector('b').textContent = value; view.querySelector('sup').textContent = unit; view.querySelector('span').textContent = label; view.querySelector('i').textContent = half;
}
const focusEnd = (field) => { field.classList.remove('tuning'); field.querySelector(':scope > .focus')?.remove(); };
function ring(field, start, { live, done, big }) {
  const ARC = 'M18.53 81.47A44.5 44.5 0 1 1 81.47 81.47';
  const path = (cls) => svg('path', { d: ARC, pathLength: 100, class: cls });
  const halo = svg('svg', { viewBox: '0 0 100 100', class: 'dial halo' });
  const dial = svg('svg', { viewBox: '0 0 100 100', class: 'dial' });
  const glow = path('arc'), line = path('arc'), knob = svg('circle', { r: 2.6, class: 'knob' });
  halo.append(glow);
  dial.append(path('rail'), line, knob);
  let level = start;
  const show = (value) => {
    level = value;
    for (const a of [glow, line]) { a.style.strokeDasharray = `${value * 100} 200`; a.style.opacity = value > 0 ? 1 : 0; }
    const rad = (-SWEEP / 2 + value * SWEEP) * Math.PI / 180;
    knob.setAttribute('cx', 50 + 44.5 * Math.sin(rad)); knob.setAttribute('cy', 50 - 44.5 * Math.cos(rad));
  };
  field.onpointerdown = (down) => {
    const r = field.getBoundingClientRect();
    const read = (e) => {
      const dx = e.clientX - r.left - r.width / 2, dy = e.clientY - r.top - r.height / 2;
      return { dist: Math.hypot(dx, dy) / Math.min(r.width, r.height), deg: Math.atan2(dx, -dy) * 180 / Math.PI };
    };
    const first = read(down);
    if (down.target.closest('button') || first.dist < 0.37 || first.dist > 0.56 || Math.abs(first.deg) > SWEEP / 2 + 8) return; // seul le bord règle
    busy = true; field.setPointerCapture(down.pointerId);
    const turn = (e) => {
      const f = clamp((read(e).deg + SWEEP / 2) / SWEEP);
      if (e.type === 'pointermove' && Math.abs(f - level) > 0.5) return; // pas de saut d'un bout à l'autre
      level = f; live(f);
      if (big) focusView(field, big(f));
    };
    turn(down);
    field.onpointermove = turn;
    field.onpointerup = () => { field.onpointermove = field.onpointerup = null; busy = false; focusEnd(field); done(level); };
    field.onpointercancel = () => { field.onpointermove = null; busy = false; focusEnd(field); render(); };
  };
  show(start);
  field.preview = big ? () => (field.classList.contains('tuning') ? focusEnd(field) : focusView(field, big(level))) : null;
  return { nodes: [halo, dial], show };
}
function svg(tag, attrs) {
  const n = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
}
// Minuteur : glisser sur le tour de l'écran règle les minutes ; garder le doigt posé (ou zigzaguer) passe aux secondes
const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const timerLeft = () => Math.max(0, Math.round((timerEnd - Date.now()) / 1000));
let timerView = null; // la page affichée : on la met à jour sur place, la redessiner chaque seconde la faisait clignoter
function timerPage() {
  const running = !!timerEnd;
  if (timerView && timerView.running === running && timerView.node.parentNode === $('page')) { timerView.update(); return [timerView.node]; }
  const field = el('div', { class: 'field timer' });
  const value = el('div', { class: 'count', role: 'status' });
  const paint = () => { value.textContent = mmss(timerEnd ? timerLeft() : timerSecs); };
  const arc = ring(field, 0, { live: () => {}, done: () => {} }); // le même arc qu'ailleurs, avec son propre geste
  const show = () => arc.show(timerEnd ? clamp(timerLeft() / 3600) : timerSecs / 3600);
  const title = el('strong', {}, 'Minuteur');
  field.onpointerdown = (down) => {
    const r = field.getBoundingClientRect();
    const read = (e) => {
      const dx = e.clientX - r.left - r.width / 2, dy = e.clientY - r.top - r.height / 2;
      return { dist: Math.hypot(dx, dy) / Math.min(r.width, r.height), deg: Math.atan2(dx, -dy) * 180 / Math.PI };
    };
    const first = read(down);
    if (down.target.closest('button') || first.dist < 0.37 || first.dist > 0.56 || Math.abs(first.deg) > SWEEP / 2 + 8) return; // seul le bord règle
    busy = true; field.setPointerCapture(down.pointerId);
    // angle suivi sans saut, pour continuer à tourner même dans le creux du bas
    let angle = first.deg, raw = first.deg, fine = null, way = 0, peak = first.deg, turns = [];
    const set = (secs) => { const was = timerSecs; timerSecs = secs; if (was !== secs) notch(was, secs, secs / 3600); };
    const zoom = (secs) => { // le curseur s'agrandit : on règle les secondes
      clearTimeout(hold);
      fine = { angle, secs }; set(secs); field.classList.add('fine'); title.textContent = 'Secondes'; sound('open');
      arc.show((secs % 60) / 60); paint();
    };
    let hold = null, still = first.deg;
    const wait = () => { clearTimeout(hold); hold = setTimeout(() => zoom(timerSecs), 600); }; // doigt immobile
    const move = (e) => {
      const deg = read(e).deg;
      angle += ((deg - raw + 540) % 360) - 180; raw = deg;
      if (fine) { // 4,5 degrés par seconde : le curseur montre les secondes de la minute, en grand
        const min = Math.floor(fine.secs / 60) * 60, want = fine.secs + Math.round((angle - fine.angle) / 4.5);
        const secs = Math.min(3600, min + 59, Math.max(1, min, want)); // on reste sur la même minute
        if (secs !== want) fine = { angle, secs }; // en butée, revenir en arrière répond tout de suite
        set(secs);
        arc.show((timerSecs % 60) / 60); paint(); return;
      }
      if (Math.abs(angle - still) > 3) { still = angle; wait(); }
      const at = performance.now();
      if (!way) { if (Math.abs(angle - peak) > 3) { way = Math.sign(angle - peak); peak = angle; } }
      else if ((angle - peak) * way > 0) peak = angle;
      else if (Math.abs(angle - peak) > 3) { way = -way; turns.push({ at, peak }); peak = angle; }
      turns = turns.filter((t) => at - t.at < 1500);
      const ends = turns.map((t) => t.peak);
      if (turns.length >= 3 && Math.max(...ends) - Math.min(...ends) < 40) { // zigzag sur place : on agrandit
        const middle = (Math.max(...ends) + Math.min(...ends)) / 2;
        const minute = Math.min(59, Math.max(0, Math.floor(clamp((middle + SWEEP / 2) / SWEEP) * 60)));
        zoom(minute * 60 + 30); return;
      }
      set(Math.max(1, Math.round(clamp((angle + SWEEP / 2) / SWEEP) * 60)) * 60);
      show(); paint();
    };
    if (Math.abs(timerSecs / 3600 - clamp((first.deg + SWEEP / 2) / SWEEP)) > 0.03) move(down); // toucher le curseur ne change rien
    field.onpointermove = move;
    wait();
    const end = () => {
      clearTimeout(hold);
      field.onpointermove = field.onpointerup = field.onpointercancel = null; busy = false;
      field.classList.remove('fine'); title.textContent = 'Minuteur'; show(); paint(); render();
    };
    field.onpointerup = field.onpointercancel = end;
  };
  show();
  if (timerEnd) field.onpointerdown = null; // en marche : le cercle montre seulement le temps restant
  paint();
  timerView = { node: field, running, update: () => { show(); paint(); } };
  field.append(...arc.nodes, title, value,
    el('button', { class: 'go', onclick: () => { timerEnd = timerEnd ? 0 : Date.now() + timerSecs * 1000; testTimer = false; keepTimer(); render(); } }, timerEnd ? 'Arrêter' : 'Démarrer'));
  return [field];
}
// Code QR du Wi-Fi pour les invités (celui auquel le panneau est connecté)
let wifi = null;
function wifiPage() {
  if (!wifi) {
    wifi = { wait: true };
    fetch('/api/wifi').then((r) => r.json()).catch(() => ({ error: 'Code indisponible' })).then((w) => { wifi = w; if (tab === 'wifi') render(); if (w.error) setTimeout(() => { wifi = null; }, 10000); });
  }
  const field = el('div', { class: 'field wifi' });
  if (wifi.svg) {
    field.append(el('strong', {}, 'Wi-Fi invités'),
      el('img', { src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(wifi.svg)}`, alt: 'Code QR du Wi-Fi', draggable: 'false' }),
      el('span', {}, wifi.ssid));
  } else field.append(el('p', {}, wifi.wait ? 'Un instant…' : wifi.error));
  return [field];
}
let spk = 0;
// Pochette du morceau, floutée derrière le volume ; tant qu'elle n'est pas là, le dégradé rose reste
const covers = new Map(); // repère du morceau -> image floutée prête ('' : en cours de chargement)
let testCover = false; // touche V : une pochette d'essai
const paintCover = (layer, url) => { layer.style.backgroundImage = `linear-gradient(rgba(0,0,0,.3),rgba(0,0,0,.52)),url(${url})`; };
// réduite à 48 points puis agrandie : floue sans rien demander de plus à l'écran
function soften(source) {
  const small = document.createElement('canvas'), side = Math.min(source.width, source.height);
  small.width = small.height = 48;
  const pen = small.getContext('2d');
  pen.filter = 'blur(2px) saturate(1.3)';
  pen.drawImage(source, (source.width - side) / 2, (source.height - side) / 2, side, side, -4, -4, 56, 56);
  return small.toDataURL();
}
function trialCover() {
  const c = document.createElement('canvas'); c.width = c.height = 300;
  const pen = c.getContext('2d'), disc = (x, y, r, color) => { pen.fillStyle = color; pen.beginPath(); pen.arc(x, y, r, 0, 7); pen.fill(); };
  pen.fillStyle = '#121e42'; pen.fillRect(0, 0, 300, 300);
  disc(165, 135, 100, '#ff963c'); disc(60, 250, 105, '#1eaab9'); disc(270, 280, 100, '#782f96');
  return soften(c);
}
function loadCover(s, key) {
  covers.set(key, '');
  const image = new Image();
  image.onload = () => {
    covers.set(key, soften(image));
    for (const layer of document.querySelectorAll('.music .art')) if (layer.dataset.key === key) { paintCover(layer, covers.get(key)); layer.classList.add('show', 'fade'); }
  };
  image.onerror = () => setTimeout(() => covers.delete(key), 10000); // on réessaiera
  image.src = `/api/art?id=${encodeURIComponent(s.id)}&k=${encodeURIComponent(key)}`;
  if (covers.size > 30) covers.delete(covers.keys().next().value);
}
function artLayer(s) {
  const key = s.art ? `${s.id}|${s.art}` : '';
  const layer = el('div', { class: 'art', 'aria-hidden': 'true' });
  layer.dataset.key = key;
  const ready = testCover ? trialCover() : key && covers.get(key);
  if (ready) { paintCover(layer, ready); layer.classList.add('show'); } else if (key && !covers.has(key)) loadCover(s, key);
  return layer;
}
window.addEventListener('keydown', (e) => { // V : page musique avec une pochette d'essai, puis sans
  if (e.key.toLowerCase() !== 'v' || e.metaKey || e.ctrlKey || e.repeat || setup || !data || e.target.closest('input, select')) return;
  testCover = !testCover; tab = 'music';
  $('panel').classList.remove('idle', 'from-home'); awake(); render();
});
function musicPage() {
  if (!data.speakers.length) return [empty('Aucune enceinte dans cette pièce')];
  spk = (spk + data.speakers.length) % data.speakers.length;
  const s = data.speakers[spk];
  const field = el('div', { class: 'field music' });
  field.append(artLayer(s));
  const percent = el('div', { class: 'percent' });
  const label = (v) => { percent.textContent = `Volume ${Math.round(v * 100)} %`; };
  let arc = null;
  if (s.volume != null) {
    let heard = s.volume;
    arc = ring(field, s.volume, {
      big: (f) => [Math.round(f * 100), '%', 'Volume'],
      live: (f) => { notch(heard * 10, f * 10, f); heard = f; arc.show(f); label(f); }, // un bip à chaque cran de 10 %
      done: (f) => { s.volume = f; set(s.id, 'volume_set', f); },
    });
    label(s.volume);
  }
  const many = data.speakers.length > 1;
  const go = (d) => { spk += d; render(); };
  field.append(...(arc ? arc.nodes : []),
    el('div', { class: 'head' },
      many && el('button', { 'aria-label': 'Enceinte précédente', onclick: () => go(-1) }, '‹'),
      el('strong', {}, s.name),
      many && el('button', { 'aria-label': 'Enceinte suivante', onclick: () => go(1) }, '›')),
    el('div', { class: 'title' }, s.track || 'Rien en lecture'),
    el('div', { class: 'artist' }, s.artist || ''),
    el('div', { class: 'keys' },
      el('button', { 'aria-label': 'Précédent', onclick: () => set(s.id, 'speaker_prev', true) }, '⏮'),
      el('button', { class: 'play', 'aria-label': s.playing ? 'Pause' : 'Lecture', onclick: () => { s.playing = !s.playing; render(); set(s.id, 'speaker_playing', s.playing); } }, s.playing ? '⏸' : '▶'),
      el('button', { 'aria-label': 'Suivant', onclick: () => set(s.id, 'speaker_next', true) }, '⏭')),
    percent);
  return [field];
}
// les modes de la clim ; « Arrêt » reste sur le bouton marche/arrêt
const MODES = {
  heat: ['Chaud', 'M12 7.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9zM12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M5 5l1.8 1.8M17.2 17.2 19 19M19 5l-1.8 1.8M6.8 17.2 5 19'],
  cool: ['Froid', 'M12 2v20M3.3 7l17.4 10M20.7 7 3.3 17M9.5 3.5 12 6l2.5-2.5M9.5 20.5 12 18l2.5 2.5'],
  vent: ['Ventil.', 'M3 8h11a3 3 0 1 0-3-3M3 12h16a3 3 0 1 1-3 3M3 16h8a2.5 2.5 0 1 1-2.5 2.5'],
  dry: ['Sec', 'M12 3c-3 4.5-6 7.700-6 11a6 6 0 0 0 12 0c0-3.300-3-6.500-6-11z'],
  auto: ['Auto', 'M6 19 12 5l6 14M8.300 14h7.400'],
};
function modeRow(c) {
  const list = Object.keys(MODES).filter((m) => (c.modes || []).includes(m));
  return list.length > 1 && el('div', { class: 'modes' }, ...list.map((m) => {
    const b = el('button', { class: c.mode === m ? 'on' : '', 'aria-label': `Mode ${MODES[m][0]}`, 'aria-pressed': String(c.mode === m),
      onclick: () => { if (c.mode === m) return; c.mode = m; render(); set(c.id, 'thermostat_mode', m); } });
    b.innerHTML = `<svg viewBox="0 0 24 24"><path d="${MODES[m][1]}"/></svg><small>${MODES[m][0]}</small>`;
    return b;
  }));
}
function thermostatPage() {
  if (!data.climate.length) return [empty('Pas de thermostat dans cette pièce')];
  thermo = (thermo + data.climate.length) % data.climate.length;
  const c = data.climate[thermo];
  let target = c.target ?? 20;
  const field = el('div', { class: 'field thermo' });
  const whole = el('span', {}), tenth = el('sup', {});
  const value = el('div', { class: 'target', role: 'status' }, whole, tenth);
  let arc = null;
  const paint = () => {
    arc?.show(clamp((target - TMIN) / (TMAX - TMIN)));
    whole.textContent = Math.floor(target); tenth.textContent = target % 1 ? `,${Math.round((target % 1) * 10)}` : '';
    // la couleur suit le mode choisi ; en « Auto », la température demandée
    field.dataset.mood = c.on === false ? 'off' : ['heat', 'cool', 'vent', 'dry'].includes(c.mode) ? c.mode
      : c.temp != null && target < c.temp - 0.25 ? 'cool' : 'heat';
  };
  const apply = (t) => { const was = target; c.target = target = Math.min(TMAX, Math.max(TMIN, t)); notch(was, target, (target - TMIN) / (TMAX - TMIN)); paint(); };
  const send = () => set(c.id, 'target_temperature', target);
  arc = ring(field, clamp((target - TMIN) / (TMAX - TMIN)), {
    live: (f) => apply(Math.round((TMIN + f * (TMAX - TMIN)) * 2) / 2),
    done: () => send(),
    big: () => [Math.floor(target), '°', 'Température', target % 1 ? `,${Math.round((target % 1) * 10)}` : ''],
  });
  const many = data.climate.length > 1;
  const go = (d) => { thermo += d; render(); };
  const step = (d) => { apply(target + d); send(); };
  field.append(...arc.nodes,
    el('div', { class: 'head' },
      many && el('button', { 'aria-label': 'Clim précédente', onclick: () => go(-1) }, '‹'),
      el('strong', {}, c.name),
      many && el('button', { 'aria-label': 'Clim suivante', onclick: () => go(1) }, '›')),
    value,
    el('div', { class: 'now-room' }, [c.temp != null && `Pièce ${c.temp}°`, c.humidity != null && `Humidité ${Math.round(c.humidity)} %`].filter(Boolean).join('   |   ')),
    el('div', { class: 'keys' },
      el('button', { 'aria-label': 'Moins', onclick: () => step(-0.5) }, '−'),
      c.on != null && el('button', { class: `power${c.on ? ' on' : ''}`, 'aria-label': c.on ? 'Éteindre' : 'Allumer', onclick: () => { c.on = !c.on; render(); set(c.id, 'onoff', c.on); } }, '⏻'),
      el('button', { 'aria-label': 'Plus', onclick: () => step(0.5) }, '+')));
  const modes = modeRow(c);
  if (modes) field.append(modes);
  paint();
  return [field];
}

// Météo plein écran : ciel selon le temps, grande température, heures à venir
function sky(text, at) {
  const t = String(text).toLowerCase(), h = new Date(at).getHours(), night = h < 7 || h >= 19;
  const kind = /orage|thunder/.test(t) ? 'storm' : /neige|snow/.test(t) ? 'snow' : /pluie|pluv|bruine|averse|rain|drizzle|shower/.test(t) ? 'rain'
    : /brouillard|brume|fog|mist/.test(t) ? 'fog' : /partiel|éclaircie|peu nuageux|partly|few|scattered/.test(t) ? 'partly'
      : /nuage|couvert|cloud|overcast/.test(t) ? 'cloud' : 'clear';
  return { kind, night };
}
function skyIcon(text, at) {
  const { kind, night } = sky(text, at);
  const sun = '<circle cx="24" cy="24" r="9" fill="#ffd54a"/><path stroke="#ffd54a" stroke-width="3.5" stroke-linecap="round" d="M24 6v5M24 37v5M6 24h5M37 24h5M11 11l4 4M33 33l4 4M37 11l-4 4M15 33l-4 4"/>';
  const moon = '<path fill="#ffc94a" d="M30 8a17 17 0 1 0 10 28A14 14 0 0 1 30 8z"/>';
  const cloud = (y) => `<path fill="#fff" transform="translate(0 ${y})" d="M14 36a9 9 0 0 1-1-18 12 12 0 0 1 23 1 8.5 8.5 0 0 1-1 17z"/>`;
  const orb = night ? moon : sun;
  const art = {
    clear: orb, cloud: cloud(2), partly: `<g transform="translate(12 -6) scale(.75)">${orb}</g>${cloud(4)}`,
    rain: `${cloud(-5)}<path stroke="#8fd0ff" stroke-width="3.5" stroke-linecap="round" d="M17 36l-3 7M26 36l-3 7M35 36l-3 7"/>`,
    snow: `${cloud(-5)}<g fill="#fff"><circle cx="16" cy="40" r="2.5"/><circle cx="25" cy="43" r="2.5"/><circle cx="34" cy="40" r="2.5"/></g>`,
    storm: `${cloud(-5)}<path fill="#ffd54a" d="M25 29l-8 11h6l-3 8 11-13h-6l4-6z"/>`,
    fog: `${cloud(-7)}<path stroke="#fff" stroke-width="3" stroke-linecap="round" d="M10 36h28M14 43h22"/>`,
  }[kind];
  const i = el('i', {});
  i.innerHTML = `<svg viewBox="0 0 48 48">${art}</svg>`;
  return i;
}
// deux fenêtres à balayer : maintenant et les heures, puis les jours
let weatherIndex = 0, weatherView = null, testSky = -1;
const CIELS = [['Dégagé', 13], ['Partiellement nuageux', 13], ['Nuageux', 13], ['Pluie', 13], ['Orage', 13], ['Neige', 13], ['Brouillard', 13], ['Dégagé', 23]];
function weatherPage() {
  let w = data.weather, at = Date.now();
  if (testSky >= 0) { // touche J : essayer les fonds
    const [text, hour] = CIELS[testSky];
    at = new Date().setHours(hour, 0, 0, 0);
    w = { temp: 12, hours: [1, 2, 3, 4].map((i) => ({ at: Date.now() + i * 36e5, temp: 12 - i, text })),
      days: [0, 1, 2, 3, 4, 5, 6].map((i) => ({ day: new Date(Date.now() + i * 864e5).toISOString().slice(0, 10), min: 4 + i, max: 11 + i * 2, text })), ...w, text };
  }
  if (!w) return [empty('Météo indisponible')];
  // la même page est gardée tant que rien ne change, sinon l'animation du fond repart sans cesse
  const key = JSON.stringify([w, weatherIndex, testSky, new Date().getHours()]);
  if (weatherView?.key === key && weatherView.node.parentNode === $('page')) return [weatherView.node];
  const { kind, night } = sky(w.text, at);
  const hours = w.hours || [];
  const temps = [w.temp, ...hours.map((h) => h.temp)];
  const next = hours.filter((h) => h.at > Date.now() + 18e5).slice(0, 4);
  const cell = (label, text, when, temp) => el('div', { class: 'hour' }, el('span', {}, label), skyIcon(text, when), el('b', {}, `${Math.round(temp)}°`));
  const now = () => [
    el('div', { class: 'cond' }, w.text || ''),
    el('div', { class: 'now-temp' }, skyIcon(w.text, at), el('span', {}, `${Math.round(w.temp)}°`)),
    hours.length > 0 && el('div', { class: 'range' }, `↑ ${Math.round(Math.max(...temps))}°   ↓ ${Math.round(Math.min(...temps))}°`),
    next.length
      ? el('div', { class: 'hours' }, cell('Maint.', w.text, at, w.temp), ...next.map((h) => cell(`${new Date(h.at).getHours()} h`, h.text, h.at, h.temp)))
      : el('div', { class: 'cond' }, 'Prévisions horaires indisponibles'),
  ];
  const week = () => {
    const today = new Date().toLocaleDateString('fr-CA');
    const list = (w.days || []).filter((d) => d.day > today).slice(0, 6);
    if (!list.length) return [el('div', { class: 'cond' }, 'Prévisions des jours indisponibles')];
    const low = Math.min(...list.map((d) => d.min)), span = Math.max(1, Math.max(...list.map((d) => d.max)) - low);
    const tint = (t) => `hsl(${Math.round(200 - 170 * clamp(t / 25))} 75% 68%)`;
    return [el('div', { class: 'days' }, ...list.map((d) => {
      const bar = el('s', {}, el('u', {}));
      Object.assign(bar.firstChild.style, { left: `${((d.min - low) / span) * 100}%`, width: `${((d.max - d.min) / span) * 100}%`, background: `linear-gradient(90deg, ${tint(d.min)}, ${tint(d.max)})` });
      return el('div', { class: 'day' }, el('span', {}, new Date(`${d.day}T12:00`).toLocaleDateString('fr-FR', { weekday: 'short' }).replace('.', '')),
        skyIcon(d.text, `${d.day}T12:00`), el('em', {}, `${Math.round(d.min)}°`), bar, el('b', {}, `${Math.round(d.max)}°`));
    }))];
  };
  const dots = el('div', { class: 'pages' });
  dots.innerHTML = `<svg viewBox="0 0 100 100"><path class="${weatherIndex === 0 ? 'la' : ''}" d="M39.8 92.8 A44 44 0 0 0 48.8 94"/><path class="${weatherIndex === 1 ? 'la' : ''}" d="M51.2 94 A44 44 0 0 0 60.2 92.8"/></svg>`;
  const field = el('div', { class: `field meteo ${kind}${night ? ' night' : ''}` }, el('div', { class: 'ciel' }), ...(weatherIndex ? week() : now()), dots);
  weatherView = { key, node: field };
  return [field];
}
window.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() !== 'j' || e.metaKey || e.ctrlKey || e.repeat || setup || !data || e.target.closest('input, select')) return;
  testSky = testSky >= CIELS.length - 1 ? -1 : testSky + 1;
  tab = testSky < 0 ? 'home' : 'weather';
  $('panel').classList.remove('idle', 'from-home'); awake(); render();
});

// Caméras : une par écran, en direct (la dernière image en attendant)
let camIndex = 0, camera = null;
function closeCamera() {
  if (!camera) return;
  camera.closed = true; (camera.feeds || []).forEach((f) => { f.closed = true; clearInterval(f.keep); clearInterval(f.refresh); if (f.pc) f.pc.close(); });
  clearInterval(camera.keep); clearInterval(camera.refresh); if (camera.pc) camera.pc.close(); camera = null;
}
function arrows(count, go) {
  return count > 1 && el('div', { class: 'arrows' },
    el('button', { 'aria-label': 'Précédent', onclick: () => go(-1) }, '‹'),
    el('button', { 'aria-label': 'Suivant', onclick: () => go(1) }, '›'));
}
// Version rectangulaire : toutes les caméras de la maison en direct, toucher pour agrandir
function cameraGrid() {
  const list = data.allCameras || data.cameras || [];
  if (!list.length) return [empty('Aucune caméra')];
  const key = `grid:${list.map((c) => c.id).join()}`;
  if (camera && camera.id === key) return [camera.node];
  closeCamera();
  const cols = list.length === 1 ? 1 : list.length <= 4 ? 2 : 3;
  const node = el('div', { class: 'field cam-grid' });
  node.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
  const current = camera = { id: key, node, feeds: [] };
  const opened = Date.now();
  for (const c of list) {
    const picture = el('img', { alt: '', draggable: 'false' });
    const tile = el('div', { class: 'tile', onclick: () => tile.classList.toggle('big') }, picture,
      el('p', {}, 'Connexion…'), el('strong', {}, c.name));
    node.append(tile);
    const feed = { node: tile };
    current.feeds.push(feed);
    if (data.demo) continue;
    const shot = () => {
      const next = new Image();
      next.onload = () => { picture.src = next.src; tile.classList.add('seen'); };
      next.src = `/api/camera-photo?id=${encodeURIComponent(c.id)}&t=${Date.now()}`;
    };
    shot();
    feed.refresh = setInterval(() => { if (Date.now() - opened < 90000) last = Date.now(); shot(); }, 5000);
    startLive(feed, c.id);
  }
  return [node];
}
function cameraPage() {
  if (rect) return cameraGrid();
  const list = data.cameras || [];
  if (!list.length) return [empty('Aucune caméra dans cette pièce')];
  camIndex = (camIndex + list.length) % list.length;
  const c = list[camIndex];
  return cameraView(c, c.id, arrows(list.length, (d) => { camIndex += d; render(); }));
}
// une caméra plein écran, en direct (la dernière image en attendant)
function cameraView(c, key, extra) {
  if (camera && camera.id === key) return [camera.node];
  closeCamera();
  const picture = el('img', { alt: '', draggable: 'false' });
  const note = el('p', {}, 'Connexion à la caméra…');
  const node = el('div', { class: 'field door cam' }, picture, note, el('strong', {}, c.name), extra);
  feed(c, key, node, picture);
  return [node];
}
// la dernière image tout de suite, puis le direct
function feed(c, key, node, picture) {
  const current = camera = { id: key, node };
  const shot = () => {
    const next = new Image();
    next.onload = () => { picture.src = next.src; node.classList.add('seen'); };
    next.src = `/api/camera-photo?id=${encodeURIComponent(c.id)}&t=${Date.now()}`;
  };
  if (!data.demo) { shot(); const opened = Date.now(); current.refresh = setInterval(() => { if (Date.now() - opened < 90000) last = Date.now(); shot(); }, 5000); }
  startLive(current, c.id);
}
// La porte de garage : sa caméra dans un rectangle, et un seul bouton
function garagePage(d) {
  const list = data.allCameras || data.cameras || [];
  const same = (c) => c.name.trim().toLowerCase() === (d.room || '').toLowerCase();
  const c = list.find(same) || list.find((x) => /garage/i.test(x.name));
  let view = null;
  if (c) {
    const key = `garage:${c.id}`;
    if (camera && camera.id === key) view = camera.node;
    else {
      closeCamera();
      const picture = el('img', { alt: '', draggable: 'false' });
      view = el('div', { class: 'peek', role: 'img', 'aria-label': `Caméra ${c.name}` }, picture, el('p', {}, 'Connexion à la caméra…'));
      feed(c, key, view, picture);
    }
  }
  return [el('div', { class: 'field house-page gadget garage' },
    el('span', { class: 'label' }, d.name), view,
    el('button', { class: 'main', onclick: () => useDevice(d) }, armed === d.id ? 'Confirmer ?' : 'Ouvrir / Fermer'))];
}

// Volets : une fenêtre à la fois, on tire dessus pour régler la hauteur
let shutterIndex = 0;
function shutterPage() {
  const list = data.shutters || [];
  if (!list.length) return [empty('Aucun volet dans cette pièce')];
  shutterIndex = (shutterIndex + list.length) % list.length;
  const v = list[shutterIndex];
  let position = v.position;
  const blind = el('div', { class: 'blind' });
  const window_ = el('div', { class: 'window', role: 'slider', 'aria-label': `Hauteur de ${v.name}` }, blind);
  const label = el('div', { class: 'percent' });
  const paint = () => {
    blind.style.height = `calc(${(1 - (position ?? 0.5))} * (100% - 5vmin) + 5vmin)`;
    label.textContent = position == null ? '' : position >= 0.99 ? 'Ouvert' : position <= 0.01 ? 'Fermé' : `Ouvert à ${Math.round(position * 100)} %`;
  };
  if (position != null) window_.onpointerdown = (down) => {
    busy = true; window_.setPointerCapture(down.pointerId);
    const move = (e) => { const r = window_.getBoundingClientRect(); position = clamp((e.clientY - r.top) / r.height); position = 1 - position; paint(); };
    window_.onpointermove = move;
    window_.onpointerup = (e) => {
      move(e); window_.onpointermove = window_.onpointerup = null; busy = false;
      v.position = position; set(v.id, 'windowcoverings_set', position);
    };
    window_.onpointercancel = () => { window_.onpointermove = null; busy = false; render(); };
  };
  const order = (dir) => {
    if (v.move != null) return set(v.id, 'windowcoverings_state', dir);
    if (dir === 'idle') return undefined;
    v.position = dir === 'up' ? 1 : 0; render();
    return set(v.id, 'windowcoverings_set', v.position);
  };
  // écran sans position (home cinéma) : seulement monter, stop, descendre
  if (position == null && v.move != null) {
    const key = (dir, sign, aria) => el('button', { class: dir === 'idle' ? 'halt' : '', 'aria-label': aria, onclick: () => order(dir) }, sign);
    return [el('div', { class: 'field shutter simple' },
      el('strong', {}, v.name),
      el('div', { class: 'trio' }, key('up', '▲', 'Ouvrir'), key('idle', '■', 'Arrêter'), key('down', '▼', 'Fermer')),
      arrows(list.length, (d) => { shutterIndex += d; render(); }))];
  }
  paint();
  return [el('div', { class: 'field shutter' },
    el('strong', {}, v.name), label,
    blindButton(BLIND_OPEN, 'Ouvrir', () => order('up')),
    window_,
    blindButton(BLIND_CLOSED, 'Fermer', () => order('down')),
    v.move != null && el('button', { class: 'stop', 'aria-label': 'Arrêter', onclick: () => order('idle') }, '■'),
    arrows(list.length, (d) => { shutterIndex += d; render(); }))];
}

const BLIND_OPEN = '<path d="M7 5h34a2 2 0 0 1 2 2v4h-3v30a3 3 0 0 1-3 3H11a3 3 0 0 1-3-3V11H5V7a2 2 0 0 1 2-2zm7 11v22h20V16c-2 3-5 3-7 0-2 3-4 3-6 0-2 3-5 3-7 0z"/>';
const BLIND_CLOSED = '<path d="M7 5h34a2 2 0 0 1 2 2v4h-3v30a3 3 0 0 1-3 3H11a3 3 0 0 1-3-3V11H5V7a2 2 0 0 1 2-2zm7 29v4h20v-4c-2 3-5 3-7 0-2 3-4 3-6 0-2 3-5 3-7 0z"/>';
function blindButton(art, label, action) {
  const b = el('button', { class: 'end', 'aria-label': label, onclick: action });
  b.innerHTML = `<svg viewBox="0 0 48 48">${art}</svg>`;
  return b;
}

const clockText = () => new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

// Own thin line icons, drawn on a 48x48 grid
const ICONS = {
  phone: '<path d="M17 5h14a3 3 0 0 1 3 3v32a3 3 0 0 1-3 3H17a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3zM21 38h6"/>',
  garage: '<path d="M6 40V18L24 8l18 10v22M13 40V23h22v17M13 29h22M13 35h22"/>',
  plug: '<path d="M17 6v10M31 6v10M12 16h24v7a12 12 0 0 1-24 0zM24 35v8"/>',
  cameras: '<path d="M8 15h22a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V18a3 3 0 0 1 3-3zM33 21l10-6v18l-10-6"/>',
  shutters: '<path d="M7 7h34M10 7v34h28V7M10 26c2 4 7 4 9.3 0 2.3 4 7 4 9.4 0 2.3 4 7 4 9.3 0"/>',
  lights: '<path d="M24 6a13 13 0 0 1 8 23c-2 2-3 4-3 6H19c0-2-1-4-3-6A13 13 0 0 1 24 6zM19 40h10M22 44h4"/>',
  activity: '<circle cx="27" cy="9" r="4"/><path d="M24 18l-3 12 8 6 2 9M21 30l-6 13M24 18l-9 5-1 7M25 18l5 8 7 2"/>',
  music: '<path d="M18 36V11l22-5v25M18 36a6 5 0 1 1-12 0 6 5 0 0 1 12 0zM40 31a6 5 0 1 1-12 0 6 5 0 0 1 12 0zM18 19l22-5"/>',
  energy: '<path d="M26 4L11 27h12l-2 17 16-24H25z"/>',
  climate: '<path d="M19 9a5 5 0 0 1 10 0v20a9 9 0 1 1-10 0zM24 18v18"/><circle cx="24" cy="36" r="3"/>',
  battery: '<path d="M10 16h26a4 4 0 0 1 4 4v8a4 4 0 0 1-4 4H10a4 4 0 0 1-4-4v-8a4 4 0 0 1 4-4zM45 21v6M12 22v4"/>',
  scenes: '<path d="M24 5l5 14 14 5-14 5-5 14-5-14-14-5 14-5z"/>',
  timer: '<circle cx="24" cy="27" r="16"/><path d="M24 27V18M19 5h10M24 5v6M36 14l3-3"/>',
  solar: '<path d="M11 24h26l5 16H6zM15 32h20M24 24v16M24 5v6M10 9l4 5M38 9l-4 5M17 18a7 7 0 0 1 14 0"/>',
  vacuum: '<circle cx="24" cy="24" r="18"/><circle cx="24" cy="18" r="6"/><path d="M13 36h22"/>',
  security: '<path d="M14 34V24a10 10 0 0 1 20 0v10M9 34h30v7H9zM24 5v5M8 11l4 4M40 11l-4 4M4 24h5M39 24h5M24 23v5"/>',
  wifi: '<path d="M6 19a27 27 0 0 1 36 0M13 27a17 17 0 0 1 22 0M20 34a7 7 0 0 1 8 0M24 40v.5"/>',
  guest: '<path d="M9 16h30a3 3 0 0 1 3 3v19a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3V19a3 3 0 0 1 3-3zM18 16v-5a3 3 0 0 1 3-3h6a3 3 0 0 1 3 3v5M15 16v25M33 16v25"/>',
  weather: '<circle cx="31" cy="15" r="7"/><path d="M13 40a8 8 0 0 1 0-16 11 11 0 0 1 21 2 7 7 0 0 1 0 14z"/>',
};

let homeIndex = 0;
// Icônes des ronds : celle d'un appareil de la maison, telle qu'on la voit dans Homey
const HOMEY_ICON = { lights: 'lights', music: 'speakers', climate: 'climate', cameras: 'cameras', shutters: 'shutters' };
const noIcon = new Set(); // appareils sans dessin : on garde le nôtre
// l'adresse change avec les icônes de Homey, pour ne pas garder l'ancien dessin en mémoire
let iconStamp = '';
let quickChanges = 0; // compte les valeurs arrivées par le rafraîchissement rapide
const iconUrl = (id) => `/api/icon?id=${encodeURIComponent(id)}&v=${data?.iconStamp || ''}`;
const HOME_PAGES = rect ? 1 : 3; // la version ronde a aussi les pages « Maison » et « Téléphones »

// ----- Page Maison : solaire, aspirateur, alarme, invité -----
const kilo = (w) => (w == null ? '–' : Math.abs(w) < 1000 ? `${Math.round(w)} W` : `${(w / 1000).toFixed(1).replace('.', ',')} kW`);
const kwh = (v) => (v == null ? '–' : `${Math.round(v * 10) / 10}`.replace('.', ',') + ' kWh');
const VACUUM_STATES = { 0: 'Arrêté', 1: 'En nettoyage', 2: 'En pause', 3: 'Erreur', 64: 'Retour à la base', 65: 'En charge', 66: 'À la base' };
const ALARM_STATES = { armed: 'Activée', partially_armed: 'Mode nuit', disarmed: 'Désactivée' };
const ALARM_ACTIONS = { armed: 'Activer', night: 'Mode nuit', disarmed: 'Désactiver' };
let pinMode = null, pin = '', pinMessage = '';

// Première page du solaire : la production en grand, puis une case par mesure
function housePage(s) {
  loadWall();
  const w = wallData && !wallData.setup && !wallData.error ? wallData : null;
  const car = (data.house || {}).car;
  const tiles = [
    w && ['Batterie', `${w.level} %`],
    w && ['Maison', kilo(w.home)],
    w && [w.grid > 0 ? 'Du réseau' : 'Au réseau', kilo(Math.abs(w.grid || 0))],
    car && Math.abs(car.watts || 0) > 50 && ['Voiture', kilo(car.watts)],
    ['Aujourd’hui', kwh(s.today)],
    !w && ['Total', kwh(s.total)],
  ].filter(Boolean);
  return [el('div', { class: 'field house-page solar' },
    el('span', { class: 'label' }, 'Production solaire'),
    el('strong', { class: 'huge' }, kilo(s.watts)),
    el('span', {}, `Mesure ${ago(s.at).toLowerCase()}`),
    el('div', { class: 'solar-tiles' }, ...tiles.map(([name, value]) => el('div', {}, el('span', {}, name), el('b', {}, value)))),
    solarDots())];
}
// La courbe de production de la journée
let solarIndex = 0, solarDay = null, solarAsked = 0;
async function loadSolarDay() {
  if (Date.now() - solarAsked < 60000) return;
  solarAsked = Date.now();
  try { solarDay = await (await fetch('/api/solar-day')).json(); } catch { solarDay = { error: 'Courbe indisponible' }; }
  if (solarDay.error) solarAsked = Date.now() - 45000; // on réessaie bientôt
  if (tab === 'solar') render();
}
function solarCurve() {
  const points = (solarDay && solarDay.points) || [];
  if (!points.length) return el('span', {}, (solarDay && solarDay.error) || 'Chargement…');
  const start = new Date(points[points.length - 1][0]).setHours(0, 0, 0, 0);
  const max = Math.max(100, ...points.map((p) => p[1]));
  const x = (t) => (((t - start) / 86400000) * 300).toFixed(1), y = (v) => (130 - (Math.max(0, v) / max) * 120).toFixed(1);
  const line = points.map(([t, v]) => `${x(t)},${y(v)}`).join(' L');
  const box = el('div', { class: 'curve' });
  box.innerHTML = `<svg viewBox="-6 -6 312 162" role="img" aria-label="Production de la journée, maximum ${kilo(max)}">`
    + '<defs><linearGradient id="sun" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe08a" stop-opacity=".85"/><stop offset="1" stop-color="#ffe08a" stop-opacity="0"/></linearGradient></defs>'
    + '<path class="axis" d="M0 130H300"/>'
    + `<path fill="url(#sun)" d="M${x(points[0][0])},130 L${line} L${x(points[points.length - 1][0])},130Z"/><path class="trace" d="M${line}"/>`
    + [6, 12, 18].map((h) => `<text x="${h * 12.5}" y="150">${h} h</text>`).join('') + '</svg>';
  return box;
}
const solarDots = () => el('div', { class: 'dots solar-dots' }, ...['Maison', 'Courbe de la journée', 'Batterie'].map((label, i) =>
  el('button', { class: i === solarIndex ? 'on' : '', 'aria-label': label, onclick: () => { solarIndex = i; render(); } })));
// Troisième page : la Powerwall, lue directement sur le réseau de la maison
let wallData = null, wallAsked = 0, wallHost = '', wallPass = '';
async function loadWall(now) {
  if (!now && Date.now() - wallAsked < 20000) return;
  wallAsked = Date.now();
  try { wallData = await (await fetch('/api/powerwall')).json(); } catch { wallData = { error: 'Powerwall indisponible' }; }
  if (tab === 'solar' && !document.activeElement?.closest('.wall-setup')) render();
}
async function saveWall(body) {
  try { await post('/api/powerwall', body); } catch (e) { return alert(e.message); }
  wallPass = ''; wallData = null; document.activeElement?.blur(); render(); loadWall(true);
}
function wallPage() {
  loadWall();
  const w = wallData;
  const page = (...children) => [el('div', { class: 'field house-page solar' }, el('span', { class: 'label' }, 'Powerwall'), ...children, solarDots())];
  if (!w) return page(el('span', {}, 'Connexion…'));
  if (w.setup) {
    const host = el('input', { type: 'text', placeholder: 'Adresse IP', 'aria-label': 'Adresse IP de la Powerwall', autocomplete: 'off', oninput: (e) => { wallHost = e.target.value; } });
    const pass = el('input', { type: 'password', placeholder: '5 derniers caractères', 'aria-label': 'Mot de passe de la Powerwall', autocomplete: 'off', maxlength: '64', oninput: (e) => { wallPass = e.target.value; } });
    host.value = wallHost; pass.value = wallPass;
    return page(el('div', { class: 'wall-setup' }, host, pass, el('button', { class: 'main', onclick: () => saveWall({ host: wallHost, password: wallPass }) }, 'Connecter')),
      w.error && el('span', {}, w.error));
  }
  const change = el('button', { class: 'wall-change', onclick: () => saveWall({ forget: true }) }, 'Changer les réglages');
  if (w.error) return page(el('span', {}, w.error), change);
  const flow = w.battery == null ? '' : w.battery < -50 ? `En charge · ${kilo(-w.battery)}` : w.battery > 50 ? `Alimente la maison · ${kilo(w.battery)}` : 'Au repos';
  return page(el('strong', { class: 'huge' }, `${w.level} %`), el('span', {}, flow),
    w.home != null && el('span', {}, `Maison : ${kilo(w.home)}`),
    w.grid != null && el('span', {}, `${w.grid < 0 ? 'Envoyé au réseau' : 'Pris au réseau'} : ${kilo(Math.abs(w.grid))}`));
}
function solarPage() {
  const s = (data.house || {}).solar;
  if (!s) return [empty('Aucun panneau solaire trouvé')];
  if (solarIndex === 0) return housePage(s);
  if (solarIndex === 1) {
    loadSolarDay();
    const top = Math.max(0, ...((solarDay && solarDay.points) || []).map((p) => p[1]));
    return [el('div', { class: 'field house-page solar' },
      el('span', { class: 'label' }, 'Production du jour'),
      el('strong', { class: 'medium' }, kwh(s.today)),
      solarCurve(),
      top > 0 && el('span', {}, `Maximum : ${kilo(top)}`),
      solarDots())];
  }
  return wallPage();
}
let vacuumBusy = false;
async function vacuumOrder(cmd, mode) {
  if (vacuumBusy && cmd !== 'stop') return; // « Arrêter » passe toujours, même pendant un autre envoi
  vacuumBusy = true; render();
  try { await post('/api/vacuum', { cmd, mode }); } catch (e) { alert(e.message); }
  vacuumBusy = false; render();
  setTimeout(load, 1500);
}
function vacuumPage() {
  const v = (data.house || {}).vacuum;
  if (!v) return [empty('Aucun aspirateur trouvé')];
  const key = (cmd, label, cls) => el('button', { class: cls || '', onclick: () => vacuumOrder(cmd) }, label);
  const n = Number(v.mode) - 1, kind = n >= 0 ? Math.floor(n / 3) : -1, power = n >= 0 ? n % 3 : -1;
  const choice = (names, current, modeFor) => el('div', { class: 'seg' }, ...names.map((t, i) =>
    el('button', { class: i === current ? 'on' : '', 'aria-pressed': String(i === current), onclick: () => vacuumOrder('mode', String(modeFor(i) + 1)) }, t)));
  const main = v.state === '1' ? key('pause', 'Pause', 'main') : v.state === '2' ? key('resume', 'Reprendre', 'main') : key('start', 'Lancer', 'main');
  return [el('div', { class: 'field house-page vacuum' },
    el('span', { class: 'label' }, v.name),
    el('strong', { class: 'medium' }, vacuumBusy ? 'Envoi…' : VACUUM_STATES[v.state] || 'État inconnu'),
    el('span', {}, [v.battery != null && `Batterie ${v.battery} %`, ...(v.alarms || [])].filter(Boolean).join(' · ')),
    el('div', { class: 'row' }, main, key('stop', 'Arrêter')), // toujours là : annule aussi la préparation (lavage de la serpillière)
    el('div', { class: 'row' }, (!v.can || v.can.home) && key('home', 'Station'), (!v.can || v.can.find) && key('find', 'Trouver')),
    n >= 0 && choice(['Aspirer', 'Laver', 'Les deux'], kind, (i) => i * 3 + power),
    n >= 0 && choice(['Silencieux', 'Auto', 'Profond'], power, (i) => kind * 3 + i))];
}
async function sendPin() {
  if (fakeArmed) { fakeArmed = null; pin = ''; pinMode = null; pinMessage = 'Simulation : rien n’est envoyé'; render(); return; }
  const creating = !data.house.pin, code = pin;
  pin = ''; pinMessage = '…'; render();
  try {
    const r = await fetch(creating ? '/api/alarm-code' : '/api/alarm', { method: 'POST', headers: { 'x-panneau': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(creating ? { code } : { mode: pinMode, code }) });
    const answer = await r.json();
    if (!r.ok || answer.error) pinMessage = answer.error || 'Erreur';
    else if (creating) { data.house.pin = true; pinMessage = 'Code créé'; pinMode = null; }
    else { pinMessage = 'Envoyé'; pinMode = null; setTimeout(load, 1500); }
  } catch { pinMessage = 'Panneau injoignable'; }
  render();
}
const toHome = () => el('button', { class: 'to-home', onclick: () => { pinMode = null; pin = pinMessage = ''; tab = 'home'; homeIndex = 0; sound('back'); render(); } }, 'Accueil');
function securityPage() {
  const house = data.house || {}, a = house.alarm;
  if (!a) return [empty('Aucune alarme trouvée')];
  if (!pinMode) {
    return [el('div', { class: `field house-page security ${a.ringing ? 'ringing' : a.state}` },
      el('span', { class: 'label' }, 'Alarme'),
      el('strong', { class: 'medium' }, a.ringing ? 'Alarme en cours' : ALARM_STATES[a.state] || 'État inconnu'),
      ...Object.entries(ALARM_ACTIONS).map(([mode, label]) => el('button', { onclick: () => { pinMode = mode; pin = ''; pinMessage = ''; render(); } }, label)),
      pinMessage && el('span', {}, pinMessage), toHome())];
  }
  const press = (k) => { if (k === '‹') { if (pin) pin = pin.slice(0, -1); else pinMode = null; pinMessage = ''; render(); } else if (k === 'OK') { if (pin.length >= 4) sendPin(); } else if (pin.length < 8) { pin += k; pinMessage = ''; render(); } };
  return [el('div', { class: 'field house-page security keypad' },
    toHome(),
    el('span', { class: 'label' }, fakeArmed ? 'Simulation' : house.pin ? ALARM_ACTIONS[pinMode] : 'Crée ton code (4 à 8 chiffres)'),
    el('strong', { class: 'dots-pin' }, pin ? '●'.repeat(pin.length) : pinMessage || 'Code'),
    el('div', { class: 'keys-pin' }, ...['1', '2', '3', '4', '5', '6', '7', '8', '9', '‹', '0', 'OK'].map((k) => el('button', { onclick: () => press(k) }, k))))];
}
const BUILTIN = { solar: 'Solaire', vacuum: 'Aspirateur', security: 'Alarme', guest: 'Mode invité', wifi: 'Wi-Fi invités' };
let armed = null; // porte de garage touchée une fois : un deuxième appui confirme
let blindId = null;
// une porte, un portail : jamais d'un seul geste
const sensitive = (d) => d.kind === 'garage' || /garage|portail|porte|gate/i.test(d.name);
const deviceState = (d) => (d.kind === 'phone' ? (ringing.has(d.id) ? 'Ça sonne…' : 'Faire sonner') : d.kind === 'cameras' ? 'En direct' : d.closed != null ? (d.closed ? 'Fermée' : 'Ouverte')
  : d.kind === 'shutters' ? (d.position == null ? 'Volet' : d.position > 0 ? 'Ouvert' : 'Fermé')
    : d.kind === 'garage' ? (d.on ? 'Activé' : 'Au repos') : d.on ? 'Activé' : 'Éteint');
// dans un rond il y a peu de place : « Porte de Garage » → « Garage »
const shortName = (name) => { const s = name.replace(/^(porte d[eu] |volet (d[eu] )?)/i, ''); return /^i[A-Z]/.test(s) ? s.replace(/ (air |pro |mini )?de /i, ' ') : s.charAt(0).toUpperCase() + s.slice(1); }; // « iPhone air de Alex » → « iPhone Alex »
function useDevice(d) {
  if (sensitive(d) && armed !== d.id) {
    armed = d.id; render();
    setTimeout(() => { if (armed === d.id) { armed = null; render(); } }, 3500);
    return;
  }
  armed = null;
  if (d.closed != null) { d.closed = !d.closed; render(); set(d.id, 'garagedoor_closed', d.closed); return; }
  d.on = !d.on; render(); set(d.id, 'onoff', d.on);
}
function houseTiles(app) {
  const h = data.house || {}, v = h.vacuum, a = h.alarm, g = h.guest;
  const built = {
    solar: () => app('solar', 'Panneaux solaires', h.solar ? kilo(h.solar.watts) : '–', false, null, 'Solaire', h.solar && h.solar.id),
    vacuum: () => app('vacuum', 'Aspirateur', v ? VACUUM_STATES[v.state] || '–' : '–', !!v && v.state === '1', null, (v && v.name) || 'Aspirateur', v && v.id),
    security: () => app('security', 'Alarme', a ? ALARM_STATES[a.state] || '–' : '–', !!a && a.state !== 'disarmed', null, 'Alarme', a && a.id),
    guest: () => app('guest', 'Mode invité', g && g.on ? 'Oui' : 'Non', !!g && g.on, g && (() => { g.on = !g.on; render(); set(g.id, 'onoff', g.on); }), 'Mode invité'),
  };
  built.wifi = () => app('wifi', 'Wi-Fi invités', 'Code QR', false, () => { wifi = null; tab = 'wifi'; render(); }, 'Wi-Fi');
  const present = { solar: h.solar, vacuum: v, security: a, guest: g };
  const tiles = (h.page || Object.keys(built)).map((key) => {
    // pas d'appareil de ce genre dans la maison : pas de tuile vide
    if (key in present && !present[key]) return null;
    if (built[key]) return built[key]();
    const d = (h.choices || []).find((x) => `dev:${x.id}` === key);
    if (!d) return null;
    return app(d.kind, d.name, deviceState(d), d.kind === 'phone' ? ringing.has(d.id) : !!d.on || d.closed === false, d.kind === 'phone' ? () => ringPhone(d.id) : () => { blindId = d.id; armed = null; tab = 'blind'; render(); }, shortName(d.name), d.id);
  }).filter(Boolean);
  return around(tiles);
}
// répartis régulièrement autour du logo
function around(tiles) {
  tiles.forEach((tile, i) => {
    const angle = (i / tiles.length) * 2 * Math.PI;
    tile.style.left = `${50 + 35.5 * Math.sin(angle)}%`; tile.style.top = `${50 - 35.5 * Math.cos(angle)}%`;
  });
  return tiles;
}
// Page « Téléphones » : un rond par téléphone, un appui le fait sonner
function phoneTiles(app) {
  return around(((data.house || {}).phones || []).slice(0, 8).map((d) =>
    app('phone', d.name, deviceState(d), ringing.has(d.id), () => ringPhone(d.id), shortName(d.name), d.id)));
}
// Page « Personnes » : la photo de chacun ; un appui ouvre sa fiche
let personId = null;
const persons = () => (Array.isArray((data.house || {}).people) ? data.house.people : []);
const whereText = (p) => `${p.present ? 'Là' : 'Absent'}${p.asleep ? ' · dort' : ''}`;
function face(p) {
  const box = el('i', { class: 'face' });
  const initials = () => box.replaceChildren(p.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase());
  // en image de fond : Safari écrasait une balise <img> en ovale dans ces ronds
  if (p.avatar) {
    const probe = new Image();
    probe.onerror = () => { box.style.backgroundImage = ''; initials(); };
    probe.referrerPolicy = 'no-referrer'; probe.src = p.avatar;
    Object.assign(box.style, { backgroundImage: `url("${p.avatar.replace(/["\\\n]/g, encodeURIComponent)}")`, backgroundSize: 'cover', backgroundPosition: 'center' });
  } else initials();
  return box;
}
// un badge seulement quand il y a quelque chose à signaler : dehors (violet), ou en train de dormir (lune)
function badge(kind, path) {
  const b = el('em', { class: `badge ${kind}`, 'aria-hidden': 'true' });
  b.innerHTML = `<svg viewBox="0 0 24 24">${path}</svg>`;
  return b;
}
const badges = (p) => [
  !p.present && badge('out', '<path class="line" d="M13 4H6a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h7M10 12h11M17 8l4 4-4 4"/>'),
  p.asleep && badge('sleep', '<path class="fill" d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/>'),
];
function peopleTiles() {
  return around(persons().slice(0, 9).map((p) => {
    const tile = el('button', { class: `app person${p.present ? '' : ' away'}${p.ringing ? ' calling' : ''}`, 'aria-label': `${p.name} : ${whereText(p)}`, title: p.name,
      onclick: () => { personId = p.id; tab = 'person'; render(); } }, ...badges(p));
    // la photo est le fond du rond lui-même : elle ne peut pas être plus petite que lui
    const photo = face(p);
    if (photo.style.backgroundImage) {
      for (const k of ['backgroundImage', 'backgroundSize', 'backgroundPosition']) tile.style[k] = photo.style[k];
    } else tile.prepend(photo);
    return tile;
  }));
}
const noPeople = () => ((data.house || {}).people || {}).error || (persons().length ? '' : 'Aucune personne dans Homey');
async function setPresence(p, key, value) {
  p[key] = value; render();
  try { await post('/api/presence', { id: p.id, key, value }); } catch (e) { alert(e.message); }
  load();
}
async function callPerson(p) {
  const stop = !!p.ringing;
  p.ringing = !stop; render();
  try { await post('/api/people/ring', { id: p.id, stop }); } catch (e) { p.ringing = stop; alert(e.message); }
  load();
  if (!stop) setTimeout(load, 62000); // la sonnerie s'arrête seule au bout d'une minute
}
// fiche d'une personne : le fond change de couleur avec son état (là, dehors, endormie)
const PERSON_ICONS = {
  home: '<path d="M3 11l9-8 9 8M5.5 9.5V20h13V9.5M10 20v-6h4v6"/>',
  out: '<path d="M13 4H6a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h7M10 12h11M17 8l4 4-4 4"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2.5M12 19.500V22M2 12h2.500M19.500 12H22M5 5l1.800 1.800M17.200 17.200L19 19M19 5l-1.800 1.800M6.800 17.200L5 19"/>',
  moon: '<path d="M20 14.500A8.500 8.500 0 0 1 9.500 4a8.500 8.500 0 1 0 10.500 10.500z"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4"/>',
};
const personIcon = (name) => { const i = el('i', {}); i.innerHTML = `<svg viewBox="0 0 24 24">${PERSON_ICONS[name]}</svg>`; return i; };
function personPage() {
  const p = persons().find((x) => x.id === personId);
  if (!p) return [empty('Personne introuvable')];
  const pair = (key, ...choices) => el('div', { class: 'pair' }, ...choices.map(([value, label, icon]) =>
    el('button', { class: p[key] === value ? 'sel' : '', 'aria-pressed': String(p[key] === value), onclick: () => { if (p[key] !== value) setPresence(p, key, value); } }, personIcon(icon), label)));
  const mood = p.asleep ? 'asleep' : p.present ? 'home' : 'out';
  return [el('div', { class: `field house-page person-page ${mood}${p.ringing ? ' calling' : ''}` },
    face(p), el('strong', { class: 'who' }, p.name),
    pair('present', [true, 'Là', 'home'], [false, 'Absent', 'out']),
    pair('asleep', [false, 'Réveillé', 'sun'], [true, 'Dort', 'moon']),
    el('button', { class: 'call', onclick: () => callPerson(p) }, personIcon('bell'), p.ringing ? 'Arrêter' : 'Faire sonner'))];
}
// Un appui fait sonner le téléphone
const ringing = new Set();
async function ringPhone(id) {
  if (ringing.has(id)) return;
  ringing.add(id); render();
  try { await post('/api/ring', { id }); } catch (e) { ringing.delete(id); render(); return alert(e.message); }
  setTimeout(() => { ringing.delete(id); render(); }, 8000);
}
// Choisir ce qui figure sur la deuxième page
async function savePage(items) {
  data.house.page = items; render();
  try { await post('/api/page', { items }); } catch (e) { alert(e.message); load(); }
}
function pickPage() {
  const h = data.house || {}, chosen = h.page || Object.keys(BUILTIN);
  const row = (key, label, detail) => {
    const on = chosen.includes(key);
    return el('button', { class: `choice${on ? ' on' : ''}`, 'aria-pressed': String(on), onclick: () => {
      if (!on && chosen.length >= 8) { alert('8 ronds au maximum : retire-en un d’abord.'); return; }
      savePage(on ? chosen.filter((x) => x !== key) : [...chosen, key]);
    } }, el('span', {}, label, detail && el('small', {}, detail)), el('b', {}, on ? '✓' : '+'));
  };
  const devices = h.choices || [];
  // ceux déjà posés d'abord, pour les retirer sans les chercher
  const picked = chosen.filter((k) => k.startsWith('dev:')).map((k) => devices.find((d) => `dev:${d.id}` === k)).filter(Boolean);
  const rest = devices.filter((d) => !chosen.includes(`dev:${d.id}`));
  return [el('div', { class: 'field rooms pick' },
    el('button', { class: 'all', onclick: () => { tab = 'home'; render(); } }, `Terminé · ${chosen.length}/8`),
    el('div', { class: 'list' },
      ...Object.entries(BUILTIN).map(([key, label]) => row(key, label)),
      ...picked.map((d) => row(`dev:${d.id}`, d.name, d.room)),
      ...rest.map((d) => row(`dev:${d.id}`, d.name, d.room))))];
}
function blindPage() {
  const d = ((data.house || {}).choices || []).find((x) => x.id === blindId);
  if (!d) return [empty('Appareil introuvable')];
  if (d.kind === 'cameras') return cameraView(d, `one:${d.id}`);
  if (d.kind === 'garage') return garagePage(d);
  if (d.kind !== 'shutters') {
    const action = armed === d.id ? 'Confirmer ?' : sensitive(d) ? (d.closed === true ? 'Ouvrir' : d.closed === false ? 'Fermer' : 'Actionner') : d.on ? 'Éteindre' : 'Allumer';
    return [el('div', { class: `field house-page gadget${d.on || d.closed === false ? ' on' : ''}` },
      el('span', { class: 'label' }, d.name), el('strong', { class: 'medium' }, deviceState(d)), d.room && el('span', {}, d.room),
      el('button', { class: 'main', onclick: () => useDevice(d) }, action))];
  }
  const order = (dir) => {
    if (d.position == null) return set(d.id, 'windowcoverings_state', dir);
    if (dir === 'idle') return undefined;
    d.position = dir === 'up' ? 1 : 0; return set(d.id, 'windowcoverings_set', d.position);
  };
  const key = (dir, sign, aria) => el('button', { class: dir === 'idle' ? 'halt' : '', 'aria-label': aria, onclick: () => order(dir) }, sign);
  return [el('div', { class: 'field shutter simple' }, el('strong', {}, d.name),
    el('div', { class: 'trio' }, key('up', '▲', 'Ouvrir'), d.position == null && key('idle', '■', 'Arrêter'), key('down', '▼', 'Fermer')))];
}
// Choix de la pièce : les ronds deviennent les pièces, avec leur dessin Homey
let zpage = 0;
const ZONES_PER_PAGE = 8;
const noZoneIcon = new Set();
function zoneTree() { // les pièces les plus équipées d'abord
  return [...data.zones].sort((a, b) => (b.count || 0) - (a.count || 0) || a.name.localeCompare(b.name, 'fr'));
}
const zonePages = () => Math.max(1, Math.ceil(data.zones.length / ZONES_PER_PAGE));
async function chooseZone(id) {
  zone = id; data.zone = id; tab = 'home'; render();
  try { await post('/api/zone', { zone }); } catch { /* le choix reste affiché */ }
  load();
}
// Une couleur et un dessin de secours par type de pièce (d'après le nom et l'icône Homey)
const ROOM_STYLES = [
  [/ext|jardin|garden|terrasse|terrace/i, '#34c759', '#0f8a3c', 'M12 21v-6M12 15c-4 0-6-2.500-6-5.500S9 3 12 3s6 3.500 6 6.500-2 5.500-6 5.500z'],
  [/chambre|bed|kinder/i, '#7d7aff', '#4b3fd1', 'M3 19V6M3 15h18v4M21 15v-3a3 3 0 0 0-3-3h-7v6M7 11.500h.010'],
  [/bain|douche|toilet|wc|bath|shower/i, '#40c8e0', '#0a7ea4', 'M4 12h16v2a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM6 12V6a2 2 0 0 1 4 0M7 19l-1 2M17 19l1 2'],
  [/cuisine|kitchen/i, '#ff9f0a', '#d9620a', 'M7 3v7M4.500 3v4a2.500 2.500 0 0 0 5 0V3M7 10v11M17 3c-2 1-3 4-3 8h3v10'],
  [/manger|dining/i, '#ffb340', '#c93400', 'M3 9h18M5 9l-1 12M19 9l1 12M12 9V5M9 5h6'],
  [/s[ée]jour|salon|living|lounge/i, '#ff6482', '#c41e56', 'M5 11V8a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v3M3 12a2 2 0 0 1 4 0v2h10v-2a2 2 0 0 1 4 0v6H3zM6 18v2M18 18v2'],
  [/entr[ée]e|couloir|hall|door/i, '#bf5af2', '#7b2cbf', 'M6 21V3h12v18M4 21h16M14.500 12h.010'],
  [/garage|carport/i, '#8e8e93', '#48484a', 'M3 21V9l9-5 9 5v12M7 21v-8h10v8M7 17h10'],
  [/comble|grenier|attic|roof|étage|escalier/i, '#ac8e68', '#7a5c3a', 'M3 20h5v-4h4v-4h4V8h5'],
  [/cellier|buanderie|placard|pantry|laundry/i, '#66d4cf', '#14807a', 'M4 7l8-4 8 4v10l-8 4-8-4zM4 7l8 4 8-4M12 11v10'],
  [/bureau|office|study/i, '#5e9eff', '#1f5fd6', 'M4 5h16v11H4zM2 20h20'],
  [/interrupteur|switch/i, '#ffd60a', '#c78f00', 'M7 3h10v18H7zM10 7h4v5h-4z'],
  [/./, '#0a84ff', '#5e2bd9', 'M3 11l9-8 9 8M6 9.500V21h12V9.500'],
];
const roomStyle = (z) => ROOM_STYLES.find((r) => r[0].test(`${z.name} ${z.icon || ''}`));
// Masquer des pièces : elles disparaissent du panneau, avec leurs appareils
async function saveHidden(ids) {
  for (const z of data.allZones) z.hidden = ids.includes(z.id);
  data.zones = data.zones.filter((z) => !ids.includes(z.id));
  if (ids.includes(zone) || ids.includes(data.zone)) { zone = (data.allZones.find((z) => !z.parent) || {}).id; data.zone = zone; }
  render();
  try { await post('/api/hidden-zones', { ids }); } catch (e) { alert(e.message); }
  load();
}
function hidePage() {
  const list = (data.allZones || []).filter((z) => z.parent).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  const hidden = list.filter((z) => z.hidden).map((z) => z.id);
  return [el('div', { class: 'field rooms pick' },
    el('button', { class: 'all', onclick: () => { tab = 'zones'; zpage = 0; render(); } }, hidden.length ? `Terminé · ${hidden.length} masquée${hidden.length > 1 ? 's' : ''}` : 'Terminé'),
    el('div', { class: 'list' }, ...list.map((z) => el('button', { class: `choice${z.hidden ? '' : ' on'}`, 'aria-pressed': String(!z.hidden),
      onclick: () => saveHidden(z.hidden ? hidden.filter((id) => id !== z.id) : [...hidden, z.id]) },
      el('span', {}, z.name, el('small', {}, z.hidden ? 'Masquée' : 'Affichée')), el('b', {}, z.hidden ? '+' : '✓')))))];
}
// appui long sur une pièce : les ronds tremblent et portent une croix pour la masquer (comme sur iPhone)
let jiggle = false, press = null;
function endPress() { if (press) clearTimeout(press.timer); press = null; }
for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, endPress);
window.addEventListener('pointermove', (e) => { if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) endPress(); });
$('panel').addEventListener('contextmenu', (e) => { if (e.target.closest('.zones')) e.preventDefault(); });
function holdZone(e) {
  if (jiggle || !data.allZones) return;
  endPress(); busy = true;
  press = { x: e.clientX, y: e.clientY, timer: setTimeout(() => { press = null; busy = false; jiggle = true; sound('open'); render(); }, 550) };
}
function zonesPage() {
  const all = zoneTree(), pagesCount = zonePages();
  zpage = (zpage + pagesCount) % pagesCount;
  const here = data.zones.find((z) => z.id === data.zone);
  const shown = all.slice(zpage * ZONES_PER_PAGE, (zpage + 1) * ZONES_PER_PAGE);
  const hidden = (data.allZones || []).filter((z) => z.hidden).map((z) => z.id);
  return [el('div', { class: `field zones${jiggle ? ' jiggle' : ''}` },
    el('button', { class: 'middle', 'aria-label': jiggle ? 'Terminé' : 'Fermer', onclick: () => { if (jiggle) jiggle = false; else tab = 'home'; render(); } },
      el('span', {}, jiggle ? 'Masquer' : 'Pièce'), el('strong', {}, jiggle ? 'Terminé' : here ? here.name : '')),
    jiggle && hidden.length > 0 && el('button', { class: 'hide-zones', onclick: () => { tab = 'hide'; render(); } }, `Pièces masquées · ${hidden.length}`),
    ...shown.map((z, i) => {
      const a = (i / shown.length) * 2 * Math.PI;
      const icon = el('i', {});
      const style = roomStyle(z);
      const own = () => { icon.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${style[3]}"/></svg>`; };
      if (!data.demo && z.icon && !noZoneIcon.has(z.icon)) {
        const img = el('img', { src: `/api/zone-icon?name=${encodeURIComponent(z.icon || '')}`, alt: '', draggable: 'false' });
        img.onerror = () => { noZoneIcon.add(z.icon); own(); };
        icon.append(img);
      } else own();
      const b = el('button', { class: `room-dot${z.id === data.zone ? ' on' : ''}`, 'aria-label': z.name, onpointerdown: holdZone,
        onclick: (e) => { if (!jiggle) chooseZone(z.id); else if (e.target.closest('.kill')) saveHidden([...hidden, z.id]); } },
        icon, el('span', {}, z.name), jiggle && z.parent && el('em', { class: 'kill', 'aria-label': `Masquer ${z.name}` }, '×'));
      b.style.setProperty('--c1', style[1]); b.style.setProperty('--c2', style[2]);
      b.style.left = `${50 + 34.5 * Math.sin(a)}%`; b.style.top = `${50 - 34.5 * Math.cos(a)}%`;
      return b;
    }),
    pagesCount > 1 && el('div', { class: 'zone-dots' }, ...Array.from({ length: pagesCount }, (_, i) =>
      el('button', { class: i === zpage ? 'on' : '', 'aria-label': `Page ${i + 1}`, onclick: () => { zpage = i; render(); } }))))];
}
function homePage() {
  const on = data.lights.filter((l) => l.on).length;
  const climate = data.climate[0];
  const playing = data.speakers.some((s) => s.playing);
  const sensors = data.sensors || [];
  const app = (key, label, detail, active, action, name, deviceId) => {
    const icon = el('i', {});
    const own = () => { icon.innerHTML = `<svg viewBox="0 0 48 48">${ICONS[key]}</svg>`; };
    const list = data[HOMEY_ICON[key]] || [];
    const source = !data.demo && (deviceId ? [{ id: deviceId }] : list).find((d) => !noIcon.has(d.id));
    if (source) {
      const img = el('img', { class: 'homey', src: iconUrl(source.id), alt: '', draggable: 'false' });
      img.onerror = () => { noIcon.add(source.id); own(); };
      icon.append(img);
    } else own();
    return el('button', { class: `app ${key}${active ? ' active' : ''}`, 'aria-label': `${label} : ${detail}`, title: label, onclick: action || (() => { tab = key; pinMode = null; pin = pinMessage = ''; lightsIndex = camIndex = shutterIndex = spk = solarIndex = weatherIndex = 0; testSky = -1; render(); }) },
      icon, name && el('b', {}, name), el('span', {}, detail));
  };
  const screens = [
    () => [
      app('lights', 'Lumières', on ? `${on} allumée${on > 1 ? 's' : ''}` : 'Éteintes', on > 0),
      app('music', 'Haut-parleurs', playing ? 'En lecture' : 'En pause', playing),
      app('climate', 'Climat', climate && climate.temp != null ? `${climate.temp}°` : '–'),
      app('weather', 'Météo', data.weather ? `${Math.round(data.weather.temp)}°` : '–'),
      app('cameras', 'Caméras', 'Caméras'),
      app('shutters', 'Volets', (data.shutters || []).some((v) => v.position > 0) ? 'Ouverts' : 'Volets', false)],
  ];
  // sur l'écran rond, le minuteur s'ajoute aux ronds de la première page, tous répartis autour du logo
  const firstPage = () => (round && !rect
    ? around([...screens[0](), app('timer', 'Minuteur', timerEnd ? mmss(timerLeft()) : 'Minuteur', !!timerEnd, null, timerEnd ? 'Minuteur' : '')])
    : screens[0]());
  return [
    round && el('div', { class: 'now' }, clockText()),
    el('img', { class: 'logo', src: '/logo.png', alt: window.PERSO.nom, draggable: 'false' }),
    el('div', { class: 'date' }, new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })),
    el('div', { class: `apps ${homeIndex ? 'house' : 'screen0'}` }, ...(homeIndex === 2 ? peopleTiles() : homeIndex ? houseTiles(app) : firstPage())),
    homeIndex === 2 && noPeople() && el('div', { class: 'no-phone' }, noPeople()),
    HOME_PAGES > 1 && el('div', { class: 'dots home-dots' }, ...Array.from({ length: HOME_PAGES }, (_, i) =>
      el('button', { class: i === homeIndex ? 'on' : '', 'aria-label': ['Page principale', 'Page Maison', 'Page Personnes'][i], onclick: () => { homeIndex = i; render(); } })),
      el('button', { 'aria-label': 'Réglages', onclick: () => { tab = 'settings'; settingsScroll = 0; render(); } })),
    homeIndex === 1 && el('button', { class: 'zone-pick more', 'aria-label': 'Choisir les appareils', onclick: () => { tab = 'pick'; render(); } }, '+'),
    !homeIndex && el('button', { class: 'zone-pick', onclick: () => { tab = 'zones'; zpage = 0; render(); } },
      (data.zones.find((z) => z.id === data.zone) || {}).name || 'Pièce', el('i', { class: 'chevron' })),
    data.demo && el('button', { class: 'connect', onclick: () => { setup = true; render(); } }, 'Connecter ma Homey')];
}

// Petits bruitages de navigation, fabriqués sur place (aucun fichier son)
let audio = null, audioSeen = 0, audioClock = 0;
// Un seul moteur de son, gardé éveillé : sinon la sortie audio s'endort et avale les bruitages courts
function engine() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  // après une mise en veille du Mac, le moteur peut se dire en marche alors que son horloge est figée : on le refait
  if (audio && (audio.state === 'closed' || (audio.state === 'running' && Date.now() - audioSeen > 1500 && audio.currentTime === audioClock))) {
    audio.close().catch(() => {}); audio = null;
  }
  if (!audio) {
    audio = new Ctx();
    const hush = audio.createOscillator(), level = audio.createGain(); // signal inaudible qui tient la sortie ouverte
    hush.frequency.value = 30; level.gain.value = 0.0005;
    hush.connect(level); level.connect(audio.destination); hush.start();
  }
  audioSeen = Date.now(); audioClock = audio.currentTime;
  return audio;
}
function sound(kind, pitch) {
  try {
    if (!engine()) return;
    // son endormi par le navigateur ou l'écran : on le réveille d'abord, sinon le bruitage se perd
    if (audio.state !== 'running') {
      const asked = Date.now();
      audio.resume().then(() => { if (audio.state === 'running' && Date.now() - asked < 800) sound(kind, pitch); }).catch(() => {});
      return;
    }
    // [départ Hz, arrivée Hz, durée s, volume]
    const [from, to, length, volume] = { tap: [880, 620, 0.07, 0.09], slide: [320, 760, 0.13, 0.06], back: [760, 320, 0.13, 0.06], tick: [1500, 1300, 0.035, 0.05], open: [520, 1040, 0.16, 0.09],
      step: [pitch, pitch, 0.05, 0.08], sleep: [620, 210, 0.45, 0.06], wake: [260, 780, 0.3, 0.07] }[kind];
    const t = audio.currentTime + 0.03, o = audio.createOscillator(), g = audio.createGain();
    const lasts = Math.max(length, 0.09), loud = volume * 1.8 * (light.volume / 100);
    if (!loud) return; // bruitages coupés dans les réglages
    o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + lasts);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(loud, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + lasts);
    o.connect(g); g.connect(audio.destination); o.start(t); o.stop(t + lasts + 0.02);
  } catch { /* pas de son sur cet écran */ }
}
// molettes : un bip à chaque cran franchi (de plus en plus aigu), avant même de lâcher
function notch(before, after, ratio) {
  if (Math.floor(before + 1e-6) !== Math.floor(after + 1e-6)) sound('step', 500 + 900 * Math.min(1, Math.max(0, ratio)));
}
// le premier doigt posé réveille le son, pour que le bruitage qui suit soit entendu
window.addEventListener('pointerdown', () => { try { if (engine() && audio.state !== 'running') audio.resume().catch(() => {}); } catch { /* pas de son */ } }, true);
// un appui sur n'importe quel bouton ; un rond de l'accueil « ouvre »
$('panel').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b && !swallow && !b.dataset.drag) sound(b.closest('.apps') ? 'open' : 'tap'); }, true);

// retour à l'accueil (glisser depuis le bas, sans viser la barre)
function goHome() { setup = false; $('zone').blur(); tab = 'home'; homeIndex = 0; sound('back'); render(); }
// Navigation tactile : glisser à gauche/droite entre les accueils, à droite ou vers le bas pour revenir
let swipe = null, swallow = false;
// Fenêtre suivante (step = 1) ou précédente (-1) ; reculer depuis la première ramène à l'accueil
function flip(step) {
  if (tab === 'lights') { if (step < 0 && (lightsIndex === firstLight() || isHouse())) { if (fromHouse) { zone = fromHouse; data.zone = fromHouse; fromHouse = null; data.lights = []; load(); } else tab = 'home'; } else if (step > 0 && isHouse()) return false; else if (step > 0 && lightsIndex === 2) return false; else lightsIndex += step; }
  else if (tab === 'cameras') { if (step < 0 && camIndex === 0) tab = 'home'; else if (rect) return false; else camIndex += step; }
  else if (tab === 'music') { if (step < 0 && spk === 0) tab = 'home'; else spk += step; }
  else if (tab === 'solar') { if (step < 0 && solarIndex === 0) tab = 'home'; else if (step > 0 && solarIndex === 2) return false; else solarIndex += step; }
  else if (tab === 'zones') { if (step < 0 && zpage === 0) tab = 'home'; else if (step > 0 && zpage >= zonePages() - 1) return false; else zpage += step; }
  else if (tab === 'shutters') { if (step < 0 && shutterIndex === 0) tab = 'home'; else shutterIndex += step; }
  else if (tab === 'weather') { if (step < 0 && weatherIndex === 0) tab = 'home'; else if (step > 0 && weatherIndex === 1) return false; else weatherIndex += step; }
  else if (tab === 'home') { // après la dernière page de l'accueil : les réglages
    if (step > 0 && homeIndex === HOME_PAGES - 1) { tab = 'settings'; settingsScroll = 0; }
    else { const next = Math.min(HOME_PAGES - 1, Math.max(0, homeIndex + step)); if (next === homeIndex) return false; homeIndex = next; }
  }
  else if (tab === 'settings') {
    if (step > 0) return false;
    tab = 'home'; homeIndex = HOME_PAGES - 1;
  }
  else if (step < 0) tab = 'home';
  else return false;
  sound(step > 0 ? 'slide' : 'back');
  render();
  return true;
}
$('panel').addEventListener('pointerdown', (e) => {
  swallow = false;
  swipe = !e.isPrimary || e.button > 0 || busy || setup || e.target.closest('input, select, .puck') ? null
    : { id: e.pointerId, x: e.clientX, y: e.clientY, top: (e.target.closest('.rooms') || $('page')).scrollTop,
      px: e.clientX, py: e.clientY, heading: null, turn: 0,
      // le tiers du bas de l'écran, hors des listes (là, le même geste les fait défiler)
      low: !e.target.closest('.rooms') && e.clientY - $('panel').getBoundingClientRect().top > $('panel').clientHeight * 0.66,
      at: e.timeStamp, moved: false, held: false };
  // accueil : un petit clic quand le doigt est resté posé assez longtemps pour choisir en tournant
  const mine = swipe;
  if (mine && round && tab === 'home') setTimeout(() => { if (swipe === mine && !mine.moved && document.querySelector(SPIN)) sound('tick'); }, HOLD);
});
// le changement se fait dès que le doigt a assez avancé, sans attendre qu'il se lève ;
// on écoute la fenêtre entière pour ne pas perdre le geste s'il sort de l'écran
// Écrans ronds : glisser en arc de cercle choisit un rond, lever le doigt l'ouvre (accueil, pièces, ambiances)
const SPIN = '#page:not(.ghost) .apps .app, #page:not(.ghost) .zones:not(.jiggle) .room-dot, #page:not(.ghost) .moods .mood';
let spin = null; // { id, aim }
const HOLD = 300; // durée d'appui (ms) avant de pouvoir choisir un rond sur l'accueil
function aimAt(e) {
  const p = $('panel').getBoundingClientRect();
  const x = e.clientX - p.left - p.width / 2, y = e.clientY - p.top - p.height / 2;
  let best = null, near = Infinity;
  if (Math.hypot(x, y) <= p.width * 0.14) { // au centre : l'ambiance du milieu, sinon on annule
    best = document.querySelector('#page:not(.ghost) .moods .mood.center');
  } else {
    for (const tile of document.querySelectorAll(SPIN)) {
      if (tile.classList.contains('center')) continue;
      const r = tile.getBoundingClientRect();
      const a = Math.atan2(r.top + r.height / 2 - p.top - p.height / 2, r.left + r.width / 2 - p.left - p.width / 2);
      const gap = Math.abs(Math.atan2(Math.sin(Math.atan2(y, x) - a), Math.cos(Math.atan2(y, x) - a)));
      if (gap < near) { near = gap; best = tile; }
    }
  }
  if (best !== spin.aim) { spin.aim?.classList.remove('aim'); best?.classList.add('aim'); spin.aim = best; if (best) sound('tick'); }
}
function endSpin(open) {
  const tile = spin.aim;
  tile?.classList.remove('aim');
  spin = null; busy = false; awake();
  if (open && tile) { sound('open'); tile.onclick(); }
}
// de combien le doigt a tourné : un balayage reste droit, un cercle change de direction
function turning(e) {
  const dx = e.clientX - swipe.px, dy = e.clientY - swipe.py;
  if (Math.hypot(dx, dy) < 12) return Math.abs(swipe.turn);
  const heading = Math.atan2(dy, dx);
  if (swipe.heading != null) swipe.turn += Math.atan2(Math.sin(heading - swipe.heading), Math.cos(heading - swipe.heading));
  Object.assign(swipe, { heading, px: e.clientX, py: e.clientY });
  return Math.abs(swipe.turn);
}
function follow(e) {
  if (spin) { if (e.pointerId === spin.id) { awake(); aimAt(e); } return; }
  if (!swipe || e.pointerId !== swipe.id || !data) return;
  if (busy) { swipe = null; return; }
  const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
  if (Math.abs(dx) > 16 || Math.abs(dy) > 16) swallow = true; // un doigt bouge toujours un peu // un glissement n'est pas un appui
  const circular = round && !setup && !alarmBox && !!document.querySelector(SPIN);
  // accueil : glisser tout de suite change de page ; pour choisir un rond, rester posé un instant puis glisser
  const home = tab === 'home';
  if (home && !swipe.moved && Math.hypot(dx, dy) > 16) { swipe.moved = true; swipe.held = e.timeStamp - swipe.at >= HOLD; }
  if (circular && (home ? swipe.held : turning(e) > 0.8)) { spin = { id: swipe.id, aim: null }; swipe = null; busy = true; aimAt(e); return; }
  // ailleurs sur écran rond, on laisse au geste le temps de montrer qu'il tourne avant de changer de page
  const enough = circular && !home && e.type !== 'pointerup' ? $('panel').getBoundingClientRect().width * 0.38 : 35;
  if (Math.abs(dx) > enough && Math.abs(dx) > 1.2 * Math.abs(dy)) { swipe = null; flip(dx < 0 ? 1 : -1); }
  else if (tab !== 'home' && swipe.low && dy < -50 && -dy > 1.2 * Math.abs(dx)) { swipe = null; goHome(); } // parti du bas, vers le haut
  else if (tab !== 'home' && dy > 80 && dy > 1.5 * Math.abs(dx) && swipe.top <= 0) { swipe = null; tab = 'home'; sound('back'); render(); }
}
window.addEventListener('pointermove', follow);
window.addEventListener('pointerup', (e) => { if (spin) { if (e.pointerId === spin.id) endSpin(true); } else follow(e); swipe = null; });
window.addEventListener('pointercancel', () => { if (spin) endSpin(false); swipe = null; });
window.addEventListener('dragstart', (e) => e.preventDefault());
// pavé tactile du Mac : glisser à deux doigts, une seule fenêtre par geste
let wheel = 0, wheelDone = false, wheelEnd = 0;
$('panel').addEventListener('wheel', (e) => {
  if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) || busy || setup || !data) return;
  e.preventDefault(); awake(); $('panel').classList.remove('idle');
  clearTimeout(wheelEnd); wheelEnd = setTimeout(() => { wheel = 0; wheelDone = false; }, 220);
  if (wheelDone) return;
  wheel += e.deltaX;
  if (Math.abs(wheel) > 60) { wheelDone = true; flip(Math.sign(wheel)); }
}, { passive: false });
$('panel').addEventListener('click', (e) => { if (swallow) { swallow = false; e.stopPropagation(); e.preventDefault(); } }, true);

// Comme sur iPhone : la petite barre du bas, glissée vers le haut, ramène à l'accueil
const homebar = el('div', { id: 'homebar', 'aria-hidden': 'true' });
$('panel').append(homebar);
// trait arrondi qui épouse le bord de l'écran
homebar.innerHTML = '<svg viewBox="0 0 100 100"><path d="M39.3 96 A47.3 47.3 0 0 0 60.7 96"/></svg>';
let lift = null;
const settle = () => { lift = null; busy = false; setTimeout(() => $('page').classList.remove('fill'), 220); $('page').style.transition = 'transform .2s, opacity .2s'; $('page').style.transform = ''; $('page').style.opacity = ''; };
homebar.onpointerdown = (e) => {
  e.stopPropagation(); awake(); swipe = null; busy = true; lift = e.clientY;
  homebar.setPointerCapture(e.pointerId); $('page').style.transition = 'none';
  if (getComputedStyle($('page')).position === 'static') $('page').classList.add('fill');
};
homebar.onpointermove = (e) => {
  if (lift === null) return;
  const part = Math.min(1, Math.max(0, lift - e.clientY) / $('panel').clientHeight);
  // la page suit le doigt et rétrécit
  $('page').style.transform = `translateY(${-part * 30}%) scale(${1 - part * 0.5})`;
  $('page').style.opacity = 1 - part;
};
homebar.onpointerup = (e) => {
  e.stopPropagation();
  if (lift === null) return;
  const up = lift - e.clientY > $('panel').clientHeight * 0.12, still = Math.abs(lift - e.clientY) < 8;
  settle();
  if (still) pageBarTap(e.clientX); // un simple appui sur la barre : la page touchée
  if (up) { $('page').classList.remove('fill'); $('zone').blur(); tab = 'home'; homeIndex = 0; sound('back'); render(); }
};
homebar.onpointercancel = settle;

function setupPage() {
  const address = el('input', { placeholder: 'Adresse IP de la Homey (ex. 192.168.1.20)' });
  const token = el('input', { type: 'password', placeholder: 'Clé API Homey' });
  return [address, token,
    el('p', { class: 'muted' }, 'La clé se crée sur my.homey.app, dans Paramètres puis Clés API. Elle reste sur cet ordinateur.'),
    el('button', { class: 'on', onclick: async () => {
      try { await post('/api/setup', { address: address.value, token: token.value }); setup = false; zone = ''; await load(); }
      catch (e) { alert('Connexion impossible : ' + e.message); }
    } }, 'Connecter'),
    el('button', { onclick: () => { setup = false; render(); } }, 'Annuler')];
}

function beep() {
  if (!engine()) return;
  if (audio.state !== 'running') audio.resume().catch(() => {});
  const o = audio.createOscillator();
  o.frequency.value = 880; o.connect(audio.destination); o.start(); o.stop(audio.currentTime + 0.6);
}

// Fin du minuteur : halo qui clignote et petite sonnerie, jusqu'à « Arrêter » ou « Répéter »
let chimeTimer = null;
function chime() {
  if (!engine()) return;
  if (audio.state !== 'running') audio.resume().catch(() => {});
  [880, 1108.7, 1318.5].forEach((note, i) => {
    const o = audio.createOscillator(), g = audio.createGain(), at = audio.currentTime + i * 0.18;
    o.frequency.value = note; g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(0.5, at + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.5);
    o.connect(g); g.connect(audio.destination); o.start(at); o.stop(at + 0.55);
  });
}
function closeTimerDone() {
  clearInterval(chimeTimer); chimeTimer = null;
  document.getElementById('timer-end')?.remove();
  awake();
}
function timerDone() {
  closeTimerDone();
  $('panel').classList.remove('idle', 'from-home');
  const icon = el('i', {});
  icon.innerHTML = `<svg viewBox="0 0 48 48">${ICONS.timer}</svg>`;
  const box = el('div', { id: 'timer-end', role: 'alertdialog', 'aria-label': 'Minuteur terminé' }, el('s', {}), icon, el('b', {}, 'Minuteur terminé'),
    el('div', { class: 'choices' },
      el('button', { class: 'stop', onclick: () => { closeTimerDone(); render(); } }, 'Arrêter'),
      el('button', { onclick: () => { closeTimerDone(); timerEnd = Date.now() + timerSecs * 1000; keepTimer(); render(); } }, 'Répéter')));
  box.onpointerdown = (e) => { e.stopPropagation(); swallow = false; awake(); }; // le geste ne passe pas à la page du dessous
  $('panel').append(box);
  chime(); const ringing = chimeTimer = setInterval(chime, 1600);
  setTimeout(() => clearInterval(ringing), 120000); // sonnerie coupée au bout de 2 minutes, l'écran reste affiché
  render();
}
// Touches d'essai, dans le vrai panneau comme en démo (rien n'est envoyé à la maison) :
// C courrier, M fin du minuteur, N minuteur en veille, W code du Wi-Fi ; la même touche referme
let testMail = false;
window.addEventListener('keydown', (e) => {
  const key = e.key.toLowerCase();
  if (!'cmnw'.includes(key) || key.length !== 1 || e.metaKey || e.ctrlKey || e.repeat || setup || !data || e.target.closest('input, select')) return;
  if (key === 'm') { if (chimeTimer) { closeTimerDone(); render(); } else timerDone(); return; }
  if (key === 'n') { // lance un minuteur de 5 min et montre tout de suite sa veille
    if (timerEnd && !testTimer) tab = 'timer'; // un vrai minuteur tourne : on le montre sans y toucher
    else { timerEnd = timerEnd ? 0 : Date.now() + 300000; testTimer = !!timerEnd; tab = timerEnd ? 'timer' : 'home'; }
     $('panel').classList.remove('idle', 'from-home'); awake(); render(); return;
  }
  if (key === 'w') { $('panel').classList.remove('idle', 'from-home'); awake(); wifi = null; tab = tab === 'wifi' ? 'home' : 'wifi'; render(); return; }
  testMail = !testMail;
  if (testMail) { tab = 'home'; homeIndex = 0; $('panel').classList.add('idle'); } else { $('panel').classList.remove('idle', 'from-home'); awake(); }
  render();
});
// pour essayer sans attendre : ajouter ?test=minuteur à l'adresse
if (new URLSearchParams(location.search).get('test') === 'minuteur') setTimeout(timerDone, 800);

let lastView = '', lastTab = '', lastIndex = 0;
const screenIndex = () => ({ home: homeIndex, lights: lightsIndex, cameras: camIndex, shutters: shutterIndex, music: spk, zones: zpage, solar: solarIndex }[tab] || 0);
// Animations de la version iPad : les fenêtres « s'allument » à l'ouverture, veille futuriste
let bootStart = 0, bootTimer = null, bootTab = '';
function boot() {
  if (!rect) return;
  bootStart = Date.now();
  $('panel').classList.remove('boot'); void $('panel').offsetWidth; $('panel').classList.add('boot');
  clearTimeout(bootTimer); bootTimer = setTimeout(() => $('panel').classList.remove('boot'), 1300);
}
if (rect) {
  // calque à part : il n'est pas redessiné chaque seconde, ses animations ne sautent pas
  const ring = (cls, r, dash) => `<circle class="${cls}" cx="200" cy="200" r="${r}" stroke-dasharray="${dash}"/>`;
  const veille = el('div', { id: 'veille', 'aria-hidden': 'true' });
  veille.innerHTML = '<div class="grid"></div><div class="core">'
    + `<svg viewBox="0 0 400 400">${ring('a', 192, '2 9')}${ring('b', 176, '190 90 40 90')}${ring('c', 160, '300 705')}${ring('d', 146, '1 5')}</svg>`
    + '<i class="pulse"></i><i class="pulse two"></i><div class="mark"><img src="/logo.png" alt=""><b></b></div></div><div class="scan"></div>';
  $('panel').append(veille, el('div', { id: 'flash', 'aria-hidden': 'true' }, el('i'), el('i')));
}
// Passage accueil ⇄ veille : les ronds s'envolent vers les bords, le logo grossit (et l'inverse au réveil)
let fly = null, flyTimer = null;
const logoBox = () => { const l = document.querySelector('#page:not(.ghost) .logo'); return l && l.getBoundingClientRect(); };
function startFly(out, from) {
  clearTimeout(flyTimer);
  if (!from || matchMedia('(prefers-reduced-motion: reduce)').matches) { fly = null; return; }
  fly = { out, from, start: Date.now() };
  $('panel').classList.add('fly');
  flyTimer = setTimeout(() => { fly = null; $('panel').classList.remove('fly'); }, 1500);
}
function playFly() {
  if (!fly || tab !== 'home') return;
  const elapsed = Date.now() - fly.start, panel = $('panel').getBoundingClientRect();
  const cx = panel.left + panel.width / 2, cy = panel.top + panel.height / 2;
  const move = (node, frames, duration, delay = 0) => {
    const a = node.animate(frames, { duration, delay, easing: 'cubic-bezier(.65,0,.25,1)', fill: 'both' });
    a.currentTime = elapsed; // fenêtre redessinée : on reprend au même endroit
  };
  const base = (node) => { const t = getComputedStyle(node).transform; return t === 'none' ? '' : t; };
  const tiles = [...document.querySelectorAll('#page:not(.ghost) .apps .app')].map((node) => {
    const r = node.getBoundingClientRect();
    return { node, dx: r.left + r.width / 2 - cx, dy: r.top + r.height / 2 - cy, own: base(node) };
  });
  tiles.forEach(({ node, dx, dy, own }, i) => {
    const length = Math.hypot(dx, dy) || 1, far = Math.max(panel.width, panel.height) * 0.6;
    const away = { transform: `translate(${(dx / length) * far}px, ${(dy / length) * far}px) ${own} scale(.5)`, opacity: 0 };
    const here = { transform: `translate(0px, 0px) ${own} scale(1)`, opacity: 1 };
    move(node, fly.out ? [here, away] : [away, here], 750, i * 45);
  });
  const logo = document.querySelector('#page:not(.ghost) .logo');
  if (logo) {
    const to = logo.getBoundingClientRect(), own = base(logo), from = fly.from;
    const dx = from.left + from.width / 2 - (to.left + to.width / 2), dy = from.top + from.height / 2 - (to.top + to.height / 2);
    move(logo, [{ transform: `translate(${dx}px, ${dy}px) ${own} scale(${from.width / to.width})` }, { transform: `translate(0px, 0px) ${own} scale(1)` }], 900, 100);
  }
}
// Mise en veille depuis une autre fenêtre : elle s'efface en reculant, le logo arrive en fondu
function fadeToSleep() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {};
  document.querySelectorAll('.ghost').forEach((g) => g.remove());
  const ghost = $('page').cloneNode(true);
  ghost.classList.remove('enter'); ghost.classList.add('ghost', 'fill');
  return () => {
    const timing = { duration: 800, easing: 'cubic-bezier(.4,0,.2,1)' };
    $('page').after(ghost);
    ghost.animate([{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(.9)' }], { ...timing, fill: 'forwards' }).onfinish = () => ghost.remove();
    $('page').animate([{ opacity: 0, transform: 'scale(1.08)' }, { opacity: 1, transform: 'scale(1)' }], timing);
  };
}
// Courrier : en veille, la boîte aux lettres remplace le logo, avec des ondes douces autour
// Veille : après le logo, les défauts de la maison défilent un à un
let pileIndex = -1, pileNext = 0;
function pileCard(d) {
  const icon = el('i', {});
  const own = () => { icon.innerHTML = `<svg viewBox="0 0 56 48">${d.battery ? ICONS.battery : '<path d="M28 7 50 42H6zM28 20v10M28 36v.5"/>'}</svg>`; };
  if (data.demo) own();
  else {
    const img = el('img', { src: iconUrl(d.id), alt: '', draggable: 'false' });
    img.onerror = own;
    icon.append(img);
  }
  return el('div', { class: 'pile' }, icon, el('b', {}, d.name), el('span', {}, d.text));
}
function piles() {
  const low = data?.house?.faults || [], panel = $('panel');
  let box = document.getElementById('piles');
  // le courrier, la sonnette et les alertes passent avant
  if (!low.length || !panel.classList.contains('idle') || panel.classList.contains('has-mail') || alarmBox || alarm) return box?.remove();
  if (!box) { box = el('div', { id: 'piles', 'aria-live': 'off' }); panel.append(box); pileIndex = -1; pileNext = Date.now() + 8000; }
  if (Date.now() < pileNext) return;
  for (const old of box.children) { old.classList.add('out'); setTimeout(() => old.remove(), 700); }
  pileIndex += 1;
  if (pileIndex >= low.length) { pileIndex = -1; pileNext = Date.now() + 8000; box.classList.remove('show'); return; } // retour au logo
  box.classList.add('show');
  box.append(pileCard(low[pileIndex]));
  pileNext = Date.now() + 4500;
}
setInterval(piles, 250);
// En veille, alarme ou mode nuit en service : on le dit en grand, et un toucher ouvre le code
let fakeArmed = null; // touches T et Y : pour voir l'écran sans toucher à la vraie alarme
window.addEventListener('keydown', (e) => {
  const state = { t: 'armed', y: 'partially_armed' }[e.key.toLowerCase()];
  if (!state || e.metaKey || e.ctrlKey || e.repeat || setup || !data || e.target.closest('input, select')) return;
  fakeArmed = fakeArmed === state ? null : state;
  pinMode = null; pin = pinMessage = '';
  if (fakeArmed) last = 0; // la veille tout de suite
  render();
});
const realArmed = () => ['armed', 'partially_armed'].includes(data?.house?.alarm?.state);
function armedScreen() {
  if (realArmed()) fakeArmed = null; // la vraie alarme passe avant la simulation
  const a = fakeArmed ? { state: fakeArmed } : data?.house?.alarm, panel = $('panel');
  let box = document.getElementById('armed');
  const state = a && (a.state === 'armed' || a.state === 'partially_armed') ? a.state : null;
  if (!state || !panel.classList.contains('idle') || alarmBox || alarm) return box?.remove();
  const title = state === 'armed' ? 'Alarme activée' : 'Mode nuit activé';
  if (!box || box.dataset.state !== state) {
    box?.remove();
    const icon = el('i', {});
    icon.innerHTML = `<svg viewBox="0 0 48 48">${state === 'armed' ? '<path d="M24 5 8 11v11c0 10 7 17 16 21 9-4 16-11 16-21V11zM17 24l5 5 10-11"/>' : '<path d="M31 6a18 18 0 1 0 11 28A15 15 0 0 1 31 6z"/>'}</svg>`;
    box = el('div', { id: 'armed', 'data-state': state, role: 'button', 'aria-label': `${title}. Toucher pour désactiver` },
      el('b', { class: 'time' }), icon, el('strong', {}, title), el('span', {}, fakeArmed ? 'Simulation · toucher pour désactiver' : 'Toucher pour désactiver'), el('small', {}));
    panel.append(box);
  }
  const mail = testMail || flowMail || (!data.demo && homeyAuto.mail !== false && data.house?.mail?.full), n = data.house?.faults?.length || 0;
  const notes = [mail && 'Courrier arrivé', n && `${n} appareil${n > 1 ? 's' : ''} à vérifier`].filter(Boolean).join(' · ');
  if (box.querySelector('small').textContent !== notes) box.querySelector('small').textContent = notes;
  box.querySelector('.time').textContent = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}
setInterval(armedScreen, 250);
function mailScreen() {
  const mail = testMail || flowMail ? { id: 'test', full: true } : data.demo || homeyAuto.mail === false ? null : (data.house || {}).mail;
  let box = document.getElementById('mail');
  $('panel').classList.toggle('has-mail', !!(mail && mail.full));
  if (!mail || !mail.full) { if (box) box.remove(); return; }
  if (box) return; // déjà là : on ne relance pas les animations
  // l'icône de l'appli Build My Letterbox, avec le drapeau à part pour qu'il se lève et se baisse
  const icon = el('i', {});
  icon.innerHTML = '<svg viewBox="-14 -16 128 128"><path d="M30 25h40a18 18 0 0 1 18 18v27H12V43a18 18 0 0 1 18-18zM30 25a18 18 0 0 1 18 18v27M50 70v22"/><path class="flag" d="M72 52V12h14v10H72"/></svg>';
  box = el('div', { id: 'mail', role: 'img', 'aria-label': 'Il y a du courrier' }, el('s', {}), el('s', {}), icon);
  $('panel').append(box);
}
function render() {
  if (!data) return;
  mailScreen();
  if (tab !== bootTab) { bootTab = tab; if (!$('panel').classList.contains('idle')) boot(); }
  // si la fenêtre est redessinée pendant l'animation, elle reprend là où elle en était
  $('panel').style.setProperty('--t', `${bootStart - Date.now()}ms`);
  if (fromHouse && tab === 'home') { zone = fromHouse; data.zone = fromHouse; fromHouse = null; setTimeout(load, 0); }
  const scrolled = document.querySelector('#page:not(.ghost) .rooms')?.scrollTop || 0; // la liste ne remonte pas à chaque rafraîchissement
  $('zone').replaceChildren(...data.zones.map((z) => el('option', { value: z.id }, z.name)));
  $('zone').value = data.zone;
  $('back').hidden = tab === 'home' && !setup;
  $('clock').textContent = clockText();
  $('panel').dataset.tab = tab;
  const hour = new Date().getHours();
  $('panel').style.setProperty('--tint', hour < 6 || hour >= 22 ? '#4b5bd6' : hour < 10 ? '#ffb36b' : hour < 18 ? '#63c7ff' : '#ff8a4c');
  // transition seulement quand on change d'écran, pas à chaque rafraîchissement
  const view = `${tab}-${homeIndex}-${lightsIndex}-${setup}`;
  // changement de fenêtre (lumières, caméras, volets) : l'ancienne sort, la nouvelle entre en glissant
  const dir = tab === lastTab && !setup ? Math.sign(screenIndex() - lastIndex) : 0;
  let ghost = null;
  if (dir && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    document.querySelectorAll('.ghost').forEach((g) => g.remove());
    ghost = $('page').cloneNode(true);
    ghost.classList.remove('enter'); ghost.classList.add('ghost', 'fill');
  }
  if (dir) { lastView = view; $('page').classList.remove('enter'); }
  if (view !== lastView) { lastView = view; $('page').classList.remove('enter'); void $('page').offsetWidth; $('page').classList.add('enter'); }
  if (tab !== 'zones' && tab !== 'hide') jiggle = false;
  if ((tab !== 'cameras' && tab !== 'blind') || setup) closeCamera();
  const content = (setup ? setupPage() : pages[tab]()).filter(Boolean);
  // ne pas retirer la vidéo déjà affichée à chaque rafraîchissement
  if (!(camera && content[0] === camera.node && camera.node.parentNode === $('page')) && !(timerView && content[0] === timerView.node && timerView.node.parentNode === $('page'))) $('page').replaceChildren(...content);
  const list = document.querySelector('#page .rooms');
  if (list && tab === lastTab) list.scrollTop = scrolled;
  lastTab = tab; lastIndex = screenIndex();
  if (ghost) slide(ghost, dir);
  playFly();
}

function slide(ghost, dir) {
  const page = $('page'), timing = { duration: 380, easing: 'cubic-bezier(.22,.8,.24,1)' };
  page.after(ghost);
  page.classList.add('fill');
  ghost.animate([{ transform: 'translateX(0)' }, { transform: `translateX(${-100 * dir}%)` }], { ...timing, fill: 'forwards' }).onfinish = () => ghost.remove();
  const inside = page.animate([{ transform: `translateX(${100 * dir}%)` }, { transform: 'translateX(0)' }], timing);
  inside.onfinish = () => { if (!document.querySelector('.ghost')) page.classList.remove('fill'); };
}

async function load() {
  if (busy || swipe || setup || document.activeElement === $('zone') || document.activeElement?.closest('.wall-setup')) return;
  try {
    const seen = quickChanges;
    const r = await fetch('/api/state?zone=' + encodeURIComponent(zone));
    const next = await r.json();
    if (!r.ok) throw new Error(next.error);
    if (busy || swipe) return; // un doigt est posé : on n'efface pas ce qu'il déplace
    // une valeur plus fraîche est arrivée pendant l'attente : on ne revient pas à l'ancienne
    if (seen !== quickChanges && data) for (const kind of ['speakers', 'climate', 'shutters']) next[kind] = next[kind]?.map((d) => data[kind]?.find((x) => x.id === d.id) || d);
    keepChoices(next);
    if ((next.iconStamp || '') !== iconStamp) { iconStamp = next.iconStamp || ''; noIcon.clear(); }
    const same = tab !== 'solar' && data && $('clock').textContent === clockText() && JSON.stringify(next) === JSON.stringify(data);
    lost.state = false; showLost(); if (!same) { data = next; render(); }
  } catch (e) {
    if (data) { lost.state = true; return showLost(); } // on garde les dernières valeurs, avec un bandeau
    $('page').replaceChildren(empty('Homey injoignable : ' + e.message), el('button', { onclick: () => { setup = true; data = data || { zones: [], flows: [] }; render(); } }, 'Régler la connexion'));
  }
}

// Homey injoignable : un bandeau le dit, aussi en veille ; touche H pour essayer
const lost = { state: false, alerts: 0, test: false };
function showLost() {
  const text = lost.test || lost.alerts >= 3 ? 'Hors ligne · sans alertes' : lost.state ? 'Homey injoignable' : '';
  let box = document.getElementById('lost');
  if (!text) return box?.remove();
  if (!box) { box = el('div', { id: 'lost', role: 'status' }); $('panel').append(box); }
  box.textContent = text;
}
window.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() !== 'h' || e.metaKey || e.ctrlKey || e.repeat || setup || e.target.closest('input, select')) return;
  lost.test = !lost.test; showLost();
});

// Mode veille : 5 s à l'accueil, 30 s sur les autres pages, il ne reste que l'heure et le logo
let last = Date.now();
const awake = () => { last = Date.now(); };
$('panel').addEventListener('pointerdown', () => {
  awake();
  if ($('panel').classList.contains('idle') && document.getElementById('armed')) {
    // droit sur le code pour désactiver
    $('panel').classList.remove('idle', 'from-home'); swipe = null; swallow = true; homeIndex = 0;
    document.getElementById('armed').remove();
    tab = 'security'; pinMode = 'disarmed'; pin = pinMessage = ''; sound('wake'); render();
  } else if ($('panel').classList.contains('idle')) {
    const from = logoBox();
    $('panel').classList.remove('idle', 'from-home'); swipe = null; swallow = true; homeIndex = 0;
    startFly(false, from); sound('wake'); render();
  }
});
$('panel').addEventListener('pointermove', (e) => { if (e.buttons) awake(); });
$('panel').addEventListener('keydown', () => { awake(); $('panel').classList.remove('idle'); });
// code abandonné alors que l'alarme est activée : la veille revient vite
// minuteur arrêté : sa page ne reste pas, la veille revient au bout de 10 s
const idleDelay = () => (homeyAuto.delay ? homeyAuto.delay * 1000 : tab === 'home' ? 5000 : tab === 'timer' && !timerEnd ? 10000 : tab === 'security' && pinMode && (fakeArmed || realArmed()) ? 10000 : 30000);
setInterval(() => {
  if (!data || busy || setup || chimeTimer || $('panel').classList.contains('idle') || alarmBox || Date.now() - last < idleDelay()) return;
  // minuteur en marche : sa page sert d'écran de veille (sauf alarme, qui passe avant)
  if (timerEnd && !fakeArmed && !realArmed()) {
    if (tab !== 'timer') { $('zone').blur(); pinMode = null; pin = pinMessage = ''; tab = 'timer'; sound('sleep'); render(); }
    return;
  }
  pinMode = null; pin = pinMessage = ''; // un code à moitié tapé ne reste pas
  $('zone').blur();
  const from = tab === 'home' ? logoBox() : null; // depuis l'accueil seulement : les ronds y sont visibles
  const fade = from ? null : fadeToSleep();
  tab = 'home'; $('panel').classList.toggle('from-home', !!from); $('panel').classList.add('idle');
  startFly(true, from); render();
  if (fade) fade();
  sound('sleep');
}, 1000);

let shownMinute = -1;
$('zone').onchange = async (e) => { zone = e.target.value; e.target.blur(); await post('/api/zone', { zone }); load(); };
setInterval(() => {
  $('clock').textContent = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  if (timerEnd && Date.now() >= timerEnd) { timerEnd = 0; testTimer = false; timerDone(); }
  keepTimer();
  const minute = new Date().getMinutes(), changed = timerEnd || minute !== shownMinute;
  shownMinute = minute;
  if ((tab === 'timer' || (tab === 'home' && changed)) && !setup && !busy && !swipe && document.activeElement !== $('zone') && !document.activeElement?.closest('.wall-setup')) render(); // pas sous un doigt posé : l'appui serait perdu
}, 1000);
setInterval(load, 5000);
load();

// Sonnette : l'écran se réveille et montre la porte
let alarm = null, lastRing = 0;
function closeDoor() {
  if (!alarm) return;
  clearInterval(alarm.refresh); clearInterval(alarm.keep); clearTimeout(alarm.end); alarm.closed = true; alarm.ringtone?.pause(); if (alarm.pc) alarm.pc.close(); alarm.node.remove(); alarm = null; last = Date.now();
}
function showDoor(title, essai) { // essai : fausse image, la caméra n'est pas appelée
  closeDoor();
  closeCamera();
  $('panel').classList.remove('idle'); last = Date.now();
  const picture = el('img', { alt: 'Vue de la porte', draggable: 'false' });
  const note = el('p', {}, 'Recherche de l’image…');
  const node = el('div', { class: 'door', role: 'alertdialog', 'aria-label': title }, picture, note,
    el('strong', {}, title), el('button', { onclick: closeDoor }, 'Fermer'));
  const shot = () => {
    const next = new Image();
    next.onload = () => { picture.src = next.src; node.classList.add('seen'); };
    next.onerror = () => { if (!node.classList.contains('seen')) note.textContent = 'Pas d’image disponible'; };
    next.src = `/api/door-photo?t=${Date.now()}`;
  };
  if (essai) { picture.src = '/porte-test.svg'; node.classList.add('seen'); } else shot();
  alarm = { node, refresh: essai ? null : setInterval(() => { shot(); last = Date.now(); }, 2000), end: setTimeout(closeDoor, 45000) };
  $('panel').append(node);
  if (!essai) startLive(alarm);
  doorbell(alarm);
}
// Le son de la maison (celui du flow « Sonette ring » : de Noël en décembre) ; à défaut, un bip
async function doorbell(current) {
  try {
    const src = await soundFile(new Date().getMonth() === 11 ? 'sonnette-noel' : 'sonnette');
    if (current.closed) return;
    if (!src) throw new Error('pas de son'); // fichier introuvable : droit au bip de secours
    current.ringtone = new Audio(src);
    await current.ringtone.play();
  } catch {
    try { if (!current.closed) beep(); } catch { /* son bloqué tant qu'on n'a pas touché l'écran */ }
  }
}
// Direct vidéo ; si la caméra ne répond pas, la photo reste affichée
async function startLive(current, camId) {
  const why = el('small', {});
  current.node.append(why);
  try {
    const pc = current.pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    const video = el('video', { autoplay: '', playsinline: '' });
    video.muted = true;
    video.onplaying = () => { current.node.classList.add('live'); why.textContent = ''; };
    pc.ontrack = (e) => { if (e.track.kind === 'video') { video.srcObject = e.streams[0] || new MediaStream([e.track]); video.play().catch(() => {}); } };
    current.node.prepend(video);
    pc.addTransceiver('audio', { direction: 'recvonly' });
    pc.addTransceiver('video', { direction: 'recvonly' });
    pc.createDataChannel('data');
    await pc.setLocalDescription(await pc.createOffer());
    await new Promise((done) => {
      if (pc.iceGatheringState === 'complete') return done();
      pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === 'complete') done(); };
      setTimeout(done, 2000);
    });
    const r = await fetch('/api/live', { method: 'POST', headers: { 'x-panneau': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ offer: pc.localDescription.sdp, id: camId }) });
    const answer = await r.json();
    if (current.closed || (!camId && alarm !== current)) return;
    if (!answer.answer) throw new Error(answer.error || 'Pas de réponse de la caméra');
    await pc.setRemoteDescription({ type: 'answer', sdp: answer.answer });
    if (answer.streamId) current.keep = setInterval(() => { post('/api/live-keep', { streamId: answer.streamId }).catch(() => {}); }, 20000);
  } catch (e) {
    if (!current.closed) why.textContent = `Direct indisponible : ${e.message}`;
  }
}
// ce que l'appli Homey demande : affichages automatiques coupés ou non, porte et courrier montrés par un flow
let homeyAuto = {}, flowMail = false;
// relié à l'appli Homey : presque plus aucun réglage sur l'écran, tout se fait depuis le téléphone
let homeyRelie = false, essaiSimple = false;
async function listenBell() {
  try {
    const bell = await (await fetch('/api/bell')).json();
    if (bell.at && bell.at !== lastRing) { lastRing = bell.at; if (homeyAuto.doorbell !== false) showDoor('On sonne à la porte'); }
  } catch { /* la Homey répondra au prochain passage */ }
  setTimeout(listenBell, 1500);
}
listenBell();
// pour essayer sans sonner : ajouter ?test=sonnette à l'adresse
if (new URLSearchParams(location.search).get('test') === 'sonnette') setTimeout(() => showDoor('On sonne à la porte'), 800);

// touche Z : simule un coup de sonnette sur cet écran seulement (rien ne sonne dans la maison)
window.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() !== 'z' || e.metaKey || e.ctrlKey || e.repeat || setup || !data || e.target.closest('input, select')) return;
  if (alarm) closeDoor(); else showDoor('On sonne à la porte', true);
});

// Alertes en plein écran : simulées au clavier, ou vraies (capteurs de la maison) ; toucher l'écran pour masquer
let alarmBox = null, alarmKind = null, alarmNoise = null, alarmReal = null;
const hidden = new Set(); // vraies alertes masquées, jusqu'à ce que le capteur revienne au calme
const ALERTS = {
  intrusion: { title: 'Intrusion', icon: () => ICONS.security, device: (h) => h.alarm },
  water: { title: 'Fuite d’eau', room: 'Cuisine', device: (h) => h.leak,
    icon: () => '<path d="M24 6C18 14 12 21 12 29a12 12 0 0 0 24 0c0-8-6-15-12-23zM18 30a6 6 0 0 0 6 6"/>' },
  fire: { title: 'Incendie', device: (h) => h.smoke,
    icon: () => '<path d="M25 5c2 9 13 13 13 24a14 14 0 0 1-28 0c0-6 3-10 6-13 0 4 2 6 4 6 4 0 2-9 5-17zM24 43a6 6 0 0 1-6-6c0-4 4-6 6-10 2 4 6 6 6 10a6 6 0 0 1-6 6z"/>' },
};
// les vrais sons des flows de la maison, joués à la suite en boucle ; s'ils manquent, les bruitages ci-dessous
const soundFiles = new Map(); // nom -> adresse locale du son
async function soundFile(name) {
  if (!soundFiles.has(name)) {
    const r = await fetch(`/api/sound?name=${name}`);
    if (!r.ok) return null;
    soundFiles.set(name, URL.createObjectURL(await r.blob()));
  }
  return soundFiles.get(name);
}
function alertTracks(kind, room) {
  if (kind !== 'fire') return [kind];
  if (!room || /couloir/i.test(room)) return ['couloir', 'evacuation'];
  return /s[ée]jour|salon/i.test(room) ? ['sejour', 'evacuation'] : ['evacuation'];
}
async function alarmSound(kind, room) {
  const player = new Audio();
  const me = { stop: () => player.pause() };
  alarmNoise = me;
  try {
    const list = (await Promise.all(alertTracks(kind, room).map((n) => soundFile(n).catch(() => null)))).filter(Boolean);
    if (alarmNoise !== me) return; // alerte déjà arrêtée
    if (!list.length) throw new Error('pas de son');
    let i = 0;
    player.onended = () => { if (alarmNoise !== me) return; player.src = list[++i % list.length]; player.play().catch(() => {}); };
    player.src = list[0];
    await player.play();
  } catch { if (alarmNoise === me) alertSound(kind); }
}
// bruitages en boucle : sirène pour l'intrusion, gouttes pour la fuite d'eau, trois bips stridents pour l'incendie
function alertSound(kind) {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return;
  try {
    engine();
    if (audio.state !== 'running') audio.resume();
    const out = audio.createGain(); out.connect(audio.destination);
    const note = (type, at, length, volume, ...hz) => {
      const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + at;
      o.type = type; o.frequency.setValueAtTime(hz[0], t);
      hz.slice(1).forEach((f, i) => o.frequency.exponentialRampToValueAtTime(f, t + (length * (i + 1)) / (hz.length - 1)));
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(volume, t + 0.02);
      g.gain.setValueAtTime(volume, t + length * 0.8); g.gain.exponentialRampToValueAtTime(0.0001, t + length);
      o.connect(g); g.connect(out); o.start(t); o.stop(t + length + 0.02);
    };
    const play = kind === 'intrusion' ? () => note('sawtooth', 0, 1, 0.12, 600, 1250, 600)
      : kind === 'fire' ? () => [0, 0.4, 0.8].forEach((at) => note('square', at, 0.28, 0.1, 3100, 3100))
        : () => [0, 0.22, 0.44].forEach((at, i) => note('sine', at, 0.16, 0.22, 1500 - i * 180, 420));
    play();
    const timer = setInterval(play, { intrusion: 1000, fire: 1800, water: 1300 }[kind]);
    alarmNoise = { stop: () => { clearInterval(timer); out.disconnect(); } };
  } catch { /* pas de son sur cet écran */ }
}
function stopAlarm() {
  if (alarmNoise) { alarmNoise.stop(); alarmNoise = null; }
  if (alarmBox) alarmBox.remove(); alarmBox = alarmKind = alarmReal = null; awake();
}
function showAlarm(kind, real) { // real : { id, name, room } d'un vrai capteur
  if (!data) return;
  stopAlarm(); $('panel').classList.remove('idle');
  const a = ALERTS[kind], device = real || (!data.demo && a.device(data.house || {}));
  const room = real ? real.room : a.room;
  const icon = el('i', {});
  const own = () => { icon.innerHTML = `<svg viewBox="0 0 48 48">${a.icon()}</svg>`; };
  if (device && device.id) { // le dessin Homey du capteur, sinon le nôtre
    const img = el('img', { src: iconUrl(device.id), alt: '', draggable: 'false' });
    img.onerror = own; icon.append(img);
  } else own();
  alarmKind = kind; alarmReal = real ? `${kind}:${real.id}` : null;
  alarmBox = el('button', { class: `alert-screen ${kind}`, onclick: () => { if (alarmReal) hidden.add(alarmReal); stopAlarm(); }, 'aria-label': `Alerte ${a.title}, toucher pour ${real ? 'masquer' : 'arrêter'}` },
    el('span', { class: 'ring' }, icon), el('em', {}, 'ALERTE'), el('b', {}, a.title), room && el('strong', {}, room),
    el('small', {}, real ? `${real.name} · toucher pour masquer` : 'Simulation · toucher pour arrêter'));
  $('panel').append(alarmBox);
  alarmSound(kind, real && real.room);
}
// pour essayer : A = intrusion, E = fuite d'eau, R = incendie (ou ?test=alarme, fuite, incendie à l'adresse)
window.addEventListener('keydown', (e) => {
  const kind = { a: 'intrusion', e: 'water', r: 'fire' }[e.key.toLowerCase()];
  if (!kind || alarmReal || e.metaKey || e.ctrlKey || e.repeat || setup || e.target.closest('input, select')) return;
  if (alarmKind === kind) stopAlarm(); else showAlarm(kind);
});
const test = { alarme: 'intrusion', fuite: 'water', incendie: 'fire' }[new URLSearchParams(location.search).get('test')];
if (test) setTimeout(() => showAlarm(test), 800);

async function listenAlerts() {
  try {
    const list = await (await fetch('/api/alerts')).json();
    lost.alerts = Array.isArray(list) ? 0 : lost.alerts + 1; showLost();
    if (data && !setup && Array.isArray(list)) {
      const keys = list.map((x) => `${x.kind}:${x.id}`);
      for (const k of hidden) if (!keys.includes(k)) hidden.delete(k);
      const first = list.find((x) => homeyAuto[x.kind] !== false && !hidden.has(`${x.kind}:${x.id}`));
      if (first) { if (alarmReal !== `${first.kind}:${first.id}`) showAlarm(first.kind, first); }
      else if (alarmReal && !alarmReal.endsWith(':flow')) stopAlarm(); // une alerte de flow reste jusqu'à ce qu'on la ferme
    }
  } catch { lost.alerts += 1; showLost(); }
  setTimeout(listenAlerts, 2000);
}
listenAlerts();

// Sécurité : un geste terminé ne doit jamais laisser le panneau « occupé » (sinon plus de veille ni de mise à jour)
for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, () => setTimeout(() => { busy = false; }, 0));
window.addEventListener('blur', () => { busy = false; });

// Messages du panneau : la fenêtre du navigateur est coupée par l'écran rond, on affiche la nôtre au centre.
let avisFin = 0;
window.alert = (message) => {
  document.querySelector('.avis')?.remove();
  clearTimeout(avisFin);
  const box = el('div', { class: 'avis', role: 'alert' }, el('div', {}, el('p', {}, String(message)), el('button', {}, 'OK')));
  const fermer = () => { clearTimeout(avisFin); box.remove(); };
  box.onclick = (e) => { e.stopPropagation(); if (e.target === box || e.target.closest('button')) fermer(); };
  ['pointerdown', 'pointerup', 'touchstart', 'touchend'].forEach((n) => box.addEventListener(n, (e) => { e.stopPropagation(); awake(); }));
  $('panel').append(box);
  avisFin = setTimeout(fermer, 8000);
};
window.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() !== 'x' || e.metaKey || e.ctrlKey || e.repeat || e.target.closest('input, select')) return;
  alert('Cet appareil est actuellement indisponible.');
});

// Réglages : luminosité, image et bruitages (gardés sur le panneau)
const light = { use: 100, sleep: 30, contrast: 100, color: 100, volume: 100, hardware: false };
// [titre de la page, réglages : clé, nom, minimum, maximum]
const SETTINGS = [
  ['Luminosité', [['use', 'En utilisation', 5, 100], ['sleep', 'En veille', 0, 100]]],
  ['Image', [['contrast', 'Contraste', 80, 150], ['color', 'Couleurs', 50, 150]]],
  ['Son', [['volume', 'Bruitages', 0, 100]]],
];
let lightShown = '', lightPreview = 0, lightTimer = null;
const standby = () => {
  const panel = $('panel');
  if (alarmBox || alarm || chimeTimer) return false; // une alerte se voit en pleine lumière
  return panel.classList.contains('idle') || (tab === 'timer' && !!timerEnd && Date.now() - last >= idleDelay());
};
function sendScreen(extra) {
  return fetch('/api/brightness', { method: 'POST', headers: { 'x-panneau': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ now: lightShown, ...extra }) })
    .then((r) => (r.ok ? r.json() : null)).then((r) => r && Object.assign(light, r)).catch(() => {});
}
function dim() { // contraste et couleurs ; sur le Mac, faute de rétroéclairage réglable, on assombrit aussi l'image
  $('panel').style.filter = [light.contrast !== 100 && `contrast(${light.contrast / 100})`, light.color !== 100 && `saturate(${light.color / 100})`,
    !light.hardware && light[lightShown] < 100 && `brightness(${light[lightShown] / 100})`].filter(Boolean).join(' ');
}
function applyScreen(force) {
  const now = lightPreview && Date.now() < lightPreview ? 'sleep' : standby() ? 'sleep' : 'use';
  if (now === lightShown && !force) return;
  lightShown = now; dim();
  sendScreen().then(dim);
}
const lightText = (key) => (light[key] === 0 ? (key === 'sleep' ? 'Écran éteint' : 'Coupés') : `${light[key]} %`);
function settingRow([key, title, min, max]) {
  const value = el('b', {}, ''), input = el('input', { type: 'range', min: String(min), max: String(max), step: '5', 'aria-label': title });
  const show = () => { input.value = light[key]; value.textContent = lightText(key); };
  const change = (save) => {
    light[key] = Number(input.value); value.textContent = lightText(key); awake();
    // en réglant la veille, on la voit tout de suite pendant un instant
    lightPreview = key === 'sleep' ? Date.now() + 1500 : 0;
    lightShown = key === 'sleep' ? 'sleep' : 'use'; dim();
    sendScreen({ [key]: light[key], now: lightShown, save }).then(dim);
    clearTimeout(lightTimer); lightTimer = setTimeout(() => applyScreen(true), 1600);
    if (save && key === 'volume') sound('open'); // un exemple au nouveau volume
  };
  input.oninput = () => change(false);
  input.onchange = () => change(true);
  return { show, node: el('label', { class: 'light-row' }, el('span', {}, title, value), input) };
}
// Tous les réglages sur une seule page qu'on fait défiler, avec « Redémarrer » tout en bas
let settingsView = null, settingsScroll = 0, restartAsked = 0;
async function restartPanel(button) {
  if (Date.now() - restartAsked > 4000) { // un premier appui demande confirmation
    restartAsked = Date.now(); button.textContent = 'Toucher encore';
    setTimeout(() => { if (button.textContent === 'Toucher encore') button.textContent = 'Redémarrer'; }, 4000);
    return;
  }
  button.textContent = 'Redémarrage…'; button.disabled = true;
  try { await post('/api/restart', {}); } catch (e) { button.textContent = 'Redémarrer'; button.disabled = false; return alert(e.message); }
  const back = async () => { // on recharge dès que le panneau répond de nouveau
    try { if ((await fetch('/', { cache: 'no-store' })).ok) return location.reload(); } catch { /* pas encore revenu */ }
    setTimeout(back, 1000);
  };
  setTimeout(back, 2000);
}
// Les appareils se cochent dans l'appli Homey. Touche 7 (è) : montre ce que le panneau a retenu
window.addEventListener('keydown', async (e) => {
  if (e.code !== 'Digit7' || e.metaKey || e.ctrlKey || e.repeat || setup || e.target.closest('input, select')) return;
  const ancien = document.getElementById('essai-appareils');
  if (ancien) return ancien.remove();
  let lignes;
  try {
    const liste = await (await fetch('/api/appareils', { cache: 'no-store' })).json();
    lignes = liste.map((o) => `${o.label} : ${o.devices.filter((d) => o.choisis.includes(d.id)).map((d) => d.name).join(', ') || 'automatique'}`);
  } catch { lignes = ['Liste des appareils indisponible']; }
  const box = el('div', { id: 'essai-appareils' }, el('h2', {}, 'Mes appareils'), ...lignes.map((l) => el('p', {}, l)));
  $('panel').append(box);
  setTimeout(() => box.remove(), 12000);
});
function settingsPage() {
  if (!settingsView) {
    const rows = [];
    const sections = SETTINGS.flatMap(([title, items]) => {
      const mine = items.map(settingRow); rows.push(...mine);
      return [el('h2', {}, title), ...mine.map((r) => r.node)];
    });
    const restart = el('button', { class: 'restart' }, 'Redémarrer');
    const wifi = window.changerWifi && el('button', { class: 'restart wifi', onclick: () => window.changerWifi() }, 'Changer de Wi-Fi');
    // essai au doigt de la sonnette, sur cet écran seulement (rien ne sonne dans la maison)
    const bell = el('button', { class: 'restart wifi', onclick: () => setTimeout(() => showDoor('On sonne à la porte', true), 300) }, 'Tester la sonnette');
    restart.onclick = () => restartPanel(restart);
    const lien = el('button', { class: 'restart wifi', onclick: () => window.relierHomey() }, 'Relier à Homey');
    const cle = window.cleAPI && el('button', { class: 'restart wifi', onclick: () => window.cleAPI() }, 'Ajouter une clé API');
    const maj = window.majSection ? window.majSection() : [];
    const list = el('div', { class: 'reglages', onscroll: () => { settingsScroll = list.scrollTop; } }, ...sections, lien, ...(cle ? [cle] : []), bell, ...(wifi ? [wifi] : []), ...maj, restart);
    settingsView = { rows, list, lien, wifi, restart, maj, note: el('p', { class: 'maj-info' }, 'Les autres réglages sont dans l’appli Homey.'), node: el('div', { class: 'field settings' }, list) };
  }
  if (!settingsView.node.contains(document.activeElement)) settingsView.rows.forEach((r) => r.show());
  const { list, lien, wifi, restart, note } = settingsView, simple = homeyRelie || essaiSimple;
  for (const n of list.children) n.hidden = simple && ![lien, wifi, restart, note].includes(n) && !(window.majEssai && window.majEssai() && settingsView.maj.includes(n));
  if (simple) { if (note.parentNode !== list) list.prepend(note); note.hidden = false; } else note.remove();
  const top = settingsScroll; // la page remise à l'écran repartirait du haut
  queueMicrotask(() => { settingsView.list.scrollTop = top; });
  return [settingsView.node];
}
sendScreen().then(() => applyScreen(true));
new MutationObserver(() => applyScreen()).observe($('panel'), { attributes: true, attributeFilter: ['class'] });
setInterval(applyScreen, 500);
window.addEventListener('keydown', (e) => { // 9 (ç) : essai de l'écran « relié à l'appli », sans rien changer
  if (e.code !== 'Digit9' || e.metaKey || e.ctrlKey || e.repeat || setup || !data || e.target.closest('input, select')) return;
  essaiSimple = !essaiSimple; tab = 'settings'; settingsScroll = 0; $('panel').classList.remove('idle', 'from-home'); awake(); render();
});
window.addEventListener('keydown', (e) => { // S : les réglages, directement en bas sur « Redémarrer »
  if (e.key.toLowerCase() !== 's' || e.metaKey || e.ctrlKey || e.repeat || setup || !data || e.target.closest('input, select')) return;
  tab = 'settings'; settingsScroll = 99999; $('panel').classList.remove('idle', 'from-home'); awake(); render();
});
window.addEventListener('keydown', (e) => { // L : ouvrir les réglages, descendre, puis retour à l'accueil
  if (e.key.toLowerCase() !== 'l' || e.metaKey || e.ctrlKey || e.repeat || setup || !data || e.target.closest('input, select')) return;
  const list = settingsView?.list;
  if (tab !== 'settings') { tab = 'settings'; settingsScroll = 0; }
  else if (list && list.scrollTop + list.clientHeight < list.scrollHeight - 5) { awake(); list.scrollBy({ top: list.clientHeight * 0.6 }); return; }
  else tab = 'home';
  $('panel').classList.remove('idle', 'from-home'); awake(); render();
});

// L'écran du Pi envoie le doigt comme une souris : les listes ne défilaient pas. On les fait glisser nous-mêmes.
// Sur un curseur, on attend de voir le sens du doigt : en travers il règle, de haut en bas il fait défiler.
let listDrag = null, coast = 0;
const slideTo = (bar, x) => {
  const r = bar.getBoundingClientRect(), part = (x - r.left - r.height / 2) / (r.width - r.height);
  bar.value = Math.round(Number(bar.min) + Math.min(1, Math.max(0, part)) * (bar.max - bar.min));
  bar.dispatchEvent(new Event('input', { bubbles: true }));
};
window.addEventListener('pointerdown', (e) => {
  cancelAnimationFrame(coast); listDrag = null;
  if (e.pointerType === 'touch' || e.button !== 0) return;
  const list = e.target.closest('.rooms, .reglages, #install .liste');
  if (!list) return;
  const bar = e.target.closest('input[type=range]');
  if (bar) e.preventDefault(); // sinon le curseur saute dès que le doigt se pose
  else if (e.target.closest('input, select')) return;
  listDrag = { list, bar, x: e.clientX, y: e.clientY, top: list.scrollTop, last: e.clientY, at: e.timeStamp, speed: 0, on: false, sliding: false };
}, true);
window.addEventListener('pointermove', (e) => {
  const d = listDrag;
  if (!d) return;
  const dx = e.clientX - d.x, dy = e.clientY - d.y;
  if (d.sliding) { awake(); return slideTo(d.bar, e.clientX); }
  if (!d.on) {
    if (d.bar && Math.abs(dx) >= 8 && Math.abs(dx) > Math.abs(dy)) { d.sliding = true; busy = true; swipe = null; return slideTo(d.bar, e.clientX); }
    if (Math.abs(dy) < 8 || Math.abs(dy) < Math.abs(dx) || (dy > 0 && d.top <= 0 && !d.bar)) return; // tout en haut, tirer vers le bas ramène à l'accueil
    d.on = true; busy = true; swipe = null;
  }
  swallow = true; awake();
  d.speed = (d.last - e.clientY) / Math.max(1, e.timeStamp - d.at);
  d.last = e.clientY; d.at = e.timeStamp;
  d.list.scrollTop = d.top - dy;
}, true);
window.addEventListener('pointerup', (e) => {
  const d = listDrag;
  if (!d) return;
  listDrag = null;
  if (d.bar) { // curseur réglé (ou simple appui dessus) : on envoie ; liste glissée : on ne touche à rien
    busy = false;
    if (!d.on) { slideTo(d.bar, e.clientX); d.bar.dispatchEvent(new Event('change', { bubbles: true })); }
  }
  if (!d.on) return;
  busy = false;
  let speed = e.timeStamp - d.at < 80 ? d.speed * 16 : 0;
  const glide = () => { // la liste continue un peu sur sa lancée
    if (Math.abs(speed) < 0.5 || !d.list.isConnected) return;
    d.list.scrollTop += speed; speed *= 0.94; coast = requestAnimationFrame(glide);
  };
  glide();
}, true);
window.addEventListener('pointercancel', () => { if (listDrag && (listDrag.on || listDrag.bar)) busy = false; listDrag = null; }, true);

// Pages : à la place des petits points, un trait blanc qui glisse le long d'un arc au bas de l'écran
const PAGE_DOTS = '.lights-dots, .solar-dots, .settings-dots, .zone-dots, .meteo .pages';
const ARC_BAS = 'M39.3 96 A47.3 47.3 0 0 0 60.7 96';
const pageBar = el('div', { id: 'pagebar', 'aria-hidden': 'true' });
pageBar.innerHTML = `<svg viewBox="0 0 100 100"><path class="track" d="${ARC_BAS}"/><path class="here" pathLength="100" d="${ARC_BAS}"/></svg>`;
$('panel').append(pageBar);
function pageDots() {
  if (!data || setup) return null;
  const box = document.querySelector('#page:not(.ghost)')?.querySelector(PAGE_DOTS);
  if (!box) { // pages sans petits points : une par clim, enceinte, caméra ou volet
    const many = { climate: [data.climate, thermo, (i) => { thermo = i; }], music: [data.speakers, spk, (i) => { spk = i; }], cameras: [data.cameras, camIndex, (i) => { camIndex = i; }], shutters: [data.shutters, shutterIndex, (i) => { shutterIndex = i; }] }[tab];
    const count = many ? (many[0] || []).length : 0;
    return count > 1 ? { count, at: ((many[1] % count) + count) % count, go: (i) => { many[2](i); render(); } } : null;
  }
  if (box.matches('.pages')) return { count: 2, at: weatherIndex, go: (i) => { weatherIndex = i; render(); } };
  const buttons = [...box.querySelectorAll('button')];
  return buttons.length > 1 ? { count: buttons.length, at: Math.max(0, buttons.findIndex((b) => b.classList.contains('on'))), go: (i) => buttons[i].click() } : null;
}
function updatePageBar() {
  const dots = round && tab !== 'home' ? pageDots() : null; // l'accueil garde ses points
  $('panel').classList.toggle('paged', !!dots);
  if (!dots) return;
  const here = pageBar.querySelector('.here');
  here.style.strokeDasharray = `${100 / dots.count} 200`;
  here.style.strokeDashoffset = `${(-100 / dots.count) * dots.at}`;
}
function pageBarTap(x) {
  const dots = pageDots(), r = $('panel').getBoundingClientRect();
  if (!dots) return;
  const part = ((x - r.left) / r.width - 0.393) / 0.214;
  const i = Math.min(dots.count - 1, Math.max(0, Math.floor(part * dots.count)));
  if (i !== dots.at) dots.go(i);
}
// B : page suivante de la barre du bas, pour essayer
addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() !== 'b' || e.metaKey || e.ctrlKey || e.repeat || setup || !data || e.target.closest('input, select')) return;
  const dots = tab !== 'home' && pageDots();
  if (dots) { awake(); dots.go((dots.at + 1) % dots.count); }
});
new MutationObserver(updatePageBar).observe($('page'), { childList: true, subtree: true });
updatePageBar();

// Messages de la maison : arrivée de quelqu'un, départ de tout le monde (lus dans la présence Homey, sans toucher aux flows)
let presentBefore = null, newsBox = null, newsEnd = 0;
const firstName = (p) => p.name.split(' ')[0];
const HOUSE_ICON = '<path d="M7 23 24 9l17 14M12 20v19h24V20M20 39V28h8v11"/>';
function closeNews() { clearTimeout(newsEnd); newsBox?.remove(); newsBox = null; }
function showNews(kind, names) {
  if (alarmKind) return; // une alerte passe toujours avant
  closeNews(); $('panel').classList.remove('idle'); awake();
  const [small, big, sub] = kind === 'arrive'
    ? ['Préparation de la maison pour l’arrivée de', names.join(' et '), 'Bienvenue']
    : ['Tout le monde est parti', 'À bientôt', 'Mode absence'];
  const icon = el('i', {}); icon.innerHTML = `<svg viewBox="0 0 48 48">${HOUSE_ICON}</svg>`;
  newsBox = el('button', { class: `alert-screen news ${kind}`, onclick: (e) => { e.stopPropagation(); closeNews(); }, 'aria-label': 'Message de la maison, toucher pour masquer' },
    el('span', { class: 'ring' }, icon), el('p', {}, small), el('b', { class: big.length > 9 ? 'long' : '' }, big), el('strong', {}, sub));
  $('panel').append(newsBox);
  newsEnd = setTimeout(closeNews, 12000);
}
setInterval(() => {
  const people = data?.house?.people;
  if (setup || !Array.isArray(people) || !people.length) return;
  const now = new Set(people.filter((p) => p.present).map((p) => p.id));
  if (presentBefore) { // la première lecture sert seulement de repère
    const arrived = people.filter((p) => p.present && !presentBefore.has(p.id));
    if (arrived.length) showNews('arrive', arrived.map(firstName));
    else if (!now.size && presentBefore.size) showNews('leave', []);
  }
  presentBefore = now;
}, 2000);
// F : essayer les messages (arrivée, puis départ, puis fermeture)
addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() !== 'f' || e.metaKey || e.ctrlKey || e.repeat || setup || !data || e.target.closest('input, select')) return;
  const people = Array.isArray(data.house?.people) ? data.house.people : [];
  if (!newsBox) showNews('arrive', [people[0] ? firstName(people[0]) : 'Alex']);
  else if (newsBox.classList.contains('arrive')) showNews('leave', []);
  else closeNews();
});
// O : montrer ou cacher la grande valeur sur la page affichée (lumières, musique, clim)
addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() !== 'o' || e.metaKey || e.ctrlKey || e.repeat || setup || !data || e.target.closest('input, select')) return;
  awake(); document.querySelector('#page:not(.ghost) .field')?.preview?.();
});

// Musique, chauffage et volets : la page affichée est relue presque en direct (les lumières gardent leur rythme)
const QUICK = { music: 'speakers', climate: 'climate', shutters: 'shutters' };
let quickRunning = false;
setInterval(async () => {
  const kind = QUICK[tab];
  if (!kind || quickRunning || !data || data.demo || busy || swipe || setup || document.hidden || $('panel').classList.contains('idle') || !data[kind]?.length) return;
  quickRunning = true;
  const before = data, sent = lastSent;
  try {
    const r = await fetch(`/api/quick?kind=${kind}&ids=${data[kind].map((d) => encodeURIComponent(d.id)).join(',')}`);
    const list = await r.json();
    // entre-temps un doigt s'est posé, un ordre est parti ou la page a changé : cette réponse est déjà vieille
    if (!r.ok || busy || swipe || data !== before || sent !== lastSent || QUICK[tab] !== kind || list.length !== data[kind].length) return;
    keepChoices({ [kind]: list });
    if (JSON.stringify(list) !== JSON.stringify(data[kind])) { quickChanges += 1; data = { ...data, [kind]: list }; render(); }
  } catch { /* le rafraîchissement normal signalera la coupure */ } finally { quickRunning = false; }
}, 800);
