'use strict';
// Écrans de démarrage et de première installation (écrans d’accueil).
// Hello à chaque allumage ; l'installation seulement sans Homey configurée.
// Touches d'essai : P choix des mises à jour · D démarrage · I installation · K QR code de la clé · U vidéo · G chargement (rien n'est changé)
(() => {
  if (rect) return;
  let box = null, timer = null, essai = false, run = 0, parcours = false; // parcours : installation complète
  let refaire = false, debut = 0; // refaire : le Wi-Fi est perdu, on le reconnecte sans refaire l'installation
  const get = async (url) => { const r = await fetch(url); const j = await r.json(); if (!r.ok) throw new Error(j.error); return j; };
  const marque = () => el('img', { class: 'marque', src: 'marque.svg', alt: '' });
  const titre = () => el('div', { class: 'entete' }, marque(), el('b', {}, 'Portal Pi'));
  const code = (svg) => { const d = el('div', { class: 'qr' }); d.innerHTML = svg; return d; };
  const bouton = (cls, text, onclick) => el('button', { class: cls, onclick }, text);

  function close() {
    run += 1; clearTimeout(timer); box?.remove(); box = null; refaire = false;
    fetch('/api/pairing?stop=1').catch(() => {});
  }
  function show(cls, ...kids) {
    if (!box) {
      box = el('div', { id: 'install' });
      for (const t of ['pointerdown', 'pointerup', 'click']) box.addEventListener(t, (e) => e.stopPropagation());
      $('panel').append(box);
    }
    box.className = cls; box.onpointerdown = (e) => e.stopPropagation(); box.onpointerup = null;
    box.replaceChildren(...kids.filter(Boolean));
  }
  const later = (ms, fn) => { const n = run; timer = setTimeout(() => { if (n === run) fn(); }, ms); };

  function hello(then) {
    show('hello', el('img', { class: 'grande', src: 'marque.svg', alt: '' }), el('b', { class: 'villa' }, window.PERSO.nom),
      el('div', { class: 'mot' }, 'Hell', el('img', { src: 'hello-o.png', alt: 'o' })), el('b', {}, 'Démarrage…'));
    later(2800, then);
  }
  // écran à faire glisser (ou toucher la flèche)
  function glisser(next, ...kids) {
    show('gauche', ...kids, el('p', {}, 'Glissez pour continuer l’installation'), bouton('fleche', '→', next));
    let x = null;
    box.onpointerdown = (e) => { e.stopPropagation(); x = e.clientX; };
    box.onpointerup = (e) => { e.stopPropagation(); if (x !== null && Math.abs(e.clientX - x) > 60) next(); x = null; };
  }
  const bienvenue = () => (parcours = true) && glisser(connexion, marque(), el('h1', {}, 'Bienvenue', el('br'), 'sur votre'), el('h2', {}, 'Portal Pi'));
  const connexion = () => glisser(chargement, marque(), el('h1', {}, 'Connexion', el('br'), 'au Wi-Fi'));

  const ecranCharge = () => show('charge', el('div', { class: 'entete' }, marque(), el('h1', {}, 'Chargement')),
    el('p', {}, 'Le saviez-vous ? 99 % des maisons ne sont pas aussi intelligentes que celle-ci.'), el('small', {}, 'Source : personne, mais on y croit'),
    refaire && bouton('lien', 'Annuler', close));
  // l'écran de chargement n'apparaît que si la préparation prend vraiment du temps
  async function chargement() {
    clearTimeout(timer); run += 1;
    const n = run, lent = setTimeout(() => { if (n === run) ecranCharge(); }, 700);
    let r = null;
    try {
      const res = await fetch('/api/wifi-choose', { method: 'POST', headers: { 'x-panneau': '1' }, body: JSON.stringify({ test: essai }) });
      r = await res.json(); if (!res.ok) r = null;
    } catch { r = null; }
    clearTimeout(lent);
    if (n !== run) return;
    if (r && r.done) return suite();
    if (!r || !r.wifiSvg) {
      return show('centre', titre(), el('h2', {}, 'Connexion impossible'), bouton('ok', 'Réessayer', chargement), bouton('lien', 'Annuler', annuler));
    }
    debut = Date.now();
    rejoindre(r, 1);
    if (!r.essai) attendre();
  }
  // toujours une porte de sortie : on ferme le réseau du panneau, l'ancien revient
  function annuler() {
    if (refaire) return close();
    run += 1; clearTimeout(timer);
    fetch('/api/pairing?stop=1').catch(() => {});
    connexion();
  }

  // deux QR codes : rejoindre le réseau du panneau, puis ouvrir la page du mot de passe
  let etape = 1, codes = null, avance = ''; // avance : codes pour lesquels on est déjà passé au second
  function rejoindre(r, n, message = '') {
    codes = r; etape = n;
    show('centre qrpage', titre(), el('h2', {}, message || (n === 1 ? '1. Rejoignez le réseau' : '2. Ouvrez la page')),
      el('p', {}, n === 1 ? 'Scannez avec votre téléphone' : 'Puis choisissez votre Wi-Fi'), code(n === 1 ? r.wifiSvg : r.pageSvg),
      r.essai && n === 2 && bouton('lien', 'Voir la page téléphone', () => window.open(r.url)),
      r.essai && n === 2 ? bouton('ok', 'Continuer', suite) : bouton('lien', n === 1 ? 'Suivant' : 'Retour', () => rejoindre(codes, n === 1 ? 2 : 1)),
      !refaire && r.actuel && bouton('lien', `Garder ${r.actuel}`, garder),
      bouton('lien', 'Annuler', annuler));
  }
  async function garder() {
    run += 1; clearTimeout(timer); ecranCharge();
    const n = run;
    try { await fetch('/api/pairing?stop=1'); } catch { /* l'ancien réseau revient tout seul */ }
    if (n === run) cle();
  }
  function attendre() {
    later(2000, async () => {
      let s;
      try { s = await get('/api/wifi-status'); } catch { return attendre(); }
      if (s.done) return suite();
      if (Date.now() - debut > 5 * 60000) return annuler();
      if (s.error && s.codes && s.codes.wifiSvg !== codes.wifiSvg) rejoindre(s.codes, 1, s.error);
      else telephone(s.rejoint);
      attendre();
    });
  }

  // le téléphone a rejoint le réseau du panneau : le second QR code s'affiche tout seul
  function telephone(rejoint) {
    if (rejoint && etape === 1 && box?.classList.contains('qrpage') && avance !== codes.wifiSvg) { avance = codes.wifiSvg; rejoindre(codes, 2); }
  }
  // Touche 4 (') : essai, comme si un téléphone venait de rejoindre le réseau
  window.addEventListener('keydown', (e) => { if (e.code === 'Digit4' && !e.metaKey && !e.ctrlKey && !e.repeat && !e.target.closest('input, select') && codes) telephone(true); });

  // après le Wi-Fi : la clé à la première installation, sinon retour au panneau
  function suite() {
    if (!refaire) return cle();
    show('centre', titre(), el('h2', {}, essai ? 'Essai réussi' : 'Wi-Fi reconnecté'));
    later(2500, () => { close(); load(); });
  }
  function reconnecterWifi(test) {
    close();
    $('panel').classList.remove('idle', 'from-home'); awake();
    essai = test; parcours = false; refaire = true; setup = false;
    chargement();
  }
  window.changerWifi = () => reconnecterWifi(!!(data && data.demo));

  // Plus de réseau : un bouton propose de reconnecter le Wi-Fi ; touche Q pour essayer
  let coupures = 0, essaiCoupure = false;
  function bandeau() {
    let b = document.getElementById('wifi-perdu');
    if (box || (!essaiCoupure && coupures < 2)) return b?.remove();
    if (!b) {
      b = el('button', { id: 'wifi-perdu' }, 'Wi-Fi perdu · Reconnecter');
      for (const t of ['pointerdown', 'pointerup']) b.addEventListener(t, (e) => e.stopPropagation());
      b.addEventListener('click', (e) => { e.stopPropagation(); const test = essaiCoupure || !!(data && data.demo); essaiCoupure = false; b.remove(); reconnecterWifi(test); });
      $('panel').append(b);
    }
  }
  setInterval(async () => {
    try { coupures = (await get('/api/net')).online ? 0 : coupures + 1; } catch { /* panneau en cours de redémarrage */ }
    bandeau();
  }, 10000);
  window.addEventListener('keydown', (e) => {
    if (e.key.toLowerCase() !== 'q' || e.metaKey || e.ctrlKey || e.repeat || e.target.closest('input, select')) return;
    if (box) return close();
    essaiCoupure = !essaiCoupure; bandeau();
  });

  async function cle() {
    clearTimeout(timer);
    const n = run;
    let p;
    try { p = await get('/api/pairing' + (essai ? '?test=1' : '')); } catch { p = null; }
    if (n !== run) return;
    if (p && !p.svg) return majChoix(() => { fin(); zone = ''; load(); }); // connecté
    if (p) show('centre qrpage', titre(), el('h2', {}, 'Connecter votre API'), el('p', {}, 'Scannez le QR code avec votre téléphone'), code(p.svg),
      bouton('lien', 'Configurer avec l’app Homey', () => window.relierHomey()),
      bouton('lien', 'Changer de Wi-Fi', chargement),
      essai && p.url && bouton('lien', 'Voir la page téléphone', () => window.open(p.url)),
      essai && bouton('ok', 'Continuer', () => majChoix(fin)),
      essai && el('small', {}, 'Essai · rien n’est enregistré'));
    if (!essai || !p) later(2000, cle);
  }

  const fin = () => close();

  // dernière question de la mise en route : mises à jour automatiques ou non (modifiable ensuite dans les réglages)
  async function majChoix(then) {
    clearTimeout(timer);
    const n = run;
    let s = null;
    try { s = await get('/api/maj'); } catch { /* panneau sans mises à jour */ }
    if (n !== run) return;
    if (!essai && (!s || !s.relie || s.choisi)) return then();
    choix(then);
  }
  function choix(then) {
    const dire = async (auto) => {
      run += 1;
      if (!essai) try { await fetch('/api/maj', { method: 'POST', headers: { 'x-panneau': '1' }, body: JSON.stringify({ action: 'auto', auto }) }); } catch { /* la question reviendra au prochain démarrage */ }
      then();
    };
    show('centre', titre(), el('h2', {}, 'Mises à jour automatiques ?'), el('p', {}, 'Installées la nuit, entre 3 h et 5 h'),
      bouton('ok', 'Oui, la nuit', () => dire(true)), bouton('lien', 'Non, je le ferai moi-même', () => dire(false)),
      el('small', {}, essai ? 'Essai · rien n’est enregistré' : 'Modifiable ensuite dans les réglages'));
  }
  // Touche P : essai de ce choix, rien n'est enregistré
  window.addEventListener('keydown', (e) => {
    if (e.key.toLowerCase() !== 'p' || e.metaKey || e.ctrlKey || e.repeat || e.target.closest('input, select')) return;
    if (box) return close();
    $('panel').classList.remove('idle', 'from-home'); awake(); essai = true; parcours = false; refaire = false; choix(close);
  });

  async function reconnecter() {
    setup = false; render();
    if (data && data.demo) { essai = true; parcours = false; return cle(); }
    let p;
    try { p = await get('/api/pairing?again=1'); } catch { return; }
    show('centre qrpage', titre(), el('h2', {}, 'Connecter votre API'), el('p', {}, 'Scannez le QR code avec votre téléphone'), code(p.svg), bouton('ok', 'Fermer', () => { close(); load(); }));
  }
  window.cleAPI = reconnecter; // Réglages : ma propre clé API, qui a plus de droits que celle donnée par l'appli Homey
  // Touche 5 (() : essai de cet écran, rien n'est enregistré
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Digit5' || e.metaKey || e.ctrlKey || e.repeat || e.target.closest('input, select')) return;
    if (box) return close();
    essai = true; parcours = false; refaire = false; cle();
  });
  window.setupPage = () => [el('h2', {}, 'Connecter la Homey'), el('button', { class: 'on', onclick: reconnecter }, 'Afficher le QR code'),
    el('button', { onclick: () => { setup = false; render(); } }, 'Annuler')];
  window.addEventListener('click', (e) => {
    if (!e.target.closest('#page .connect')) return;
    e.stopImmediatePropagation(); e.preventDefault(); reconnecter();
  }, true);

  window.addEventListener('keydown', (e) => {
    const key = e.key.toLowerCase();
    if (!['d', 'i', 'k', 'u', 'g'].includes(key) || e.metaKey || e.ctrlKey || e.repeat || e.target.closest('input, select')) return;
    if (box) return close();
    $('panel').classList.remove('idle', 'from-home'); awake(); essai = true;
    parcours = false;
    if (key === 'd') hello(close); else if (key === 'i') bienvenue(); else if (key === 'g') ecranCharge(); else cle();
  });

  // Sur le Pi (?pi), le Hello est déjà affiché par le démarrage : on ne le rejoue pas. La même image reste
  // jusqu'à ce que la page soit prête, et l'écran de chargement ne vient que si l'attente dure.
  const surPi = new URLSearchParams(location.search).has('pi');
  async function demarrage() {
    let p = {};
    try { p = await get('/api/pairing'); } catch { /* pas de Homey à régler */ }
    if (p.demo) essai = true; // la démo rejoue toute la première installation
    if (p.needed || p.demo) return bienvenue();
    if (surPi) for (let i = 0; i < 150 && !data; i += 1) await new Promise((r) => setTimeout(r, 100));
    majChoix(close);
  }
  essai = false;
  if (!surPi) hello(demarrage);
  else {
    show('boot', el('img', { src: 'demarrage.png', alt: 'Hello' }));
    const n = run;
    setTimeout(() => { if (n === run && box?.classList.contains('boot')) ecranCharge(); }, 1500);
    demarrage();
  }
})();
