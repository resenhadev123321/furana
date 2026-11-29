// Furana — gerenciador central de modelos.
// Classifica a tarefa, escolhe o modelo mais adequado, aplica fallback,
// respeita bloqueios e preferência manual, e registra custo/tokens por uso.
'use strict';

const crypto = require('crypto');

// Notas de 0 a 5. `custo` alto = mais barato. Valores de custo são estimativas
// por 1k tokens; o custo real devolvido pelo OpenCode tem prioridade.
const CATALOGO = {
  'google/gemini-3.5-flash-lite': {
    nome: 'Gemini 3.5 Flash Lite', familia: 'google', capacidades: { raciocinio: 3, velocidade: 5, custo: 4, codigo: 3, analise: 3, visao: 5, contexto: 4 },
    custoPor1k: 0.0002, contexto: 1000000, gratis: false, tags: ['rapido', 'visao', 'conversa'],
  },
  'opencode/deepseek-v4.1-flash-free': {
    nome: 'DeepSeek V4.1 Flash Free', familia: 'opencode', capacidades: { raciocinio: 5, velocidade: 4, custo: 5, codigo: 5, analise: 5, visao: 0, contexto: 4 },
    custoPor1k: 0, contexto: 128000, gratis: true, tags: ['codigo', 'raciocinio', 'gratis'],
  },
  'opencode-go/mimo-v2.6-flash': {
    nome: 'Mimo v2.6 Flash', familia: 'opencode-go', capacidades: { raciocinio: 4, velocidade: 5, custo: 4, codigo: 4, analise: 4, visao: 3, contexto: 4 },
    custoPor1k: 0.0004, contexto: 256000, gratis: false, tags: ['equilibrado', 'rapido'],
  },
  'opencode/beam-free': {
    nome: 'Beam Free', familia: 'opencode', capacidades: { raciocinio: 3, velocidade: 4, custo: 5, codigo: 3, analise: 3, visao: 4, contexto: 3 },
    custoPor1k: 0, contexto: 128000, gratis: true, tags: ['gratis', 'visao'],
  },
  'opencode/nemotron-3.5-super-vl-free': {
    nome: 'Nemotron 3.5 Super VL Free', familia: 'opencode', capacidades: { raciocinio: 3, velocidade: 3, custo: 5, codigo: 2, analise: 3, visao: 5, contexto: 4 },
    custoPor1k: 0, contexto: 128000, gratis: true, tags: ['visao', 'gratis'],
  },
};

const PESOS = {
  conversa: { velocidade: 0.4, custo: 0.3, raciocinio: 0.2, contexto: 0.1 },
  simples: { custo: 0.5, velocidade: 0.4, raciocinio: 0.1 },
  codigo: { codigo: 0.4, raciocinio: 0.3, contexto: 0.1, velocidade: 0.1, custo: 0.1 },
  pesquisa: { analise: 0.3, raciocinio: 0.25, contexto: 0.2, velocidade: 0.15, custo: 0.1 },
  dados: { analise: 0.4, codigo: 0.2, contexto: 0.2, raciocinio: 0.1, custo: 0.1 },
  visao: { visao: 0.6, analise: 0.2, velocidade: 0.1, custo: 0.1 },
  plano: { raciocinio: 0.4, contexto: 0.3, analise: 0.2, custo: 0.1 },
  arquivos: { codigo: 0.25, velocidade: 0.25, custo: 0.25, contexto: 0.15, raciocinio: 0.1 },
  automacao: { codigo: 0.35, raciocinio: 0.25, velocidade: 0.2, custo: 0.2 },
};

const REGRAS_TAREFA = [
  ['visao', /\b(imagem|foto|câmera|camera|tela|screenshot|captura|visão|visao|multimodal)\b/i],
  ['codigo', /\b(código|codigo|programar|programação|programacao|bug|refatorar|função|funcao|implementar|compilar|teste|testes|api|backend|frontend|typescript|javascript|python|java|git|deploy|repositório|repositorio|erro no código|erro no codigo)\b/i],
  ['pesquisa', /\b(pesquisar|pesquise|buscar na internet|busque na internet|notícias|noticias|fontes|artigo|site|web|quem é|quem e|o que é|o que e|comparar preços|comparar precos|documentação|documentacao)\b/i],
  ['dados', /\b(analisar dados|análise de dados|analise de dados|planilha|csv|gráfico|grafico|estatística|estatistica|métricas|metricas|previsão|previsao|tendência|tendencia|dashboard|relatório|relatorio)\b/i],
  ['arquivos', /\b(arquivos?|pastas?|renomear|mover|organizar|copiar|backup|documentos?|pdf|zip)\b/i],
  ['plano', /\b(planejar|planejamento|roadmap|cronograma|estratégia|estrategia|dividir em tarefas|quebrar em etapas|projeto|objetivo)\b/i],
  ['automacao', /\b(automatizar|automação|automacao|script|agendar|rotina|abrir programa|controlar o pc|mouse|teclado)\b/i],
];

function classificarTarefa(texto = '') {
  const t = String(texto || '').trim();
  if (!t) return 'conversa';
  for (const [tipo, re] of REGRAS_TAREFA) if (re.test(t)) return tipo;
  const palavras = t.split(/\s+/).length;
  if (palavras <= 5) return 'simples';
  return 'conversa';
}

function normalizarBloqueios(bloqueios) {
  const mapa = new Map();
  if (!bloqueios) return mapa;
  if (bloqueios instanceof Map) {
    for (const [k, v] of bloqueios) mapa.set(k, Number(v) || 0);
  } else if (bloqueios instanceof Set) {
    for (const k of bloqueios) mapa.set(k, Infinity);
  } else if (typeof bloqueios === 'object') {
    for (const [k, v] of Object.entries(bloqueios)) mapa.set(k, typeof v === 'boolean' ? (v ? Infinity : 0) : Number(v) || 0);
  }
  return mapa;
}

function criarModelos({ armazem, barramento, agora = () => Date.now(), catalogo = CATALOGO } = {}) {
  const ARQ = 'modelos.json';
  const estado = armazem.ler(ARQ, () => ({
    v: 1,
    preferencias: {},
    bloqueios: {},
    uso: { total: { chamadas: 0, tokens: 0, custo: 0, ms: 0, falhas: 0 }, porDia: {}, porModelo: {}, porTipo: {}, recentes: [] },
    criadoEm: agora(),
    atualizadoEm: agora(),
  }));
  estado.v ||= 1;
  estado.preferencias ||= {};
  estado.bloqueios ||= {};
  estado.uso ||= { total: { chamadas: 0, tokens: 0, custo: 0, ms: 0, falhas: 0 }, porDia: {}, porModelo: {}, porTipo: {}, recentes: [] };
  estado.uso.total ||= { chamadas: 0, tokens: 0, custo: 0, ms: 0, falhas: 0 };
  estado.uso.recentes ||= [];

  function salvar() {
    estado.atualizadoEm = agora();
    armazem.gravar(ARQ, estado);
  }

  function info(id) {
    const c = catalogo[id];
    return {
      id,
      nome: c?.nome || id.split('/').slice(1).join('/') || id,
      familia: c?.familia || id.split('/')[0] || '',
      capacidades: c?.capacidades || { raciocinio: 3, velocidade: 3, custo: 3, codigo: 3, analise: 3, visao: 0, contexto: 3 },
      custoPor1k: Number(c?.custoPor1k) || 0,
      contexto: Number(c?.contexto) || 0,
      gratis: !!c?.gratis,
      tags: c?.tags || [],
    };
  }

  function registrarCatalogo(extra = []) {
    // Modelos descobertos no OpenCode entram com capacidade neutra até haver dados.
    for (const m of extra) {
      const id = typeof m === 'string' ? m : m?.id || m?.modelID || m?.name;
      if (!id || catalogo[id]) continue;
      catalogo[id] = {
        nome: m?.name || m?.nome || info(id).nome, familia: id.split('/')[0],
        capacidades: { raciocinio: 3, velocidade: 3, custo: 3, codigo: 3, analise: 3, visao: m?.capabilities?.vision ? 4 : 0, contexto: 3 },
        custoPor1k: 0, contexto: Number(m?.limit?.context) || 0, gratis: false, tags: [],
      };
    }
  }

  function bloqueado(id, bloqueiosExternos) {
    const agoraMs = agora();
    const proprio = Number(estado.bloqueios[id] || 0);
    if (proprio > agoraMs) return true;
    const ext = normalizarBloqueios(bloqueiosExternos).get(id) || 0;
    return ext > agoraMs;
  }

  function pontuar(id, tipo, { visao = false, bloqueios, disponiveis } = {}) {
    if (disponiveis && !disponiveis.includes(id)) return null;
    if (bloqueado(id, bloqueios)) return null;
    const m = info(id);
    if (visao && m.capacidades.visao < 2) return null;
    const pesos = PESOS[tipo] || PESOS.conversa;
    let score = 0;
    for (const [cap, peso] of Object.entries(pesos)) score += (Number(m.capacidades[cap]) || 0) * peso;
    if (m.gratis) score += 0.08;
    return { ...m, score: Math.round(score * 1000) / 1000, tipo };
  }

  function avaliar({ tipo = 'conversa', visao = false, base, bloqueios, manual = null } = {}) {
    const lista = (base && base.length ? base : Object.keys(catalogo));
    const manualEfetivo = manual || estado.preferencias[tipo] || null;
    const vistos = new Set();
    const avaliados = [];
    for (const id of lista) {
      if (vistos.has(id)) continue;
      vistos.add(id);
      const a = pontuar(id, tipo, { visao, bloqueios, disponiveis: base && base.length ? base : null });
      if (a) avaliados.push(a);
    }
    avaliados.sort((x, y) => y.score - x.score);
    if (manualEfetivo && avaliados.some(a => a.id === manualEfetivo)) {
      const i = avaliados.findIndex(a => a.id === manualEfetivo);
      avaliados.unshift(avaliados.splice(i, 1)[0]);
      avaliados[0].motivo = 'Escolha manual';
    } else {
      for (const a of avaliados) {
        const caps = Object.entries(PESOS[tipo] || PESOS.conversa).sort((x, y) => y[1] - x[1]).slice(0, 2).map(([c]) => c);
        a.motivo = `Melhor para ${tipo}: ${caps.join(' + ')}`;
      }
    }
    return avaliados;
  }

  function ordenarIds(opcoes = {}) {
    return avaliar(opcoes).map(a => a.id);
  }

  function selecionar(tipo = 'conversa', opcoes = {}) {
    const lista = avaliar({ ...opcoes, tipo });
    return { escolhido: lista[0] || null, alternativas: lista.slice(1), tipo };
  }

  function preferir(tipo, modelo) {
    if (!tipo) return estado.preferencias;
    if (!modelo) delete estado.preferencias[tipo];
    else estado.preferencias[tipo] = String(modelo);
    salvar();
    try { barramento?.emitir('modelo:preferencia', { tipo, modelo: modelo || null }); } catch {}
    return { ...estado.preferencias };
  }

  function registrarUso({ modelo, tipo = 'conversa', tokens = 0, custo = 0, ms = 0, sucesso = true, agente = '', projetoId = null, execucaoId = null } = {}) {
    const m = info(modelo || '');
    const custoFinal = Number(custo) > 0 ? Number(custo) : (m.gratis ? 0 : (Number(tokens) / 1000) * m.custoPor1k);
    const dia = new Date(agora()).toISOString().slice(0, 10);
    const total = estado.uso.total;
    total.chamadas++; total.tokens += Number(tokens) || 0; total.custo += custoFinal || 0; total.ms += Number(ms) || 0;
    if (!sucesso) total.falhas++;
    const acumular = (obj, chave, base = {}) => {
      obj[chave] ||= { chamadas: 0, tokens: 0, custo: 0, ms: 0, falhas: 0, ...base };
      const x = obj[chave];
      x.chamadas++; x.tokens += Number(tokens) || 0; x.custo += custoFinal || 0; x.ms += Number(ms) || 0;
      if (!sucesso) x.falhas++;
    };
    acumular(estado.uso.porDia, dia);
    acumular(estado.uso.porModelo, modelo || '(padrão)');
    acumular(estado.uso.porTipo, tipo);
    estado.uso.recentes.unshift({ em: agora(), modelo: modelo || '', tipo, tokens: Number(tokens) || 0, custo: custoFinal || 0, ms: Number(ms) || 0, sucesso, agente, projetoId, execucaoId });
    estado.uso.recentes = estado.uso.recentes.slice(0, 500);
    salvar();
    return { custo: custoFinal, dia };
  }

  function estatisticas({ dias = 30 } = {}) {
    const limite = agora() - dias * 864e5;
    const recentes = estado.uso.recentes.filter(r => r.em >= limite);
    const soma = (lista, campo) => lista.reduce((s, r) => s + (Number(r[campo]) || 0), 0);
    const porModelo = {};
    for (const r of recentes) {
      const k = r.modelo || '(padrão)';
      porModelo[k] ||= { chamadas: 0, tokens: 0, custo: 0, falhas: 0 };
      porModelo[k].chamadas++; porModelo[k].tokens += r.tokens; porModelo[k].custo += r.custo;
      if (!r.sucesso) porModelo[k].falhas++;
    }
    return {
      periodoDias: dias,
      total: estado.uso.total,
      recentes: { chamadas: recentes.length, tokens: soma(recentes, 'tokens'), custo: soma(recentes, 'custo'), falhas: recentes.filter(r => !r.sucesso).length },
      porModelo,
      porTipo: estado.uso.porTipo,
      porDia: Object.fromEntries(Object.entries(estado.uso.porDia).filter(([d]) => new Date(d + 'T00:00:00').getTime() >= limite)),
      ultimos: recentes.slice(0, 50),
    };
  }

  function bloquear(modelo, ms = 30 * 60 * 1000) {
    estado.bloqueios[modelo] = agora() + ms;
    salvar();
    return { modelo, ate: estado.bloqueios[modelo] };
  }

  function desbloquear(modelo) {
    delete estado.bloqueios[modelo];
    salvar();
    return { ok: true };
  }

  function listar({ visao = false, tipo = 'conversa', bloqueios } = {}) {
    return Object.keys(catalogo).map(id => {
      const a = pontuar(id, tipo, { visao, bloqueios });
      const m = info(id);
      return { ...m, disponivel: !!a, score: a?.score || 0, bloqueadoAte: Number(estado.bloqueios[id]) || 0, preferido: estado.preferencias[tipo] === id };
    }).sort((a, b) => b.score - a.score);
  }

  function resumo() {
    return {
      totalModelos: Object.keys(catalogo).length,
      preferencias: { ...estado.preferencias },
      bloqueios: Object.fromEntries(Object.entries(estado.bloqueios).filter(([, v]) => v > agora())),
      usoTotal: estado.uso.total,
      catalogo: listar({}),
    };
  }

  return {
    CATALOGO: catalogo,
    classificarTarefa,
    registrarCatalogo,
    avaliar,
    ordenarIds,
    selecionar,
    preferir,
    preferencias: () => ({ ...estado.preferencias }),
    registrarUso,
    estatisticas,
    bloquear,
    desbloquear,
    listar,
    info,
    resumo,
    estado,
    novoId: () => 'uso_' + crypto.randomBytes(4).toString('hex'),
  };
}

module.exports = { criarModelos, classificarTarefa, CATALOGO, PESOS };
