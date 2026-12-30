'use strict';
// Mises à jour depuis GitHub. Le numéro de version est celui de package.json.
// Rien de personnel n'est touché : perso/, la clé Homey, les codes et le Wi-Fi restent en place.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');

const FICHIERS = ['server.js', 'appairage.js', 'wifi.js', 'powerwall.js', 'pont.js', 'maj.js', 'maj-depot.json',
  'package.json', 'package-lock.json', 'README.md', 'public', 'deploiement'];
const lire = (f, sinon) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return sinon; } };
const copier = (de, vers) => {
  fs.mkdirSync(vers, { recursive: true });
  for (const n of FICHIERS) {
    if (!fs.existsSync(path.join(de, n))) continue;
    fs.cpSync(path.join(de, n), path.join(vers, n), { recursive: true, force: true });
  }
};
const plusRecente = (a, b) => {
  const [x, y] = [a, b].map((v) => String(v).split('.').map(Number));
  for (let i = 0; i < 3; i += 1) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
};
const commande = (cmd, args, cwd) => new Promise((ok, non) => execFile(cmd, args, { cwd, timeout: 6e5 }, (e, _o, err) => (e ? non(new Error(String(err || e.message).slice(0, 200))) : ok())));

module.exports = (dir) => {
  const etatFile = path.join(dir, '.maj.json');
  const sauvegarde = path.join(dir, '.sauvegarde-maj');
  const etat = { auto: false, ignore: '', essai: null, erreur: '', ...lire(etatFile, {}) };
  const noter = () => fs.writeFileSync(etatFile, JSON.stringify(etat));
  const version = lire(path.join(dir, 'package.json'), {}).version || '0';
  let dispo = '', occupe = false;

  // adresses GitHub ; PORTAL_MAJ_URL sert aux essais
  function adresses() {
    const { depot, branche = 'main' } = lire(path.join(dir, 'maj-depot.json'), {});
    const essai = process.env.PORTAL_MAJ_URL;
    if (essai) return { paquet: `${essai}/package.json`, archive: `${essai}/portal.tar.gz` };
    if (!/^[\w.-]+\/[\w.-]+$/.test(depot || '')) return null;
    return { paquet: `https://raw.githubusercontent.com/${depot}/${branche}/package.json`, archive: `https://codeload.github.com/${depot}/tar.gz/refs/heads/${branche}` };
  }
  async function telecharger(url) {
    const r = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(60000) });
    if (!r.ok) throw new Error(`GitHub répond ${r.status}`);
    return Buffer.from(await r.arrayBuffer());
  }
  const statut = () => ({ version, dispo: dispo && plusRecente(dispo, version) ? dispo : '', auto: etat.auto, choisi: !!etat.choisi, relie: !!adresses(),
    ancienne: lire(path.join(sauvegarde, 'package.json'), {}).version || '', occupe, erreur: etat.erreur });

  async function verifier() {
    const a = adresses();
    if (!a) return statut();
    try { dispo = JSON.parse(await telecharger(a.paquet)).version || ''; etat.erreur = ''; } catch { etat.erreur = 'Vérification impossible (Internet ?)'; }
    noter();
    return statut();
  }

  // la nouvelle version démarre-t-elle vraiment ? essai en mode démo, à part, avant de remplacer quoi que ce soit
  async function demarre(tmp) {
    const port = 18900 + Math.floor(Math.random() * 80);
    const env = { ...process.env, PANNEAU_DEMO: '1', PORT: String(port), PORTAL_ESSAI: '1' };
    delete env.INVOCATION_ID; delete env.PORTAL_MAJ_URL;
    const enfant = spawn(process.execPath, ['server.js'], { cwd: tmp, env, stdio: 'ignore' });
    try {
      for (let i = 0; i < 40; i += 1) {
        await new Promise((ok) => setTimeout(ok, 500));
        if (enfant.exitCode !== null) break;
        try {
          const [page, data] = await Promise.all(['/', '/api/state'].map((p) => fetch(`http://127.0.0.1:${port}${p}`)));
          if (page.ok && data.ok) return true;
        } catch { /* pas encore prêt */ }
      }
      return false;
    } finally { enfant.kill(); }
  }

  const redemarrer = () => { if (process.env.INVOCATION_ID) setTimeout(() => process.exit(0), 800); }; // le service relance le panneau

  async function installer() {
    const a = adresses();
    if (!a || occupe) return statut();
    occupe = true;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-maj-'));
    try {
      const archive = path.join(tmp, 'maj.tar.gz');
      fs.writeFileSync(archive, await telecharger(a.archive));
      const neuf = path.join(tmp, 'neuf');
      fs.mkdirSync(neuf);
      await commande('tar', ['-xzf', archive, '-C', neuf, '--strip-components=1'], tmp);
      const paquet = lire(path.join(neuf, 'package.json'), {});
      if (!fs.existsSync(path.join(neuf, 'server.js')) || !plusRecente(paquet.version, version)) throw new Error('Version reçue incorrecte');
      const modules = JSON.stringify(paquet.dependencies) !== JSON.stringify(lire(path.join(dir, 'package.json'), {}).dependencies);
      if (modules) await commande('npm', ['install', '--omit=dev'], neuf);
      else fs.symlinkSync(path.join(dir, 'node_modules'), path.join(neuf, 'node_modules'));
      if (!await demarre(neuf)) throw new Error('La nouvelle version ne démarre pas : rien n’a été changé');
      fs.rmSync(sauvegarde, { recursive: true, force: true });
      copier(dir, sauvegarde);
      if (modules) {
        if (fs.existsSync(path.join(dir, 'node_modules'))) fs.cpSync(path.join(dir, 'node_modules'), path.join(sauvegarde, 'node_modules'), { recursive: true, verbatimSymlinks: true });
        fs.cpSync(path.join(neuf, 'node_modules'), path.join(dir, 'node_modules'), { recursive: true, force: true, verbatimSymlinks: true });
      }
      etat.essai = 0; etat.erreur = ''; etat.ignore = ''; noter();
      copier(neuf, dir);
      redemarrer();
      return { ...statut(), installe: paquet.version };
    } catch (e) {
      etat.erreur = e.message; noter();
      return statut();
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
      occupe = false;
    }
  }

  function revenir() {
    if (occupe || !fs.existsSync(path.join(sauvegarde, 'server.js'))) return statut();
    etat.ignore = version; etat.essai = null; noter(); // la mise à jour automatique ne la remettra pas
    copier(sauvegarde, dir);
    if (fs.existsSync(path.join(sauvegarde, 'node_modules'))) fs.cpSync(path.join(sauvegarde, 'node_modules'), path.join(dir, 'node_modules'), { recursive: true, force: true, verbatimSymlinks: true });
    redemarrer();
    return { ...statut(), installe: statut().ancienne };
  }

  // au démarrage : trois démarrages ratés après une mise à jour, et l'ancienne version revient seule
  function surveiller() {
    if (process.env.PORTAL_ESSAI) return;
    if (etat.essai !== null) {
      etat.essai += 1; noter();
      if (etat.essai > 3) { revenir(); return; }
      setTimeout(() => { etat.essai = null; noter(); }, 60000).unref();
    }
    const passage = async () => {
      await verifier();
      const heure = new Date().getHours();
      // automatique : la nuit seulement, pour ne pas couper l'écran pendant qu'on s'en sert
      if (etat.auto && heure >= 3 && heure < 5 && statut().dispo && dispo !== etat.ignore) await installer();
    };
    setTimeout(passage, 120000).unref();
    setInterval(passage, 3600000).unref();
  }

  return { statut, verifier, installer, revenir, surveiller, version,
    auto(oui) { etat.auto = !!oui; etat.choisi = true; noter(); return statut(); } };
};
