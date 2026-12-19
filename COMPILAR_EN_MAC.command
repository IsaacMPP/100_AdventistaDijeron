#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
echo "======================================================"
echo "  Compilando 100 Adventistas Dijeron v4.0 para macOS"
echo "======================================================"
if ! command -v npm >/dev/null 2>&1; then
  echo "ERROR: Instala Node.js (https://nodejs.org) primero para compilar el .dmg en Mac."
  read -r -p "Presiona Enter para salir..." _
  exit 1
fi
npm install
npm test
npm run dist:mac
echo ""
echo "Listo. Los instaladores .dmg y .zip quedaron en la carpeta dist/"
open dist
read -r -p "Presiona Enter para cerrar..." _
