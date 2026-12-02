'use strict';
/* Furana — Mickey: compartilhamento de teclado/mouse entre PCs (KVM) na rede local.
   Usa o binário `mickey` (https://github.com/EduardoMG12/mickey). */
const { execFile } = require('child_process');

function bin() {
  const cmd = process.platform === 'win32' ? 'where' : 'which';
  const alvo = process.platform === 'win32' ? 'mickey.exe' : 'mickey';
  try { require('child_process').execFileSync(cmd, [alvo], { stdio: 'ignore', timeout: 1000, windowsHide: true }); return alvo; } catch { return null; }
}

function executar(args, timeout = 15000) {
  const b = bin();
  if (!b) return Promise.resolve({ ok: false, erro: 'mickey não instalado' });
  const t0 = Date.now();
  return new Promise((ok) => {
    const p = execFile(b, args.map(String), { timeout: Math.min(60000, Number(timeout) || 15000), maxBuffer: 2 * 1024 * 1024 }, (err, stdout, stderr) => {
      ok({ ok: !err, codigo: err ? (err.code || 1) : 0, stdout: String(stdout || ''), stderr: String(stderr || ''), ms: Date.now() - t0, erro: err ? String(err.message || err) : '' });
    });
  });
}

async function estado() {
  const b = bin();
  if (!b) return { instalado: false, erro: 'mickey não encontrado. Baixe em https://github.com/EduardoMG12/mickey/releases' };
  const v = await executar(['--version'], 5000);
  const st = await executar(['status'], 5000);
  return { instalado: true, bin: b, versao: v.stdout.trim() || v.stderr.trim(), status: st.stdout.trim() || st.stderr.trim(), rodando: /running|online/i.test(st.stdout + st.stderr) };
}

async function peers() { return await executar(['peers']); }
async function irPara(nome) { return await executar(['go', String(nome)]); }
async function voltar() { return await executar(['home']); }
async function discover() { return await executar(['discover']); }
async function clipboard() { return await executar(['clipboard']); }
async function history() { return await executar(['history']); }

module.exports = { estado, peers, irPara, voltar, discover, clipboard, history, bin, executar };
