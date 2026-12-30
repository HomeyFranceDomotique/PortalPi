#!/bin/bash
# Envoie le dossier Portal Pi sur le Raspberry Pi "portalpi" et l'installe.
# Aucun fichier secret n'est envoyé (clé Homey, codes, Wi-Fi).
cd "$(dirname "$0")/.."
read -r -p "Nom d'utilisateur choisi pour le Pi : " NOM
PRISE="/tmp/portal-ssh-$$"
OPT=(-o StrictHostKeyChecking=accept-new -o ControlMaster=auto -o "ControlPath=$PRISE" -o ControlPersist=600)
{
  set -e -o pipefail
  echo "Tape le mot de passe du Pi quand il est demandé (rien ne s'affiche, c'est normal)."
  COPYFILE_DISABLE=1 tar --exclude '.DS_Store' -czf - \
    server.js appairage.js wifi.js powerwall.js pont.js maj.js maj-depot.json package.json package-lock.json README.md public perso deploiement \
    | ssh "${OPT[@]}" "$NOM@portalpi.local" 'mkdir -p portal-pi && tar -xzf - -C portal-pi && test -f portal-pi/deploiement/installer-pi.sh'
  echo "Dossier envoyé. Installation..."
  ssh -t "${OPT[@]}" "$NOM@portalpi.local" 'bash portal-pi/deploiement/installer-pi.sh'
} 2>&1 | tee /tmp/pi-installation.txt
echo
echo "Fini. Tu peux fermer cette fenêtre."
