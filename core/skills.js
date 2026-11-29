'use strict';
/* Furana — biblioteca local de skills (arquivos SKILL.md + arquivos de apoio).
   O catálogo pode viver em dois lugares, nesta ordem de preferência:
     1. data/skills   — atualizações baixadas pelo usuário
     2. skills        — catálogo empacotado com o app (funciona no instalador)
   O download fica em tools/baixar-skills.js. */
const fs = require('fs');
const path = require('path');

const BASE = path.join(__dirname, '..');
// No app empacotado FURANA_DATA aponta para a pasta do usuário: as atualizações de
// skills baixadas por ele ficam ao lado dos dados, não dentro do app (que é somente leitura).
const DADOS = process.env.FURANA_DATA ? path.dirname(process.env.FURANA_DATA) : path.join(BASE, 'data');
const RAIZES = [...new Set([
  process.env.FURANA_SKILLS ? path.resolve(process.env.FURANA_SKILLS) : null,
  path.join(DADOS, 'skills'),
  path.join(BASE, 'data', 'skills'),
  path.join(BASE, 'skills'),
].filter(Boolean))];

let cache = null, cacheAssinatura = '';

function normalizar(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function assinatura() {
  return RAIZES.map(r => {
    try {
      const st = fs.statSync(path.join(r, 'index.json'));
      return `${r}:${st.mtimeMs}:${st.size}`;
    } catch { return `${r}:-`; }
  }).join('|');
}

function ler() {
  const ass = assinatura();
  if (cache && ass === cacheAssinatura) return cache;
  const skills = [], vistos = new Map(), fontes = {};
  let atualizadoEm = '';
  // percorre do catálogo empacotado para o do usuário: o do usuário sobrescreve
  for (const raiz of [...RAIZES].reverse()) {
    let j;
    try { j = JSON.parse(fs.readFileSync(path.join(raiz, 'index.json'), 'utf8')); } catch { continue; }
    if (j.atualizadoEm && j.atualizadoEm > atualizadoEm) atualizadoEm = j.atualizadoEm;
    Object.assign(fontes, j.fontes || {});
    for (const s of (Array.isArray(j.skills) ? j.skills : [])) {
      const item = { ...s, _raiz: raiz };
      item._busca = normalizar([item.nome, item.descricao, item.categoria, item.repo, (item.tags || []).join(' ')].filter(Boolean).join(' '));
      if (vistos.has(item.id)) skills[vistos.get(item.id)] = item;
      else { vistos.set(item.id, skills.length); skills.push(item); }
    }
  }
  cache = { atualizadoEm, fontes, skills };
  cacheAssinatura = ass;
  return cache;
}

const publica = s => ({
  id: s.id, nome: s.nome, descricao: s.descricao || '', categoria: s.categoria || '',
  fonte: s.fonte || '', url: s.url || '', repo: s.repo || '', tags: s.tags || [],
  arquivos: Number(s.arquivos) || 0,
});

function listar({ q = '', fonte = '', categoria = '', limite = 60, offset = 0 } = {}) {
  const t = ler();
  const termo = normalizar(q).trim();
  const partes = termo.split(/\s+/).filter(Boolean);
  const lim = Math.max(1, Math.min(500, Number(limite) || 60));
  let itens = t.skills;
  if (fonte) itens = itens.filter(s => s.fonte === fonte);
  if (categoria) itens = itens.filter(s => normalizar(s.categoria) === normalizar(categoria));
  if (partes.length) {
    const pontuadas = [];
    for (const s of itens) {
      const nome = normalizar(s.nome);
      let ok = true, score = 0;
      for (const p of partes) {
        const noNome = nome.includes(p);
        if (!noNome && !s._busca.includes(p)) { ok = false; break; }
        score += noNome ? 3 : 1;
      }
      if (!ok) continue;
      if (nome === termo) score += 10;
      else if (nome.startsWith(termo)) score += 6;
      pontuadas.push({ s, score });
    }
    pontuadas.sort((a, b) => b.score - a.score || a.s.nome.localeCompare(b.s.nome));
    itens = pontuadas.map(x => x.s);
  } else {
    itens = [...itens].sort((a, b) => a.nome.localeCompare(b.nome));
  }
  const off = Math.max(0, Number(offset) || 0);
  return { total: itens.length, itens: itens.slice(off, off + lim).map(publica) };
}

function achar(id) {
  const t = ler();
  return t.skills.find(s => s.id === id) || null;
}

function pastaDaSkill(meta) {
  const rel = String(meta.pasta || '').replace(/^[/\\]+/, '');
  const raizes = [meta._raiz, ...RAIZES].filter(Boolean);
  for (const raiz of raizes) {
    const pasta = path.resolve(raiz, rel);
    if (pasta !== raiz && !pasta.startsWith(raiz + path.sep)) continue; // nunca sai da raiz
    if (fs.existsSync(path.join(pasta, 'SKILL.md'))) return pasta;
  }
  return null;
}

// Lê o SKILL.md da skill escolhida. O caminho vem do índice (nunca do cliente).
function obter(id) {
  const meta = achar(String(id || ''));
  if (!meta) return null;
  const pasta = pastaDaSkill(meta);
  if (!pasta) return null;
  let corpo = '';
  for (const nome of ['SKILL.md', 'skill.md', 'Skill.md']) {
    try { corpo = fs.readFileSync(path.join(pasta, nome), 'utf8'); break; } catch {}
  }
  if (!corpo) return null;
  let arquivos = [];
  try {
    arquivos = fs.readdirSync(pasta).filter(n => !n.startsWith('.')).slice(0, 40);
  } catch {}
  return { ...publica(meta), pasta: meta.pasta, raiz: meta._raiz, corpo, arquivos };
}

const MAX_SKILL = 12000, MAX_TOTAL = 32000, MAX_SKILLS = 3;

function prompt(ids) {
  const lista = (Array.isArray(ids) ? ids : []).slice(0, MAX_SKILLS);
  const blocos = [];
  let usado = 0;
  for (const id of lista) {
    const s = obter(id);
    if (!s) continue;
    let corpo = s.corpo.trim();
    if (corpo.length > MAX_SKILL) corpo = corpo.slice(0, MAX_SKILL) + '\n[…skill truncada…]';
    if (usado + corpo.length > MAX_TOTAL) break;
    usado += corpo.length;
    const extras = s.arquivos.length > 1
      ? `\n(arquivos de apoio na pasta da skill: ${s.arquivos.filter(n => !/^SKILL\.md$/i.test(n)).slice(0, 12).join(', ') || '—'})`
      : '';
    blocos.push(`### SKILL: ${s.nome}${s.categoria ? ` (${s.categoria})` : ''}${extras}\n${corpo}`);
  }
  if (!blocos.length) return '';
  return `[SKILLS ATIVAS — o usuário escolheu estas skills na barra de comandos. Siga as instruções abaixo como procedimento para esta resposta; se a skill pedir arquivos/scripts que não existem no projeto, adapte com o que houver.]\n\n${blocos.join('\n\n')}\n\n`;
}

function estado() {
  const t = ler();
  const porFonte = {};
  for (const s of t.skills) porFonte[s.fonte || 'outros'] = (porFonte[s.fonte || 'outros'] || 0) + 1;
  const raizes = RAIZES.map(r => {
    try { return { pasta: r, existe: fs.existsSync(path.join(r, 'index.json')) }; }
    catch { return { pasta: r, existe: false }; }
  });
  return { total: t.skills.length, porFonte, atualizadoEm: t.atualizadoEm, fontes: t.fontes, raizes, pasta: pastaAtiva() };
}

function pastaAtiva() {
  const t = ler();
  const contagem = {};
  for (const s of t.skills) contagem[s._raiz] = (contagem[s._raiz] || 0) + 1;
  const melhor = Object.keys(contagem).sort((a, b) => contagem[b] - contagem[a])[0];
  return melhor || RAIZES[RAIZES.length - 1] || '';
}

module.exports = { RAIZES, normalizar, listar, obter, prompt, estado };
