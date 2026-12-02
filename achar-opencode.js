// Furana — descoberta do programa OpenCode (usada pelo app e pelo diagnóstico).
const fs = require('fs'), path = require('path'), os = require('os');
const { spawnSync } = require('child_process');
const WIN = process.platform === 'win32';

// ---- descobrir onde o OpenCode está instalado ----
// Por que só o PATH não basta: um app de janela herda o PATH de quando você fez login (não vê o que foi instalado depois), e o OpenCode
// pode vir do npm, scoop, choco, bun, do script oficial, da Microsoft Store ou do app de janela. Então: (1) PATH atualizado direto do
// sistema, (2) pastas usuais, (3) varredura das pastas de programas, (4) por último, deixa o próprio sistema tentar o comando "opencode".
const saida = (cmd, args) => { try { return spawnSync(cmd, args, { encoding: 'utf8', timeout: 5000, windowsHide: true }).stdout || ''; } catch { return ''; } };
function pathDoSistema() { // o PATH "de verdade" (Windows: registro; Mac/Linux: o shell de login), não o herdado
  const extra = [];
  if (WIN) for (const k of ['HKCU\\Environment', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment']) {
    const m = /\bPath\s+REG_(?:EXPAND_)?SZ\s+(.*)/i.exec(saida('reg', ['query', k, '/v', 'Path']));
    if (m) extra.push(...m[1].trim().replace(/%([^%]+)%/g, (_, v) => process.env[v] ?? '').split(';'));
  } else extra.push(...(saida(process.env.SHELL || '/bin/sh', ['-ilc', 'echo "$PATH"']).trim().split('\n').pop() || '').split(':'));
  return [...new Set([...(process.env.PATH || '').split(path.delimiter), ...extra].map(x => x.trim()).filter(Boolean))];
}
let pathCache = null; const PATH_TODO = () => pathCache ||= pathDoSistema();
const existe = f => { try { fs.accessSync(f); return !fs.lstatSync(f).isDirectory(); } catch { return false; } };
// no Windows, "OpenCode.exe" ao lado de "opencode-cli.exe" (ou do desinstalador) é o app de janela: rodar "serve" nele abriria a janela
const ehAppDeJanela = f => WIN && (/opencode\.exe$/i.test(f) && (/\\@opencode[\\/]/i.test(f) || /\\@opencodedesktop[\\/]/i.test(f) || ['opencode-cli.exe', 'uninstall.exe', 'Uninstall OpenCode.exe'].some(n => existe(path.join(path.dirname(f), n)) || existe(path.join(path.dirname(f), '..', n)))));
// O npm mantém a V2 lado a lado com a V1 usando o atalho "opencode2".
const NOMES = WIN ? ['opencode-cli.exe', 'opencode2.cmd', 'opencode2.exe', 'opencode2.bat', 'opencode.exe', 'opencode.cmd', 'opencode.bat'] : ['opencode-cli', 'opencode'];

function varrer(raizes, prof = 4, ms = 10000) { // procura arquivos "opencode*" nas pastas de programas (limitado em tempo e profundidade)
  const limite = Date.now() + ms, achados = [], fila = raizes.filter(Boolean).map(r => [r, 0]);
  const pular = /^(node_modules|\.git|cache|caches|code cache|gpucache|temp|tmp|crashpad|logs|windows|\$recycle\.bin|documents|downloads|pictures|videos|music|desktop|onedrive.*)$/i;
  const nome = WIN ? /^(opencode|opencode-cli)\.(exe|cmd|bat)$/i : /^(opencode|opencode-cli)$/;
  while (fila.length && Date.now() < limite) {
    const [dir, p] = fila.shift(); let itens; try { itens = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const it of itens) {
      if (it.isDirectory()) { if (p < prof && !pular.test(it.name)) fila.push([path.join(dir, it.name), p + 1]); }
      else if (nome.test(it.name)) achados.push(path.join(dir, it.name));
    }
  }
  return achados;
}
let ocBinCache = null, ultimaVarredura = 0;
function acharOpenCode() {
  if (process.env.OPENCODE_BIN) return process.env.OPENCODE_BIN;
  if (ocBinCache && existe(ocBinCache)) return ocBinCache;
  const home = os.homedir(), e = process.env, dirs = PATH_TODO().slice();
  if (WIN) {
    const res = process.resourcesPath || '';
    if (res) dirs.push(path.join(res, 'deps', 'opencode'), path.join(res, 'deps', 'node'));
    dirs.push(path.join(__dirname, 'deps', 'opencode'), path.join(__dirname, 'build', 'win-deps', 'opencode'));
    const la = e.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), ap = e.APPDATA || path.join(home, 'AppData', 'Roaming'), pf = [e.ProgramFiles || 'C:\\Program Files', e['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'];
    dirs.push(path.join(home, '.opencode', 'bin'), path.join(ap, 'npm'), path.join(home, 'scoop', 'shims'), path.join(home, '.bun', 'bin'), path.join(la, 'pnpm'), path.join(la, 'Volta', 'bin'),
      path.join(la, 'Microsoft', 'WinGet', 'Links'), path.join(la, 'Microsoft', 'WindowsApps'), path.join(e.ProgramData || 'C:\\ProgramData', 'chocolatey', 'bin'));
    for (const n of ['OpenCode', 'opencode']) for (const r of [path.join(la, 'Programs'), la, ...pf]) dirs.push(path.join(r, n), path.join(r, n, 'resources'), path.join(r, n, 'bin'));
  } else dirs.push(
    path.join(home, '.opencode', 'bin'),
    path.join(home, '.local', 'bin'),
    path.join(home, '.bun', 'bin'),
    path.join(home, '.npm-global', 'bin'),
    path.join(home, '.pnpm-global', 'bin'),
    path.join(home, '.volta', 'bin'),
    path.join(home, '.nvm', 'versions', 'node', 'current', 'bin'), // nvm default
    '/usr/local/bin', '/usr/bin', '/snap/bin',
    '/opt/OpenCode', '/opt/OpenCode/resources', // instalador oficial do app de janela no Linux
    '/var/lib/flatpak/exports/bin',          // Flatpak (Bazzite/Fedora Silverblue)
    path.join(home, '.local', 'share', 'flatpak', 'exports', 'bin'),
    '/opt/homebrew/bin',                      // macOS Homebrew (Apple Silicon)
    '/Applications/OpenCode.app/Contents/MacOS', '/Applications/OpenCode.app/Contents/Resources'
  );
  const candidatos = [];
  for (const d of dirs) for (const n of NOMES) { const f = path.join(d, n); if (existe(f) && !ehAppDeJanela(f) && !candidatos.includes(f)) candidatos.push(f); }
  // Se coexistirem instalações, prefira OpenCode 2: Beam Free e sua API atual são suportados nessa geração.
  const versao = f => { try { const r = spawnSync(f, ['--version'], { encoding: 'utf8', timeout: 5000, windowsHide: true, shell: /\.(cmd|bat)$/i.test(f) }); return r.status === 0 ? String(r.stdout || '').trim() : ''; } catch { return ''; } };
  const v2 = candidatos.find(f => /^2\./.test(versao(f)));
  if (v2) return ocBinCache = v2;
  if (candidatos.length) return ocBinCache = candidatos[0];
  if (Date.now() - ultimaVarredura > 300e3) { // varredura mais ampla (no máximo a cada 5 min)
    ultimaVarredura = Date.now();
    const raizes = WIN ? [e.LOCALAPPDATA, e.APPDATA, ...[e.ProgramFiles, e['ProgramFiles(x86)'], e.ProgramData].filter(Boolean), path.join(home, 'scoop'), path.join(home, '.opencode'), path.join(home, '.bun'), path.join(home, '.volta')]
      : [path.join(home, '.opencode'), path.join(home, '.local'), path.join(home, '.local', 'share', 'flatpak'), path.join(home, '.bun'), path.join(home, '.volta'), '/opt', '/usr/local', '/Applications'];
    const f = varrer(raizes).filter(f => !ehAppDeJanela(f))[0];
    if (f) { console.log('OpenCode localizado por varredura:', f); return ocBinCache = f; }
  }
  return null;
}

module.exports = { acharOpenCode, PATH_TODO, ehAppDeJanela, existe };
