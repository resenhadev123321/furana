// Furana — conexão com o Obsidian. O "cofre" (vault) do Obsidian é só uma pasta de arquivos .md, então a ligação é pela pasta:
//  • acha o cofre sozinha (a lista que o próprio Obsidian mantém no obsidian.json) ou usa OBSIDIAN_VAULT do .env;
//  • notas da Furana ⇄ arquivos em <cofre>/Furana/Notas/*.md (nos dois sentidos; vale a edição mais recente);
//  • tarefas, agenda e mapas mentais viram Tarefas.md, Agenda.md e Mapas/*.md (só da Furana para o Obsidian).
// Só escreve dentro de <cofre>/<OBSIDIAN_PASTA> (padrão "Furana"). Nunca apaga: nota excluída na Furana vai para Furana/Excluídas.
const fs = require('fs'), path = require('path'), os = require('os');

const PASTA = (process.env.OBSIDIAN_PASTA || 'Furana').replace(/[\\/:*?"<>|]/g, ' ').trim() || 'Furana';
const TOLERANCIA = 1500; // ms: edições dentro dessa janela não são tratadas como "mais nova"
let cofre = null, origem = '', erro = '', erroEscrita = ''; // erro = não conectou; erroEscrita = última gravação falhou (limpa sozinho)

// ---------- achar o cofre ----------
const lerJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const ehPasta = p => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
function configsDoObsidian() {
  const h = os.homedir(), e = process.env;
  return [e.APPDATA && path.join(e.APPDATA, 'obsidian', 'obsidian.json'), path.join(h, 'AppData', 'Roaming', 'obsidian', 'obsidian.json'),
    path.join(h, 'Library', 'Application Support', 'obsidian', 'obsidian.json'), path.join(e.XDG_CONFIG_HOME || path.join(h, '.config'), 'obsidian', 'obsidian.json'),
    path.join(h, '.var', 'app', 'md.obsidian.Obsidian', 'config', 'obsidian', 'obsidian.json'), path.join(h, 'snap', 'obsidian', 'current', '.config', 'obsidian', 'obsidian.json')].filter(Boolean);
}
function varrerCofres() { // plano B: procura uma pasta com ".obsidian" nos lugares onde as pessoas guardam o cofre
  const h = os.homedir(), raizes = [h, path.join(h, 'Documents'), path.join(h, 'Documentos'), path.join(h, 'OneDrive'), path.join(h, 'OneDrive', 'Documents'), path.join(h, 'OneDrive', 'Documentos'), path.join(h, 'Desktop'), path.join(h, 'Obsidian')];
  const fila = [...new Set(raizes)].filter(ehPasta).map(r => [r, 0]), achados = [], fim = Date.now() + 4000;
  while (fila.length && Date.now() < fim) {
    const [d, p] = fila.shift(); let it; try { it = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    if (it.some(x => x.isDirectory() && x.name === '.obsidian')) { achados.push(d); continue; }
    if (p < 3) for (const x of it) if (x.isDirectory() && !/^(\.|node_modules$|appdata$|library$|\$)/i.test(x.name)) fila.push([path.join(d, x.name), p + 1]);
  }
  return achados;
}
function obsidianInstaladoWin() {
  if (process.platform !== 'win32') return false;
  const h = os.homedir(), e = process.env;
  const cands = [
    path.join(e.LOCALAPPDATA || path.join(h, 'AppData', 'Local'), 'Programs', 'Obsidian', 'Obsidian.exe'),
    path.join(e.LOCALAPPDATA || path.join(h, 'AppData', 'Local'), 'Obsidian', 'Obsidian.exe'),
    path.join(e.ProgramFiles || 'C:\\Program Files', 'Obsidian', 'Obsidian.exe'),
  ];
  return cands.some(p => { try { return fs.existsSync(p); } catch { return false; } });
}
function criarCofreInicialWin() {
  if (process.platform !== 'win32') return null;
  try {
    const h = os.homedir(), e = process.env;
    const docs = ehPasta(path.join(h, 'Documents')) ? path.join(h, 'Documents') : (ehPasta(path.join(h, 'Documentos')) ? path.join(h, 'Documentos') : h);
    const vault = path.join(docs, 'Furana Vault');
    fs.mkdirSync(path.join(vault, '.obsidian'), { recursive: true });
    fs.mkdirSync(path.join(vault, PASTA, 'Notas'), { recursive: true });
    const cfgDir = path.join(e.APPDATA || path.join(h, 'AppData', 'Roaming'), 'obsidian');
    const cfgFile = path.join(cfgDir, 'obsidian.json');
    fs.mkdirSync(cfgDir, { recursive: true });
    const j = lerJson(cfgFile) || { vaults: {} };
    if (!j.vaults || typeof j.vaults !== 'object') j.vaults = {};
    const jaTem = Object.values(j.vaults).some(x => x?.path && path.resolve(x.path).toLowerCase() === path.resolve(vault).toLowerCase());
    if (!jaTem) {
      j.vaults['furana01'] = { path: vault, ts: Date.now(), open: true };
      fs.writeFileSync(cfgFile, JSON.stringify(j));
    }
    return vault;
  } catch { return null; }
}
function descobrir() {
  const v = (process.env.OBSIDIAN_VAULT || '').trim();
  if (/^(off|nao|não|0|false|desligado)$/i.test(v)) return { cofre: null, origem: 'desligado' };
  if (v) return ehPasta(v) ? { cofre: v, origem: 'configurado' } : { cofre: null, origem: 'configurado', erro: `A pasta indicada em OBSIDIAN_VAULT não existe: ${v}` };
  const lista = [];
  for (const f of configsDoObsidian()) { const j = lerJson(f); for (const x of Object.values(j?.vaults || {})) if (x?.path && ehPasta(x.path)) lista.push(x); }
  lista.sort((a, b) => (b.open ? 1 : 0) - (a.open ? 1 : 0) || (b.ts || 0) - (a.ts || 0)); // o aberto agora, senão o usado por último
  if (lista[0]) return { cofre: lista[0].path, origem: 'obsidian.json' };
  const v2 = varrerCofres()[0];
  if (v2) return { cofre: v2, origem: 'varredura' };
  if (obsidianInstaladoWin()) {
    const v3 = criarCofreInicialWin();
    if (v3) return { cofre: v3, origem: 'auto-criado' };
  }
  return { cofre: null, origem: 'nenhum' };
}
function conectar() {
  const r = descobrir(); cofre = r.cofre; origem = r.origem; erro = r.erro || ''; erroEscrita = '';
  if (cofre) { try { fs.mkdirSync(path.join(cofre, PASTA, 'Notas'), { recursive: true }); } catch (e) { erro = `Não consegui escrever no cofre (${cofre}): ${e.message}`; } console.log(`Obsidian conectado: ${cofre} (${origem})`); }
  else console.log('Obsidian: ' + (erro || (origem === 'desligado' ? 'desligado.' : 'nenhum cofre encontrado (menu Furana → Escolher cofre do Obsidian).')));
  return !!cofre && !erro;
}
const estado = () => ({ conectado: !!cofre && !erro, cofre: cofre ? path.basename(cofre) : '', caminho: cofre || '', pasta: PASTA, origem, erro: erro || erroEscrita });

// ---------- arquivos de nota ----------
const seguro = t => { // nome de arquivo aceito pelo Obsidian e pelo Windows
  let s = String(t || '').replace(/[\\/:*?"<>|#^\[\]]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, 80);
  if (!s) s = 'Sem título'; if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s)) s += '_'; return s;
};
function lerNota(f) {
  const t = fs.readFileSync(f, 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---(?:\n|$)([\s\S]*)$/.exec(t), fm = m ? m[1] : '', corpo = (m ? m[2] : t).replace(/\n$/, '');
  return { id: /^furana_id:\s*(\S+)\s*$/m.exec(fm)?.[1] || null, fm, corpo, mtime: fs.statSync(f).mtimeMs };
}
const montar = (fm, id, corpo) => { // preserva o frontmatter do usuário (tags etc.) e garante o furana_id
  const linhas = fm ? fm.split('\n').filter(l => !/^furana_id:/.test(l)) : [];
  return `---\n${[`furana_id: ${id}`, ...linhas].join('\n')}\n---\n${corpo}\n`;
};
const escreverSe = (f, conteudo) => { let a = null; try { a = fs.readFileSync(f, 'utf8'); } catch {} if (a !== conteudo) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, conteudo); } };
const listarNotas = dir => { let n = []; try { n = fs.readdirSync(dir).filter(x => /\.md$/i.test(x)); } catch {} return n.map(nome => { try { return { nome, f: path.join(dir, nome), ...lerNota(path.join(dir, nome)) }; } catch { return null; } }).filter(Boolean); };

// Furana → Obsidian
function espelharNotas(d, raiz) {
  const dir = path.join(raiz, 'Notas'), exist = listarNotas(dir), notas = d.notas || [];
  const porId = new Map(exist.filter(x => x.id).map(x => [x.id, x])), dono = new Map(exist.map(x => [x.nome.toLowerCase(), x]));
  for (const n of notas) {
    const base = seguro(n.titulo), texto = String(n.texto ?? ''), em = +n.em || 0;
    let atual = porId.get(n.id), nome = base + '.md';
    const ocupante = dono.get(nome.toLowerCase());
    if (atual) {
      if (atual.nome.toLowerCase() !== nome.toLowerCase()) { // título mudou na Furana: renomeia o arquivo
        if (ocupante) nome = `${base} (${n.id}).md`;
        if (atual.nome !== nome) { fs.renameSync(atual.f, path.join(dir, nome)); dono.delete(atual.nome.toLowerCase()); atual = { ...atual, nome, f: path.join(dir, nome) }; dono.set(nome.toLowerCase(), atual); }
      }
    } else if (ocupante) {
      if (!ocupante.id && ocupante.corpo === texto) atual = ocupante; // arquivo seu, sem id, com o mesmo texto: adota
      else nome = `${base} (${n.id}).md`;
    }
    const f = path.join(dir, nome);
    if (!atual) { escreverSe(f, montar('', n.id, texto)); dono.set(nome.toLowerCase(), { nome, id: n.id }); continue; }
    if (atual.corpo !== texto && em >= atual.mtime - TOLERANCIA) escreverSe(atual.f, montar(atual.fm, n.id, texto)); // a edição mais nova vence
    else if (!atual.id) escreverSe(atual.f, montar(atual.fm, n.id, atual.corpo));                                       // só marca o id
  }
  // notas excluídas na Furana: o arquivo vai para Furana/Excluídas (nunca é apagado)
  const apagadas = new Set(d.notasApagadas || []), ex = path.join(raiz, 'Excluídas');
  for (const x of exist) if (x.id && apagadas.has(x.id) && !notas.some(n => n.id === x.id) && fs.existsSync(x.f)) {
    fs.mkdirSync(ex, { recursive: true }); let dest = path.join(ex, x.nome); if (fs.existsSync(dest)) dest = path.join(ex, `${path.basename(x.nome, '.md')} (${Date.now()}).md`);
    fs.renameSync(x.f, dest);
  }
}

// Obsidian → Furana (o navegador consulta isto e funde com as notas dele)
const lerNotasDoCofre = () => cofre && !erro ? listarNotas(path.join(cofre, PASTA, 'Notas')).map(x => ({ id: x.id, nome: x.nome.replace(/\.md$/i, ''), texto: x.corpo, mtime: x.mtime })) : [];

// ---------- tarefas, agenda e mapas (só ida) ----------
const AVISO = '<!-- Gerado pela Furana. Edite na Furana: este arquivo é reescrito a cada mudança. -->\n';
const ICONE = { alta: '⏫', media: '🔼', baixa: '🔽' };
function mdTarefas(d) {
  const t = d.tarefas || [], sec = (nome, st) => { const l = t.filter(x => x.status === st); return l.length ? `## ${nome}\n\n${l.map(x => `- [${st === 'feito' ? 'x' : ' '}] ${x.titulo}${x.prazo ? ` 📅 ${x.prazo}` : ''}${ICONE[x.prioridade] ? ' ' + ICONE[x.prioridade] : ''}`).join('\n')}\n\n` : ''; };
  return `${AVISO}# Tarefas\n\n${t.length ? sec('A fazer', 'fazer') + sec('Em andamento', 'andando') + sec('Feito', 'feito') : '_Nenhuma tarefa._\n'}`;
}
function mdAgenda(d) {
  const corte = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 16), cal = Object.fromEntries((d.calendarios || []).map(c => [c.id, c.nome]));
  const ev = (d.eventos || []).filter(e => e.inicio && String(e.fim || e.inicio) >= corte).sort((a, b) => a.inicio.localeCompare(b.inicio)).slice(0, 300);
  const dias = new Map(); for (const e of ev) { const k = e.inicio.slice(0, 10); (dias.get(k) || dias.set(k, []).get(k)).push(e); }
  const sem = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  return `${AVISO}# Agenda\n\n` + ([...dias].map(([k, l]) => `## ${k} (${sem[new Date(k + 'T12:00').getDay()]})\n\n${l.map(e => `- ${e.dia ? 'dia inteiro' : `${e.inicio.slice(11, 16)}–${String(e.fim || e.inicio).slice(11, 16)}`} **${e.titulo}**${cal[e.cal] ? ` · ${cal[e.cal]}` : ''}${e.local ? ` · ${e.local}` : ''}`).join('\n')}\n`).join('\n') || '_Nada marcado._\n');
}
function mdMapa(m, d) {
  const notas = new Map((d?.notas || []).map(n => [n.id, n]));
  const ramo = (n, p) => {
    const ind = '  '.repeat(p);
    let s = `${ind}- ${String(n.t ?? '').replace(/\n/g, ' ')}\n`;
    if (n.texto) for (const l of String(n.texto).split('\n')) s += `${ind}  ${l}\n`;           // conteúdo do nó
    if (n.nota && notas.get(n.nota)) s += `${ind}  → [[${notas.get(n.nota).titulo}]]\n`;       // nota vinculada
    const anexos = (n.midia || []).length + (notas.get(n.nota)?.midia || []).length;
    if (anexos) s += `${ind}  _(${anexos} anexo${anexos > 1 ? 's' : ''} no app)_\n`;
    return s + (n.f || []).map(c => ramo(c, p + 1)).join('');
  };
  return `${AVISO}# ${m.raiz?.t || 'Mapa mental'}\n\n${(m.raiz?.f || []).map(c => ramo(c, 0)).join('')}`;
}
function espelharMapas(d, raiz) {
  const usados = new Set();
  for (const m of d.mapas || []) {
    let nome = seguro(m.raiz?.t) + '.md'; if (usados.has(nome.toLowerCase())) nome = `${seguro(m.raiz?.t)} (${m.id}).md`; usados.add(nome.toLowerCase());
    escreverSe(path.join(raiz, 'Mapas', nome), mdMapa(m, d));
  }
}

function espelhar(d) {
  if (!cofre || erro || !d) return;
  try {
    const raiz = path.join(cofre, PASTA); fs.mkdirSync(raiz, { recursive: true });
    espelharNotas(d, raiz); escreverSe(path.join(raiz, 'Tarefas.md'), mdTarefas(d)); escreverSe(path.join(raiz, 'Agenda.md'), mdAgenda(d)); espelharMapas(d, raiz);
    erroEscrita = '';
  } catch (e) { const m = `Falha ao gravar no cofre: ${e.message}`; if (m !== erroEscrita) console.log('⚠ Obsidian:', m); erroEscrita = m; throw e; }
}

// frase para o assistente (quando o pedido fala de notas/Obsidian): ele pesquisa o cofre com as ferramentas dele
const contexto = texto => cofre && !erro && /obsidian|cofre|vault|nota|anot|lembr|escrev|escrito|document/i.test(texto)
  ? `[Obsidian conectado. Cofre do usuário: "${cofre}". Para achar algo que ele anotou, procure (grep/glob/read) nesse cofre. Notas criadas pela Furana ficam em "${PASTA}/Notas". Para criar ou acrescentar nota, use o bloco ui "nota": a tela grava no Obsidian sozinha.]` : '';

conectar();
module.exports = { conectar, estado, espelhar, lerNotasDoCofre, contexto, seguro, cofre: () => cofre, PASTA };
