'use strict';
// Integração com o Home Assistant (home-assistant/core) via API REST oficial.
// Configuração: Configurações → Integrações (URL da instalação + token de longa duração).
// Também aceita HOME_ASSISTANT_URL / HOME_ASSISTANT_TOKEN no .env.

const TIMEOUT_MS = 9000;

// O projeto troca globalThis.fetch por uma versão roteada pelo Tor (globe-server.mjs).
// O Home Assistant normalmente vive na rede local e não deve passar por proxy:
// usamos o fetch do undici com um dispatcher próprio, ignorando o global.
let fetchDireto = globalThis.fetch;
let dispatcherDireto = null;
try {
  const undici = require('undici');
  if (typeof undici.fetch === 'function') {
    fetchDireto = undici.fetch;
    dispatcherDireto = new undici.Agent({ connect: { rejectUnauthorized: false } });
  }
} catch {}

// Domínios que aceitam alternar ligado/desligado (ou executar, no caso de cena/script).
const DOMINIOS_ACAO = new Set([
  'light', 'switch', 'fan', 'input_boolean', 'automation', 'cover', 'media_player',
  'scene', 'script', 'valve', 'humidifier', 'siren', 'lock', 'vacuum', 'climate',
]);

// Ordem de exibição: o que a pessoa mais usa no dia a dia primeiro.
const ORDEM_DOMINIOS = [
  'light', 'switch', 'fan', 'scene', 'script', 'cover', 'media_player', 'climate',
  'vacuum', 'lock', 'input_boolean', 'automation', 'humidifier', 'siren', 'valve',
  'person', 'weather', 'sensor', 'binary_sensor',
];

const ICONES = {
  light: '💡', switch: '🔌', fan: '🌀', scene: '🎬', script: '📜', cover: '🪟',
  media_player: '🎵', climate: '🌡️', vacuum: '🧹', lock: '🔒', input_boolean: '🎚️',
  automation: '🤖', humidifier: '💧', siren: '🚨', valve: '🚰', person: '🧑',
  weather: '⛅', sensor: '📈', binary_sensor: '🔔', camera: '📷', timer: '⏱️', counter: '🔢',
};

function normalizarUrl(valor) {
  let u = String(valor || '').trim();
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = 'http://' + u;
  return u.replace(/\/+$/, '').replace(/\/api$/i, '');
}

function criarHomeAssistant({ lerSettings } = {}) {
  const ler = () => (typeof lerSettings === 'function' ? lerSettings() : null) || {};

  function config() {
    const s = ler().homeAssistant || {};
    return {
      url: normalizarUrl(s.url || process.env.HOME_ASSISTANT_URL || ''),
      token: String(s.token || process.env.HOME_ASSISTANT_TOKEN || '').trim(),
    };
  }

  const configurado = () => {
    const c = config();
    return Boolean(c.url && c.token);
  };

  async function pedir(caminho, { method = 'GET', corpo, cfg } = {}) {
    const c = cfg || config();
    if (!c.url || !c.token) {
      throw new Error('Home Assistant não configurado. Informe a URL e o token em Configurações → Integrações.');
    }
    const init = {
      method,
      headers: { authorization: 'Bearer ' + c.token, 'content-type': 'application/json' },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    };
    if (dispatcherDireto) init.dispatcher = dispatcherDireto;
    const r = await fetchDireto(c.url + caminho, init);
    const txt = await r.text();
    let dados = null;
    try { dados = txt ? JSON.parse(txt) : null; } catch { dados = txt; }
    if (!r.ok) {
      const msg = dados && typeof dados === 'object' ? (dados.message || dados.error || '') : String(dados || '');
      throw new Error(`Home Assistant respondeu ${r.status}${msg ? ': ' + msg : ''}`);
    }
    return dados;
  }

  // Testa URL + token informados (sem salvar nada).
  async function testar({ url, token } = {}) {
    const cfg = { url: normalizarUrl(url), token: String(token || '').trim() };
    if (!cfg.url || !cfg.token) return { ok: false, error: 'Informe a URL e o token de acesso.' };
    try {
      const api = await pedir('/api/', { cfg });
      let versao = '', local = '', entidades = 0;
      try {
        const info = await pedir('/api/config', { cfg });
        versao = info?.version || '';
        local = info?.location_name || '';
      } catch {}
      try { entidades = (await pedir('/api/states', { cfg }))?.length || 0; } catch {}
      return {
        ok: true,
        mensagem: api?.message || 'API respondendo.',
        versao, local, entidades,
      };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }

  function mapear(e) {
    const id = String(e.entity_id || '');
    const dominio = id.split('.')[0] || '';
    return {
      id,
      nome: String(e.attributes?.friendly_name || id),
      estado: String(e.state ?? ''),
      dominio,
      icone: ICONES[dominio] || e.attributes?.icon || '•',
      unidade: String(e.attributes?.unit_of_measurement || ''),
      podeAgir: DOMINIOS_ACAO.has(dominio),
    };
  }

  // Lista as entidades (estados) agrupando pelos domínios mais úteis.
  async function entidades({ dominio, busca } = {}) {
    const estados = await pedir('/api/states');
    const q = String(busca || '').trim().toLowerCase();
    const dom = String(dominio || '').trim().toLowerCase();
    let lista = (Array.isArray(estados) ? estados : []).map(mapear);
    if (dom) lista = lista.filter(e => e.dominio === dom);
    if (q) lista = lista.filter(e => (e.id + ' ' + e.nome).toLowerCase().includes(q));
    const peso = d => {
      const i = ORDEM_DOMINIOS.indexOf(d);
      return i < 0 ? ORDEM_DOMINIOS.length : i;
    };
    return lista.sort((a, b) => peso(a.dominio) - peso(b.dominio) || a.nome.localeCompare(b.nome, 'pt-BR'));
  }

  async function estado() {
    const cfg = config();
    const saida = {
      configurado: configurado(),
      conectado: false,
      url: cfg.url,
      entidades: [],
      erro: '',
    };
    if (!saida.configurado) return saida;
    try {
      saida.entidades = await entidades();
      saida.conectado = true;
    } catch (e) {
      saida.erro = e.message;
    }
    return saida;
  }

  async function chamarServico(dominio, servico, dados = {}) {
    if (!/^[a-z_]+$/.test(dominio) || !/^[a-z_]+$/.test(servico)) {
      throw new Error('Serviço inválido.');
    }
    return pedir(`/api/services/${dominio}/${servico}`, { method: 'POST', corpo: dados });
  }

  // Alterna, liga, desliga ou executa uma entidade. Sem domínio explícito, usa homeassistant.toggle.
  async function acao({ entidade, acao: tipo = 'alternar' } = {}) {
    const id = String(entidade || '').trim();
    if (!/^[a-z_]+\.[a-z0-9_]+$/i.test(id)) throw new Error('Entidade inválida.');
    const dominio = id.split('.')[0];
    let servico = 'toggle', alvo = 'homeassistant';
    if (tipo === 'ligar') { servico = 'turn_on'; }
    else if (tipo === 'desligar') { servico = 'turn_off'; }
    else if (tipo === 'executar') { alvo = dominio; servico = 'turn_on'; }
    else if (!DOMINIOS_ACAO.has(dominio) || dominio === 'scene' || dominio === 'script') {
      alvo = dominio;
      servico = 'turn_on';
    }
    await chamarServico(alvo, servico, { entity_id: id });
    let novo = '';
    try {
      const st = await pedir('/api/states/' + encodeURIComponent(id));
      novo = String(st?.state ?? '');
    } catch {}
    return { ok: true, entidade: id, servico: `${alvo}.${servico}`, estado: novo };
  }

  return { config, configurado, testar, entidades, estado, chamarServico, acao };
}

module.exports = { criarHomeAssistant, normalizarUrl, DOMINIOS_ACAO, ICONES };
