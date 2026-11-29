#!/usr/bin/env node
'use strict';
/* Baixa as skills dos catálogos abertos (com os arquivos de apoio de cada uma)
   e monta o index.json.
   Uso:
     node tools/baixar-skills.js                 # as duas fontes, em skills/ (vai no instalador)
     node tools/baixar-skills.js voltagent       # só o catálogo VoltAgent/awesome-agent-skills
     node tools/baixar-skills.js sickn33         # só o repo sickn33/agentic-awesome-skills
     node tools/baixar-skills.js voltagent --limite 20
     node tools/baixar-skills.js --destino data/skills    # grava nas atualizações do usuário
   Sem dependências: git (clone esparso) e fetch nativo do Node. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const RAIZ = path.join(__dirname, '..');
const ARGS = process.argv.slice(2);
const opcao = (nome, padrao) => {
  const i = ARGS.indexOf('--' + nome);
  return i >= 0 && ARGS[i + 1] && !ARGS[i + 1].startsWith('--') ? ARGS[i + 1] : padrao;
};
// skills/ = catálogo que vai empacotado no app; data/skills = atualizações do usuário.
const DEST = path.resolve(RAIZ, opcao('destino', 'skills'));
const ARQ = path.join(DEST, 'index.json');

const REPO_SICKN33 = 'https://github.com/sickn33/agentic-awesome-skills';
const REPO_VOLTAGENT = 'VoltAgent/awesome-agent-skills';
const RAW_VOLTAGENT = `https://raw.githubusercontent.com/${REPO_VOLTAGENT}/main/README.md`;

// Arquivos grandes/binários não entram na biblioteca: o texto e os scripts são o que importa.
const IGNORAR = /\.(png|jpe?g|gif|webp|bmp|ico|pdf|psd|ai|sketch|fig|mp4|mov|webm|mkv|mp3|wav|ogg|m4a|zip|gz|tgz|rar|7z|onnx|bin|pt|pth|safetensors|ttf|otf|woff2?|eot|so|dylib|dll|exe|db|sqlite|sqlite3|parquet|arrow)$/i;
const MAX_ARQ = 2 * 1024 * 1024;

const log = (...a) => console.log(...a);
const slugify = s => String(s || '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'skill';

async function baixar(url, tentativas = 4) {
  for (let i = 1; i <= tentativas; i++) {
    try {
      const r = await fetch(url, { headers: { 'user-agent': 'furana-skills' } });
      if (r.status === 404) return null;
      if (r.status === 429 || r.status >= 500) throw new Error('HTTP ' + r.status);
      if (!r.ok) return null;
      return await r.text();
    } catch (e) {
      if (i === tentativas) return null;
      await new Promise(r => setTimeout(r, 500 * i * i));
    }
  }
  return null;
}

async function emParalelo(itens, n, fn) {
  const fila = itens.slice();
  const trabalhadores = Array.from({ length: Math.min(n, fila.length || 1) }, async () => {
    while (fila.length) {
      const item = fila.shift();
      try { await fn(item); } catch { /* item isolado não derruba o lote */ }
    }
  });
  await Promise.all(trabalhadores);
}

function frontmatter(txt) {
  const m = String(txt || '').match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return {};
  const o = {};
  for (const linha of m[1].split(/\r?\n/)) {
    const i = linha.indexOf(':');
    if (i <= 0) continue;
    const k = linha.slice(0, i).trim().toLowerCase();
    let v = linha.slice(i + 1).trim().replace(/^["']|["']$/g, '');
    if (!v) continue;
    o[k] = v;
  }
  return o;
}

function descricaoCurta(txt) {
  const semFm = String(txt || '').replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---/, '');
  const par = semFm.split(/\r?\n\s*\r?\n/).map(s => s.trim())
    .find(s => s && !s.startsWith('#') && !s.startsWith('```') && !s.startsWith('|'));
  return (par || '').replace(/[*_`>#]/g, '').replace(/\s+/g, ' ').trim().slice(0, 220);
}

function copiarDir(origem, destino) {
  let bytes = 0, arquivos = 0;
  const andar = (de, para) => {
    for (const e of fs.readdirSync(de, { withFileTypes: true })) {
      if (e.name.startsWith('.')) continue;
      const de2 = path.join(de, e.name), para2 = path.join(para, e.name);
      if (e.isDirectory()) { fs.mkdirSync(para2, { recursive: true }); andar(de2, para2); continue; }
      if (!e.isFile() || IGNORAR.test(e.name)) continue;
      const st = fs.statSync(de2);
      if (st.size > MAX_ARQ) continue;
      fs.copyFileSync(de2, para2);
      bytes += st.size; arquivos++;
    }
  };
  andar(origem, destino);
  return { bytes, arquivos };
}

const SLUGS_USADOS = new Set(); // ids únicos entre repositórios diferentes

function git(args, cwd) {
  return execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }).toString();
}

/* ---------- Fonte 1: sickn33/agentic-awesome-skills ---------- */
function clonarEsparso(repo, subpasta, destino) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'furana-sk-'));
  try {
    log(`  clonando ${repo} (esparso: ${subpasta})…`);
    execFileSync('git', ['clone', '--depth', '1', '--filter=blob:none', '--sparse', repo, tmp], { stdio: ['ignore', 'ignore', 'inherit'] });
    execFileSync('git', ['sparse-checkout', 'set', subpasta], { cwd: tmp, stdio: ['ignore', 'ignore', 'inherit'] });
    const base = path.join(tmp, subpasta);
    if (!fs.existsSync(base)) throw new Error(`pasta ${subpasta} não encontrada no clone`);
    fs.rmSync(destino, { recursive: true, force: true });
    fs.mkdirSync(destino, { recursive: true });
    return copiarDir(base, destino);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function coletarSickn33() {
  const base = path.join(DEST, 'sickn33');
  const skills = [];
  if (!fs.existsSync(base)) return skills;
  for (const e of fs.readdirSync(base, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const pasta = path.join(base, e.name);
    const caminhoSkill = ['SKILL.md', 'skill.md'].map(n => path.join(pasta, n)).find(p => fs.existsSync(p));
    const txt = caminhoSkill ? fs.readFileSync(caminhoSkill, 'utf8') : '';
    const fm = frontmatter(txt);
    let arquivos = 0;
    try { arquivos = fs.readdirSync(pasta).length; } catch {}
    skills.push({
      id: `sickn33/${e.name}`,
      nome: (fm.name || e.name).slice(0, 90),
      descricao: (fm.description || descricaoCurta(txt)).slice(0, 300),
      categoria: (fm.category || fm.categoria || '').slice(0, 60),
      fonte: 'sickn33',
      slug: e.name,
      pasta: `sickn33/${e.name}`,
      url: `https://github.com/sickn33/agentic-awesome-skills/tree/main/skills/${encodeURIComponent(e.name)}`,
      arquivos,
      tags: String(fm.tags || fm.keywords || '').replace(/[[\]"']/g, '').split(/[,;]/).map(t => t.trim()).filter(Boolean).slice(0, 8),
    });
  }
  return skills;
}

async function fonteSickn33() {
  log('\n▶ sickn33/agentic-awesome-skills');
  const { bytes, arquivos } = clonarEsparso(REPO_SICKN33, 'skills', path.join(DEST, 'sickn33'));
  const skills = coletarSickn33();
  log(`  ${skills.length} skills, ${arquivos} arquivos, ${(bytes / 1048576).toFixed(1)} MB`);
  return { skills, info: { url: REPO_SICKN33, total: skills.length, arquivos, bytes } };
}

/* ---------- Fonte 2: VoltAgent/awesome-agent-skills (catálogo) ---------- */
function entradasCatalogo(md) {
  const linhas = String(md || '').split(/\r?\n/);
  const out = [];
  let secao = '';
  for (const linha of linhas) {
    const sum = linha.match(/<summary[^>]*>[\s\S]*?<h3[^>]*>([^<]+)<\/h3>/i);
    if (sum) { secao = sum[1].trim(); continue; }
    const h = linha.match(/^#{2,3}\s+(.+?)\s*$/);
    if (h) { secao = h[1].replace(/[*_`]/g, '').trim(); continue; }
    const m = linha.match(/^\s*-\s+\*\*\[([^\]]+)\]\(([^)\s]+)\)\*\*\s*[-–—]\s*(.+?)\s*$/);
    if (!m) continue;
    out.push({
      nome: m[1].trim(), link: m[2].trim(),
      descricao: m[3].replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_`]/g, '').trim(),
      categoria: secao,
    });
  }
  return out;
}

function githubDe(link) {
  let m = link.match(/^https?:\/\/github\.com\/([^/]+)\/([^/?#]+?)(?:\.git)?\/?$/i);
  if (m) return { owner: m[1], repo: m[2], hint: '', arquivo: '' };
  m = link.match(/^https?:\/\/github\.com\/([^/]+)\/([^/?#]+)\/(tree|blob)\/([^/?#]+)\/([^?#]+?)\/?$/i);
  if (m) {
    const [, owner, repo, tipo, , resto] = m;
    const limpo = decodeURIComponent(resto).replace(/\/+$/, '');
    if (tipo === 'blob' && /\.(md|mdx|txt)$/i.test(limpo)) {
      return { owner, repo, hint: path.posix.dirname(limpo) === '.' ? '' : path.posix.dirname(limpo), arquivo: limpo };
    }
    return { owner, repo, hint: limpo, arquivo: '' };
  }
  return null;
}

const IGNORADOS = new Set(['voltagent/awesome-agent-skills', 'voltagent/voltagent', 'voltagent/official-mcp-servers']);

// Repositórios citados numa página (officialskills.sh, catálogos de fornecedores…).
function reposDaPagina(html, dica) {
  const achados = [];
  const vistos = new Set();
  for (const m of String(html || '').matchAll(/https?:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)(?:\/(?:tree|blob)\/([^/"'\s<>]+)\/([^"'\s<>]+))?/g)) {
    const [, owner, repo, ref, resto] = m;
    const chave = `${owner}/${repo}`.toLowerCase();
    if (IGNORADOS.has(chave) || /^(features|sponsors|about|marketplace|topics|orgs)$/i.test(owner)) continue;
    const hint = resto ? decodeURIComponent(resto).replace(/\/+$/, '') : '';
    const id = `${chave}#${hint}`;
    if (vistos.has(id)) continue;
    vistos.add(id);
    achados.push({ owner, repo, hint, arquivo: '', ref: ref || '', dica });
  }
  // o link mais específico (com caminho) descreve melhor a skill do que a raiz do repo
  achados.sort((a, b) => (b.hint.split('/').length - a.hint.split('/').length));
  return achados;
}

async function resolverAlvos(entrada) {
  const direto = githubDe(entrada.link);
  if (direto) return [direto];
  if (/\.(md|mdx|txt)$/i.test(entrada.link)) return [{ url: entrada.link }];
  const html = await baixar(entrada.link);
  if (!html) return [];
  let repos = reposDaPagina(html, entrada.link);
  if (!repos.length) return [];
  // Em páginas de catálogo (Red Hat, por exemplo) há dezenas de links: prioriza os
  // repositórios que de fato guardam skills.
  if (repos.length > 3) {
    const fortes = repos.filter(r => /skill|catalog|plugin|agent|prompt/i.test(r.repo));
    if (fortes.length) repos = fortes.concat(repos.filter(r => !fortes.includes(r)));
  }
  return repos.slice(0, 3);
}

// Entre os SKILL.md do repositório, escolhe o que corresponde à entrada do catálogo.
// Se a entrada aponta para uma PASTA que é uma coleção (vários SKILL.md dentro),
// devolve todos: uma linha do README pode representar um pacote inteiro.
const MAX_COLECAO = 80;
function escolherSkills(entrada, lista) {
  const nomeCurto = String(entrada.nome || '').split('/').pop();
  const slug = slugify(nomeCurto);
  const hint = String(entrada.hint || '').replace(/^\/+|\/+$/g, '');
  const maisProximo = (arr, alvo) => arr.sort((a, b) => Math.abs(a.base.length - alvo.length) - Math.abs(b.base.length - alvo.length))[0];
  if (hint) {
    const exato = lista.filter(s => s.dir === hint);
    if (exato.length) return exato;
    const dentro = lista.filter(s => s.dir.startsWith(hint + '/'));
    if (dentro.length) {
      const porBase = dentro.filter(s => s.base === slug);
      if (porBase.length) return porBase;
      return dentro.slice(0, MAX_COLECAO);
    }
  }
  const porBase = lista.filter(s => s.base === slug);
  if (porBase.length) return porBase;
  const contem = lista.filter(s => s.base && (s.base.includes(slug) || slug.includes(s.base)));
  if (contem.length) return [maisProximo(contem, slug)];
  if (lista.length === 1) return lista;
  return [];
}

function listarSkillsDoRepo(tmp) {
  const arquivos = git(['ls-tree', '-r', '--name-only', 'HEAD'], tmp).split('\n').filter(Boolean);
  const skills = arquivos
    .filter(p => /(^|\/)SKILL\.md$/i.test(p))
    .map(p => {
      const dir = path.posix.dirname(p) === '.' ? '' : path.posix.dirname(p);
      return { caminho: p, dir, base: dir ? path.posix.basename(dir) : '' };
    });
  return { arquivos, skills };
}

async function processarRepo(chave, itens) {
  const [owner, repo] = chave.split('/');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'furana-sk-'));
  const sobras = [];
  try {
    let clonou = false, erroClone = '';
    for (let tentativa = 1; tentativa <= 3 && !clonou; tentativa++) {
      try {
        execFileSync('git', ['clone', '--depth', '1', '--filter=blob:none', '--no-checkout', `https://github.com/${owner}/${repo}`, tmp], { stdio: ['ignore', 'ignore', 'pipe'] });
        clonou = true;
      } catch (e) {
        erroClone = String(e?.stderr || e?.message || e).split('\n').filter(Boolean).slice(-1)[0] || 'clone falhou';
        fs.rmSync(tmp, { recursive: true, force: true });
        fs.mkdirSync(tmp, { recursive: true });
        if (tentativa < 3) await new Promise(r => setTimeout(r, 2000 * tentativa));
      }
    }
    if (!clonou) return { skills: [], sobras: itens, erro: erroClone };
    const { arquivos, skills } = listarSkillsDoRepo(tmp);
    const escolhas = [];
    for (const it of itens) {
      const alvo = it.alvo;
      if (alvo.arquivo) {
        if (arquivos.includes(alvo.arquivo)) {
          escolhas.push({ it, caminho: alvo.arquivo, dir: path.posix.dirname(alvo.arquivo), arquivoUnico: true, coletiva: false });
        } else sobras.push(it);
        continue;
      }
      const achadas = escolherSkills({ ...it.entrada, hint: alvo.hint }, skills);
      if (!achadas.length) { sobras.push(it); continue; }
      for (const s of achadas) {
        escolhas.push({ it, caminho: s.caminho, dir: s.dir, arquivoUnico: false, coletiva: achadas.length > 1 });
      }
    }
    if (!escolhas.length) return { skills: [], sobras, erro: 'nenhum SKILL.md correspondeu' };

    // Baixa só as pastas escolhidas (com os arquivos de apoio), não o repo inteiro.
    const padroes = new Set();
    for (const e of escolhas) {
      if (e.arquivoUnico) padroes.add(e.caminho);
      else if (e.dir) padroes.add(e.dir + '/**');
      else padroes.add('SKILL.md');
    }
    try {
      execFileSync('git', ['sparse-checkout', 'init', '--no-cone'], { cwd: tmp, stdio: 'ignore' });
      execFileSync('git', ['sparse-checkout', 'set', '--no-cone', ...padroes], { cwd: tmp, stdio: ['ignore', 'ignore', 'pipe'] });
      execFileSync('git', ['checkout'], { cwd: tmp, stdio: ['ignore', 'ignore', 'pipe'] });
    } catch {
      return { skills: [], sobras: itens, erro: 'checkout falhou' };
    }

    const out = [];
    for (const e of escolhas) {
      const nomeBase = e.coletiva ? `${e.it.entrada.nome}-${e.dir ? path.posix.basename(e.dir) : 'skill'}` : e.it.entrada.nome;
      let base = slugify(nomeBase.replace(/\//g, '-'));
      let slug = base, n = 2;
      while (SLUGS_USADOS.has(slug)) slug = `${base}-${n++}`;
      SLUGS_USADOS.add(slug);
      const destino = path.join(DEST, 'voltagent', slug);
      fs.rmSync(destino, { recursive: true, force: true });
      fs.mkdirSync(destino, { recursive: true });
      let copiado;
      if (e.dir) {
        copiado = copiarDir(path.join(tmp, e.dir), destino);
      } else {
        fs.copyFileSync(path.join(tmp, 'SKILL.md'), path.join(destino, 'SKILL.md'));
        copiado = { bytes: fs.statSync(path.join(destino, 'SKILL.md')).size, arquivos: 1 };
      }
      let txt = '';
      try { txt = fs.readFileSync(path.join(destino, 'SKILL.md'), 'utf8'); } catch {}
      if (!txt) { fs.rmSync(destino, { recursive: true, force: true }); continue; }
      const fm = frontmatter(txt);
      out.push({
        id: `voltagent/${slug}`,
        nome: (fm.name || e.it.entrada.nome).slice(0, 90),
        descricao: (fm.description || e.it.entrada.descricao || descricaoCurta(txt)).slice(0, 300),
        categoria: (e.it.entrada.categoria || '').slice(0, 60),
        fonte: 'voltagent',
        slug,
        pasta: `voltagent/${slug}`,
        url: e.dir ? `https://github.com/${owner}/${repo}/tree/HEAD/${e.dir}` : `https://github.com/${owner}/${repo}`,
        repo: `${owner}/${repo}`,
        arquivos: copiado.arquivos,
        bytes: copiado.bytes,
        tags: String(fm.tags || fm.keywords || '').replace(/[[\]"']/g, '').split(/[,;]/).map(t => t.trim()).filter(Boolean).slice(0, 8),
      });
    }
    return { skills: out, sobras };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

async function fonteVoltagent({ limite, somente } = {}) {
  log('\n▶ VoltAgent/awesome-agent-skills (catálogo)');
  const md = await baixar(RAW_VOLTAGENT);
  if (!md) throw new Error('não consegui ler o README do catálogo');
  let entradas = entradasCatalogo(md);
  log(`  ${entradas.length} entradas no README`);
  if (limite) entradas = entradas.slice(0, limite);
  if (somente) {
    entradas = entradas.filter(e => somente.test(e.nome) || somente.test(e.link));
    log(`  ${entradas.length} entradas filtradas por --somente`);
  }
  fs.rmSync(path.join(DEST, 'voltagent'), { recursive: true, force: true });
  fs.mkdirSync(path.join(DEST, 'voltagent'), { recursive: true });

  // Fase 1: cada entrada vira uma lista de repositórios candidatos.
  let resolvidas = 0;
  let feitas = 0;
  const pendencias = [];
  await emParalelo(entradas, 6, async (entrada) => {
    const alvos = await resolverAlvos(entrada).catch(() => []);
    if (alvos.length) { pendencias.push({ entrada, alvos }); resolvidas++; }
    if (++feitas % 100 === 0) log(`  … resolvendo ${feitas}/${entradas.length}`);
  });
  log(`  ${resolvidas} entradas com repositório identificado`);

  // Fase 2: agrupa por repositório para clonar cada um só uma vez.
  const skills = [];
  let rodada = pendencias;
  const falhasFinais = [];
  for (let tentativa = 0; tentativa < 4 && rodada.length; tentativa++) {
    const porRepo = new Map();
    const outros = [];
    for (const item of rodada) {
      const alvo = item.alvos.shift();
      if (!alvo) { falhasFinais.push(item); continue; }
      if (alvo.url) {
        const txt = await baixar(alvo.url);
        if (!txt || !txt.trim()) { falhasFinais.push(item); continue; }
        const slug = slugify(item.entrada.nome.replace(/\//g, '-'));
        const destino = path.join(DEST, 'voltagent', slug);
        fs.mkdirSync(destino, { recursive: true });
        fs.writeFileSync(path.join(destino, 'SKILL.md'), txt);
        const fm = frontmatter(txt);
        skills.push({
          id: `voltagent/${slug}`,
          nome: (fm.name || item.entrada.nome).slice(0, 90),
          descricao: (fm.description || item.entrada.descricao || descricaoCurta(txt)).slice(0, 300),
          categoria: (item.entrada.categoria || '').slice(0, 60),
          fonte: 'voltagent', slug, pasta: `voltagent/${slug}`,
          url: alvo.url, repo: '', arquivos: 1, bytes: txt.length,
          tags: [],
        });
        continue;
      }
      const chave = `${alvo.owner}/${alvo.repo}`;
      if (!porRepo.has(chave)) porRepo.set(chave, []);
      porRepo.get(chave).push({ entrada: item.entrada, alvo });
    }
    const repos = [...porRepo.keys()];
    log(`  rodada ${tentativa + 1}: ${repos.length} repositórios, ${[...porRepo.values()].reduce((a, b) => a + b.length, 0)} skills`);
    let feitos = 0, erros = 0;
    const proxima = [];
    await emParalelo(repos, 3, async (chave) => {
      let r;
      try { r = await processarRepo(chave, porRepo.get(chave)); }
      catch (e) {
        // nada pode sumir em silêncio: devolve as entradas para a próxima rodada
        r = { skills: [], sobras: porRepo.get(chave), erro: String(e?.message || e) };
      }
      if (r.erro) {
        erros++;
        if (erros <= 6) log(`  ! ${chave}: ${String(r.erro).slice(0, 120)}`);
      }
      skills.push(...(r.skills || []));
      for (const s of r.sobras || []) {
        if (s.alvos && s.alvos.length) proxima.push(s);
        else falhasFinais.push({
          entrada: s.entrada,
          motivo: r.erro ? `repositório: ${String(r.erro).slice(0, 100)}` : 'repositório sem SKILL.md correspondente',
        });
      }
      if (++feitos % 20 === 0) log(`  … ${feitos}/${repos.length} repositórios (${erros} com erro)`);
    });
    rodada = proxima;
  }
  for (const r of rodada) falhasFinais.push({ entrada: r.entrada, motivo: 'sem outra fonte para tentar' });

  // Relatório do que o catálogo promete e não existe mais no repositório de origem.
  const naoBaixadas = falhasFinais.map(f => ({
    nome: f.entrada?.nome || '', link: f.entrada?.link || '', categoria: f.entrada?.categoria || '', motivo: f.motivo || '',
  }));
  fs.writeFileSync(path.join(DEST, 'nao-baixadas.json'), JSON.stringify({ atualizadoEm: new Date().toISOString(), total: naoBaixadas.length, entradas: naoBaixadas }, null, 1));
  log(`  ${skills.length} skills completas (${falhasFinais.length} entradas sem SKILL.md acessível — lista em nao-baixadas.json)`);
  if (naoBaixadas.length) {
    log('  não baixadas: ' + naoBaixadas.slice(0, 8).map(f => f.nome).join(' | ') + (naoBaixadas.length > 8 ? ' …' : ''));
  }
  return {
    skills,
    info: {
      url: `https://github.com/${REPO_VOLTAGENT}`,
      total: skills.length,
      entradas: entradas.length,
      semConteudo: falhasFinais.length,
      repositorios: new Set(skills.map(s => s.repo).filter(Boolean)).size,
    },
  };
}

/* ---------- index.json ---------- */
function gravarIndice(partes) {
  const anterior = (() => { try { return JSON.parse(fs.readFileSync(ARQ, 'utf8')); } catch { return null; } })();
  const fontes = { ...(anterior?.fontes || {}) };
  const porFonte = new Map();
  for (const p of partes) {
    fontes[p.chave] = p.info;
    porFonte.set(p.chave, p.skills);
  }
  const skills = [];
  for (const chave of ['sickn33', 'voltagent']) {
    const lista = porFonte.has(chave)
      ? porFonte.get(chave)
      : (anterior?.skills || []).filter(s => s.fonte === chave);
    skills.push(...lista);
  }
  const vistos = new Set();
  const unicas = skills.filter(s => (vistos.has(s.id) ? false : (vistos.add(s.id), true)));
  unicas.sort((a, b) => a.fonte.localeCompare(b.fonte) || a.nome.localeCompare(b.nome));
  const saida = { atualizadoEm: new Date().toISOString(), geradoPor: 'tools/baixar-skills.js', fontes, total: unicas.length, skills: unicas };
  fs.mkdirSync(DEST, { recursive: true });
  fs.writeFileSync(ARQ, JSON.stringify(saida));
  log(`\n✔ ${unicas.length} skills em ${path.relative(RAIZ, ARQ)}`);
  for (const f of Object.keys(fontes)) log(`  · ${f}: ${fontes[f].total}`);
}

async function main() {
  const alvo = ARGS.find(a => !a.startsWith('-') && !/^\d+$/.test(a)) || 'todas';
  const iLim = ARGS.indexOf('--limite');
  const limite = iLim >= 0 ? Number(ARGS[iLim + 1]) || 0 : 0;
  const iSom = ARGS.indexOf('--somente');
  const somente = iSom >= 0 && ARGS[iSom + 1] ? new RegExp(ARGS[iSom + 1], 'i') : null;
  fs.mkdirSync(DEST, { recursive: true });
  const partes = [];
  try {
    if (alvo === 'todas' || alvo === 'sickn33') {
      partes.push({ chave: 'sickn33', ...(await fonteSickn33()) });
    }
    if (alvo === 'todas' || alvo === 'voltagent') {
      partes.push({ chave: 'voltagent', ...(await fonteVoltagent({ limite, somente })) });
    }
  } catch (e) {
    console.error('\n✖ ' + (e?.message || e));
    if (!partes.length) process.exit(1);
  }
  gravarIndice(partes);
}

main().catch(e => { console.error(e); process.exit(1); });
