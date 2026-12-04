// Furana — app de desktop (Electron). Abre a interface numa janela própria; a ponte (server.js) roda dentro do app.
const { app, BrowserWindow, Menu, shell, session, desktopCapturer, dialog, systemPreferences, clipboard, ipcMain, screen, globalShortcut } = require('electron');
const path = require('path'), fs = require('fs'), net = require('net');
const { execFile } = require('child_process');
let autoUpdater = null;
try { ({ autoUpdater } = require('electron-updater')); } catch (e) { console.warn('autoUpdater não disponível:', e.message); }
let tor = null;
try { tor = require('./tor.js'); } catch (e) { console.warn('Tor não disponível:', e.message); }

const PORT = +process.env.FURANA_PORT || 3741; // porta fixa: o navegador interno guarda as preferências por endereço
const ORIGEM = `http://127.0.0.1:${PORT}`;
let win = null, islandWin = null, ponte = null, pastaConfig = __dirname, saindoApp = false, micAtalhoAtual = '';

// Registro de inicialização (userData/furana-app.log): se o app não abrir, o motivo fica aqui.
const arqLog = () => path.join(app.getPath('userData'), 'furana-app.log');
const reg = (...a) => { try { fs.mkdirSync(path.dirname(arqLog()), { recursive: true }); fs.appendFileSync(arqLog(), `${new Date().toISOString()} ${a.map(x => x?.stack || x).join(' ')}\n`); } catch {} };
const falha = (titulo, e) => { reg(titulo, e); try { dialog.showErrorBox('Furana', `${titulo}\n\n${e?.message || e}\n\nDetalhes em:\n${arqLog()}`); } catch {} };
process.on('uncaughtException', e => falha('Erro inesperado no app.', e));
process.on('unhandledRejection', e => reg('Promessa rejeitada (ignorada):', e));
let abrirLink = null; // abre links no navegador (definido na inicialização)

// A ponte escuta em 0.0.0.0 (o celular precisa alcançá-la). No Windows, tentar "bindar" 127.0.0.1:PORTA
// dá certo mesmo com 0.0.0.0:PORTA ocupada — por isso o teste é de conexão, não de bind.
const portaEmUso = p => new Promise(ok => {
  const s = net.connect(p, '127.0.0.1');
  const fim = v => { try { s.destroy(); } catch {} ok(v); };
  s.setTimeout(500);
  s.once('connect', () => fim(true));
  s.once('error', () => fim(false));
  s.once('timeout', () => fim(false));
});
const esperarPorta = async () => {
  for (let i = 0; i < 80; i++) { if (await portaEmUso(PORT)) return true; await new Promise(r => setTimeout(r, 250)); }
  return false;
};

function sanitizarOpencodeJson(arq) {
  if (process.platform !== 'win32') return;
  try {
    const cfg = JSON.parse(fs.readFileSync(arq, 'utf8'));
    let mudou = false;
    if (cfg.mcp && typeof cfg.mcp === 'object') {
      for (const [k, v] of Object.entries(cfg.mcp)) {
        if (v && Array.isArray(v.command) && v.command.some(c => typeof c === 'string' && c.startsWith('/home/'))) {
          v.enabled = false;
          mudou = true;
        }
      }
    }
    if (mudou) fs.writeFileSync(arq, JSON.stringify(cfg, null, 2));
  } catch {}
}

// Instalado: configurações, dados e a pasta de trabalho do OpenCode ficam na pasta do usuário (o app em si é somente leitura).
// Em desenvolvimento (npm start): usa a própria pasta do projeto, como o "node server.js".
function preparar() {
  process.env.FURANA_PORT = String(PORT);
  // Embutido (Windows): coloca node.exe e opencode.exe no PATH do processo antes de subir a ponte
  const depsBase = app.isPackaged ? path.join(process.resourcesPath, 'deps') : path.join(__dirname, 'build', 'win-deps');
  const extrasPath = [path.join(depsBase, 'opencode'), path.join(depsBase, 'node')].filter(d => { try { return fs.existsSync(d); } catch { return false; } });
  if (extrasPath.length) process.env.PATH = extrasPath.join(path.delimiter) + path.delimiter + (process.env.PATH || '');
  if (!app.isPackaged) return;
  const base = app.getPath('userData'), work = path.join(base, 'workspace'), marca = path.join(work, '.versao');
  fs.mkdirSync(work, { recursive: true });
  const novaVersao = !fs.existsSync(marca) || fs.readFileSync(marca, 'utf8') !== app.getVersion();
  if (novaVersao || !fs.existsSync(path.join(work, 'persona.md'))) fs.copyFileSync(path.join(__dirname, 'persona.md'), path.join(work, 'persona.md'));
  const ocWork = path.join(work, 'opencode.json');
  if (!fs.existsSync(ocWork)) fs.copyFileSync(path.join(__dirname, 'opencode.json'), ocWork); // você pode editar (GitHub, etc.)
  sanitizarOpencodeJson(ocWork);
  fs.writeFileSync(marca, app.getVersion());
  const env = path.join(base, '.env'), semente = path.join(process.resourcesPath, '.env');
  if (!fs.existsSync(env)) {
    const origem = [semente, path.join(process.resourcesPath, '.env.example'), path.join(__dirname, '.env.example')].find(p => { try { return fs.existsSync(p); } catch { return false; } });
    try { if (origem) fs.copyFileSync(origem, env); else fs.writeFileSync(env, '# Furana: configure suas chaves em Configurações\n'); }
    catch { fs.writeFileSync(env, '# Furana: configure suas chaves em Configurações\n'); }
  }
  process.env.FURANA_ENV_DIR ||= base;
  process.env.FURANA_DIR ||= work;
  process.env.FURANA_DATA ||= path.join(base, 'dados', 'furana.json');
  pastaConfig = base;
}

// Relatório do que está (ou não) funcionando: copia para a área de transferência e salva em userData/diagnostico-app.txt
async function diagnostico() {
  let texto;
  try { texto = (await (await fetch(`${ORIGEM}/api/diagnostico`, { signal: AbortSignal.timeout(180000) })).json()).texto; }
  catch (e) { texto = `A ponte local da Furana não respondeu (${e.message}).\nÉ por isso que nada funciona: veja ${arqLog()}.`; }
  try { clipboard.writeText(texto); fs.writeFileSync(path.join(app.getPath('userData'), 'diagnostico-app.txt'), texto); } catch {}
  reg('Diagnóstico gerado.\n' + texto);
  await dialog.showMessageBox(win || undefined, { type: 'info', title: 'Furana — diagnóstico', message: 'Relatório copiado. Cole na conversa com quem está te ajudando (Ctrl+V).', detail: texto.slice(0, 3000) });
}

// Grava/atualiza uma linha CHAVE=valor no .env (sem mexer nas outras linhas)
function salvarEnv(chave, valor) {
  const f = path.join(process.env.FURANA_ENV_DIR || __dirname, '.env');
  let t = ''; try { t = fs.readFileSync(f, 'utf8'); } catch {}
  const linha = `${chave}=${valor}`, re = new RegExp(`^\\s*${chave}\\s*=.*$`, 'm');
  t = re.test(t) ? t.replace(re, () => linha) : t + (t && !t.endsWith('\n') ? '\n' : '') + linha + '\n';
  fs.writeFileSync(f, t);
}
// O usuário aponta o programa do OpenCode. Se escolher o app de janela (OpenCode.exe), usamos o "opencode-cli" que fica ao lado dele.
async function localizarOpenCode() {
  const win32 = process.platform === 'win32';
  const r = await dialog.showOpenDialog(win || undefined, {
    title: win32 ? 'Localize o programa do OpenCode (opencode.exe, opencode-cli.exe ou opencode.cmd)' : 'Localize o executável do OpenCode (opencode ou opencode-cli)',
    properties: ['openFile'],
    filters: win32 ? [{ name: 'Programa', extensions: ['exe', 'cmd', 'bat'] }, { name: 'Todos', extensions: ['*'] }] : [{ name: 'Executável', extensions: ['*'] }]
  });
  if (r.canceled || !r.filePaths[0]) return;
  let f = r.filePaths[0];
  const dir = path.dirname(f);
  for (const sub of ['.', 'resources']) for (const n of ['opencode-cli.exe', 'opencode-cli']) { const c = path.join(dir, sub, n); if (fs.existsSync(c)) { f = c; break; } }
  salvarEnv('OPENCODE_BIN', f); process.env.OPENCODE_BIN = f; reg('OpenCode localizado manualmente:', f);
  const ok = await ponte?.garantir();
  const est = ponte?.estadoOpenCode() || {};
  dialog.showMessageBox(win || undefined, ok ? { type: 'info', title: 'Furana', message: 'Pronto! O OpenCode foi encontrado e iniciado.', detail: f }
    : { type: 'warning', title: 'Furana', message: 'Salvei o caminho, mas o OpenCode não iniciou.', detail: est.falha || 'Veja o arquivo opencode.log na pasta de dados.' });
}

// Escolher manualmente o cofre do Obsidian (a Furana já tenta achar sozinha; isto é para quando ele não é encontrado ou você tem vários)
async function escolherCofre() {  const r = await dialog.showOpenDialog(win || undefined, { title: 'Escolha a pasta do seu cofre do Obsidian', properties: ['openDirectory'] });
  if (r.canceled || !r.filePaths[0]) return;
  const f = r.filePaths[0];
  salvarEnv('OBSIDIAN_VAULT', f); process.env.OBSIDIAN_VAULT = f; reg('Cofre do Obsidian escolhido:', f);
  const ok = ponte?.obsidianReconectar(), est = ponte?.obsidianEstado() || {};
  dialog.showMessageBox(win || undefined, ok ? { type: 'info', title: 'Furana', message: 'Obsidian conectado!', detail: `${f}\nAs notas, tarefas e a agenda da Furana ficam na pasta "${est.pasta}" dentro do cofre.` }
    : { type: 'warning', title: 'Furana', message: 'Não consegui conectar a essa pasta.', detail: est.erro || 'Confira se a pasta existe e se você pode escrever nela.' });
}

function permissoes() {
  const ses = session.defaultSession, ok = new Set(['media', 'notifications', 'fullscreen', 'display-capture', 'clipboard-sanitized-write']);
  const meu = u => String(u || '').startsWith(ORIGEM);
  ses.setPermissionRequestHandler((wc, perm, cb, det) => cb(ok.has(perm) && meu(det?.requestingUrl || wc.getURL())));
  ses.setPermissionCheckHandler((wc, perm, origem) => ok.has(perm) && meu(origem || wc?.getURL()));
  // "compartilhar tela" do menu da Furana: entrega a tela principal sem janela de escolha
  ses.setDisplayMediaRequestHandler((req, cb) => {
    desktopCapturer.getSources({ types: ['screen'] }).then(s => (s[0] ? cb({ video: s[0] }) : cb({}))).catch(() => cb({}));
  });
}

function menu() {
  const abrir = u => /^https?:/.test(u) && shell.openExternal(u);
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Furana', submenu: [
      { label: 'Abrir pasta de configuração (.env, persona, opencode.json)', click: () => shell.openPath(pastaConfig) },
      { label: 'Diagnóstico (copiar relatório)', click: () => diagnostico().catch(e => falha('Não consegui gerar o diagnóstico.', e)) },
      { label: 'Localizar o OpenCode…', click: () => localizarOpenCode().catch(e => falha('Não consegui configurar o OpenCode.', e)) },
      { label: 'Escolher o cofre do Obsidian…', click: () => escolherCofre().catch(e => falha('Não consegui configurar o Obsidian.', e)) },
      { type: 'separator' },
      { label: 'Cadastrar meu rosto…', click: () => win?.loadURL(ORIGEM + '/enroll.html') },
      { label: 'Resetar senha e rosto…', click: async () => {
        const r = await dialog.showMessageBox(win || undefined, {
          type: 'question', title: 'Furana', buttons: ['Resetar agora', 'Cancelar'], defaultId: 1, cancelId: 1,
          message: 'Resetar a senha e o rosto cadastrados?',
          detail: 'Na próxima tela você poderá criar uma nova senha e cadastrar o rosto novamente.',
        });
        if (r.response !== 0 || !win || win.isDestroyed()) return;
        try { await win.webContents.executeJavaScript("localStorage.removeItem('furana_auth_v1');"); } catch {}
        win.loadURL(ORIGEM + '/lock.html');
      } },
      { label: 'Abrir God\'s Eye View (Globo 3D)', click: () => abrirGlobo() },
      { label: 'Mostrar/ocultar Barra Superior (Island Bar)', click: () => { if (islandWin && !islandWin.isDestroyed()) islandWin.close(); else criarIslandBar(); } },
      { label: 'Bloquear agora', click: () => win?.loadURL(ORIGEM + '/lock.html') },
      { type: 'separator' },
      { label: 'Recarregar', accelerator: 'CmdOrCtrl+R', click: () => win?.reload() },
      { label: 'Tela cheia', accelerator: 'F11', role: 'togglefullscreen' },
      { label: 'Ferramentas do desenvolvedor', accelerator: 'F12', click: () => win?.webContents.toggleDevTools() },
      { type: 'separator' }, { label: 'Sair', role: 'quit' }] },
    { label: 'Editar', submenu: [{ role: 'undo', label: 'Desfazer' }, { role: 'redo', label: 'Refazer' }, { type: 'separator' },
      { role: 'cut', label: 'Recortar' }, { role: 'copy', label: 'Copiar' }, { role: 'paste', label: 'Colar' }, { role: 'selectAll', label: 'Selecionar tudo' }] },
  ]));
  return abrir;
}

// Abre o God's Eye View (Olho de Deus). Mantém loopback local direto e roteia tráfego externo pelo Tor quando pronto.
async function abrirGlobo() {
  const u = `http://127.0.0.1:${process.env.FURANA_GLOBE_PORT || 4173}`;
  const ses = session.fromPartition('persist:globo-tor');
  let torAtivo = false;
  try {
    if (tor && tor.torPronto) torAtivo = await tor.torPronto();
    if (!torAtivo && tor && tor.garantirTor) tor.garantirTor().catch(() => {});
  } catch {}
  try {
    await ses.setProxy(torAtivo
      ? { proxyRules: 'socks5://127.0.0.1:9050', proxyBypassRules: '127.0.0.1,localhost,<local>' }
      : { mode: 'direct' });
  } catch {}
  const w = new BrowserWindow({
    width: 1280, height: 820, title: 'God\'s Eye View', backgroundColor: '#07070a', autoHideMenuBar: true,
    icon: path.join(__dirname, 'build', 'furana-icon.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, session: ses }
  });
  w.loadURL(u);
  return w;
}

function lerSettingFurana(chave, padrao = false) {
  try {
    const base = process.env.FURANA_DATA ? path.dirname(process.env.FURANA_DATA) : path.join(__dirname, 'data');
    const f = path.join(base, 'settings.json');
    const s = JSON.parse(fs.readFileSync(f, 'utf8'));
    return s && s[chave] !== undefined ? s[chave] : padrao;
  } catch { return padrao; }
}

const ISLAND_MAX_W = 560, ISLAND_MAX_H = 400;
let islandCurW = 142, islandCurH = 50;
function islandBarAtiva() {
  const cfg = lerSettingFurana('islandBar', { ativa: true });
  return !cfg || cfg.ativa !== false;
}
function janelaPrincipalEmFrente() {
  return Boolean(win && !win.isDestroyed() && win.isVisible() && !win.isMinimized() && win.isFocused());
}
function calcularBoundsIsland(posicao = 'centro') {
  const wa = screen.getPrimaryDisplay().workArea;
  const w = process.platform === 'linux' ? Math.min(ISLAND_MAX_W, Math.max(138, islandCurW + 20)) : ISLAND_MAX_W;
  const h = process.platform === 'linux' ? Math.min(ISLAND_MAX_H, Math.max(46, islandCurH + 16)) : ISLAND_MAX_H;
  let x = Math.round(wa.x + (wa.width - w) / 2);
  if (posicao === 'esquerda') x = wa.x + 16;
  else if (posicao === 'direita') x = wa.x + wa.width - w - 16;
  const y = wa.y + 4;
  return { x, y, width: w, height: h };
}
function sincronizarVisibilidadeIsland() {
  if (!islandWin || islandWin.isDestroyed()) return;
  if (!islandBarAtiva() || janelaPrincipalEmFrente()) {
    try { if (islandWin.isVisible()) islandWin.hide(); } catch {}
  } else {
    try {
      const cfg = lerSettingFurana('islandBar', { posicao: 'centro', sempreNoTopo: true }) || {};
      const topo = cfg.sempreNoTopo !== false;
      try { islandWin.setAlwaysOnTop(topo, topo ? 'screen-saver' : 'normal', 1); } catch {}
      try { islandWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch {}
      if (!islandWin.isVisible()) islandWin.showInactive();
      if (topo) try { islandWin.moveTop(); } catch {}
      posicionarIsland(cfg.posicao || 'centro');
    } catch {}
  }
}
let _syncIslandT = null;
function agendarSyncIsland(ms = 90) {
  clearTimeout(_syncIslandT);
  _syncIslandT = setTimeout(sincronizarVisibilidadeIsland, ms);
}
function posicionarIsland(posicao = 'centro') {
  if (!islandWin || islandWin.isDestroyed()) return;
  try {
    const b = calcularBoundsIsland(posicao);
    if (process.platform === 'linux') islandWin.setBounds(b, false);
    else islandWin.setPosition(b.x, b.y, false);
  } catch {}
}

function criarIslandBar() {
  if (islandWin && !islandWin.isDestroyed()) { sincronizarVisibilidadeIsland(); return islandWin; }
  const cfg = Object.assign({ ativa: true, posicao: 'centro', estilo: 'vidro', sempreNoTopo: true }, lerSettingFurana('islandBar', {}) || {});
  const topo = cfg.sempreNoTopo !== false;
  const b = calcularBoundsIsland(cfg.posicao);
  islandWin = new BrowserWindow({
    width: b.width,
    height: b.height,
    x: b.x,
    y: b.y,
    show: false,
    frame: false,
    transparent: true,
    resizable: process.platform === 'linux',
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: topo,
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      preload: path.join(__dirname, 'preload-island.js'),
    },
  });
  try { islandWin.setAlwaysOnTop(topo, topo ? 'screen-saver' : 'normal', 1); } catch {}
  try { islandWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch {}
  if (process.platform !== 'linux') {
    try { islandWin.setIgnoreMouseEvents(true, { forward: true }); } catch {}
  }
  posicionarIsland(cfg.posicao);
  islandWin.webContents.setWindowOpenHandler(({ url }) => { if (abrirLink) abrirLink(url); return { action: 'deny' }; });
  islandWin.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(ORIGEM)) { e.preventDefault(); if (abrirLink) abrirLink(url); } });
  islandWin.on('closed', () => { islandWin = null; });
  islandWin.webContents.once('did-finish-load', () => sincronizarVisibilidadeIsland());
  islandWin.loadURL(ORIGEM + '/island.html');
  reg('Barra Superior (Island Bar) criada.');
  return islandWin;
}

function atualizarIsland(payload = {}) {
  const cfg = payload.islandBar || null;
  if (cfg && cfg.ativa === false) {
    try { if (islandWin && !islandWin.isDestroyed()) islandWin.close(); } catch {}
    return;
  }
  if (!islandWin || islandWin.isDestroyed()) {
    if (cfg && cfg.ativa === true) {
      const w = criarIslandBar();
      w?.webContents.once('did-finish-load', () => {
        try { w.webContents.send('island:sync', payload); } catch {}
        sincronizarVisibilidadeIsland();
      });
    }
    return;
  }
  if (cfg) {
    if (cfg.sempreNoTopo !== undefined) {
      const topo = cfg.sempreNoTopo !== false;
      try { islandWin.setAlwaysOnTop(topo, topo ? 'floating' : 'normal'); } catch {}
    }
    if (cfg.posicao) posicionarIsland(cfg.posicao);
  }
  try { islandWin.webContents.send('island:sync', payload); } catch {}
  if ((payload.furanaReply || payload.notify) && !janelaPrincipalEmFrente() && islandBarAtiva()) {
    try {
      const cfgAtual = lerSettingFurana('islandBar', { posicao: 'centro', sempreNoTopo: true }) || {};
      const topo = cfgAtual.sempreNoTopo !== false;
      try { islandWin.setAlwaysOnTop(topo, topo ? 'screen-saver' : 'normal', 1); } catch {}
      if (!islandWin.isVisible()) islandWin.showInactive();
      if (topo) try { islandWin.moveTop(); } catch {}
      posicionarIsland(cfgAtual.posicao || 'centro');
    } catch {}
  } else {
    sincronizarVisibilidadeIsland();
  }
}

ipcMain.on('island:mouse', (_e, ignore) => {
  if (process.platform === 'linux') return;
  try { if (islandWin && !islandWin.isDestroyed()) islandWin.setIgnoreMouseEvents(Boolean(ignore), { forward: true }); } catch {}
});

ipcMain.on('island:size', (_e, w, h) => {
  islandCurW = Math.max(100, Math.min(ISLAND_MAX_W, Number(w) || 122));
  islandCurH = Math.max(30, Math.min(ISLAND_MAX_H, Number(h) || 34));
  if (process.platform === 'linux' && islandWin && !islandWin.isDestroyed()) {
    const cfg = lerSettingFurana('islandBar', { posicao: 'centro' }) || {};
    posicionarIsland(cfg.posicao || 'centro');
  }
});

function janela(abrir, ocultar = false) {
  win = new BrowserWindow({
    width: 1360, height: 860, minWidth: 980, minHeight: 640, backgroundColor: '#0b0b10', title: 'Furana', autoHideMenuBar: true,
    show: !ocultar,
    icon: path.join(__dirname, 'build', 'furana-icon.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true,
      autoplayPolicy: 'no-user-gesture-required', // a Furana fala sem precisar de clique
      backgroundThrottling: false },              // lembretes e avisos continuam funcionando com a janela minimizada
  });
  win.webContents.setWindowOpenHandler(({ url }) => { abrir(url); return { action: 'deny' }; }); // links de fontes abrem no navegador
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(ORIGEM)) { e.preventDefault(); abrir(url); } });
  win.on('close', e => {
    if (!saindoApp && islandBarAtiva()) {
      e.preventDefault();
      win.hide();
      sincronizarVisibilidadeIsland();
    }
  });
  win.on('focus', () => agendarSyncIsland(40));
  win.on('show', () => agendarSyncIsland(40));
  win.on('restore', () => agendarSyncIsland(80));
  win.on('minimize', () => agendarSyncIsland(90));
  win.on('hide', () => agendarSyncIsland(40));
  win.on('blur', () => agendarSyncIsland(90));
  win.on('closed', () => { win = null; if (saindoApp) { try { if (islandWin && !islandWin.isDestroyed()) islandWin.close(); } catch {} } else { sincronizarVisibilidadeIsland(); } });
  win.webContents.on('did-fail-load', (_e, cod, desc, url, principal) => {
    if (!principal) return;
    reg('A janela não carregou', url, cod, desc);
    setTimeout(() => { if (win && !win.isDestroyed()) win.loadURL(ORIGEM + '/lock.html'); }, 1500);
  });
  win.webContents.on('did-finish-load', () => { reg('Janela carregada:', win?.webContents.getURL()); });
  win.webContents.on('render-process-gone', (_e, d) => {
    reg('Processo da janela caiu:', JSON.stringify(d));
    try {
      const flag = path.join(app.getPath('userData'), 'gpu-fallback.flag');
      if (d?.reason !== 'clean-exit' && !fs.existsSync(flag)) {
        fs.writeFileSync(flag, '1');
        app.relaunch();
        app.exit(0);
        return;
      }
    } catch {}
    setTimeout(() => { if (win && !win.isDestroyed()) win.loadURL(ORIGEM + '/lock.html'); }, 1000);
  });
  win.loadURL(ORIGEM + '/lock.html');
}

if (!app.requestSingleInstanceLock()) { reg('Já existe uma Furana aberta; esta cópia vai fechar.'); app.quit(); }
else {
  // Evita tela cinza no Windows por falha de GPU/occlusão/sandbox de GPU
  try {
    const gpuFlag = path.join(app.getPath('userData'), 'gpu-fallback.flag');
    if (fs.existsSync(gpuFlag)) app.disableHardwareAcceleration();
  } catch {}
  if (process.platform === 'win32') {
    app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
    app.commandLine.appendSwitch('disable-gpu-sandbox');
  }
  // Linux: captura de tela pelo PipeWire (Wayland). Em X11 o Chromium ignora a opção.
  if (process.platform === 'linux') app.commandLine.appendSwitch('enable-features', 'WebRTCPipeWireCapturer');
  app.on('child-process-gone', (_e, d) => {
    if (d?.type === 'GPU') {
      reg('Processo GPU caiu:', JSON.stringify(d));
      try {
        const flag = path.join(app.getPath('userData'), 'gpu-fallback.flag');
        if (!fs.existsSync(flag)) {
          fs.writeFileSync(flag, '1');
          app.relaunch();
          app.exit(0);
        }
      } catch {}
    }
  });
  app.on('second-instance', () => {
    reg('Segunda abertura detectada.');
    if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); sincronizarVisibilidadeIsland(); }
    else if (abrirLink) janela(abrirLink); // a Furana já estava rodando, mas sem janela: abre uma
  });
  if (process.platform === 'win32') app.setAppUserModelId('com.furana.assistente'); // notificações Windows
  app.whenReady().then(async () => {
    reg('Iniciando Furana', app.getVersion(), process.platform, 'empacotado=' + app.isPackaged);
    try {
      if (await portaEmUso(PORT)) {
        dialog.showErrorBox('Furana', `A porta ${PORT} está em uso por outro programa.\nFeche-o ou defina FURANA_PORT com outra porta.`);
        return app.quit();
      }
      try { preparar(); } catch (e) { dialog.showErrorBox('Furana', 'Não consegui preparar as pastas do app:\n' + e.message); return app.quit(); }
      if (process.platform === 'darwin') systemPreferences.askForMediaAccess('microphone').catch(() => {});
      // No Linux (Bazzite/Fedora): a permissão de microfone é concedida pelo PipeWire/PulseAudio do sistema
      if (process.platform === 'linux') {
        // Alguns headsets USB (ex.: Fuxi-H3) expõem Mic,0 e Mic,1 no ALSA e o PipeWire deixa Mic,0 em 0% (silêncio total).
        execFile('bash', ['-c', "for c in /proc/asound/card*; do [ -d \"$c\" ] || continue; id=$(basename \"$c\" | sed 's/card//'); amixer -c \"$id\" get 'Mic',0 2>/dev/null | grep -q '\\[0%\\]' && amixer -c \"$id\" get 'Mic',1 >/dev/null 2>&1 && amixer -c \"$id\" set 'Mic',0 100% cap >/dev/null 2>&1; done"], () => {});
      }
      permissoes();
      reg('Pastas prontas; iniciando a ponte.');
      global.furanaClipboardWrite = (texto) => {
        clipboard.writeText(String(texto ?? ''));
        return true;
      };
      global.furanaScreenshot = async () => {
        const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1920, height: 1080 } });
        if (!sources || !sources.length) throw new Error('sem tela disponível');
        const jpg = sources[0].thumbnail.toJPEG(84);
        return 'data:image/jpeg;base64,' + jpg.toString('base64');
      };
      ponte = require('./server.js'); // sobe a ponte e, se preciso, o OpenCode
      const abrir = abrirLink = menu();
      if (!(await esperarPorta())) { reg(`A ponte local não abriu a porta ${PORT}.`); dialog.showErrorBox('Furana', `A ponte local não iniciou (porta ${PORT}).`); return app.quit(); }
      const iniciarOculto = !!lerSettingFurana('iniciarEmSegundoPlano', false);
      const abrirJanelaAoIniciar = lerSettingFurana('abrirJanelaAoIniciar', true);
      if (abrirJanelaAoIniciar) { app.setLoginItemSettings({ openAtLogin: true, openAsHidden: false }); }
      else if (iniciarOculto) { app.setLoginItemSettings({ openAtLogin: true, openAsHidden: true }); }
      else { app.setLoginItemSettings({ openAtLogin: false }); }
      const ocultar = !abrirJanelaAoIniciar && iniciarOculto;
      janela(abrir, ocultar); reg('Janela criada' + (ocultar ? ' (em segundo plano)' : '') + '.');
      const cfgIsland = lerSettingFurana('islandBar', { ativa: true, posicao: 'centro', estilo: 'vidro', sempreNoTopo: true });
      if (!cfgIsland || cfgIsland.ativa !== false) criarIslandBar();
      screen.on('display-metrics-changed', () => {
        const atual = lerSettingFurana('islandBar', { posicao: 'centro' }) || {};
        posicionarIsland(atual.posicao || 'centro');
      });
      // Atualização automática via GitHub
      try {
        autoUpdater.autoDownload = true;
        autoUpdater.autoInstallOnAppQuit = true;
        autoUpdater.on('update-available', (info) => { reg('Atualização disponível:', info.version); if (win) win.webContents.send('update-available', info); });
        autoUpdater.on('update-downloaded', (info) => { reg('Atualização baixada:', info.version); if (win) win.webContents.send('update-downloaded', info); dialog.showMessageBox(win, { type: 'info', title: 'Furana', message: 'Nova versão baixada. Reinicie para aplicar.', buttons: ['Reiniciar agora', 'Depois'] }).then(r => { if (r.response === 0) autoUpdater.quitAndInstall(); }); });
        autoUpdater.on('error', (e) => { reg('Erro na atualização:', e.message); });
        autoUpdater.checkForUpdates().catch(e => reg('checkForUpdates falhou:', e.message));
        // verifica a cada 4 horas
        setInterval(() => { autoUpdater.checkForUpdates().catch(() => {}); }, 4 * 60 * 60 * 1000);
      } catch (e) { reg('autoUpdater não disponível:', e.message); }
      // Ações que o Stream Deck (celular) dispara no PC.
      try {
        ponte.configurarAcoes({
          abrirJanela: () => {
            if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
            else { janela(abrir); }
            sincronizarVisibilidadeIsland();
          },
          abrirExterno: u => shell.openExternal(u),
          abrirCaminho: p => shell.openPath(p),
          abrirGlobo: () => abrirGlobo(),
          atualizarIsland: payload => atualizarIsland(payload),
          atualizarAtalhoMic: atalho => registrarAtalhoMic(atalho),
          sairApp: () => { saindoApp = true; app.quit(); },
        });
      } catch (e) { reg('Não configurei as ações do Stream Deck:', e); }
function acceleratorParaGnome(acc) {
  if (!acc) return '';
  const parts = String(acc).split('+').map(s => s.trim()).filter(Boolean);
  if (!parts.length) return '';
  const mods = [];
  let key = '';
  for (const p of parts) {
    if (/^(CommandOrControl|Ctrl|Control)$/i.test(p)) mods.push('<Primary>');
    else if (/^Alt$/i.test(p)) mods.push('<Alt>');
    else if (/^Shift$/i.test(p)) mods.push('<Shift>');
    else if (/^Super|Meta$/i.test(p)) mods.push('<Super>');
    else key = p.length === 1 ? p.toLowerCase() : p;
  }
  return key ? mods.join('') + key : '';
}

function sincronizarAtalhoGnome(acc) {
  if (process.platform !== 'linux' || !process.env.WAYLAND_DISPLAY) return;
  const gnomeBase = 'org.gnome.settings-daemon.plugins.media-keys';
  const furanaPath = '/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/furana-mic/';
  const binding = acceleratorParaGnome(acc);
  execFile('gsettings', ['get', gnomeBase, 'custom-keybindings'], (err, stdout) => {
    if (err) return;
    let lista = [];
    try { lista = JSON.parse(String(stdout || '[]').replace(/'/g, '"').replace(/^@as\s+/, '')); } catch {}
    if (!Array.isArray(lista)) lista = [];
    if (!binding) {
      const nova = lista.filter(x => x !== furanaPath);
      const val = nova.length ? '[' + nova.map(x => `'${x}'`).join(', ') + ']' : '@as []';
      execFile('gsettings', ['set', gnomeBase, 'custom-keybindings', val], () => {});
      return;
    }
    if (!lista.includes(furanaPath)) {
      const nova = [...lista, furanaPath];
      const val = '[' + nova.map(x => `'${x}'`).join(', ') + ']';
      execFile('gsettings', ['set', gnomeBase, 'custom-keybindings', val], () => {});
    }
    const schema = `${gnomeBase}.custom-keybinding:${furanaPath}`;
    const cmd = `curl -s -X POST http://127.0.0.1:${PORT}/api/island/mic`;
    execFile('gsettings', ['set', schema, 'name', 'Furana Microfone'], () => {
      execFile('gsettings', ['set', schema, 'command', cmd], () => {
        execFile('gsettings', ['set', schema, 'binding', binding], () => {
          reg('Atalho GNOME Wayland registrado:', binding);
        });
      });
    });
  });
}

function registrarAtalhoMic(atalho) {
  try {
    if (micAtalhoAtual) {
      try { globalShortcut.unregister(micAtalhoAtual); } catch {}
      micAtalhoAtual = '';
    }
    const acc = String(atalho || '').trim();
    sincronizarAtalhoGnome(acc);
    if (!acc) return true;
    const ok = globalShortcut.register(acc, async () => {
      try {
        const r = await fetch(`${ORIGEM}/api/island/mic`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
        const j = await r.json().catch(() => ({}));
        if (j && j.ok) atualizarIsland({ micMudo: Boolean(j.mudo) });
      } catch {}
    });
    if (ok) { micAtalhoAtual = acc; reg('Atalho de microfone registrado:', acc); }
    else reg('Não consegui registrar o atalho de microfone:', acc);
    return ok;
  } catch (e) {
    reg('Atalho global de microfone indisponível:', e?.message || e);
    return false;
  }
}

      registrarAtalhoMic(lerSettingFurana('micAtalho', 'CommandOrControl+Shift+M'));
      ponte.aguardarInicio().then(async ok => { // não achou o OpenCode sozinho? pergunta onde está (uma vez por abertura)
        if (ok || !ponte.estadoOpenCode().naoAchou) return;
        const r = await dialog.showMessageBox(win || undefined, { type: 'question', title: 'Furana', buttons: ['Localizar o OpenCode…', 'Agora não'], defaultId: 0, cancelId: 1,
          message: 'Não encontrei o OpenCode neste computador.', detail: process.platform === 'win32' ? 'Clique em "Localizar" e escolha o arquivo opencode.exe (ou opencode-cli.exe / opencode.cmd). A Furana grava o caminho e inicia o OpenCode sozinha.\nSe ele ainda não está instalado: npm i -g opencode-ai' : 'Clique em "Localizar" e escolha o executável opencode ou opencode-cli.\nSe ele ainda não está instalado: npm i -g opencode-ai' });
        if (r.response === 0) await localizarOpenCode();
      }).catch(e => reg('Falha ao oferecer a localização do OpenCode:', e));
      app.on('activate', () => { if (!win) janela(abrir); });
    } catch (e) { falha('A Furana não conseguiu iniciar.', e); app.quit(); }
  });
  app.on('before-quit', () => { saindoApp = true; });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => { saindoApp = true; try { globalShortcut.unregisterAll(); } catch {} try { if (islandWin && !islandWin.isDestroyed()) islandWin.destroy(); } catch {} try { ponte?.pararNucleo?.(); } catch {} try { ponte?.pararOpenCode(); } catch {} });
}
