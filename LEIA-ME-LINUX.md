# Furana no Linux (Zorin/Ubuntu, Bazzite/Fedora, Arch)

## Instalação rápida (sem sudo para o Node.js)

```bash
# 1. Copie/clone a pasta furana para o seu Linux
# 2. No terminal, dentro da pasta:
bash instalar-linux.sh
```

O instalador faz tudo sozinho:

- instala o **Node.js 22** em `~/.local/opt/node` caso não exista (não precisa de sudo);
- instala as dependências do projeto;
- **troca o Electron do Windows pelo do Linux** (se a pasta veio de um PC com Windows);
- instala o **OpenCode** em `~/.local` se ele não estiver presente;
- cria o atalho **Furana** no menu de aplicativos.

## Executar

```bash
./furana.sh
```

Ou procure **Furana** no menu de aplicativos. O atalho usa exatamente esse script, então funciona mesmo quando o Node.js foi instalado em `~/.local` e não aparece no PATH dos apps gráficos.

## Pré-requisitos do sistema (só se o Electron reclamar de bibliotecas)

Zorin/Ubuntu:

```bash
sudo apt install libnss3 libatk-bridge2.0-0t64 libgtk-3-0t64 libgbm1 libasound2t64 x11-utils
```

Fedora/Bazzite:

```bash
sudo dnf install nss atk at-spi2-atk gtk3 mesa-libgbm alsa-lib xprop
```

> `x11-utils`/`xprop` é opcional: só serve para a lista de "apps abertos" do celular.

## Gerar AppImage / .deb / .rpm (distribuição)

```bash
npm run dist:linux     # AppImage (não precisa de ferramentas extras)
npm run dist:deb       # .deb — precisa de: sudo apt install binutils
npm run dist:rpm       # .rpm — precisa de: sudo apt install rpm
```

Os arquivos saem em `dist/`. Para executar o AppImage:

```bash
chmod +x dist/Furana-*.AppImage
./dist/Furana-*.AppImage
```

Se o AppImage reclamar de FUSE:

```bash
sudo apt install libfuse2        # Ubuntu/Zorin
# ou rode com: ./Furana-*.AppImage --no-sandbox
```

## Microfone e webcam

O Bazzite/Zorin usam **PipeWire** (ou PulseAudio) — o Electron detecta automaticamente via WebRTC. Se não funcionar:

```bash
# Ver se o PipeWire está rodando
systemctl --user status pipewire

# Entrar nos grupos de áudio e vídeo (depois faça logout/login)
sudo usermod -aG audio,video $USER
```

## OpenCode no Linux

O instalador tenta `npm install -g --prefix ~/.local opencode-ai`. A Furana procura o OpenCode no PATH e também em:

- `~/.local/bin`, `~/.opencode/bin`, `~/.bun/bin`, `~/.npm-global/bin`, `~/.volta/bin`, `~/.nvm/...`
- `/opt/OpenCode/resources` (instalador oficial do app de janela)
- `/usr/local/bin`, `/usr/bin`, `/snap/bin`, Flatpak

Se ainda assim não achar: menu **Furana → Localizar o OpenCode…** e aponte o executável `opencode` ou `opencode-cli`.

## Limitação do Wayland (lista de apps do celular)

No Wayland, o sistema não permite que um programa liste as janelas de outros. A lista **"apps abertos"** do Stream Deck mostra apenas janelas via **XWayland** (Chrome/Electron e a maioria dos apps X11), enumeradas com `xprop`.

Se a lista aparecer vazia:

- instale `x11-utils` (`sudo apt install x11-utils`);
- ou entre na sessão **"Zorin Desktop on Xorg"** / **"GNOME on Xorg"** na tela de login — aí a lista fica completa, como no Windows.

Abrir e fechar apps pelo celular continua funcionando nos dois casos.

## Estrutura de pastas

Em desenvolvimento (`./furana.sh`), a Furana usa a própria pasta do projeto (`data/`, `.env`).

Instalada como AppImage/.deb/.rpm:

```
~/.config/furana/             → configurações, .env, opencode.json
~/.config/furana/workspace/   → pasta de trabalho do OpenCode
~/.config/furana/dados/       → furana.json (agenda, tarefas, histórico)
~/.config/furana/furana-app.log → log de erros
```

## Problemas comuns

| Problema | Solução |
|---------|---------|
| "Node.js não encontrado" ao abrir pelo menu | Rode `bash instalar-linux.sh` (o atalho passa a usar `~/.local/opt/node`) |
| Janela em branco / Electron não abre | Instale as bibliotecas da seção acima e veja `~/.config/furana/furana-app.log` |
| "OpenCode não encontrado" | Menu Furana → "Localizar o OpenCode…" |
| Microfone sem sinal | `sudo usermod -aG audio $USER` + logout |
| Webcam não abre | `sudo usermod -aG video $USER` + logout |
| AppImage não executa | `chmod +x Furana-*.AppImage` + `libfuse2` |
| Lista de apps do celular vazia | Wayland: instale `x11-utils` ou use a sessão Xorg |
| Porta 3741 ocupada | Feche outra Furana ou defina `FURANA_PORT` |

## O que foi ajustado para Linux

- `instalar-linux.sh` instala o Node.js sem sudo e conserta uma pasta `node_modules` vinda do Windows;
- `furana.sh` é o inicializador usado pelo atalho do menu;
- `server.js` lista janelas no Linux via `xprop`/XWayland e migra automaticamente os atalhos de apps do Windows (`notepad.exe`, `calc.exe` etc.) para os equivalentes Linux;
- `server.js` reconhece o OpenCode instalado em `/opt/OpenCode` e abre o app de janela oficial quando existir;
- `achar-opencode.js` procura também em `/opt/OpenCode`;
- `main.js` habilita a captura de tela via PipeWire no Wayland.
