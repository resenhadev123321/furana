'use strict';
/* Furana — Integração multiplataforma (Linux e Windows) para os 8 repositórios:
   1. Netryx-Astra-V2-Geolocation-Tool (sparkyniner/Netryx-Astra-V2-Geolocation-Tool)
   2. aimap (BishopFox/aimap)
   3. voidaccess (KatrielMoses/voidaccess)
   4. ipinfo CLI (ipinfo/cli) — binário Linux e Windows embutido em tools/bin/
   5. open-notebook (lfnovo/open-notebook)
   6. ai-job-search (ai-job-search-dev/ai-job-search)
   7. strix (usestrix/strix)
   8. ComfyUI (Comfy-Org/ComfyUI)
*/

const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, execFile, execFileSync } = require('child_process');

const WIN = process.platform === 'win32';
const BASE_UNPACKED = path.resolve(__dirname, '..').replace(/app\.asar([/\\]|$)/, 'app.asar.unpacked$1');
const TOOLS_BIN = fs.existsSync(path.join(BASE_UNPACKED, 'tools', 'bin'))
  ? path.join(BASE_UNPACKED, 'tools', 'bin')
  : path.join(__dirname, '..', 'tools', 'bin');

function pastaRepos() {
  const base = process.env.FURANA_DATA ? path.dirname(process.env.FURANA_DATA) : path.join(__dirname, '..', 'data');
  return path.join(base, 'repos');
}

function cmdExiste(cmd) {
  const probe = WIN ? 'where' : 'which';
  try {
    const out = execFileSync(probe, [cmd], { encoding: 'utf8', timeout: 1500, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const linha = String(out || '').split(/\r?\n/).map(s => s.trim()).find(Boolean);
    return linha || null;
  } catch {
    return null;
  }
}

function acharPython() {
  const cands = WIN ? ['python', 'py', 'python3'] : ['python3', 'python'];
  for (const c of cands) {
    const p = cmdExiste(c);
    if (p) return p;
  }
  return null;
}

function acharPip(py) {
  const p = cmdExiste(WIN ? 'pip' : 'pip3') || cmdExiste('pip');
  if (p) return { cmd: p, baseArgs: [] };
  if (py) return { cmd: py, baseArgs: ['-m', 'pip'] };
  return null;
}

function acharBinRepo(nomes = [], pastaRepo = '') {
  const exts = WIN ? ['.exe', '.cmd', '.bat', ''] : [''];
  const locais = [];
  for (const n of nomes) {
    for (const ext of exts) {
      const nome = n.endsWith(ext) ? n : n + ext;
      locais.push(path.join(TOOLS_BIN, nome));
      if (pastaRepo) {
        locais.push(path.join(pastaRepo, '.venv', WIN ? 'Scripts' : 'bin', nome));
        locais.push(path.join(pastaRepo, nome));
      }
      if (!WIN) {
        locais.push(path.join(os.homedir(), '.local', 'bin', nome));
        locais.push(path.join(os.homedir(), '.strix', 'bin', nome));
      } else {
        const la = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
        const ap = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
        locais.push(path.join(ap, 'Python', 'Scripts', nome));
        locais.push(path.join(la, 'Programs', 'Python', 'Python312', 'Scripts', nome));
        locais.push(path.join(la, 'Programs', 'Python', 'Python311', 'Scripts', nome));
      }
    }
  }
  for (const l of locais) {
    try { if (l && fs.existsSync(l) && !fs.statSync(l).isDirectory()) return l; } catch {}
  }
  for (const n of nomes) {
    const achado = cmdExiste(n);
    if (achado) return achado;
  }
  return null;
}

async function pingHttp(url, timeoutMs = 1500) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    return { online: r.ok || r.status < 500, status: r.status };
  } catch (e) {
    return { online: false, status: 0, erro: e?.message || String(e) };
  }
}

const CATALOGO = [
  {
    id: 'ipinfo',
    nome: 'IPinfo CLI',
    repo: 'ipinfo/cli',
    url: 'https://github.com/ipinfo/cli',
    categoria: 'OSINT / Rede',
    tipo: 'cli',
    bins: ['ipinfo'],
    desc: 'Consulta oficial de geolocalização, ASN, ISP e metadados de endereços IP.',
    installWin: 'Já embutido em tools/bin/ipinfo.exe (ou winget install ipinfo.cli)',
    installLinux: 'Já embutido em tools/bin/ipinfo',
    exemploArgs: '8.8.8.8 --json',
  },
  {
    id: 'voidaccess',
    nome: 'VoidAccess',
    repo: 'KatrielMoses/voidaccess',
    url: 'https://github.com/KatrielMoses/voidaccess',
    categoria: 'OSINT / Dark Web',
    tipo: 'cli',
    bins: ['voidaccess'],
    pipPkg: 'voidaccess',
    desc: 'Plataforma OSINT de threat intelligence (clearnet e Tor) com exportação STIX/MISP/JSON.',
    installWin: 'pip install voidaccess',
    installLinux: 'pip3 install --user voidaccess',
    exemploArgs: 'investigate "LockBit ransomware" --no-llm --no-tor --depth shallow',
  },
  {
    id: 'aimap',
    nome: 'BishopFox AIMap',
    repo: 'BishopFox/aimap',
    url: 'https://github.com/BishopFox/aimap',
    categoria: 'Segurança / IA',
    tipo: 'servico',
    bins: ['aimap'],
    porta: 8000,
    urlPadrao: 'http://127.0.0.1:8000',
    healthPath: '/docs',
    desc: 'Descoberta e auditoria de serviços de IA expostos (MCP, Ollama, ComfyUI, etc.).',
    installWin: 'Clonar repositório e subir com Docker Compose (docker compose up -d)',
    installLinux: 'Clonar repositório e subir com Docker Compose (docker compose up -d)',
  },
  {
    id: 'strix',
    nome: 'Strix',
    repo: 'usestrix/strix',
    url: 'https://github.com/usestrix/strix',
    categoria: 'Pentest IA',
    tipo: 'cli',
    bins: ['strix'],
    pipPkg: 'strix-agent',
    desc: 'Agentes autônomos de penetration testing com IA para encontrar e corrigir vulnerabilidades.',
    installWin: 'pip install strix-agent  (requer Docker rodando)',
    installLinux: 'curl -sSL https://strix.ai/install | bash  (ou pip3 install strix-agent)',
    exemploArgs: '--help',
  },
  {
    id: 'netryx-astra',
    nome: 'Netryx Astra V2',
    repo: 'sparkyniner/Netryx-Astra-V2-Geolocation-Tool',
    url: 'https://github.com/sparkyniner/Netryx-Astra-V2-Geolocation-Tool',
    categoria: 'OSINT / Geolocalização',
    tipo: 'app-python',
    entry: 'test_super.py',
    desc: 'Geolocalização visual de imagens de nível de rua com correspondência panorâmica.',
    installWin: 'Clonar repo + pip install -r requirements.txt + python test_super.py',
    installLinux: 'Clonar repo + pip3 install -r requirements.txt + python3 test_super.py',
  },
  {
    id: 'open-notebook',
    nome: 'Open Notebook',
    repo: 'lfnovo/open-notebook',
    url: 'https://github.com/lfnovo/open-notebook',
    categoria: 'Pesquisa / Notas IA',
    tipo: 'servico',
    porta: 8502,
    apiPorta: 5055,
    urlPadrao: 'http://127.0.0.1:8502',
    apiUrlPadrao: 'http://127.0.0.1:5055',
    healthPath: '/api/notebooks',
    desc: 'Alternativa open-source ao NotebookLM com fontes locais, notas e geração de áudio.',
    installWin: 'Clonar repo e rodar docker compose up -d (UI :8502 / API :5055)',
    installLinux: 'Clonar repo e rodar docker compose up -d (UI :8502 / API :5055)',
  },
  {
    id: 'ai-job-search',
    nome: 'AI Job Search',
    repo: 'ai-job-search-dev/ai-job-search',
    url: 'https://github.com/ai-job-search-dev/ai-job-search',
    categoria: 'Carreira / Vagas',
    tipo: 'repo-python',
    desc: 'Framework de busca, avaliação de aderência e preparação de candidaturas com IA.',
    installWin: 'Clonar repo + pip install pypdf',
    installLinux: 'Clonar repo + pip3 install pypdf',
  },
  {
    id: 'comfyui',
    nome: 'ComfyUI',
    repo: 'Comfy-Org/ComfyUI',
    url: 'https://github.com/Comfy-Org/ComfyUI',
    categoria: 'Geração de Imagem IA',
    tipo: 'servico',
    entry: 'main.py',
    porta: 8188,
    urlPadrao: 'http://127.0.0.1:8188',
    healthPath: '/system_stats',
    desc: 'Backend e editor nodal para modelos de difusão (Flux, SDXL, vídeo) com API REST.',
    installWin: 'Clonar repo + pip install -r requirements.txt + python main.py',
    installLinux: 'Clonar repo + pip3 install -r requirements.txt + python3 main.py',
  },
];

const processos = new Map(); // id -> ChildProcess

function dirRepo(id) {
  return path.join(pastaRepos(), id);
}

function repoClonado(id) {
  const d = dirRepo(id);
  try {
    return fs.existsSync(d) && fs.readdirSync(d).length > 0;
  } catch {
    return false;
  }
}

async function statusUm(item, urlsCustom = {}) {
  const pasta = dirRepo(item.id);
  const clonado = repoClonado(item.id);
  const bin = item.bins ? acharBinRepo(item.bins, pasta) : null;
  const urlBase = String(urlsCustom[item.id] || item.urlPadrao || '').replace(/\/+$/, '');
  let online = false;
  let httpStatus = 0;

  if (item.tipo === 'servico' && urlBase) {
    const checkUrl = item.id === 'open-notebook'
      ? (urlsCustom[item.id + 'Api'] || item.apiUrlPadrao || 'http://127.0.0.1:5055') + '/health'
      : urlBase + (item.healthPath || '');
    const p = await pingHttp(checkUrl, 1000);
    online = p.online;
    httpStatus = p.status;
    if (!online && item.id === 'open-notebook') {
      const pUi = await pingHttp(urlBase, 1000);
      online = pUi.online;
      httpStatus = pUi.status;
    }
  }

  let instalado = Boolean(bin || clonado || online);
  if (item.entry && clonado) {
    instalado = fs.existsSync(path.join(pasta, item.entry));
  }

  return {
    id: item.id,
    nome: item.nome,
    repo: item.repo,
    url: item.url,
    categoria: item.categoria,
    tipo: item.tipo,
    desc: item.desc,
    instalado,
    clonado,
    online,
    httpStatus,
    rodandoAqui: processos.has(item.id),
    bin: bin || '',
    pasta: clonado ? pasta : '',
    urlServico: urlBase,
    installCmd: WIN ? item.installWin : item.installLinux,
    exemploArgs: item.exemploArgs || '',
  };
}

async function statusTodos(urlsCustom = {}) {
  const py = acharPython();
  const git = cmdExiste('git');
  const docker = cmdExiste('docker');
  const lista = await Promise.all(CATALOGO.map(item => statusUm(item, urlsCustom)));
  return {
    plataforma: process.platform,
    reposDir: pastaRepos(),
    runtimes: { python: py || '', git: git || '', docker: docker || '' },
    repos: lista,
    instalados: lista.filter(x => x.instalado).length,
    online: lista.filter(x => x.online).length,
    total: lista.length,
  };
}

function executarProcesso(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    execFile(cmd, args, {
      cwd: opts.cwd || undefined,
      env: opts.env || process.env,
      timeout: Math.min(300000, Number(opts.timeout) || 60000),
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
    }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        codigo: err ? (err.code || 1) : 0,
        stdout: String(stdout || ''),
        stderr: String(stderr || ''),
        ms: Date.now() - t0,
        erro: err ? String(err.message || err) : '',
      });
    });
  });
}

async function clonar(id) {
  const item = CATALOGO.find(x => x.id === id);
  if (!item) throw new Error('Repositório desconhecido: ' + id);
  const git = cmdExiste('git');
  if (!git) throw new Error('Git não encontrado no sistema.');
  const destino = dirRepo(id);
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  if (repoClonado(id)) {
    return await executarProcesso(git, ['-C', destino, 'pull', '--ff-only'], { timeout: 120000 });
  }
  return await executarProcesso(git, ['clone', '--depth', '1', item.url + '.git', destino], { timeout: 180000 });
}

async function instalar(id) {
  const item = CATALOGO.find(x => x.id === id);
  if (!item) throw new Error('Repositório desconhecido: ' + id);

  if (id === 'ipinfo') {
    const bin = acharBinRepo(item.bins, dirRepo(id));
    return bin
      ? { ok: true, stdout: 'IPinfo CLI já está pronto em: ' + bin, stderr: '', codigo: 0, ms: 0 }
      : { ok: false, erro: 'Binário ipinfo não encontrado em tools/bin.' };
  }

  const py = acharPython();
  const pip = acharPip(py);

  if (item.pipPkg) {
    if (!pip) throw new Error('Python/pip não encontrado no sistema.');
    const args = [...pip.baseArgs, 'install', '--upgrade', item.pipPkg];
    if (!WIN) args.splice(pip.baseArgs.length + 1, 0, '--user');
    return await executarProcesso(pip.cmd, args, { timeout: 240000 });
  }

  if (!repoClonado(id)) {
    const cl = await clonar(id);
    if (!cl.ok) return cl;
  }

  const pasta = dirRepo(id);
  const reqFile = path.join(pasta, 'requirements.txt');
  if (fs.existsSync(reqFile)) {
    if (!pip) throw new Error('Python/pip não encontrado para instalar requirements.txt.');
    const args = [...pip.baseArgs, 'install', '-r', reqFile];
    if (!WIN) args.splice(pip.baseArgs.length + 1, 0, '--user');
    return await executarProcesso(pip.cmd, args, { cwd: pasta, timeout: 300000 });
  }

  if (id === 'ai-job-search') {
    if (pip) {
      const args = [...pip.baseArgs, 'install', 'pypdf'];
      if (!WIN) args.splice(pip.baseArgs.length + 1, 0, '--user');
      return await executarProcesso(pip.cmd, args, { cwd: pasta, timeout: 180000 });
    }
  }

  return { ok: true, stdout: 'Repositório pronto em ' + pasta, stderr: '', codigo: 0, ms: 0 };
}

async function executar(id, rawArgs = [], opts = {}) {
  const item = CATALOGO.find(x => x.id === id);
  if (!item) throw new Error('Repositório desconhecido: ' + id);
  const args = Array.isArray(rawArgs) ? rawArgs.map(String) : String(rawArgs || '').split(/\s+/).filter(Boolean);
  if (args.some(a => /[;&|`$(){}]/.test(a))) throw new Error('Argumentos inválidos (caracteres não permitidos)');

  const pasta = dirRepo(id);
  const bin = item.bins ? acharBinRepo(item.bins, pasta) : null;
  if (bin) {
    const env = { ...process.env };
    if (id === 'voidaccess' && opts.usarTor) {
      env.ALL_PROXY = 'socks5h://127.0.0.1:9050';
      env.HTTP_PROXY = 'socks5h://127.0.0.1:9050';
      env.HTTPS_PROXY = 'socks5h://127.0.0.1:9050';
    }
    return await executarProcesso(bin, args, { env, timeout: opts.timeout || 90000 });
  }

  if (item.entry && fs.existsSync(path.join(pasta, item.entry))) {
    const py = acharPython();
    if (!py) throw new Error('Python não encontrado.');
    return await executarProcesso(py, [path.join(pasta, item.entry), ...args], { cwd: pasta, timeout: opts.timeout || 90000 });
  }

  throw new Error(`${item.nome} não está instalado neste computador.`);
}

async function consultarIpinfo(alvo = '') {
  const q = String(alvo || '').trim();
  const args = q ? [q, '--json'] : ['myip', '--json'];
  const r = await executar('ipinfo', args, { timeout: 15000 });
  if (!r.ok) return { ok: false, erro: r.stderr || r.erro || 'Falha ao consultar ipinfo' };
  try {
    return { ok: true, dados: JSON.parse(r.stdout), bruto: r.stdout };
  } catch {
    return { ok: true, dados: null, bruto: r.stdout };
  }
}

async function iniciarServico(id, urlCustom = '') {
  const item = CATALOGO.find(x => x.id === id);
  if (!item) throw new Error('Repositório desconhecido: ' + id);
  if (processos.has(id)) return { ok: true, jaRodando: true };

  const pasta = dirRepo(id);
  if (!repoClonado(id)) throw new Error(`${item.nome} ainda não foi clonado. Clique em "Instalar / Clonar" primeiro.`);

  if (item.id === 'comfyui' || item.id === 'netryx-astra') {
    const py = acharPython();
    if (!py) throw new Error('Python não encontrado.');
    const entry = path.join(pasta, item.entry);
    if (!fs.existsSync(entry)) throw new Error(`Arquivo principal não encontrado: ${entry}`);
    const args = item.id === 'comfyui' ? [entry, '--listen', '127.0.0.1', '--port', String(item.porta || 8188)] : [entry];
    const p = spawn(py, args, { cwd: pasta, detached: !WIN, stdio: 'ignore', windowsHide: item.id === 'comfyui' });
    processos.set(id, p);
    p.on('exit', () => processos.delete(id));
    p.unref();
    return { ok: true, iniciado: true, url: urlCustom || item.urlPadrao || '' };
  }

  if (item.id === 'open-notebook' || item.id === 'aimap') {
    const docker = cmdExiste('docker');
    if (!docker) throw new Error('Docker não encontrado no sistema.');
    const r = await executarProcesso(docker, ['compose', 'up', '-d'], { cwd: pasta, timeout: 180000 });
    return { ...r, url: urlCustom || item.urlPadrao || '' };
  }

  throw new Error(`${item.nome} não é um serviço em segundo plano.`);
}

async function pararServico(id) {
  const p = processos.get(id);
  if (p) {
    try {
      if (WIN) spawn('taskkill', ['/pid', String(p.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      else p.kill('SIGTERM');
    } catch {}
    processos.delete(id);
    return { ok: true, parado: true };
  }
  const item = CATALOGO.find(x => x.id === id);
  if (item && (id === 'open-notebook' || id === 'aimap') && repoClonado(id)) {
    const docker = cmdExiste('docker');
    if (docker) return await executarProcesso(docker, ['compose', 'down'], { cwd: dirRepo(id), timeout: 60000 });
  }
  return { ok: true, jaParado: true };
}

async function comfyuiPrompt(workflowJson, urlBase = 'http://127.0.0.1:8188') {
  const url = String(urlBase || 'http://127.0.0.1:8188').replace(/\/+$/, '');
  const r = await fetch(url + '/prompt', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt: workflowJson }),
    signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `ComfyUI respondeu ${r.status}`);
  return j;
}

async function resumoParaAgente(urlsCustom = {}) {
  const st = await statusTodos(urlsCustom);
  const linhas = st.repos.map(r => `- ${r.id} (${r.nome}): ${r.online ? 'ONLINE em ' + r.urlServico : (r.instalado ? 'instalado' : 'não instalado')}`);
  return `[Repositórios e ferramentas integrados na Furana (GET /api/repos/status, POST /api/repos/executar {id, args}, GET /api/repos/ipinfo?q=IP, POST /api/repos/servico {id, acao}):\n${linhas.join('\n')}]`;
}

module.exports = {
  CATALOGO,
  acharBinRepo,
  statusTodos,
  clonar,
  instalar,
  executar,
  consultarIpinfo,
  iniciarServico,
  pararServico,
  comfyuiPrompt,
  resumoParaAgente,
  TOOLS_BIN,
};
