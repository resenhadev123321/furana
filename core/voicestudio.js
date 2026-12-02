'use strict';
/* Furana — voz local pelo VoiceStudio (alternativa ao ElevenLabs quando não há chave,
   créditos ou internet). O VoiceStudio é o app de voz local que expõe uma API compatível
   com a da OpenAI em http://127.0.0.1:3900.
   "Modo rápido" = o preset Fast do próprio VoiceStudio (Speed / quality → Fast), que
   reduz os passos de amostragem do OmniVoice (32 → 16) e é o que deixa a fala pronta
   em poucos segundos numa máquina comum. */
const fs = require('fs');
const path = require('path');

const VS_URL = 'http://127.0.0.1:3900';
const PADRAO = {
  ativo: false,
  url: VS_URL,
  chave: 'local',
  voz: 'default',
  modelo: 'tts-1',
  formato: 'mp3',
  modo: 'rapido',   // rapido | equilibrado
  passos: 0,        // 0 = usa o preset do modo (rápido 16, equilibrado 32)
  velocidade: 1.05,
};
const MIME = { mp3: 'audio/mpeg', opus: 'audio/ogg', aac: 'audio/aac', flac: 'audio/flac', wav: 'audio/wav', pcm: 'application/octet-stream' };
const PASSOS_MODO = { rapido: 16, equilibrado: 32 };

const doEnv = () => ({
  ativo: /^(1|true|sim|on)$/i.test(String(process.env.VOICESTUDIO_ATIVO || '')),
  url: process.env.VOICESTUDIO_URL || '',
  chave: process.env.VOICESTUDIO_CHAVE || '',
  voz: process.env.VOICESTUDIO_VOZ || '',
  modelo: process.env.VOICESTUDIO_MODELO || '',
  formato: process.env.VOICESTUDIO_FORMATO || '',
  modo: process.env.VOICESTUDIO_MODO || '',
});

function config(salvo = {}) {
  const env = doEnv();
  const c = { ...PADRAO };
  for (const [k, v] of Object.entries(env)) {
    if (v !== '' && v !== undefined && v !== null) c[k] = v;
  }
  for (const [k, v] of Object.entries(salvo || {})) {
    if (v !== undefined && v !== null && v !== '') c[k] = v;
  }
  c.ativo = c.ativo === true || /^(1|true|sim|on)$/i.test(String(c.ativo));
  c.url = normalizarUrl(c.url);
  c.modo = /^equilibrad/i.test(String(c.modo)) ? 'equilibrado' : 'rapido';
  c.passos = Number(c.passos) > 0 ? Math.min(64, Math.round(Number(c.passos))) : PASSOS_MODO[c.modo];
  c.formato = MIME[c.formato] ? c.formato : 'mp3';
  c.velocidade = Number(c.velocidade) > 0 ? Math.min(2, Math.max(0.5, Number(c.velocidade))) : 1.05;
  c.chave = String(c.chave || 'local');
  return c;
}

function normalizarUrl(u) {
  let s = String(u || VS_URL).trim() || VS_URL;
  if (!/^https?:\/\//i.test(s)) s = 'http://' + s;
  s = s.replace(/\/+$/, '');
  s = s.replace(/\/v1$/i, ''); // a base da API já inclui /v1
  return s;
}

const nfetch = (() => { try { return require('undici').fetch; } catch { return globalThis.fetch; } })();

async function pedir(c, caminho, opcoes = {}) {
  const r = await nfetch(c.url + caminho, {
    ...opcoes,
    signal: opcoes.signal || AbortSignal.timeout(8000),
    headers: {
      accept: 'application/json',
      authorization: `Bearer ${c.chave}`,
      ...(opcoes.headers || {}),
    },
  });
  return r;
}

async function estado(salvo) {
  const c = config(salvo);
  try {
    const r = await pedir(c, '/health', { signal: AbortSignal.timeout(2500) });
    const txt = await r.text();
    let j = {};
    try { j = JSON.parse(txt); } catch {}
    if (!r.ok) return { rodando: false, url: c.url, ativo: c.ativo, erro: `VoiceStudio respondeu ${r.status}` };
    return {
      rodando: true, url: c.url, ativo: c.ativo, modo: c.modo, passos: c.passos,
      versao: j.version || '', dispositivo: j.device || '', status: j.status || 'ok',
    };
  } catch (e) {
    const recusa = /ECONNREFUSED|fetch failed|connect/i.test(String(e?.message || e));
    return {
      rodando: false, url: c.url, ativo: c.ativo,
      erro: recusa ? 'VoiceStudio não está aberto (nada escutando em ' + c.url + ')' : (e?.message || String(e)),
    };
  }
}

async function vozes(salvo) {
  const c = config(salvo);
  try {
    const r = await pedir(c, '/v1/audio/voices');
    if (!r.ok) return { vozes: [], motores: [], erro: `VoiceStudio respondeu ${r.status}` };
    const j = await r.json().catch(() => ({}));
    const vozes = (j.voices || []).map(v => ({
      id: v.voice_id || v.id || v.name || '',
      nome: v.name || v.voice_id || v.id || '',
      tipo: v.type || '',
      idioma: v.language || '',
    })).filter(v => v.id);
    const motores = (j.engines || []).map(e => ({
      id: e.id || e.engine || e.name || '',
      nome: e.name || e.id || '',
      pronto: e.installed !== false && e.ready !== false,
      clonagem: Boolean(e.cloning || e.supports_cloning),
    })).filter(e => e.id);
    return { vozes, motores, atual: c.voz };
  } catch (e) {
    return { vozes: [], motores: [], erro: e?.message || 'não consegui falar com o VoiceStudio' };
  }
}

// Fala de verdade. Em "modo rápido" manda num_step baixo (preset Fast do app).
async function falar(texto, salvo, signal) {
  const c = config(salvo);
  if (!c.ativo) return { erro: 'VoiceStudio está desligado nas configurações.' };
  const entrada = String(texto || '').trim().slice(0, 4000);
  if (!entrada) return { erro: 'texto vazio' };
  const corpo = {
    model: c.modelo,
    voice: c.voz,
    input: entrada,
    response_format: c.formato,
    speed: c.velocidade,
  };
  const rapido = { ...corpo, num_step: c.passos, denoise: false };
  let ultimo = '';
  for (const body of [rapido, corpo]) { // se o servidor recusar os extras do VoiceStudio, tenta o corpo OpenAI puro
    let r;
    try {
      r = await pedir(c, '/v1/audio/speech', {
        method: 'POST', signal,
        headers: { 'content-type': 'application/json', accept: MIME[c.formato] || 'audio/mpeg' },
        body: JSON.stringify(body),
      });
    } catch (e) {
      return { erro: /ECONNREFUSED|fetch failed|connect/i.test(String(e?.message || e))
        ? 'VoiceStudio não está aberto (nada escutando em ' + c.url + ').'
        : (e?.message || String(e)) };
    }
    if (r.ok) {
      const buf = Buffer.from(await r.arrayBuffer());
      if (!buf.length) { ultimo = 'VoiceStudio devolveu áudio vazio.'; continue; }
      const tipo = (r.headers.get('content-type') || MIME[c.formato] || 'audio/mpeg').split(';')[0];
      return { buffer: buf, mime: tipo, provedor: 'voicestudio', modo: c.modo, passos: c.passos };
    }
    let detalhe = '';
    try { detalhe = await r.text(); } catch {}
    ultimo = `VoiceStudio respondeu ${r.status}${detalhe ? ': ' + detalhe.slice(0, 200) : ''}`;
    if (![400, 404, 415, 422].includes(r.status)) break;
  }
  return { erro: ultimo || 'VoiceStudio não gerou o áudio.' };
}

// Grava uma amostra em data/voz-voicestudio.<ext> para o botão "Testar" tocar no navegador.
function salvarAmostra(buffer, formato = 'mp3') {
  try {
    const base = process.env.FURANA_DATA ? path.dirname(process.env.FURANA_DATA) : path.join(__dirname, '..', 'data');
    const dir = path.join(base, 'amostras');
    fs.mkdirSync(dir, { recursive: true });
    const arq = 'voz-voicestudio.' + (MIME[formato] ? formato : 'mp3');
    fs.writeFileSync(path.join(dir, arq), buffer);
    return '/api/voicestudio/amostra?' + Date.now();
  } catch { return ''; }
}

module.exports = { PADRAO, config, normalizarUrl, estado, vozes, falar, salvarAmostra, MIME };
