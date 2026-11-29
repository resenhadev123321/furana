#!/usr/bin/env bash
# Furana — inicia o app no Linux. É este script que o atalho do menu chama.
set -u
DIR="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
cd "$DIR" || exit 1

# Node.js: PATH normal, ~/.local/bin ou a instalação local feita pelo instalar-linux.sh
if ! command -v node >/dev/null 2>&1; then
  for d in "$HOME/.local/opt/node/bin" "$HOME/.local/bin"; do
    if [ -x "$d/node" ]; then PATH="$d:$PATH"; export PATH; break; fi
  done
fi
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js não encontrado. Rode:  bash \"$DIR/instalar-linux.sh\"" >&2
  exit 1
fi

# Primeira execução (ou pasta copiada do Windows, sem o Electron do Linux)
if [ ! -x "node_modules/electron/dist/electron" ]; then
  echo "Instalando dependências (só na primeira vez)..."
  npm install --no-audit --no-fund || exit 1
fi

exec npm start
