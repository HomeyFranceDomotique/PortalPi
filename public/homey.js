// Ce que l'appli Homey « Portal Pi » demande à l'écran : messages, questions, sons, alertes…
// Touche d'essai : & (la touche 1 du clavier AZERTY) fait défiler les affichages, sans rien envoyer à la maison.
(() => {
  let since = 0, box = null, fin = null, ringing = null, player = null;
  const COLORS = { blue: '#0a84ff', green: '#30d158', orange: '#ff9f0a', red: '#ff453a', purple: '#bf5af2', gray: '#3a3a3c' };
  const tell = (event) => fetch('/api/pont', { method: 'POST', headers: { 'x-panneau': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(event) }).catch(() => {});
  const wake = () => { $('panel').classList.remove('idle', 'from-home'); awake(); };

  // petits airs du panneau : [fréquence, départ, durée]
  const TUNES = {
    carillon: [[659, 0, 0.5], [523, 0.35, 0.8]], sonnette: [[880, 0, 0.3], [698, 0.3, 0.6]], notification: [[988, 0, 0.12], [1319, 0.14, 0.25]],
    succes: [[523, 0, 0.12], [659, 0.12, 0.12], [784, 0.24, 0.3]], erreur: [[220, 0, 0.18], [185, 0.22, 0.35]], alarme: [[900, 0, 0.3], [600, 0.3, 0.3], [900, 0.6, 0.3], [600, 0.9, 0.3]],
  };
  function tune(name) {
    if (!engine() || !light.volume) return;
    if (audio.state !== 'running') audio.resume().catch(() => {});
    for (const [hz, at, length] of TUNES[name] || TUNES.notification) {
      const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + 0.03 + at;
      o.frequency.value = hz; g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.5 * (light.volume / 100), t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + length);
      o.connect(g); g.connect(audio.destination); o.start(t); o.stop(t + length + 0.02);
    }
  }
  function stopSound() { if (player) { player.pause(); player = null; } }
  async function play(id, volume) {
    stopSound();
    if (!id || id === 'none') return;
    if (id.startsWith('bip-')) return tune(id.slice(4));
    try {
      const src = /^https?:\/\//.test(id) ? id : await soundFile(encodeURIComponent(id));
      if (!src) throw new Error('son introuvable');
      player = new Audio(src);
      player.volume = Math.min(1, Math.max(0, (volume ?? light.volume) / 100));
      await player.play();
    } catch { tune('erreur'); }
  }

  function close(reason) {
    if (!box) return;
    const was = box; box = null;
    clearTimeout(fin); clearInterval(ringing); was.node.remove(); awake();
    if (was.kind === 'question') tell({ type: 'answer', id: was.id, question: was.text, answer: reason === 'yes' ? 'yes' : reason === 'no' ? 'no' : 'none', essai: was.essai });
    else if (was.kind === 'message' && !was.essai) tell({ type: 'closed', title: was.text });
  }
  function open(kind, o, children, seconds) {
    close('replaced'); wake();
    const node = el('div', { class: `homey-card ${kind}`, role: 'alertdialog', 'aria-label': o.title || o.text || 'Message' }, ...children.filter(Boolean));
    node.style.setProperty('--tint', COLORS[o.color] || COLORS.blue);
    // le geste ne passe pas à la page du dessous
    for (const t of ['pointerdown', 'pointerup', 'touchstart', 'touchend']) node.addEventListener(t, (e) => { e.stopPropagation(); awake(); });
    box = { kind, node, id: o.id, text: o.title || o.text, essai: o.essai };
    if (seconds > 0) fin = setTimeout(() => close('timeout'), seconds * 1000);
    $('panel').append(node);
  }
  const message = (o) => {
    open('message', o, [o.title && el('b', {}, o.title), o.text && el('p', {}, o.text),
      el('div', { class: 'row' }, el('button', { onclick: (e) => { e.stopPropagation(); stopSound(); close('ok'); } }, 'OK'))], o.duration);
    play(o.sound);
  };
  const question = (o) => {
    const answer = (a) => (e) => { e.stopPropagation(); stopSound(); close(a); };
    open('question', o, [el('b', {}, o.text), el('div', { class: 'row' },
      el('button', { class: 'no', onclick: answer('no') }, o.no || 'Non'), el('button', { class: 'yes', onclick: answer('yes') }, o.yes || 'Oui'))], o.timeout || 30);
    play(o.sound || 'bip-notification');
  };
  const pairingCard = (code, seconds) => open('code', { title: 'Code', color: 'gray' }, [el('p', {}, 'Tapez ce code dans Homey'), el('strong', {}, code),
    el('div', { class: 'row' }, el('button', { onclick: (e) => { e.stopPropagation(); close(); } }, 'Fermer'))], seconds);
  window.relierHomey = async () => {
    let p = {};
    try { p = await (await fetch('/api/pont')).json(); } catch { /* panneau en redémarrage */ }
    open('code', { title: 'Relier à Homey', color: 'gray' }, [el('b', {}, 'Relier à Homey'),
      el('p', {}, 'Dans l’app Homey : Appareils, +, Portal Pi. Adresse du panneau :'), el('strong', { class: 'ip' }, (p.addresses || [])[0] || 'pas de réseau'),
      el('div', { class: 'row' }, el('button', { onclick: (e) => { e.stopPropagation(); close(); } }, 'Fermer'))], 0);
  };

  const PAGES = { home: 'Accueil', lights: 'Lumières', climate: 'Climat', weather: 'Météo', cameras: 'Caméras', shutters: 'Volets', music: 'Musique', timer: 'Minuteur', solar: 'Solaire', vacuum: 'Aspirateur', security: 'Alarme', zones: 'Pièces', settings: 'Réglages' };
  async function run(o) {
    if (o.type === 'message') return message(o);
    if (o.type === 'question') return question(o);
    if (o.type === 'close') { stopSound(); close('closed'); stopAlarm(); closeDoor(); flowMail = false; return render(); }
    if (o.type === 'sound') return play(o.src, o.volume);
    if (o.type === 'stop') return stopSound();
    if (o.type === 'wake') { wake(); return render(); }
    if (o.type === 'sleep') { close('closed'); last = 0; return; }
    if (o.type === 'page' && PAGES[o.page]) { wake(); tab = o.page; homeIndex = 0; lightsIndex = camIndex = shutterIndex = spk = solarIndex = weatherIndex = 0; return render(); }
    if (o.type === 'doorbell') return showDoor(o.title || 'On sonne à la porte', !!o.essai);
    if (o.type === 'alert' && ALERTS[o.kind]) { close('replaced'); return showAlarm(o.kind, { id: 'flow', name: o.essai ? 'Essai' : 'Flow Homey', room: o.room || '' }); }
    if (o.type === 'mail') { flowMail = !!o.on; if (o.on) { tab = 'home'; $('panel').classList.add('idle'); } return render(); }
    if (o.type === 'timer') {
      if (o.minutes > 0) { wake(); timerSecs = Math.round(o.minutes * 60); timerEnd = Date.now() + timerSecs * 1000; keepTimer(); tab = 'timer'; } else { timerEnd = 0; keepTimer(); closeTimerDone(); }
      return render();
    }
    if (o.type === 'logo') return location.reload();
    if (o.type === 'light') { await sendScreen(); return applyScreen(true); }
    if (o.type === 'code') return pairingCard(o.code, 120);
    if (o.type === 'cle') return window.cleAPI && window.cleAPI(); // demandé depuis l'appli Homey
    if (o.type === 'linked') {
      close();
      if (o.reload) return location.reload();
      return message({ title: 'Relié à Homey', text: 'Le panneau apparaît dans vos appareils.', duration: 6, color: 'green', essai: true });
    }
  }

  let wasIdle = $('panel').classList.contains('idle');
  new MutationObserver(() => {
    const idle = $('panel').classList.contains('idle');
    if (idle !== wasIdle) { wasIdle = idle; tell({ type: idle ? 'sleep' : 'wake' }); }
  }).observe($('panel'), { attributes: true, attributeFilter: ['class'] });
  const finished = timerDone;
  timerDone = () => { finished(); tell({ type: 'timer' }); };

  // l'état du minuteur pour la fiche Homey : à chaque changement, et rappelé chaque minute
  let minuteur = '', rappel = 0;
  setInterval(() => {
    const state = chimeTimer ? 'sonne' : timerEnd ? 'marche' : 'arret';
    const now = `${state} ${state === 'marche' ? timerEnd : 0}`;
    if (now === minuteur && Date.now() - rappel < 60000) return;
    minuteur = now; rappel = Date.now();
    tell({ type: 'minuteur', state, end: state === 'marche' ? timerEnd : 0 });
  }, 500);

  async function listen() {
    try {
      const p = await (await fetch(`/api/pont?depuis=${since}`)).json();
      homeyAuto = { ...p.auto, delay: p.delay };
      if (homeyRelie !== !!p.linked) { homeyRelie = !!p.linked; if (tab === 'settings') render(); }
      for (const o of p.orders || []) await run(o).catch((e) => console.log(e));
      since = p.n;
    } catch { /* le panneau redémarre */ }
    setTimeout(listen, 700);
  }
  listen();

  // Touche 2 (« é ») : essai d'un logo personnalisé, sans rien enregistrer
  let essaiLogo = null;
  addEventListener('keydown', (e) => {
    if (e.code !== 'Digit2' || e.metaKey || e.ctrlKey || e.repeat || setup || e.target.closest('input, select')) return;
    if (essaiLogo) { essaiLogo.remove(); essaiLogo = null; return; }
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 415 240"><text x="207" y="110" fill="#fff" font-family="sans-serif" font-size="84" font-weight="700" text-anchor="middle">MON</text><text x="207" y="200" fill="#ffb340" font-family="sans-serif" font-size="84" font-weight="700" text-anchor="middle">LOGO</text></svg>';
    essaiLogo = document.head.appendChild(document.createElement('style'));
    essaiLogo.textContent = `img.logo, .mark img { content: url("data:image/svg+xml,${encodeURIComponent(svg)}"); }`;
  });

  // Touche 6 (-) : envoie à Homey « faire sonner Essai » ; seul un flow réglé sur « Essai » réagit
  addEventListener('keydown', (e) => {
    if (e.code !== 'Digit6' || e.metaKey || e.ctrlKey || e.repeat || setup || !data || e.target.closest('input, select')) return;
    tell({ type: 'ring', person: 'Essai' });
    run({ type: 'message', title: 'Essai envoyé', text: 'Flow « faire sonner Essai »', duration: 5, essai: true });
  });

  let step = 0;
  addEventListener('keydown', (e) => {
    if (e.code !== 'Digit1' || e.metaKey || e.ctrlKey || e.repeat || setup || !data || e.target.closest('input, select')) return;
    run({ type: 'close' });
    const essais = [
      { type: 'message', title: 'La lessive est finie', text: 'Pensez à étendre le linge.', sound: 'bip-carillon', color: 'blue', duration: 20, essai: true },
      { type: 'question', id: 'essai', text: 'Fermer les volets ?', timeout: 20, essai: true },
      { type: 'alert', kind: 'water', room: 'Buanderie', essai: true },
      { type: 'mail', on: true },
      { type: 'code', code: '123456' },
      { type: 'close' },
    ];
    run(essais[step++ % essais.length]);
  });
})();

// Touche 8 (_) : essai de l'image envoyée à Homey, montrée en petit pendant quelques secondes
window.addEventListener('keydown', async (e) => {
  if (e.code !== 'Digit8' || e.metaKey || e.ctrlKey || e.repeat || e.target.closest('input, select')) return;
  document.getElementById('essai-ecran')?.remove();
  const box = document.createElement('div');
  box.id = 'essai-ecran';
  box.style.cssText = 'position:fixed;z-index:80;left:25%;top:25%;width:50%;height:50%;display:flex;align-items:center;justify-content:center;text-align:center;background:#000;color:#fff;border:3px solid #fff;border-radius:24px;overflow:hidden';
  try {
    const r = await fetch('/api/ecran', { cache: 'no-store' });
    if (!r.ok) throw new Error();
    const img = document.createElement('img');
    img.src = URL.createObjectURL(await r.blob()); img.alt = 'Image de l’écran'; img.style.cssText = 'width:100%;height:100%;object-fit:contain';
    box.append(img);
  } catch { box.textContent = 'Image de l’écran indisponible'; }
  document.body.append(box);
  setTimeout(() => box.remove(), 6000);
});
