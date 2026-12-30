# Portal Pi pour Homey

Un écran de contrôle rond pour Homey Pro, à fabriquer soi-même avec un Raspberry Pi.
Lumières, ambiances, enceintes, chauffage, volets, caméras, énergie, météo et alertes.

> Projet personnel, **non officiel**, sans lien avec Athom ni Homey. Fourni tel quel, sans garantie.
>
> Gratuit pour un usage personnel et **non commercial**. Voir la [licence](LICENSE.md).

Présentation, démo et vidéo : [homeyfrancedomotique.fr](https://homeyfrancedomotique.fr/portal-pi/) (réservées aux membres du site, inscription gratuite).

## Télécharger
Bouton vert **Code** > **Download ZIP**, puis décompressez le fichier.

## Matériel
- [Raspberry Pi 4](https://www.raspberrypi.com/products/raspberry-pi-4-model-b/) (2 Go suffisent) et son [alimentation officielle](https://www.raspberrypi.com/products/type-c-power-supply/)
- Écran rond [Waveshare 4-DSI-TOUCH-C](https://www.waveshare.com/4-dsi-touch-c.htm?sku=33036), 4" 720 × 720, sur la prise DSI
- Câblage : nappe sur la prise DISPLAY, fil rouge sur la broche 2 (5 V), noir sur la broche 6 (masse), Pi débranché
- [Carte microSD](https://www.raspberrypi.com/products/sd-cards/) de 16 Go ou plus
- Une Homey Pro sur le même réseau, et un Mac pour l'installation

## 1. Préparer la carte SD
Avec **Raspberry Pi Imager** : Raspberry Pi OS 64 bits (avec bureau). Dans les réglages avant écriture :
nom de l'appareil `portalpi`, un nom d'utilisateur et un mot de passe, votre Wi-Fi, et **SSH activé**.

## 2. Personnaliser (facultatif)
Dans le dossier `perso/` : nom de la maison (`reglages.json`), logo, dessin de la maison, écran d'allumage, sons.
Tout est expliqué dans `perso/LISEZMOI.txt`.

## 3. Installer
Allumez le Pi, attendez deux minutes, puis double-cliquez `deploiement/Installer sur le Pi.command`.
Si macOS refuse de l'ouvrir : clic droit > Ouvrir, ou Réglages Système > Confidentialité et sécurité > Ouvrir quand même.
Tapez le nom d'utilisateur puis le mot de passe du Pi. Comptez quelques minutes, le Pi redémarre tout seul.

## 4. Relier la Homey
Au premier démarrage, l'écran affiche un QR code. Avec le téléphone, saisissez l'adresse IP de la Homey
et une clé API (my.homey.app > Réglages > API Keys). La clé reste sur votre Pi, dans `config.json`.

## Essayer sans rien installer
Avec Node.js sur un Mac : double-cliquez `Lancer la démo.command` (maison fictive).

## Mettre à jour
Dans les réglages du panneau, ou dans ceux de l'appli Homey : « Mises à jour ». Vous choisissez si elles se font toutes seules (la nuit, entre 3 h et 5 h) ou à la main.

- La nouvelle version vient de ce dépôt. Elle est essayée à part avant de remplacer l'ancienne.
- Vous pouvez revenir à la version précédente. Le panneau y revient seul s'il ne démarre plus.
- Votre dossier `perso/`, la clé Homey, les codes et le Wi-Fi ne sont pas touchés.

Depuis la toute première version (1.0.0), qui n'a pas cette fonction : relancez une fois « Installer sur le Pi » avec la nouvelle version, en gardant votre dossier `perso/`.

## Wi-Fi changé ou perdu
L'écran affiche « Wi-Fi perdu · Reconnecter » (aussi dans les réglages : « Changer de Wi-Fi »). Scannez les deux QR codes, puis choisissez le réseau et tapez le mot de passe sur votre téléphone. « Annuler » revient à tout moment, et si la connexion échoue, le panneau reprend l'ancien réseau.

## En cas de souci
- « portalpi.local » introuvable : vérifiez que le Pi et le Mac sont sur le même réseau.
- Écran noir : vérifiez la nappe DSI et le modèle d'écran.
- Journal du panneau sur le Pi : `journalctl -u portal-pi -e`

## L'appli Homey « Portal Pi »

Le dossier `appli-homey` contient l'appli qui relie le panneau à Homey Pro : association avec un code affiché sur le panneau, réglages, et cartes de flow (messages, questions oui/non, sons, alertes, sonnette, minuteur, pages).

Installation : sur un ordinateur avec Node.js, ouvrez `appli-homey` et lancez « Installer sur ma Homey.command » (ou `npx homey app install`). Puis dans l'app Homey : Appareils, +, Portal Pi. Il faut Homey 12.3.0 ou plus récent.

**Accès à votre Homey** : l'appli transmet au panneau un accès à votre Homey, avec les droits du propriétaire. Il passe par votre réseau local, sans chiffrement. Le panneau l'enregistre sur le Pi, sauf si vous y avez déjà saisi une clé API. N'installez le panneau que sur un réseau de confiance, et n'ouvrez aucun port de votre box vers lui.

## Contribuer
Idées, problèmes et corrections sont les bienvenus : voir [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence
Usage personnel et non commercial. Vous pouvez modifier le code pour vous et proposer vos changements ici, mais pas le republier ailleurs. Texte complet : [LICENSE.md](LICENSE.md).
