'use strict';
/* Furana — LocalSend: compartilhamento de arquivos/texto na rede local (alternativa ao AirDrop).
   Usa o binário `localsend-cli` (https://github.com/localsend/localsend). */
const { execFile } = require('child_process');

function bin() {
  const cmd = process.platform === 'win32' ? 'where' : 'which';
  const alvo = process.platform === 'win32' ? 'localsend-cli.exe' : 'localsend-cli';
  try { require('child_process').execFileSync(cmd, [alvo], { stdio: 'ignore', timeout: 1000, windowsHide: true }); return alvo; } catch { return null; }
}

async function estado() {
  const b = bin();
  if (!b) return { instalado: false, erro: 'localsend-cli não encontrado. Instale em https://github.com/localsend/localsend/releases' };
  try {
    const out = await new Promise((ok) => {
      const p = execFile(b, ['--version'], { timeout: 3000, encoding: 'utf8' }, (err, stdout, stderr) => {
        ok({ ok: !err, versao: String(stdout || stderr || '').trim().split('\n')[0], erro: err ? String(err.message || err) : '' });
      });
    });
    return { instalado: true, bin: b, versao: out.versao };
  } catch (e) {
    return { instalado: false, erro: e?.message || String(e) };
  }
}

async function enviar({ arquivos = [], texto = '', para = '', timeout = 60000 } = {}) {
  const b = bin();
  if (!b) return { ok: false, erro: 'localsend-cli não instalado' };
  const args = ['send'];
  if (para) args.push('--to', String(para));
  if (texto) args.push('--text', String(texto));
  for (const a of (Array.isArray(arquivos) ? arquivos : [arquivos])) {
    if (a) args.push(String(a));
  }
  const t0 = Date.now();
  return await new Promise((ok) => {
    const p = execFile(b, args, { timeout: Math.min(300000, Number(timeout) || 60000), maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      ok({ ok: !err, codigo: err ? (err.code || 1) : 0, stdout: String(stdout || ''), stderr: String(stderr || ''), ms: Date.now() - t0, erro: err ? String(err.message || err) : '' });
    });
  });
}

module.exports = { estado, enviar, bin };
