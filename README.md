# Furana — assistente de voz com IA para desktop

**Furana** é um assistente de voz para desktop que roda sobre o [OpenCode](https://opencode.ai). Ela ouve, pensa e responde com voz, trocando de expressão facial a cada frase, e exibe gráficos, agenda, tarefas e pesquisas em um painel próprio.

> App de desktop (Electron): abre em uma janela própria, sem navegador. Você fala → o navegador transcreve → a ponte envia ao OpenCode → a resposta volta falada, com o rosto da Furana mudando a cada frase.

---

## ✨ Recursos

- **Voz bidirecional** — fala e escuta via ElevenLabs (Scribe para transcrição, TTS para respostas). Fallback para voz do navegador se a chave falhar.
- **Rosto animado** — sprites de expressão que mudam conforme o tom da resposta (alegre, determinada, nervosa, etc.).
- **Painel de atividade** — gráficos, agenda, tarefas, notas e pesquisas em tempo real.
- **Integração com Obsidian** — lê e escreve notas na pasta `Furana/` do seu cofre, nos dois sentidos.
- **Home Assistant** — controle luzes, tomadas, cenas e scripts por voz.
- **Provedores de IA** — OpenCode, Agnes AI, Cloudflare Workers AI, Gemini, OpenAI, Anthropic.
- **Wake word** — Picovoice Porcupine e sherpa-onnx (offline).
- **E-mail** — conecte contas IMAP para ler, resumir e responder e-mails.
- **Personalidades** — troque a persona ativa (Furana, assistente pessoal, etc.).
- **Atualização automática** — via GitHub Releases (electron-updater).
- **Multiplataforma** — Windows, macOS e Linux.

---

## 📋 Requisitos

- **Node.js 18+** (apenas para rodar ou gerar o instalador)
- **OpenCode** instalado (modelo gratuito, sem chave de API)
- **Chave do ElevenLabs** (`.env`) — dá a voz da Furana e também transcreve a sua fala

---

## 🚀 Rodar como app

1. Dê dois cliques em **`iniciar.bat`** (ou, no terminal, `npm install` na primeira vez e depois `npm start`).
2. Abre a janela da Furana.
3. Toque em **Acordar a Furana**. Ela começa em modo de voz.

O app inicia o `opencode serve` sozinho, dentro da pasta de trabalho dela.

---

## 📦 Gerar o instalador

### Windows
Dê dois cliques em **`gerar-instalador.bat`** (ou `npm run dist`). O instalador sai em `dist/` (`Furana Setup 0.5.0.exe`).

### macOS
```bash
npm run dist:mac
```

### Linux
```bash
npm run dist:linux   # AppImage
npm run dist:deb     # .deb
npm run dist:rpm     # .rpm
```

- O `.env` com a sua chave **entra dentro do instalador**. Não distribua o instalador para outras pessoas sem antes apagar o `.env` (ou gere uma chave só para elas).
- No app instalado, configurações e dados ficam em `%APPDATA%\Furana` (Windows) / `~/.config/Furana` (Linux).

---

## 🔄 Atualização automática

O app usa `electron-updater` com publicação no GitHub Releases. Para publicar uma nova versão:

1. Atualize a versão no `package.json`.
2. Gere o instalador: `npm run dist`.
3. Crie uma Release no GitHub com o `.exe` e o `.blockmap`.
4. Os usuários recebem a atualização automaticamente.

> **Configuração:** ajuste `build.publish.owner` no `package.json` para o seu usuário/organização do GitHub.

---

## 🛠️ Desenvolvimento

```bash
npm install
npm start        # roda o app
npm run server   # roda só o servidor (modo navegador)
npm test         # roda os testes
```

### Estrutura do projeto

```
furana/
├── main.js              # processo principal do Electron
├── server.js            # ponte HTTP (OpenCode, settings, APIs)
├── public/              # frontend (HTML, CSS, JS)
│   ├── index.html
│   ├── configuracoes2.js  # aba de configurações
│   ├── ui.css / trabalho.css / nucleo.css
│   └── ...
├── core/                # módulos do núcleo
├── tools/               # scripts auxiliares
├── build/               # ícones e recursos
├── package.json
└── README.md
```

---

## 🐛 Solução de problemas

### A Furana não conecta ao OpenCode
- **"Não encontrei o programa opencode"**: instale a versão de linha de comando (`npm i -g opencode-ai`). Se já está instalado em outro lugar, use `OPENCODE_BIN` no `.env`.
- **"O OpenCode encerrou sozinho"**: verifique `opencode.log` em `data/` ou `%APPDATA%\Furana\dados\`.
- **"Não respondeu em 60 s"**: primeiro start lento; espere e fale de novo.
- **"Está pedindo senha"**: coloque a mesma senha do OpenCode no `.env` (`OPENCODE_SERVER_PASSWORD`).
- **Porta 4096 ocupada**: a Furana escolhe outra porta sozinha.

### A aba de Configurações não carrega
Pressione `Ctrl+R` para recarregar. Se persistir, feche e abra a Furana.

### Voz não funciona
- Verifique a chave do ElevenLabs no `.env`.
- Ative as permissões **Text to Speech** e **Speech to Text** na chave.
- Sem chave, use o modo texto (ícone de teclado).

---

## 📄 Licença

Projeto privado. Todos os direitos reservados.

---

## 🤝 Contribuindo

1. Faça um fork do repositório.
2. Crie uma branch: `git checkout -b minha-feature`.
3. Commit suas mudanças: `git commit -m 'feat: minha feature'`.
4. Push: `git push origin minha-feature`.
5. Abra um Pull Request.

---

## 📞 Contato

- **Site:** https://furana.app
- **E-mail:** contato@furana.app