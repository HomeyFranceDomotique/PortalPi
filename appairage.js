'use strict';
// Premier démarrage : le panneau affiche un QR code, on colle la clé Homey depuis le téléphone.
// Petit serveur à part, ouvert sur le Wi-Fi seulement pendant ce réglage, protégé par un jeton contenu dans le QR.
const http = require('http');
const crypto = require('crypto');

// Page du téléphone, dans le style des écrans du panneau
const fs = require('fs');
const logo = () => { try { return `data:image/svg+xml;base64,${fs.readFileSync(require('path').join(__dirname, 'public', 'marque.svg')).toString('base64')}`; } catch { return ''; } };
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const page = (contenu) => `<!DOCTYPE html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="color-scheme" content="dark"><title>Portal Pi</title>
<style>
*{box-sizing:border-box;margin:0}
body{background:#000;color:#fff;font:17px/1.4 -apple-system,BlinkMacSystemFont,sans-serif;min-height:100dvh;padding:calc(env(safe-area-inset-top) + 36px) 22px 32px;overflow-x:hidden}
body::after{content:'';position:fixed;right:-45%;top:4%;width:110%;aspect-ratio:1.6;background:url(${logo()}) center/contain no-repeat;opacity:.08;pointer-events:none}
main{position:relative;z-index:1;max-width:26em;margin:0 auto}
header{display:flex;align-items:center;gap:12px;font-weight:700;font-size:19px}header img{width:44px}
h1{font-size:40px;line-height:1.05;letter-spacing:-.02em;margin:34px 0 10px}
.sous{color:#a1a1a6;margin-bottom:26px}
label{display:block;font-size:13px;font-weight:600;color:#a1a1a6;margin:0 0 6px 4px}
input{width:100%;font:inherit;color:#fff;background:#1c1c1e;border:1px solid #2c2c2e;border-radius:16px;padding:16px;margin-bottom:18px}
input:focus{outline:2px solid #6fd35a;border-color:transparent}
button{width:100%;font:inherit;font-weight:700;color:#fff;border:0;border-radius:99px;padding:17px;margin-top:6px;background:linear-gradient(90deg,#0f9bb0,#6fd35a)}
.note{color:#8e8e93;font-size:14px;margin-top:18px;text-align:center}
.reseau{display:block;margin:0 0 8px}.reseau input{position:absolute;opacity:0;width:1px;height:1px}
.reseau span{display:block;padding:15px 16px;border-radius:16px;background:#1c1c1e;border:2px solid #2c2c2e;font-size:17px;color:#fff}
.reseau input:checked+span{border-color:#6fd35a}.reseau small{color:#8e8e93}
.second{background:#1c1c1e;margin:0 0 18px}
.erreur{color:#ff7a4a;font-weight:600;margin-bottom:16px}
</style><body><main><header><img src="${logo()}" alt="">Portal Pi</header>${contenu}</main>`;
const message = (titre, texte) => page(`<h1>${titre}</h1><p class="sous">${texte}</p>`);
const form = (adresse, erreur = '') => page(`<h1>Connecter<br>votre maison</h1><p class="sous">Collez votre clé API Homey : le panneau se connecte tout seul.</p>${erreur && `<p class="erreur">${erreur}</p>`}
<form method="post"><label for="a">Adresse IP de la Homey</label><input id="a" name="address" value="${esc(adresse)}" placeholder="192.168.1.20" required autocapitalize="off" autocorrect="off">
<label for="t">Clé API</label><input id="t" name="token" type="password" placeholder="Collez la clé ici" required autocomplete="off">
<button>Connecter</button></form><p class="note">La clé se crée sur my.homey.app, dans Paramètres puis Clés API.</p>`);
const wifiForm = ({ reseaux, actuel, erreur }) => page(`<h1>Connexion<br>au Wi-Fi</h1><p class="sous">Choisissez votre réseau. Vous pouvez changer d’avis tant que vous n’avez pas validé.</p>${erreur ? `<p class="erreur">${esc(erreur)}</p>` : ''}
<form method="post"><input type="hidden" name="rechercher" value="1"><button class="second">Rechercher les réseaux</button></form>
<form method="post">${reseaux.map((r) => `<label class="reseau"><input type="radio" name="ssid" value="${esc(r)}"${r === actuel ? ' checked' : ''}><span>${esc(r)}${r === actuel ? ' <small>actuel</small>' : ''}</span></label>`).join('') || '<p class="erreur">Aucun réseau trouvé. Touchez « Rechercher les réseaux ».</p>'}
<label for="n" style="margin-top:18px">Autre réseau (nom à taper)</label><input id="n" name="autre" placeholder="Seulement s’il n’est pas dans la liste" autocapitalize="off" autocorrect="off" maxlength="32">
<label for="p" style="margin-top:18px">Mot de passe</label><input id="p" name="password" type="password" placeholder="Vide : réseau ouvert ou déjà connu" autocomplete="off">
<button>Connecter le panneau</button></form>`);

// recherche en cours : le téléphone perd le réseau du panneau quelques secondes, la page revient toute seule
const recherche = () => page(`<h1>Recherche…</h1><p class="sous">Le panneau coupe son réseau une vingtaine de secondes. Si la page ne revient pas, reconnectez le téléphone au Wi-Fi « Portal Pi ».</p>
<script>const essayer=async()=>{try{await fetch(location.href,{cache:'no-store',signal:AbortSignal.timeout(3000)});return location.replace(location.href)}catch(e){}setTimeout(essayer,2000)};setTimeout(essayer,15000)</script>`);

// Page de fin, sur le téléphone
const fini = (jeton, titre, texte) => message(titre, texte);

module.exports = ({ port, addresses, save }) => {
  let pret = false, fermeture = null, lecture = { t: 0, on: false, at: 0 }; // pret : réglé, la page ne sert plus qu'à la vidéo
  let server = null, jeton = '', essai = false, wifi = null; // wifi : { reseaux, actuel, erreur, join } pendant le choix du réseau
  const fermer = () => { pret = false; clearTimeout(fermeture); if (server) { server.close(); server = null; } };
  const stop = () => { if (!pret) fermer(); }; // après le réglage, la vidéo reste disponible 10 minutes
  async function handle(req, res) {
    const html = (code, body) => { res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }); res.end(body); };
    if (req.url === `/${jeton}/etat`) {
      const age = (Date.now() - lecture.at) / 1000, on = lecture.on && age < 3;
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ on, t: on ? lecture.t + age : 0 }));
    }
    if (req.url !== `/${jeton}`) return html(404, message('Presque !', 'Scannez le QR code affiché sur le panneau.'));
    if (pret) return html(200, fini(jeton, 'C’est prêt', 'Votre Portal Pi est connecté.'));
    if (req.method !== 'POST') return html(200, wifi ? wifiForm(wifi) : form(''));
    let raw = '';
    for await (const chunk of req) { raw += chunk; if (raw.length > 4000) return html(413, message('Oups', 'Texte trop long.')); }
    const body = new URLSearchParams(raw);
    if (wifi && body.has('rechercher')) {
      html(200, recherche());
      const { rechercher } = wifi;
      return void setTimeout(() => Promise.resolve(rechercher()).catch((e) => console.log(e.message)), 1500);
    }
    if (wifi) {
      // on répond avant de couper le réseau du panneau
      const autre = String(body.get('autre') || '').trim().slice(0, 32);
      const ssid = autre || String(body.get('ssid') || ''), password = String(body.get('password') || '');
      if (!ssid || (!autre && !wifi.reseaux.includes(ssid))) return html(400, wifiForm({ ...wifi, erreur: 'Choisissez un réseau.' }));
      html(200, message('Connexion…', 'Regardez le panneau. Si la connexion échoue, il reprend l’ancien réseau puis affiche un nouveau QR code.'));
      const { join } = wifi;
      return void setTimeout(() => join(ssid, password, !!autre), 1500);
    }
    const address = String(body.get('address') || '').trim(), token = String(body.get('token') || '').trim();
    if (essai) return html(200, fini(jeton, 'Essai réussi', 'Rien n’a été enregistré.'));
    try { await save(address, token); } catch { return html(400, form(address, 'Connexion impossible : vérifie l’adresse et la clé.')); }
    pret = true;
    fermeture = setTimeout(fermer, 10 * 60 * 1000);
    html(200, fini(jeton, 'C’est prêt', 'Votre Portal Pi est connecté.'));
  }
  return {
    stop,
    lecture(t, on) { lecture = { t, on, at: Date.now() }; }, // position de la vidéo sur le panneau
    // renvoie le QR code à afficher ; test = true : rien n'est enregistré
    async start(test, reseau = null) {
      if (pret) fermer(); // nouveau réglage : on repart de zéro
      wifi = reseau;
      const ip = addresses()[0] || (test && '127.0.0.1');
      if (!ip) throw new Error('Pas de Wi-Fi');
      essai = test;
      if (!server) {
        jeton = crypto.randomBytes(16).toString('hex');
        const s = server = http.createServer((req, res) => handle(req, res).catch(() => res.end()));
        await new Promise((ok, ko) => { s.once('error', (e) => { server = null; ko(e); }); s.listen(port, '0.0.0.0', ok); });
      }
      const url = `http://${ip}:${port}/${jeton}`;
      // l'adresse en clair n'est donnée qu'en essai, pour ouvrir la page depuis le panneau
      return { svg: await require('qrcode').toString(url, { type: 'svg', margin: 2 }), ...(test ? { url: `http://127.0.0.1:${port}/${jeton}` } : {}) };
    },
  };
};
