#!/bin/bash
# Double-clic sur Mac : démarre le panneau et ouvre une fenêtre carrée
cd "$(dirname "$0")" || exit 1
[ -d node_modules ] || npm install --no-audit --no-fund || exit 1
# ferme l'ancien panneau s'il tourne encore (sinon le nouveau ne peut pas démarrer)
for p in $(lsof -ti tcp:8420 -sTCP:LISTEN 2>/dev/null); do ps -p "$p" -o command= | grep -q "server.js" && kill "$p" && sleep 1; done
( sleep 1
  URL="http://127.0.0.1:8420"
  if [ -d "/Applications/Google Chrome.app" ]; then
    open -na "Google Chrome" --args --app="$URL" --autoplay-policy=no-user-gesture-required --window-size=720,748 --user-data-dir="$HOME/.panneau-maison"
  else
    open "$URL"
  fi ) &
node server.js
