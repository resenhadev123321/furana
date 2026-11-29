#!/usr/bin/env bash
# Furana — instalador para Linux (Zorin/Ubuntu, Bazzite/Fedora, Arch)
# Uso: bash instalar-linux.sh
set -e
VERDE='\033[0;32m'; AMARELO='\033[1;33m'; VERMELHO='\033[0;31m'; SEM='\033[0m'
ok()  { echo -e "${VERDE}✔ $*${SEM}"; }
aviso(){ echo -e "${AMARELO}⚠ $*${SEM}"; }
erro(){ echo -e "${VERMELHO}✗ $*${SEM}"; exit 1; }

echo ""
echo "  ╔═══════════════════════════════╗"
echo "  ║   Furana — Instalador Linux   ║"
echo "  ╚═══════════════════════════════╝"
echo ""

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

# --- Node.js ---
# Primeiro tenta o PATH; depois instalações locais comuns (nvm, fnm, volta, ~/.local).
achar_node() {
  command -v node &>/dev/null && return 0
  for d in "$HOME/.local/opt/node/bin" "$HOME/.local/bin" \
           "$HOME"/.nvm/versions/node/*/bin "$HOME/.volta/bin" "$HOME"/.local/share/fnm/node-versions/*/installation/bin; do
    if [ -x "$d/node" ]; then PATH="$d:$PATH"; export PATH; return 0; fi
  done
  return 1
}

if ! achar_node; then
  aviso "Node.js não encontrado. Instalando sem precisar de sudo em ~/.local/opt/node..."
  case "$(uname -m)" in
    x86_64|amd64) ARQ=linux-x64 ;;
    aarch64|arm64) ARQ=linux-arm64 ;;
    *) erro "Arquitetura $(uname -m) não suportada pelo instalador automático. Instale o Node.js 18+ manualmente." ;;
  esac
  NODE_VER="v22.20.0"
  URL="https://nodejs.org/dist/$NODE_VER/node-$NODE_VER-$ARQ.tar.xz"
  mkdir -p "$HOME/.local/opt" "$HOME/.local/bin" "$HOME/.local/opt/node-download"
  if command -v curl &>/dev/null; then curl -fL --progress-bar -o "$HOME/.local/opt/node-download/node.tar.xz" "$URL"
  elif command -v wget &>/dev/null; then wget -O "$HOME/.local/opt/node-download/node.tar.xz" "$URL"
  else erro "Preciso de curl ou wget para baixar o Node.js. Instale um deles e rode de novo."; fi
  tar -xJf "$HOME/.local/opt/node-download/node.tar.xz" -C "$HOME/.local/opt"
  rm -rf "$HOME/.local/opt/node-download"
  ln -sfn "$HOME/.local/opt/node-$NODE_VER-$ARQ" "$HOME/.local/opt/node"
  for b in node npm npx corepack; do
    [ -e "$HOME/.local/opt/node/bin/$b" ] && ln -sf "$HOME/.local/opt/node/bin/$b" "$HOME/.local/bin/$b"
  done
  case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) PATH="$HOME/.local/bin:$PATH"; export PATH ;; esac
  hash -r
  achar_node || erro "A instalação do Node.js falhou. Instale manualmente (versão 18+) e rode de novo."
  ok "Node.js instalado em ~/.local/opt/node"
fi

if ! node -e "process.exit(+process.version.slice(1).split('.')[0] < 18 ? 1 : 0)"; then
  erro "Node.js $(node --version) detectado. Versão 18+ é necessária."
fi
ok "Node.js $(node --version) ($(command -v node))"

# --- npm ---
if ! command -v npm &>/dev/null; then
  erro "npm não encontrado. Instale junto com o Node.js."
fi
ok "npm $(npm --version)"

# --- OpenCode ---
OC_BIN=""
for c in opencode-cli opencode; do
  if command -v "$c" &>/dev/null; then OC_BIN=$(command -v "$c"); break; fi
done
if [ -z "$OC_BIN" ] && [ -x /opt/OpenCode/resources/opencode-cli ]; then OC_BIN=/opt/OpenCode/resources/opencode-cli; fi
if [ -z "$OC_BIN" ]; then
  aviso "OpenCode não encontrado. Instalando via npm (sem sudo, em ~/.local)..."
  npm install -g --prefix "$HOME/.local" opencode-ai --no-audit --no-fund \
    || erro "Falhou ao instalar o OpenCode. Tente: sudo npm install -g opencode-ai"
  case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) PATH="$HOME/.local/bin:$PATH"; export PATH ;; esac
  hash -r
  if command -v opencode &>/dev/null || command -v opencode-cli &>/dev/null; then
    ok "OpenCode instalado em ~/.local/bin."
  else
    aviso "O OpenCode foi instalado, mas o comando ainda não aparece no PATH. A Furana também procura em ~/.local/bin."
  fi
else
  ok "OpenCode encontrado: $OC_BIN"
fi

# --- Dependências do projeto ---
echo ""
echo "Instalando dependências npm do projeto Furana..."
npm install --no-audit --no-fund
ok "Dependências instaladas."

# Uma pasta copiada do Windows traz o Electron do Windows (electron.exe). Troca pelo binário do Linux.
if [ -f "node_modules/electron/path.txt" ] && [ "$(cat node_modules/electron/path.txt)" != "electron" ]; then
  aviso "Trocando o Electron do Windows pelo do Linux..."
  rm -rf node_modules/electron
  npm install --no-audit --no-fund
fi
if [ ! -x "node_modules/electron/dist/electron" ]; then
  aviso "Baixando o Electron para Linux..."
  rm -rf node_modules/electron
  npm install --no-audit --no-fund || erro "Não consegui instalar o Electron para Linux."
fi
ok "Electron para Linux: $(node_modules/.bin/electron --version 2>/dev/null || echo instalado)"

# --- .env ---
if [ ! -f ".env" ]; then
  cp .env.example .env
  ok "Arquivo .env criado a partir do .env.example"
  aviso "Edite o arquivo .env com suas chaves de API antes de usar a Furana."
else
  ok "Arquivo .env já existe."
fi

# --- Permissões de microfone/webcam ---
echo ""
echo "Verificando microfone e webcam..."
if command -v pipewire &>/dev/null; then
  ok "PipeWire detectado (o Electron usa o microfone automaticamente)."
elif command -v pulseaudio &>/dev/null; then
  ok "PulseAudio detectado."
fi
if ! groups | grep -qw "audio" 2>/dev/null; then
  aviso "Seu usuário não está no grupo 'audio'. Se o microfone não funcionar:"
  echo "  sudo usermod -aG audio \$USER   (depois faça logout/login)"
fi
if ls /dev/video* &>/dev/null; then
  ok "Webcam detectada: $(ls /dev/video* | head -1)"
  if ! groups | grep -qw "video" 2>/dev/null; then
    aviso "Seu usuário não está no grupo 'video'. Se a webcam não funcionar:"
    echo "  sudo usermod -aG video \$USER   (depois faça logout/login)"
  fi
else
  aviso "Nenhuma webcam em /dev/video* (a Furana funciona sem ela)."
fi
# Wayland: a lista de "apps abertos" do celular só vê janelas via XWayland. Avisa se faltar o xprop.
if [ "${XDG_SESSION_TYPE:-}" = "wayland" ] || [ -n "${WAYLAND_DISPLAY:-}" ]; then
  command -v xprop &>/dev/null && ok "Wayland detectado (lista de janelas via XWayland/xprop)." \
    || aviso "Wayland detectado sem xprop; a lista de apps abertos pode ficar vazia. Instale x11-utils."
fi

# --- Atalho no menu ---
chmod +x "$SCRIPT_DIR/furana.sh" 2>/dev/null || true
DESKTOP_FILE="$HOME/.local/share/applications/furana.desktop"
mkdir -p "$HOME/.local/share/applications"
cat > "$DESKTOP_FILE" << EOF
[Desktop Entry]
Name=Furana
Comment=Assistente de voz com IA
Exec="$SCRIPT_DIR/furana.sh"
Path=$SCRIPT_DIR
Icon=$SCRIPT_DIR/build/icon.png
Terminal=false
Type=Application
Categories=Utility;
StartupWMClass=furana
EOF
chmod +x "$DESKTOP_FILE"
command -v update-desktop-database &>/dev/null && update-desktop-database "$HOME/.local/share/applications" &>/dev/null || true
ok "Atalho criado em: $DESKTOP_FILE"

# --- Resultado ---
echo ""
echo -e "${VERDE}╔══════════════════════════════════════════╗"
echo "║  Furana está pronta para rodar no Linux! ║"
echo -e "╚══════════════════════════════════════════╝${SEM}"
echo ""
echo "Para iniciar a Furana, rode:"
echo "  \"$SCRIPT_DIR/furana.sh\""
echo "  (ou procure por Furana no menu de aplicativos)"
echo ""
echo "Para gerar o AppImage de distribuição:"
echo "  cd \"$SCRIPT_DIR\" && npm run dist:linux"
echo ""
