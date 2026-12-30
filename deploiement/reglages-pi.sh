#!/bin/sh
# Réglages du Pi, à relancer sans risque : luminosité de l'écran et aucune fenêtre surgissante
cd "$(dirname "$0")" || exit 1
sudo cp 99-portal-backlight.rules /etc/udev/rules.d/
sudo usermod -aG video "$USER"
# Chromium : pas de traduction, pas de notifications, pas de mot de passe proposé
sudo mkdir -p /etc/chromium/policies/managed
sudo tee /etc/chromium/policies/managed/portal-pi.json >/dev/null <<'FIN'
{ "TranslateEnabled": false, "DefaultNotificationsSetting": 2, "DefaultGeolocationSetting": 2,
  "DefaultPopupsSetting": 2, "PasswordManagerEnabled": false, "DefaultBrowserSettingEnabled": false }
FIN
# Pas de flèche de souris à l'écran (écran tactile) : un thème de curseur transparent
python3 - <<'FIN'
import os, struct
base = os.path.expanduser('~/.icons/invisible')
os.makedirs(base + '/cursors', exist_ok=True)
# image Xcursor d'un seul point transparent
data = struct.pack('<4s3I', b'Xcur', 16, 0x10000, 1) + struct.pack('<3I', 0xfffd0002, 24, 28) + struct.pack('<9I', 36, 0xfffd0002, 24, 1, 1, 1, 0, 0, 0) + struct.pack('<I', 0)
for nom in ('default', 'left_ptr', 'arrow', 'top_left_arrow', 'pointer', 'hand1', 'hand2', 'grab', 'grabbing', 'text', 'xterm', 'watch', 'wait', 'progress', 'left_ptr_watch', 'ns-resize', 'not-allowed'):
    open(base + '/cursors/' + nom, 'wb').write(data)
open(base + '/index.theme', 'w').write('[Icon Theme]\nName=invisible\n')
env = os.path.expanduser('~/.config/labwc/environment')
os.makedirs(os.path.dirname(env), exist_ok=True)
lignes = open(env).read().splitlines() if os.path.exists(env) else []
lignes = [l for l in lignes if not l.startswith(('XCURSOR_THEME=', 'XCURSOR_SIZE='))]
open(env, 'w').write('\n'.join(lignes + ['XCURSOR_THEME=invisible', 'XCURSOR_SIZE=24']) + '\n')
print('CURSEUR: invisible')
FIN
ECRAN="$HOME/.portal-pi-ecran.sh"
if [ -f "$ECRAN" ] && ! grep -q 'disable-features=Translate' "$ECRAN"; then
  sed -i 's/--kiosk /--kiosk --lang=fr --disable-features=Translate --disable-notifications --no-first-run --disable-session-crashed-bubble --check-for-update-interval=31536000 /' "$ECRAN"
fi
grep -c 'disable-features=Translate' "$ECRAN"
ls -l /sys/class/backlight/*/brightness
# mot de passe Wi-Fi lisible par le panneau ? (seul le résultat est écrit, jamais le mot de passe)
NOM_WIFI=$(nmcli -t -f NAME,TYPE connection show --active | grep ':802-11-wireless$' | head -1 | cut -d: -f1)
PSK=$(nmcli -s -g 802-11-wireless-security.psk connection show "$NOM_WIFI" 2>/dev/null)
if [ -z "$PSK" ]; then echo "WIFI: mot de passe non lisible"; elif echo "$PSK" | grep -qiE '^[0-9a-f]{64}$'; then echo "WIFI: mot de passe chiffré"; else echo "WIFI: mot de passe lisible"; fi
id

# L'appli Homey « Portal Pi » trouve le panneau toute seule sur le réseau
printf '%s\n' '<?xml version="1.0" standalone="no"?>' '<!DOCTYPE service-group SYSTEM "avahi-service.dtd">' \
  '<service-group><name replace-wildcards="yes">Portal Pi %h</name><service><type>_portalpi._tcp</type><port>8423</port></service></service-group>' \
  | sudo tee /etc/avahi/services/portalpi.service >/dev/null || echo "Découverte automatique non installée (l'adresse reste affichée sur le panneau)"
