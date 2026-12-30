#!/bin/bash
# À lancer une fois sur le Raspberry Pi :  bash deploiement/demarrage/installer.sh
# Remplace la framboise, les textes et le bureau par l'écran « Hello », puis ouvre le portal en plein écran.
# Chaque fichier modifié est d'abord copié avec l'extension .avant-portal.
set -e
ICI="$(cd "$(dirname "$0")" && pwd)"
CMDLINE=/boot/firmware/cmdline.txt
CONFIG=/boot/firmware/config.txt
[ -f "$CMDLINE" ] || { echo "Ce script se lance sur le Raspberry Pi."; exit 1; }
[ "$(id -u)" != 0 ] || { echo "Lancez-le sans sudo, avec l'utilisateur du Pi."; exit 1; }
garder() { [ -f "$1.avant-portal" ] || sudo cp "$1" "$1.avant-portal"; }

echo "1/4  Écran de démarrage"
sudo apt-get install -y plymouth plymouth-themes curl swaybg chromium grim
sudo mkdir -p /usr/share/plymouth/themes/portal-pi
HELLO="$ICI/hello.png"
[ -f "$ICI/../../perso/demarrage.png" ] && HELLO="$ICI/../../perso/demarrage.png"
sudo cp "$ICI"/portal-pi.plymouth "$ICI"/portal-pi.script /usr/share/plymouth/themes/portal-pi/
sudo cp "$HELLO" /usr/share/plymouth/themes/portal-pi/hello.png

echo "2/4  Textes, framboise et arc-en-ciel cachés"
garder "$CMDLINE"; garder "$CONFIG"
sudo sed -i 's/console=tty1/console=tty3/' "$CMDLINE"
for mot in quiet splash plymouth.ignore-serial-consoles logo.nologo vt.global_cursor_default=0 loglevel=3; do
  grep -qw -- "$mot" "$CMDLINE" || sudo sed -i "1 s/\$/ $mot/" "$CMDLINE"
done
grep -q '^disable_splash=1' "$CONFIG" || printf '\n[all]\ndisable_splash=1\n' | sudo tee -a "$CONFIG" >/dev/null
# Écran rond Waveshare 4-DSI-TOUCH-C (autocollant au dos), sur la prise DSI1
grep -q '^dtoverlay=vc4-kms-dsi-waveshare-panel' "$CONFIG" || printf '\n[all]\ndtoverlay=vc4-kms-dsi-waveshare-panel-v2,4_0_inch_c\n' | sudo tee -a "$CONFIG" >/dev/null
sudo plymouth-set-default-theme -R portal-pi

echo "3/4  Plus de bureau ni de barre des tâches"
AUTO=/etc/xdg/labwc/autostart
if [ -f "$AUTO" ]; then garder "$AUTO"; sudo sed -i -E '/^[^#].*(wf-panel-pi|pcmanfm)/ s/^/#/' "$AUTO"; fi
sudo raspi-config nonint do_boot_behaviour B4   # ouverture de session automatique
sudo raspi-config nonint do_blanking 1          # l'écran ne s'éteint pas tout seul

echo "4/4  Portal en plein écran à l'allumage"
cp "$HELLO" "$HOME/.portal-pi-hello.png"
cat > "$HOME/.portal-pi-ecran.sh" <<'FIN'
#!/bin/sh
# fond de l'écran : le Hello, à la place du bureau, le temps que le portal réponde
swaybg -c 000000 -m fit -i "$HOME/.portal-pi-hello.png" &
until curl -s -o /dev/null http://127.0.0.1:8420; do sleep 1; done
NAV=$(command -v chromium || command -v chromium-browser)
exec "$NAV" --kiosk --autoplay-policy=no-user-gesture-required --noerrdialogs --disable-infobars \
  --password-store=basic --default-background-color=000000 "http://127.0.0.1:8420/?pi"
FIN
chmod +x "$HOME/.portal-pi-ecran.sh"
mkdir -p "$HOME/.config/labwc"
grep -qs portal-pi-ecran "$HOME/.config/labwc/autostart" || echo '"$HOME/.portal-pi-ecran.sh" &' >> "$HOME/.config/labwc/autostart"

echo "Terminé. Redémarrez avec :  sudo reboot"
