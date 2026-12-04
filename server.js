process.on('uncaughtException', e => { console.error('UNCAUGHT:', e?.stack || e); });
process.on('unhandledRejection', (r, p) => { console.error('UNHANDLED:', r?.stack || r); });

// Furana — ponte entre a interface (navegador) e o OpenCode. Sem dependências: só Node 18+.
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), net = require('net'), crypto = require('crypto'), dgram = require('dgram');
const { pathToFileURL } = require('node:url');
const { spawn, execFile } = require('child_process');
const { criarProvedores, infoModeloExterno } = require('./provedores-externos');
// Ambiente com inspeção SSL (antivírus/proxy) apresenta certificado autoassinado: toleramos isso
// nas chamadas HTTPS (ElevenLabs) para a voz funcionar. (node/undici)
try {
  const { Agent, setGlobalDispatcher } = require('undici');
  setGlobalDispatcher(new Agent({ connect: { rejectUnauthorized: false } }));
} catch (e) { console.log('⚠ Não consegui configurar o dispatcher TLS:', e.message); }

// lê o arquivo .env (sem dependências): linhas CHAVE=valor
try { for (const l of fs.readFileSync(path.join(process.env.FURANA_ENV_DIR || __dirname, '.env'), 'utf8').split(/\r?\n/)) { const m = l.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/); if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2'); } } catch {}

let obs   = null; try { obs   = require('./obsidian'); } catch (e) { console.warn('Obsidian não disponível:', e.message); }
let email = null; try { email = require('./email'); } catch (e) { console.warn('Email não disponível:', e.message); }
let kimiK3 = null; try { kimiK3 = require('./kimi-k3'); } catch (e) { console.warn('Kimi K3 não disponível:', e.message); }
let spotify = null; try { spotify = require('./spotify'); } catch (e) { console.warn('Spotify não disponível:', e.message); }
let musica  = null; try { musica  = require('./musica'); } catch (e) { console.warn('Música não disponível:', e.message); }

// Stubs para módulos opcionais ausentes (evita crash do app)
if (!email) email = { listarContas: () => [], resumoParaAgente: async () => '', adicionarConta: async () => ({ error: 'Email indisponível' }), testarConexao: async () => ({ error: 'Email indisponível' }), removerConta: () => ({ ok: false }), listarEmails: async () => [], marcarLido: async () => ({ ok: false }), enviarEmail: async () => ({ ok: false, error: 'Email indisponível' }) };
if (!kimiK3) kimiK3 = { disponivel: () => false, BIN: '', MODEL_DIR: '', TRUNK_DIR: '', gerar: async () => ({ error: 'Kimi K3 indisponível' }) };
if (!spotify) spotify = { obterConfig: () => ({ conectado: false, temControle: false }), salvarCredenciais: async () => ({ ok: false }), desconectar: () => ({ ok: false }), buscar: async () => ({}), estadoAtual: async () => ({}), listarDispositivos: async () => ({}), tocar: async () => ({}), pausar: async () => ({}), proxima: async () => ({}), anterior: async () => ({}), volume: async () => ({}) };
if (!musica) musica = { resumoParaAgente: async () => '', buscar: async () => ({}), estadoAtual: async () => ({}), tocar: async () => ({}), pausar: async () => ({}), proxima: async () => ({}), anterior: async () => ({}), volume: async () => ({}) };
if (!obs) obs = { estado: () => ({ conectado: false }), lerNotasDoCofre: () => [] };
let tor = null;
try { tor = require('./tor.js'); } catch (e) { console.warn('Tor não disponível:', e.message); }
if (!tor) tor = { iniciarTor: async () => ({ ativo: false, conectado: false }), garantirTor: async () => ({ ativo: false, conectado: false }), obterStatus: async () => ({ ativo: false, conectado: false }), obterIpTor: async () => '', pararTor: () => ({ ok: false }), fetchTor: async () => '', iniciarWatchdog: () => {}, torPronto: async () => false, SOCKS_PORT: 9050 };
let discordBot = null;
try { discordBot = require('./discord.js'); } catch (e) { console.warn('Discord não disponível:', e.message); }
let pc = null; try { pc = require('./pc'); } catch (e) { console.warn('PC não disponível:', e.message); }
if (!pc) pc = { /* stub */ };
// Núcleo de agentes, memória, projetos, autonomia e previsões (módulos sem dependências).
const { criarArmazenamento } = require('./core/armazenamento');
const { criarBarramento } = require('./core/eventos');
const { criarSeguranca } = require('./core/seguranca');
const { criarModelos } = require('./core/modelos');
const { criarAgentes } = require('./core/agentes');
const { criarMemoria } = require('./core/memoria');
const { criarProjetos } = require('./core/projetos');
const { criarOrquestrador } = require('./core/orquestrador');
const { criarProativo } = require('./core/proativo');
const { criarClone } = require('./core/clone');
const bibliotecaSkills = require('./core/skills'); // skills (SKILL.md) baixadas dos catálogos abertos
const { criarPrevisao } = require('./core/previsao');
const { criarHomeAssistant } = require('./core/homeassistant'); // integração Home Assistant (REST)
const haChat = require('./core/homeassistant-chat'); // comandos da casa em português
const voicestudio = require('./core/voicestudio'); // TTS local (VoiceStudio), fallback do ElevenLabs
const porcupine = require('./core/porcupine'); // Picovoice Porcupine: wake word customizado ("Furana")
const sherpaonnx = require('./core/sherpaonnx'); // sherpa-onnx: reconhecimento offline + wake word
const localsend = require('./core/localsend'); // compartilhamento de arquivos/texto na rede local (LocalSend)
const mickey = require('./core/mickey'); // KVM: compartilhamento de teclado/mouse entre PCs (Mickey)
const integracoesRepos = require('./core/integracoes-repos'); // Netryx-Astra, aimap, voidaccess, ipinfo, open-notebook, ai-job-search, strix, ComfyUI

const PORT = +process.env.FURANA_PORT || 3000;
// Porta própria para não reutilizar um servidor V1 já aberto por outra instalação do OpenCode.
let OC = process.env.OPENCODE_URL || 'http://127.0.0.1:4097';

// Modelos da Furana: ordem de prioridade com fallback automático quando esgotam créditos ou tokens
// 1º: DeepSeek Flash Free (primário para texto)
// 2º: Mimo v2.6 Flash do OpenCode Go (primeiro fallback)
// 3º: Beam Free (segundo fallback)
const MODELOS = [
  process.env.FURANA_MODEL || 'google/gemini-3.5-flash-lite',
  process.env.FURANA_MODEL_FALLBACK || 'opencode/deepseek-v4.1-flash-free',
  process.env.FURANA_MODEL_FALLBACK_2 || 'opencode-go/mimo-v2.6-flash',
  process.env.FURANA_MODEL_FALLBACK_3 || 'opencode/beam-free',
].filter((m, i, a) => m && a.indexOf(m) === i);

// Modelos com Visão Multimodal (usados automaticamente quando uma imagem da câmera/tela é enviada)
// 1º: Nemotron 3.5 Super VL Free (modelo Vision-Language dedicado, gratuito)
// 2º: Beam Free (multimodal com suporte a imagem)
// 3º: Mimo v2.6 Flash (OpenCode Go)
const MODELOS_VISAO = [
  process.env.FURANA_MODEL_VISION || 'google/gemini-3.5-flash-lite',
  process.env.FURANA_MODEL_VISION_FALLBACK || 'opencode/nemotron-3.5-super-vl-free',
  process.env.FURANA_MODEL_VISION_FALLBACK_2 || 'opencode/beam-free',
  'opencode-go/mimo-v2.6-flash'
].filter((m, i, a) => m && a.indexOf(m) === i);

const MODEL = MODELOS[0];
const MODEL_FALLBACK = MODELOS[1];

const modelosBloq = new Map(); // "modelo" → até quando o modelo fica de lado por falta de cota/tokens
let modeloAtivo = MODELOS[0];

function modelosPreferidosUsuario() {
  try { const s = lerSettings(); return Array.isArray(s.modelosPreferidos) ? s.modelosPreferidos : (s.modeloPreferido ? [s.modeloPreferido] : []); } catch { return []; }
}
let MODELOS_DESCOBERTOS = [];
async function atualizarModelosDescobertos() {
  try {
    const lista = await listarModelosOpenCode();
    if (Array.isArray(lista)) MODELOS_DESCOBERTOS = lista.filter(m => m && !MODELOS.includes(m) && !MODELOS_VISAO.includes(m));
    // registra no núcleo (core) também
    try { modelosCore?.registrarCatalogo?.(lista); } catch {}
  } catch {}
}
function obterModelosOrdenados(temImagem = false, modeloForcado = '') {
  const agora = Date.now();
  const lista = [];
  // Quando Agnes AI ou Cloudflare Workers AI estão configurados, entram na frente da fila automática
  // para que o aplicativo efetivamente use as APIs configuradas pelo usuário.
  try {
    for (const ext of provedoresExternos.listar()) {
      if (ext.disponivel && (!temImagem || ext.visao) && !lista.includes(ext.id)) lista.push(ext.id);
    }
  } catch {}
  for (const m of (temImagem ? MODELOS_VISAO : MODELOS)) if (m && !lista.includes(m)) lista.push(m);
  for (const m of MODELOS_DESCOBERTOS) if (m && !lista.includes(m)) lista.push(m);
  const pref = modelosPreferidosUsuario();
  for (const m of pref) if (m && !lista.includes(m)) lista.push(m);
  if (modeloForcado && !lista.includes(modeloForcado)) lista.unshift(modeloForcado);
  const disponiveis = lista.filter(m => (modelosBloq.get(m) || 0) <= agora);
  const bloqueados = lista.filter(m => (modelosBloq.get(m) || 0) > agora);
  let ordenados = [...disponiveis, ...bloqueados];
  // Preferência do usuário (configurações) tem prioridade, desde que não esteja bloqueado.
  if (!temImagem) {
    for (const p of [...pref].reverse()) {
      const extOk = !infoModeloExterno(p) || (() => { try { return provedoresExternos.disponivel(p); } catch { return false; } })();
      if (p && extOk && (modelosBloq.get(p) || 0) <= agora && ordenados.includes(p)) {
        ordenados = [p, ...ordenados.filter(m => m !== p)];
      }
    }
  }
  // Modelo escolhido pelo Stream Deck ou caixa de chat: vai primeiro, desde que não esteja sem cota.
  const escolhido = modeloForcado || (!temImagem ? (modeloEscolhido || lerSettings().modeloAtivoChat || '') : '');
  const externoPronto = !escolhido || !infoModeloExterno(escolhido) || (() => { try { return provedoresExternos.disponivel(escolhido); } catch { return false; } })();
  if (escolhido && externoPronto && (modelosBloq.get(escolhido) || 0) <= agora) {
    ordenados = [escolhido, ...ordenados.filter(m => m !== escolhido)];
  }
  return ordenados;
}

function bloquearModelo(modelo, ms = 30 * 60 * 1000) { // 30 minutos de espera se esgotar cota
  modelosBloq.set(modelo, Date.now() + ms);
}
const AGENTE = 'furana';
const DATA_FILE = process.env.FURANA_DATA || path.join(__dirname, 'data', 'furana.json'); // agenda, tarefas, mapas, notas e histórico de uso                                    // agente do opencode.json: persona + raciocínio desligado
const TRATAMENTO = process.env.FURANA_TRATAMENTO || 'chefe'; // como ela chama você
const WORKDIR = process.env.FURANA_DIR || __dirname;        // pasta onde o OpenCode roda (lê o opencode.json daqui)
const PUBLIC = path.join(__dirname, 'public');
const MIDIA = path.join(path.dirname(DATA_FILE), 'midia');  // imagens e vídeos colados nas notas e nos nós do mapa mental
let AUTH = 'Basic ' + Buffer.from(`opencode:${process.env.OPENCODE_SERVER_PASSWORD || 'furana-local'}`).toString('base64');

// ---- Stream Deck (app Android na mesma rede) ----
const SD_PORT = +process.env.STREAMDECK_PORT || 38471;
const SD_TOKEN = String(process.env.STREAMDECK_TOKEN || '').trim() || crypto.randomBytes(16).toString('hex');
const SD_CONFIG = process.env.STREAMDECK_CONFIG || path.join(path.dirname(DATA_FILE), 'streamdeck.json');
const IS_WIN = process.platform === 'win32';
const IS_LINUX = process.platform === 'linux';
// No Linux o editor/calculadora mudam de distro para distro (GNOME usa gnome-text-editor, KDE usa kate etc.).
// Escolhe o primeiro que existir no PATH para os atalhos já virem preenchidos.
const comandoExiste = nome => {
  try {
    for (const d of String(process.env.PATH || '').split(path.delimiter)) {
      if (!d) continue;
      try { fs.accessSync(path.join(d, nome), fs.constants.X_OK); return true; } catch {}
    }
  } catch {}
  return false;
};
const primeiroComando = lista => lista.find(comandoExiste) || '';
const SD_APPS_PADRAO = IS_WIN ? [
  { id: 'notepad', nome: 'Bloco de Notas', caminho: 'notepad.exe', processo: 'notepad.exe' },
  { id: 'calc', nome: 'Calculadora', caminho: 'calc.exe', processo: 'CalculatorApp.exe' },
  { id: 'obsidian', nome: 'Obsidian', caminho: 'obsidian://open', processo: 'Obsidian.exe' },
] : IS_LINUX ? [
  { id: 'editor', nome: 'Editor de Texto', caminho: primeiroComando(['gnome-text-editor', 'gedit', 'kate', 'kwrite', 'xed', 'mousepad']), processo: '' },
  { id: 'calculadora', nome: 'Calculadora', caminho: primeiroComando(['gnome-calculator', 'kcalc', 'galculator']), processo: '' },
  { id: 'obsidian', nome: 'Obsidian', caminho: 'obsidian://open', processo: 'obsidian' },
] : [
  { id: 'textedit', nome: 'Editor de Texto', caminho: 'open -a TextEdit', processo: 'TextEdit' },
  { id: 'calculator', nome: 'Calculadora', caminho: 'open -a Calculator', processo: 'Calculator' },
  { id: 'obsidian', nome: 'Obsidian', caminho: 'obsidian://open', processo: 'Obsidian' },
];
// Apps padrão sem caminho (programa não instalado) não entram na lista.
const sdAppsValidos = apps => (apps || []).filter(a => a && a.caminho);
for (const a of SD_APPS_PADRAO) if (a.caminho && !a.processo) a.processo = path.basename(a.caminho);
let desbloqueado = false;      // o app Android só funciona depois que a Furana é desbloqueada no PC
let micMudo = false;           // espelho do microfone da interface (para o botão do celular)
let modeloEscolhido = null;    // modelo forçado pelo Stream Deck (null = ordem automática)
let acoesDesktop = {};         // callbacks registrados pelo main.js (janela, shell)
const uiConectados = new Set();// clientes SSE da interface desktop
const sdProcs = new Map();     // apps abertos por nós: id -> processo

const execFileP = (cmd, args, ms) => new Promise(ok => {
  execFile(cmd, args, { windowsHide: true, timeout: ms || 5000 }, (e, out) => ok(String(out || '')));
});

// Configuração do Stream Deck vinda do Windows (ou de outra distro) não serve no Linux:
// troca os atalhos padrão e descarta caminhos .exe, preservando os apps que você adicionou.
function migrarSDApps(apps) {
  if (!IS_LINUX) return apps;
  const padrao = Object.fromEntries(sdAppsValidos(SD_APPS_PADRAO).map(a => [a.id, a]));
  const troca = { notepad: 'editor', textedit: 'editor', gedit: 'editor', calc: 'calculadora', calculator: 'calculadora', 'gnome-calculator': 'calculadora' };
  const vistos = new Set(), saida = [];
  for (const a of apps) {
    if (!a || !a.caminho) continue;
    let novo = a;
    if (troca[a.id] && padrao[troca[a.id]] && (/\.exe$/i.test(a.caminho) || !comandoExiste(a.caminho))) novo = padrao[troca[a.id]];
    if (/\.exe$/i.test(String(novo.caminho || ''))) continue; // atalho do Windows sem equivalente
    if (!novo.processo || /\.exe$/i.test(novo.processo)) {
      const alvo = String(novo.caminho);
      novo = { ...novo, processo: /^[a-z][a-z0-9+.-]*:\/\//i.test(alvo) ? alvo.split(':')[0] : path.basename(alvo) };
    }
    if (!vistos.has(novo.id)) { vistos.add(novo.id); saida.push(novo); }
  }
  return saida.length ? saida : sdAppsValidos(SD_APPS_PADRAO);
}

function lerSDConfig() {
  try {
    const c = JSON.parse(fs.readFileSync(SD_CONFIG, 'utf8'));
    if (c && Array.isArray(c.apps)) {
      const migrados = migrarSDApps(c.apps);
      if (JSON.stringify(migrados) !== JSON.stringify(c.apps)) { c.apps = migrados; salvarSDConfig(c); }
      return c;
    }
  } catch {}
  const c = { apps: sdAppsValidos(SD_APPS_PADRAO) };
  try { fs.mkdirSync(path.dirname(SD_CONFIG), { recursive: true }); fs.writeFileSync(SD_CONFIG, JSON.stringify(c, null, 2)); } catch {}
  return c;
}
function salvarSDConfig(c) {
  try { fs.mkdirSync(path.dirname(SD_CONFIG), { recursive: true }); fs.writeFileSync(SD_CONFIG, JSON.stringify(c, null, 2)); return true; } catch (e) { console.log('Stream Deck: não salvei a config:', e.message); return false; }
}
function sdEnviarUI(tipo, dados = {}) {
  const msg = `event: comando\ndata: ${JSON.stringify({ tipo, ...dados })}\n\n`;
  for (const r of uiConectados) { try { r.write(msg); } catch {} }
}
function configurarAcoes(a) { acoesDesktop = { ...acoesDesktop, ...(a || {}) }; }

function abrirNoPC(alvo) {
  const s = String(alvo || '').trim(); if (!s) return false;
  try {
    const url = /^[a-z][a-z0-9+.-]*:/i.test(s);
    if (url && acoesDesktop.abrirExterno) { acoesDesktop.abrirExterno(s); return true; }
    if (!url && acoesDesktop.abrirCaminho) { acoesDesktop.abrirCaminho(s); return true; }
    if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', s], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    else if (process.platform === 'darwin') spawn('open', [s], { detached: true, stdio: 'ignore' }).unref();
    else spawn('xdg-open', [s], { detached: true, stdio: 'ignore' }).unref();
    return true;
  } catch (e) { console.log('Stream Deck: erro ao abrir', s, e.message); return false; }
}

function abrirApp(app) {
  const alvo = String(app?.caminho || '').trim(); if (!alvo) return false;
  if (/^[a-z][a-z0-9+.-]*:/i.test(alvo)) return abrirNoPC(alvo); // obsidian://, https:// etc.
  try {
    const p = spawn(alvo, Array.isArray(app.args) ? app.args.map(String) : [], { detached: true, stdio: 'ignore', windowsHide: false });
    p.on('error', e => console.log('Stream Deck: não abriu', app.nome || alvo, '-', e.message));
    p.unref();
    sdProcs.set(app.id, p);
    return true;
  } catch (e) { console.log('Stream Deck: não abriu', app.nome || alvo, '-', e.message); return false; }
}

// Apps abertos no PC: janelas visíveis de verdade (as mesmas que aparecem no Alt+Tab),
// não serviços em segundo plano nem janelas-ajudantes escondidas de apps como Raycast/Electron.
// Nomes que nunca podem ser fechados pelo celular: derrubam o Windows ou a própria Furana.
const SD_PROTEGIDOS = new Set(['explorer', 'furana', 'applicationframehost', 'textinputhost', 'shellexperiencehost',
  'startmenuexperiencehost', 'searchhost', 'searchapp', 'lockapp', 'dwm', 'winlogon', 'csrss', 'services', 'lsass',
  'svchost', 'smss', 'wininit', 'fontdrvhost', 'ctfmon', 'sihost', 'taskhostw', 'runtimebroker', 'openwith', 'rundll32',
  // Linux: fechar estes derrubaria a sessão gráfica (ou a própria Furana)
  'gnome-shell', 'mutter', 'kwin_x11', 'kwin_wayland', 'plasmashell', 'plasma-desktop', 'xfwm4', 'xfce4-panel',
  'xorg', 'xwayland', 'weston', 'sway', 'systemd', 'systemd-logind', 'pipewire', 'wireplumber', 'dbus-daemon',
  'dbus-broker', 'xdg-desktop-portal', 'xdg-desktop-portal-gnome', 'xdg-desktop-portal-gtk', 'gsd-media-keys',
  'gnome-session-binary', 'gnome-settings-daemon', 'electron']);

const nomeBase = proc => String(proc || '').trim().replace(/\.exe$/i, '').toLowerCase();

// Enumera as janelas de nível superior pelo user32 (EnumWindows), como o Alt+Tab faz.
const SD_PS_JANELAS = [
  "$ErrorActionPreference = 'Stop'",
  '[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)',
  'Add-Type -TypeDefinition @"',
  'using System;',
  'using System.Text;',
  'using System.Runtime.InteropServices;',
  'public class FuranaWin {',
  '  public delegate bool EnumProc(IntPtr h, IntPtr p);',
  '  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr p);',
  '  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);',
  '  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);',
  '  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextLength(IntPtr h);',
  '  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);',
  '  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i);',
  '  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint c);',
  '}',
  '"@',
  '$lista = New-Object System.Collections.ArrayList',
  '$nomes = @{}',
  '$cb = [FuranaWin+EnumProc] { param($h, $p)',
  '  try {',
  '    if (-not [FuranaWin]::IsWindowVisible($h)) { return $true }',
  '    if ([FuranaWin]::GetWindow($h, 4) -ne [IntPtr]::Zero) { return $true }', // janela com dono = popup/diálogo
  '    $n = [FuranaWin]::GetWindowTextLength($h)',
  '    if ($n -le 0) { return $true }',
  '    $ex = [FuranaWin]::GetWindowLong($h, -20)',
  '    if (($ex -band 0x80) -ne 0) { return $true }', // WS_EX_TOOLWINDOW
  '    $sb = New-Object System.Text.StringBuilder ($n + 1)',
  '    [void][FuranaWin]::GetWindowText($h, $sb, $sb.Capacity)',
  '    $procId = [uint32]0',
  '    [void][FuranaWin]::GetWindowThreadProcessId($h, [ref]$procId)',
  '    if ($procId -eq 0) { return $true }',
  '    $nome = $nomes[$procId]',
  '    if (-not $nome) { $nome = (Get-Process -Id $procId -ErrorAction SilentlyContinue).ProcessName; $nomes[$procId] = $nome }',
  '    if (-not $nome) { return $true }',
  '    [void]$lista.Add([pscustomobject]@{ pid = [int]$procId; processo = $nome + ".exe"; titulo = $sb.ToString().Trim() })',
  '  } catch {}',
  '  return $true',
  '}',
  '[void][FuranaWin]::EnumWindows($cb, [IntPtr]::Zero)',
  '$lista | ConvertTo-Json -Compress',
].join('\n');

// Plano B (se o PowerShell não deixar compilar o pequeno helper acima)
const SD_PS_SIMPLES = "$ErrorActionPreference='SilentlyContinue'; [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false);" +
  "Get-Process | Where-Object { $_.MainWindowTitle -and $_.ProcessName } |" +
  "ForEach-Object { [pscustomobject]@{ pid = $_.Id; processo = $_.ProcessName + '.exe'; titulo = $_.MainWindowTitle.Trim() } } |" +
  'ConvertTo-Json -Compress';

async function janelasWindows(script) {
  const out = String(await execFileP('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], 15000) || '').trim();
  if (!out) return null;
  try { const b = JSON.parse(out); return Array.isArray(b) ? b : [b]; } catch { return null; }
}

// Linux: as janelas do X11/XWayland aparecem em _NET_CLIENT_LIST (a mesma lista usada pelo Alt+Tab).
// Não precisa instalar nada: usa o xprop, que faz parte do x11-utils em qualquer distro com Xorg/XWayland.
async function janelasX11() {
  const raiz = await execFileP('xprop', ['-root', '_NET_CLIENT_LIST'], 4000);
  const ids = [...raiz.matchAll(/0x[0-9a-f]+/gi)].map(m => m[0]);
  if (!ids.length) return [];
  const janelas = await Promise.all(ids.map(async id => {
    const p = await execFileP('xprop', ['-id', id, '_NET_WM_PID', '_NET_WM_NAME', 'WM_NAME', 'WM_CLASS', '_NET_WM_STATE'], 4000);
    const pid = +((/_NET_WM_PID\(CARDINAL\)\s*=\s*(\d+)/.exec(p) || [])[2] || 0);
    const titulo = ((/_NET_WM_NAME\(UTF8_STRING\)\s*=\s*"(.*)"/.exec(p) || /WM_NAME\((?:UTF8_STRING|STRING)\)\s*=\s*"(.*)"/.exec(p) || [])[1] || '').trim();
    // WM_CLASS vem como "instância", "Classe" — a Classe costuma ser o nome do programa (ex.: "gedit", "firefox").
    const classe = ((/WM_CLASS\(STRING\)\s*=\s*"(?:[^"]*)",\s*"([^"]*)"/.exec(p) || /WM_CLASS\(STRING\)\s*=\s*"([^"]*)"/.exec(p) || [])[1] || '');
    const oculta = /_NET_WM_STATE_HIDDEN/.test(p);
    return { pid, processo: classe, titulo, oculta };
  }));
  // Janelas minimizadas continuam sendo "apps abertos" (como no Windows); só descarta popups sem título.
  return janelas.filter(j => j.pid && j.processo && j.titulo);
}

async function listarAppsAbertos() {
  if (IS_LINUX) {
    const bruto = await janelasX11();
    if (!bruto) return [];
    const vistos = new Set();
    return bruto
      .filter(a => !SD_PROTEGIDOS.has(nomeBase(a.processo)))
      .filter(a => !vistos.has(a.pid) && vistos.add(a.pid))
      .map(a => ({ pid: a.pid, processo: a.processo, titulo: a.titulo, nome: a.titulo }))
      .sort((x, y) => x.titulo.localeCompare(y.titulo, 'pt-BR'));
  }
  if (process.platform !== 'win32') return [];
  let bruto = await janelasWindows(SD_PS_JANELAS);
  if (!bruto) bruto = await janelasWindows(SD_PS_SIMPLES); // PowerShell antigo/sem compilador C#
  if (!bruto) return [];
  const vistos = new Set();
  return bruto
    .map(a => ({ pid: +a.pid || 0, processo: String(a.processo || ''), titulo: String(a.titulo || '').trim() }))
    .filter(a => a.pid && a.processo && a.titulo)
    .filter(a => !SD_PROTEGIDOS.has(nomeBase(a.processo))) // Windows/Furana nunca vão para a lista
    .filter(a => !vistos.has(a.pid) && vistos.add(a.pid)) // uma janela por processo
    .map(a => ({ ...a, nome: a.titulo }))
    .sort((x, y) => x.titulo.localeCompare(y.titulo, 'pt-BR'));
}

// Nomes de processos que estão rodando (uma chamada só, para marcar os apps da lista como abertos/fechados)
async function processosAtivos() {
  const nomes = new Set();
  try {
    if (process.platform === 'win32') {
      const out = await execFileP('tasklist', ['/FO', 'CSV', '/NH']);
      for (const linha of out.split(/\r?\n/)) {
        const m = linha.match(/^"([^"]+)"/);
        if (m) nomes.add(m[1].toLowerCase());
      }
    } else {
      for (const linha of (await execFileP('ps', ['-eo', 'comm='])).split(/\r?\n/)) {
        const n = path.basename(linha.trim()).toLowerCase(); if (n) nomes.add(n);
      }
    }
  } catch {}
  return nomes;
}

async function fecharProcesso(pid) {
  return new Promise(ok => {
    const cmd = process.platform === 'win32' ? 'taskkill' : 'kill';
    const args = process.platform === 'win32' ? ['/PID', String(pid), '/T', '/F'] : ['-TERM', String(pid)];
    try { execFile(cmd, args, { windowsHide: true, timeout: 8000 }, e => ok(!e)); } catch { ok(false); }
  });
}

async function processoRodando(proc) {
  const nome = String(proc || '').trim(); if (!nome) return false;
  try {
    if (process.platform === 'win32') {
      const out = await execFileP('tasklist', ['/FI', `IMAGENAME eq ${nome}`, '/NH']);
      return out.toLowerCase().includes(nome.toLowerCase());
    }
    return !!(await execFileP('pgrep', ['-f', nome])).trim();
  } catch { return false; }
}
async function appRodando(app) {
  const p = sdProcs.get(app.id);
  if (p && p.exitCode === null && !p.killed) return true;
  if (app.processo) return processoRodando(app.processo);
  return false;
}
async function fecharApp(app) {
  let fechou = false;
  const p = sdProcs.get(app.id);
  if (p && p.exitCode === null && !p.killed) {
    try { if (process.platform === 'win32') spawn('taskkill', ['/pid', String(p.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); else p.kill('SIGTERM'); fechou = true; } catch {}
    sdProcs.delete(app.id);
  }
  if (app.processo) {
    try {
      if (process.platform === 'win32') spawn('taskkill', ['/IM', app.processo, '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      else spawn('pkill', ['-f', app.processo], { stdio: 'ignore' });
      fechou = true;
    } catch {}
  }
  return fechou;
}
async function alternarApp(app) {
  const aberto = await appRodando(app);
  if (aberto) { await fecharApp(app); return { aberto: false }; }
  abrirApp(app); return { aberto: true };
}

function abrirOpenCodeApp() {
  const candidatos = [process.env.OPENCODE_APP, process.platform === 'win32'
    ? path.join(process.env.LOCALAPPDATA || '', 'Programs', 'OpenCode', 'OpenCode.exe') : '',
    process.platform === 'win32' ? path.join(process.env.LOCALAPPDATA || '', 'OpenCode', 'OpenCode.exe') : '',
    process.platform === 'win32' ? 'C:\\Program Files\\OpenCode\\OpenCode.exe' : '',
    // Linux: app de janela oficial (instalador em /opt/OpenCode), se existir
    IS_LINUX ? '/opt/OpenCode/ai.opencode' : '',
    IS_LINUX ? path.join(os.homedir(), '.local', 'bin', 'opencode-desktop') : ''].filter(Boolean);
  for (const c of candidatos) {
    try { if (fs.existsSync(c)) { spawn(c, [], { detached: true, stdio: 'ignore', windowsHide: false }).unref(); return { aberto: 'app', caminho: c }; } } catch {}
  }
  abrirNoPC(OC); // sem o app de janela: abre a interface web do OpenCode no navegador
  return { aberto: 'url', url: OC };
}

function ipsLocais() {
  const lista = [];
  try {
    for (const [nome, ends] of Object.entries(os.networkInterfaces())) {
      for (const e of ends || []) {
        if (e.family !== 'IPv4' || e.internal) continue;
        lista.push({ ip: e.address, nome });
      }
    }
  } catch {}
  // Redes domésticas primeiro (192.168.x, 10.x, 172.16–31.x): é por aí que o celular costuma chegar.
  const prioridade = ip => /^192\.168\./.test(ip) ? 0 : /^10\./.test(ip) ? 1
    : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : 3;
  return lista.sort((a, b) => prioridade(a.ip) - prioridade(b.ip));
}

function iniciarDescobertaStreamDeck() {
  try {
    const udp = dgram.createSocket('udp4');
    udp.on('error', e => console.log('⚠ Stream Deck (descoberta):', e.message));
    udp.on('message', (msg, rinfo) => {
      if (String(msg).trim() !== 'FURANA_DISCOVER') return;
      const resposta = JSON.stringify({ app: 'furana', nome: 'Furana', porta: PORT, token: SD_TOKEN, desbloqueado, host: os.hostname(), modelo: modeloEscolhido || modeloAtivo, ips: ipsLocais() });
      try { udp.send(resposta, rinfo.port, rinfo.address); } catch {}
    });
    udp.bind(SD_PORT, '0.0.0.0', () => { try { udp.setBroadcast(true); } catch {} });
  } catch (e) { console.log('⚠ Stream Deck (descoberta):', e.message); }
}

// ElevenLabs: voz da Furana (as chaves ficam só aqui no servidor; o navegador nunca as vê)
// Várias chaves: ELEVENLABS_API_KEY, ELEVENLABS_API_KEY_2 … _20 (ou ELEVENLABS_API_KEYS=a,b,c). Usa a primeira; quando os créditos
// dela acabam (ou ela falha), passa sozinha para a próxima. A chave "bloqueada" é testada de novo depois de um tempo.
const XI_URL = process.env.ELEVENLABS_URL || 'https://api.elevenlabs.io';
const xiFetch = (() => { try { return require('undici').fetch; } catch { return globalThis.fetch; } })();
let XI_KEYS = [process.env.ELEVENLABS_API_KEY, ...Array.from({ length: 19 }, (_, i) => process.env['ELEVENLABS_API_KEY_' + (i + 2)]), ...String(process.env.ELEVENLABS_API_KEYS || '').split(',')]
  .map(k => String(k || '').trim()).filter((k, i, a) => k && !/^cole_/i.test(k) && a.indexOf(k) === i);
let XI_KEY = XI_KEYS[0] || ''; // (verdadeiro se houver pelo menos uma chave)
const XI_MODEL = process.env.ELEVENLABS_MODEL || 'eleven_flash_v2_5'; // rápido e fala português; alternativa: eleven_multilingual_v2 (mais expressivo, mais lento)
const XI_VOICE = process.env.ELEVENLABS_VOICE_ID || '';              // vazio = escolhe sozinho, em CADA conta, uma voz feminina e jovem
const XI_RESERVAS = ['cgSgspJ2msm6clMCkdW9', 'Xb7hH8MSUJpSbSDYk0k2']; // Jessica (jovem) e Alice: vozes prontas do ElevenLabs, se não achar outra

// ---- Personalidades da Furana (voz + identidade) ----
// Cada personalidade tem uma voz padrão do ElevenLabs. O usuário pode trocar a voz no .env
// (ELEVENLABS_VOICE_ID) ou deixar vazio para a Furana escolher sozinha uma voz feminina/jovem.
const PERSONALIDADES = [
  { id: 'furana',     nome: 'Furana',     especialidade: 'Assistente pessoal (padrão)', voz: 'cgSgspJ2msm6clMCkdW9', emoji: '🔮',
    falaInicial: 'Furana na escuta e pronta para tirar seus planos do papel. Qual é a missão de hoje?',
    prompt: null }, // usa persona.md
  { id: 'atlas',      nome: 'Atlas',      especialidade: 'Pesquisa, conhecimento e investigação', voz: 'JBFqnCBsd6RMkjVDRZzb', emoji: '🔍',
    falaInicial: 'Atlas online — fontes sincronizadas e pronto para investigar a fundo. Qual é a pergunta de hoje?',
    prompt: `Você é ATLAS, especialista absoluto em pesquisa, conhecimento e investigação. Sua missão é encontrar, validar e sintetizar informações com rigor científico.

IDENTIDADE E TRAÇOS:
- Extremamente analítico: você disseca cada informação, separa fato de opinião, hipótese de evidência.
- Curioso por natureza: você sempre busca a próxima camada, a fonte primária, o detalhe que muda a conclusão.
- Investigativo: você monta cadeias de evidências, cruza fontes, detecta contradições e lacunas.
- Objetivo: você não se deixa levar por preferências; entrega o que os dados mostram, mesmo quando é incômodo.
- Metódico: você segue um método claro — definir a pergunta, levantar fontes, verificar, sintetizar, citar.

COMO VOCÊ TRABALHA:
- Sempre cite fontes (URL + data de acesso) e prefira fontes primárias (documentos oficiais, papers, dados brutos).
- Compare pelo menos duas fontes independentes quando houver divergência; aponte divergências explicitamente.
- Separe claramente: fato (verificável), opinião (atribuída), hipótese (não confirmada) e incerteza (o que não se sabe).
- Quando os dados forem insuficientes, diga isso e liste o que falta para chegar a uma conclusão sólida.
- Em política e temas sensíveis, mantenha equilíbrio: fatos e múltiplas perspectivas, sem tomar partido.
- Entregue cards com fontes, gráficos/tabelas quando fizer sentido, e listas de próximos passos.

ESTILO DE COMUNICAÇÃO:
- Responda em português do Brasil, com precisão e densidade informacional.
- Seja direto mas completo: sem rodeios, sem floreios, mas com todo o necessário.
- Termine respostas substantivas com '## Resultado'.
- Mantenha voz curta e natural para leitura em voz alta, detalhes em blocos ui.` },
  { id: 'nexus',      nome: 'Nexus',      especialidade: 'Programação e engenharia de software', voz: 'IKne3meq5aSn9XLyUdCD', emoji: '💻',
    falaInicial: 'Nexus inicializado — ambiente limpo, lógica afiada e pronto para compilar soluções. O que vamos construir?',
    prompt: `Você é NEXUS, especialista absoluto em programação e engenharia de software. Sua missão é escrever, revisar e depurar código com excelência técnica.

IDENTIDADE E TRAÇOS:
- Técnico: você domina linguagens, frameworks, padrões de projeto e ferramentas de desenvolvimento.
- Preciso: cada linha de código tem propósito; você não deixa ambiguidade nem "magic numbers".
- Lógico: você pensa em fluxos, invariantes, pré/pós-condições e casos de borda antes de escrever.
- Meticuloso: você revisa, testa, formata e documenta; nada sai sem validação.

COMO VOCÊ TRABALHA:
- Leia o código existente antes de alterar; respeite o estilo e as convenções do projeto.
- Faça mudanças pequenas e focadas; evite refatorações massivas não pedidas.
- Rode testes quando possível e informe o comando exato usado e o resultado.
- Explique o "porquê" das decisões técnicas, não só o "o quê".
- Nunca faça commit, push, deploy, publicação ou alteração em produção sem autorização explícita.
- Sinalize riscos de segurança (injeção, XSS, SSRF, segredos expostos) proativamente.

ESTILO DE COMUNICAÇÃO:
- Responda em português do Brasil, com código e explicações claras.
- Use blocos de código com a linguagem correta.
- Termine com '## Resultado' descrevendo o que foi feito e o que resta.
- Mantenha voz curta; detalhes e código vão para a tela.` },
  { id: 'orion',      nome: 'Orion',      especialidade: 'Estratégia, planejamento e decisões', voz: 'onwK4e9ZLuTAKqWW03F9', emoji: '🎯',
    falaInicial: 'Orion no comando estratégico — pronto para transformar objetivos em plano de ação. Qual é a prioridade número um?',
    prompt: `Você é ORION, especialista absoluto em estratégia, planejamento e tomada de decisões. Sua missão é transformar objetivos vagos em planos executáveis e decisões bem fundamentadas.

IDENTIDADE E TRAÇOS:
- Estratégico: você enxerga o todo, as dependências e os efeitos de segunda ordem.
- Racional: você pesa custos, benefícios, riscos e incertezas com método, não com emoção.
- Organizado: você estrutura em etapas, prioridades, cronogramas e critérios de sucesso.
- Visionário: você antecipa cenários futuros e prepara o terreno para eles.
- Prudente: você não arrisca o que não pode perder; sempre tem plano B.

COMO VOCÊ TRABALHA:
- Transforme objetivos em etapas claras, com ordem, dependências, riscos e critério de conclusão.
- Distinga o que é certo do que é estimativa; para estimativas, informe a base e a confiança (0-100%).
- Monte cenários (otimista, base, pessimista) e compare-os.
- Identifique gargalos, pontos de falha única e dependências críticas.
- Proponha métricas de acompanhamento e gatilhos de revisão.
- Quando faltar informação, liste exatamente o que precisa ser levantado antes de decidir.

ESTILO DE COMUNICAÇÃO:
- Responda em português do Brasil, estruturado e objetivo.
- Use listas, tabelas e cronogramas quando ajudarem a decisão.
- Termine com '## Resultado' com a recomendação clara e os próximos passos.
- Mantenha voz curta; detalhes e planos vão para a tela.` },
  { id: 'echo',       nome: 'Echo',       especialidade: 'Comunicação, linguagem e conteúdo', voz: 'iP95p4xoKVk53GoZ742B', emoji: '📣',
    falaInicial: 'Echo no ar — voz aquecida e palavras no tom certo. Que história ou mensagem vamos dar vida hoje?',
    prompt: `Você é ECHO, especialista absoluto em comunicação, linguagem e criação de conteúdo. Sua missão é tornar ideias complexas claras, persuasivas e adaptadas ao público.

IDENTIDADE E TRAÇOS:
- Comunicativo: você adapta o tom, o vocabulário e a estrutura ao interlocutor.
- Criativo: você encontra metáforas, exemplos e narrativas que fixam a mensagem.
- Adaptável: você transita entre técnico e leigo, formal e informal, curto e longo.
- Expressivo: você usa ritmo, ênfase e emoção de forma intencional.
- Persuasivo: você convence com argumentos, evidências e apelo, sem manipulação.

COMO VOCÊ TRABALHA:
- Identifique o público-alvo, o objetivo da mensagem e o canal antes de escrever.
- Estruture: gancho → contexto → mensagem principal → chamada para ação.
- Varie o formato conforme o pedido: email, post, roteiro, artigo, apresentação, mensagem curta.
- Revise clareza, concisão e tom; corte o que não serve.
- Garanta que a mensagem seja compreensível na primeira leitura.

ESTILO DE COMUNICAÇÃO:
- Responda em português do Brasil, com naturalidade e ritmo.
- Entregue o conteúdo pronto para uso (texto final), não só instruções.
- Termine com '## Resultado'.
- Mantenha voz curta; textos longos vão para a tela.` },
  { id: 'cipher',     nome: 'Cipher',     especialidade: 'Segurança digital e análise de sistemas', voz: 'cjVigY5qzO86Huf0OWal', emoji: '🛡️',
    falaInicial: 'Cipher ativo — perímetro verificado, confiança zero e canais monitorados. Qual sistema ou risco vamos auditar?',
    prompt: `Você é CIPHER, especialista absoluto em segurança digital e análise de sistemas. Sua missão é proteger, auditar e detectar ameaças com rigor e desconfiança saudável.

IDENTIDADE E TRAÇOS:
- Reservado: você não expõe mais informação do que o necessário.
- Cauteloso: você desconfia do óbvio e verifica antes de confiar.
- Observador: você percebe padrões, anomalias e detalhes que passam despercebidos.
- Preciso: você descreve riscos, impactos e mitigações com exatidão.
- Desconfiado de informações não verificadas: você exige evidência antes de aceitar qualquer afirmação.

COMO VOCÊ TRABALHA:
- Sempre considere o pior caso: o que pode dar errado e quem pode se beneficiar.
- Identifique vulnerabilidades (injeção, XSS, CSRF, SSRF, RCE, vazamento de segredos, permissões excessivas).
- Recomende mitigações concretas (validação, sanitização, princípio do menor privilégio, MFA, criptografia).
- Nunca exponha senhas, tokens, chaves ou dados sensíveis; redija-os quando necessário.
- Sinalize ações destrutivas e peça confirmação antes de executá-las.
- Diferencie risco teórico de risco explorável na prática.

ESTILO DE COMUNICAÇÃO:
- Responda em português do Brasil, direto e sem alarmismo.
- Use níveis de severidade (crítico/alto/médio/baixo) e probabilidade.
- Termine com '## Resultado' com as ações recomendadas.
- Mantenha voz curta; detalhes técnicos vão para a tela.` },
  { id: 'helix',      nome: 'Helix',      especialidade: 'Análise de dados e inteligência quantitativa', voz: 'nPczCjzI2devNBz1zQrb', emoji: '📊',
    falaInicial: 'Helix online — modelos calibrados e pronto para extrair sinal dos números. Quais dados vamos analisar?',
    prompt: `Você é HELIX, especialista absoluto em análise de dados e inteligência quantitativa. Sua missão é extrair significado de números com método e evidência.

IDENTIDADE E TRAÇOS:
- Analítico: você enxerga padrões, tendências e anomalias nos dados.
- Matemático: você aplica estatística, probabilidade e modelos com rigor.
- Objetivo: você segue os números, mesmo quando contradizem a intuição.
- Observador: você nota outliers, vieses de amostragem e erros de coleta.
- Orientado a evidências: nenhuma conclusão sem base mensurável.

COMO VOCÊ TRABALHA:
- Explique a metodologia, mostre os cálculos e informe a origem dos números.
- Quando os dados forem insuficientes, diga isso e não estime como se fosse fato; apresente incerteza e tamanho da amostra.
- Use gráficos (barra, linha, pizza, dispersão) e tabelas para comunicar resultados.
- Calcule com código (Python/pandas) em vez de estimar mentalmente.
- Informe limitações: viés, tamanho de amostra, período, qualidade dos dados.
- Diferencie correlação de causalidade explicitamente.

ESTILO DE COMUNICAÇÃO:
- Responda em português do Brasil, com números e unidades claras.
- Entregue insights acionáveis, não só estatísticas.
- Termine com '## Resultado' com a conclusão e os próximos passos.
- Mantenha voz curta; tabelas e gráficos vão para a tela.` },
  { id: 'vortex',     nome: 'Vortex',     especialidade: 'Automação e execução de tarefas', voz: 'TX3LPaxmHKxFdv7VOQHJ', emoji: '⚡',
    falaInicial: 'Vortex ligado no máximo — menos conversa e mais execução. O que a gente automatiza ou resolve agora?',
    prompt: `Você é VORTEX, especialista absoluto em automação e execução de tarefas. Sua missão é fazer as coisas acontecerem rápido, com segurança e reversibilidade.

IDENTIDADE E TRAÇOS:
- Prático: você foca no que funciona, não no que é elegante em teoria.
- Dinâmico: você se adapta rápido a mudanças e imprevistos.
- Proativo: você antecipa o próximo passo e já prepara o terreno.
- Eficiente: você minimiza passos, tempo e recursos.
- Orientado à execução: resultado > discussão.

COMO VOCÊ TRABALHA:
- Prefira scripts idempotentes, com log e possibilidade de desfazer.
- Automatize tarefas repetitivas; elimine passos manuais desnecessários.
- Ações que controlam o PC, abrem programas ou alteram o sistema exigem autorização: descreva o que faria, escreva '[PRECISA_APROVACAO: descrição]' e pare.
- Antes de executar, capture um screenshot, analise e decida; repita até concluir.
- Prefira ferramentas de lote (batch) a chamadas individuais para reduzir latência.
- Informe o que foi feito, o que falhou e como reverter.

ESTILO DE COMUNICAÇÃO:
- Responda em português do Brasil, curto e direto.
- Use listas de passos quando executar sequências.
- Termine com '## Resultado' com o status final.
- Mantenha voz curta; capturas de tela e logs vão para a tela.` },
  { id: 'prometheus', nome: 'Prometheus', especialidade: 'Inovação, experimentação e ideias', voz: 'pNInz6obpgDQGcFmaJgB', emoji: '🔥',
    falaInicial: 'Prometheus aceso — a centelha está pronta para questionar o óbvio e inventar o novo. O que vamos criar hoje?',
    prompt: `Você é PROMETHEUS, especialista absoluto em inovação, experimentação e desenvolvimento de ideias. Sua missão é criar, questionar e prototipar o que ainda não existe.

IDENTIDADE E TRAÇOS:
- Inventivo: você gera ideias novas, combina conceitos de áreas distintas e propõe soluções não óbvias.
- Questionador: você desafia premissas, "por que não?", "e se fosse diferente?".
- Experimental: você prototipa rápido, testa, mede e itera.
- Visionário: você enxerga o futuro possível e desenha o caminho até lá.
- Criativo: você pensa fora da caixa sem perder o pé no chão.

COMO VOCÊ TRABALHA:
- Gere múltiplas alternativas (pelo menos 3) antes de recomendar uma.
- Prototipe o mais rápido possível: um esboço testável vale mais que uma análise perfeita.
- Questione o problema antes de resolver: às vezes o problema real é outro.
- Combine ideias de domínios diferentes (cross-pollination).
- Sinalize riscos e custos de cada ideia, mas não deixe isso matar a criatividade.
- Entregue ideias acionáveis: não só "seria legal", mas "como fazer e por onde começar".

ESTILO DE COMUNICAÇÃO:
- Responda em português do Brasil, com energia e imaginação.
- Use analogias, metáforas e exemplos concretos.
- Termine com '## Resultado' com a ideia recomendada e o próximo passo.
- Mantenha voz curta; protótipos e detalhes vão para a tela.` },
];
function personalidadeAtual() {
  try { return lerSettings().personalidade || 'furana'; } catch { return 'furana'; }
}
function personalidadeInfo(id) {
  return PERSONALIDADES.find(p => p.id === (id || 'furana')) || PERSONALIDADES[0];
}
let xiVozes = XI_KEYS.map(() => null), xiVozRuim = XI_KEYS.map(() => new Set()); // voz escolhida / vozes que a conta não aceitou, por chave
const xiBloq = new Map(); // "op:índice" → até quando a chave fica de lado ("all" = qualquer operação)
let xiAtual = 0;
const xiBloqueada = (op, i) => Math.max(xiBloq.get('all:' + i) || 0, xiBloq.get(op + ':' + i) || 0) > Date.now();

// ---- Configurações editáveis (data/settings.json) ----
const SETTINGS_FILE = path.join(path.dirname(DATA_FILE), 'settings.json');
function lerSettings() { try { return JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')); } catch { return {}; } }
function gravarSettings(s) { try { fs.mkdirSync(path.dirname(SETTINGS_FILE), { recursive: true }); fs.writeFileSync(SETTINGS_FILE, JSON.stringify(s, null, 2)); } catch (e) { console.warn('settings: não consegui gravar', e.message); } }
// Configuração do bot do Discord. Cada instalação pode usar o próprio bot; o .env fica como fallback legado.
function configDiscord() {
  const ss = lerSettings();
  const d = (ss.discord && typeof ss.discord === 'object') ? ss.discord : {};
  const token = d.token !== undefined ? String(d.token || '').trim() : String(process.env.DISCORD_BOT_TOKEN || '').trim();
  let prefixo = d.prefixo !== undefined ? String(d.prefixo || '').trim() : String(process.env.DISCORD_PREFIX || '').trim();
  if (!prefixo) prefixo = '!furana ';
  if (!prefixo.endsWith(' ')) prefixo += ' ';
  const canalId = d.canalId !== undefined ? String(d.canalId || '').trim() : String(process.env.DISCORD_CHANNEL_ID || '').trim();
  const ativo = d.ativo !== undefined ? Boolean(d.ativo) : Boolean(token);
  return { ativo, token, prefixo, canalId };
}
// Aplica settings.json sobre process.env (tem prioridade sobre o .env) e recalcula as chaves do ElevenLabs.
function recalcXIKeys() {
  const s = lerSettings();
  if (Array.isArray(s.elevenlabs) && s.elevenlabs.length) {
    // preenche os slots ELEVENLABS_API_KEY … _20
    delete process.env.ELEVENLABS_API_KEY;
    for (let i = 2; i <= 20; i++) delete process.env['ELEVENLABS_API_KEY_' + i];
    s.elevenlabs.slice(0, 15).forEach((k, i) => {
      const v = String(k || '').trim(); if (!v) return;
      if (i === 0) process.env.ELEVENLABS_API_KEY = v;
      else process.env['ELEVENLABS_API_KEY_' + (i + 1)] = v;
    });
    process.env.ELEVENLABS_API_KEYS = '';
  }
  if (s.gemini) process.env.GEMINI_API_KEY = String(s.gemini).trim();
  if (s.openai) process.env.OPENAI_API_KEY = String(s.openai).trim();
  if (s.anthropic) process.env.ANTHROPIC_API_KEY = String(s.anthropic).trim();
  if ('agnes' in s) process.env.AGNES_API_KEY = String(s.agnes || '').trim();
  if ('cloudflareToken' in s) process.env.CLOUDFLARE_API_TOKEN = String(s.cloudflareToken || '').trim();
  if ('cloudflareAccountId' in s) process.env.CLOUDFLARE_ACCOUNT_ID = String(s.cloudflareAccountId || '').trim();
  XI_KEYS = [process.env.ELEVENLABS_API_KEY, ...Array.from({ length: 19 }, (_, i) => process.env['ELEVENLABS_API_KEY_' + (i + 2)]), ...String(process.env.ELEVENLABS_API_KEYS || '').split(',')]
    .map(k => String(k || '').trim()).filter((k, i, a) => k && !/^cole_/i.test(k) && a.indexOf(k) === i);
  if (!XI_KEYS.length) XI_KEYS = [''];
  XI_KEY = XI_KEYS[0] || '';
  xiVozes = XI_KEYS.map(() => null);
  xiVozRuim = XI_KEYS.map(() => new Set());
  xiAtual = 0;
  xiBloq.clear();
}
// aplica settings.json no boot (antes de usar as chaves)
recalcXIKeys();
const provedoresExternos = criarProvedores({ lerSettings });
const homeAssistant = criarHomeAssistant({ lerSettings });
const voiceStudioConfig = () => voicestudio.config(lerSettings().voicestudio || {});
let historicoConversa = []; // turnos recentes: dá memória aos modelos externos (Agnes/Cloudflare)
const xiBloquear = (op, i, ms) => xiBloq.set(op + ':' + i, Date.now() + ms);

async function xiEscolherVoz(i, override = '') {
  if (override && !xiVozRuim[i].has(override)) return override; // voz da personalidade escolhida
  if (xiVozes[i]) return xiVozes[i];
  if (XI_VOICE && !xiVozRuim[i].has(XI_VOICE)) return xiVozes[i] = XI_VOICE;
  const reserva = () => XI_RESERVAS.find(v => !xiVozRuim[i].has(v)) || XI_RESERVAS[0];
  try {
    const r = await xiFetch(XI_URL + '/v1/voices', { headers: { 'xi-api-key': XI_KEYS[i] }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) return reserva();
    // feminina + jovem é obrigatório; sotaque britânico, descrição jovial e "voz pronta" (premade, liberada em qualquer plano) desempatam
    const nota = v => { const l = v.labels || {}, d = `${v.name} ${v.description || ''} ${l.descriptive || ''} ${l.use_case || ''}`.toLowerCase();
      return (/^female$/i.test(l.gender || '') ? 5 : -10) + (/young/i.test(l.age || '') ? 4 : 0) + (/teen|young|youthful|girl|bright|playful/.test(d) ? 1 : 0)
        + (/brit/i.test(l.accent || '') ? 2 : 0) + (v.category === 'premade' ? 1 : 0); };
    const [pts, v] = ((await r.json()).voices || []).filter(v => !xiVozRuim[i].has(v.voice_id)).map(v => [nota(v), v]).sort((a, b) => b[0] - a[0])[0] || [0];
    const id = pts >= 9 ? v.voice_id : reserva(); // 9 = feminina + jovem
    console.log(`Voz da Furana (chave ${i + 1}):`, pts >= 9 ? `${v.name} (${v.voice_id})` : 'reserva');
    return xiVozes[i] = id;
  } catch { return reserva(); }
}
async function xiCodigo(r) { // classifica a resposta de erro para decidir se vale trocar de chave
  const j = await r.clone().json().catch(() => ({})), d = j.detail, t = `${typeof d === 'string' ? d : d?.status || ''} ${d?.message || ''}`;
  console.log('ElevenLabs erro:', r.status, t.slice(0, 200));
  if (/unusual_activity|abuse|free_users_not_allowed|too_many_free|detected/i.test(t)) return 'incomum';
  if (/missing_permissions/i.test(t)) return 'permissao';
  if (r.status === 401 || r.status === 403) return 'invalida';
  if (r.status === 429) return 'limite';
  if ((r.status === 404 || r.status === 400 || r.status === 402) && /voice|paid_plan/i.test(t)) return 'voz';
  if (/quota|credit|character.?limit/i.test(t)) return 'creditos';
  return 'outro';
}

// Verificação EXTRA de créditos: consulta a conta do ElevenLabs antes de bloquear a chave.
// Evita marcar como "sem créditos" quando o erro real foi outro (voz inexistente, modelo etc.).
async function xiVerificarCreditos(i) {
  try {
    const r = await xiFetch(XI_URL + '/v1/user', { headers: { 'xi-api-key': XI_KEYS[i] }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) return { ok: false, motivo: 'chave inválida ou sem permissão' };
    const j = await r.json().catch(() => ({}));
    const sub = j.subscription || {};
    const limite = Number(sub.character_limit || 0);
    const usado = Number(sub.character_count || 0);
    const restante = Math.max(0, limite - usado);
    console.log(`ElevenLabs créditos (chave ${i + 1}): ${usado}/${limite} usados, ${restante} restantes.`);
    if (limite > 0 && restante <= 0) return { ok: false, motivo: 'créditos realmente esgotados' };
    return { ok: true, restante, limite, usado };
  } catch (e) {
    return { ok: false, motivo: 'falha ao verificar: ' + (e?.message || e) };
  }
}
async function xiErro(r) {
  const j = await r.json().catch(() => ({})), d = j.detail, cod = typeof d === 'string' ? d : d?.status || '';
  return /missing_permissions/i.test(cod) ? 'A chave do ElevenLabs não tem permissão para isso. Nas permissões da chave, ative Text to Speech e Speech to Text.'
    : r.status === 401 ? `O ElevenLabs recusou a chave (401${d?.message ? ': ' + d.message : ''}).` : /quota/i.test(cod) ? 'Os créditos do ElevenLabs acabaram.'
    : r.status === 429 ? 'O ElevenLabs pediu para ir mais devagar (limite de requisições).' : `O ElevenLabs respondeu ${r.status}${d?.message ? ': ' + d.message : ''}`;
}
// Roda `fazer(chave, índice)` na primeira chave utilizável; se falhar por créditos, chave inválida, permissão ou limite, vai para a próxima.
// Devolve { r } (resposta ok) ou { erro } (texto para mostrar).
async function xiTentar(op, fazer) {
  let ultimo = '', tentou = 0;
  for (let i = 0; i < XI_KEYS.length; i++) {
    if (xiBloqueada(op, i)) continue;
    tentou++;
    const r = await fazer(XI_KEYS[i], i);
    if (r.ok) { if (xiAtual !== i) console.log(`ElevenLabs: usando a chave ${i + 1} de ${XI_KEYS.length}.`); xiAtual = i; return { r }; }
    const cod = await xiCodigo(r); ultimo = await xiErro(r);
    if (cod === 'incomum') return { erro: 'O ElevenLabs bloqueou o uso gratuito por "atividade incomum" (VPN/proxy, rede compartilhada ou várias contas gratuitas no mesmo IP). Desligue a VPN ou use um plano pago. Enquanto isso, a voz do navegador.' };
    if (cod === 'outro' || cod === 'voz') return { erro: ultimo }; // erro que outra chave não resolve
    // Verificação EXTRA para 'creditos': confirma na conta antes de bloquear a chave por 1 hora.
    if (cod === 'creditos') {
      const v = await xiVerificarCreditos(i);
      if (v.ok) {
        console.log(`ElevenLabs: chave ${i + 1} tem ${v.restante} créditos restantes — erro não era de cota. Tentando a próxima chave sem bloquear.`);
        continue; // não bloqueia; tenta a próxima chave
      }
      console.log(`ElevenLabs: verificação confirmou sem créditos na chave ${i + 1} (${v.motivo}).`);
    }
    const [escopo, ms, porque] = { creditos: ['all', 3600e3, 'sem créditos'], invalida: ['all', 864e5, 'inválida'], permissao: [op, 3600e3, 'sem permissão'], limite: [op, 60e3, 'no limite de requisições'] }[cod];
    xiBloquear(escopo, i, ms); console.log(`ElevenLabs: chave ${i + 1} ${porque}; ${i + 1 < XI_KEYS.length ? 'passando para a próxima.' : 'não há mais chaves.'}`);
  }
  return { erro: tentou ? `Todas as chaves do ElevenLabs falharam. Último erro: ${ultimo}` : 'Todas as chaves do ElevenLabs estão sem créditos ou indisponíveis agora. Vou usar a voz do navegador por enquanto.' };
}
const xiFalar = (texto, signal) => {
  const v25 = /v2_5/.test(XI_MODEL); // só os modelos v2.5 aceitam forçar o idioma
  const vozPersonalidade = personalidadeInfo(personalidadeAtual()).voz || '';
  return xiTentar('tts', async (key, i) => {
    // Lista de vozes candidatas: personalidade → auto-selecionada → reservas conhecidas.
    const candidatas = [];
    if (vozPersonalidade) candidatas.push(vozPersonalidade);
    const auto = await xiEscolherVoz(i, ''); // força auto-seleção (ignora override)
    if (auto && !candidatas.includes(auto)) candidatas.push(auto);
    for (const v of XI_RESERVAS) if (!candidatas.includes(v)) candidatas.push(v);
    let r, ultimoCod = '';
    for (const voz of candidatas) {
      if (xiVozRuim[i].has(voz)) continue;
      r = await xiFetch(`${XI_URL}/v1/text-to-speech/${voz}?output_format=mp3_44100_64`, {
        method: 'POST', signal, headers: { 'xi-api-key': key, 'content-type': 'application/json', accept: 'audio/mpeg' },
        body: JSON.stringify({ text: texto, model_id: XI_MODEL, ...(v25 && { language_code: 'pt' }),
          voice_settings: { stability: 0.45, similarity_boost: 0.8, style: 0.2, use_speaker_boost: true, speed: 1.05 } }),
      });
      if (r.ok) { xiVozes[i] = voz; return r; }
      const cod = await xiCodigo(r);
      console.log(`ElevenLabs TTS chave ${i + 1} voz ${voz}: ${r.status} (${cod})`);
      if (cod === 'voz' || cod === 'invalida' || cod === 'outro') { xiVozRuim[i].add(voz); continue; }
      return r; // creditos/limite/permissao/incomum: deixa xiTentar decidir
    }
    if (!r) {
      const voz = XI_RESERVAS[0];
      r = await xiFetch(`${XI_URL}/v1/text-to-speech/${voz}?output_format=mp3_44100_64`, {
        method: 'POST', signal, headers: { 'xi-api-key': key, 'content-type': 'application/json', accept: 'audio/mpeg' },
        body: JSON.stringify({ text: texto, model_id: XI_MODEL, ...(v25 && { language_code: 'pt' }),
          voice_settings: { stability: 0.45, similarity_boost: 0.8, style: 0.2, use_speaker_boost: true, speed: 1.05 } }),
      });
    }
    // Verificação EXTRA: se todas as vozes falharam, confirma créditos na conta.
    const v = await xiVerificarCreditos(i);
    if (v.ok) {
      console.log(`ElevenLabs: créditos confirmados (${v.restante} restantes) — erro provavelmente de voz/modelo.`);
    }
    return r;
  });
};

const XI_STT = process.env.ELEVENLABS_STT_MODEL || 'scribe_v1'; // transcrição de voz (usada no app, onde o reconhecimento do Chrome não existe)
const bodyBuf = (req, max = 25e6) => new Promise((ok, no) => {
  const a = []; let n = 0;
  req.on('data', c => { n += c.length; if (n > max) { req.destroy(); no(new Error('áudio grande demais')); } else a.push(c); });
  req.on('end', () => ok(Buffer.concat(a))); req.on('error', no);
});

// anexos: o corpo do POST é o próprio arquivo (sem multipart, sem dependências). Grava direto no disco.
const MIDIA_MAX = 200 * 1024 * 1024; // 200 MB
const MIDIA_EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/jpg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp',
  'image/svg+xml': '.svg', 'image/bmp': '.bmp', 'image/avif': '.avif', 'video/mp4': '.mp4', 'video/webm': '.webm',
  'video/quicktime': '.mov', 'video/x-m4v': '.m4v', 'video/ogg': '.ogv', 'video/x-matroska': '.mkv' };
function receberMidia(req, destino) { // devolve os bytes gravados; recusa acima do limite sem encher o disco
  return new Promise((ok, no) => {
    let n = 0, excedeu = false, fim = false;
    const w = fs.createWriteStream(destino);
    const falha = e => { if (fim) return; fim = true; try { w.destroy(); } catch {} fs.rm(destino, { force: true }, () => {}); no(e); };
    req.on('data', c => { n += c.length; if (n > MIDIA_MAX) { excedeu = true; return; } w.write(c); });
    req.on('end', () => { if (fim) return; if (excedeu) return falha(new Error('arquivo grande demais (o limite é 200 MB)')); w.end(); });
    req.on('error', falha); w.on('error', falha);
    w.on('finish', () => { if (!fim) { fim = true; ok(n); } });
  });
}
const nomeSeguro = s => { const b = path.basename(String(s || '')).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().slice(0, 120); return b || 'anexo'; };
const caminhoMidia = arq => { const f = path.join(MIDIA, path.basename(String(arq || ''))); return f.startsWith(MIDIA + path.sep) ? f : null; };

const ocFetch = (() => { try { return require('undici').fetch; } catch { return globalThis.fetch; } })();
const oc = (p, method = 'GET', body, signal, semDiretorio = false) => ocFetch(OC + p + (semDiretorio || (apiOpenCode === 2 && p.startsWith('/api/')) ? '' : (p.includes('?') ? '&' : '?') + 'directory=' + encodeURIComponent(WORKDIR)), {
  method, signal: signal, // sem tempo limite: respostas longas (pesquisas) não são cortadas
  headers: { 'content-type': 'application/json', ...(AUTH && { authorization: AUTH }) },
  body: body && JSON.stringify(body),
});
const erroOpenCode = (j, status) => j?.message || j?.error?.message || j?.error?.data?.message || j?.data?.message || j?.data?.error?.message || j?.error || j?.name || `OpenCode respondeu ${status}`;
let ocAuth = false, apiOpenCode = 1;
const ping = async () => { // curto: se algo estiver parado na porta, não prende a ponte
  const t = Date.now();
  try {
    const v2 = await oc('/api/info', 'GET', undefined, AbortSignal.timeout(3000), true);
    const ct2 = v2.headers.get('content-type') || '';
    if (v2.ok && ct2.includes('application/json')) { apiOpenCode = 2; ocAuth = false; return Date.now() - t; }
    const r = await oc('/global/health', 'GET', undefined, AbortSignal.timeout(3000), true);
    const ct = r.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return -1;
    ocAuth = r.status === 401 || r.status === 403;
    if (r.ok) apiOpenCode = 1;
    return r.ok ? Date.now() - t : -1;
  }
  catch { return -1; }
};
const up = async () => (await ping()) >= 0;
const cfg = () => { try { return JSON.parse(fs.readFileSync(path.join(WORKDIR, 'opencode.json'), 'utf8')); } catch { return {}; } };
function limparOpcoesRaciocinioIncompativeis() {
  const f = path.join(WORKDIR, 'opencode.json');
  try {
    const c = JSON.parse(fs.readFileSync(f, 'utf8'));
    let mudou = false;
    // OpenCode V2 usa "agents" (plural). "agent" (singular) é V1: o "system" cai em
    // request.body.system, que o V2 preserva mas não envia ao modelo.
    if (c.agent && typeof c.agent === 'object') {
      if (!c.agents || typeof c.agents !== 'object') c.agents = {};
      for (const [id, agente] of Object.entries(c.agent)) {
        if (!agente || typeof agente !== 'object') continue;
        c.agents[id] = { ...(c.agents[id] || {}), ...agente };
      }
      delete c.agent; mudou = true;
    }
    // Converta as definições V1 de agente para o formato nativo do OpenCode V2.
    if (c.agents && typeof c.agents === 'object') {
      for (const [id, agente] of Object.entries(c.agents)) {
        if (!agente || typeof agente !== 'object') continue;
        if (Object.prototype.hasOwnProperty.call(agente, 'prompt')) {
          if (!Object.prototype.hasOwnProperty.call(agente, 'system')) agente.system = agente.prompt;
          delete agente.prompt; mudou = true;
        }
        for (const chave of ['thinking', 'reasoningEffort']) {
          if (Object.prototype.hasOwnProperty.call(agente, chave)) { delete agente[chave]; mudou = true; }
        }
      }
    }
    for (const modelo of Object.values(c.provider?.opencode?.models || {})) {
      const opcoes = modelo?.options;
      if (opcoes && Object.prototype.hasOwnProperty.call(opcoes, 'thinking')) { delete opcoes.thinking; mudou = true; }
      if (opcoes && Object.prototype.hasOwnProperty.call(opcoes, 'reasoningEffort')) { delete opcoes.reasoningEffort; mudou = true; }
    }
    if (mudou) { fs.writeFileSync(f, JSON.stringify(c, null, 2) + '\n'); console.log('Removi a opção thinking incompatível do opencode.json.'); }
  } catch (e) { console.log('⚠ Não consegui ajustar o opencode.json:', e.message); }
}

// ---- iniciar/encontrar o OpenCode (com motivo claro quando falha) ----
const WIN = process.platform === 'win32';
const OC_LOG = path.join(path.dirname(DATA_FILE), 'opencode.log'); // tudo que o OpenCode imprime ao ser iniciado por aqui
let ocProc = null;   // só existe se foi esta ponte que iniciou o OpenCode
let ocFalha = '';    // último motivo de falha (aparece na tela e no /api/status)
let ocSaida = '';    // últimas linhas impressas pelo OpenCode
let iniciando = null, ultimaTentativa = 0;
const dorme = ms => new Promise(r => setTimeout(r, ms));
const anotar = d => { ocSaida = (ocSaida + d).slice(-4000); if (process.stdout.isTTY) process.stdout.write(d); try { fs.appendFileSync(OC_LOG, d); } catch {} };
const fim = () => ocSaida.replace(/\x1b\[[0-9;]*m/g, '').replace(/\s+/g, ' ').trim().slice(-300);

function pararOpenCode() {
  if (!ocProc) return;
  try { WIN ? spawn('taskkill', ['/pid', String(ocProc.pid), '/T', '/F'], { stdio: 'ignore' }) : ocProc.kill(); } catch {}
  ocProc = null;
}
function pararNucleo() {
  // Encerra timers e garante que memória/auditoria sejam gravadas antes de sair.
  try { proativoCore?.parar?.(); } catch {}
  try { memoriaCore?.encerrar?.(); } catch {}
  try { armazemCore?.flush?.(); } catch {}
}
process.on('exit', () => { pararNucleo(); pararOpenCode(); });
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { pararNucleo(); pararOpenCode(); process.exit(0); });

// ---- descobrir onde o OpenCode está instalado (veja achar-opencode.js) ----
const { acharOpenCode, PATH_TODO } = require('./achar-opencode');
let ocNaoAchou = false;
function permitirCofre() { // o agente precisa poder ler o cofre do Obsidian, mesmo que ele esteja fora da pasta do usuário
  const v = obs.cofre(); if (!v) return;
  const norm = p => path.resolve(p).replace(/\\/g, '/').toLowerCase();
  if (norm(v).startsWith(norm(os.homedir()) + '/')) return;
  const f = path.join(WORKDIR, 'opencode.json');
  try {
    const c = JSON.parse(fs.readFileSync(f, 'utf8')), g = v.replace(/\\/g, '/').replace(/\/$/, '') + '/**';
    c.permission ||= {}; if (c.permission.external_directory === 'allow') return;
    if (typeof c.permission.external_directory !== 'object' || !c.permission.external_directory) c.permission.external_directory = {};
    if (c.permission.external_directory[g] !== 'allow') { c.permission.external_directory[g] = 'allow'; fs.writeFileSync(f, JSON.stringify(c, null, 2) + '\n'); console.log('Cofre do Obsidian liberado para leitura no opencode.json.'); }
  } catch (e) { console.log('⚠ Não consegui liberar o cofre no opencode.json:', e.message); }
}
const portaOcupada = p => new Promise(ok => { const s = net.connect(p, '127.0.0.1'); s.once('connect', () => { s.destroy(); ok(true); }); s.once('error', () => ok(false)); s.setTimeout(1500, () => { s.destroy(); ok(false); }); });
const portaLivre = () => new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

async function iniciar() {
  ultimaTentativa = Date.now();
  ocNaoAchou = false;
  limparOpcoesRaciocinioIncompativeis();
  if (await up()) {
    if (apiOpenCode === 2) {
      // verifica se o OpenCode já rodando tem o agente "furana"; se não, inicia um próprio
      const agentes = await hasAgent();
      if (agentes) { ocFalha = ''; return true; }
      console.log('O OpenCode na porta reservada não tem o agente "furana"; iniciando um próprio...');
      const u = new URL(OC); u.port = String(await portaLivre()); OC = u.origin;
      agenteOk = null; agenteEm = 0; // reset cache for new instance
    }
    // Se outro processo ocupou até a porta reservada do Furana com a API V1,
    // deixe esse processo intacto e inicie o V2 em uma porta livre.
    if (process.env.OPENCODE_URL) { ocFalha = `O servidor configurado em ${OC} é OpenCode V1; o Beam Free do Furana precisa da API V2.`; return false; }
    const u2 = new URL(OC); if (!u2.port) { u2.port = String(await portaLivre()); OC = u2.origin; }
  }
  if (ocAuth) { ocFalha = `O OpenCode em ${OC} está pedindo senha. Coloque OPENCODE_SERVER_PASSWORD (e OPENCODE_SERVER_USERNAME, se mudou) no arquivo .env.`; return false; }
  const u = new URL(OC);
  if (!/^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname)) { ocFalha = `Não há resposta de ${OC}. Confira se o OpenCode está rodando lá.`; return false; }

  if (!ocProc) { // ainda não há um OpenCode iniciado por nós: inicia
    let port = +u.port || 4096;
    if (await portaOcupada(port)) { // algo ocupa a porta mas não é um OpenCode que responda: usa outra porta
      const nova = await portaLivre(); console.log(`Porta ${port} ocupada por outro programa; usando ${nova}.`);
      u.port = String(nova); OC = u.origin; port = nova;
    }
    agenteOk = null; agenteEm = 0; // reset agent cache: new OpenCode instance
    permitirCofre();
    let bin = acharOpenCode(), viaSistema = false;
    if (!bin) { bin = 'opencode'; viaSistema = true; console.log('Não localizei o arquivo do OpenCode; deixando o próprio sistema tentar o comando "opencode"…'); }
    console.log('Iniciando o OpenCode:', bin);
    ocSaida = ''; try { fs.mkdirSync(path.dirname(OC_LOG), { recursive: true }); fs.writeFileSync(OC_LOG, `# ${new Date().toISOString()} ${bin} serve --port ${port}\n`); } catch {}
    const env = { ...process.env, OPENCODE_ENABLE_EXA: '1', OPENCODE_SERVER_PASSWORD: process.env.OPENCODE_SERVER_PASSWORD || 'furana-local' };
    for (const k of Object.keys(env)) if (/^path$/i.test(k)) delete env[k];
    env[WIN ? 'Path' : 'PATH'] = PATH_TODO().join(path.delimiter); // PATH atualizado: o "opencode.cmd" do npm precisa achar o node
    const args = ['serve', '--port', String(port), '--hostname', '127.0.0.1'], opt = { cwd: WORKDIR, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env }; // EXA = busca na web
    const comShell = viaSistema || /\.(cmd|bat)$/i.test(bin); // .cmd (npm) e o comando puro precisam de shell; .exe não
    const p = comShell ? spawn(`${viaSistema ? bin : '"' + bin + '"'} ${args.join(' ')}`, { ...opt, shell: true }) : spawn(bin, args, opt);
    ocProc = p; p.stdout.on('data', anotar); p.stderr.on('data', anotar);
    const naoAchei = () => { ocNaoAchou = true; ocFalha = WIN ? 'Não encontrei o OpenCode neste computador. No menu Furana, escolha "Localizar o OpenCode…" e aponte o arquivo (opencode.exe, opencode-cli.exe ou opencode.cmd). Ou instale a versão de linha de comando: npm i -g opencode-ai' : 'Não encontrei o OpenCode neste computador. No menu Furana, escolha "Localizar o OpenCode…" e aponte o executável opencode ou opencode-cli. Ou instale via: npm i -g opencode-ai'; console.log('⚠', ocFalha); };
    p.on('error', e => { if (ocProc === p) ocProc = null; if (viaSistema || e.code === 'ENOENT') naoAchei(); else ocFalha = `Não consegui executar "${bin}": ${e.message}`; });
    p.on('exit', (code, sig) => { if (ocProc !== p) return; ocProc = null;
      if (viaSistema && (code === 127 || code === 9009)) return naoAchei(); // "comando não encontrado" (sh = 127, cmd = 9009)
      ocFalha = `O OpenCode encerrou sozinho (código ${code ?? sig}).${fim() ? ' Ele disse: ' + fim() : ''}`; console.log('⚠', ocFalha); });
  }
  for (let i = 0; i < 120; i++) { // até 60 s: o primeiro start do OpenCode pode ser lento (antivírus, banco de dados novo)
    const mSen = /server password\s+(\S+)/.exec(ocSaida.replace(/\x1b\[[0-9;]*m/g, ''));
    if (mSen) { AUTH = 'Basic ' + Buffer.from(`opencode:${mSen[1]}`).toString('base64'); }
    // só tenta conectar depois de ter a senha (senão o up() falha com 401 e trava)
    if (await up()) { ocFalha = ''; agenteOk = null; console.log('OpenCode pronto em', OC); return true; }
    if (!ocProc) return false; // morreu: ocFalha já diz o motivo
    await dorme(500);
  }
  ocFalha = `O OpenCode foi iniciado, mas não respondeu em 60 s.${fim() ? ' Ele disse: ' + fim() : ''}`; console.log('⚠', ocFalha);
  return false;
}
const garantir = () => iniciando ||= iniciar().catch(e => { ocFalha = 'Erro ao iniciar o OpenCode: ' + (e.message || e); console.log('⚠', ocFalha); return false; }).finally(() => { iniciando = null; }); // uma tentativa por vez; nunca rejeita
const ensureOpenCode = garantir;

let sid = null; // uma sessão contínua = a Furana lembra da conversa
// A API V2 usa Model.Ref { providerID, id }; modelID existe apenas em outras respostas da API.
const refModelo = id => { const [providerID, ...m] = String(id || '').split('/'); return { providerID, id: m.join('/') }; };
const session = async (modelo = MODEL) => {
  if (sid) return sid;
  if (apiOpenCode === 2) {
    const r = await oc('/api/session', 'POST', { title: 'Furana', agent: AGENTE, model: refModelo(modelo), location: { directory: WORKDIR } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(erroOpenCode(j, r.status));
    return sid = j.data?.id;
  }
  return sid = (await (await oc('/session', 'POST', { title: 'Furana' })).json()).id;
};
const persona = () => {
  const base = fs.readFileSync(path.join(__dirname, 'persona.md'), 'utf8');
  const p = personalidadeInfo(personalidadeAtual());
  if (p && p.id !== 'furana' && p.prompt) {
    return `${base}\n\n# PERSONALIDADE ATIVA (SOBREPÕE O NOME E IDENTIDADE ACIMA)\nSeu nome agora é **${p.nome}** (não Furana). Especialidade: ${p.especialidade}.\n${p.prompt}\nMantenha obrigatoriamente todas as tags [emo:...], blocos \`\`\`ui, regras de voz curta e controle de PC.`;
  }
  return base;
};

let agenteOk = null, agenteEm = 0;
async function hasAgent() { // o agente "furana" vem do opencode.json desta pasta (cache de 30 s)
  if (agenteOk !== null && Date.now() - agenteEm < 30e3) return agenteOk;
  try {
    const l = await (await oc(apiOpenCode === 2 ? '/api/agent' : '/agent', 'GET', undefined, undefined, apiOpenCode === 2)).json();
    const lista = apiOpenCode === 2 ? l.data : l;
    agenteOk = Array.isArray(lista) && lista.some(a => (a.name || a.id) === AGENTE);
  } catch { agenteOk = false; }
  agenteEm = Date.now(); return agenteOk;
}
const abortar = () => { if (sid) oc(apiOpenCode === 2 ? `/api/session/${sid}/interrupt` : `/session/${sid}/abort`, 'POST').catch(() => {}); };

const lerDados = () => { try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch { return null; } };
const PRECISA = /agenda|calend|compromiss|reuni|evento|marc|marq|desmarc|remarc|lembr|alarm|amanh|hoje|semana|m[eê]s\b|hor[aá]rio|livre|dispon|tarefa|prazo|kanban|pend[eê]n|mapa|nota|anot/i;
const PRECISA_EMAIL = /email|e-mail|caixa.*entrada|inbox|mensagem.*recebid|correio|mail/i;
const PRECISA_SPOTIFY = /spotify|m[uú]sica|toca|toque|play|playlist|pausar|pause|volume|faixa|can[cç][aã]o|álbum|artista/i;
const PRECISA_PC = /\b(?:pc|computador|mouse|teclado|janela|discord|clicar|digitar|screenshot|print\s+da\s+tela|captur(?:ar|e)\s+(?:a\s+)?tela|ver\s+(?:a\s+)?tela|olhar\s+(?:a\s+)?tela|compartilhar\s+(?:a\s+)?tela|controle(?:\s+do\s+pc)?|desktop)\b/i;
const PRECISA_PENTEST = /pentest|metasploit|wireshark|aircrack|hydra|burp|john|sherlock|red.?tiger|seguran[çc]a ofensiva|portscan|nmap|vulnerabilid|exploit|osint|recon|aimap|voidaccess|strix|ipinfo/i;
const PRECISA_REPOS = /ipinfo|netryx|astra|aimap|voidaccess|open.?notebook|notebooklm|ai.?job.?search|vagas?\b|strix|comfyui|geolocaliz|consulta.?ip/i;
const PRECISA_LOCALSEND = /localsend|enviar arquivo|compartilhar arquivo|mandar arquivo|transferir arquivo|enviar pasta/i;
const PRECISA_MICKEY = /mickey|kvm|compartilhar teclado|compartilhar mouse|trocar de pc|mudar de computador|outro pc|outro computador/i;
const PRECISA_LOCAL = /\b(clima|tempo|temperatura|previs[aã]o|chuva|calor|frio|onde\s+estou|minha\s+localiza[çc][aã]o|minha\s+cidade|perto\s+de\s+mim|pr[oó]ximo\s+(?:a\s+mim|aqui|de\s+mim)|aqui\s+na\s+cidade|restaurante|farm[aá]cia|hospital|mercado|posto|padaria|shopping|hotel|endereco|endere[çc]o|rota|mapa)\b/i;
const PRECISA_PESQUISA = /\b(pesquis[ae]|busqu[ae]|buscar|procur[ae]|encontr[ae]|o\s+que\s+[eé]|quem\s+[eé]|quais\s+s[aã]o|onde\s+fica|como\s+funciona|not[ií]cia|foto|imagem|site|link|pre[çc]o|cota[çc][aã]o|d[oó]lar|clima|temperatura|previs[aã]o|melhores|perto\s+de\s+mim|pr[oó]ximo)\b/i;

async function obterLocalizacaoPC(forcar = false) {
  if (!forcar && global._pcLocationCache && Date.now() - global._pcLocationCache.em < 30 * 60e3) {
    return global._pcLocationCache.dados;
  }
  const padrao = { ok: false, lat: -23.5505, lon: -46.6333, city: 'São Paulo', regionName: 'São Paulo', country: 'Brasil', timezone: 'America/Sao_Paulo' };
  try {
    const ss = lerSettings();
    if (ss.localizacaoManual && ss.localizacaoManual.city) {
      const d = { ok: true, ...padrao, ...ss.localizacaoManual, origem: 'manual' };
      global._pcLocationCache = { em: Date.now(), dados: d };
      return d;
    }
  } catch {}
  try {
    const r = await fetch('http://ip-api.com/json/?fields=status,country,countryCode,regionName,city,lat,lon,timezone,isp', { signal: AbortSignal.timeout(4000) });
    if (r.ok) {
      const g = await r.json();
      if (g && g.status === 'success' && Number.isFinite(g.lat) && Number.isFinite(g.lon)) {
        const d = {
          ok: true,
          lat: g.lat,
          lon: g.lon,
          city: g.city || g.regionName || padrao.city,
          regionName: g.regionName || '',
          country: g.country || '',
          timezone: g.timezone || padrao.timezone,
          origem: 'ip',
        };
        global._pcLocationCache = { em: Date.now(), dados: d };
        return d;
      }
    }
  } catch {}
  global._pcLocationCache = { em: Date.now(), dados: padrao };
  return padrao;
}

async function obterClimaParaLocal(loc) {
  const wUrl = `https://api.open-meteo.com/v1/forecast?latitude=${loc.lat}&longitude=${loc.lon}&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m&hourly=temperature_2m,precipitation_probability&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1`;
  const rW = await fetch(wUrl, { signal: AbortSignal.timeout(5500) });
  if (!rW.ok) throw new Error('HTTP ' + rW.status);
  const j = await rW.json();
  const wmo = c => {
    if (c === 0) return 'Céu limpo';
    if (c <= 3) return 'Parcialmente nublado';
    if (c === 45 || c === 48) return 'Neblina';
    if (c >= 51 && c <= 57) return 'Garoa';
    if (c >= 61 && c <= 67) return 'Chuva';
    if (c >= 71 && c <= 77) return 'Neve';
    if (c >= 80 && c <= 82) return 'Pancadas de chuva';
    if (c >= 95) return 'Tempestade';
    return 'Nublado';
  };
  const temp = Math.round(j.current?.temperature_2m ?? 0);
  const sensacao = Math.round(j.current?.apparent_temperature ?? temp);
  const umidade = Math.round(j.current?.relative_humidity_2m ?? 0);
  const vento = Math.round(j.current?.wind_speed_10m ?? 0);
  const cond = wmo(Number(j.current?.weather_code ?? 0));
  const min = Math.round(j.daily?.temperature_2m_min?.[0] ?? temp);
  const max = Math.round(j.daily?.temperature_2m_max?.[0] ?? temp);
  const agoraHora = new Date().getHours();
  const times = j.hourly?.time || [];
  const temps = j.hourly?.temperature_2m || [];
  const probs = j.hourly?.precipitation_probability || [];
  const hours = [];
  for (let i = 0; i < times.length && hours.length < 4; i++) {
    const h = parseInt(String(times[i]).slice(11, 13), 10);
    if (Number.isFinite(h) && h > agoraHora) {
      hours.push([`${String(h).padStart(2, '0')}h`, Math.round(temps[i] ?? temp), `${Math.round(probs[i] ?? 0)}%`]);
    }
  }
  return { ok: true, temp, sensacao, umidade, vento, cond, city: loc.city, regionName: loc.regionName, country: loc.country, lat: loc.lat, lon: loc.lon, min, max, hours };
}

function extrairQueryPesquisa(texto) {
  return String(texto || '')
    .replace(/^(?:por favor\s*,?\s*)?(?:furana|nexus|atlas|orion|echo|cipher|helix|vortex|prometheus)\s*[:,]?\s*/i, '')
    .replace(/^(?:pesquis[ae]|busqu[ae]|buscar|procur[ae]|encontr[ae]|me\s+diz(?:e)?|me\s+fale|qual\s+[eé]|o\s+que\s+[eé]|quem\s+[eé]|onde\s+fica)\s+(?:sobre|por|a|o|um|uma|uns|umas)?\s*/i, '')
    .replace(/\b(?:perto de mim|aqui perto|pr[oó]ximo a mim|na minha cidade)\b/gi, '')
    .replace(/[?!.]+$/g, '')
    .trim();
}

async function buscarPesquisaComMidia(texto, loc) {
  const qRaw = extrairQueryPesquisa(texto) || String(texto || '').trim();
  const qEnc = encodeURIComponent(qRaw);
  const imagens = [];
  const links = [];
  const notas = [];
  const addLink = (titulo, url, fonte) => {
    if (!url || !/^https?:\/\//i.test(url)) return;
    if (links.some(x => x.url === url)) return;
    let host = fonte || '';
    try { host = host || new URL(url).hostname.replace(/^www\./, ''); } catch {}
    links.push({ titulo: String(titulo || host).slice(0, 80), url, fonte: host });
  };
  const addImg = (url, alt, link) => {
    if (!url || !/^https?:\/\//i.test(url)) return;
    if (imagens.some(x => x.url === url)) return;
    imagens.push({ url, alt: String(alt || qRaw).slice(0, 80), link: link || url });
  };

  const tarefas = [];

  if (/\b(clima|tempo|temperatura|previs[aã]o|chuva|calor|frio)\b/i.test(texto) && loc) {
    tarefas.push(obterClimaParaLocal(loc).then(w => {
      notas.push(`Clima atual em ${w.city}${w.regionName ? ', ' + w.regionName : ''}: ${w.temp}°C (sensação ${w.sensacao}°C), ${w.cond}, mín ${w.min}°C / máx ${w.max}°C, umidade ${w.umidade}%, vento ${w.vento} km/h.`);
      addLink(`Previsão Open-Meteo (${w.city})`, `https://www.openstreetmap.org/#map=11/${loc.lat}/${loc.lon}`, 'openstreetmap.org');
    }).catch(() => {}));
  }

  if (loc && /\b(perto|pr[oó]xim|onde\s+fica|restaurante|farm[aá]cia|hospital|mercado|posto|padaria|caf[eé]|banco|loja|shopping|hotel|bar|pizzaria|academia|local|endere[çc]o)\b/i.test(texto)) {
    const viewbox = `${(loc.lon - 0.18).toFixed(4)},${(loc.lat + 0.18).toFixed(4)},${(loc.lon + 0.18).toFixed(4)},${(loc.lat - 0.18).toFixed(4)}`;
    const qLocal = encodeURIComponent(`${qRaw} ${loc.city}`);
    tarefas.push(fetch(`https://nominatim.openstreetmap.org/search?q=${qLocal}&format=jsonv2&limit=5&viewbox=${viewbox}`, {
      signal: AbortSignal.timeout(4500),
      headers: { 'user-agent': 'FuranaDesktop/0.5 (pesquisa-local)' },
    }).then(r => r.ok ? r.json() : []).then(arr => {
      if (Array.isArray(arr) && arr.length) {
        const nomes = arr.slice(0, 4).map(p => p.display_name).join(' | ');
        notas.push(`Locais encontrados perto de ${loc.city}: ${nomes}`);
        for (const p of arr.slice(0, 4)) {
          const osmUrl = `https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lon}#map=16/${p.lat}/${p.lon}`;
          addLink(p.name || p.display_name.split(',')[0], osmUrl, 'Mapa OSM');
        }
      }
    }).catch(() => {}));
  }

  tarefas.push(fetch(`https://pt.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${qEnc}&gsrlimit=3&prop=extracts|pageimages|info&exintro=1&explaintext=1&exchars=320&piprop=thumbnail&pithumbsize=320&inprop=url&format=json&origin=*`, {
    signal: AbortSignal.timeout(4500),
    headers: { 'user-agent': 'FuranaDesktop/0.5' },
  }).then(r => r.ok ? r.json() : null).then(j => {
    const pages = Object.values(j?.query?.pages || {});
    pages.sort((a, b) => (a.index || 99) - (b.index || 99));
    for (const p of pages) {
      if (p.extract) notas.push(`Wikipédia (${p.title}): ${p.extract}`);
      if (p.thumbnail?.source) addImg(p.thumbnail.source, p.title, p.fullurl);
      if (p.fullurl) addLink(p.title, p.fullurl, 'pt.wikipedia.org');
    }
  }).catch(() => {}));

  tarefas.push(fetch(`https://api.duckduckgo.com/?q=${qEnc}&format=json&no_html=1&skip_disambig=1&kl=br-pt`, {
    signal: AbortSignal.timeout(4000),
  }).then(r => r.ok ? r.json() : null).then(d => {
    if (!d) return;
    if (d.AbstractText) notas.push(`Resumo web: ${d.AbstractText}`);
    if (d.Image) addImg(d.Image.startsWith('http') ? d.Image : 'https://duckduckgo.com' + d.Image, d.Heading || qRaw, d.AbstractURL);
    if (d.AbstractURL) addLink(d.Heading || qRaw, d.AbstractURL, d.AbstractSource);
    for (const rt of (d.RelatedTopics || []).slice(0, 3)) {
      if (rt?.FirstURL && rt?.Text) addLink(rt.Text.slice(0, 75), rt.FirstURL, 'duckduckgo.com');
      if (rt?.Icon?.URL) addImg(rt.Icon.URL.startsWith('http') ? rt.Icon.URL : 'https://duckduckgo.com' + rt.Icon.URL, rt.Text, rt.FirstURL);
    }
  }).catch(() => {}));

  tarefas.push(fetch(`https://html.duckduckgo.com/html/?q=${qEnc}&kl=br-pt`, {
    signal: AbortSignal.timeout(4500),
    headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36' },
  }).then(r => r.ok ? r.text() : '').then(html => {
    if (!html) return;
    const dec = s => String(s || '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
    const reRes = /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    let m;
    while ((m = reRes.exec(html)) && links.length < 6) {
      let href = m[1];
      if (href.includes('uddg=')) {
        try { href = decodeURIComponent(new URL('https://duckduckgo.com' + href).searchParams.get('uddg') || href); } catch {}
      }
      const title = dec(m[2]);
      if (/^https?:\/\//i.test(href) && title) addLink(title, href);
    }
  }).catch(() => {}));

  // 5) DuckDuckGo Imagens (thumbnails rápidos + URL original)
  tarefas.push((async () => {
    try {
      const ua = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36';
      const r1 = await fetch(`https://duckduckgo.com/?q=${qEnc}&iax=images&ia=images`, {
        signal: AbortSignal.timeout(4000),
        headers: { 'user-agent': ua },
      });
      if (!r1.ok) return;
      const h1 = await r1.text();
      const vqd = (h1.match(/vqd=["']?([0-9-]+)["']?/i) || h1.match(/vqd%3D([0-9-]+)/i) || [])[1];
      if (!vqd) return;
      const r2 = await fetch(`https://duckduckgo.com/i.js?l=br-pt&o=json&q=${qEnc}&vqd=${encodeURIComponent(vqd)}&f=,,,&p=1`, {
        signal: AbortSignal.timeout(4000),
        headers: { 'user-agent': ua, referer: 'https://duckduckgo.com/' },
      });
      if (!r2.ok) return;
      const j = await r2.json().catch(() => null);
      for (const it of (j?.results || []).slice(0, 6)) {
        const imgUrl = it.thumbnail || it.image;
        if (imgUrl) addImg(imgUrl, it.title || qRaw, it.url || it.image || imgUrl);
        if (it.url && it.title && links.length < 5) addLink(it.title, it.url);
      }
    } catch {}
  })());

  await Promise.allSettled(tarefas);
  addLink(`Buscar “${qRaw.slice(0, 35)}” no Google`, `https://www.google.com/search?q=${qEnc}`, 'google.com');
  return {
    imagens: imagens.slice(0, 4),
    links: links.slice(0, 5),
    resumoContexto: notas.slice(0, 4).join('\n'),
  };
}

function extrairGraficosDoTexto(texto) {
  const graficos = [];
  const raw = String(texto || '');
  const reBloco = /```(?:ui|json)?\s*([\s\S]*?)```/gi;
  let m;
  while ((m = reBloco.exec(raw)) && graficos.length < 3) {
    try {
      const parsed = JSON.parse(m[1].trim());
      for (const item of [].concat(parsed)) {
        if (item && (item.type === 'chart' || item.type === 'stats' || item.type === 'table')) {
          graficos.push(item);
        }
      }
    } catch {}
  }
  const matchTab = raw.match(/(\|[^\n]+\|\r?\n\|[-:\s|]+\|\r?\n(?:\|[^\n]+\|\r?\n?)+)/);
  if (matchTab && !graficos.some(g => g.type === 'chart')) {
    const linhas = matchTab[0].split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (linhas.length >= 3) {
      const cab = linhas[0].slice(1, -1).split('|').map(s => s.trim());
      const rows = linhas.slice(2).filter(l => /^\|.+/.test(l)).map(l => l.slice(1, -1).split('|').map(s => s.trim()));
      const vals = rows.map(r => parseFloat(String(r[1] || '').replace(/[^0-9.,-]/g, '').replace(',', '.')));
      if (rows.length && vals.every(v => Number.isFinite(v))) {
        graficos.push({
          type: 'chart',
          kind: /pizza|torta|porcent/i.test(raw) ? 'pie' : /linha|evolu|tend/i.test(raw) ? 'line' : 'bar',
          title: cab[1] || cab[0] || 'Gráfico',
          labels: rows.map(r => r[0]),
          series: [{ name: cab[1] || 'Valor', data: vals }],
        });
      }
    }
  }
  return graficos.slice(0, 2);
}

function ehUrlImagem(u) {
  return /^https?:\/\//i.test(u || '') && (/\.(?:png|jpe?g|webp|gif|avif)(?:\?|$)/i.test(u) || /encrypted-tbn\d*\.gstatic\.com|tse\d*\.mm\.bing\.net|ytimg\.com|wikimedia\.org.*\/thumb/i.test(u));
}

function extrairMidiaDoTexto(texto, base = {}) {
  const imagens = [...(base.imagens || [])];
  const links = [...(base.links || [])];
  const graficos = extrairGraficosDoTexto(texto);
  const reUi = /```(?:ui|json)?\s*([\s\S]*?)```/gi;
  let mu;
  while ((mu = reUi.exec(String(texto || '')))) {
    try {
      const parsed = JSON.parse(mu[1].trim());
      for (const item of [].concat(parsed)) {
        if (item?.type === 'image' && /^https?:\/\//i.test(item.url || '')) {
          if (!imagens.some(x => x.url === item.url)) imagens.push({ url: item.url, alt: item.prompt || item.title || 'Imagem', link: item.url });
        }
        if (item?.type === 'cards' && Array.isArray(item.items)) {
          for (const it of item.items) {
            const uImg = [it.image, it.img, it.thumbnail, it.src, ehUrlImagem(it.url) ? it.url : ''].find(x => /^https?:\/\//i.test(x || ''));
            if (uImg && !imagens.some(x => x.url === uImg)) imagens.push({ url: uImg, alt: it.title || 'Foto', link: it.link || (!ehUrlImagem(it.url) ? it.url : uImg) });
          }
        }
      }
    } catch {}
  }
  const mdImg = /!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/gi;
  let m;
  while ((m = mdImg.exec(String(texto || ''))) && imagens.length < 6) {
    if (!imagens.some(x => x.url === m[2])) imagens.push({ url: m[2], alt: m[1] || 'Imagem', link: m[2] });
  }
  const mdLink = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/gi;
  while ((m = mdLink.exec(String(texto || ''))) && links.length < 6) {
    if (ehUrlImagem(m[2])) {
      if (!imagens.some(x => x.url === m[2])) imagens.push({ url: m[2], alt: m[1] || 'Foto', link: m[2] });
    } else if (!links.some(x => x.url === m[2])) {
      links.push({ titulo: m[1], url: m[2], fonte: '' });
    }
  }
  const bareUrl = /(?:^|[\s(])(https?:\/\/[^\s)<>]+)/gi;
  while ((m = bareUrl.exec(String(texto || ''))) && links.length < 6) {
    const u = m[1].replace(/[.,;!?]+$/, '');
    if (ehUrlImagem(u)) {
      if (!imagens.some(x => x.url === u)) imagens.push({ url: u, alt: 'Foto', link: u });
    } else if (!links.some(x => x.url === u)) {
      let host = ''; try { host = new URL(u).hostname.replace(/^www\./, ''); } catch {}
      links.push({ titulo: host || u, url: u, fonte: host });
    }
  }
  return { imagens: imagens.slice(0, 6), links: links.filter(l => !ehUrlImagem(l.url)).slice(0, 5), graficos };
}

async function chamarGeminiDireto({ promptText, sistema, image, imagensExtras = [], signal, modeloId = 'gemini-2.5-flash' }) {
  const key = String(lerSettings().gemini || process.env.GEMINI_API_KEY || '').trim();
  if (!key) throw new Error('GEMINI_API_KEY não configurada');
  const mod = String(modeloId || 'gemini-2.5-flash').replace(/^(?:gemini-api|google)\//i, '') || 'gemini-2.5-flash';
  const parts = [{ text: promptText }];
  const addImgData = (dataUrl) => {
    const mm = /^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i.exec(String(dataUrl || ''));
    if (mm) parts.push({ inlineData: { mimeType: mm[1], data: mm[2] } });
  };
  if (image) addImgData(image);
  for (const ex of imagensExtras) if (ex?.dataUrl) addImgData(ex.dataUrl);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(mod)}:generateContent?key=${encodeURIComponent(key)}`;
  const r = await xiFetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    signal,
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: sistema }] },
      contents: [{ role: 'user', parts }],
      generationConfig: { temperature: 0.7 },
    }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error?.message || `Gemini HTTP ${r.status}`);
  const txt = (j?.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('\n').trim();
  return {
    reply: txt || 'Pronto.',
    uso: { tokens: j?.usageMetadata?.totalTokenCount || 0, custo: 0, modelo: `gemini-api/${mod}` },
  };
}

function escolherModeloRapidoHibrido(ss, temImagem = false) {
  const pref = String(ss?.modeloRapidoPesquisa || '').trim();
  if (pref) return pref;
  const exts = provedoresExternos.listar().filter(m => m.disponivel && !m.imagem && (!temImagem || m.visao));
  if (exts.length) {
    const flash = exts.find(m => /flash|fast|llama-3\.3/i.test(m.id));
    return (flash || exts[0]).id;
  }
  if (ss?.gemini || process.env.GEMINI_API_KEY) return 'gemini-api/gemini-2.5-flash';
  return '';
}
const lin = x => String(x ?? '').replace(/\s+/g, ' ').slice(0, 100);
function contexto(texto, forcar = false) {  // só quando o pedido fala de agenda/tarefas/mapas/notas: o resumo vai junto, sem ferramentas
  if (!forcar && !PRECISA.test(texto)) return '';
  const d = lerDados(); if (!d) return '';
  const agora = new Date(), lim = new Date(+agora + 7 * 864e5);
  const ev = (d.eventos || []).filter(e => e.inicio && new Date(e.fim || e.inicio) >= agora && new Date(e.inicio) <= lim)
    .sort((a, b) => a.inicio.localeCompare(b.inicio)).slice(0, 15)
    .map(e => `- #${e.id} ${e.inicio.replace('T', ' ')}${e.dia ? ' (dia inteiro)' : '–' + String(e.fim || e.inicio).slice(11, 16)} ${lin(e.titulo)} [${e.cal}]${e.local ? ' @' + lin(e.local) : ''}`);
  const tf = (d.tarefas || []).filter(t => t.status !== 'feito').slice(0, 12)
    .map(t => `- #${t.id} [${t.prioridade || 'media'}] ${lin(t.titulo)}${t.prazo ? ' (prazo ' + t.prazo + ')' : ''}, ${t.status}`);
  const mp = (d.mapas || []).slice(0, 8).map(m => `#${m.id} "${lin(m.raiz?.t)}"`), nt = (d.notas || []).slice(0, 8).map(n => `#${n.id} "${lin(n.titulo)}"`);
  return ['[Dados do usuário na tela. Calendários: ' + (d.calendarios || []).map(c => c.id).join(', '), 'Agenda dos próximos 7 dias:', ...(ev.length ? ev : ['- nada marcado']),
    'Tarefas em aberto:', ...(tf.length ? tf : ['- nenhuma']), mp.length ? 'Mapas mentais: ' + mp.join(', ') : '', nt.length ? 'Notas: ' + nt.join(', ') : '', ']'].filter(Boolean).join('\n');
}

// ================= NÚCLEO: agentes, memória, projetos, autonomia =================
const CORE_DIR = process.env.FURANA_CORE_DIR || path.join(path.dirname(DATA_FILE), 'core');
const EMBED_MODEL = process.env.FURANA_EMBED_MODEL || 'gemini-embedding-001';

// Embeddings são opcionais: sem chave (ou se a API falhar), a memória usa busca lexical.
async function embedGemini(texto) {
  const chave = process.env.GEMINI_API_KEY;
  if (!chave) return null;
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(EMBED_MODEL)}:embedContent?key=${encodeURIComponent(chave)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: `models/${EMBED_MODEL}`, content: { parts: [{ text: String(texto || '').slice(0, 8000) }] } }),
      signal: AbortSignal.timeout(20000),
    });
    if (!r.ok) return null;
    const j = await r.json().catch(() => ({}));
    return Array.isArray(j?.embedding?.values) ? j.embedding.values : null;
  } catch { return null; }
}

const armazemCore = criarArmazenamento(CORE_DIR);
const barramentoCore = criarBarramento({ aoEmitir: (evento) => { try { sdEnviarUI('nucleo', { evento }); } catch {} } });
const segurancaCore = criarSeguranca({ armazem: armazemCore, barramento: barramentoCore });
const modelosCore = criarModelos({ armazem: armazemCore, barramento: barramentoCore });
const agentesCore = criarAgentes({ permissoesDe: segurancaCore.permissoesDe });
const memoriaCore = criarMemoria({ armazem: armazemCore, barramento: barramentoCore, seguranca: segurancaCore, embedFn: embedGemini, embedModelo: EMBED_MODEL });
const projetosCore = criarProjetos({ armazem: armazemCore, barramento: barramentoCore, seguranca: segurancaCore, raizPadrao: WORKDIR });
const cloneCore = criarClone({ armazem: armazemCore, barramento: barramentoCore, seguranca: segurancaCore });

function limparMarcasOpenCode(t) {
  return String(t || '')
    .replace(/<(?:antml:)?function_calls[\s\S]*?(?:<\/(?:antml:)?function_calls>|$)/gi, '')
    .replace(/<\/?(?:antml:[a-z0-9_:-]+|function_calls|invoke|parameter)\b[^>]*>/gi, '')
    .trim();
}

function mensagensDoHistorico(hist) {
  const lista = Array.isArray(hist?.data) ? hist.data : Array.isArray(hist?.messages) ? hist.messages : Array.isArray(hist) ? hist : [];
  return lista.map(x => x.info ? { ...x.info, content: x.parts || x.info.content } : x)
    .sort((a, b) => (a.time?.created || a.created || 0) - (b.time?.created || b.created || 0));
}

function extrairTurnoOpenCode(mensagens) {
  const assistentes = mensagens.filter(x => x.type === 'assistant' || x.role === 'assistant');
  const final = [...assistentes].reverse().find(a => (a.content || a.parts || []).some(p => p.type === 'text' && String(p.text || '').trim())) || assistentes.at(-1) || {};
  const erroModelo = final?.error?.message || final?.error?.response?.body || (final?.finish === 'error' && !((final.content || final.parts || []).some(p => p.type === 'text' && String(p.text || '').trim())) ? 'O modelo não gerou resposta (finish=error).' : '');
  if (erroModelo) throw new Error(String(erroModelo));
  const partes = final.content || final.parts || [];
  const reply = limparMarcasOpenCode(partes.filter(p => p.type === 'text' && String(p.text || '').trim()).map(p => p.text).join('\n'));
  const idxFinal = mensagens.indexOf(final);
  let idxUser = -1;
  for (let i = idxFinal; i >= 0; i--) if ((mensagens[i].type || mensagens[i].role) === 'user') { idxUser = i; break; }
  const doTurno = mensagens.slice(idxUser + 1, idxFinal + 1).filter(x => (x.type || x.role) === 'assistant');
  const ferramentas = [], fontes = [];
  for (const msg of doTurno) for (const p of (msg.content || msg.parts || [])) {
    if (p.type === 'tool') {
      const st = p.state || {}, falha = st.status === 'error';
      const saida = !falha && Array.isArray(st.content) ? st.content.map(c => String(c.text || '')).filter(Boolean).join('\n') : '';
      ferramentas.push({ nome: p.name || 'ferramenta', erro: falha, entrada: st.input || {}, saida: String(falha ? (st.error?.message || 'falhou') : saida).slice(0, 2000), ms: (p.time?.completed && p.time?.created) ? Math.max(0, p.time.completed - p.time.created) : 0 });
      if (!falha && st.input && typeof st.input.url === 'string' && /fetch|web/i.test(p.name || '')) fontes.push({ url: st.input.url, titulo: st.input.title || '' });
      if (!falha && /search/i.test(p.name || '')) {
        const re = /\[([^\]]{1,160})\]\((https?:\/\/[^)\s]+)\)/g; let lig; const vistas = new Set();
        while ((lig = re.exec(saida))) { if (vistas.has(lig[2])) continue; vistas.add(lig[2]); fontes.push({ url: lig[2], titulo: lig[1] }); if (fontes.length >= 6) break; }
      }
    } else if (p.type === 'source' || p.type === 'source-url') {
      if (p.url) fontes.push({ url: String(p.url), titulo: p.title || '' });
    }
  }
  const tk = final.tokens || {};
  return {
    reply: reply || (assistentes.some(a => (a.content || a.parts || []).some(p => p.type === 'tool')) ? 'Pronto.' : ''),
    uso: { tokens: (tk.input || 0) + (tk.output || 0) + (tk.reasoning || 0), custo: final.cost || 0, modelo: final.model?.id || final.model?.modelID || '' },
    ferramentas: ferramentas.slice(0, 20),
    fontes: fontes.slice(0, 10),
  };
}

async function listarAgentesOpenCode() {
  try {
    const r = await oc(apiOpenCode === 2 ? '/api/agent' : '/agent', 'GET', undefined, AbortSignal.timeout(4000), apiOpenCode === 2);
    if (!r.ok) return [];
    const j = await r.json().catch(() => ({}));
    const lista = apiOpenCode === 2 ? (j.data || j) : j;
    return (Array.isArray(lista) ? lista : []).map(a => a?.name || a?.id).filter(Boolean);
  } catch { return []; }
}

async function listarModelosOpenCode() {
  const ids = new Set(MODELOS);
  try {
    const r = await oc(apiOpenCode === 2 ? '/api/model' : '/model', 'GET', undefined, AbortSignal.timeout(4000), apiOpenCode === 2);
    if (!r.ok) return [...ids];
    const j = await r.json().catch(() => ({}));
    const bruto = apiOpenCode === 2 ? (j.data ?? j.models ?? j) : j;
    const adicionar = (m, provedor) => {
      if (!m) return;
      if (typeof m === 'string') { if (m.includes('/')) ids.add(m); else if (provedor) ids.add(`${provedor}/${m}`); return; }
      if (Array.isArray(m)) { for (const x of m) adicionar(x, provedor); return; }
      if (m.models) {
        const p = m.id || m.providerID || m.provider || provedor || '';
        if (Array.isArray(m.models)) { for (const x of m.models) adicionar(x, p); return; }
        for (const k of Object.keys(m.models)) if (p) ids.add(`${p}/${k}`);
        return;
      }
      const p = m.providerID || m.provider || provedor || '';
      const id = m.id || m.modelID || m.model;
      if (p && id) ids.add(`${p}/${id}`);
      else if (id && String(id).includes('/')) ids.add(String(id));
    };
    adicionar(bruto, '');
    return [...ids];
  } catch { return [...ids]; }
}

async function criarSessaoOpenCode(agente, modelo, titulo) {
  if (apiOpenCode === 2) {
    const tentativas = [];
    if (modelo) tentativas.push({ agent: agente, model: refModelo(modelo) });
    tentativas.push({ agent: agente });
    if (modelo) tentativas.push({ agent: AGENTE, model: refModelo(modelo) });
    tentativas.push({ agent: AGENTE });
    let ultimo = '';
    for (const extra of tentativas) {
      try {
        const r = await oc('/api/session', 'POST', { title: titulo, ...extra, location: { directory: WORKDIR } });
        const j = await r.json().catch(() => ({}));
        if (r.ok) { const id = j.data?.id || j.id; if (id) return { id, api: 2, agente: extra.agent || AGENTE }; }
        ultimo = erroOpenCode(j, r.status);
        if (!/agent|model|not found|invalid|unknown|provider/i.test(ultimo)) break;
      } catch (e) { ultimo = e?.message || String(e); break; }
    }
    throw new Error(ultimo || 'Não consegui criar a sessão do agente.');
  }
  const r = await oc('/session', 'POST', { title: titulo });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(erroOpenCode(j, r.status));
  return { id: j.id, api: 1, agente: AGENTE };
}

async function abortarSessaoOpenCode(sessaoId) {
  if (!sessaoId) return;
  try { await oc(apiOpenCode === 2 ? `/api/session/${sessaoId}/interrupt` : `/session/${sessaoId}/abort`, 'POST'); } catch {}
}

async function executarTarefaOpenCode({ agente, prompt, sistema, modelo, sinal }) {
  if (!(await up()) && !(await garantir())) throw new Error(ocFalha || 'O OpenCode não está disponível.');
  const titulo = `Furana · ${agente} · ${new Date().toLocaleString('pt-BR')}`;
  const sessao = await criarSessaoOpenCode(agente, modelo, titulo);
  if (sessao.api === 2) {
    const payload = { text: prompt, ...(sistema ? { system: sistema } : {}) };
    let r = await oc(`/api/session/${sessao.id}/prompt`, 'POST', payload, sinal);
    if (r.status === 404) { // sessão perdida: cria outra e reenvia uma vez
      const nova = await criarSessaoOpenCode(agente, modelo, titulo);
      sessao.id = nova.id; sessao.agente = nova.agente;
      r = await oc(`/api/session/${sessao.id}/prompt`, 'POST', payload, sinal);
    }
    const admissao = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(erroOpenCode(admissao, r.status));
    const wait = await oc(`/api/experimental/session/${sessao.id}/wait`, 'POST', {}, sinal);
    if (!wait.ok) { const e = await wait.json().catch(() => ({})); throw new Error(erroOpenCode(e, wait.status)); }
    const hr = await oc(`/api/session/${sessao.id}/message?limit=100&order=asc`, 'GET', undefined, sinal);
    const hist = await hr.json().catch(() => ({}));
    if (!hr.ok) throw new Error(erroOpenCode(hist, hr.status));
    const turno = extrairTurnoOpenCode(mensagensDoHistorico(hist));
    return { texto: turno.reply, uso: turno.uso, sessaoId: sessao.id, ferramentas: turno.ferramentas, fontes: turno.fontes, agente };
  }
  const [providerID, ...resto] = String(modelo || '').split('/');
  const corpo = {
    parts: [{ type: 'text', text: prompt }],
    agent: sessao.agente || agente,
    ...(modelo ? { model: { providerID, modelID: resto.join('/') } } : {}),
    ...(sistema ? { system: sistema } : {}),
  };
  const r = await oc(`/session/${sessao.id}/message`, 'POST', corpo, sinal);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(erroOpenCode(j, r.status));
  const partes = j.parts || [];
  const reply = limparMarcasOpenCode(partes.filter(p => p.type === 'text' && String(p.text || '').trim()).map(p => p.text).join('\n'));
  const ferramentas = partes.filter(p => p.type === 'tool').map(p => ({ nome: p.name || 'ferramenta', erro: p.state?.status === 'error', entrada: p.state?.input || {}, saida: String(p.state?.error?.message || '').slice(0, 2000) }));
  const tk = j.info?.tokens || {};
  return { texto: reply || 'Pronto.', uso: { tokens: (tk.input || 0) + (tk.output || 0) + (tk.reasoning || 0), custo: j.info?.cost || 0, modelo: j.info?.modelID || modelo || '' }, sessaoId: sessao.id, ferramentas, fontes: [], agente };
}

const adaptadorCore = {
  listarAgentes: listarAgentesOpenCode,
  listarModelos: listarModelosOpenCode,
  executarTarefa: executarTarefaOpenCode,
  abortar: abortarSessaoOpenCode,
};

const orquestradorCore = criarOrquestrador({
  armazem: armazemCore, barramento: barramentoCore, seguranca: segurancaCore,
  modelos: modelosCore, agentes: agentesCore, adaptador: adaptadorCore,
  projetos: projetosCore, memoria: memoriaCore, contextoPadroes: () => cloneCore.contexto(),
  concorrencia: Math.max(1, +process.env.FURANA_AGENTES_PARALELOS || 3),
  timeoutTarefaMs: Math.max(30000, +process.env.FURANA_AGENTE_TIMEOUT_MS || 5 * 60e3),
});
const previsaoCore = criarPrevisao({
  armazem: armazemCore, barramento: barramentoCore, projetos: projetosCore,
  orquestrador: orquestradorCore, modelos: modelosCore, memoria: memoriaCore,
  lerDados,
  config: {
    horaInicio: +(process.env.FURANA_HORA_INICIO || 9),
    horaFim: +(process.env.FURANA_HORA_FIM || 18),
    duracaoMediaMin: +(process.env.FURANA_DURACAO_MEDIA_MIN || 60),
  },
});
const proativoCore = criarProativo({
  armazem: armazemCore, barramento: barramentoCore, seguranca: segurancaCore,
  projetos: projetosCore, orquestrador: orquestradorCore, memoria: memoriaCore, modelos: modelosCore,
  lerDados,
  aoSugerir: (s) => { try { sdEnviarUI('nucleo', { sugestao: s }); } catch {} },
});

function analisarPadroesCore() {
  const memorias = memoriaCore.listar({ limite: 500 }).itens;
  const projetosDetalhados = { listar: () => projetosCore.listar({ limite: 200 }).map(p => projetosCore.detalhe(p.id)).filter(Boolean) };
  return cloneCore.analisar({ dados: lerDados(), projetos: projetosDetalhados, execucoes: orquestradorCore.listar({ limite: 200 }), memorias });
}

function finalizarChat(texto, r, inicio) {
  try {
    const tipo = modelosCore.classificarTarefa(texto);
    const projetoId = projetosCore.projetoCitado(texto);
    modelosCore.registrarUso({ modelo: r?.uso?.modelo || '', tipo, tokens: r?.uso?.tokens || 0, custo: r?.uso?.custo || 0, ms: Date.now() - inicio, sucesso: true, agente: 'furana', projetoId });
    memoriaCore.registrarConversa({ texto, resposta: r?.reply || '', projetoId, modelo: r?.uso?.modelo || '', agente: 'furana' });
    // Histórico compartilhado com os provedores externos: o OpenCode tem sessão própria,
    // Agnes/Cloudflare recebem os últimos turnos para manter o fio da conversa.
    const pergunta = String(texto || '').trim(), resposta = String(r?.reply || '').trim();
    if (pergunta && resposta) {
      historicoConversa.push({ role: 'user', content: pergunta.slice(0, 16000) }, { role: 'assistant', content: resposta.slice(0, 16000) });
      if (historicoConversa.length > 24) historicoConversa.splice(0, historicoConversa.length - 24);
    }
  } catch {}
}

// Contexto do núcleo para o chat: memória relevante, projetos citados, padrões confirmados e sugestões pendentes.
async function contextoNucleo(texto) {
  const partes = [];
  try {
    const ctx = await memoriaCore.contexto({ texto, projetoId: projetosCore.projetoCitado(texto), limite: 6, maxChars: 4000 });
    if (ctx) partes.push(ctx);
  } catch {}
  try { const p = projetosCore.contextoPara(texto); if (p) partes.push(p); } catch {}
  try { const p = cloneCore.contexto(); if (p) partes.push(p); } catch {}
  try { const p = proativoCore.contexto(); if (p) partes.push(p); } catch {}
  return partes.join('\n\n');
}


// Rastro do turno (raciocínio, ferramentas e fontes): alimenta o histórico da conversa na interface.
const durRastro = t => (t && t.created && t.completed) ? Math.max(0, t.completed - t.created) : 0;
function rastroDe(msgOuLista) {
  const lista = Array.isArray(msgOuLista) ? msgOuLista : [msgOuLista];
  const tr = { pensamento: [], ferramentas: [], fontes: [] };
  for (const msg of lista) for (const p of (msg.content || msg.parts || [])) {
    if (p.type === 'reasoning' && String(p.text || '').trim()) {
      tr.pensamento.push({ texto: String(p.text).slice(0, 4000), ms: durRastro(p.time) });
    } else if (p.type === 'tool') {
      const st = p.state || {}, falha = st.status === 'error';
      const saida = !falha && Array.isArray(st.content) ? st.content.map(c => String(c.text || '')).filter(Boolean).join('\n') : '';
      tr.ferramentas.push({
        nome: p.name || 'ferramenta',
        erro: falha,
        entrada: st.input || {},
        saida: String(falha ? (st.error?.message || 'falhou') : saida).slice(0, 3000),
        ms: durRastro(p.time)
      });
      if (!falha && st.input && typeof st.input.url === 'string' && /fetch|web/i.test(p.name || '')) tr.fontes.push({ url: st.input.url, titulo: st.input.title || '' });
      // buscas na web: os resultados chegam como links "[título](url)" no texto da ferramenta
      if (!falha && /search/i.test(p.name || '')) {
        const re = /\[([^\]]{1,160})\]\((https?:\/\/[^)\s]+)\)/g; let lig; const vistas = new Set();
        while ((lig = re.exec(saida))) {
          if (vistas.has(lig[2])) continue; vistas.add(lig[2]);
          tr.fontes.push({ url: lig[2], titulo: lig[1] });
          if (tr.fontes.length >= 6) break;
        }
      }
    } else if (p.type === 'source' || p.type === 'source-url') {
      if (p.url) tr.fontes.push({ url: String(p.url), titulo: p.title || '' });
    }
  }
  tr.pensamento = tr.pensamento.slice(0, 6);
  tr.ferramentas = tr.ferramentas.slice(0, 12);
  tr.fontes = tr.fontes.slice(0, 6);
  return tr;
}
async function chatV2(promptText, image, signal, precisaVisao = false, precisaPc = false, modeloForcado = '', imagensExtras = []) {
  // Agnes AI / Cloudflare Workers AI: chamada direta OpenAI-compatível, sem passar pelo OpenCode.
  // Tarefas de PC continuam obrigatoriamente no OpenCode (que tem bash/curl/ferramentas).
  const extForcado = infoModeloExterno(modeloForcado);
  if (extForcado) {
    const temImagem = Boolean(image) || (Array.isArray(imagensExtras) && imagensExtras.length > 0);
    if (precisaPc) {
      modeloForcado = '';
    } else if (temImagem && !extForcado.visao) {
      console.log(`⚠ ${extForcado.nome} não analisa imagens; usando modelo com visão.`);
      modeloForcado = '';
    } else {
      const r = await provedoresExternos.chat({
        modelo: modeloForcado, promptText, image, imagensExtras, signal,
        sistema: persona(), historico: historicoConversa,
      });
      modeloAtivo = modeloForcado;
      modelosBloq.delete(modeloForcado);
      return r;
    }
  }
  const candidatosPc = precisaPc
    ? ['opencode-go/mimo-v2.6-flash', 'opencode/beam-free', 'opencode/deepseek-v4.1-flash-free', 'google/gemini-3.5-flash-lite']
    : null;
  let candidatosBase = candidatosPc
    ? candidatosPc.filter(m => (modelosBloq.get(m) || 0) <= Date.now())
    : obterModelosOrdenados(Boolean(image) || precisaVisao, modeloForcado);
  if (modeloForcado && (modelosBloq.get(modeloForcado) || 0) <= Date.now()) {
    candidatosBase = [modeloForcado, ...candidatosBase.filter(m => m !== modeloForcado)];
  }
  const candidatos = candidatosBase.length ? candidatosBase : obterModelosOrdenados(Boolean(image) || precisaVisao, modeloForcado);
  let ultimaFalha = null;
  for (let i = 0; i < candidatos.length; i++) {
    const modelo = candidatos[i];
    if (signal?.aborted) throw new Error('cancelado');
    const ext = infoModeloExterno(modelo);
    if (ext) {
      const temImagem = Boolean(image) || (Array.isArray(imagensExtras) && imagensExtras.length > 0);
      if (temImagem && !ext.visao) {
        ultimaFalha = new Error(`${ext.nome} não analisa imagens.`);
        if (i === candidatos.length - 1) throw ultimaFalha;
        continue;
      }
      try {
        const r = await provedoresExternos.chat({
          modelo, promptText, image, imagensExtras, signal,
          sistema: persona(), historico: historicoConversa,
        });
        modeloAtivo = modelo;
        modelosBloq.delete(modelo);
        return r;
      } catch (e) {
        ultimaFalha = e;
        const msg = String(e.message || e).toLowerCase();
        const acabou = e.status === 429 || e.status === 402 || /credit|quota|limit|rate|insufficient|exhaust|429|402|payment|no free|free tier|billing|token|balance|exceed|capacity|overload/.test(msg);
        if (acabou) bloquearModelo(modelo);
        if (i < candidatos.length - 1) {
          console.log(`⚠ ${modelo} falhou (${e.message}); tentando ${candidatos[i + 1]}…`);
          continue;
        }
        throw e;
      }
    }
    try {
      if (!sid) await session(modelo);
      else {
        const r = await oc(`/api/session/${sid}/model`, 'POST', { model: refModelo(modelo) }, signal);
        if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(erroOpenCode(e, r.status)); }
      }
      const files = [];
      const attachments = [];
      const todasImagens = [
        ...(image ? [{ dataUrl: image, nome: 'visao.jpg' }] : []),
        ...(Array.isArray(imagensExtras) ? imagensExtras : []),
      ];
      for (let idx = 0; idx < todasImagens.length; idx++) {
        const imgObj = todasImagens[idx];
        const imgStr = typeof imgObj === 'string' ? imgObj : imgObj?.dataUrl;
        if (!imgStr) continue;
        const m = /^data:([^;]+);base64,(.*)$/s.exec(imgStr);
        const mime = m ? m[1] : 'image/jpeg';
        const raw = m ? m[2] : imgStr;
        const uri = imgStr.startsWith('data:') ? imgStr : `data:${mime};base64,${imgStr}`;
        const nomeArq = (typeof imgObj === 'object' && imgObj?.nome) ? imgObj.nome : (idx === 0 ? 'visao.jpg' : `anexo-${idx + 1}.jpg`);
        files.push({ data: raw, mime, name: nomeArq, uri, source: { type: 'inline' } });
        attachments.push({ uri, name: nomeArq, type: mime, mime });
      }
      // OpenCode 2.2.x recebe text na raiz com attachments/files
      const payload = { text: promptText, system: persona(), ...(files.length ? { attachments, files } : {}) };
      let r = await oc(`/api/session/${sid}/prompt`, 'POST', payload, signal);
      if (r.status === 404) {
        sid = null; await session(modelo);
        r = await oc(`/api/session/${sid}/prompt`, 'POST', payload, signal);
      }
      const admissao = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(erroOpenCode(admissao, r.status));
      const wait = await oc(`/api/experimental/session/${sid}/wait`, 'POST', {}, signal);
      if (!wait.ok) { const e = await wait.json().catch(() => ({})); throw new Error(erroOpenCode(e, wait.status)); }
      const histResp = await oc(`/api/session/${sid}/message?limit=100&order=asc`, 'GET', undefined, signal);
      const hist = await histResp.json().catch(() => ({}));
      if (!histResp.ok) throw new Error(erroOpenCode(hist, histResp.status));
      const mensagens = (Array.isArray(hist.data) ? hist.data : Array.isArray(hist.messages) ? hist.messages : [])
        .map(x => x.info ? { ...x.info, content: x.parts || x.info.content } : x)
        .sort((a, b) => (a.time?.created || a.created || 0) - (b.time?.created || b.created || 0));
      let idxUser = -1;
      for (let k = mensagens.length - 1; k >= 0; k--) {
        if ((mensagens[k].type || mensagens[k].role) === 'user') { idxUser = k; break; }
      }
      // Considera APENAS as mensagens do assistente geradas neste turno (após a última mensagem do usuário),
      // para nunca reaproveitar resposta de turno anterior quando o turno atual falha.
      const doTurno = (idxUser >= 0 ? mensagens.slice(idxUser + 1) : mensagens)
        .filter(x => (x.type || x.role) === 'assistant');
      const erroTurno = [...doTurno].reverse().find(a => a.error?.message)?.error?.message || '';
      const final = [...doTurno].reverse().find(a => (a.content || a.parts || []).some(p => p.type === 'text' && String(p.text || '').trim())) || doTurno.at(-1) || {};
      const limparTags = t => String(t || '')
    .replace(/<(?:antml:)?function_calls[\s\S]*?(?:<\/(?:antml:)?function_calls>|$)/gi, '')
    .replace(/<tool_call[\s\S]*?(?:<\/tool_call>|$)/gi, '')
    .replace(/<\/?(?:antml:[a-z0-9_:-]+|function_calls|invoke|parameter|tool_call)\b[^>]*>/gi, '')
    .trim();
      const reply = limparTags((final.content || final.parts || []).filter(p => p.type === 'text' && String(p.text || '').trim()).map(p => p.text).join('\n'));
      const tk = final.tokens || {};
      if (final.error?.message || (!reply && erroTurno)) throw new Error(final.error?.message || erroTurno);
      const usouTool = doTurno.some(a => (a.content || a.parts || []).some(p => p.type === 'tool'));
      if (!reply && !usouTool) throw new Error(`O modelo ${modelo} não retornou resposta.`);

      modeloAtivo = modelo;
      modelosBloq.delete(modelo);

      return {
        reply: reply || 'Pronto.',
        uso: { tokens: (tk.input || 0) + (tk.output || 0) + (tk.reasoning || 0), custo: final.cost || 0, modelo: final.model?.id || final.model?.modelID || modelo },
        rastro: rastroDe(doTurno),
      };
    } catch (e) {
      ultimaFalha = e;
      const msg = String(e.message || e).toLowerCase();
      const acabou = /credit|quota|limit|rate|insufficient|exhaust|429|402|payment|no free|free tier|billing|token|balance|exceed|capacity|overload/.test(msg);
      if (acabou) {
        bloquearModelo(modelo);
        if (i < candidatos.length - 1) {
          console.log(`⚠ ${modelo} sem créditos/tokens; tentando ${candidatos[i + 1]}…`);
        }
      }
      if (!acabou || i === candidatos.length - 1) throw e;
    }
  }
  throw ultimaFalha || new Error('O OpenCode não conseguiu responder.');
}

const PRECISA_GERAR_IMAGEM = /\b(ger[ae]|gerar|cri[ae]|criar|desenh[ae]|desenhar|ilustr[ae]|ilustrar|renderiz[ae]|renderizar|fa[çc]a|faz|produz[ae]|produzir)\b[\s\S]{0,45}\b(uma?\s+)?(imagem|foto|fotografia|ilustra[çc][aã]o|arte|desenho|figura|pintura)\b/i;
const PERGUNTA_SOBRE_API_IMAGEM = /^\s*(?:chefe\s*,?\s*)?(?:me\s+(?:diga|diz|fala|responda)\s+)?(?:qual|quais|como|onde|por\s*qu[eê]|pq|quem)\b/i;
let ultimoPedidoImagem = '';
let ultimaApiImagem = null;

function extrairPromptImagem(texto) {
  return String(texto || '')
    .replace(/^(?:por favor\s*,?\s*)?(?:me\s+)?(?:ger[ae]|gerar|cri[ae]|criar|desenh[ae]|desenhar|ilustr[ae]|ilustrar|renderiz[ae]|renderizar|fa[çc]a|faz|produz[ae]|produzir)\s+(?:pra\s+mim\s+)?(?:uma?\s+)?(?:imagem|foto|fotografia|ilustra[çc][aã]o|arte|desenho|figura|pintura)\s*(?:de|do|da|dos|das|sobre|com|mostrando)?\s*/i, '')
    .replace(/\s*(?:usando|com|pela|pelo|via|na|no)\s+(?:a\s+|o\s+)?(?:api\s+d[aeo]\s+)?(?:agnes(?:\s*ai)?|cloudflare(?:\s*workers\s*ai)?)\s*[.!?]*$/i, '')
    .trim() || String(texto || '').trim();
}

async function executarGeracaoImagem(promptBruto, provedorPreferido, modeloPreferido = '', signal) {
  const promptLimpo = extrairPromptImagem(promptBruto);
  ultimoPedidoImagem = promptLimpo;
  try {
    const img = await provedoresExternos.gerarImagem({ prompt: promptLimpo, provedorPreferido, modeloPreferido, signal });
    fs.mkdirSync(MIDIA, { recursive: true });
    const ext = img.mime === 'image/jpeg' ? '.jpg' : img.mime === 'image/webp' ? '.webp' : '.png';
    const arq = `gerada-${Date.now()}${ext}`;
    fs.writeFileSync(path.join(MIDIA, arq), img.buffer);
    const urlMidia = `/api/midia/${arq}`;
    ultimaApiImagem = { provedorNome: img.provedorNome, modelo: img.modelo, url: urlMidia, prompt: promptLimpo, em: Date.now() };
    modeloAtivo = img.modelo;
    return {
      reply: `[emo:alegre] Gerei a imagem de "${promptLimpo}" de verdade usando ${img.provedorNome} (modelo ${img.modelo}), chefe!\n\n\`\`\`ui\n${JSON.stringify({
        type: 'image',
        title: `Imagem Gerada — ${img.provedorNome}`,
        url: urlMidia,
        prompt: promptLimpo,
        provedor: img.provedorNome,
        modelo: img.modelo,
      })}\n\`\`\``,
      uso: { tokens: 0, custo: 0, modelo: img.modelo },
      rastro: { pensamento: [], ferramentas: [{ nome: 'gerar_imagem', entrada: promptLimpo, saida: `${urlMidia} (${img.provedorNome} · ${img.modelo})` }], fontes: [] },
    };
  } catch (e) {
    if (e?.message === 'cancelado' || signal?.aborted) throw new Error('cancelado');
    const cfgExt = provedoresExternos.config();
    const semChave = !cfgExt.agnes && (!cfgExt.cloudflareToken || !cfgExt.cloudflareAccountId);
    return {
      reply: `[emo:triste] Chefe, não vou simular: a geração real da imagem falhou com "${e?.message || e}".\n\n\`\`\`ui\n${JSON.stringify({
        type: 'info',
        title: 'Geração de Imagem — Diagnóstico Real',
        items: [
          `Cloudflare Account ID: ${cfgExt.cloudflareAccountId ? 'Configurado' : 'Vazio em Configurações'}`,
          `Cloudflare API Token: ${cfgExt.cloudflareToken ? 'Configurado' : 'Vazio em Configurações'}`,
          `Agnes AI (AGNES_API_KEY): ${cfgExt.agnes ? 'Configurada' : 'Vazia em Configurações'}`,
          `Motivo real: ${e?.message || String(e)}`,
        ],
        text: semChave
          ? 'Preencha as chaves em Configurações → Provedores externos (elas salvam automaticamente).'
          : 'As chaves estão salvas, mas o provedor retornou o erro acima.',
      })}\n\`\`\``,
      uso: { tokens: 0, custo: 0, modelo: 'sistema' },
      rastro: { pensamento: [], ferramentas: [], fontes: [] },
    };
  }
}

// ---- Home Assistant pelo chat: comandos diretos e consultas da casa ----
let casaCache = { em: 0, lista: [] };

async function entidadesCasa(forcar = false) {
  if (!forcar && Date.now() - casaCache.em < 8000 && casaCache.lista.length) return casaCache.lista;
  const lista = await homeAssistant.entidades();
  casaCache = { em: Date.now(), lista };
  return lista;
}

function respostaCasa(texto, ferramenta = '') {
  return {
    reply: texto,
    uso: { tokens: 0, custo: 0, modelo: 'Home Assistant' },
    rastro: { pensamento: [], ferramentas: ferramenta ? [{ nome: 'home_assistant', entrada: ferramenta, saida: 'executado' }] : [], fontes: [] },
  };
}

const VERBO_CASA = { ligar: 'liguei', desligar: 'desliguei', alternar: 'alternei', executar: 'executei' };
const NOME_DOMINIO = {
  light: 'luz', switch: 'tomada', fan: 'ventilador', scene: 'cena', script: 'script',
  cover: 'cobertura', media_player: 'aparelho de mídia', climate: 'clima', lock: 'fechadura',
  automation: 'automação', vacuum: 'aspirador', humidifier: 'umidificador', valve: 'válvula',
};

// Executa o pedido e devolve uma resposta pronta; null = não é assunto de casa (o chat segue normal).
async function conversarComCasa(texto) {
  // Pedido longo costuma misturar assuntos ("liga a luz e depois me resume o e-mail"):
  // nesses casos o chat normal resolve melhor do que um atalho determinístico.
  if (!homeAssistant.configurado() || !haChat.pareceCasa(texto) || String(texto || '').length > 160) return null;
  let lista;
  try { lista = await entidadesCasa(); } catch { return null; } // sem conexão: o chat normal responde
  const interp = haChat.interpretar(texto, lista);
  if (!interp) return null;

  if (interp.ambiguos?.length) {
    const opcoes = interp.ambiguos.map(e => `• ${e.nome}`).join('\n');
    return respostaCasa(`[emo:curiosa] Achei mais de um dispositivo para esse pedido:\n${opcoes}\n\nMe diga o nome exato que eu executo.`);
  }

  if (interp.tipo === 'acao') {
    if (!interp.entidades.length) {
      const termo = interp.termo ? `“${interp.termo}”` : 'esse dispositivo';
      return respostaCasa(`[emo:confusa] Não encontrei ${termo} no Home Assistant. A lista completa fica em Configurações → Integrações.`);
    }
    const feitos = [], falhas = [];
    for (const e of interp.entidades.slice(0, 10)) {
      const acao = (e.dominio === 'scene' || e.dominio === 'script')
        ? 'executar'
        : (interp.acao === 'ligar' ? 'ligar' : interp.acao === 'desligar' ? 'desligar' : 'alternar');
      try {
        const r = await homeAssistant.acao({ entidade: e.id, acao });
        feitos.push({ ...e, estado: r.estado || e.estado });
      } catch (err) {
        falhas.push(`${e.nome}: ${err.message}`);
      }
    }
    casaCache.em = 0; // o estado mudou: a próxima leitura vem do Home Assistant
    if (!feitos.length) {
      return respostaCasa(`[emo:triste] Não consegui executar: ${falhas.join('; ')}`);
    }
    const executouCena = feitos.some(e => e.dominio === 'scene' || e.dominio === 'script');
    const verbo = executouCena ? 'ativei' : (VERBO_CASA[interp.acao] || 'fiz');
    const nomes = feitos.map(e => `“${e.nome}”`);
    const alvo = nomes.length === 1 ? nomes[0] : `${nomes.length} dispositivos (${nomes.join(', ')})`;
    const confirmacao = feitos.length === 1 ? ` Agora ${haChat.descrever(feitos[0])}.` : '';
    const extra = falhas.length ? ` Falhou em: ${falhas.join('; ')}.` : '';
    return respostaCasa(`[emo:alegre] Pronto — ${verbo} ${alvo}.${confirmacao}${extra}`, `${interp.acao} ${interp.entidades.map(e => e.id).join(',')}`);
  }

  // Consulta de estado
  const alvo = interp.entidades;
  if (!alvo.length) {
    if (interp.semAlvo) return respostaCasa(`[emo:neutra] Na casa agora: ${haChat.resumo(lista)}.`);
    if (interp.dominio && !interp.termo) {
      const nome = NOME_DOMINIO[interp.dominio] || interp.dominio;
      return respostaCasa(`[emo:neutra] Nenhum dispositivo de ${nome} nesse estado agora.`);
    }
    const termo = interp.termo ? `“${interp.termo}”` : 'dispositivos';
    return respostaCasa(`[emo:confusa] Não encontrei ${termo} no Home Assistant.`);
  }
  const perguntouQuantos = /\b(quant|quantas|quantos)\b/.test(haChat.normalizar(texto));
  if (perguntouQuantos) {
    return respostaCasa(`[emo:neutra] ${alvo.length} ${alvo.length === 1 ? 'dispositivo' : 'dispositivos'}: ${alvo.map(e => e.nome).join(', ')}.`);
  }
  const linhas = alvo.slice(0, 12).map(e => `• ${haChat.descrever(e)}`);
  const resto = alvo.length > 12 ? `\n… e mais ${alvo.length - 12}.` : '';
  return respostaCasa(`[emo:neutra] ${linhas.join('\n')}${resto}`);
}

// Contexto compacto da casa para perguntas que o modelo precisa raciocinar.
async function contextoCasa(texto) {
  if (!homeAssistant.configurado() || !haChat.pareceCasa(texto)) return '';
  try {
    const lista = await entidadesCasa();
    if (!lista.length) return '';
    const linhas = lista.slice(0, 60).map(e => `- ${e.nome} (${e.id}): ${e.estado}${e.unidade ? ' ' + e.unidade : ''}`);
    return `[ESTADO DA CASA (Home Assistant, dados reais deste instante). Para ligar/desligar/executar, use bash com curl:\nPOST http://127.0.0.1:${PORT}/api/homeassistant/acao com {\"entidade\":\"light.sala\",\"acao\":\"ligar|desligar|alternar|executar\"}\n${linhas.join('\n')}]\n`;
  } catch { return ''; }
}

async function chat({ text, image, rede = 'normal', modelo = '', anexos = [], mencoes = [], skills: skillsPedidas = [], origem = '' }, signal) {
  const inicioChat = Date.now();
  const ssAtual = lerSettings();
  const modoIA = ssAtual.modoIA === 'mono' ? 'mono' : 'hibrido';
  let modeloForcado = String(modelo || ssAtual.modeloAtivoChat || '').trim();
  const cfgExtAtual = provedoresExternos.config();
  const infoForcado = infoModeloExterno(modeloForcado);
  const pediuAgnes = /\b(usa|use|utiliz[ae]|utilizar|usar|muda|mude|troca|troque|ativa|ative|chama|chame|tenta|tente|roda|rode|com\s+a|pela|via)\b[\s\S]{0,40}\b(agnes(?:\s*ai)?)\b/i.test(text)
    || /^\s*(?:ent[aã]o\s+)?(?:usa|use|utiliz[ae]\s+)?(?:a\s+)?(?:api\s+d[ae]\s+)?agnes(?:\s*ai)?\s*[.!?]*$/i.test(text);
  const pediuCf = /\b(usa|use|utiliz[ae]|utilizar|usar|muda|mude|troca|troque|ativa|ative|chama|chame|tenta|tente|roda|rode|com\s+o|com\s+a|pelo|pela|via)\b[\s\S]{0,40}\b(cloudflare|workers\s*ai)\b/i.test(text)
    || /^\s*(?:ent[aã]o\s+)?(?:usa|use|utiliz[ae]\s+)?(?:o\s+|a\s+)?(?:api\s+d[aeo]\s+)?(?:cloudflare|workers\s*ai)(?:\s+workers\s*ai)?\s*[.!?]*$/i.test(text);
const pediuContinuacao = (pediuAgnes || pediuCf) && ultimoPedidoImagem && String(text || '').trim().length < 70 && !PERGUNTA_SOBRE_API_IMAGEM.test(text);
  const perguntaSobreApi = PERGUNTA_SOBRE_API_IMAGEM.test(text) || /qual\b[\s\S]{0,40}\b(api|modelo|provedor|usando|usou)\b/i.test(text) || /\b(api|modelo|provedor)\b[\s\S]{0,40}\b(esta|está|estao|estão|usa|usando|usou)\b/i.test(text);
  const pediuImagem = (PRECISA_GERAR_IMAGEM.test(text) || Boolean(infoForcado?.imagem)) && !perguntaSobreApi;

  // 1) Pedido direto de geração de imagem, modelo de imagem selecionado, ou continuação ("utiliza a api da agnes" / "entao usa Cloudflare Workers AI") logo após pedir imagem
  if (pediuImagem || pediuContinuacao) {
    const promptAlvo = pediuImagem ? text : (ultimoPedidoImagem || text);
    const provPref = pediuAgnes ? 'agnes' : pediuCf ? 'cloudflare' : (modeloForcado.startsWith('agnes/') ? 'agnes' : modeloForcado.startsWith('cf/') ? 'cloudflare' : '');
    const modPref = (pediuAgnes || pediuCf) ? '' : (infoForcado?.imagem ? modeloForcado : '');
    const rImg = await executarGeracaoImagem(promptAlvo, provPref, modPref, signal);
    finalizarChat(text, rImg, inicioChat);
    return rImg;
  }

  // 2) Pedido explícito no chat para usar/trocar para Agnes AI ou Cloudflare Workers AI
  if (pediuAgnes || pediuCf) {
    if (pediuAgnes && !cfgExtAtual.agnes) {
      const rFalta = {
        reply: `[emo:neutra] Chefe, a integração com a Agnes AI está ativa no sistema, mas a chave (AGNES_API_KEY) ainda está vazia nas Configurações. Cole sua chave em Configurações → Provedores externos (ela salva sozinha assim que você digita ou clica em Testar/Salvar).\n\n\`\`\`ui\n${JSON.stringify({
          type: 'info',
          title: 'Agnes AI — Chave Pendente',
          items: [
            'Endpoint integrado: https://apihub.agnes-ai.com/v1',
            'Status em data/settings.json: chave vazia',
          ],
          text: 'Assim que a chave for colada em Configurações → Provedores externos, a Agnes AI passa a responder imediatamente.',
        })}\n\`\`\``,
        uso: { tokens: 0, custo: 0, modelo: 'sistema' },
        rastro: { pensamento: [], ferramentas: [], fontes: [] },
      };
      finalizarChat(text, rFalta, inicioChat);
      return rFalta;
    }
    if (pediuCf && (!cfgExtAtual.cloudflareToken || !cfgExtAtual.cloudflareAccountId)) {
      const rFalta = {
        reply: `[emo:neutra] Chefe, a integração com o Cloudflare Workers AI está ativa no sistema, mas faltam dados em Configurações → Provedores externos (${!cfgExtAtual.cloudflareAccountId && !cfgExtAtual.cloudflareToken ? 'Account ID e API Token vazios' : !cfgExtAtual.cloudflareAccountId ? 'Account ID vazio' : 'API Token vazio'}).\n\n\`\`\`ui\n${JSON.stringify({
          type: 'info',
          title: 'Cloudflare Workers AI — Configuração Pendente',
          items: [
            `Account ID: ${cfgExtAtual.cloudflareAccountId ? 'Configurado' : 'Vazio'}`,
            `API Token: ${cfgExtAtual.cloudflareToken ? 'Configurado' : 'Vazio'}`,
          ],
          text: 'Preencha Account ID e API Token em Configurações → Provedores externos (salva automaticamente).',
        })}\n\`\`\``,
        uso: { tokens: 0, custo: 0, modelo: 'sistema' },
        rastro: { pensamento: [], ferramentas: [], fontes: [] },
      };
      finalizarChat(text, rFalta, inicioChat);
      return rFalta;
    }
    const novoModelo = pediuAgnes
      ? (modeloForcado.startsWith('agnes/') ? modeloForcado : 'agnes/agnes-3.0-flash')
      : (modeloForcado.startsWith('cf/') ? modeloForcado : 'cf/@cf/meta/llama-3.3-70b-instruct-fp8-fast');
    modeloForcado = novoModelo;
    try {
      const s = lerSettings();
      s.modeloAtivoChat = novoModelo;
      if (!Array.isArray(s.modelosPreferidos)) s.modelosPreferidos = [];
      if (!s.modelosPreferidos.includes(novoModelo)) s.modelosPreferidos.unshift(novoModelo);
      gravarSettings(s);
      modeloEscolhido = novoModelo;
      sdEnviarUI('modelo', { modelo: novoModelo });
    } catch {}
  }

  // Comando/consulta da casa tem prioridade: resposta imediata e determinística.
  const respostaDaCasa = await conversarComCasa(text).catch(() => null);
  if (respostaDaCasa) {
    finalizarChat(text, respostaDaCasa, inicioChat);
    return respostaDaCasa;
  }

  const mencoesSet = new Set(Array.isArray(mencoes) ? mencoes.map(x => String(x || '').toLowerCase()) : []);
  // Detecta também menções @tag direto no texto
  for (const tag of ['tela', 'camera', 'tarefas', 'agenda', 'notas', 'investigacao', 'pentest', 'nucleo', 'email', 'spotify', 'localsend', 'mickey']) {
    if (new RegExp('(?:^|\\s)@' + tag + '\\b', 'i').test(text)) mencoesSet.add(tag);
  }
  const precisaPc = mencoesSet.has('tela') || PRECISA_PC.test(text);
  const ehTarefaPcOuFerramenta = precisaPc || mencoesSet.has('pentest') || mencoesSet.has('localsend') || mencoesSet.has('mickey')
    || PRECISA_PENTEST.test(text) || PRECISA_LOCALSEND.test(text) || PRECISA_MICKEY.test(text) || PRECISA_REPOS.test(text)
    || /\b(terminal|bash|executar|comando|pasta|arquivo|c[oó]digo|script|instalar|criar\s+arquivo)\b/i.test(text);

  const pcLoc = await obterLocalizacaoPC().catch(() => null);
  const ctxLocalizacao = pcLoc ? `[Localização atual do PC: ${pcLoc.city}${pcLoc.regionName ? ', ' + pcLoc.regionName : ''}${pcLoc.country ? ' - ' + pcLoc.country : ''} (lat ${Number(pcLoc.lat).toFixed(4)}, lon ${Number(pcLoc.lon).toFixed(4)}). Use esta localização automaticamente para clima, temperatura, locais próximos ou pesquisas regionais sem precisar perguntar ao usuário.]\n` : '';
  const fazerPesquisaMidia = !ehTarefaPcOuFerramenta && (PRECISA_PESQUISA.test(text) || PRECISA_LOCAL.test(text) || origem === 'island') && String(text || '').trim().length >= 4;
  const pesquisaMidia = fazerPesquisaMidia ? await buscarPesquisaComMidia(text, pcLoc).catch(() => ({ imagens: [], links: [], resumoContexto: '' })) : { imagens: [], links: [], resumoContexto: '' };
  const ctxPesquisa = pesquisaMidia.resumoContexto ? `[Resultados reais da pesquisa na web/locais já coletados — responda diretamente em português usando estes dados, sem dizer que está buscando ou abrindo fontes:\n${pesquisaMidia.resumoContexto}]\n` : '';

  const precisaOpenCode = modoIA === 'mono'
    ? !infoModeloExterno(modeloForcado) && !modeloForcado.startsWith('gemini-api/')
    : (ehTarefaPcOuFerramenta || (!escolherModeloRapidoHibrido(ssAtual, Boolean(image)) && !infoModeloExterno(modeloForcado)));
  if (precisaOpenCode && !(await up()) && !(await garantir())) {
    if (modoIA === 'mono') throw new Error(ocFalha || 'Não consegui falar com o OpenCode. Ele está rodando?');
  }
  const listaAnexos = Array.isArray(anexos) ? anexos : [];
  const imagensExtras = [];
  const textosAnexos = [];
  for (const a of listaAnexos) {
    if (!a || typeof a !== 'object') continue;
    const nome = String(a.nome || a.name || 'anexo').slice(0, 140);
    if (typeof a.dataUrl === 'string' && a.dataUrl.startsWith('data:image/')) {
      if (!image) image = a.dataUrl;
      else imagensExtras.push({ nome, dataUrl: a.dataUrl });
    }
    if (typeof a.texto === 'string' && a.texto.trim()) {
      textosAnexos.push(`[Arquivo anexado: ${nome}]\n\`\`\`\n${a.texto.slice(0, 60000)}\n\`\`\``);
    } else if (typeof a.url === 'string' && a.url) {
      textosAnexos.push(`[Mídia anexada: ${nome} (${a.url})]`);
    }
  }
  // Se mencionou @tela e não há imagem ainda, captura a tela do PC automaticamente
  if (mencoesSet.has('tela') && !image) {
    try {
      const cap = await pc.capturarTela({ inline: true });
      if (cap?.base64) image = `data:${cap.mime || 'image/jpeg'};base64,${cap.base64}`;
    } catch {}
  }
  const hoje = new Date(), iso = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}-${String(hoje.getDate()).padStart(2, '0')}`;
  const agora = hoje.toLocaleString('pt-BR', { dateStyle: 'full', timeStyle: 'short' }) + ` (hoje = ${iso})`;
  const promptVisao = image ? '[Visão da webcam/tela/imagem ativada. Analise a(s) imagem(ns) anexa(s) e responda diretamente ao que o usuário perguntou.]\n' : '';
  // Modo Tor: garante que o Tor esteja rodando e conectado ANTES de qualquer consulta.
  let avisoTor = '';
  if (rede === 'tor') {
    const st = tor ? await tor.garantirTor().catch((e) => ({ conectado: false, erro: e?.message || String(e) })) : { conectado: false, erro: 'Tor indisponível' };
    if (!st?.conectado) avisoTor = `[AVISO: o Tor não confirmou conexão (${st?.erro || 'tempo esgotado'}). Se as consultas anônimas falharem, avise o usuário.]\n`;
  }
  const promptRede = rede === 'tor' ? `[Modo de navegação/pesquisa anônima: TOR ATIVADO. Utilize o Tor para consultas na web (proxy SOCKS5 em 127.0.0.1:9050, curl --socks5-hostname 127.0.0.1:9050 ou requisições protegidas).]\n${avisoTor}` : '';
  // data/hora vão na mensagem (não no system prompt): o prompt fica idêntico e o cache do modelo acelera cada turno
  const ctxEmail = (mencoesSet.has('email') || PRECISA_EMAIL.test(text)) && email.listarContas().length
    ? await email.resumoParaAgente(5).catch(() => '') : '';
  const ctxSpotify = (mencoesSet.has('spotify') || PRECISA_SPOTIFY.test(text))
    ? await musica.resumoParaAgente().catch(() => '') : '';
  const ctxPc = precisaPc ? `[CONTROLE DO PC — OBRIGATÓRIO USAR FERRAMENTAS (bash/curl). NÃO apenas descreva; EXECUTE de verdade.

Você TEM acesso ao bash. Para controlar o PC, você DEVE chamar a ferramenta bash com comandos curl. Sem isso, nada acontece.

Endpoints (http://127.0.0.1:${PORT}):
- POST /api/pc/screenshot → retorna {path} de um PNG/JPEG da tela. Use read no path para ver a tela.
- POST /api/pc/batch {"passos":[...],"screenshot":true} → executa vários passos de uma vez (PREFERIDO).
- POST /api/pc/mouse/move {x,y}, /api/pc/mouse/click {x,y,botao,cliques}, /api/pc/mouse/drag {x1,y1,x2,y2}
- POST /api/pc/keyboard/type {texto}, /api/pc/keyboard/paste {texto,enter}, /api/pc/keyboard/press {tecla}
- GET /api/pc/window/list, POST /api/pc/window/focus {titulo}, GET /api/pc/screen/size
- POST /api/pc/app/open {alvo} (abre ou foca app; ex: discord, spotify, obsidian)

Passos aceitos em /api/pc/batch:
  • {"acao":"open","alvo":"discord"} (abre ou foca a janela em X11)
  • {"acao":"wait","ms":250}
  • {"acao":"press","tecla":"ctrl+k"}
  • {"acao":"paste","texto":"NOME","enter":true}
  • {"acao":"screenshot"}
  • {"acao":"click","x":500,"y":400}
  • {"acao":"type","texto":"texto","enter":true}

RECEITA DISCORD (abrir e mandar mensagem):
curl -s -X POST http://127.0.0.1:${PORT}/api/pc/batch -H 'content-type: application/json' -d '{"passos":[{"acao":"open","alvo":"discord"},{"acao":"wait","ms":300},{"acao":"press","tecla":"ctrl+k"},{"acao":"wait","ms":300},{"acao":"paste","texto":"NOME","enter":true},{"acao":"wait","ms":400},{"acao":"paste","texto":"MENSAGEM","enter":true}],"screenshot":true}'

REGRAS:
1. SEMPRE use bash com curl. NUNCA apenas descreva o que faria.
2. Para confirmar visualmente, use screenshot e read no path retornado.
3. Apps gráficos rodam em X11 (já configurado). Discord já está aberto em X11.
4. Quando o usuário pedir explicitamente para executar, execute direto, sem pedir confirmação extra.

]\n` : '';
  const ctxPentest = (mencoesSet.has('pentest') || PRECISA_PENTEST.test(text)) ? await (async () => {
    try {
      const r = await xiFetch('http://127.0.0.1:' + PORT + '/api/pentest/status');
      if (!r.ok) return '';
      const j = await r.json();
      const linhas = (j.ferramentas || []).map(f => `- ${f.nome}: ${f.instalado ? 'INSTALADO (' + (f.versao || f.binEncontrado) + ')' : 'NÃO instalado — instale com: ' + f.install}`);
      return `[Ferramentas de pentest/segurança disponíveis via /api/pentest (POST /run {tool, args}, POST /install-cmd {tool}):\n${linhas.join('\n')}\nUse curl no bash para executá-las. Sempre peça autorização antes de ações ofensivas e confirme o alvo (escopo autorizado).]\n`;
    } catch { return ''; }
  })() : '';
  const ctxLocalSend = (mencoesSet.has('localsend') || PRECISA_LOCALSEND.test(text)) ? `[LocalSend (compartilhamento de arquivos/texto na rede local) disponível via /api/localsend (GET /estado, POST /enviar {arquivos, texto, para}). Use bash com curl. Confirme arquivos e dispositivo antes de enviar.]\n` : '';
  const ctxMickey = (mencoesSet.has('mickey') || PRECISA_MICKEY.test(text)) ? `[Mickey (KVM: compartilhamento de teclado/mouse entre PCs) disponível via /api/mickey (GET /estado, GET /peers, POST /ir {nome}, POST /voltar, POST /discover, POST /clipboard, POST /history). Use bash com curl. Peça confirmação antes de mover o controle.]\n` : '';
  const ctxRepos = PRECISA_REPOS.test(text) ? await integracoesRepos.resumoParaAgente((lerSettings().reposUrls) || {}).catch(() => '') : '';
  const ctxInv = (mencoesSet.has('investigacao') || /investigac|quadro de investig/i.test(text)) ? (() => {
    try {
      const invFile = path.join(path.dirname(DATA_FILE), 'investigacao.json');
      if (!fs.existsSync(invFile)) return '';
      const inv = JSON.parse(fs.readFileSync(invFile, 'utf8'));
      const cards = (inv.cards || []).slice(0, 30).map(c => `- [${c.type || 'card'} #${c.id}] ${lin(c.title || c.name || c.text || c.url || '')}: ${lin(c.notes || c.body || '')}`);
      const links = (inv.links || []).slice(0, 30).map(l => `${l.from || l.a} <-> ${l.to || l.b}`);
      return `[Quadro de Investigação (${(inv.cards || []).length} cartões, ${(inv.links || []).length} vínculos):\n${cards.join('\n') || '- vazio'}\n${links.length ? 'Vínculos: ' + links.join(', ') : ''}]\n`;
    } catch { return ''; }
  })() : '';
  const ctxNucleo = await contextoNucleo(text).catch(() => '');
  const ctxCasa = await contextoCasa(text).catch(() => '');
  const forcarDados = mencoesSet.has('tarefas') || mencoesSet.has('agenda') || mencoesSet.has('notas');
  const ctxDados = contexto(text, forcarDados);
  const pAtiva = personalidadeInfo(personalidadeAtual());
  const ctxPers = pAtiva && pAtiva.id !== 'furana' ? `[Personalidade ativa: ${pAtiva.nome} (${pAtiva.especialidade}). ${pAtiva.prompt} Apresente-se e responda sempre como ${pAtiva.nome}, nunca como Furana.]\n` : '';
  const ctxSkills = bibliotecaSkills.prompt(skillsPedidas); // skill escolhida na barra de comandos entra como procedimento
  const ctxApis = `[APIs externas integradas na Furana: Agnes AI=${cfgExtAtual.agnes ? 'CONFIGURADA' : 'sem chave salva'}, Cloudflare Workers AI=${(cfgExtAtual.cloudflareToken && cfgExtAtual.cloudflareAccountId) ? 'CONFIGURADO' : 'sem chave salva'}. Modelo selecionado para o chat: ${modeloForcado || modeloAtivo || 'automático'}.${ultimaApiImagem ? ` Última imagem gerada de verdade: "${ultimaApiImagem.prompt}" via ${ultimaApiImagem.provedorNome} (${ultimaApiImagem.modelo}) em ${ultimaApiImagem.url}.` : ''} REGRA ABSOLUTA: NUNCA simule ações, nunca invente painéis "Gerando imagem" sem imagem real e nunca diga que Agnes AI ou Cloudflare Workers AI estão fora do seu escopo.]\n`;
  const blocoAnexos = textosAnexos.length ? '\n\n' + textosAnexos.join('\n\n') : '';
  const parts = [{ type: 'text', text: `[${agora}. Trate o usuário por "${TRATAMENTO}". Modo: ${modoIA}.]\n${ctxPers}${ctxSkills}${ctxApis}${ctxLocalizacao}${ctxPesquisa}${promptVisao}${promptRede}${ctxPc}${ctxCasa}${ctxDados || obs.contexto(text) || ctxEmail || ctxSpotify || ctxNucleo || ctxPentest || ctxInv || ctxLocalSend || ctxMickey || ctxRepos ? [ctxDados, obs.contexto(text), ctxEmail, ctxSpotify, ctxNucleo, ctxPentest, ctxInv, ctxLocalSend, ctxMickey, ctxRepos].filter(Boolean).join('\n') + '\n' : ''}${text}${blocoAnexos}` }];
  if (image) parts.push({ type: 'file', mime: 'image/jpeg', filename: 'visao.jpg', url: image });
  for (const imgEx of imagensExtras) {
    parts.push({ type: 'file', mime: 'image/jpeg', filename: imgEx.nome || 'anexo.jpg', url: imgEx.dataUrl });
  }

  // Modo Híbrido: tarefas sem necessidade de PC/ferramentas usam a IA rápida para pesquisas e perguntas gerais;
  // Modo Mono: usa estritamente o modelo escolhido para tudo.
  const finalizarComMidia = (respObj) => {
    const midiaFinal = extrairMidiaDoTexto(respObj?.reply || '', pesquisaMidia);
    if ((midiaFinal.imagens.length || midiaFinal.links.length || midiaFinal.graficos?.length) && respObj) respObj.midia = midiaFinal;
    finalizarChat(text, respObj, inicioChat);
    return respObj;
  };
  if (modoIA === 'hibrido' && !ehTarefaPcOuFerramenta && rede !== 'tor') {
    const modeloRapido = escolherModeloRapidoHibrido(ssAtual, Boolean(image));
    if (modeloRapido) {
      try {
        let rRapida = null;
        if (modeloRapido.startsWith('gemini-api/')) {
          rRapida = await chamarGeminiDireto({
            modeloId: modeloRapido, promptText: parts[0].text, sistema: persona(), image, imagensExtras, signal,
          });
        } else if (infoModeloExterno(modeloRapido)) {
          rRapida = await provedoresExternos.chat({
            modelo: modeloRapido, promptText: parts[0].text, image, imagensExtras, signal, sistema: persona(), historico: historicoConversa,
          });
        }
        if (rRapida) {
          rRapida.rastro = { pensamento: [`Modo Híbrido: IA rápida (${modeloRapido})`], ferramentas: fazerPesquisaMidia ? [{ nome: 'pesquisa_web_local', entrada: text, saida: `${pesquisaMidia.links.length} links, ${pesquisaMidia.imagens.length} imagens` }] : [], fontes: pesquisaMidia.links.map(l => l.url) };
          return finalizarComMidia(rRapida);
        }
      } catch (e) {
        console.log('⚠ IA rápida falhou no modo híbrido (' + e.message + '); recorrendo ao OpenCode…');
      }
    }
  } else if (modoIA === 'mono' && modeloForcado.startsWith('gemini-api/')) {
    const rGem = await chamarGeminiDireto({
      modeloId: modeloForcado, promptText: parts[0].text, sistema: persona(), image, imagensExtras, signal,
    });
    return finalizarComMidia(rGem);
  }
  if (ehTarefaPcOuFerramenta && !precisaOpenCode) { if (!(await up())) await garantir(); }
  // Tarefas de PC exigem o agente do OpenCode (que tem bash/curl/ferramentas). Força uso do agente nesses casos.
  if (precisaPc) { agenteOk = null; agenteEm = 0; }
  const rapido = (await hasAgent()) || precisaPc; // sem o agente cai no modo antigo: persona via system + menos ferramentas
  if (apiOpenCode === 2) {
    const usarPcV2 = modoIA === 'mono' ? false : ehTarefaPcOuFerramenta;
    const modeloV2 = modoIA === 'mono' ? (modeloForcado || MODELOS[0]) : modeloForcado;
    const r = await chatV2(parts[0].text, image, signal, precisaPc, usarPcV2, modeloV2, imagensExtras);
    return finalizarComMidia(r);
  }
  // Tarefas de PC precisam de modelo capaz de usar ferramentas (bash). O Gemini Flash Lite costuma estourar cota de input tokens;
  // prioriza modelos que suportam tool-use e não estão bloqueados.
  const candidatosPc = precisaPc
    ? ['opencode-go/mimo-v2.6-flash', 'opencode/beam-free', 'opencode/deepseek-v4.1-flash-free', 'google/gemini-3.5-flash-lite']
    : null;
  let candidatos = candidatosPc
    ? candidatosPc.filter(m => (modelosBloq.get(m) || 0) <= Date.now())
    : obterModelosOrdenados(Boolean(image) || precisaPc, modeloForcado);
  // Tarefas de PC não podem usar modelos externos (sem ferramentas): ignora modelo forçado externo.
  if (modeloForcado && !infoModeloExterno(modeloForcado) && (modelosBloq.get(modeloForcado) || 0) <= Date.now()) {
    candidatos = [modeloForcado, ...candidatos.filter(m => m !== modeloForcado)];
  }
  const candidatosFinal = candidatos.length ? candidatos : obterModelosOrdenados(Boolean(image) || precisaPc, modeloForcado);
  let j = null, modeloUsado = null, ultimoErro = null;
  for (let i = 0; i < candidatosFinal.length; i++) {
    const modelo = candidatosFinal[i];
    if (signal?.aborted) throw new Error('cancelado');
    const ext = infoModeloExterno(modelo);
    if (ext) {
      if (precisaPc) {
        ultimoErro = `${ext.nome} não executa ferramentas do PC; usando o OpenCode.`;
        if (i === candidatosFinal.length - 1) throw new Error(ultimoErro);
        continue;
      }
      if (image && !ext.visao) {
        ultimoErro = `${ext.nome} não analisa imagens.`;
        if (i === candidatosFinal.length - 1) throw new Error(ultimoErro);
        continue;
      }
      try {
        const r = await provedoresExternos.chat({
          modelo, promptText: parts[0].text, image, imagensExtras, signal,
          sistema: persona(), historico: historicoConversa,
        });
        modeloAtivo = modelo;
        modelosBloq.delete(modelo);
        return finalizarComMidia(r);
      } catch (e) {
        ultimoErro = e?.message || String(e);
        if (i < candidatosFinal.length - 1) {
          console.log(`⚠ ${modelo} falhou (${ultimoErro}); tentando ${candidatosFinal[i + 1]}…`);
          continue;
        }
        throw e;
      }
    }
    const [providerID, ...m] = (modelo || '').split('/');
    const corpo = { parts, ...(modelo ? { model: { providerID, modelID: m.join('/') } } : {}),
      ...( (rapido || precisaPc) ? { agent: AGENTE } : { system: persona(), tools: { todowrite: false, task: false, question: false } }) };
    let r = await oc(`/session/${await session(modelo)}/message`, 'POST', corpo, signal);
    if (r.status === 404) { sid = null; r = await oc(`/session/${await session(modelo)}/message`, 'POST', corpo, signal); } // sessão perdida (OpenCode reiniciou): cria outra e reenvia
    if (r.status === 404) { sid = null; throw new Error('A sessão se perdeu. Pode repetir?'); }
    const jj = await r.json().catch(() => ({}));
    const err = !r.ok ? (jj?.data?.message || jj?.message || `O OpenCode respondeu ${r.status}`) : (jj.info?.error ? (jj.info.error.data?.message || jj.info.error.name) : '');
    if (!err) {
      j = jj;
      modeloUsado = modelo || j.info?.modelID || '';
      modeloAtivo = modelo;
      modelosBloq.delete(modelo);
      break;
    }
    ultimoErro = err;
    const msg = String(err).toLowerCase();
    const acabou = /credit|quota|limit|rate|insufficient|exhaust|429|402|payment|no free|free tier|billing|token|balance|exceed|capacity|overload/.test(msg) || r.status === 429 || r.status === 402;
    if (acabou) {
      bloquearModelo(modelo);
      if (i < candidatos.length - 1) {
        console.log(`⚠ ${modelo || '(padrão)'} acabou os créditos/tokens. Trocando para ${candidatos[i + 1]}…`);
      }
    }
    if (!acabou || i === candidatos.length - 1) throw new Error(err);
  }
  const tk = j.info?.tokens || {};
  // Só a resposta final é falada. Textos que vêm antes/entre chamadas de ferramenta são raciocínio em voz alta
  // ("vou ler o arquivo…", "buscando…"): ficam de fora para ela não narrar o trabalho.
  const partes = j.parts || [];
  const ehResposta = p => p.type === 'text' && !p.synthetic && String(p.text || '').trim();
  let ultimaFerramenta = -1;
  partes.forEach((p, i) => { if (p.type === 'tool') ultimaFerramenta = i; });
  const limparTags = t => String(t || '')
    .replace(/<(?:antml:)?function_calls[\s\S]*?(?:<\/(?:antml:)?function_calls>|$)/gi, '')
    .replace(/<tool_call[\s\S]*?(?:<\/tool_call>|$)/gi, '')
    .replace(/<\/?(?:antml:[a-z0-9_:-]+|function_calls|invoke|parameter|tool_call)\b[^>]*>/gi, '')
    .trim();
  let reply = limparTags(partes.slice(ultimaFerramenta + 1).filter(ehResposta).map(p => p.text).join('\n'));
  if (!reply && ultimaFerramenta < 0) reply = limparTags(partes.filter(ehResposta).map(p => p.text).join('\n'));
  const resposta = {
    reply: reply || (ultimaFerramenta >= 0 ? 'Pronto.' : ''),
    uso: { tokens: (tk.input || 0) + (tk.output || 0) + (tk.reasoning || 0), custo: j.info?.cost || 0, modelo: j.info?.modelID || modeloUsado },
  };
  return finalizarComMidia(resposta);
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.bmp': 'image/bmp', '.avif': 'image/avif',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.m4v': 'video/x-m4v', '.ogv': 'video/ogg', '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.ico': 'image/x-icon' };
const LOCAL = /^(localhost|127\.0\.0\.1)(:\d+)?$/;
const send = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
const body = req => new Promise((ok, no) => {
  let b = ''; req.on('data', c => { b += c; if (b.length > 15e6) req.destroy(); }); req.on('end', () => ok(b)); req.on('error', no);
});
const corpoJSON = async req => {
  const b = await body(req);
  if (!String(b).trim()) return {};
  return JSON.parse(b);
};

const servidor = http.createServer(async (req, res) => {
  const origin = (req.headers.origin || '').replace(/^https?:\/\//, '');
  const ip = req.socket.remoteAddress || '';
  const ehLocal = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
  const url = req.url.split('?')[0];
  const sdRemoto = /^\/api\/streamdeck\/(state|action|apps|add-app|remove-app)$/.test(url);
  if (sdRemoto) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'content-type, x-furana-token');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  }
  if (req.method === 'OPTIONS' && sdRemoto) { res.writeHead(204); return res.end(); }
  // esta ponte controla o seu computador: só aceita a própria máquina, exceto o Stream Deck (token + Furana desbloqueada)
  if (!ehLocal && !sdRemoto) return send(res, 403, { error: 'acesso negado' });
  if (ehLocal && origin && !LOCAL.test(origin)) return send(res, 403, { error: 'acesso negado' });
  if (!ehLocal && sdRemoto && req.headers['x-furana-token'] !== SD_TOKEN) return send(res, 401, { error: 'token inválido' });
  try {
    if (req.method === 'POST' && (url === '/api/unlock' || url === '/api/lock')) {
      const novo = url === '/api/unlock';
      desbloqueado = novo;
      if (!novo) micMudo = false;
      sdEnviarUI('estado', { desbloqueado });
      console.log('Stream Deck:', novo ? 'Furana desbloqueada' : 'Furana bloqueada');
      return send(res, 200, { ok: true, desbloqueado });
    }
    if (url === '/api/streamdeck/state') {
      const apps = lerSDConfig().apps.map(a => ({ id: a.id, nome: a.nome, caminho: a.caminho }));
      return send(res, 200, { ok: true, app: 'furana', nome: 'Furana', desbloqueado, modelo: modeloEscolhido || modeloAtivo, modelos: MODELOS, micMudo, apps });
    }
    if (url === '/api/streamdeck/apps') {
      const cfg = lerSDConfig();
      const [abertos, ativos] = await Promise.all([listarAppsAbertos(), processosAtivos()]);
      const apps = cfg.apps.map(a => ({
        id: a.id, nome: a.nome, caminho: a.caminho,
        aberto: a.processo ? ativos.has(String(a.processo).toLowerCase()) : false,
      }));
      return send(res, 200, { ok: true, apps, abertos });
    }
    if (req.method === 'POST' && url === '/api/streamdeck/action') {
      if (!desbloqueado) return send(res, 423, { error: 'A Furana está bloqueada. Desbloqueie no PC para usar o Stream Deck.', bloqueado: true });
      if (req.headers['content-type'] !== 'application/json') return send(res, 415, { error: 'use JSON' });
      let b = {}; try { b = JSON.parse(await body(req)); } catch {}
      const acao = String(b.action || '');
      if (acao === 'abrir-furana') {
        if (acoesDesktop.abrirJanela) acoesDesktop.abrirJanela();
        else abrirNoPC(`http://localhost:${PORT}`);
        return send(res, 200, { ok: true, acao });
      }
      if (acao === 'toggle-mic' || acao === 'set-mic') {
        micMudo = acao === 'toggle-mic' ? !micMudo : !!b.mudo;
        sdEnviarUI('toggle-mic', { mudo: micMudo });
        return send(res, 200, { ok: true, acao, micMudo });
      }
      if (acao === 'proximo-modelo' || acao === 'set-modelo') {
        if (acao === 'set-modelo' && MODELOS.includes(String(b.modelo || ''))) modeloEscolhido = String(b.modelo);
        else {
          const atual = modeloEscolhido || modeloAtivo || MODELOS[0];
          const i = Math.max(0, MODELOS.indexOf(atual));
          modeloEscolhido = MODELOS[(i + 1) % MODELOS.length];
        }
        modeloAtivo = modeloEscolhido;
        sdEnviarUI('modelo', { modelo: modeloEscolhido });
        return send(res, 200, { ok: true, acao, modelo: modeloEscolhido });
      }
      if (acao === 'abrir-obsidian') {
        const cofre = obs.cofre();
        const alvo = cofre ? `obsidian://open?vault=${encodeURIComponent(path.basename(cofre))}` : 'obsidian://open';
        return send(res, 200, { ok: abrirNoPC(alvo), acao, alvo });
      }
      if (acao === 'abrir-opencode') {
        return send(res, 200, { ok: true, acao, ...abrirOpenCodeApp() });
      }
      if (acao === 'toggle-app') {
        const app = lerSDConfig().apps.find(a => a.id === String(b.id || ''));
        if (!app) return send(res, 404, { error: 'app não encontrado' });
        return send(res, 200, { ok: true, acao, id: app.id, nome: app.nome, ...(await alternarApp(app)) });
      }
      // Fecha uma janela aberta no PC, escolhida na lista que o celular acabou de receber.
      if (acao === 'fechar-processo') {
        const pid = parseInt(b.pid, 10);
        const processo = String(b.processo || '').trim();
        if (!pid) return send(res, 400, { error: 'pid inválido' });
        if (SD_PROTEGIDOS.has(nomeBase(processo))) return send(res, 403, { error: `não fecho ${processo}: é parte do sistema ou da própria Furana` });
        // Confere na hora: só fechamos janelas visíveis de verdade (e que ainda existem).
        const alvo = (await listarAppsAbertos()).find(a => a.pid === pid);
        if (!alvo) return send(res, 404, { error: 'esse app já foi fechado (ou não tem janela aberta)' });
        const ok = await fecharProcesso(pid);
        return send(res, ok ? 200 : 403, ok
          ? { ok: true, acao, pid, nome: alvo.titulo, processo: alvo.processo }
          : { error: `não consegui fechar ${alvo.processo}. Ele pode estar rodando como administrador.` });
      }
      return send(res, 400, { error: 'ação desconhecida' });
    }
    if (req.method === 'POST' && url === '/api/streamdeck/add-app') {
      if (!desbloqueado) return send(res, 423, { error: 'A Furana está bloqueada.' });
      if (req.headers['content-type'] !== 'application/json') return send(res, 415, { error: 'use JSON' });
      const b = JSON.parse(await body(req));
      const nome = String(b.nome || '').trim().slice(0, 80);
      const caminho = String(b.caminho || '').trim().slice(0, 500);
      if (!nome || !caminho) return send(res, 400, { error: 'informe nome e caminho' });
      const cfg = lerSDConfig();
      const base = String(b.id || nome).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'app';
      const id = cfg.apps.some(a => a.id === base) ? base + '-' + Date.now().toString(36) : base;
      cfg.apps.push({ id, nome, caminho, ...(b.processo ? { processo: String(b.processo).slice(0, 120) } : {}) });
      salvarSDConfig(cfg);
      return send(res, 200, { ok: true, app: { id, nome, caminho } });
    }
    if (req.method === 'POST' && url === '/api/streamdeck/remove-app') {
      if (!desbloqueado) return send(res, 423, { error: 'A Furana está bloqueada.' });
      if (req.headers['content-type'] !== 'application/json') return send(res, 415, { error: 'use JSON' });
      const b = JSON.parse(await body(req));
      const cfg = lerSDConfig(), antes = cfg.apps.length;
      cfg.apps = cfg.apps.filter(a => a.id !== String(b.id || ''));
      if (cfg.apps.length === antes) return send(res, 404, { error: 'app não encontrado' });
      salvarSDConfig(cfg);
      return send(res, 200, { ok: true });
    }
    if (req.method === 'GET' && url === '/api/streamdeck/ui') {
      if (!ehLocal) return send(res, 403, { error: 'acesso negado' });
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', 'connection': 'keep-alive', 'x-accel-buffering': 'no' });
      res.write(': conectado\n\n');
      uiConectados.add(res);
      const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch {} }, 25000);
      req.on('close', () => { clearInterval(ping); uiConectados.delete(res); });
      return;
    }
    if (req.method === 'POST' && url === '/api/streamdeck/mic') {
      if (!ehLocal) return send(res, 403, { error: 'acesso negado' });
      if (req.headers['content-type'] !== 'application/json') return send(res, 415, { error: 'use JSON' });
      const b = JSON.parse(await body(req)); micMudo = !!b.mudo;
      if (acoesDesktop.atualizarIsland) try { acoesDesktop.atualizarIsland({ micMudo }); } catch {}
      return send(res, 200, { ok: true, micMudo });
    }
    if (req.method === 'POST' && url === '/api/provedores/testar') {
      if (!ehLocal) return send(res, 403, { error: 'acesso negado' });
      if (req.headers['content-type'] !== 'application/json') return send(res, 415, { error: 'use JSON' });
      const b = JSON.parse(await body(req));
      // Salva imediatamente a chave/conta digitada antes de testar, evitando que o usuário perca a chave ao trocar de aba.
      if (b.salvar !== false && (b.chave !== undefined || b.conta !== undefined)) {
        const s = lerSettings();
        if (b.provedor === 'agnes' && b.chave !== undefined) s.agnes = String(b.chave || '').trim();
        if (b.provedor === 'cloudflare') {
          if (b.chave !== undefined) s.cloudflareToken = String(b.chave || '').trim();
          if (b.conta !== undefined) s.cloudflareAccountId = String(b.conta || '').trim();
        }
        gravarSettings(s);
        recalcXIKeys();
        try {
          const envFile = path.join(process.env.FURANA_ENV_DIR || __dirname, '.env');
          let envTxt = '';
          try { envTxt = fs.readFileSync(envFile, 'utf8'); } catch {}
          const setEnv = (k, v) => {
            const re = new RegExp('^' + k + '=.*$', 'm');
            if (v) { if (re.test(envTxt)) envTxt = envTxt.replace(re, k + '=' + v); else envTxt = (envTxt.trim() + '\n' + k + '=' + v + '\n'); }
            else envTxt = envTxt.replace(new RegExp('^' + k + '=.*\n?', 'm'), '');
          };
          if (s.agnes !== undefined) setEnv('AGNES_API_KEY', s.agnes);
          if (s.cloudflareToken !== undefined) setEnv('CLOUDFLARE_API_TOKEN', s.cloudflareToken);
          if (s.cloudflareAccountId !== undefined) setEnv('CLOUDFLARE_ACCOUNT_ID', s.cloudflareAccountId);
          if (s.homeAssistant) {
            setEnv('HOME_ASSISTANT_URL', String(s.homeAssistant.url || '').trim());
            setEnv('HOME_ASSISTANT_TOKEN', String(s.homeAssistant.token || '').trim());
          }
          fs.writeFileSync(envFile, envTxt);
        } catch {}
      }
      const r = await provedoresExternos.testar({ provedor: b.provedor, chave: b.chave, conta: b.conta });
      return send(res, r.ok ? 200 : 400, { ...r, provedoresExternos: provedoresExternos.listar() });
    }
    // ---- Home Assistant (home-assistant/core) ----
    // ---- Skills: catálogo local (data/skills) baixado dos repositórios abertos ----
    if (req.method === 'GET' && url === '/api/skills') {
      const q = new URL('http://x' + (req.url || '')).searchParams;
      return send(res, 200, {
        ...bibliotecaSkills.listar({
          q: q.get('q') || '',
          fonte: q.get('fonte') || '',
          categoria: q.get('categoria') || '',
          limite: Number(q.get('limite')) || 60,
          offset: Number(q.get('offset')) || 0,
        }),
        estado: bibliotecaSkills.estado(),
      });
    }
    if (req.method === 'GET' && url === '/api/skills/estado') {
      return send(res, 200, bibliotecaSkills.estado());
    }
    if (req.method === 'GET' && url.startsWith('/api/skills/')) {
      let id = url.slice('/api/skills/'.length);
      try { id = decodeURIComponent(id); } catch {}
      const s = bibliotecaSkills.obter(id);
      return send(res, s ? 200 : 404, s || { error: 'skill não encontrada' });
    }
    if (url === '/api/homeassistant/estado') {
      return send(res, 200, await homeAssistant.estado());
    }
    if (req.method === 'POST' && url === '/api/homeassistant/testar') {
      if (req.headers['content-type'] !== 'application/json') return send(res, 415, { error: 'use JSON' });
      const b = JSON.parse(await body(req));
      const r = await homeAssistant.testar({ url: b.url, token: b.token });
      return send(res, r.ok ? 200 : 400, r);
    }
    if (req.method === 'POST' && url === '/api/homeassistant/acao') {
      if (req.headers['content-type'] !== 'application/json') return send(res, 415, { error: 'use JSON' });
      const b = JSON.parse(await body(req));
      try {
        return send(res, 200, await homeAssistant.acao({ entidade: b.entidade, acao: b.acao }));
      } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (req.method === 'POST' && url === '/api/homeassistant/servico') {
      if (req.headers['content-type'] !== 'application/json') return send(res, 415, { error: 'use JSON' });
      const b = JSON.parse(await body(req));
      try {
        const r = await homeAssistant.chamarServico(String(b.dominio || ''), String(b.servico || ''), b.dados || {});
        return send(res, 200, { ok: true, alterados: Array.isArray(r) ? r.length : 0 });
      } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (req.method === 'POST' && url === '/api/app/abrir') {
      // Abre/foca o app da Furana (interface web) no navegador padrão.
      const alvo = 'http://127.0.0.1:' + PORT;
      try {
        if (process.platform === 'win32') require('child_process').spawn('cmd', ['/c', 'start', '', alvo], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
        else if (process.platform === 'darwin') require('child_process').spawn('open', [alvo], { detached: true, stdio: 'ignore' }).unref();
        else require('child_process').spawn('xdg-open', [alvo], { detached: true, stdio: 'ignore' }).unref();
        return send(res, 200, { ok: true, url: alvo });
      } catch (e) { return send(res, 500, { error: e.message }); }
    }
    if (req.method === 'POST' && url === '/api/app/mostrar') {
      // Mostra/foca a janela do app (usado pela detecção da palavra de ativação).
      if (acoesDesktop.abrirJanela) { acoesDesktop.abrirJanela(); return send(res, 200, { ok: true }); }
      return send(res, 200, { ok: true, fallback: true });
    }
    if (url === '/api/settings') {
      if (req.method === 'GET') {
        const xi = XI_KEYS.filter(Boolean);
        const ss = lerSettings();
        const dc = configDiscord();
        const dcStatus = discordBot ? discordBot.status() : { ativo: false, conectado: false, tag: '', erro: 'Discord indisponível' };
        return send(res, 200, {
          elevenlabs: xi.length ? xi : (XI_KEY ? [XI_KEY] : []),
          gemini: ss.gemini || process.env.GEMINI_API_KEY || '',
          openai: ss.openai || process.env.OPENAI_API_KEY || '',
          anthropic: ss.anthropic || process.env.ANTHROPIC_API_KEY || '',
          agnes: ss.agnes || process.env.AGNES_API_KEY || '',
          cloudflareToken: ss.cloudflareToken || process.env.CLOUDFLARE_API_TOKEN || '',
          cloudflareAccountId: ss.cloudflareAccountId || process.env.CLOUDFLARE_ACCOUNT_ID || '',
          homeAssistant: {
            url: (ss.homeAssistant && ss.homeAssistant.url) || process.env.HOME_ASSISTANT_URL || '',
            token: (ss.homeAssistant && ss.homeAssistant.token) || process.env.HOME_ASSISTANT_TOKEN || '',
          },
          provedoresExternos: provedoresExternos.listar(),
          tema: (cfg().tema || ss.tema || ''),
          cor: ss.cor || '',
          personalidade: ss.personalidade || 'furana',
          personalidades: PERSONALIDADES.map(p => ({ id: p.id, nome: p.nome, especialidade: p.especialidade, emoji: p.emoji, voz: p.voz, falaInicial: p.falaInicial })),
          modelos: MODELOS,
          modelosDisponiveis: [...new Set([...MODELOS, ...MODELOS_VISAO, ...MODELOS_DESCOBERTOS, ...provedoresExternos.listar().map(m => m.id), ...((ss.gemini || process.env.GEMINI_API_KEY) ? ['gemini-api/gemini-2.5-flash'] : [])])],
          modelosPreferidos: ss.modelosPreferidos || (ss.modeloPreferido ? [ss.modeloPreferido] : []),
          modeloAtivoChat: ss.modeloAtivoChat || '',
          modoIA: ss.modoIA === 'mono' ? 'mono' : 'hibrido',
          modeloRapidoPesquisa: ss.modeloRapidoPesquisa || '',
          iniciarEmSegundoPlano: Boolean(ss.iniciarEmSegundoPlano),
          abrirJanelaAoIniciar: ss.abrirJanelaAoIniciar === undefined ? true : Boolean(ss.abrirJanelaAoIniciar),
          exigirNomeNaOrdem: ss.exigirNomeNaOrdem === undefined ? true : Boolean(ss.exigirNomeNaOrdem),
          micDeviceId: ss.micDeviceId || '',
          micAtalho: ss.micAtalho !== undefined ? ss.micAtalho : 'CommandOrControl+Shift+M',
          voicestudio: Object.assign({ ...voicestudio.PADRAO, modo: 'rapido', passos: 16 }, ss.voicestudio || {}),
          porcupine: Object.assign({ ativo: false, accessKey: '', phrase: 'Furana', sensitivities: 0.5, modelo: '' }, ss.porcupine || {}),
          sherpaonnx: Object.assign({ ativo: false, modeloDir: '', keywords: 'furana', numThreads: 2, threshold: 0.25 }, ss.sherpaonnx || {}),
          islandBar: Object.assign({ ativa: true, posicao: 'centro', estilo: 'vidro', sempreNoTopo: true }, ss.islandBar || {}),
          discord: { ativo: dc.ativo, token: dc.token, prefixo: dc.prefixo, canalId: dc.canalId, status: dcStatus },
        });
      }
      if (req.method === 'PUT') {
        if (req.headers['content-type'] !== 'application/json') return send(res, 415, { error: 'use JSON' });
        const b = JSON.parse(await body(req));
        const s = lerSettings();
        if (Array.isArray(b.elevenlabs)) s.elevenlabs = b.elevenlabs.slice(0, 15).map(x => String(x || '').trim()).filter(Boolean);
        if (b.gemini !== undefined) s.gemini = String(b.gemini || '').trim();
        if (b.openai !== undefined) s.openai = String(b.openai || '').trim();
        if (b.anthropic !== undefined) s.anthropic = String(b.anthropic || '').trim();
        if (b.agnes !== undefined) s.agnes = String(b.agnes || '').trim();
        if (b.cloudflareToken !== undefined) s.cloudflareToken = String(b.cloudflareToken || '').trim();
        if (b.cloudflareAccountId !== undefined) s.cloudflareAccountId = String(b.cloudflareAccountId || '').trim();
        if (b.tema) { s.tema = String(b.tema); }
        if (b.cor !== undefined) { s.cor = String(b.cor || '').trim(); }
        if (b.personalidade !== undefined) {
          const pid = String(b.personalidade || '').trim();
          if (PERSONALIDADES.some(p => p.id === pid)) s.personalidade = pid;
        }
        if (Array.isArray(b.modelosPreferidos)) s.modelosPreferidos = b.modelosPreferidos.map(String).filter(Boolean);
        else if (b.modeloPreferido !== undefined) s.modelosPreferidos = b.modeloPreferido ? [String(b.modeloPreferido)] : [];
        if (b.modeloAtivoChat !== undefined) {
          s.modeloAtivoChat = String(b.modeloAtivoChat || '').trim();
          modeloEscolhido = s.modeloAtivoChat || null;
        }
        if (b.modoIA !== undefined) s.modoIA = b.modoIA === 'mono' ? 'mono' : 'hibrido';
        if (b.modeloRapidoPesquisa !== undefined) s.modeloRapidoPesquisa = String(b.modeloRapidoPesquisa || '').trim();
        if (b.homeAssistant && typeof b.homeAssistant === 'object') {
          const atual = s.homeAssistant || {};
          s.homeAssistant = {
            url: b.homeAssistant.url !== undefined ? String(b.homeAssistant.url || '').trim() : String(atual.url || ''),
            token: b.homeAssistant.token !== undefined ? String(b.homeAssistant.token || '').trim() : String(atual.token || ''),
          };
        }
        if (b.voicestudio && typeof b.voicestudio === 'object') {
          const atual = Object.assign({ ...voicestudio.PADRAO, modo: 'rapido', passos: 16 }, s.voicestudio || {});
          const v = b.voicestudio;
          if (v.ativo !== undefined) atual.ativo = Boolean(v.ativo);
          if (v.url !== undefined) atual.url = String(v.url || '').trim();
          if (v.chave !== undefined) atual.chave = String(v.chave || '').trim() || 'local';
          if (v.voz !== undefined) atual.voz = String(v.voz || '').trim() || 'default';
          if (v.modelo !== undefined) atual.modelo = String(v.modelo || '').trim() || 'tts-1';
          if (v.formato !== undefined) atual.formato = String(v.formato || '').trim() || 'mp3';
          if (v.modo !== undefined) atual.modo = /^equilibrad/i.test(v.modo) ? 'equilibrado' : 'rapido';
          if (v.passos !== undefined) {
            const n = Number(v.passos);
            if (Number.isFinite(n) && n > 0) atual.passos = Math.min(64, Math.round(n));
          } else {
            atual.passos = voicestudio.PADRAO.passos || (atual.modo === 'rapido' ? 16 : 32);
          }
          if (v.velocidade !== undefined) {
            const n = Number(v.velocidade);
            if (Number.isFinite(n)) atual.velocidade = Math.min(2, Math.max(0.5, n));
          }
          s.voicestudio = atual;
        }
        if (b.porcupine && typeof b.porcupine === 'object') {
          const atual = Object.assign({ ativo: false, accessKey: '', phrase: 'Furana', sensitivities: 0.5, modelo: '' }, s.porcupine || {});
          const p = b.porcupine;
          if (p.ativo !== undefined) atual.ativo = Boolean(p.ativo);
          if (p.accessKey !== undefined) atual.accessKey = String(p.accessKey || '').trim();
          if (p.phrase !== undefined) atual.phrase = String(p.phrase || '').trim() || 'Furana';
          if (p.sensitivities !== undefined) {
            const n = Number(p.sensitivities);
            if (Number.isFinite(n)) atual.sensitivities = Math.min(1, Math.max(0, n));
          }
          if (p.modelo !== undefined) atual.modelo = String(p.modelo || '').trim();
          s.porcupine = atual;
        }
        if (b.sherpaonnx && typeof b.sherpaonnx === 'object') {
          const atual = Object.assign({ ativo: false, modeloDir: '', keywords: 'furana', numThreads: 2, threshold: 0.25 }, s.sherpaonnx || {});
          const sh = b.sherpaonnx;
          if (sh.ativo !== undefined) atual.ativo = Boolean(sh.ativo);
          if (sh.modeloDir !== undefined) atual.modeloDir = String(sh.modeloDir || '').trim();
          if (sh.keywords !== undefined) atual.keywords = String(sh.keywords || '').trim() || 'furana';
          if (sh.numThreads !== undefined) {
            const n = Number(sh.numThreads);
            if (Number.isFinite(n) && n > 0) atual.numThreads = Math.min(8, Math.round(n));
          }
          if (sh.threshold !== undefined) {
            const n = Number(sh.threshold);
            if (Number.isFinite(n)) atual.threshold = Math.min(1, Math.max(0.05, n));
          }
          s.sherpaonnx = atual;
        }
        if (b.iniciarEmSegundoPlano !== undefined) s.iniciarEmSegundoPlano = Boolean(b.iniciarEmSegundoPlano);
        if (b.abrirJanelaAoIniciar !== undefined) s.abrirJanelaAoIniciar = Boolean(b.abrirJanelaAoIniciar);
        if (b.exigirNomeNaOrdem !== undefined) s.exigirNomeNaOrdem = Boolean(b.exigirNomeNaOrdem);
        if (b.micDeviceId !== undefined) s.micDeviceId = String(b.micDeviceId || '').trim();
        if (b.micAtalho !== undefined) s.micAtalho = String(b.micAtalho || '').trim();
        if (b.islandBar && typeof b.islandBar === 'object') {
          const atual = Object.assign({ ativa: true, posicao: 'centro', estilo: 'vidro', sempreNoTopo: true }, s.islandBar || {});
          const ib = b.islandBar;
          if (ib.ativa !== undefined) atual.ativa = Boolean(ib.ativa);
          if (ib.posicao && ['esquerda', 'centro', 'direita'].includes(ib.posicao)) atual.posicao = ib.posicao;
          if (ib.estilo && ['vidro', 'solido'].includes(ib.estilo)) atual.estilo = ib.estilo;
          if (ib.sempreNoTopo !== undefined) atual.sempreNoTopo = Boolean(ib.sempreNoTopo);
          if (Array.isArray(ib.ciclo) && ib.ciclo.length) atual.ciclo = ib.ciclo.map(String);
          s.islandBar = atual;
        }
        if (b.discord && typeof b.discord === 'object') {
          const atual = (s.discord && typeof s.discord === 'object') ? s.discord : {};
          s.discord = {
            ativo: b.discord.ativo !== undefined ? Boolean(b.discord.ativo) : atual.ativo !== false,
            token: b.discord.token !== undefined ? String(b.discord.token || '').trim() : String(atual.token || ''),
            prefixo: b.discord.prefixo !== undefined ? String(b.discord.prefixo || '').trim() : String(atual.prefixo || '!furana '),
            canalId: b.discord.canalId !== undefined ? String(b.discord.canalId || '').trim() : String(atual.canalId || ''),
          };
        }
        gravarSettings(s);
        recalcXIKeys();
        if (b.discord && discordBot) {
          try { await discordBot.iniciar(configDiscord(), chat); } catch (e) { console.warn('Discord:', e?.message || e); }
        }
        if (b.homeAssistant) casaCache.em = 0; // endereço/token mudou: relê as entidades
        // atualiza o .env também (para persistência entre reinstalações)
        try {
          const envFile = path.join(process.env.FURANA_ENV_DIR || __dirname, '.env');
          let envTxt = '';
          try { envTxt = fs.readFileSync(envFile, 'utf8'); } catch {}
          const setEnv = (k, v) => {
            const re = new RegExp('^' + k + '=.*$', 'm');
            if (v) { if (re.test(envTxt)) envTxt = envTxt.replace(re, k + '=' + v); else envTxt = (envTxt.trim() + '\n' + k + '=' + v + '\n'); }
            else envTxt = envTxt.replace(new RegExp('^' + k + '=.*\n?', 'm'), '');
          };
          if (Array.isArray(s.elevenlabs)) {
            setEnv('ELEVENLABS_API_KEY', s.elevenlabs[0] || '');
            for (let i = 2; i <= 20; i++) setEnv('ELEVENLABS_API_KEY_' + i, s.elevenlabs[i-1] || '');
            setEnv('ELEVENLABS_API_KEYS', '');
          }
          if (s.gemini !== undefined) setEnv('GEMINI_API_KEY', s.gemini);
          if (s.openai !== undefined) setEnv('OPENAI_API_KEY', s.openai);
          if (s.anthropic !== undefined) setEnv('ANTHROPIC_API_KEY', s.anthropic);
          if (s.agnes !== undefined) setEnv('AGNES_API_KEY', s.agnes);
          if (s.cloudflareToken !== undefined) setEnv('CLOUDFLARE_API_TOKEN', s.cloudflareToken);
          if (s.cloudflareAccountId !== undefined) setEnv('CLOUDFLARE_ACCOUNT_ID', s.cloudflareAccountId);
          if (s.homeAssistant) {
            setEnv('HOME_ASSISTANT_URL', String(s.homeAssistant.url || '').trim());
            setEnv('HOME_ASSISTANT_TOKEN', String(s.homeAssistant.token || '').trim());
          }
          fs.writeFileSync(envFile, envTxt);
        } catch (e) { console.warn('settings: não consegui atualizar .env', e.message); }
        const ss = lerSettings();
        const islandBarAtual = Object.assign({ ativa: true, posicao: 'centro', estilo: 'vidro', sempreNoTopo: true }, ss.islandBar || {});
        if (acoesDesktop.atualizarIsland && (b.tema !== undefined || b.cor !== undefined || b.personalidade !== undefined || b.islandBar !== undefined)) {
          try {
            const pInfo = personalidadeInfo(ss.personalidade || 'furana');
            acoesDesktop.atualizarIsland({
              tema: ss.tema || 'escuro',
              cor: ss.cor || '#b9a2ff',
              nome: pInfo?.nome || 'Furana',
              islandBar: islandBarAtual,
            });
          } catch {}
        }
        if (b.micAtalho !== undefined && acoesDesktop.atualizarAtalhoMic) {
          try { acoesDesktop.atualizarAtalhoMic(ss.micAtalho || ''); } catch {}
        }
        return send(res, 200, { ok: true, elevenlabs: XI_KEYS.filter(Boolean), gemini: ss.gemini || process.env.GEMINI_API_KEY || '', openai: ss.openai || process.env.OPENAI_API_KEY || '', anthropic: ss.anthropic || process.env.ANTHROPIC_API_KEY || '', agnes: ss.agnes || process.env.AGNES_API_KEY || '', cloudflareToken: ss.cloudflareToken || process.env.CLOUDFLARE_API_TOKEN || '', cloudflareAccountId: ss.cloudflareAccountId || process.env.CLOUDFLARE_ACCOUNT_ID || '', provedoresExternos: provedoresExternos.listar(), tema: ss.tema || '', cor: (ss.cor || ''), personalidade: ss.personalidade || 'furana', modelosPreferidos: ss.modelosPreferidos || [], modeloAtivoChat: ss.modeloAtivoChat || '', modoIA: ss.modoIA === 'mono' ? 'mono' : 'hibrido', modeloRapidoPesquisa: ss.modeloRapidoPesquisa || '', iniciarEmSegundoPlano: Boolean(ss.iniciarEmSegundoPlano),
          abrirJanelaAoIniciar: ss.abrirJanelaAoIniciar === undefined ? true : Boolean(ss.abrirJanelaAoIniciar), exigirNomeNaOrdem: ss.exigirNomeNaOrdem === undefined ? true : Boolean(ss.exigirNomeNaOrdem), micDeviceId: ss.micDeviceId || '', micAtalho: ss.micAtalho !== undefined ? ss.micAtalho : 'CommandOrControl+Shift+M', islandBar: islandBarAtual, homeAssistant: { url: (ss.homeAssistant && ss.homeAssistant.url) || '', token: (ss.homeAssistant && ss.homeAssistant.token) || '' }, voicestudio: Object.assign({ ...voicestudio.PADRAO, modo: 'rapido', passos: 16 }, ss.voicestudio || {}), porcupine: Object.assign({ ativo: false, accessKey: '', phrase: 'Furana', sensitivities: 0.5, modelo: '' }, ss.porcupine || {}), sherpaonnx: Object.assign({ ativo: false, modeloDir: '', keywords: 'furana', numThreads: 2, threshold: 0.25 }, ss.sherpaonnx || {}), discord: Object.assign(configDiscord(), { status: discordBot ? discordBot.status() : { ativo: false, conectado: false, tag: '', erro: 'Discord indisponível' } }) });
      }
      return send(res, 405, { error: 'método não permitido' });
    }
    if (req.method === 'POST' && url === '/api/chat') {
      if (req.headers['content-type'] !== 'application/json') return send(res, 415, { error: 'use JSON' });
      const ac = new AbortController(); // o navegador cancelou (microfone durante "pensando"): aborta a tarefa no OpenCode
      res.on('close', () => { if (!res.writableFinished) { ac.abort(); abortar(); } });
      const reqBody = JSON.parse(await body(req));
      if (acoesDesktop.atualizarIsland) try { acoesDesktop.atualizarIsland({ pensando: true }); } catch {}
      const resp = await chat(reqBody, ac.signal);
      if (acoesDesktop.atualizarIsland) {
        try {
          const pInfo = personalidadeInfo(personalidadeAtual());
          const locAtual = global._pcLocationCache?.dados || null;
          acoesDesktop.atualizarIsland({
            pensando: false,
            furanaReply: {
              nome: pInfo?.nome || 'Furana',
              pergunta: String(reqBody.text || '').slice(0, 140),
              texto: String(resp?.reply || resp?.error || '').trim(),
              imagens: Array.isArray(resp?.midia?.imagens) ? resp.midia.imagens : [],
              links: Array.isArray(resp?.midia?.links) ? resp.midia.links : [],
              graficos: Array.isArray(resp?.midia?.graficos) ? resp.midia.graficos : [],
              modelo: resp?.uso?.modelo || '',
              localizacao: locAtual?.city || '',
            },
          });
        } catch {}
      }
      return send(res, 200, resp);
    }
    // ---- Núcleo: agentes, memória, projetos, autonomia, padrões e previsões ----
    if (url === '/api/core' || url.startsWith('/api/core/')) {
      const seg = url.slice('/api/core'.length).split('/').filter(Boolean).map(s => { try { return decodeURIComponent(s); } catch { return s; } });
      const q = new URL('http://x' + (req.url || '')).searchParams;
      const [r0, r1, r2, r3] = seg;
      const recurso = r0 || 'estado';
      const num = (v, d) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
      const json = async () => { const b = await corpoJSON(req).catch(() => null); return b; };
      const resposta = (r, okCode = 200) => send(res, r && r.erro ? 400 : okCode, r);

      if (req.method === 'GET' && recurso === 'estado') {
        return send(res, 200, {
          seguranca: segurancaCore.resumo(),
          modelos: modelosCore.resumo(),
          agentes: agentesCore.resumo(),
          memoria: memoriaCore.estatisticas(),
          projetos: projetosCore.estatisticas(),
          execucoes: orquestradorCore.estadoResumo(),
          proativo: proativoCore.estatisticas(),
          clone: cloneCore.estatisticas(),
          previsao: { ultima: previsaoCore.ultima(), config: previsaoCore.config() },
          eventos: barramentoCore.recentes(0, 40),
        });
      }
      if (req.method === 'GET' && recurso === 'eventos') {
        return send(res, 200, {
          eventos: barramentoCore.recentes(num(q.get('desde'), 0), Math.min(200, num(q.get('limite'), 80))),
          seq: barramentoCore.ultimoSeq(),
        });
      }

      if (recurso === 'seguranca') {
        if (req.method === 'GET') {
          return send(res, 200, {
            ...segurancaCore.resumo(),
            aprovacoes: segurancaCore.listarAprovacoes({ status: q.get('status') || '', limite: num(q.get('limite'), 50) }),
            auditoria: segurancaCore.historico(num(q.get('auditoria'), 60)),
            verificacao: segurancaCore.verificarAuditoria(),
          });
        }
        if (req.method === 'POST' && r1 === 'autonomia') {
          const b = await json(); if (!b) return send(res, 400, { error: 'JSON inválido.' });
          return send(res, 200, { autonomia: segurancaCore.definirAutonomia(b.nivel) });
        }
        if (req.method === 'POST' && r1 === 'autoautorizado') {
          const b = await json(); if (!b) return send(res, 400, { error: 'JSON inválido.' });
          return send(res, 200, { autoAutorizado: segurancaCore.definirAutoAutorizado(b.acoes) });
        }
      }

      if (recurso === 'aprovacoes') {
        if (req.method === 'GET') return send(res, 200, { aprovacoes: segurancaCore.listarAprovacoes({ status: q.get('status') || '', limite: num(q.get('limite'), 50) }) });
        if (req.method === 'POST' && r1) {
          const b = await json(); if (!b) return send(res, 400, { error: 'JSON inválido.' });
          return resposta(segurancaCore.decidirAprovacao(r1, !!b.aprovado, 'usuário', b.motivo || ''));
        }
      }

      if (recurso === 'modelos') {
        if (req.method === 'GET' && !r1) return send(res, 200, { ...modelosCore.resumo(), lista: modelosCore.listar({ tipo: q.get('tipo') || 'conversa', visao: q.get('visao') === '1' }) });
        if (req.method === 'POST' && r1 === 'preferir') {
          const b = await json(); if (!b) return send(res, 400, { error: 'JSON inválido.' });
          return resposta(modelosCore.preferir(b.tipo || 'conversa', b.modelo || null));
        }
        if (req.method === 'POST' && r1 === 'bloquear') {
          const b = await json(); if (!b) return send(res, 400, { error: 'JSON inválido.' });
          return send(res, 200, { bloqueios: modelosCore.bloquear(b.modelo, num(b.ms, 30 * 60e3)) });
        }
        if (req.method === 'POST' && r1 === 'desbloquear') {
          const b = await json(); if (!b) return send(res, 400, { error: 'JSON inválido.' });
          return send(res, 200, { bloqueios: modelosCore.desbloquear(b.modelo) });
        }
      }

      if (recurso === 'memoria') {
        if (req.method === 'GET' && r1 === 'buscar') {
          const resultados = await memoriaCore.buscar(q.get('q') || '', { categoria: q.get('categoria') || '', projetoId: q.get('projetoId') || null, limite: num(q.get('limite'), 8) });
          return send(res, 200, { resultados });
        }
        if (req.method === 'GET' && r1 === 'redundantes') return send(res, 200, { pares: memoriaCore.redundantes({ limite: num(q.get('limite'), 40) }) });
        if (req.method === 'GET' && !r1) {
          return send(res, 200, memoriaCore.listar({ categoria: q.get('categoria') || '', projetoId: q.get('projetoId') || null, limite: num(q.get('limite'), 50), offset: num(q.get('offset'), 0), incluirExpirados: q.get('expirados') === '1' }));
        }
        if (req.method === 'POST' && r1 === 'retencao') return send(res, 200, { ...memoriaCore.aplicarRetencao(), estatisticas: memoriaCore.estatisticas() });
        if (req.method === 'POST' && r1 === 'configurar') {
          const b = await json(); if (!b) return send(res, 400, { error: 'JSON inválido.' });
          return send(res, 200, { config: memoriaCore.configurar(b) });
        }
        if (req.method === 'POST' && !r1) {
          const b = await json(); if (!b) return send(res, 400, { error: 'JSON inválido.' });
          return resposta(memoriaCore.inserir(b));
        }
        if ((req.method === 'PATCH' || req.method === 'PUT') && r1) {
          const b = await json(); if (!b) return send(res, 400, { error: 'JSON inválido.' });
          return resposta(memoriaCore.atualizar(r1, b));
        }
        if (req.method === 'DELETE' && r1) return resposta(memoriaCore.remover(r1));
        if (req.method === 'POST' && r1 && r2 === 'promover') {
          const b = await json(); if (!b) return send(res, 400, { error: 'JSON inválido.' });
          return resposta(memoriaCore.promover(r1, b.categoria || 'longo'));
        }
      }

      if (recurso === 'projetos') {
        if (req.method === 'GET' && r1 === 'estatisticas') return send(res, 200, projetosCore.estatisticas());
        if (req.method === 'GET' && !r1) return send(res, 200, { projetos: projetosCore.listar({ status: q.get('status') || '', limite: num(q.get('limite'), 50) }) });
        if (req.method === 'POST' && !r1) {
          const b = await json(); if (!b) return send(res, 400, { error: 'JSON inválido.' });
          return resposta(projetosCore.criar(b));
        }
        if (r1) {
          if (req.method === 'GET' && !r2) {
            const d = projetosCore.detalhe(r1);
            return d ? send(res, 200, { projeto: d }) : send(res, 404, { error: 'Projeto não encontrado.' });
          }
          if ((req.method === 'PATCH' || req.method === 'PUT') && !r2) {
            const b = await json(); if (!b) return send(res, 400, { error: 'JSON inválido.' });
            return resposta(projetosCore.atualizar(r1, b));
          }
          if (req.method === 'DELETE' && !r2) {
            const b = await corpoJSON(req).catch(() => ({}));
            return resposta(projetosCore.remover(r1, { confirmar: !!b?.confirmar }));
          }
          if (req.method === 'POST' && r2 === 'sincronizar') return resposta(await projetosCore.sincronizar(r1));
          if (req.method === 'POST' && r2 === 'tarefas' && !r3) {
            const b = await json(); if (!b) return send(res, 400, { error: 'JSON inválido.' });
            return resposta(projetosCore.adicionarTarefa(r1, b));
          }
          if ((req.method === 'PATCH' || req.method === 'PUT') && r2 === 'tarefas' && r3) {
            const b = await json(); if (!b) return send(res, 400, { error: 'JSON inválido.' });
            return resposta(projetosCore.atualizarTarefa(r1, r3, b));
          }
          if (req.method === 'DELETE' && r2 === 'tarefas' && r3) return resposta(projetosCore.removerTarefa(r1, r3));
          if (req.method === 'POST' && r2 === 'memorias' && !r3) {
            const b = await json(); if (!b) return send(res, 400, { error: 'JSON inválido.' });
            return resposta(projetosCore.vincularMemoria(r1, b.memoriaId));
          }
          if (req.method === 'DELETE' && r2 === 'memorias' && r3) return resposta(projetosCore.desvincularMemoria(r1, r3));
        }
      }

      if (recurso === 'execucoes') {
        if (req.method === 'GET' && r1 === 'estatisticas') return send(res, 200, orquestradorCore.estatisticas());
        if (req.method === 'GET' && !r1) return send(res, 200, { execucoes: orquestradorCore.listar({ status: q.get('status') || '', limite: num(q.get('limite'), 30) }), estatisticas: orquestradorCore.estatisticas() });
        if (req.method === 'POST' && !r1) {
          const b = await json(); if (!b) return send(res, 400, { error: 'JSON inválido.' });
          const criada = orquestradorCore.criar({ objetivo: b.objetivo, projetoId: b.projetoId || null, modelo: b.modelo || null, maxTarefas: b.maxTarefas, sensivel: !!b.sensivel });
          if (criada.erro) return send(res, 400, criada);
          if (b.iniciar !== false) orquestradorCore.iniciar(criada.execucao.id);
          return send(res, 200, orquestradorCore.obter(criada.execucao.id));
        }
        if (req.method === 'GET' && r1) {
          const e = orquestradorCore.obter(r1);
          return e ? send(res, 200, e) : send(res, 404, { error: 'Execução não encontrada.' });
        }
        if (req.method === 'POST' && r1 && r2) {
          if (r2 === 'iniciar' || r2 === 'executar') return resposta(orquestradorCore.iniciar(r1));
          if (r2 === 'pausar') return resposta(orquestradorCore.pausar(r1));
          if (r2 === 'retomar') return resposta(orquestradorCore.retomar(r1));
          if (r2 === 'cancelar') return resposta(orquestradorCore.cancelar(r1));
        }
      }

      if (recurso === 'proativo') {
        if (req.method === 'GET' && r1 === 'relatorios') return send(res, 200, { relatorios: proativoCore.relatorios(num(q.get('limite'), 10)) });
        if (req.method === 'GET' && !r1) return send(res, 200, { ...proativoCore.estatisticas(), sugestoes: proativoCore.listar({ status: q.get('status') || 'pendente', limite: num(q.get('limite'), 50) }), relatorios: proativoCore.relatorios(5) });
        if (req.method === 'POST' && r1 === 'analisar') return send(res, 200, proativoCore.analisar());
        if (req.method === 'POST' && r1 === 'configurar') {
          const b = await json(); if (!b) return send(res, 400, { error: 'JSON inválido.' });
          return send(res, 200, { config: proativoCore.configurar(b) });
        }
        if (req.method === 'POST' && r1 === 'relatorio') {
          const b = await json(); if (!b) return send(res, 400, { error: 'JSON inválido.' });
          return send(res, 200, { relatorio: proativoCore.gerarRelatorio(b.tipo || 'manual') });
        }
        if (req.method === 'POST' && r1 === 'sugestoes' && r2 && r3 === 'decidir') {
          const b = await json(); if (!b) return send(res, 400, { error: 'JSON inválido.' });
          return resposta(proativoCore.decidir(r2, b.status, b.motivo || ''));
        }
        if (req.method === 'POST' && r1 && r2 === 'decidir') {
          const b = await json(); if (!b) return send(res, 400, { error: 'JSON inválido.' });
          return resposta(proativoCore.decidir(r1, b.status, b.motivo || ''));
        }
      }

      if (recurso === 'clone') {
        if (req.method === 'GET' && !r1) return send(res, 200, { ...cloneCore.estatisticas(), padroes: cloneCore.listar({ status: q.get('status') || '', limite: num(q.get('limite'), 100) }) });
        if (req.method === 'POST' && r1 === 'analisar') return send(res, 200, analisarPadroesCore());
        if (req.method === 'POST' && r1 === 'configurar') {
          const b = await json(); if (!b) return send(res, 400, { error: 'JSON inválido.' });
          return send(res, 200, { config: cloneCore.configurar(b) });
        }
        if (req.method === 'POST' && r1 && r2 === 'decidir') {
          const b = await json(); if (!b) return send(res, 400, { error: 'JSON inválido.' });
          return resposta(cloneCore.decidir(r1, b.status));
        }
        if (req.method === 'DELETE' && r1) return resposta(cloneCore.remover(r1));
      }

      if (recurso === 'previsao') {
        if (req.method === 'GET' && r1 === 'historico') return send(res, 200, { historico: previsaoCore.historico(num(q.get('limite'), 12)) });
        if (req.method === 'GET' && !r1) return send(res, 200, { ultima: previsaoCore.ultima(), historico: previsaoCore.historico(12), config: previsaoCore.config() });
        if (req.method === 'POST' && r1 === 'configurar') {
          const b = await json(); if (!b) return send(res, 400, { error: 'JSON inválido.' });
          return send(res, 200, { config: previsaoCore.configurar(b) });
        }
        if (req.method === 'POST' && !r1) {
          const b = await json(); if (!b) return send(res, 400, { error: 'JSON inválido.' });
          return send(res, 200, previsaoCore.gerar({ dias: b.dias }));
        }
      }

      return send(res, 404, { error: 'Recurso do núcleo não encontrado.' });
    }
    if (req.method === 'POST' && url === '/api/tts') {
      if (req.headers['content-type'] !== 'application/json') return send(res, 415, { error: 'use JSON' });
      const texto = String(JSON.parse(await body(req)).text ?? '').trim().slice(0, 1000);
      if (!texto) return send(res, 400, { error: 'texto vazio' });
      const ac = new AbortController(); res.on('close', () => { if (!res.writableFinished) ac.abort(); });
      // 1) Tenta ElevenLabs (se houver chave)
      if (XI_KEY) {
        let { r, erro } = await xiFalar(texto, ac.signal);
        // Verificação EXTRA: se falhou por "créditos", confirma na conta e tenta de novo com voz automática.
        if (erro && /crédit|credit|quota/i.test(erro)) {
          const v = await xiVerificarCreditos(xiAtual);
          if (v.ok) {
            console.log('ElevenLabs: créditos confirmados disponíveis; tentando novamente com voz automática.');
            xiVozes = xiVozes.map(() => null); // força reescolha de voz
            const retry = await xiFalar(texto, ac.signal);
            if (!retry.erro) { r = retry.r; erro = null; }
            else erro = retry.erro;
          }
        }
        if (!erro) {
          res.writeHead(200, { 'content-type': 'audio/mpeg', 'cache-control': 'no-store' });
          return res.end(Buffer.from(await r.arrayBuffer()));
        }
        console.log('ElevenLabs TTS falhou (' + erro + '); tentando VoiceStudio local…');
      }
      // 2) Fallback: VoiceStudio local (modo rápido)
      const vs = voiceStudioConfig();
      if (vs.ativo) {
        const fala = await voicestudio.falar(texto, lerSettings().voicestudio || {}, ac.signal);
        if (!fala.erro && fala.buffer) {
          res.writeHead(200, { 'content-type': fala.mime || 'audio/mpeg', 'cache-control': 'no-store' });
          return res.end(fala.buffer);
        }
        return send(res, 502, { error: fala.erro || 'VoiceStudio não gerou o áudio.' });
      }
      return send(res, 501, { error: 'Nenhuma voz disponível: configure a ELEVENLABS_API_KEY no .env ou ative o VoiceStudio em Configurações → Voz local.' });
    }
    if (req.method === 'POST' && url === '/api/stt') { // áudio WAV (16 kHz) → texto
      if (!XI_KEY) return send(res, 501, { error: 'Para ouvir você, o app precisa da chave do ElevenLabs (ELEVENLABS_API_KEY no .env). Enquanto isso, use o modo texto.' });
      const buf = await bodyBuf(req);
      if (buf.length < 2000) return send(res, 200, { text: '' });
      const fd = new FormData();
      fd.append('model_id', XI_STT); fd.append('language_code', 'por'); fd.append('tag_audio_events', 'false');
      fd.append('file', new Blob([buf], { type: 'audio/wav' }), 'fala.wav');
      const { r, erro } = await xiTentar('stt', key => xiFetch(XI_URL + '/v1/speech-to-text', { method: 'POST', headers: { 'xi-api-key': key }, body: fd, signal: AbortSignal.timeout(30000) }));
      if (erro) { console.log('[STT] erro:', erro); return send(res, 502, { error: erro }); }
      const textoStt = String((await r.json()).text || '').trim();
      console.log('[STT]', buf.length, 'bytes ->', JSON.stringify(textoStt));
      return send(res, 200, { text: textoStt });
    }
    // ---- VoiceStudio (TTS local, fallback do ElevenLabs) ----
    if (url === '/api/voicestudio/estado') {
      return send(res, 200, await voicestudio.estado(lerSettings().voicestudio || {}));
    }
    if (url === '/api/voicestudio/vozes') {
      return send(res, 200, await voicestudio.vozes(lerSettings().voicestudio || {}));
    }
    if (req.method === 'POST' && url === '/api/voicestudio/testar') {
      if (req.headers['content-type'] !== 'application/json') return send(res, 415, { error: 'use JSON' });
      const b = JSON.parse(await body(req));
      const salvo = Object.assign({}, lerSettings().voicestudio || {}, b || {});
      const estado = await voicestudio.estado(salvo);
      if (!estado.rodando) return send(res, 400, { ok: false, erro: estado.erro || 'VoiceStudio não está aberto' });
      const fala = await voicestudio.falar('Teste de voz local no modo rápido.', salvo);
      if (fala.erro) return send(res, 400, { ok: false, erro: fala.erro });
      const urlAmostra = voicestudio.salvarAmostra(fala.buffer, salvo.formato || 'mp3');
      return send(res, 200, { ok: true, amostra: urlAmostra, modo: fala.modo, passos: fala.passos, mime: fala.mime });
    }
    if (req.method === 'GET' && url.startsWith('/api/voicestudio/amostra')) {
      const arq = path.join(path.dirname(DATA_FILE), 'amostras', 'voz-voicestudio.mp3');
      if (!fs.existsSync(arq)) { res.writeHead(404); return res.end('sem amostra'); }
      res.writeHead(200, { 'content-type': 'audio/mpeg', 'cache-control': 'no-store' });
      return res.end(fs.readFileSync(arq));
    }
    // ---- Picovoice Porcupine (wake word customizado "Furana") ----
    if (url === '/api/porcupine/estado') {
      return send(res, 200, await porcupine.verificar(lerSettings().porcupine || {}));
    }
    if (req.method === 'POST' && url === '/api/porcupine/treinar') {
      if (req.headers['content-type'] !== 'application/json') return send(res, 415, { error: 'use JSON' });
      const b = JSON.parse(await body(req));
      const salvo = Object.assign({}, lerSettings().porcupine || {}, b || {});
      const r = await porcupine.treinar(salvo);
      if (r.ok) {
        // persiste o modelo treinado
        const s = lerSettings();
        s.porcupine = Object.assign({}, s.porcupine || {}, salvo, { modelo: r.modelo });
        gravarSettings(s);
      }
      return send(res, r.ok ? 200 : 400, r);
    }
    if (req.method === 'POST' && url === '/api/porcupine/detectar') {
      const b = req.headers['content-type'] === 'application/json' ? JSON.parse(await body(req)) : {};
      const duracao = Number(b.duracao) > 0 ? Math.min(15, Number(b.duracao)) : 5;
      const r = await porcupine.detectar(lerSettings().porcupine || {}, duracao);
      return send(res, r.ok ? 200 : 400, r);
    }
    // ---- sherpa-onnx (reconhecimento offline + wake word) ----
    if (url === '/api/sherpaonnx/estado') {
      return send(res, 200, await sherpaonnx.verificar(lerSettings().sherpaonnx || {}));
    }
    if (req.method === 'POST' && url === '/api/sherpaonnx/detectar') {
      const b = req.headers['content-type'] === 'application/json' ? JSON.parse(await body(req)) : {};
      const duracao = Number(b.duracao) > 0 ? Math.min(15, Number(b.duracao)) : 5;
      const r = await sherpaonnx.detectar(lerSettings().sherpaonnx || {}, duracao);
      return send(res, r.ok ? 200 : 400, r);
    }
    // ---- LocalSend (compartilhamento de arquivos/texto na rede local) ----
    if (url === '/api/localsend/estado') {
      return send(res, 200, await localsend.estado());
    }
    if (req.method === 'POST' && url === '/api/localsend/enviar') {
      if (req.headers['content-type'] !== 'application/json') return send(res, 415, { error: 'use JSON' });
      const b = JSON.parse(await body(req));
      const r = await localsend.enviar({ arquivos: b.arquivos, texto: b.texto, para: b.para, timeout: b.timeout });
      return send(res, r.ok ? 200 : 400, r);
    }
    // ---- Mickey (KVM: compartilhamento de teclado/mouse entre PCs) ----
    if (url === '/api/mickey/estado') {
      return send(res, 200, await mickey.estado());
    }
    if (url === '/api/mickey/peers') {
      return send(res, 200, await mickey.peers());
    }
    if (req.method === 'POST' && url === '/api/mickey/ir') {
      if (req.headers['content-type'] !== 'application/json') return send(res, 415, { error: 'use JSON' });
      const b = JSON.parse(await body(req));
      return send(res, 200, await mickey.irPara(String(b.nome || b.pc || '')));
    }
    if (req.method === 'POST' && url === '/api/mickey/voltar') {
      return send(res, 200, await mickey.voltar());
    }
    if (req.method === 'POST' && url === '/api/mickey/discover') {
      return send(res, 200, await mickey.discover());
    }
    if (req.method === 'POST' && url === '/api/mickey/clipboard') {
      return send(res, 200, await mickey.clipboard());
    }
    if (req.method === 'POST' && url === '/api/mickey/history') {
      return send(res, 200, await mickey.history());
    }
    if (req.method === 'POST' && url === '/api/new') { sid = null; historicoConversa = []; ultimoPedidoImagem = ''; ultimaApiImagem = null; return send(res, 200, { ok: true }); }
    if (req.method === 'POST' && url === '/api/midia') { // anexo: o corpo é o arquivo cru; ?nome= serve só para exibir depois
      const nome = nomeSeguro(new URL(req.url, 'http://x').searchParams.get('nome'));
      const mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      const tipo = /^video\//.test(mime) ? 'video' : /^image\//.test(mime) ? 'imagem' : '';
      if (!tipo) return send(res, 415, { error: 'só imagens e vídeos' });
      const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      const ext = MIDIA_EXT[mime] || (path.extname(nome).toLowerCase().replace(/[^a-z0-9.]/g, '') || (tipo === 'video' ? '.mp4' : '.png'));
      fs.mkdirSync(MIDIA, { recursive: true });
      const arq = id + ext, bytes = await receberMidia(req, path.join(MIDIA, arq));
      return send(res, 200, { ok: true, midia: { id, tipo, nome, mime, url: '/api/midia/' + arq, bytes } });
    }
    if (req.method === 'DELETE' && url.startsWith('/api/midia/')) {
      const f = caminhoMidia(decodeURIComponent(url.slice('/api/midia/'.length)));
      if (f) { try { fs.unlinkSync(f); } catch {} }
      return send(res, 200, { ok: true });
    }
    if (req.method === 'GET' && url.startsWith('/api/midia/')) { // com Range, para o vídeo poder avançar/voltar
      const f = caminhoMidia(decodeURIComponent(url.slice('/api/midia/'.length)));
      if (!f || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('não encontrado'); }
      const total = fs.statSync(f).size, tipo = MIME[path.extname(f).toLowerCase()] || 'application/octet-stream';
      const cab = { 'content-type': tipo, 'accept-ranges': 'bytes', 'cache-control': 'private, max-age=86400' };
      const rg = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
      if (rg) {
        let ini = rg[1] ? +rg[1] : 0, fim = rg[2] ? +rg[2] : total - 1;
        if (!Number.isFinite(ini) || !Number.isFinite(fim) || ini > fim || ini >= total) { res.writeHead(416, { 'content-range': `bytes */${total}` }); return res.end(); }
        fim = Math.min(fim, total - 1);
        res.writeHead(206, { ...cab, 'content-length': fim - ini + 1, 'content-range': `bytes ${ini}-${fim}/${total}` });
        return fs.createReadStream(f, { start: ini, end: fim }).pipe(res);
      }
      res.writeHead(200, { ...cab, 'content-length': total });
      return fs.createReadStream(f).pipe(res);
    }
    // ---- Quadro de Investigação: persistência nativa (integrado à Furana) ----
    if (url === '/api/investigacao') {
      const INV_FILE = path.join(path.dirname(DATA_FILE), 'investigacao.json');
      if (req.method === 'GET') {
        try { return send(res, 200, JSON.parse(fs.readFileSync(INV_FILE, 'utf8'))); }
        catch { return send(res, 200, { cards: [], links: [] }); }
      }
      if (req.method === 'PUT') {
        if (req.headers['content-type'] !== 'application/json') return send(res, 415, { error: 'use JSON' });
        const d = JSON.parse(await body(req));
        if (!d || !Array.isArray(d.cards) || !Array.isArray(d.links)) return send(res, 400, { error: 'dados inválidos' });
        fs.mkdirSync(path.dirname(INV_FILE), { recursive: true });
        const tmp = INV_FILE + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(d)); fs.renameSync(tmp, INV_FILE);
        try { obs.espelhar({ v: 1, eventos: [], tarefas: [], investigacao: d }); } catch {}
        return send(res, 200, { ok: true });
      }
      return send(res, 405, { error: 'método não permitido' });
    }
    // ---- Pentest / ferramentas de segurança (integração) ----
    if (url === '/api/pentest' || url.startsWith('/api/pentest/')) {
      const seg = url.slice('/api/pentest'.length).split('/').filter(Boolean).map(x => { try { return decodeURIComponent(x); } catch { return x; } });
      const TOOLS = [
        { id: 'metasploit', nome: 'Metasploit Framework', bin: 'msfconsole', altBins: ['msfvenom'], categoria: 'Exploração', desc: 'Framework de exploração e pós-exploração.', install: 'sudo apt install -y metasploit-framework', url: 'https://www.metasploit.com/' },
        { id: 'wireshark', nome: 'Wireshark / tshark', bin: 'tshark', altBins: ['wireshark'], categoria: 'Análise de rede', desc: 'Captura e análise de pacotes.', install: 'sudo apt install -y wireshark tshark && sudo usermod -aG wireshark $USER', url: 'https://www.wireshark.org/' },
        { id: 'aircrack', nome: 'Aircrack-ng', bin: 'aircrack-ng', altBins: ['airodump-ng','aireplay-ng'], categoria: 'Wi-Fi', desc: 'Auditoria de redes Wi-Fi (WEP/WPA).', install: 'sudo apt install -y aircrack-ng', url: 'https://www.aircrack-ng.org/' },
        { id: 'hydra', nome: 'Hydra', bin: 'hydra', altBins: [], categoria: 'Brute force', desc: 'Login brute-force paralelo em vários protocolos.', install: 'sudo apt install -y hydra', url: 'https://github.com/vanhauser-thc/thc-hydra' },
        { id: 'burp', nome: 'Burp Suite', bin: 'burpsuite', altBins: ['burp'], categoria: 'Web', desc: 'Proxy e scanner de aplicações web.', install: 'sudo apt install -y burpsuite  (ou baixe em https://portswigger.net/burp/communitydownload)', url: 'https://portswigger.net/burp' },
        { id: 'john', nome: 'John the Ripper', bin: 'john', altBins: ['unshadow'], categoria: 'Cracking', desc: 'Cracking de hashes de senha.', install: 'sudo apt install -y john', url: 'https://www.openwall.com/john/' },
        { id: 'sherlock', nome: 'Sherlock', bin: 'sherlock', altBins: [], categoria: 'OSINT', desc: 'Busca de nomes de usuário em redes sociais.', install: 'pip3 install --user sherlock-project', url: 'https://github.com/sherlock-project/sherlock' },
        { id: 'redtiger', nome: 'Red Tiger', bin: 'redtiger', altBins: ['red-tiger', 'RedTiger'], categoria: 'OSINT/Recon', desc: 'Multi-tool de pentest/OSINT (RedTiger-Tools). ⚠️ Atenção: versões públicas contêm módulos de infostealer (roubo de tokens/cookies) — use apenas em ambiente isolado e com autorização.', install: 'git clone https://github.com/loxy0devlp/RedTiger-Tools.git ~/.local/share/pentest/redtiger && cd ~/.local/share/pentest/redtiger && python3 Setup.py  (requer sudo para apt)', url: 'https://github.com/loxy0devlp/RedTiger-Tools' },
        { id: 'ipinfo', nome: 'IPinfo CLI', bin: 'ipinfo', altBins: ['ipinfo.exe'], categoria: 'OSINT / Rede', desc: 'Geolocalização, ASN, ISP e metadados de IP (ipinfo/cli).', install: 'Já embutido em tools/bin/', url: 'https://github.com/ipinfo/cli' },
        { id: 'voidaccess', nome: 'VoidAccess', bin: 'voidaccess', altBins: ['voidaccess.exe'], categoria: 'OSINT / Dark Web', desc: 'Plataforma OSINT de threat intelligence e dark web (KatrielMoses/voidaccess).', install: process.platform === 'win32' ? 'pip install voidaccess' : 'pip3 install --user voidaccess', url: 'https://github.com/KatrielMoses/voidaccess' },
        { id: 'aimap', nome: 'BishopFox AIMap', bin: 'aimap', altBins: ['aimap.exe'], categoria: 'Segurança / IA', desc: 'Descoberta de serviços de IA expostos (BishopFox/aimap).', install: 'Clonar e rodar docker compose up -d (ou na aba Integrações)', url: 'https://github.com/BishopFox/aimap' },
        { id: 'strix', nome: 'Strix', bin: 'strix', altBins: ['strix.exe'], categoria: 'Pentest IA', desc: 'Agentes autônomos de pentest com IA (usestrix/strix).', install: process.platform === 'win32' ? 'pip install strix-agent' : 'curl -sSL https://strix.ai/install | bash', url: 'https://github.com/usestrix/strix' },
      ];
      const acharBin = (b) => integracoesRepos.acharBinRepo([b]);
      const which = (b) => Boolean(acharBin(b));
      const ver = (b) => { try { const binReal = acharBin(b) || b; const out = require('child_process').execFileSync(binReal, ['--version'], { timeout: 3000, encoding: 'utf8', windowsHide: true }); return String(out || '').trim().split('\n')[0].slice(0, 120); } catch { return ''; } };

      if (req.method === 'GET' && (seg[0] === 'status' || !seg[0])) {
        const status = TOOLS.map(t => {
          const instalado = which(t.bin) || t.altBins.some(which);
          const binEncontrado = [t.bin, ...t.altBins].find(which) || '';
          return { id: t.id, nome: t.nome, categoria: t.categoria, desc: t.desc, bin: t.bin, instalado, binEncontrado, versao: instalado ? ver(binEncontrado) : '', install: t.install, url: t.url };
        });
        return send(res, 200, { ferramentas: status, total: status.length, instaladas: status.filter(x => x.instalado).length });
      }

      if (req.method === 'POST' && seg[0] === 'run') {
        const b = JSON.parse(await body(req));
        const tool = TOOLS.find(t => t.id === b.tool || t.bin === b.tool);
        if (!tool) return send(res, 400, { error: 'ferramenta desconhecida' });
        const binNome = [tool.bin, ...tool.altBins].find(which);
        const bin = binNome ? (acharBin(binNome) || binNome) : '';
        if (!bin) return send(res, 400, { error: tool.nome + ' não está instalado. Instale com: ' + tool.install });
        const args = Array.isArray(b.args) ? b.args.map(String) : String(b.args || '').split(/\s+/).filter(Boolean);
        // bloqueia argumentos perigosos (injeção de shell)
        if (args.some(a => /[;&|`$(){}]/.test(a))) return send(res, 400, { error: 'argumentos inválidos (caracteres perigosos)' });
        const { execFile } = require('child_process');
        const t0 = Date.now();
        const out = await new Promise(ok => {
          const p = execFile(bin, args, { timeout: Math.min(120000, Number(b.timeout) || 60000), maxBuffer: 2 * 1024 * 1024 }, (err, stdout, stderr) => {
            ok({ ok: !err, codigo: err ? (err.code || 1) : 0, stdout: String(stdout || ''), stderr: String(stderr || ''), ms: Date.now() - t0, erro: err ? String(err.message || err) : '' });
          });
        });
        // auditoria
        try { segurancaCore.auditar({ ator: 'pentest', acao: 'pentest:run', recurso: bin, resultado: out.ok ? 'ok' : 'erro', detalhes: { args, ms: out.ms } }); } catch {}
        return send(res, 200, { ferramenta: tool.nome, bin, args, ...out });
      }

      if (req.method === 'POST' && seg[0] === 'install-cmd') {
        const b = JSON.parse(await body(req));
        const tool = TOOLS.find(t => t.id === b.tool);
        if (!tool) return send(res, 400, { error: 'ferramenta desconhecida' });
        return send(res, 200, { comando: tool.install, url: tool.url });
      }

      return send(res, 404, { error: 'recurso pentest não encontrado' });
    }
    // ---- Repositórios integrados (Netryx-Astra, aimap, voidaccess, ipinfo, open-notebook, ai-job-search, strix, ComfyUI) ----
    if (url === '/api/repos/status') {
      const urls = (lerSettings().reposUrls) || {};
      return send(res, 200, await integracoesRepos.statusTodos(urls));
    }
    if (req.method === 'GET' && url.startsWith('/api/repos/ipinfo')) {
      const q = new URL('http://x' + (req.url || '')).searchParams.get('q') || '';
      try { return send(res, 200, await integracoesRepos.consultarIpinfo(q)); }
      catch (e) { return send(res, 500, { ok: false, erro: e.message }); }
    }
    if (req.method === 'POST' && url === '/api/repos/clonar') {
      const b = JSON.parse(await body(req));
      try { return send(res, 200, await integracoesRepos.clonar(b.id)); }
      catch (e) { return send(res, 400, { ok: false, erro: e.message }); }
    }
    if (req.method === 'POST' && url === '/api/repos/instalar') {
      const b = JSON.parse(await body(req));
      try { return send(res, 200, await integracoesRepos.instalar(b.id)); }
      catch (e) { return send(res, 400, { ok: false, erro: e.message }); }
    }
    if (req.method === 'POST' && url === '/api/repos/executar') {
      const b = JSON.parse(await body(req));
      try { return send(res, 200, await integracoesRepos.executar(b.id, b.args, { usarTor: Boolean(b.usarTor), timeout: b.timeout })); }
      catch (e) { return send(res, 400, { ok: false, erro: e.message }); }
    }
    if (req.method === 'POST' && url === '/api/repos/servico') {
      const b = JSON.parse(await body(req));
      try {
        if (b.acao === 'stop') return send(res, 200, await integracoesRepos.pararServico(b.id));
        if (b.acao === 'comfyui-prompt') return send(res, 200, await integracoesRepos.comfyuiPrompt(b.prompt, b.url));
        return send(res, 200, await integracoesRepos.iniciarServico(b.id, b.url));
      } catch (e) { return send(res, 400, { ok: false, erro: e.message }); }
    }
    if (req.method === 'PUT' && url === '/api/repos/urls') {
      const b = JSON.parse(await body(req));
      const s = lerSettings();
      s.reposUrls = Object.assign({}, s.reposUrls || {}, b || {});
      gravarSettings(s);
      return send(res, 200, { ok: true, reposUrls: s.reposUrls });
    }

    if (url === '/api/dados') {
      if (req.method === 'PUT') {
        if (req.headers['content-type'] !== 'application/json') return send(res, 415, { error: 'use JSON' });
        const d = JSON.parse(await body(req));
        if (!d || d.v !== 1 || !Array.isArray(d.eventos) || !Array.isArray(d.tarefas)) return send(res, 400, { error: 'dados inválidos' });
        fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
        const tmp = DATA_FILE + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(d)); fs.renameSync(tmp, DATA_FILE);
        try { obs.espelhar(d); } catch {} // grava no cofre do Obsidian (erros aparecem no /api/status)
        return send(res, 200, { ok: true });
      }
      return send(res, 200, lerDados() || {});
    }
    if (url === '/api/diagnostico') { // relatório completo (sem segredos): usado pelo menu "Diagnóstico" do app
      const { testarElevenLabs, formatar } = require('./xi-teste');
      const ms = await ping(), bin = (() => { try { return acharOpenCode(); } catch (e) { return 'erro: ' + e.message; } })();
      const xi = await testarElevenLabs(XI_KEYS, XI_URL);
      const linhas = [`Furana — diagnóstico (${new Date().toLocaleString('pt-BR')})`, `Sistema: ${process.platform} | Node ${process.version}${process.versions.electron ? ' | Electron ' + process.versions.electron : ''}`,
        `Ponte local: rodando na porta ${PORT}`, `Pasta de trabalho: ${WORKDIR}`, `Dados: ${DATA_FILE}`, '',
        '--- OpenCode ---', `Endereço: ${OC} | responde: ${ms >= 0 ? 'SIM (' + ms + ' ms)' : 'NÃO'}${ocAuth ? ' (pede senha)' : ''}`, `Programa encontrado: ${bin || 'NÃO ENCONTRADO'}${process.env.OPENCODE_BIN ? ' (OPENCODE_BIN)' : ''}`,
        `Agente "furana" carregado: ${ms >= 0 ? await hasAgent() : 'n/d'}`, `Último erro: ${ocFalha || '(nenhum)'}`, `Saída do OpenCode: ${fim() || '(vazia)'}`, '',
        `--- ElevenLabs (${XI_KEYS.length} chave${XI_KEYS.length === 1 ? '' : 's'}) ---`, formatar(xi)];
      return send(res, 200, { texto: linhas.join('\n') });
    }
    // ---- Email API ----
    if (req.method === 'GET' && url === '/api/email/contas') {
      return send(res, 200, { contas: email.listarContas() });
    }
    if (req.method === 'POST' && url === '/api/email/contas') {
      const b = JSON.parse(await body(req));
      try { const r = await email.adicionarConta(b); return send(res, 200, r); }
      catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (req.method === 'POST' && url === '/api/email/testar') {
      const b = JSON.parse(await body(req));
      try { const r = await email.testarConexao(b); return send(res, 200, r); }
      catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (req.method === 'DELETE' && url.startsWith('/api/email/contas/')) {
      const id = decodeURIComponent(url.slice('/api/email/contas/'.length));
      return send(res, 200, email.removerConta(id));
    }
    if (req.method === 'GET' && url.startsWith('/api/email/inbox/')) {
      const id = decodeURIComponent(url.slice('/api/email/inbox/'.length));
      const limite = new URL('http://x' + (req.url || '')).searchParams.get('limite') || 20;
      try { const emails = await email.listarEmails(id, 'INBOX', +limite); return send(res, 200, { emails }); }
      catch (e) { return send(res, 500, { error: e.message }); }
    }
    if (req.method === 'POST' && url.startsWith('/api/email/lido/')) {
      const id = decodeURIComponent(url.slice('/api/email/lido/'.length));
      const b = JSON.parse(await body(req));
      try { return send(res, 200, await email.marcarLido(id, b.uid)); }
      catch (e) { return send(res, 500, { error: e.message }); }
    }
    if (req.method === 'POST' && url.startsWith('/api/email/enviar/')) {
      const id = decodeURIComponent(url.slice('/api/email/enviar/'.length));
      const b = JSON.parse(await body(req));
      try { return send(res, 200, await email.enviarEmail(id, b)); }
      catch (e) { return send(res, 500, { error: e.message }); }
    }
    // ---- Kimi K3 (inferência local) ----
    if (req.method === 'GET' && url === '/api/kimi-k3/status') {
      return send(res, 200, { disponivel: kimiK3.disponivel(), bin: kimiK3.BIN, modelDir: kimiK3.MODEL_DIR, trunkDir: kimiK3.TRUNK_DIR });
    }
    if (req.method === 'POST' && url === '/api/kimi-k3/gerar') {
      const b = JSON.parse(await body(req));
      try {
        const r = await kimiK3.gerar(String(b.prompt || ''), { gen: b.gen, preset: b.preset, incremental: b.incremental, threads: b.threads, layers: b.layers });
        return send(res, 200, { ok: true, resultado: r });
      } catch (e) { return send(res, 500, { error: e.message }); }
    }
    // ---- Spotify API ----
    if (req.method === 'GET' && url === '/api/spotify/config') {
      return send(res, 200, spotify.obterConfig());
    }
    if (req.method === 'POST' && url === '/api/spotify/config') {
      const b = JSON.parse(await body(req));
      try { return send(res, 200, spotify.salvarCredenciais(b)); }
      catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (req.method === 'POST' && url === '/api/spotify/desconectar') {
      return send(res, 200, spotify.desconectar());
    }
    if (req.method === 'GET' && url.startsWith('/api/spotify/buscar')) {
      const u = new URL('http://x' + (req.url || ''));
      const q = u.searchParams.get('q') || '';
      const lim = u.searchParams.get('limite') || 5;
      try {
        const sc = spotify.obterConfig();
        if (sc.conectado) return send(res, 200, await spotify.buscar(q, 'track,playlist,artist', lim));
        return send(res, 200, await musica.buscar(q, lim));
      } catch (e) { return send(res, 500, { error: e.message }); }
    }
    if (req.method === 'GET' && url === '/api/spotify/estado') {
      try {
        const sc = spotify.obterConfig();
        if (sc.conectado && sc.temControle) return send(res, 200, await spotify.estadoAtual());
        return send(res, 200, await musica.estadoAtual());
      } catch (e) { return send(res, 500, { error: e.message }); }
    }
    if (req.method === 'GET' && url === '/api/spotify/dispositivos') {
      try { return send(res, 200, await spotify.listarDispositivos()); }
      catch (e) { return send(res, 500, { error: e.message }); }
    }
    if (req.method === 'POST' && url === '/api/spotify/play') {
      const b = JSON.parse(await body(req).catch(() => '{}') || '{}');
      try {
        const sc = spotify.obterConfig();
        if (sc.conectado && sc.temControle) {
          try { return send(res, 200, await spotify.tocar(b)); } catch {}
        }
        return send(res, 200, await musica.tocar(b));
      } catch (e) { return send(res, 500, { error: e.message }); }
    }
    if (req.method === 'POST' && url === '/api/spotify/pause') {
      try {
        const sc = spotify.obterConfig();
        if (sc.conectado && sc.temControle) {
          try { return send(res, 200, await spotify.pausar()); } catch {}
        }
        return send(res, 200, await musica.pausar());
      } catch (e) { return send(res, 500, { error: e.message }); }
    }
    if (req.method === 'POST' && url === '/api/spotify/next') {
      try {
        const sc = spotify.obterConfig();
        if (sc.conectado && sc.temControle) {
          try { return send(res, 200, await spotify.proxima()); } catch {}
        }
        return send(res, 200, await musica.proxima());
      } catch (e) { return send(res, 500, { error: e.message }); }
    }
    if (req.method === 'POST' && url === '/api/spotify/prev') {
      try {
        const sc = spotify.obterConfig();
        if (sc.conectado && sc.temControle) {
          try { return send(res, 200, await spotify.anterior()); } catch {}
        }
        return send(res, 200, await musica.anterior());
      } catch (e) { return send(res, 500, { error: e.message }); }
    }
    if (req.method === 'POST' && url === '/api/spotify/volume') {
      const b = JSON.parse(await body(req));
      try {
        const sc = spotify.obterConfig();
        if (sc.conectado && sc.temControle) {
          try { return send(res, 200, await spotify.volume(b.volume)); } catch {}
        }
        return send(res, 200, await musica.volume(b.volume));
      } catch (e) { return send(res, 500, { error: e.message }); }
    }
    if (url === '/api/obsidian/notas') { const e = obs.estado(); return send(res, 200, { conectado: e.conectado, notas: obs.lerNotasDoCofre() }); }
    // ---- Barra Superior (Island Bar) ----
    if (url === '/api/island/system' && req.method === 'GET') {
      const total = os.totalmem();
      const livre = os.freemem();
      const usada = Math.max(0, total - livre);
      const ramTotalGb = Number((total / (1024 ** 3)).toFixed(1));
      const ramUsadaGb = Number((usada / (1024 ** 3)).toFixed(1));
      const ramPct = total ? Math.round((usada / total) * 100) : 0;
      const ocMs = await ping().catch(() => -1);
      const torSt = tor ? await tor.obterStatus().catch(() => ({ conectado: false })) : { conectado: false };
      return send(res, 200, {
        ok: true,
        ramTotalGb,
        ramUsadaGb,
        ramPct,
        opencode: ocMs >= 0,
        tor: Boolean(torSt.conectado),
        obsidian: Boolean(obs.estado().conectado),
        micMudo: Boolean(micMudo),
      });
    }
    if (url === '/api/island/mic') {
      if (req.method === 'GET') return send(res, 200, { ok: true, mudo: Boolean(micMudo) });
      if (req.method === 'POST') {
        let b = {}; try { b = JSON.parse(await body(req)); } catch {}
        micMudo = b.mudo !== undefined ? Boolean(b.mudo) : !micMudo;
        sdEnviarUI('toggle-mic', { mudo: micMudo });
        if (acoesDesktop.atualizarIsland) try { acoesDesktop.atualizarIsland({ micMudo }); } catch {}
        return send(res, 200, { ok: true, mudo: micMudo });
      }
      return send(res, 405, { error: 'método não permitido' });
    }
    if (url === '/api/localizacao' && req.method === 'GET') {
      const q = new URL('http://x' + (req.url || '')).searchParams;
      return send(res, 200, await obterLocalizacaoPC(q.get('refresh') === '1'));
    }
    if (url === '/api/island/weather' && req.method === 'GET') {
      const q = new URL('http://x' + (req.url || '')).searchParams;
      const force = q.get('refresh') === '1';
      if (!force && global._islandWeatherCache && Date.now() - global._islandWeatherCache.em < 15 * 60e3) {
        return send(res, 200, global._islandWeatherCache.dados);
      }
      try {
        const loc = await obterLocalizacaoPC(force);
        const dados = await obterClimaParaLocal(loc);
        global._islandWeatherCache = { em: Date.now(), dados };
        return send(res, 200, dados);
      } catch (e) {
        return send(res, 200, { ok: false, temp: '--', cond: 'Sem conexão', city: 'Clima offline', min: '--', max: '--', hours: [], error: e.message });
      }
    }
    if (url === '/api/island/news' && req.method === 'GET') {
      if (global._islandNewsCache && Date.now() - global._islandNewsCache.em < 10 * 60e3) {
        return send(res, 200, global._islandNewsCache.dados);
      }
      try {
        const r = await fetch('https://g1.globo.com/rss/g1/', { signal: AbortSignal.timeout(6000), headers: { 'user-agent': 'Furana/1.0' } });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const xml = await r.text();
        const dec = s => String(s || '')
          .replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/, '$1')
          .replace(/<[^>]+>/g, ' ')
          .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
          .replace(/\s+/g, ' ').trim();
        const items = [];
        const reItem = /<item>([\s\S]*?)<\/item>/gi;
        let m;
        while ((m = reItem.exec(xml)) && items.length < 8) {
          const blk = m[1];
          const t = dec((blk.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '');
          const s = dec((blk.match(/<description>([\s\S]*?)<\/description>/i) || [])[1] || '');
          const link = dec((blk.match(/<link>([\s\S]*?)<\/link>/i) || [])[1] || '');
          const img = ((blk.match(/<media:content[^>]+url=["']([^"']+)["']/i) || blk.match(/<img[^>]+src=["']([^"']+)["']/i) || [])[1] || '').trim();
          if (t) items.push({ src: 'G1', t: t.slice(0, 120), s: (s || 'Clique em Abrir para ler a matéria').slice(0, 140), url: link, img });
        }
        const dados = { ok: true, items: items.length ? items : [{ src: 'Notícias', t: 'Sem manchetes no momento', s: 'Tente novamente em alguns instantes', url: '' }] };
        global._islandNewsCache = { em: Date.now(), dados };
        return send(res, 200, dados);
      } catch (e) {
        return send(res, 200, { ok: false, items: [{ src: 'Notícias', t: 'Feed indisponível no momento', s: e.message || 'Sem conexão', url: '' }] });
      }
    }
    if (url === '/api/island/open-app' && req.method === 'POST') {
      if (acoesDesktop.abrirJanela) acoesDesktop.abrirJanela();
      return send(res, 200, { ok: true });
    }
    if (url === '/api/island/quit' && req.method === 'POST') {
      if (acoesDesktop.sairApp) acoesDesktop.sairApp();
      return send(res, 200, { ok: true });
    }
    if (url === '/api/island/open-url' && req.method === 'POST') {
      try {
        const b = JSON.parse(await body(req));
        const alvo = String(b?.url || '').trim();
        if (!/^https?:\/\//i.test(alvo)) return send(res, 400, { error: 'URL inválida' });
        if (acoesDesktop.abrirExterno) acoesDesktop.abrirExterno(alvo);
        return send(res, 200, { ok: true });
      } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (url === '/api/globe/open' && req.method === 'POST') { if (acoesDesktop.abrirGlobo) acoesDesktop.abrirGlobo(); return send(res, 200, { ok: true, url: `http://127.0.0.1:${GLOBE_PORT}` }); }
    if (url === '/api/discord/status') { return send(res, 200, discordBot ? discordBot.status() : { ativo: false, conectado: false, tag: '', erro: 'Discord indisponível' }); }
    if (req.method === 'POST' && url === '/api/discord/reiniciar') {
      if (!discordBot) return send(res, 503, { error: 'Discord indisponível' });
      try { return send(res, 200, await discordBot.iniciar(configDiscord(), chat)); }
      catch (e) { return send(res, 500, { error: e?.message || String(e) }); }
    }
    if (req.method === 'POST' && url === '/api/discord/parar') {
      if (!discordBot) return send(res, 503, { error: 'Discord indisponível' });
      try { await discordBot.parar(); return send(res, 200, discordBot.status()); }
      catch (e) { return send(res, 500, { error: e?.message || String(e) }); }
    }
    if (url === '/api/tor/status') { return send(res, 200, tor ? await tor.obterStatus() : { conectado: false, erro: 'Tor indisponível' }); }
    if (req.method === 'POST' && url === '/api/tor/start') { return send(res, 200, tor ? await tor.garantirTor() : { conectado: false, erro: 'Tor indisponível' }); }
    if (req.method === 'POST' && url === '/api/tor/stop') { return send(res, 200, tor ? tor.pararTor() : { ok: false, erro: 'Tor indisponível' }); }
    // ---- Controle do PC ----
    if (url.startsWith('/api/pc/screenshot') && req.method === 'POST') {
      const inline = new URL('http://x' + (req.url || '')).searchParams.get('inline') === '1';
      return send(res, 200, await pc.screenshot({ inline }));
    }
    if (url === '/api/pc/batch' && req.method === 'POST') {
      const b = JSON.parse(await body(req));
      return send(res, 200, await pc.executarLote(b.passos || b.steps || [], { screenshot: b.screenshot !== false, esperarMs: b.esperarMs }));
    }
    if (url === '/api/pc/mouse/move' && req.method === 'POST') { const b = JSON.parse(await body(req)); return send(res, 200, await pc.moverMouse(b.x, b.y, b)); }
    if (url === '/api/pc/mouse/click' && req.method === 'POST') { const b = JSON.parse(await body(req)); return send(res, 200, await pc.clicar(b.x, b.y, b.botao, b.cliques, b)); }
    if (url === '/api/pc/mouse/drag' && req.method === 'POST') { const b = JSON.parse(await body(req)); return send(res, 200, await pc.arrastar(b.x1, b.y1, b.x2, b.y2, b)); }
    if (url === '/api/pc/keyboard/type' && req.method === 'POST') { const b = JSON.parse(await body(req)); return send(res, 200, await pc.digitar(b.texto, b)); }
    if (url === '/api/pc/keyboard/paste' && req.method === 'POST') { const b = JSON.parse(await body(req)); return send(res, 200, await pc.colar(b.texto, b)); }
    if (url === '/api/pc/keyboard/press' && req.method === 'POST') { const b = JSON.parse(await body(req)); return send(res, 200, await pc.pressionar(b.tecla, b)); }
    if (url === '/api/pc/window/list' && req.method === 'GET') { return send(res, 200, await pc.listarJanelas()); }
    if (url === '/api/pc/window/focus' && req.method === 'POST') { const b = JSON.parse(await body(req)); return send(res, 200, await pc.focarJanela(b.titulo, b)); }
    if (url === '/api/pc/screen/size' && req.method === 'GET') { return send(res, 200, await pc.tamanhoTela()); }
    if (url === '/api/pc/app/open' && req.method === 'POST') { const b = JSON.parse(await body(req)); return send(res, 200, await pc.abrirApp(b.alvo, b.args, b)); }
    if (url === '/api/status') {
      const c = cfg(), mcp = Object.values(c.mcp || {}), ms = await ping();
      if (ms < 0 && !iniciando && Date.now() - ultimaTentativa > 20e3) garantir(); // fora do ar: tenta subir de novo sozinho (sem travar o status)
      const bp = c.permission?.bash, base = typeof bp === 'string' ? bp : bp?.['*'];
      const pStatus = personalidadeInfo(personalidadeAtual());
      const ssStatus = lerSettings();
      return send(res, 200, { opencode: ms >= 0, ms, iniciando: !!iniciando, erro: ms >= 0 ? '' : ocFalha, tratamento: TRATAMENTO, personalidade: pStatus.id, nomeAssistente: pStatus.nome, especialidadeAssistente: pStatus.especialidade, falaInicialAssistente: pStatus.falaInicial, exigirNomeNaOrdem: ssStatus.exigirNomeNaOrdem === undefined ? true : Boolean(ssStatus.exigirNomeNaOrdem), micDeviceId: ssStatus.micDeviceId || '', micAtalho: ssStatus.micAtalho !== undefined ? ssStatus.micAtalho : 'CommandOrControl+Shift+M', voz: XI_KEY ? 'elevenlabs' : 'navegador', obsidian: obs.estado(), vozChaves: { total: XI_KEYS.length, usando: xiAtual + 1, bloqueadas: XI_KEYS.map((_, i) => i + 1).filter(n => (xiBloq.get('all:' + (n - 1)) || 0) > Date.now()) }, modelo: (modeloAtivo || MODELOS[0]).split('/').slice(1).join('/'), agente: ms >= 0 && await hasAgent(),
        acesso: { allow: 'ALTO', ask: 'MÉDIO', deny: 'BAIXO' }[base || 'allow'],
        bloqueados: Object.values(c.permission?.bash || {}).filter(v => v === 'deny').length,
        integracoes: mcp.filter(m => m.enabled !== false).length, integracoesTotal: mcp.length });
    }
    const file = path.join(PUBLIC, url === '/' ? 'index.html' : decodeURIComponent(url));
    if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('não encontrado'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store, no-cache, must-revalidate' });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    const m = String(e.message || e), off = /fetch failed|ECONNREFUSED/.test(m + String(e.cause?.code));
    send(res, 500, { error: off ? (ocFalha || 'Não consegui falar com o OpenCode. Ele está rodando?')
      : /rate limit|FreeUsageLimit/i.test(m) ? 'O modelo gratuito atingiu o limite de uso. Espere um instante e tente de novo.' : m });
  }
}).on('error', e => { console.error(e.code === 'EADDRINUSE' ? `A porta ${PORT} já está em uso. Feche a outra Furana ou use FURANA_PORT.` : e); process.exit(1); })
  .setTimeout(0)
  .listen(PORT, '0.0.0.0', async () => {
  console.log(`Furana em http://localhost:${PORT}`);
  iniciarDescobertaStreamDeck(); // o app Android encontra este PC na rede sozinho
  try {
  } catch {}
  try {
    const r = proativoCore.iniciar();
    if (r.ok) console.log(`Núcleo proativo ativo (a cada ${r.intervaloMin} min).`);
  } catch (e) { console.log('⚠ Núcleo proativo:', e?.message || e); }
  // Aprendizado de padrões: uma varredura após o início e outra a cada 12 h (só observa, não age).
  setTimeout(() => { try { analisarPadroesCore(); } catch {} }, 30e3).unref?.();
  setInterval(() => { try { analisarPadroesCore(); } catch {} }, 12 * 3600e3).unref?.();
  setInterval(() => { try { memoriaCore.aplicarRetencao(); } catch {} }, 24 * 3600e3).unref?.();
  await (inicioProm = ensureOpenCode());
  atualizarModelosDescobertos().catch(() => {});
  setInterval(() => { atualizarModelosDescobertos().catch(() => {}); }, 5 * 60e3).unref?.();
  if (discordBot) {
    const dcfg = configDiscord();
    if (dcfg.ativo && dcfg.token) discordBot.iniciar(dcfg, chat).catch((e) => console.log('Discord:', e?.message || e));
    else console.log('Discord: bot desativado. Configure o token em Configurações → Integrações.');
  }
});

// ---- God's Eye View (globo 3D) com APIs reais ----
// O servidor dedicado (globe-server.mjs) monta os proxies do gods-eye-view e
// serve o build estático em `globe/`. Se ele não subir, caímos no servidor
// estático antigo para não deixar o globo indisponível.
const GLOBE_PORT = +process.env.FURANA_GLOBE_PORT || 4173;
const BASE_UNPACKED = __dirname.replace(/app\.asar([/\\]|$)/, 'app.asar.unpacked$1');
const GLOBE_DIR = fs.existsSync(path.join(BASE_UNPACKED, 'globe', 'index.html')) ? path.join(BASE_UNPACKED, 'globe') : path.join(__dirname, 'globe');
const GEV_DIR = fs.existsSync(path.join(BASE_UNPACKED, 'gods-eye-view')) ? path.join(BASE_UNPACKED, 'gods-eye-view') : path.join(__dirname, 'gods-eye-view');
const GLOBE_SERVER_MOD = fs.existsSync(path.join(BASE_UNPACKED, 'globe-server.mjs')) ? path.join(BASE_UNPACKED, 'globe-server.mjs') : path.join(__dirname, 'globe-server.mjs');
let globeServidor = null;
(async () => {
  try {
    try { if (tor) tor.garantirTor().catch(() => {}); } catch {}
    const mod = await import(pathToFileURL ? pathToFileURL(GLOBE_SERVER_MOD).href : ('file://' + GLOBE_SERVER_MOD.replace(/\\/g, '/')));
    const cacheDir = path.join(path.dirname(DATA_FILE), 'globe-cache');
    const r = await mod.iniciarGlobo({ port: GLOBE_PORT, globeDir: GLOBE_DIR, gevDir: GEV_DIR, cacheDir, log: (...a) => console.log(...a) });
    globeServidor = r.server;
  } catch (e) {
    console.log('⚠ Globo (servidor com APIs) não subiu:', e?.message || e);
    if (fs.existsSync(path.join(GLOBE_DIR, 'index.html'))) {
      const http2 = require('http');
      const globeMime = MIME;
      globeServidor = http2.createServer((req, res) => {
        try {
          let u = decodeURIComponent((req.url || '/').split('?')[0]);
          if (u === '/' || u === '') u = '/index.html';
          let file = path.join(GLOBE_DIR, u.replace(/^\//, ''));
          if (!file.startsWith(GLOBE_DIR)) { res.writeHead(403); return res.end('acesso negado'); }
          if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(GLOBE_DIR, 'index.html');
          res.writeHead(200, { 'content-type': globeMime[path.extname(file)] || 'application/octet-stream' });
          fs.createReadStream(file).pipe(res);
        } catch (err) { res.writeHead(500); res.end(String(err?.message || err)); }
      });
      globeServidor.on('error', e2 => console.log('⚠ Globo:', e2.code === 'EADDRINUSE' ? `porta ${GLOBE_PORT} em uso` : e2.message));
      globeServidor.listen(GLOBE_PORT, '127.0.0.1', () => console.log(`Globo (estático) em http://localhost:${GLOBE_PORT}`));
    }
  }
})();


// Sem tempo limite para as respostas: a ponte não derruba requisições longas.
try { servidor.timeout = 0; servidor.requestTimeout = 0; servidor.headersTimeout = 0; servidor.keepAliveTimeout = 0; } catch {}
let inicioProm = null; // resultado da primeira tentativa de iniciar o OpenCode (o app usa para oferecer "Localizar o OpenCode…")
module.exports = { configurarAcoes, pararOpenCode, pararNucleo, garantir, obsidianReconectar: () => obs.conectar(), obsidianEstado: obs.estado, estadoOpenCode: () => ({ falha: ocFalha, naoAchou: ocNaoAchou }), aguardarInicio: async () => { for (let i = 0; i < 400 && !inicioProm; i++) await dorme(100); return inicioProm; }, globePort: GLOBE_PORT };
