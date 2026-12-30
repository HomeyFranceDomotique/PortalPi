'use strict';
// Réglages « Mises à jour ». Touche 3 (") : essai de l'affichage, rien n'est installé.
(() => {
  const titre = el('h2', {}, 'Mises à jour'), info = el('p', { class: 'maj-info' }, '');
  const auto = el('button', { class: 'restart wifi' }), agir = el('button', { class: 'restart wifi' }), retour = el('button', { class: 'restart wifi' });
  let s = { version: '' }, essai = -1, sur = 0;
  const ESSAIS = [
    { version: '1.1.0', relie: true, auto: false, dispo: '', ancienne: '1.0.0' },
    { version: '1.1.0', relie: true, auto: false, dispo: '1.2.0', ancienne: '1.0.0' },
    { version: '1.1.0', relie: true, auto: true, dispo: '1.2.0', ancienne: '1.0.0', occupe: true },
    { version: '1.1.0', relie: true, auto: true, dispo: '', erreur: 'La nouvelle version ne démarre pas : rien n’a été changé' },
  ];
  function dessiner() {
    info.textContent = !s.relie ? `Version ${s.version} · pas encore reliées à GitHub`
      : s.erreur || (s.occupe ? 'Installation…' : s.dispo ? `Version ${s.version} · la ${s.dispo} est disponible` : `Version ${s.version} · à jour`);
    auto.textContent = `Automatique : ${s.auto ? 'oui' : 'non'}`;
    agir.textContent = s.occupe ? 'Patientez…' : s.dispo ? `Installer la ${s.dispo}` : 'Vérifier';
    retour.textContent = `Revenir à la ${s.ancienne}`;
    auto.hidden = agir.hidden = !s.relie; agir.disabled = !!s.occupe;
    retour.hidden = !s.ancienne || s.occupe;
  }
  async function appeler(body) {
    if (essai >= 0) return; // pendant l'essai, les boutons ne font rien
    try {
      const r = await fetch('/api/maj', body ? { method: 'POST', headers: { 'x-panneau': '1' }, body: JSON.stringify(body) } : undefined);
      if (!r.ok) return;
      s = await r.json(); dessiner();
      if (s.installe) { // on recharge quand le panneau répond de nouveau
        const back = async () => { try { if ((await fetch('/', { cache: 'no-store' })).ok) return location.reload(); } catch { /* pas encore */ } setTimeout(back, 1000); };
        setTimeout(back, 4000);
      }
    } catch { /* le panneau redémarre */ }
  }
  auto.onclick = () => appeler({ action: 'auto', auto: !s.auto });
  agir.onclick = () => { if (!s.dispo) return appeler({ action: 'verifier' }); s = { ...s, occupe: true }; dessiner(); appeler({ action: 'installer' }); };
  retour.onclick = () => {
    if (Date.now() - sur > 4000) { sur = Date.now(); retour.textContent = 'Toucher encore'; setTimeout(dessiner, 4000); return; }
    appeler({ action: 'revenir' });
  };
  window.majEssai = () => essai >= 0;
  window.majSection = () => { appeler(); dessiner(); return [titre, info, auto, agir, retour]; };
  addEventListener('keydown', (e) => {
    if (e.code !== 'Digit3' || e.metaKey || e.ctrlKey || e.repeat || setup || !data || e.target.closest('input, select')) return;
    essai = essai + 1 >= ESSAIS.length ? -1 : essai + 1;
    if (essai >= 0) { s = ESSAIS[essai]; dessiner(); } else appeler();
    tab = 'settings'; $('panel').classList.remove('idle', 'from-home'); awake(); render();
    setTimeout(() => info.scrollIntoView({ block: 'center' }), 200);
  });
})();
