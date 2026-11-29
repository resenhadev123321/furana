// Furana — memória avançada.
// Categorias, busca lexical TF-IDF, embeddings opcionais (Gemini), deduplicação,
// atualização, retenção e contexto para o chat. Não substitui a sessão do OpenCode.
'use strict';

const crypto = require('crypto');

const CATEGORIAS = {
  curto: { nome: 'Curto prazo', dias: 7, importancia: 0.3 },
  longo: { nome: 'Longo prazo', dias: null, importancia: 0.6 },
  projeto: { nome: 'Projetos', dias: null, importancia: 0.7 },
  preferencia: { nome: 'Preferências', dias: null, importancia: 0.8 },
  decisao: { nome: 'Decisões', dias: null, importancia: 0.8 },
  contexto: { nome: 'Contexto', dias: 60, importancia: 0.4 },
};

const STOP = new Set(('a o e de da do das dos em um uma uns umas para por com que se na no nas nos ao aos as os ' +
  'meu minha meus minhas seu sua seus suas eu voce você ele ela eles elas isso isto aquilo como mais mas ou ja já ' +
  'muito bem ser é e foi sao são tem ter há ha the and of to in is it for on with this that').split(/\s+/));

const RE_LEMBRAR = /\b(lembre[- ]se|memorize|guarde|anote|não esqueça|nao esqueca|salve isso|registre isso|tenha em mente)\b/i;
const RE_PREFERENCIA = /\b(prefiro|preferência|preferencia|gosto|não gosto|nao gosto|sempre faço|sempre faco|nunca faço|nunca faco|meu estilo|minha forma)\b/i;
const RE_DECISAO = /\b(decidi|decidimos|ficou definido|vamos usar|vamos adotar|a decisão é|a decisao e|escolhi)\b/i;
const RE_SAUDACAO = /^(oi|olá|ola|bom dia|boa tarde|boa noite|e aí|e ai|tudo bem|obrigado|obrigada|valeu|ok|certo|beleza)[.!?]*$/i;

function normalizar(t) {
  return String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function tokenizar(t) {
  const brutos = normalizar(t).replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  const saida = [];
  for (let p of brutos) {
    if (p.length < 2 || STOP.has(p)) continue;
    if (p.length > 5 && p.endsWith('mente')) p = p.slice(0, -5);
    else if (p.length > 5 && p.endsWith('coes')) p = p.slice(0, -4) + 'cao';
    else if (p.length > 4 && p.endsWith('s')) p = p.slice(0, -1);
    saida.push(p);
  }
  return saida;
}

function cosseno(a, b) {
  if (!a || !b || !a.size || !b.size) return 0;
  let ponto = 0, na = 0, nb = 0;
  for (const v of a.values()) na += v * v;
  for (const v of b.values()) nb += v * v;
  const menor = a.size <= b.size ? a : b, maior = menor === a ? b : a;
  for (const [k, v] of menor) { const w = maior.get(k); if (w) ponto += v * w; }
  return na && nb ? ponto / Math.sqrt(na * nb) : 0;
}

function cossenoVetores(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || !a.length || a.length !== b.length) return 0;
  let ponto = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { ponto += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? ponto / Math.sqrt(na * nb) : 0;
}

function hashTexto(texto, categoria, projetoId) {
  return crypto.createHash('sha256').update(`${normalizar(texto)}|${categoria}|${projetoId || ''}`).digest('hex');
}

function limitar(t, n) {
  t = String(t ?? '').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}

function criarMemoria({ armazem, barramento, seguranca, agora = () => Date.now(), embedFn = null, embedModelo = '' } = {}) {
  const ARQ = 'memoria.json';
  const estado = armazem.ler(ARQ, () => ({
    v: 1,
    itens: [],
    embeddings: { modelo: embedModelo || '', dimensao: 0, vetores: {} },
    meta: { inseridos: 0, duplicados: 0, atualizados: 0, redundancias: 0, ultimaRetencao: 0 },
    config: { retencaoCurtoDias: 7, retencaoContextoDias: 60, maxItens: 5000, embeddings: 'auto' },
    criadoEm: agora(),
    atualizadoEm: agora(),
  }));
  estado.v ||= 1;
  estado.itens ||= [];
  estado.embeddings ||= { modelo: embedModelo || '', dimensao: 0, vetores: {} };
  estado.embeddings.vetores ||= {};
  estado.meta ||= { inseridos: 0, duplicados: 0, atualizados: 0, redundancias: 0, ultimaRetencao: 0 };
  estado.config = { retencaoCurtoDias: 7, retencaoContextoDias: 60, maxItens: 5000, embeddings: 'auto', ...estado.config };

  let embedAtual = embedFn;
  let modeloAtual = embedModelo || estado.embeddings.modelo || '';
  let dimensaoAtual = estado.embeddings.dimensao || 0;
  const cacheTokens = new Map();
  const filaEmbeddings = [];
  let processandoEmbeddings = false;
  let salvarAcessosT = null;
  let encerrado = false;

  function salvar() {
    estado.atualizadoEm = agora();
    armazem.gravar(ARQ, estado);
  }

  function agendarSalvarAcessos() {
    clearTimeout(salvarAcessosT);
    salvarAcessosT = setTimeout(() => { if (!encerrado) salvar(); }, 1500);
    salvarAcessosT.unref?.();
  }

  function tokensDe(item) {
    const chave = item.id + ':' + item.atualizadoEm;
    if (cacheTokens.has(chave)) return cacheTokens.get(chave);
    const tf = new Map();
    for (const t of tokenizar(`${item.titulo || ''} ${item.texto || ''} ${(item.tags || []).join(' ')}`)) tf.set(t, (tf.get(t) || 0) + 1);
    cacheTokens.set(chave, tf);
    if (cacheTokens.size > 6000) cacheTokens.clear();
    return tf;
  }

  function configurarEmbeddings(fn, modelo = '') {
    embedAtual = typeof fn === 'function' ? fn : null;
    if (modelo) modeloAtual = modelo;
    if (!embedAtual) { filaEmbeddings.length = 0; }
    return { ativo: !!embedAtual, modelo: modeloAtual };
  }

  function dimensaoCompativel(v) {
    return Array.isArray(v) && v.length > 0 && (!dimensaoAtual || v.length === dimensaoAtual);
  }

  function guardarVetor(id, vetor) {
    if (!dimensaoCompativel(vetor)) return false;
    if (!dimensaoAtual) { dimensaoAtual = vetor.length; estado.embeddings.dimensao = dimensaoAtual; }
    if (modeloAtual && estado.embeddings.modelo !== modeloAtual) {
      estado.embeddings.modelo = modeloAtual;
      estado.embeddings.vetores = {};
    }
    estado.embeddings.vetores[id] = vetor;
    const item = estado.itens.find(x => x.id === id);
    if (item) item.embedding = true;
    return true;
  }

  async function processarFila() {
    if (processandoEmbeddings || !embedAtual) return;
    processandoEmbeddings = true;
    try {
      while (filaEmbeddings.length && !encerrado) {
        const id = filaEmbeddings.shift();
        const item = estado.itens.find(x => x.id === id);
        if (!item || estado.embeddings.vetores[id]) continue;
        try {
          const vetor = await embedAtual(`${item.titulo || ''}\n${item.texto || ''}`, 'document');
          if (guardarVetor(id, vetor)) salvar();
        } catch {}
      }
    } finally {
      processandoEmbeddings = false;
    }
  }

  function agendarEmbedding(id) {
    if (!embedAtual || estado.config.embeddings === 'off') return;
    if (!filaEmbeddings.includes(id)) filaEmbeddings.push(id);
    setTimeout(processarFila, 50).unref?.();
  }

  function expirado(item) {
    return item.expiraEm && item.expiraEm <= agora();
  }

  function inserir(dados = {}) {
    const categoria = CATEGORIAS[dados.categoria] ? dados.categoria : 'contexto';
    const texto = seguranca ? seguranca.redigirTexto(limitar(dados.texto, 8000)) : limitar(dados.texto, 8000);
    const titulo = limitar(seguranca ? seguranca.redigirTexto(dados.titulo) : dados.titulo, 160);
    if (!texto && !titulo) return { erro: 'Memória vazia.' };
    const projetoId = dados.projetoId || null;
    const hash = hashTexto(texto || titulo, categoria, projetoId);
    const agoraMs = agora();

    const exato = estado.itens.find(i => i.hash === hash && !expirado(i));
    if (exato) {
      exato.atualizadoEm = agoraMs;
      exato.importancia = Math.max(exato.importancia || 0, Number(dados.importancia) || 0);
      exato.tags = [...new Set([...(exato.tags || []), ...(dados.tags || [])])];
      estado.meta.duplicados++;
      salvar();
      return { item: exato, duplicado: true };
    }

    // Quase-duplicata: mesma categoria/projeto e similaridade lexical alta.
    if (dados.deduplicar !== false && (texto || titulo).length > 40) {
      const candidatos = estado.itens.filter(i => i.categoria === categoria && (i.projetoId || null) === projetoId && !expirado(i));
      const alvo = new Map();
      for (const termo of tokenizar(`${titulo} ${texto}`)) alvo.set(termo, (alvo.get(termo) || 0) + 1);
      let melhor = null, melhorScore = 0;
      for (const i of candidatos.slice(-300)) {
        const s = cosseno(alvo, tokensDe(i));
        if (s > melhorScore) { melhor = i; melhorScore = s; }
      }
      if (melhor && melhorScore >= 0.92) {
        if ((texto || '').length > (melhor.texto || '').length) melhor.texto = texto;
        melhor.titulo = titulo || melhor.titulo;
        melhor.tags = [...new Set([...(melhor.tags || []), ...(dados.tags || [])])];
        melhor.importancia = Math.max(melhor.importancia || 0, Number(dados.importancia) || 0);
        melhor.atualizadoEm = agoraMs;
        melhor.hash = hash;
        estado.meta.redundancias++;
        estado.meta.atualizados++;
        salvar();
        agendarEmbedding(melhor.id);
        return { item: melhor, atualizado: true, similaridade: melhorScore };
      }
    }

    const base = CATEGORIAS[categoria];
    const dias = dados.retencaoDias != null ? Number(dados.retencaoDias)
      : categoria === 'curto' ? estado.config.retencaoCurtoDias
        : categoria === 'contexto' ? estado.config.retencaoContextoDias : base.dias;
    const item = {
      id: 'mem_' + crypto.randomBytes(6).toString('hex'),
      categoria,
      titulo: titulo || limitar(texto, 80),
      texto,
      tags: [...new Set((dados.tags || []).map(String).filter(Boolean))].slice(0, 20),
      projetoId,
      fonte: limitar(dados.fonte || 'furana', 120),
      importancia: Math.min(1, Math.max(0, Number(dados.importancia) || base.importancia)),
      criadoEm: agoraMs,
      atualizadoEm: agoraMs,
      ultimoAcesso: 0,
      acessos: 0,
      hash,
      expiraEm: dias ? agoraMs + dias * 864e5 : null,
      embedding: false,
    };
    estado.itens.push(item);
    estado.meta.inseridos++;
    aplicarRetencao();
    salvar();
    agendarEmbedding(item.id);
    try { barramento?.emitir('memoria:inserida', { id: item.id, categoria, projetoId }); } catch {}
    return { item };
  }

  function atualizar(id, campos = {}) {
    const item = estado.itens.find(i => i.id === id);
    if (!item) return { erro: 'Memória não encontrada.' };
    if (campos.categoria && CATEGORIAS[campos.categoria]) item.categoria = campos.categoria;
    if (campos.titulo != null) item.titulo = limitar(seguranca ? seguranca.redigirTexto(campos.titulo) : campos.titulo, 160);
    if (campos.texto != null) item.texto = seguranca ? seguranca.redigirTexto(limitar(campos.texto, 8000)) : limitar(campos.texto, 8000);
    if (campos.tags) item.tags = [...new Set(campos.tags.map(String).filter(Boolean))].slice(0, 20);
    if (campos.importancia != null) item.importancia = Math.min(1, Math.max(0, Number(campos.importancia) || 0));
    if (campos.expiraEm !== undefined) item.expiraEm = campos.expiraEm ? Number(campos.expiraEm) : null;
    item.atualizadoEm = agora();
    item.hash = hashTexto(item.texto || item.titulo, item.categoria, item.projetoId);
    estado.meta.atualizados++;
    delete estado.embeddings.vetores[item.id];
    item.embedding = false;
    salvar();
    agendarEmbedding(item.id);
    return { item };
  }

  function remover(id) {
    const i = estado.itens.findIndex(x => x.id === id);
    if (i < 0) return { erro: 'Memória não encontrada.' };
    const [item] = estado.itens.splice(i, 1);
    delete estado.embeddings.vetores[id];
    salvar();
    try { barramento?.emitir('memoria:removida', { id }); } catch {}
    return { ok: true, item };
  }

  function promover(id, categoria = 'longo') {
    return atualizar(id, { categoria, expiraEm: null, importancia: 0.75 });
  }

  function listar({ categoria = '', projetoId = null, limite = 50, offset = 0, incluirExpirados = false } = {}) {
    let lista = estado.itens;
    if (categoria) lista = lista.filter(i => i.categoria === categoria);
    if (projetoId) lista = lista.filter(i => i.projetoId === projetoId);
    if (!incluirExpirados) lista = lista.filter(i => !expirado(i));
    lista = [...lista].sort((a, b) => (b.atualizadoEm || 0) - (a.atualizadoEm || 0));
    return { total: lista.length, itens: lista.slice(offset, offset + limite) };
  }

  async function embeddingConsulta(q) {
    if (!embedAtual || estado.config.embeddings === 'off') return null;
    try {
      const v = await embedAtual(q, 'query');
      return dimensaoCompativel(v) ? v : null;
    } catch { return null; }
  }

  async function buscar(q, { categoria = '', projetoId = null, limite = 8, incluirCurto = true, incluirExpirados = false } = {}) {
    let base = estado.itens;
    if (categoria) base = base.filter(i => i.categoria === categoria);
    if (projetoId) base = base.filter(i => i.projetoId === projetoId);
    if (!incluirCurto) base = base.filter(i => i.categoria !== 'curto');
    if (!incluirExpirados) base = base.filter(i => !expirado(i));
    const consulta = String(q || '').trim();
    if (!consulta) {
      const lista = [...base].sort((a, b) => (b.importancia * 0.65 + Math.min(1, (b.atualizadoEm || 0) / agora()) * 0.35) - (a.importancia * 0.65 + Math.min(1, (a.atualizadoEm || 0) / agora()) * 0.35));
      return lista.slice(0, limite).map(item => ({ ...item, score: item.importancia, motivo: 'importância e recência' }));
    }

    const termos = tokenizar(consulta);
    const consultaTf = new Map();
    for (const t of termos) consultaTf.set(t, (consultaTf.get(t) || 0) + 1);
    const df = new Map();
    const docs = base.slice(-2000).map(item => ({ item, tf: tokensDe(item) }));
    for (const { tf } of docs) for (const t of tf.keys()) df.set(t, (df.get(t) || 0) + 1);
    const N = docs.length || 1;
    const idf = t => Math.log((N + 1) / ((df.get(t) || 0) + 1)) + 1;
    const qv = new Map();
    for (const [t, c] of consultaTf) qv.set(t, (1 + Math.log(c)) * idf(t));

    const vetorConsulta = await embeddingConsulta(consulta);
    const resultados = [];
    for (const { item, tf } of docs) {
      const dv = new Map();
      for (const [t, c] of tf) dv.set(t, (1 + Math.log(c)) * idf(t));
      const lexical = cosseno(qv, dv);
      let semantico = 0;
      const vetor = estado.embeddings.vetores[item.id];
      if (vetorConsulta && vetor) semantico = cossenoVetores(vetorConsulta, vetor);
      let score = vetorConsulta && semantico ? semantico * 0.65 + lexical * 0.35 : lexical;
      if (score <= 0) continue;
      score += (item.importancia || 0) * 0.12;
      if (projetoId && item.projetoId === projetoId) score += 0.08;
      if (item.categoria === 'preferencia' || item.categoria === 'decisao') score += 0.04;
      resultados.push({ ...item, score: Math.round(score * 10000) / 10000, motivo: vetorConsulta && semantico ? 'semântica + lexical' : 'lexical' });
    }
    resultados.sort((a, b) => b.score - a.score);
    const top = resultados.slice(0, limite);
    const agoraMs = agora();
    for (const item of top) {
      const original = estado.itens.find(i => i.id === item.id);
      if (original) { original.ultimoAcesso = agoraMs; original.acessos = (original.acessos || 0) + 1; }
    }
    if (top.length) agendarSalvarAcessos();
    return top;
  }

  async function contexto({ texto = '', projetoId = null, limite = 6, maxChars = 3500 } = {}) {
    const achados = await buscar(texto, { projetoId, limite, incluirCurto: true });
    if (!achados.length) return '';
    const linhas = ['[MEMÓRIA DA FURANA — recuperada por relevância]'];
    let total = 0;
    for (const m of achados) {
      const linha = `- [${m.categoria}] ${m.titulo}: ${limitar(m.texto, 700)}`;
      if (total + linha.length > maxChars) break;
      linhas.push(linha); total += linha.length;
    }
    return linhas.join('\n');
  }

  function registrarConversa({ texto = '', resposta = '', projetoId = null, modelo = '', agente = '' } = {}) {
    const pergunta = limitar(texto, 4000);
    if (!pergunta || pergunta.length < 3 || RE_SAUDACAO.test(pergunta)) return null;
    let categoria = 'curto';
    let importancia = 0.35;
    if (RE_LEMBRAR.test(pergunta)) { categoria = 'longo'; importancia = 0.9; }
    else if (RE_PREFERENCIA.test(pergunta)) { categoria = 'preferencia'; importancia = 0.85; }
    else if (RE_DECISAO.test(pergunta)) { categoria = 'decisao'; importancia = 0.85; }
    else if (projetoId) { categoria = 'projeto'; importancia = 0.6; }
    const textoMemoria = `Usuário: ${pergunta}\nFurana: ${limitar(resposta, 900)}`;
    return inserir({
      categoria,
      titulo: limitar(pergunta, 90),
      texto: textoMemoria,
      projetoId,
      fonte: `chat:${agente || 'furana'}${modelo ? ':' + modelo : ''}`,
      importancia,
      tags: projetoId ? ['projeto'] : [],
    });
  }

  function aplicarRetencao() {
    const agoraMs = agora();
    const antes = estado.itens.length;
    estado.itens = estado.itens.filter(i => {
      if (i.expiraEm && i.expiraEm <= agoraMs) return false;
      if (i.categoria === 'curto' && i.atualizadoEm < agoraMs - estado.config.retencaoCurtoDias * 864e5) return false;
      if (i.categoria === 'contexto' && i.atualizadoEm < agoraMs - estado.config.retencaoContextoDias * 864e5) return false;
      return true;
    });
    if (estado.itens.length > estado.config.maxItens) {
      // Remove primeiro curto/contexto mais antigos; preserva preferências/decisões.
      const removiveis = estado.itens.filter(i => ['curto', 'contexto'].includes(i.categoria)).sort((a, b) => (a.atualizadoEm || 0) - (b.atualizadoEm || 0));
      const excesso = estado.itens.length - estado.config.maxItens;
      const remover = new Set(removiveis.slice(0, excesso).map(i => i.id));
      estado.itens = estado.itens.filter(i => !remover.has(i.id));
      for (const id of remover) delete estado.embeddings.vetores[id];
    }
    const ids = new Set(estado.itens.map(i => i.id));
    for (const id of Object.keys(estado.embeddings.vetores)) if (!ids.has(id)) delete estado.embeddings.vetores[id];
    estado.meta.ultimaRetencao = agoraMs;
    if (antes !== estado.itens.length) salvar();
    return { removidos: antes - estado.itens.length, total: estado.itens.length };
  }

  function redundantes({ limite = 40 } = {}) {
    const itens = estado.itens.slice(-500);
    const pares = [];
    for (let i = 0; i < itens.length; i++) {
      for (let j = i + 1; j < itens.length; j++) {
        if (itens[i].categoria !== itens[j].categoria) continue;
        const s = cosseno(tokensDe(itens[i]), tokensDe(itens[j]));
        if (s >= 0.9) pares.push({ a: itens[i].id, b: itens[j].id, similaridade: Math.round(s * 1000) / 1000, tituloA: itens[i].titulo, tituloB: itens[j].titulo });
      }
    }
    return pares.sort((a, b) => b.similaridade - a.similaridade).slice(0, limite);
  }

  function estatisticas() {
    const porCategoria = {};
    for (const c of Object.keys(CATEGORIAS)) porCategoria[c] = estado.itens.filter(i => i.categoria === c).length;
    return {
      total: estado.itens.length,
      porCategoria,
      expirados: estado.itens.filter(expirado).length,
      embeddings: { ativo: !!embedAtual, modelo: modeloAtual, vetores: Object.keys(estado.embeddings.vetores).length, dimensao: dimensaoAtual },
      meta: { ...estado.meta },
      config: { ...estado.config },
      categorias: CATEGORIAS,
    };
  }

  function configurar(config = {}) {
    for (const k of ['retencaoCurtoDias', 'retencaoContextoDias', 'maxItens']) {
      if (config[k] != null) estado.config[k] = Math.max(1, Number(config[k]) || estado.config[k]);
    }
    if (config.embeddings === 'off' || config.embeddings === 'auto' || config.embeddings === 'on') estado.config.embeddings = config.embeddings;
    salvar();
    return { ...estado.config };
  }

  function encerrar() {
    encerrado = true;
    clearTimeout(salvarAcessosT);
    try { salvar(); } catch {}
  }

  return {
    CATEGORIAS,
    inserir,
    atualizar,
    remover,
    promover,
    listar,
    buscar,
    contexto,
    registrarConversa,
    aplicarRetencao,
    redundantes,
    estatisticas,
    configurar,
    configurarEmbeddings,
    encerrar,
    estado,
    normalizar,
    tokenizar,
  };
}

module.exports = { criarMemoria, CATEGORIAS, normalizar, tokenizar, cosseno };
