// Furana — serviço e controle do Tor (SOCKS5 proxy + navegador / requisições anônimas)
'use strict';

const { spawn, execFile } = require('child_process');
const path = require('path');
const fs = require('fs');
const net = require('net');
const os = require('os');

const BASE_UNPACKED = __dirname.replace(/app\.asar([/\\]|$)/, 'app.asar.unpacked$1');
const TOR_DIR = fs.existsSync(path.join(BASE_UNPACKED, 'tor')) ? path.join(BASE_UNPACKED, 'tor') : path.join(__dirname, 'tor');
function resolverTorBin() {
  const isWin = process.platform === 'win32';
  const candidatos = isWin
    ? [
        path.join(TOR_DIR, 'tor', 'tor.exe'),
        path.join(process.env.LOCALAPPDATA || '', 'Tor Browser', 'Browser', 'TorBrowser', 'Tor', 'tor.exe'),
        path.join(process.env.USERPROFILE || '', 'Desktop', 'Tor Browser', 'Browser', 'TorBrowser', 'Tor', 'tor.exe'),
        'C:\\Program Files\\Tor Browser\\Browser\\TorBrowser\\Tor\\tor.exe'
      ]
    : [
        path.join(TOR_DIR, 'tor', 'tor'),
        '/usr/bin/tor',
        '/usr/local/bin/tor'
      ];
  for (const c of candidatos) {
    if (c && fs.existsSync(c)) return c;
  }
  return candidatos[0];
}
function resolverTorData() {
  if (process.env.FURANA_DATA) return path.join(path.dirname(process.env.FURANA_DATA), 'tor-data');
  if (__dirname.includes('app.asar') || process.platform === 'win32') {
    const base = process.env.APPDATA || process.env.LOCALAPPDATA || process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
    return path.join(base, 'Furana', 'tor-data');
  }
  return path.join(TOR_DIR, 'data');
}
const TOR_BIN = resolverTorBin();
const TOR_DATA = resolverTorData();
const SOCKS_PORT = 9050;
const CONTROL_PORT = 9051;

let torProcess = null;
let iniciando = null;    // promessa de inicialização em andamento (evita subir dois Tor)
let garantindo = null;   // promessa de garantia em andamento (chamadas concorrentes compartilham)
let parando = false;     // parada intencional: o vigia não religa
let watchdog = null;

const statusTor = {
  ativo: false,
  conectado: false,
  socksPort: SOCKS_PORT,
  ipTor: '',
  erro: null
};

// Verifica se a porta SOCKS já está aberta
function testarPortaSocks(porta = SOCKS_PORT, timeout = 1200) {
  return new Promise((resolve) => {
    const s = new net.Socket();
    let fim = false;
    const encerrar = (v) => { if (fim) return; fim = true; try { s.destroy(); } catch {} resolve(v); };
    s.setTimeout(timeout);
    s.on('connect', () => encerrar(true));
    s.on('error', () => encerrar(false));
    s.on('timeout', () => encerrar(false));
    s.connect(porta, '127.0.0.1');
  });
}

// Pergunta ao ControlPort em que porcentagem do bootstrap o Tor está.
// Retorna 0..100, ou null quando o ControlPort não responde (ex.: Tor de outro programa).
function lerBootstrap(timeout = 1200) {
  return new Promise((resolve) => {
    const s = net.connect(CONTROL_PORT, '127.0.0.1');
    let buf = '';
    let fim = false;
    const encerrar = (v) => { if (fim) return; fim = true; try { s.destroy(); } catch {} resolve(v); };
    s.setTimeout(timeout, () => encerrar(null));
    s.on('connect', () => {
      try { s.write('AUTHENTICATE\r\nGETINFO status/bootstrap-phase\r\nQUIT\r\n'); } catch { encerrar(null); }
    });
    s.on('data', (d) => {
      buf += d.toString();
      const m = buf.match(/PROGRESS=(\d+)/);
      if (m) return encerrar(Number(m[1]));
      if (/^5\d\d/m.test(buf)) encerrar(null); // autenticação recusada
    });
    s.on('error', () => encerrar(null));
    s.on('close', () => encerrar(null));
  });
}

// O Tor está utilizável? Porta SOCKS aberta E bootstrap concluído.
async function torPronto() {
  if (!(await testarPortaSocks())) return false;
  const progresso = await lerBootstrap();
  if (progresso === null) {
    // Sem ControlPort acessível: a porta aberta é o melhor sinal disponível.
    return true;
  }
  return progresso >= 100;
}

// Espera o Tor ficar utilizável até o prazo dado.
async function aguardarPronto(timeoutMs = 30000) {
  const limite = Date.now() + Math.max(1000, timeoutMs);
  while (Date.now() < limite) {
    if (await torPronto()) {
      statusTor.ativo = true;
      statusTor.conectado = true;
      statusTor.erro = null;
      return true;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

// Iniciar o processo Tor em background (idempotente e à prova de chamadas concorrentes).
function iniciarTor() {
  if (iniciando) return iniciando;
  iniciando = (async () => {
    parando = false;
    statusTor.erro = null;

    // Já existe um Tor utilizável (deste app ou de outro): reutiliza.
    if (await torPronto()) {
      statusTor.ativo = true;
      statusTor.conectado = true;
      return statusTor;
    }

    // Porta aberta, mas ainda em bootstrap: espera antes de tentar subir outro processo.
    if (await testarPortaSocks()) {
      statusTor.ativo = true;
      if (await aguardarPronto(20000)) return statusTor;
      if (!torProcess) {
        // Tor de outro programa segurando a porta: não dá para subir outro em cima.
        statusTor.conectado = false;
        statusTor.erro = 'Já existe um Tor na porta ' + SOCKS_PORT + ', mas ele não concluiu a conexão.';
        return statusTor;
      }
      // Tor nosso, porém travado: encerra e sobe de novo.
      try { torProcess.kill('SIGTERM'); } catch {}
      torProcess = null;
      await new Promise((r) => setTimeout(r, 800));
    }

    if (!fs.existsSync(TOR_BIN)) {
      statusTor.erro = 'Binário do Tor não encontrado em ' + TOR_BIN;
      statusTor.ativo = false;
      statusTor.conectado = false;
      return statusTor;
    }

    try {
      fs.mkdirSync(TOR_DATA, { recursive: true, mode: 0o700 });
    } catch {}

    const args = [
      '--SocksPort', String(SOCKS_PORT),
      '--ControlPort', String(CONTROL_PORT),
      '--DataDirectory', TOR_DATA,
      '--CookieAuthentication', '0',
      '--Log', 'notice stdout'
    ];

    try {
      const isWin = process.platform === 'win32';
      const binDir = path.dirname(TOR_BIN);
      const env = isWin
        ? process.env
        : { ...process.env, LD_LIBRARY_PATH: binDir + (process.env.LD_LIBRARY_PATH ? ':' + process.env.LD_LIBRARY_PATH : '') };
      const proc = spawn(TOR_BIN, args, {
        detached: !isWin,
        windowsHide: true,
        env,
        stdio: ['ignore', 'pipe', 'pipe']
      });
      torProcess = proc;
      statusTor.ativo = true;

      proc.stdout.on('data', (d) => {
        const msg = d.toString();
        const m = msg.match(/Bootstrapped\s+(\d+)%/);
        if (m && Number(m[1]) >= 100) {
          statusTor.conectado = true;
          statusTor.erro = null;
        }
      });

      proc.stderr.on('data', (d) => {
        const msg = d.toString().trim();
        if (msg) console.warn('tor stderr:', msg);
      });

      proc.on('error', (e) => {
        statusTor.erro = e.message;
        statusTor.ativo = false;
        statusTor.conectado = false;
      });

      proc.on('exit', (code, sinal) => {
        if (torProcess === proc) torProcess = null;
        statusTor.ativo = false;
        statusTor.conectado = false;
        if (!parando) {
          statusTor.erro = `O processo do Tor encerrou (${sinal || code}).`;
          console.warn('[tor] processo encerrou; o vigia vai religar.');
        }
      });

      proc.unref();

      // Aguarda o bootstrap concluir (a conexão inicial costuma levar poucos segundos).
      await aguardarPronto(30000);
    } catch (e) {
      statusTor.erro = e.message;
      statusTor.ativo = false;
      statusTor.conectado = false;
    }

    return statusTor;
  })().finally(() => { iniciando = null; });
  return iniciando;
}

// Garantia usada pela IA: só retorna depois que o Tor estiver conectado
// (ou depois de esgotar o prazo, com o erro preenchido no status).
function garantirTor(opcoes = {}) {
  if (garantindo) return garantindo;
  const timeoutMs = Number(opcoes.timeoutMs) > 0 ? Number(opcoes.timeoutMs) : 60000;
  garantindo = (async () => {
    parando = false;
    const limite = Date.now() + timeoutMs;

    if (await torPronto()) {
      statusTor.ativo = true;
      statusTor.conectado = true;
      statusTor.erro = null;
      return statusTor;
    }

    // Tor subindo: dá um tempo antes de iniciar outro processo.
    if (await testarPortaSocks()) {
      statusTor.ativo = true;
      if (await aguardarPronto(Math.min(timeoutMs, 25000))) return statusTor;
    }

    await iniciarTor();

    const restante = Math.max(5000, limite - Date.now());
    if (await aguardarPronto(restante)) return statusTor;

    statusTor.ativo = await testarPortaSocks();
    statusTor.conectado = false;
    if (!statusTor.erro) statusTor.erro = 'O Tor não ficou pronto dentro do tempo esperado.';
    return statusTor;
  })().finally(() => { garantindo = null; });
  return garantindo;
}

// IP público atual visto pela rede Tor (preenche statusTor.ipTor).
async function obterIpTor() {
  try {
    const out = await executarCurl(
      ['--socks5-hostname', `127.0.0.1:${SOCKS_PORT}`, '-sL', '--max-time', '15',
        'https://check.torproject.org/api/ip'],
      20000
    );
    const j = JSON.parse(out);
    if (j && j.IsTor) return j.IP || '';
  } catch {}
  try {
    const out = await executarCurl(
      ['--socks5-hostname', `127.0.0.1:${SOCKS_PORT}`, '-sL', '--max-time', '15',
        'https://api.ipify.org?format=json'],
      20000
    );
    const j = JSON.parse(out);
    if (j && j.ip) return j.ip;
  } catch {}
  return '';
}

// Obter status e IP público atual do Tor
async function obterStatus() {
  const porta = await testarPortaSocks();
  statusTor.ativo = porta;
  if (!porta) {
    statusTor.conectado = false;
  } else {
    const progresso = await lerBootstrap();
    statusTor.conectado = progresso === null ? true : progresso >= 100;
  }
  if (statusTor.conectado) {
    obterIpTor().then((ip) => { if (ip) statusTor.ipTor = ip; }).catch(() => {});
  } else {
    statusTor.ipTor = '';
  }
  return statusTor;
}

// Parar o processo Tor (intencional: o vigia não religa)
function pararTor() {
  parando = true;
  if (torProcess) {
    try { torProcess.kill('SIGTERM'); } catch {}
    torProcess = null;
  }
  statusTor.ativo = false;
  statusTor.conectado = false;
  statusTor.ipTor = '';
  return { ok: true };
}

function executarCurl(args, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile('curl', args, { timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) return reject(new Error((stderr || '').trim() || err.message));
      resolve(stdout);
    });
  });
}

// Executar requisição via Tor
function fetchTor(url) {
  return executarCurl(
    ['--socks5-hostname', `127.0.0.1:${SOCKS_PORT}`, '-sL', '--max-time', '25', url],
    30000
  );
}

// Vigia: se o Tor cair sozinho, religa automaticamente (a menos que tenha sido parado de propósito).
function iniciarWatchdog() {
  if (watchdog) return;
  watchdog = setInterval(async () => {
    if (parando || garantindo || iniciando) return;
    try {
      if (await torPronto()) return;
      console.warn('[tor] conexão ausente — religando automaticamente…');
      garantirTor({ timeoutMs: 45000 }).catch(() => {});
    } catch {}
  }, 15000);
  if (watchdog.unref) watchdog.unref();
}

// Inicia Tor no boot e mantém a conexão viva durante toda a execução do app.
garantirTor({ timeoutMs: 60000 }).catch((e) => console.warn('[tor] falha ao iniciar:', e?.message || e));
iniciarWatchdog();

module.exports = {
  iniciarTor,
  garantirTor,
  obterStatus,
  obterIpTor,
  pararTor,
  fetchTor,
  iniciarWatchdog,
  torPronto,
  SOCKS_PORT
};
