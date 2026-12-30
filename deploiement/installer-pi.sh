#!/bin/bash
# Sur le Raspberry Pi : installe le Portal Pi (Node, service, démarrage plein écran) puis redémarre.
set -e
cd "$(dirname "$0")/.."
ICI="$(pwd)"
echo "== 1/4 Node.js (quelques minutes)"
sudo apt-get update
sudo apt-get install -y nodejs npm
echo "== 2/4 Modules du panneau"
npm install --omit=dev
echo "== 3/4 Démarrage automatique du serveur"
sed -e "s|^User=pi|User=$USER|" -e "s|/home/pi/portal-pi|$ICI|" deploiement/portal-pi.service | sudo tee /etc/systemd/system/portal-pi.service >/dev/null
sed "s|'pi'|'$USER'|" deploiement/49-portal-pi-wifi.rules | sudo tee /etc/polkit-1/rules.d/49-portal-pi-wifi.rules >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable portal-pi
sudo systemctl restart portal-pi
echo "== 4/4 Écran Hello et plein écran"
bash deploiement/demarrage/installer.sh
sh "$ICI/deploiement/reglages-pi.sh"
echo "INSTALLATION REUSSIE. Le Pi redémarre."
sudo reboot
