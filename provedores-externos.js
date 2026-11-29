'use strict';
// Provedores externos de modelos (OpenAI-compatíveis): Agnes AI e Cloudflare Workers AI.
// As chamadas usam undici.fetch quando disponível: o fetch do Electron passa pelo proxy Tor
// e alguns provedores recusam a requisição (403).

let undiciFetch = null;
try { undiciFetch = require('undici').fetch; } catch {}
const fetchPadrao = (...args) => (undiciFetch || fetch)(...args);

const AGNES_BASE = String(process.env.AGNES_BASE_URL || 'https://apihub.agnes-ai.com/v1').replace(/\/+$/, '');
const CF_API = 'https://api.cloudflare.com/client/v4';

const MODELOS = [
  // Agnes AI — https://wiki.agnes-ai.com/en/docs/quickstart
  // Modelos Flash e Image colocados primeiro pois funcionam no plano gratuito sem exigir saldo extra.
  { id: 'agnes/agnes-3.0-flash', provedor: 'agnes', modelo: 'agnes-3.0-flash', nome: 'Agnes 3.0 Flash', visao: false },
  { id: 'agnes/agnes-2.5-flash', provedor: 'agnes', modelo: 'agnes-2.5-flash', nome: 'Agnes 2.5 Flash', visao: false },
  { id: 'agnes/agnes-image-2.5-flash', provedor: 'agnes', modelo: 'agnes-image-2.5-flash', nome: 'Agnes Image 2.5 Flash (Imagem)', visao: false, imagem: true },
  { id: 'agnes/agnes-image-2.1-flash', provedor: 'agnes', modelo: 'agnes-image-2.1-flash', nome: 'Agnes Image 2.1 Flash (Imagem)', visao: false, imagem: true },
  { id: 'agnes/agnes-3.0-pro', provedor: 'agnes', modelo: 'agnes-3.0-pro', nome: 'Agnes 3.0 Pro', visao: true },
  { id: 'agnes/agnes-2.5-pro', provedor: 'agnes', modelo: 'agnes-2.5-pro', nome: 'Agnes 2.5 Pro', visao: true },
  { id: 'agnes/agnes-2.5-pro-beta', provedor: 'agnes', modelo: 'agnes-2.5-pro-beta', nome: 'Agnes 2.5 Pro Beta', visao: true },
  { id: 'agnes/agnes-2.5-pro-theta', provedor: 'agnes', modelo: 'agnes-2.5-pro-theta', nome: 'Agnes 2.5 Pro Theta', visao: true },

  // Cloudflare Workers AI — catálogo ativo (2026, sem modelos depreciados)
  { id: 'cf/@cf/meta/llama-3.3-70b-instruct-fp8-fast', provedor: 'cloudflare', modelo: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', nome: 'Llama 3.3 70B', visao: false },
  { id: 'cf/@cf/meta/llama-4-scout-17b-16e-instruct', provedor: 'cloudflare', modelo: '@cf/meta/llama-4-scout-17b-16e-instruct', nome: 'Llama 4 Scout', visao: true },
  { id: 'cf/@cf/qwen/qwen3.8-27b', provedor: 'cloudflare', modelo: '@cf/qwen/qwen3.8-27b', nome: 'Qwen 3.8 27B', visao: true },
  { id: 'cf/@cf/qwen/qwen2.5-coder-32b-instruct', provedor: 'cloudflare', modelo: '@cf/qwen/qwen2.5-coder-32b-instruct', nome: 'Qwen2.5 Coder 32B', visao: false },
  { id: 'cf/@cf/google/gemma-4-26b-a4b-it', provedor: 'cloudflare', modelo: '@cf/google/gemma-4-26b-a4b-it', nome: 'Gemma 4 26B', visao: true },
  { id: 'cf/@cf/mistralai/mistral-small-3.1-24b-instruct', provedor: 'cloudflare', modelo: '@cf/mistralai/mistral-small-3.1-24b-instruct', nome: 'Mistral Small 3.1', visao: true },
  { id: 'cf/@cf/zai-org/glm-4.7-flash', provedor: 'cloudflare', modelo: '@cf/zai-org/glm-4.7-flash', nome: 'GLM 4.7 Flash', visao: false },
  { id: 'cf/@cf/openai/gpt-oss-120b', provedor: 'cloudflare', modelo: '@cf/openai/gpt-oss-120b', nome: 'GPT-OSS 120B', visao: false },
  { id: 'cf/@cf/openai/gpt-oss-20b', provedor: 'cloudflare', modelo: '@cf/openai/gpt-oss-20b', nome: 'GPT-OSS 20B', visao: false },
  { id: 'cf/@cf/black-forest-labs/flux-1-schnell', provedor: 'cloudflare', modelo: '@cf/black-forest-labs/flux-1-schnell', nome: 'Flux 1 Schnell (Imagem)', visao: false, imagem: true },
  { id: 'cf/@cf/leonardo/phoenix-1.0', provedor: 'cloudflare', modelo: '@cf/leonardo/phoenix-1.0', nome: 'Leonardo Phoenix 1.0 (Imagem)', visao: false, imagem: true },
  { id: 'cf/@cf/leonardo/lucid-origin', provedor: 'cloudflare', modelo: '@cf/leonardo/lucid-origin', nome: 'Leonardo Lucid Origin (Imagem)', visao: false, imagem: true },
  { id: 'cf/@cf/zai-org/glm-5.3', provedor: 'cloudflare', modelo: '@cf/zai-org/glm-5.3', nome: 'GLM 5.3 (Workers Paid)', visao: false },
  { id: 'cf/@cf/deepseek-ai/deepseek-v4.1-flash-1017', provedor: 'cloudflare', modelo: '@cf/deepseek-ai/deepseek-v4.1-flash-1017', nome: 'DeepSeek V4.1 Flash (Workers Paid)', visao: true },
];

const MODELOS_IMAGEM_AGNES = [
  'agnes-image-2.5-flash',
  'agnes-image-2.1-flash',
  'agnes-image-2.0-flash',
];

const MODELOS_IMAGEM_CF = [
  '@cf/black-forest-labs/flux-1-schnell',
  '@cf/leonardo/phoenix-1.0',
  '@cf/leonardo/lucid-origin',
];

const FALLBACK_CHAT_AGNES = ['agnes-3.0-flash', 'agnes-2.5-flash'];
const FALLBACK_CHAT_CF = [
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  '@cf/meta/llama-4-scout-17b-16e-instruct',
  '@cf/qwen/qwen3.8-27b',
  '@cf/zai-org/glm-4.7-flash',
];

function infoModelo(id) {
  const alvo = String(id || '').trim();
  return MODELOS.find(m => m.id === alvo) || null;
}

function mensagemErro(j, status) {
  const e = j?.error;
  if (typeof e === 'string' && e.trim()) return e.trim();
  if (e?.message) return String(e.message);
  if (Array.isArray(j?.errors) && j.errors.length) {
    return j.errors.map(x => x?.message || (typeof x === 'string' ? x : JSON.stringify(x))).join('; ');
  }
  if (j?.message) return String(j.message);
  return `HTTP ${status}`;
}

function juntarSinal(signal, ms) {
  const timeout = AbortSignal.timeout(Math.max(1000, ms || 120000));
  if (!signal) return timeout;
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([signal, timeout]);
  const ac = new AbortController();
  const abortar = () => ac.abort(signal.reason);
  if (signal.aborted) abortar(); else signal.addEventListener('abort', abortar, { once: true });
  const t = setTimeout(() => ac.abort(timeout.reason), Math.max(1000, ms || 120000));
  ac.signal.addEventListener('abort', () => { clearTimeout(t); signal.removeEventListener('abort', abortar); }, { once: true });
  return ac.signal;
}

function criarProvedores({ lerSettings, fetchFn = fetchPadrao, timeoutMs = 120000 } = {}) {
  const config = () => {
    const s = (typeof lerSettings === 'function' ? lerSettings() : null) || {};
    return {
      agnes: String(s.agnes || process.env.AGNES_API_KEY || '').trim(),
      cloudflareToken: String(s.cloudflareToken || process.env.CLOUDFLARE_API_TOKEN || '').trim(),
      cloudflareAccountId: String(s.cloudflareAccountId || process.env.CLOUDFLARE_ACCOUNT_ID || '').trim(),
      openai: String(s.openai || process.env.OPENAI_API_KEY || '').trim(),
    };
  };

  const disponivel = (id) => {
    const info = infoModelo(id);
    if (!info) return false;
    const c = config();
    if (info.provedor === 'agnes') return Boolean(c.agnes);
    if (info.provedor === 'cloudflare') return Boolean(c.cloudflareToken && c.cloudflareAccountId);
    return false;
  };

  const listar = () => MODELOS.map(m => ({ ...m, disponivel: disponivel(m.id) }));

  async function chat({ modelo, promptText, image, imagensExtras, signal, sistema, historico } = {}) {
    const info = infoModelo(modelo);
    if (!info) throw new Error(`Modelo externo desconhecido: ${modelo}`);
    const c = config();
    let url, chave;
    if (info.provedor === 'agnes') {
      chave = c.agnes;
      if (!chave) throw new Error('A Agnes AI não está configurada. Informe a chave em Configurações → Provedores externos.');
      url = `${AGNES_BASE}/chat/completions`;
    } else {
      chave = c.cloudflareToken;
      if (!chave || !c.cloudflareAccountId) throw new Error('O Cloudflare Workers AI não está configurado. Informe o Account ID e o API Token em Configurações → Provedores externos.');
      url = `${CF_API}/accounts/${encodeURIComponent(c.cloudflareAccountId)}/ai/v1/chat/completions`;
    }

    const mensagens = [];
    if (sistema) mensagens.push({ role: 'system', content: String(sistema) });
    for (const h of (Array.isArray(historico) ? historico : []).slice(-20)) {
      if (!h || !h.role || !h.content) continue;
      mensagens.push({ role: h.role === 'assistant' ? 'assistant' : 'user', content: String(h.content).slice(0, 16000) });
    }
    const imagens = [];
    if (typeof image === 'string' && image) imagens.push(image);
    for (const img of (Array.isArray(imagensExtras) ? imagensExtras : [])) {
      const u = typeof img === 'string' ? img : img?.dataUrl;
      if (typeof u === 'string' && u) imagens.push(u);
    }
    if (imagens.length) {
      mensagens.push({
        role: 'user',
        content: [
          { type: 'text', text: String(promptText || '') },
          ...imagens.map(u => ({ type: 'image_url', image_url: { url: u } })),
        ],
      });
    } else {
      mensagens.push({ role: 'user', content: String(promptText || '') });
    }

    // Se o usuário selecionou um modelo de imagem (ex: agnes-image-2.5-flash) para chat de texto,
    // ou um modelo Pro sem saldo no plano gratuito (403 insufficient_user_quota / Workers Paid),
    // faz fallback automático dentro do mesmo provedor para os modelos gratuitos ativos.
    const filaModelos = info.provedor === 'agnes'
      ? [...new Set([info.imagem ? 'agnes-3.0-flash' : info.modelo, ...FALLBACK_CHAT_AGNES])]
      : [...new Set([info.imagem ? '@cf/meta/llama-3.3-70b-instruct-fp8-fast' : info.modelo, ...FALLBACK_CHAT_CF])];

    const inicio = Date.now();
    let ultimoErro = null;
    for (let idx = 0; idx < filaModelos.length; idx++) {
      const modAtual = filaModelos[idx];
      const corpo = {
        model: modAtual,
        messages: mensagens,
        temperature: 0.6,
        max_tokens: 8192,
        stream: false,
      };
      let r;
      try {
        r = await fetchFn(url, {
          method: 'POST',
          headers: { authorization: `Bearer ${chave}`, 'content-type': 'application/json' },
          body: JSON.stringify(corpo),
          signal: juntarSinal(signal, timeoutMs),
        });
      } catch (e) {
        if (e?.name === 'AbortError' || signal?.aborted) throw new Error('cancelado');
        ultimoErro = new Error(`${info.nome}: ${e?.message || e}`);
        continue;
      }
      const texto = await r.text().catch(() => '');
      let j = {};
      try { j = texto ? JSON.parse(texto) : {}; } catch {}
      if (!r.ok) {
        const msg = mensagemErro(j, r.status);
        const err = new Error(`${info.nome}: ${msg}`);
        err.status = r.status;
        err.provedor = info.provedor;
        err.modelo = modAtual;
        ultimoErro = err;
        // Se for erro de cota do modelo Pro, modelo pago ou depreciação (402/403/404/410/429), tenta o próximo modelo gratuito do mesmo provedor
        const podeFallback = idx < filaModelos.length - 1 && (
          r.status === 402 || r.status === 403 || r.status === 404 || r.status === 410 || r.status === 429 ||
          /quota|free plan|deprecated|image model|not available/i.test(msg)
        );
        if (podeFallback) continue;
        throw err;
      }
      const escolha = j?.choices?.[0]?.message || {};
      let reply = escolha.content;
      if (Array.isArray(reply)) reply = reply.map(x => (typeof x === 'string' ? x : x?.text || x?.content || '')).join('');
      if (!reply) reply = escolha.reasoning_content || escolha.reasoning || '';
      reply = String(reply || '').trim();
      if (!reply) {
        ultimoErro = new Error(`${info.nome} respondeu vazio.`);
        if (idx < filaModelos.length - 1) continue;
        throw ultimoErro;
      }
      const u = j?.usage || {};
      const tokens = Number(u.total_tokens) || (Number(u.prompt_tokens) || 0) + (Number(u.completion_tokens) || 0);
      return {
        reply,
        uso: { tokens, custo: 0, modelo: j?.model || modAtual },
        rastro: { pensamento: [], ferramentas: [], fontes: [] },
        provedor: info.provedor,
        ms: Date.now() - inicio,
      };
    }
    throw ultimoErro || new Error(`Não foi possível obter resposta de ${info.nome}.`);
  }

  async function gerarImagemCloudflare({ prompt, modeloPreferido = '', signal } = {}) {
    const c = config();
    if (!c.cloudflareToken || !c.cloudflareAccountId) {
      throw new Error('O Cloudflare Workers AI não está configurado (faltam Account ID e API Token em Configurações → Provedores externos).');
    }
    const inicio = Date.now();
    const limpoMod = String(modeloPreferido || '').replace(/^cf\//, '');
    const candidatos = limpoMod && MODELOS_IMAGEM_CF.includes(limpoMod)
      ? [limpoMod, ...MODELOS_IMAGEM_CF.filter(m => m !== limpoMod)]
      : MODELOS_IMAGEM_CF;
    let ultimoErro = null;
    for (const mod of candidatos) {
      const url = `${CF_API}/accounts/${encodeURIComponent(c.cloudflareAccountId)}/ai/run/${mod}`;
      try {
        const r = await fetchFn(url, {
          method: 'POST',
          headers: { authorization: `Bearer ${c.cloudflareToken}`, 'content-type': 'application/json' },
          body: JSON.stringify({ prompt: String(prompt || '').trim() }),
          signal: juntarSinal(signal, 90000),
        });
        const ct = String(r.headers.get('content-type') || '').toLowerCase();
        if (!r.ok) {
          const txt = await r.text().catch(() => '');
          let j = {};
          try { j = txt ? JSON.parse(txt) : {}; } catch {}
          ultimoErro = new Error(`Cloudflare (${mod}): ${mensagemErro(j, r.status)}`);
          ultimoErro.status = r.status;
          if (r.status === 401) throw ultimoErro;
          continue;
        }
        if (ct.includes('application/json')) {
          const j = await r.json().catch(() => ({}));
          const b64 = j?.result?.image || j?.data?.[0]?.b64_json || j?.image || '';
          if (!b64) {
            ultimoErro = new Error(`Cloudflare (${mod}) não retornou imagem.`);
            continue;
          }
          const limpo = String(b64).replace(/^data:image\/[a-z+]+;base64,/i, '');
          const mime = limpo.startsWith('/9j/') ? 'image/jpeg' : 'image/png';
          return {
            buffer: Buffer.from(limpo, 'base64'),
            mime,
            provedor: 'cloudflare',
            provedorNome: 'Cloudflare Workers AI',
            modelo: mod,
            ms: Date.now() - inicio,
          };
        }
        const ab = await r.arrayBuffer();
        const buf = Buffer.from(ab);
        if (buf.length < 128) {
          ultimoErro = new Error(`Cloudflare (${mod}) retornou arquivo vazio.`);
          continue;
        }
        return {
          buffer: buf,
          mime: ct.startsWith('image/') ? ct.split(';')[0].trim() : 'image/jpeg',
          provedor: 'cloudflare',
          provedorNome: 'Cloudflare Workers AI',
          modelo: mod,
          ms: Date.now() - inicio,
        };
      } catch (e) {
        if (e?.name === 'AbortError' || signal?.aborted) throw new Error('cancelado');
        ultimoErro = e;
        if (e?.status === 401) throw e;
      }
    }
    throw ultimoErro || new Error('Não foi possível gerar a imagem no Cloudflare Workers AI.');
  }

  async function gerarImagemAgnes({ prompt, modeloPreferido = '', signal } = {}) {
    const c = config();
    if (!c.agnes) {
      throw new Error('A Agnes AI não está configurada (falta AGNES_API_KEY em Configurações → Provedores externos).');
    }
    const inicio = Date.now();
    const limpoMod = String(modeloPreferido || '').replace(/^agnes\//, '');
    const candidatos = limpoMod && MODELOS_IMAGEM_AGNES.includes(limpoMod)
      ? [limpoMod, ...MODELOS_IMAGEM_AGNES.filter(m => m !== limpoMod)]
      : MODELOS_IMAGEM_AGNES;
    let ultimoErro = null;
    for (const mod of candidatos) {
      try {
        const r = await fetchFn(`${AGNES_BASE}/images/generations`, {
          method: 'POST',
          headers: { authorization: `Bearer ${c.agnes}`, 'content-type': 'application/json' },
          body: JSON.stringify({ model: mod, prompt: String(prompt || '').trim(), n: 1, size: '1024x1024' }),
          signal: juntarSinal(signal, 90000),
        });
        const txt = await r.text().catch(() => '');
        let j = {};
        try { j = txt ? JSON.parse(txt) : {}; } catch {}
        if (!r.ok) {
          ultimoErro = new Error(`Agnes AI (${mod}): ${mensagemErro(j, r.status)}`);
          ultimoErro.status = r.status;
          if (r.status === 401) throw ultimoErro;
          continue;
        }
        const item = j?.data?.[0] || j?.result || {};
        const b64 = item.b64_json || item.image || '';
        if (b64) {
          const limpo = String(b64).replace(/^data:image\/[a-z+]+;base64,/i, '');
          const mime = limpo.startsWith('/9j/') ? 'image/jpeg' : 'image/png';
          return {
            buffer: Buffer.from(limpo, 'base64'),
            mime,
            provedor: 'agnes',
            provedorNome: 'Agnes AI',
            modelo: mod,
            ms: Date.now() - inicio,
          };
        }
        if (item.url) {
          const imgResp = await fetchFn(item.url, { signal: juntarSinal(signal, 60000) });
          if (imgResp.ok) {
            const buf = Buffer.from(await imgResp.arrayBuffer());
            if (buf.length >= 128) {
              return {
                buffer: buf,
                mime: (imgResp.headers.get('content-type') || 'image/png').split(';')[0].trim(),
                provedor: 'agnes',
                provedorNome: 'Agnes AI',
                modelo: mod,
                ms: Date.now() - inicio,
              };
            }
          }
        }
        ultimoErro = new Error(`Agnes AI (${mod}) não retornou imagem válida.`);
      } catch (e) {
        if (e?.name === 'AbortError' || signal?.aborted) throw new Error('cancelado');
        ultimoErro = e;
        if (e?.status === 401) throw e;
      }
    }
    throw ultimoErro || new Error('Não foi possível gerar a imagem na Agnes AI.');
  }

  async function gerarImagem({ prompt, provedorPreferido = '', modeloPreferido = '', signal } = {}) {
    const c = config();
    const temCf = Boolean(c.cloudflareToken && c.cloudflareAccountId);
    const temAgnes = Boolean(c.agnes);
    if (!temCf && !temAgnes) {
      throw new Error('Nenhuma API de imagem está configurada. Salve a chave da Agnes AI ou do Cloudflare Workers AI em Configurações → Provedores externos.');
    }
    const pref = String(provedorPreferido || '').toLowerCase();
    if (pref === 'agnes') {
      try {
        return await gerarImagemAgnes({ prompt, modeloPreferido, signal });
      } catch (e) {
        if (temCf) return await gerarImagemCloudflare({ prompt, modeloPreferido, signal });
        throw e;
      }
    }
    if (pref === 'cloudflare') {
      try {
        return await gerarImagemCloudflare({ prompt, modeloPreferido, signal });
      } catch (e) {
        if (temAgnes) return await gerarImagemAgnes({ prompt, modeloPreferido, signal });
        throw e;
      }
    }
    // Ordem padrão: Agnes AI (agnes-image-2.5-flash) → Cloudflare Workers AI (flux-1-schnell)
    if (temAgnes) {
      try {
        return await gerarImagemAgnes({ prompt, modeloPreferido, signal });
      } catch (e) {
        if (temCf) return await gerarImagemCloudflare({ prompt, modeloPreferido, signal });
        throw e;
      }
    }
    return await gerarImagemCloudflare({ prompt, modeloPreferido, signal });
  }

  async function testar({ provedor, chave, conta } = {}) {
    const c = config();
    const inicio = Date.now();
    try {
      if (provedor === 'agnes') {
        const key = String(chave || c.agnes || '').trim();
        if (!key) return { ok: false, error: 'Informe a chave da Agnes AI.' };
        let r = await fetchFn(`${AGNES_BASE}/models`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(25000) });
        if (r.ok) {
          const j = await r.json().catch(() => ({}));
          const total = Array.isArray(j?.data) ? j.data.length : 0;
          return { ok: true, provedor: 'agnes', modelos: total, ms: Date.now() - inicio };
        }
        if (r.status === 404 || r.status === 405) {
          r = await fetchFn(`${AGNES_BASE}/chat/completions`, {
            method: 'POST',
            headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
            body: JSON.stringify({ model: 'agnes-3.0-flash', messages: [{ role: 'user', content: 'ping' }], max_tokens: 1, stream: false }),
            signal: AbortSignal.timeout(30000),
          });
          if (r.ok) return { ok: true, provedor: 'agnes', modelos: 0, ms: Date.now() - inicio };
        }
        const j = await r.json().catch(() => ({}));
        return { ok: false, provedor: 'agnes', error: mensagemErro(j, r.status), status: r.status };
      }
      if (provedor === 'cloudflare') {
        const token = String(chave || c.cloudflareToken || '').trim();
        const account = String(conta || c.cloudflareAccountId || '').trim();
        if (!token || !account) return { ok: false, error: 'Informe o Account ID e o API Token do Cloudflare.' };
        let r = await fetchFn(`${CF_API}/accounts/${encodeURIComponent(account)}/ai/models/search?per_page=100`, {
          headers: { authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(25000),
        });
        if (r.ok) {
          const j = await r.json().catch(() => ({}));
          return { ok: true, provedor: 'cloudflare', modelos: Array.isArray(j?.result) ? j.result.length : 0, ms: Date.now() - inicio };
        }
        if (r.status === 404) {
          r = await fetchFn(`${CF_API}/accounts/${encodeURIComponent(account)}/ai/v1/chat/completions`, {
            method: 'POST',
            headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
            body: JSON.stringify({ model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', messages: [{ role: 'user', content: 'ping' }], max_tokens: 1, stream: false }),
            signal: AbortSignal.timeout(30000),
          });
          if (r.ok) return { ok: true, provedor: 'cloudflare', modelos: 0, ms: Date.now() - inicio };
        }
        const j = await r.json().catch(() => ({}));
        return { ok: false, provedor: 'cloudflare', error: mensagemErro(j, r.status), status: r.status };
      }
      return { ok: false, error: 'Provedor desconhecido. Use "agnes" ou "cloudflare".' };
    } catch (e) {
      return { ok: false, provedor, error: e?.message || String(e) };
    }
  }

  return { config, disponivel, listar, chat, gerarImagem, testar, infoModelo };
}

module.exports = { criarProvedores, infoModelo, infoModeloExterno: infoModelo, MODELOS_EXTERNOS: MODELOS, MODELOS_IMAGEM_AGNES, MODELOS_IMAGEM_CF, AGNES_BASE, CF_API };
