// Furana — persistência local do núcleo.
// JSON atômico (tmp + rename), fila de escrita por arquivo e log JSONL com rotação.
// Sem dependências externas: funciona no Node do Electron e no `node server.js`.
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function clonar(v) {
  if (v === undefined) return undefined;
  return JSON.parse(JSON.stringify(v));
}

function criarArmazenamento(dir) {
  const raiz = path.resolve(dir);
  fs.mkdirSync(raiz, { recursive: true, mode: 0o700 });
  const filas = new Map();

  const caminho = (nome) => {
    const f = path.resolve(raiz, nome);
    if (!f.startsWith(raiz + path.sep)) throw new Error('Caminho fora do armazenamento: ' + nome);
    return f;
  };

  function ler(nome, padrao) {
    try {
      return JSON.parse(fs.readFileSync(caminho(nome), 'utf8'));
    } catch {
      return typeof padrao === 'function' ? padrao() : clonar(padrao);
    }
  }

  function gravarSync(nome, dados) {
    const f = caminho(nome);
    fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
    const tmp = `${f}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    fs.writeFileSync(tmp, JSON.stringify(dados), { mode: 0o600 });
    fs.renameSync(tmp, f);
    return dados;
  }

  // Serializa gravações do mesmo arquivo: duas chamadas próximas não se sobrescrevem.
  function gravar(nome, dados) {
    const anterior = filas.get(nome) || Promise.resolve();
    const p = anterior.catch(() => {}).then(() => gravarSync(nome, dados));
    filas.set(nome, p);
    p.catch(() => {}).finally(() => {
      if (filas.get(nome) === p) filas.delete(nome);
    });
    return p;
  }

  // Anexa uma linha JSON. Rotaciona quando passa de `maxBytes` (mantém .1 e .2).
  function anexar(nome, objeto, maxBytes = 4 * 1024 * 1024) {
    const f = caminho(nome);
    fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
    try {
      const st = fs.statSync(f);
      if (st.size >= maxBytes) {
        try { fs.renameSync(f + '.2', f + '.3'); } catch {}
        try { fs.renameSync(f + '.1', f + '.2'); } catch {}
        try { fs.renameSync(f, f + '.1'); } catch {}
      }
    } catch {}
    fs.appendFileSync(f, JSON.stringify(objeto) + '\n', { mode: 0o600 });
    return objeto;
  }

  function lerLinhas(nome, limite = 500) {
    const f = caminho(nome);
    let txt = '';
    try { txt = fs.readFileSync(f, 'utf8'); } catch { return []; }
    const linhas = txt.split('\n').filter(Boolean);
    return linhas.slice(Math.max(0, linhas.length - limite)).map(l => {
      try { return JSON.parse(l); } catch { return null; }
    }).filter(Boolean);
  }

  // Espera todas as gravações pendentes (usado em testes e no encerramento).
  async function flush() {
    while (filas.size) await Promise.allSettled([...filas.values()]);
    return true;
  }

  return {
    dir: raiz,
    caminho,
    existe: (nome) => { try { return fs.existsSync(caminho(nome)); } catch { return false; } },
    ler,
    gravar,
    gravarSync,
    anexar,
    lerLinhas,
    flush,
  };
}

module.exports = { criarArmazenamento };
