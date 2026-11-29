'use strict';
// Interpretação de comandos em português (voz ou texto) para o Home Assistant.
// Funções puras: recebem a mensagem e a lista de entidades e dizem o que fazer.
// Quem executa de verdade é o server.js, chamando a API do Home Assistant.

// Palavra usada pela pessoa → domínio do Home Assistant.
const PALAVRAS_DOMINIO = {
  luz: 'light', luzes: 'light', lampada: 'light', lampadas: 'light', abajur: 'light', abajures: 'light',
  lustre: 'light', lustres: 'light', iluminacao: 'light', spot: 'light', spots: 'light',
  tomada: 'switch', tomadas: 'switch', interruptor: 'switch', interruptores: 'switch',
  plugue: 'switch', plugues: 'switch', switch: 'switch',
  ventilador: 'fan', ventiladores: 'fan', ventoinha: 'fan', ventoinhas: 'fan',
  cena: 'scene', cenas: 'scene',
  script: 'script', scripts: 'script', rotina: 'script', rotinas: 'script',
  persiana: 'cover', persianas: 'cover', cortina: 'cover', cortinas: 'cover', portao: 'cover',
  tv: 'media_player', televisao: 'media_player', televisoes: 'media_player',
  caixa: 'media_player', som: 'media_player',
  termostato: 'climate', aquecimento: 'climate', aquecedor: 'climate', climatizador: 'climate',
  fechadura: 'lock', tranca: 'lock', alarme: 'alarm_control_panel',
};

const VERBOS = [
  { acao: 'ligar', re: /\b(ligar|ligue|liga|liguem|acender|acenda|acende|acendam|abrir|abra|abre|abram|ativar|ative|ativa|ativem|iniciar|inicie|inicia|iniciem)\b/ },
  { acao: 'desligar', re: /\b(desligar|desligue|desliga|desliguem|apagar|apague|apaga|apaguem|fechar|feche|fecha|fechem|desativar|desative|desativa|desativem|pausar|pause|pausa)\b/ },
  { acao: 'alternar', re: /\b(alternar|alterne|alterna|inverter|inverta|inverte|toggle)\b/ },
];

const VAZIAS = new Set(('a o as os um uma uns umas de do da dos das no na nos nas em para pra por com e que ' +
  'meu minha meus minhas seu sua favor furana chefe agora ai la ali ja entao pfv please the my').split(' '));

const RE_PERGUNTA = /\b(qual|quais|quanto|quantos|quantas|como|onde|quem|status|estado|esta|estao|ta|tem|ha)\b/;
const PALAVRAS_PERGUNTA = new Set(['qual', 'quais', 'quanto', 'quantos', 'quantas', 'como', 'onde', 'quem', 'status', 'estado', 'esta', 'estao', 'ta', 'tem', 'ha']);
const PALAVRAS_ESTADO = new Set(['acesa', 'acesas', 'aceso', 'acesos', 'ligada', 'ligadas', 'ligado', 'ligados', 'aberta', 'abertas', 'aberto', 'abertos', 'tocando', 'trancada', 'trancado', 'ativa', 'ativas', 'ativo', 'ativos', 'desligada', 'desligadas', 'desligado', 'desligados', 'apagada', 'apagadas', 'apagado', 'apagados', 'parada', 'parado']);
// Conjugações dos verbos de comando: não são nome de dispositivo.
const PALAVRAS_VERBO = new Set(('ligar ligue liga liguem acender acenda acende acendam abrir abra abre abram ' +
  'ativar ative ativa ativem iniciar inicie inicia iniciem desligar desligue desliga desliguem ' +
  'apagar apague apaga apaguem fechar feche fecha fechem desativar desative desativa desativem ' +
  'pausar pause pausa alternar alterne alterna inverter inverta inverte toggle').split(' '));
const FEMININAS = new Set(['luz', 'lampada', 'tomada', 'cena', 'temperatura', 'camera', 'cortina', 'persiana', 'porta', 'fechadura', 'caixa', 'tv', 'televisao', 'umidade', 'energia', 'potencia', 'ventoinha', 'rotina', 'automacao', 'cobertura', 'cafeteira', 'geladeira', 'maquina', 'irrigacao', 'piscina']);
const MASCULINOS = new Set(['ventilador', 'ar', 'modo', 'script', 'sensor', 'alarme', 'portao', 'aquecedor', 'termostato', 'interruptor', 'abajur', 'lustre', 'spot', 'som', 'computador', 'televisor']);
const RE_TODOS = /\b(todas|todos|tudo)\b/;
const RE_LIGADO = /\b(acesa|acesas|aceso|acesos|ligada|ligadas|ligado|ligados|aberta|abertas|aberto|abertos|tocando|trancada|trancado|ativa|ativas|ativo|ativos)\b/;
const RE_CASA = /\b(luz|luzes|lampada|lampadas|abajur|tomada|tomadas|ventilador|ventiladores|cena|cenas|script|scripts|rotina|rotinas|casa|temperatura|termostato|aquecedor|climatizador|ar condicionado|persiana|cortina|portao|fechadura|alarme|home assistant|dispositivo|dispositivos)\b/;

const ESTADOS = {
  on: 'ligado', off: 'desligado', open: 'aberto', closed: 'fechado', playing: 'tocando',
  paused: 'pausado', stopped: 'parado', locked: 'trancado', unlocked: 'destrancado',
  home: 'em casa', not_home: 'fora de casa', unavailable: 'indisponível', unknown: 'sem leitura',
  heating: 'aquecendo', cooling: 'resfriando', idle: 'em espera', scening: 'acionado',
  cleaning: 'limpando', docked: 'na base', standby: 'em espera',
};

const ESTADOS_LIGADOS = new Set(['on', 'open', 'playing', 'home', 'unlocked', 'heating', 'cooling']);

function normalizar(texto) {
  return String(texto || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// A mensagem tem cara de assunto de casa? (evita consultar o Home Assistant à toa)
function pareceCasa(texto) {
  return RE_CASA.test(normalizar(texto));
}

function extrairAlvo(tokens) {
  const dominios = new Set();
  const termos = [];
  for (const tok of tokens) {
    if (PALAVRAS_DOMINIO[tok]) { dominios.add(PALAVRAS_DOMINIO[tok]); continue; }
    if (VAZIAS.has(tok) || PALAVRAS_PERGUNTA.has(tok) || PALAVRAS_ESTADO.has(tok) || PALAVRAS_VERBO.has(tok) || tok.length < 3) continue;
    termos.push(tok);
  }
  return { dominios: [...dominios], termos };
}

function pontuar(entidade, termos, dominios = []) {
  const nome = normalizar(entidade.nome);
  const id = normalizar(String(entidade.id || '').replace('.', ' '));
  let pontos = 0;
  for (const tok of termos) {
    if (nome.includes(tok)) pontos += 3;
    else if (id.includes(tok)) pontos += 1;
  }
  const frase = termos.join(' ');
  if (frase.length >= 4 && nome.includes(frase)) pontos += 4;
  // "luz da sala" deve preferir a luz (não a temperatura) quando o domínio foi dito —
  // mas só se o nome já bateu em alguma palavra (senão todo dispositivo do domínio empataria).
  if (pontos > 0 && dominios.includes(entidade.dominio)) pontos += 2;
  return pontos;
}

function interpretar(texto, entidades) {
  const t = normalizar(texto);
  if (!t) return null;
  const pergunta = RE_PERGUNTA.test(t);
  let acao = null;
  for (const v of VERBOS) {
    if (v.re.test(t)) { acao = v.acao; break; }
  }
  if (!acao && !pergunta) return null;

  const lista = Array.isArray(entidades) ? entidades : [];
  const tokens = t.split(' ').filter(Boolean);
  const { dominios, termos } = extrairAlvo(tokens);
  const todos = RE_TODOS.test(t);
  const filtroLigado = RE_LIGADO.test(t);
  // "luzes"/"tomadas" (plural) pede o grupo todo; "a luz" (singular) pede uma específica.
  const pluralDominio = tokens.some(tok => PALAVRAS_DOMINIO[tok] && /s$/.test(tok));

  const doDominio = dominios.length ? lista.filter(e => dominios.includes(e.dominio)) : [];
  const pontuadas = lista
    .map(e => ({ e, p: pontuar(e, termos, dominios) }))
    .filter(x => x.p > 0)
    .sort((a, b) => b.p - a.p);
  const melhor = pontuadas[0]?.p || 0;
  const nomesFortes = melhor >= 3 ? pontuadas.filter(x => x.p === melhor).map(x => x.e) : [];

  const base = { acao, dominio: dominios[0] || '', termo: termos.join(' '), filtroLigado, todos };

  // 1) Nome de dispositivo reconhecido (mesmo placar em mais de um = ambíguo).
  if (nomesFortes.length === 1) {
    return { ...base, tipo: acao ? 'acao' : 'consulta', entidades: nomesFortes, ambiguos: [] };
  }
  if (nomesFortes.length > 1) {
    return { ...base, tipo: acao ? 'acao' : 'consulta', entidades: [], ambiguos: nomesFortes.slice(0, 6) };
  }

  // 2) Domínio citado (luzes, tomadas, cenas…) sem nome específico.
  if (doDominio.length) {
    // Citou um nome que não existe ("luz da varanda"): não vale escolher outra luz no lugar.
    // Em pergunta genérica ("quanto custa uma luz de LED?") é melhor deixar o modelo responder.
    if (termos.length && melhor === 0) {
      if (!acao) return null;
      return { ...base, tipo: 'acao', entidades: [], ambiguos: [], semAlvo: true };
    }
    // Singular + vários dispositivos: melhor perguntar do que acender a casa inteira.
    if (acao && doDominio.length > 1 && !todos && !pluralDominio) {
      return { ...base, tipo: 'acao', entidades: [], ambiguos: doDominio.slice(0, 6) };
    }
    let alvo = doDominio;
    if (filtroLigado) alvo = alvo.filter(e => ESTADOS_LIGADOS.has(String(e.estado || '').toLowerCase()));
    return { ...base, tipo: acao ? 'acao' : 'consulta', entidades: alvo, ambiguos: [] };
  }

  // 3) Nada reconhecido. Comando de casa ainda ganha uma resposta explicando;
  // pergunta solta vai para o modelo (que recebe o estado da casa como contexto).
  if (!acao) {
    // "status da casa" / "como está a casa" merece o resumo direto.
    if (/\b(status|resumo|visao geral|como (esta|estao))\b/.test(t) && /\bcasa\b/.test(t)) {
      return { ...base, tipo: 'consulta', entidades: [], ambiguos: [], semAlvo: true };
    }
    return null;
  }
  if (!pareceCasa(texto)) return null;
  return { ...base, tipo: 'acao', entidades: [], ambiguos: [], semAlvo: true };
}

// A palavra principal (a primeira) manda na concordância:
// "Luz do Quarto" → feminina; "Ventilador do Quarto" → masculino.
function feminino(nome) {
  const primeira = (normalizar(nome).split(' ').filter(Boolean)[0] || '');
  if (FEMININAS.has(primeira)) return true;
  if (MASCULINOS.has(primeira)) return false;
  return /a$/.test(primeira);
}

function rotuloEstado(entidade) {
  const bruto = String(entidade?.estado || '').toLowerCase();
  const unidade = String(entidade?.unidade || '');
  if (unidade) return `${entidade.estado} ${unidade}`.trim();
  const texto = ESTADOS[bruto];
  if (!texto) return bruto || 'sem estado';
  if (['ligado', 'desligado', 'aberto', 'fechado', 'trancado', 'destrancado'].includes(texto) && feminino(entidade?.nome)) {
    return texto.slice(0, -1) + 'a';
  }
  return texto;
}

function descrever(entidade) {
  return `${entidade.nome} está ${rotuloEstado(entidade)}`;
}

// Resumo curto por domínio, para perguntas gerais sobre a casa.
function resumo(entidades) {
  const lista = Array.isArray(entidades) ? entidades : [];
  const nomes = { light: ['luz acesa', 'luzes acesas'], switch: ['tomada ligada', 'tomadas ligadas'], fan: ['ventilador ligado', 'ventiladores ligados'], media_player: ['aparelho tocando', 'aparelhos tocando'], cover: ['cobertura aberta', 'coberturas abertas'], lock: ['fechadura destrancada', 'fechaduras destrancadas'] };
  const partes = [];
  for (const [dominio, [singular, plural]] of Object.entries(nomes)) {
    const n = lista.filter(e => e.dominio === dominio && ESTADOS_LIGADOS.has(String(e.estado || '').toLowerCase())).length;
    if (n) partes.push(`${n} ${n === 1 ? singular : plural}`);
  }
  return partes.length ? partes.join(', ') : 'nada ligado no momento';
}

module.exports = {
  normalizar,
  pareceCasa,
  interpretar,
  rotuloEstado,
  descrever,
  resumo,
  feminino,
  ESTADOS_LIGADOS,
  PALAVRAS_DOMINIO,
};
