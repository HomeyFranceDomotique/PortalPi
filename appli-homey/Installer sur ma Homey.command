#!/bin/bash
# Installe l'appli « Portal Pi » sur votre Homey. La connexion au compte Homey se fait dans le navigateur.
cd "$(dirname "$0")"
command -v npx >/dev/null || { echo "Installez d'abord Node.js : https://nodejs.org"; exit 1; }
npx --yes homey login && npx --yes homey select && npx --yes homey app install
echo
echo "Ensuite, dans l'app Homey : Appareils, +, Portal Pi."
