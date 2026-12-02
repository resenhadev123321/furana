// Furana — integração com Spotify Web API
// Suporta autenticação OAuth (Client Credentials ou Authorization Code / Refresh Token),
// busca de músicas, artistas e playlists, controle de reprodução (play, pause, next, prev, volume)
// e consulta do status atual de reprodução.
'use strict';

const fs = require('fs');
const path = require('path');
const https = require('https');

const DATA_DIR = process.env.FURANA_DATA ? path.dirname(process.env.FURANA_DATA) : path.join(__dirname, 'data');
const SPOTIFY_DATA = path.join(DATA_DIR, 'spotify.json');

function lerConfig() {
  try {
    return JSON.parse(fs.readFileSync(SPOTIFY_DATA, 'utf8'));
  } catch {
    return {
      clientId: process.env.SPOTIFY_CLIENT_ID || '',
      clientSecret: process.env.SPOTIFY_CLIENT_SECRET || '',
      accessToken: '',
      refreshToken: process.env.SPOTIFY_REFRESH_TOKEN || '',
      tokenExpiresAt: 0,
      conectado: false,
      dispositivoPadrao: ''
    };
  }
}

function salvarConfig(cfg) {
  try {
    fs.mkdirSync(path.dirname(SPOTIFY_DATA), { recursive: true });
    fs.writeFileSync(SPOTIFY_DATA, JSON.stringify(cfg, null, 2));
  } catch (e) {
    console.warn('spotify: erro ao salvar config', e.message);
  }
}

let config = lerConfig();

// Helper para chamadas HTTPS à API do Spotify
function requestSpotify(options, postData = null) {
  return new Promise((resolve, reject) => {
    const req = https.request(options, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        let json = null;
        if (body) {
          try { json = JSON.parse(body); } catch { json = body; }
        }
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve({ status: res.statusCode, data: json });
        } else {
          const err = new Error(json?.error?.message || json?.error_description || `HTTP ${res.statusCode}`);
          err.status = res.statusCode;
          err.body = json;
          reject(err);
        }
      });
    });
    req.on('error', reject);
    if (postData) req.write(postData);
    req.end();
  });
}

// Renovar Token
async function renovarToken() {
  if (!config.clientId || !config.clientSecret) {
    throw new Error('Spotify Client ID e Client Secret não configurados');
  }

  const basic = Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64');

  if (config.refreshToken) {
    // Modo Authorization Code com refresh token
    const postData = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: config.refreshToken
    }).toString();

    const res = await requestSpotify({
      hostname: 'accounts.spotify.com',
      path: '/api/token',
      method: 'POST',
      headers: {
        'Authorization': `Basic ${basic}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(postData)
      }
    }, postData);

    config.accessToken = res.data.access_token;
    config.tokenExpiresAt = Date.now() + (res.data.expires_in * 1000) - 60000;
    if (res.data.refresh_token) config.refreshToken = res.data.refresh_token;
    config.conectado = true;
    salvarConfig(config);
    return config.accessToken;
  } else {
    // Client Credentials (apenas leitura/busca de catálogo)
    const postData = 'grant_type=client_credentials';
    const res = await requestSpotify({
      hostname: 'accounts.spotify.com',
      path: '/api/token',
      method: 'POST',
      headers: {
        'Authorization': `Basic ${basic}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(postData)
      }
    }, postData);

    config.accessToken = res.data.access_token;
    config.tokenExpiresAt = Date.now() + (res.data.expires_in * 1000) - 60000;
    config.conectado = true;
    salvarConfig(config);
    return config.accessToken;
  }
}

async function getAccessToken() {
  if (config.accessToken && config.tokenExpiresAt > Date.now()) {
    return config.accessToken;
  }
  return await renovarToken();
}

async function api(endpoint, method = 'GET', body = null) {
  const token = await getAccessToken();
  const options = {
    hostname: 'api.spotify.com',
    path: `/v1${endpoint}`,
    method,
    headers: {
      'Authorization': `Bearer ${token}`
    }
  };

  let postData = null;
  if (body) {
    postData = JSON.stringify(body);
    options.headers['Content-Type'] = 'application/json';
    options.headers['Content-Length'] = Buffer.byteLength(postData);
  }

  try {
    const res = await requestSpotify(options, postData);
    return res.data;
  } catch (err) {
    if (err.status === 401) {
      // Token expirou antes do previsto, força refresh
      config.accessToken = '';
      const novoToken = await renovarToken();
      options.headers['Authorization'] = `Bearer ${novoToken}`;
      const retry = await requestSpotify(options, postData);
      return retry.data;
    }
    throw err;
  }
}

// ---- Funções Públicas ----

const Spotify = {
  obterConfig() {
    return {
      clientId: config.clientId ? config.clientId.slice(0, 6) + '...' : '',
      conectado: !!config.conectado,
      temControle: !!config.refreshToken,
      dispositivoPadrao: config.dispositivoPadrao || ''
    };
  },

  salvarCredenciais({ clientId, clientSecret, refreshToken, code, redirectUri }) {
    if (clientId !== undefined) config.clientId = String(clientId || '').trim();
    if (clientSecret !== undefined) config.clientSecret = String(clientSecret || '').trim();
    if (refreshToken !== undefined) config.refreshToken = String(refreshToken || '').trim();
    config.accessToken = '';
    config.tokenExpiresAt = 0;
    config.conectado = false;
    salvarConfig(config);
    return { ok: true };
  },

  // Troca code de OAuth por refresh_token
  async trocarCode({ code, redirectUri }) {
    if (!config.clientId || !config.clientSecret) throw new Error('Client ID e Secret necessários');
    const basic = Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64');
    const postData = new URLSearchParams({
      grant_type: 'authorization_code',
      code: code.trim(),
      redirect_uri: redirectUri || 'http://localhost:3741/api/spotify/callback'
    }).toString();

    const res = await requestSpotify({
      hostname: 'accounts.spotify.com',
      path: '/api/token',
      method: 'POST',
      headers: {
        'Authorization': `Basic ${basic}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(postData)
      }
    }, postData);

    config.accessToken = res.data.access_token;
    config.refreshToken = res.data.refresh_token || config.refreshToken;
    config.tokenExpiresAt = Date.now() + (res.data.expires_in * 1000) - 60000;
    config.conectado = true;
    salvarConfig(config);
    return { ok: true };
  },

  desconectar() {
    config.accessToken = '';
    config.refreshToken = '';
    config.tokenExpiresAt = 0;
    config.conectado = false;
    salvarConfig(config);
    return { ok: true };
  },

  // Busca geral no Spotify: faixas, playlists, artistas, álbuns
  async buscar(termo, tipos = 'track,playlist,artist', limite = 5) {
    if (!termo) throw new Error('Termo de busca vazio');
    const q = encodeURIComponent(termo);
    const data = await api(`/search?q=${q}&type=${tipos}&limit=${limite}`);
    return {
      faixas: (data.tracks?.items || []).map(t => ({
        id: t.id,
        uri: t.uri,
        nome: t.name,
        artista: t.artists?.map(a => a.name).join(', '),
        album: t.album?.name,
        imagem: t.album?.images?.[0]?.url || '',
        duracaoMs: t.duration_ms,
        url: t.external_urls?.spotify
      })),
      playlists: (data.playlists?.items || []).filter(Boolean).map(p => ({
        id: p.id,
        uri: p.uri,
        nome: p.name,
        dono: p.owner?.display_name,
        totalFaixas: p.tracks?.total,
        imagem: p.images?.[0]?.url || '',
        url: p.external_urls?.spotify
      })),
      artistas: (data.artists?.items || []).map(a => ({
        id: a.id,
        uri: a.uri,
        nome: a.name,
        seguidores: a.followers?.total,
        imagem: a.images?.[0]?.url || '',
        url: a.external_urls?.spotify
      }))
    };
  },

  // Listar dispositivos ativos do usuário
  async listarDispositivos() {
    if (!config.refreshToken) return { dispositivos: [] };
    const res = await api('/me/player/devices');
    return { dispositivos: res.devices || [] };
  },

  // Estado atual do player (música tocando, progresso, etc.)
  async estadoAtual() {
    if (!config.refreshToken) return { tocando: false, disponivel: false };
    try {
      const p = await api('/me/player');
      if (!p || !p.item) return { tocando: false, disponivel: true };
      return {
        disponivel: true,
        tocando: p.is_playing,
        faixa: {
          id: p.item.id,
          uri: p.item.uri,
          nome: p.item.name,
          artista: p.item.artists?.map(a => a.name).join(', '),
          album: p.item.album?.name,
          imagem: p.item.album?.images?.[0]?.url || '',
          duracaoMs: p.item.duration_ms,
          progressoMs: p.progress_ms
        },
        dispositivo: p.device ? { id: p.device.id, nome: p.device.name, volume: p.device.volume_percent } : null
      };
    } catch (e) {
      return { tocando: false, erro: e.message };
    }
  },

  // Comandos de Reprodução
  async tocar({ uri, termo, tipo = 'track', deviceId } = {}) {
    // Se passou termo de busca em vez de URI, faz busca rápida
    if (!uri && termo) {
      const b = await Spotify.buscar(termo, tipo === 'playlist' ? 'playlist' : 'track', 1);
      if (tipo === 'playlist' && b.playlists?.length) {
        uri = b.playlists[0].uri;
      } else if (b.faixas?.length) {
        uri = b.faixas[0].uri;
      } else {
        throw new Error(`Nenhum resultado encontrado no Spotify para "${termo}"`);
      }
    }

    const qs = deviceId ? `?device_id=${deviceId}` : '';
    const payload = {};
    if (uri) {
      if (uri.startsWith('spotify:track:')) {
        payload.uris = [uri];
      } else {
        payload.context_uri = uri;
      }
    }

    await api(`/me/player/play${qs}`, 'PUT', Object.keys(payload).length ? payload : null);
    return { ok: true, tocando: uri || true };
  },

  async pausar() {
    await api('/me/player/pause', 'PUT');
    return { ok: true };
  },

  async proxima() {
    await api('/me/player/next', 'POST');
    return { ok: true };
  },

  async anterior() {
    await api('/me/player/previous', 'POST');
    return { ok: true };
  },

  async volume(porcentagem) {
    const vol = Math.max(0, Math.min(100, Math.round(porcentagem)));
    await api(`/me/player/volume?volume_percent=${vol}`, 'PUT');
    return { ok: true, volume: vol };
  },

  // Resumo para o agente injetar no prompt
  async resumoParaAgente() {
    if (!config.conectado) return '';
    try {
      const st = await Spotify.estadoAtual();
      if (st.tocando && st.faixa) {
        return `[Spotify conectado. Tocando agora: "${st.faixa.nome}" por ${st.faixa.artista} (${st.dispositivo?.nome || 'player'})]`;
      }
      return `[Spotify conectado e pronto para tocar músicas/playlists sob comando]`;
    } catch {
      return `[Spotify configurado]`;
    }
  }
};

module.exports = Spotify;
