// Furana — política central de segurança, autonomia, aprovações e auditoria.
// Nenhum agente tem permissões irrestritas por padrão. Ações sensíveis exigem
// aprovação explícita; comunicações externas nunca são automáticas.
'use strict';

const crypto = require('crypto');

const NIVEIS = {
  1: { id: 1, nome: 'Observar e informar', descricao: 'Só lê e avisa. Não sugere ações nem prepara nada.' },
  2: { id: 2, nome: 'Analisar e sugerir', descricao: 'Analisa, explica e sugere soluções. Não prepara nem executa.' },
  3: { id: 3, nome: 'Preparar com autorização', descricao: 'Prepara ações e pede sua autorização antes de executar.' },
  4: { id: 4, nome: 'Executar autorizados', descricao: 'Executa apenas ações previamente autorizadas; o resto continua pedindo aprovação.' },
};

// Permissões mínimas por agente. `true` = permitido; ausente = negado.
const PERMISSOES_AGENTES = {
  coordenador: { ler: true, tarefas: true, memoria_escrever: true, modelo_trocar: true },
  validador: { ler: true, tarefas: true },
  plano: { ler: true, tarefas: true },
  dev: { ler: true, escrever: true, executar: true, rede: true, memoria_escrever: true },
  pesquisa: { ler: true, rede: true, memoria_escrever: true },
  dados: { ler: true, escrever: true, executar: true, rede: true, memoria_escrever: true },
  arquivos: { ler: true, escrever: true, memoria_escrever: true },
  problemas: { ler: true, executar: true, rede: true, memoria_escrever: true },
  automacao: { ler: true, executar: true, pc: true, memoria_escrever: true },
  // Usado apenas quando um agente especializado não está disponível no OpenCode:
  // as permissões continuam sendo as do agente solicitado, não as do "furana".
  furana: { ler: true, escrever: true, executar: true, rede: true, pc: true, externo: true },
};

const CAPACIDADES = {
  ler: ['ler'],
  escrever: ['escrever'],
  excluir: ['escrever'],
  executar: ['executar'],
  rede: ['rede'],
  pc: ['pc'],
  abrir_app: ['pc'],
  externo: ['externo'],
  memoria_escrever: ['memoria_escrever'],
  modelo_trocar: ['modelo_trocar'],
  orquestrar: ['tarefas'],
  clone_observar: ['ler'],
};

const SENSIVEIS = new Set(['externo', 'pc', 'abrir_app', 'excluir', 'credencial']);

const RE_SEGREDOS = [
  /\bsk-[A-Za-z0-9_-]{12,}\b/g,
  /\bAIza[0-9A-Za-z_-]{20,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /((?:senha|password|passwd|token|secret|api[_-]?key|chave)[^\S\r\n]*[:=][^\S\r\n]*["']?)([^\s"',;]{4,})/gi,
];

function redigirTexto(valor) {
  let t = String(valor ?? '');
  for (const re of RE_SEGREDOS) t = t.replace(re, (m, prefixo) => (prefixo && typeof prefixo === 'string' ? prefixo + '***' : '***'));
  return t;
}

function redigir(valor, profundidade = 0) {
  if (profundidade > 6) return '[profundo]';
  if (typeof valor === 'string') return redigirTexto(valor);
  if (Array.isArray(valor)) return valor.map(v => redigir(v, profundidade + 1));
  if (valor && typeof valor === 'object') {
    const saida = {};
    for (const [k, v] of Object.entries(valor)) {
      if (/^(senha|password|passwd|token|secret|apikey|api_key|authorization)$/i.test(k)) saida[k] = '***';
      else saida[k] = redigir(v, profundidade + 1);
    }
    return saida;
  }
  return valor;
}

function criarSeguranca({ armazem, barramento, agora = () => Date.now() }) {
  const ARQ = 'seguranca.json';
  const estado = armazem.ler(ARQ, () => ({
    v: 1,
    autonomia: 1,
    autoAutorizado: [],
    aprovacoes: [],
    token: crypto.randomBytes(24).toString('hex'),
    criadoEm: agora(),
    atualizadoEm: agora(),
  }));
  estado.v ||= 1;
  estado.aprovacoes ||= [];
  estado.autoAutorizado ||= [];
  estado.autonomia = Math.min(4, Math.max(1, Number(estado.autonomia) || 1));
  if (!estado.token) estado.token = crypto.randomBytes(24).toString('hex');

  // Cadeia de auditoria: continua a partir da última linha existente.
  let ultimoHash = '0'.repeat(64);
  try {
    const linhas = armazem.lerLinhas('auditoria.jsonl', 1);
    if (linhas[0]?.hash) ultimoHash = linhas[0].hash;
  } catch {}

  function salvar() {
    estado.atualizadoEm = agora();
    armazem.gravar(ARQ, estado);
  }

  function auditar({ ator = 'sistema', acao, recurso = '', resultado = 'ok', detalhes = {} }) {
    const base = {
      em: agora(),
      ator: redigirTexto(ator),
      acao: redigirTexto(acao),
      recurso: redigirTexto(typeof recurso === 'string' ? recurso : JSON.stringify(recurso)),
      resultado: redigirTexto(resultado),
      detalhes: redigir(detalhes),
      anterior: ultimoHash,
    };
    const hash = crypto.createHash('sha256').update(JSON.stringify(base)).digest('hex');
    const linha = { ...base, hash };
    ultimoHash = hash;
    armazem.anexar('auditoria.jsonl', linha);
    try { barramento?.emitir('auditoria', { acao: linha.acao, ator: linha.ator, resultado: linha.resultado }); } catch {}
    return linha;
  }

  function verificarAuditoria() {
    const linhas = armazem.lerLinhas('auditoria.jsonl', 100000);
    let anterior = '0'.repeat(64);
    for (let i = 0; i < linhas.length; i++) {
      const { hash, ...base } = linhas[i];
      const esperado = crypto.createHash('sha256').update(JSON.stringify(base)).digest('hex');
      if (base.anterior !== anterior || hash !== esperado) return { ok: false, total: linhas.length, quebradoEm: i, linha: linhas[i] };
      anterior = hash;
    }
    return { ok: true, total: linhas.length };
  }

  function permissoesDe(agente) {
    return PERMISSOES_AGENTES[agente] || {};
  }

  function avaliar({ agente, acao, recurso = {}, projetoId = null, contexto = 'usuario' }) {
    const perms = permissoesDe(agente);
    const necessarias = CAPACIDADES[acao] || [acao];
    const faltando = necessarias.filter(c => !perms[c]);
    const foraProjeto = recurso?.foraProjeto === true;
    const sensivel = SENSIVEIS.has(acao) || recurso?.sensivel === true ||
      (['escrever', 'executar'].includes(acao) && foraProjeto);
    const base = { agente, acao, sensivel, projetoId, permissoes: perms };

    if (faltando.length) {
      return { ...base, permitido: false, aprovacaoNecessaria: false, motivo: `O agente "${agente}" não tem permissão de ${faltando.join(', ')}.` };
    }

    // Contexto proativo: níveis baixos nunca executam nem escrevem.
    if (contexto === 'proativo' && estado.autonomia < 4 && ['executar', 'escrever', 'pc', 'externo', 'abrir_app'].includes(acao)) {
      return { ...base, permitido: false, aprovacaoNecessaria: false, motivo: 'A autonomia atual não permite ações proativas de execução.' };
    }

    if (!sensivel) return { ...base, permitido: true, aprovacaoNecessaria: false, motivo: '' };

    if (estado.autonomia < 3) {
      return { ...base, permitido: false, aprovacaoNecessaria: false, motivo: `Ação sensível exige autonomia 3 ou 4 (atual: ${estado.autonomia}).` };
    }

    // Comunicação externa em nome do usuário nunca é automática.
    const automatico = estado.autonomia === 4 && acao !== 'externo' && estado.autoAutorizado.includes(acao);
    if (automatico) return { ...base, permitido: true, aprovacaoNecessaria: false, automatico: true, motivo: 'Ação previamente autorizada para execução automática.' };

    return { ...base, permitido: false, aprovacaoNecessaria: true, motivo: 'Ação sensível: precisa da sua autorização.' };
  }

  function solicitarAprovacao({ acao, recurso = {}, agente = 'furana', projetoId = null, execucaoId = null, detalhes = {}, validadeMs = 30 * 60 * 1000 }) {
    if (estado.autonomia < 3) return { erro: 'A autonomia atual não permite preparar ações. Aumente para 3 ou 4.' };
    const agoraMs = agora();
    // Reaproveita pedido idêntico ainda pendente.
    const assinatura = JSON.stringify({ acao, agente, projetoId, execucaoId, recurso });
    const existente = estado.aprovacoes.find(a => a.status === 'pendente' && a.assinatura === assinatura && a.expiraEm > agoraMs);
    if (existente) return existente;
    const a = {
      id: 'apr_' + crypto.randomBytes(6).toString('hex'),
      assinatura,
      acao,
      recurso: redigir(recurso),
      agente,
      projetoId,
      execucaoId,
      detalhes: redigir(detalhes),
      status: 'pendente',
      criadoEm: agoraMs,
      expiraEm: agoraMs + validadeMs,
      decididoEm: null,
      decididoPor: '',
      motivo: '',
      usadoEm: null,
    };
    estado.aprovacoes.unshift(a);
    estado.aprovacoes = estado.aprovacoes.slice(0, 200);
    salvar();
    auditar({ ator: agente, acao: 'aprovacao:solicitar', recurso: a.id, detalhes: { acao, projetoId, execucaoId } });
    try { barramento?.emitir('aprovacao:pendente', { aprovacao: a }); } catch {}
    return a;
  }

  function decidirAprovacao(id, aprovado, por = 'usuário', motivo = '') {
    const a = estado.aprovacoes.find(x => x.id === id);
    if (!a) return { erro: 'Aprovação não encontrada.' };
    if (a.status !== 'pendente') return { erro: `Aprovação já ${a.status}.` };
    if (a.expiraEm <= agora()) { a.status = 'expirada'; salvar(); return { erro: 'Aprovação expirada.' }; }
    a.status = aprovado ? 'aprovada' : 'negada';
    a.decididoEm = agora();
    a.decididoPor = String(por || 'usuário');
    a.motivo = String(motivo || '');
    salvar();
    auditar({ ator: a.decididoPor, acao: aprovado ? 'aprovacao:aprovar' : 'aprovacao:negar', recurso: a.id, detalhes: { acao: a.acao, projetoId: a.projetoId } });
    try { barramento?.emitir('aprovacao:decidida', { aprovacao: a }); } catch {}
    return a;
  }

  function validarAprovacao(id, { acao, agente } = {}) {
    const a = estado.aprovacoes.find(x => x.id === id);
    if (!a) return { ok: false, motivo: 'Aprovação não encontrada.' };
    if (a.status !== 'aprovada') return { ok: false, motivo: `Aprovação ${a.status}.` };
    if (a.expiraEm <= agora()) { a.status = 'expirada'; salvar(); return { ok: false, motivo: 'Aprovação expirada.' }; }
    if (a.usadoEm) return { ok: false, motivo: 'Aprovação já utilizada.' };
    if (acao && a.acao !== acao) return { ok: false, motivo: 'Aprovação é para outra ação.' };
    if (agente && a.agente !== agente) return { ok: false, motivo: 'Aprovação é para outro agente.' };
    a.usadoEm = agora();
    a.status = 'utilizada';
    salvar();
    auditar({ ator: a.agente, acao: 'aprovacao:utilizar', recurso: a.id, detalhes: { acao: a.acao } });
    return { ok: true, aprovacao: a };
  }

  function listarAprovacoes({ status = '', limite = 50 } = {}) {
    const agoraMs = agora();
    let lista = estado.aprovacoes;
    if (status) lista = lista.filter(a => a.status === status);
    return lista.slice(0, limite).map(a => ({ ...a, expirada: a.expiraEm <= agoraMs && a.status === 'pendente' }));
  }

  function definirAutonomia(nivel) {
    const n = Math.min(4, Math.max(1, Number(nivel) || 1));
    const antes = estado.autonomia;
    estado.autonomia = n;
    salvar();
    auditar({ ator: 'usuário', acao: 'autonomia:definir', recurso: String(n), detalhes: { antes, depois: n } });
    try { barramento?.emitir('autonomia', { antes, agora: n }); } catch {}
    return nivelAtual();
  }

  function definirAutoAutorizado(lista) {
    estado.autoAutorizado = [...new Set((Array.isArray(lista) ? lista : []).map(String).filter(Boolean))];
    salvar();
    auditar({ ator: 'usuário', acao: 'autonomia:autoautorizar', recurso: estado.autoAutorizado.join(',') });
    return [...estado.autoAutorizado];
  }

  function nivelAtual() {
    return { ...NIVEIS[estado.autonomia], autoAutorizado: [...estado.autoAutorizado] };
  }

  function resumo() {
    return {
      autonomia: nivelAtual(),
      niveis: Object.values(NIVEIS),
      permissoes: PERMISSOES_AGENTES,
      aprovacoesPendentes: estado.aprovacoes.filter(a => a.status === 'pendente' && a.expiraEm > agora()).length,
      token: estado.token,
      auditoria: { ultimoHash },
    };
  }

  function tokenValido(t) {
    if (!t) return false;
    const a = Buffer.from(String(t));
    const b = Buffer.from(estado.token);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  function log(nome, dados) {
    try {
      armazem.anexar(`logs/${String(nome).replace(/[^a-z0-9_-]/gi, '_')}.jsonl`, { em: agora(), ...redigir(dados) });
    } catch {}
  }

  return {
    auditar,
    verificarAuditoria,
    permissoesDe,
    avaliar,
    solicitarAprovacao,
    decidirAprovacao,
    validarAprovacao,
    listarAprovacoes,
    definirAutonomia,
    definirAutoAutorizado,
    nivelAtual,
    resumo,
    tokenValido,
    historico: (limite = 100) => armazem.lerLinhas('auditoria.jsonl', limite).reverse(),
    redigir,
    redigirTexto,
    log,
    estado,
    NIVEIS,
    PERMISSOES_AGENTES,
  };
}

module.exports = { criarSeguranca, redigir, redigirTexto, NIVEIS, PERMISSOES_AGENTES };
