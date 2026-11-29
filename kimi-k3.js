// Furana — integração com kimi-k3-in-c (inferência local de Kimi K3 em C)
// https://github.com/FareedKhan-dev/kimi-k3-in-c
//
// A Furana chama o binário `k3` como subprocesso, passando o prompt e lendo
// o resultado do arquivo JSON gerado (--out). O modelo (checkpoint) precisa ser
// baixado separadamente (veja scripts/download-kimi-k3.sh).
'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const BIN = path.join(__dirname, 'kimi-k3-in-c', 'bin', 'k3');
const MODEL_DIR = process.env.KIMI_K3_MODEL_DIR || path.join(__dirname, 'models', 'kimi-k3');
const TRUNK_DIR = process.env.KIMI_K3_TRUNK_DIR || path.join(__dirname, 'models', 'kimi-k3-trunk');

function disponivel() {
  return fs.existsSync(BIN) && fs.existsSync(MODEL_DIR) && fs.existsSync(path.join(MODEL_DIR, 'config.json'));
}

function isPartial() {
  return !fs.existsSync(path.join(MODEL_DIR, 'model-00096-of-000096.safetensors'));
}

function gerar(prompt, opts = {}) {
  return new Promise((resolve, reject) => {
    if (!disponivel()) {
      return reject(new Error('Kimi K3 não disponível: binário ou modelo ausente. Baixe o modelo com scripts/download-kimi-k3.sh'));
    }
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'k3-'));
    const outFile = path.join(outDir, 'k3_run.json');
    const args = [
      MODEL_DIR,
      '--preset', opts.preset || 'laptop',
      '--tok', MODEL_DIR,
      '--prompt', prompt,
      '--gen', String(opts.gen || 128),
      '--out', outFile,
    ];
    const layers = opts.layers || (isPartial() ? 2 : null);
    if (layers) args.push('--layers', String(layers));
    if (opts.trunk && fs.existsSync(TRUNK_DIR)) args.push('--trunk', TRUNK_DIR);
    if (opts.incremental) args.push('--incremental');
    if (opts.threads) args.push('--threads', String(opts.threads));
    if (opts.stopId) args.push('--stop-id', String(opts.stopId));

    const proc = spawn(BIN, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    proc.stderr.on('data', d => { stderr += d.toString(); });
    proc.on('error', e => reject(e));
    proc.on('close', code => {
      if (code !== 0) {
        try { fs.rmSync(outDir, { recursive: true, force: true }); } catch {}
        return reject(new Error('k3 falhou (code ' + code + '): ' + stderr.slice(-500)));
      }
      try {
        const raw = fs.readFileSync(outFile, 'utf8');
        const json = JSON.parse(raw);
        fs.rmSync(outDir, { recursive: true, force: true });
        resolve(json);
      } catch (e) {
        try { fs.rmSync(outDir, { recursive: true, force: true }); } catch {}
        reject(new Error('k3: não consegui ler o resultado: ' + e.message));
      }
    });
  });
}

module.exports = { disponivel, gerar, BIN, MODEL_DIR, TRUNK_DIR };